import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

// Mock only routeRequest (same approach as client-profiles.test.ts) so the
// gateway's door checks and accounting run over real HTTP without provider keys.
const { mockRouteRequest } = vi.hoisted(() => ({ mockRouteRequest: vi.fn() }));
vi.mock('../../services/router.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/router.js')>();
  return { ...actual, routeRequest: mockRouteRequest };
});

import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb, getDb, getUnifiedApiKey } from '../../db/index.js';
import { mintDashboardToken } from '../helpers/auth.js';
import { getClientContext } from '../../lib/client-context.js';
import { encrypt } from '../../lib/crypto.js';
import { bootstrapAppsFromEnv, resetRpmWindowsForTests, updateAppPolicy, getApp, setDailyPoolTokens, utcDay } from '../../services/elp-gateway/apps.js';
import { setConfidentialPlatforms, clearPolicyCache } from '../../services/elp-gateway/policy.js';

const KEYS = {
  IQUASH: 'sk-cp-' + 'a'.repeat(48),
  ELP_GPT: 'sk-cp-' + 'b'.repeat(48),
  GRUS_BRANDGROWTH: 'sk-cp-' + 'c'.repeat(48),
  CLAUDE_CODE: 'sk-cp-' + 'd'.repeat(48),
};

let app: Express;
let dashToken = '';

async function request(method: string, path: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
  const server = app.listen(0, '127.0.0.1');
  if (!server.listening) await new Promise<void>(resolve => server.once('listening', () => resolve()));
  const addr = server.address() as { port: number };
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
    method,
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...opts.headers,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  // Let the 'finish' accounting run before assertions read the ledger.
  await new Promise(r => setTimeout(r, 20));
  server.close();
  return { status: res.status, body, headers: res.headers, text };
}

const seen: Array<{ messages: any[]; gate: ((p: string) => boolean) | undefined; slug: string | undefined }> = [];
function fakeRoute() {
  const ctx = getClientContext().elpApp;
  return {
    provider: {
      name: 'fake',
      async chatCompletion(_apiKey: string, messages: any[]) {
        seen.push({ messages, gate: ctx?.allowPlatform, slug: ctx?.slug });
        return {
          id: 'c', object: 'chat.completion', created: 0, model: 'fake-model',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
        };
      },
    },
    modelId: 'fake-model', modelDbId: 9999, apiKey: 'k', keyId: 1, platform: 'fake', displayName: 'Fake Model',
  };
}

const chat = (token: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  request('POST', '/v1/chat/completions', { token, headers, body: { model: 'auto', messages: [{ role: 'user', content: 'hi' }], ...body } });

describe('ELP AI Gateway — per-app identities', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    app = createApp();
    dashToken = mintDashboardToken('elp-gateway@example.com');
    const env: Record<string, string> = {};
    for (const [slug, key] of Object.entries(KEYS)) env[`ELP_APP_KEY_${slug}`] = key;
    env.ELP_APP_KEY_BROKEN = 'not-a-valid-key';
    expect(bootstrapAppsFromEnv(env).sort()).toEqual(Object.keys(KEYS).sort());
  });

  beforeEach(() => {
    mockRouteRequest.mockReset();
    mockRouteRequest.mockImplementation(() => fakeRoute());
    seen.length = 0;
    resetRpmWindowsForTests();
    clearPolicyCache();
  });

  it('seeds the four apps with the provisional allocation', () => {
    expect(getApp('IQUASH')).toMatchObject({ priority: 'production', allocationPct: 40, keySource: 'env', allowPaid: false });
    expect(getApp('ELP_GPT')?.allocationPct).toBe(30);
    expect(getApp('GRUS_BRANDGROWTH')?.allocationPct).toBe(20);
    expect(getApp('CLAUDE_CODE')).toMatchObject({ priority: 'development', allocationPct: 10 });
  });

  it('re-running the bootstrap is idempotent and keeps operator policy', () => {
    updateAppPolicy('ELP_GPT', { rpmLimit: 77 });
    bootstrapAppsFromEnv({ ELP_APP_KEY_ELP_GPT: KEYS.ELP_GPT });
    expect(getApp('ELP_GPT')?.rpmLimit).toBe(77);
    updateAppPolicy('ELP_GPT', { rpmLimit: 120 });
  });

  it('serves an app key, attributes usage to the app only', async () => {
    const res = await chat(KEYS.IQUASH);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-elp-app')).toBe('IQUASH');
    const id = getApp('IQUASH')!.profileId;
    const row = getDb().prepare('SELECT * FROM elp_app_usage_daily WHERE profile_id = ? AND day = ?').get(id, utcDay()) as any;
    expect(row.requests).toBeGreaterThanOrEqual(1);
    expect(row.success_count).toBeGreaterThanOrEqual(1);
    expect(row.input_tokens + row.output_tokens).toBeGreaterThan(0);
    const other = getDb().prepare('SELECT * FROM elp_app_usage_daily WHERE profile_id = ?').get(getApp('GRUS_BRANDGROWTH')!.profileId);
    expect(other).toBeUndefined();
  });

  it('leaves the unified key untouched', async () => {
    const res = await chat(getUnifiedApiKey());
    expect(res.status).toBe(200);
    expect(res.headers.get('x-elp-app')).toBeNull();
  });

  it('attaches the provider gate: production apps are free-and-commercial only', async () => {
    await chat(KEYS.IQUASH);
    const gate = seen[0].gate!;
    expect(seen[0].slug).toBe('IQUASH');
    expect(gate('cloudflare')).toBe(true); // permitted
    expect(gate('google')).toBe(true); // conditional
    expect(gate('openai')).toBe(false); // paid
    expect(gate('anthropic')).toBe(false); // paid
    expect(gate('nvidia')).toBe(false); // dev_only
    expect(gate('cohere')).toBe(false); // dev_only
    expect(gate('groq')).toBe(false); // unverified under strict
  });

  it('development apps may use dev-only providers but still never paid ones', async () => {
    await request('POST', '/v1/messages', {
      token: KEYS.CLAUDE_CODE,
      headers: { 'anthropic-version': '2023-06-01' },
      body: { model: 'claude-sonnet-4-5', max_tokens: 50, messages: [{ role: 'user', content: 'hi' }] },
    });
    const gate = seen[0].gate!;
    expect(gate('nvidia')).toBe(true);
    expect(gate('groq')).toBe(true);
    expect(gate('anthropic')).toBe(false);
    expect(gate('openai')).toBe(false);
  });

  it('refuses elpgpt-auto (paid routing) for apps without allow_paid', async () => {
    const res = await chat(KEYS.ELP_GPT, { model: 'elpgpt-auto' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('elp_paid_not_permitted');
    expect(mockRouteRequest).not.toHaveBeenCalled();
  });

  it('rewrites elp-<category> routing aliases', async () => {
    const res = await chat(KEYS.GRUS_BRANDGROWTH, { model: 'elp-reasoning' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-elp-routing-category')).toBe('elp-reasoning');
  });

  it('enforces the model access policy', async () => {
    updateAppPolicy('GRUS_BRANDGROWTH', { allowedModels: ['elp-*', 'auto'] });
    expect((await chat(KEYS.GRUS_BRANDGROWTH, { model: 'some-provider/model' })).body.error.code).toBe('elp_model_not_permitted');
    expect((await chat(KEYS.GRUS_BRANDGROWTH, { model: 'elp-fast' })).status).toBe(200);
    updateAppPolicy('GRUS_BRANDGROWTH', { allowedModels: null });
  });

  it('refuses confidential data unless the app and a provider are approved', async () => {
    const denied = await chat(KEYS.IQUASH, {}, { 'X-ELP-Data-Class': 'confidential' });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('elp_confidential_not_permitted');

    updateAppPolicy('IQUASH', { allowConfidential: true });
    const noProvider = await chat(KEYS.IQUASH, {}, { 'X-ELP-Data-Class': 'confidential' });
    expect(noProvider.body.error.code).toBe('elp_no_confidential_provider');
    expect(mockRouteRequest).not.toHaveBeenCalled();

    setConfidentialPlatforms(['cloudflare']);
    const ok = await chat(KEYS.IQUASH, {}, { 'X-ELP-Data-Class': 'confidential' });
    expect(ok.status).toBe(200);
    const gate = seen[0].gate!;
    expect(gate('cloudflare')).toBe(true);
    expect(gate('google')).toBe(false);
    setConfidentialPlatforms([]);
    updateAppPolicy('IQUASH', { allowConfidential: false });
  });

  it('rejects an unknown data class', async () => {
    expect((await chat(KEYS.IQUASH, {}, { 'X-ELP-Data-Class': 'top-secret' })).status).toBe(400);
  });

  it('redacts PII when asked', async () => {
    await chat(KEYS.IQUASH, { messages: [{ role: 'user', content: 'Mail jane.doe@example.com or call +1 416 555 0199, SIN 046 454 286' }] }, { 'X-ELP-Redact': 'pii' });
    const text = seen[0].messages.map((m: any) => m.content).join(' ');
    expect(text).toContain('[EMAIL]');
    expect(text).toContain('[PHONE]');
    expect(text).toContain('[SIN]');
    expect(text).not.toContain('jane.doe@example.com');
  });

  it('enforces per-app requests per minute independently', async () => {
    updateAppPolicy('GRUS_BRANDGROWTH', { rpmLimit: 2 });
    expect((await chat(KEYS.GRUS_BRANDGROWTH)).status).toBe(200);
    expect((await chat(KEYS.GRUS_BRANDGROWTH)).status).toBe(200);
    const limited = await chat(KEYS.GRUS_BRANDGROWTH);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('elp_app_rate_limited');
    expect(limited.headers.get('retry-after')).toBeTruthy();
    // Another app is unaffected.
    expect((await chat(KEYS.ELP_GPT)).status).toBe(200);
    updateAppPolicy('GRUS_BRANDGROWTH', { rpmLimit: 60 });
  });

  it('enforces a daily token limit', async () => {
    updateAppPolicy('ELP_GPT', { dailyTokenLimit: 1 });
    await chat(KEYS.ELP_GPT); // may pass, records tokens
    const res = await chat(KEYS.ELP_GPT);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('elp_app_daily_limit');
    updateAppPolicy('ELP_GPT', { dailyTokenLimit: null });
  });

  it('redistributes unused allocation until the pool is congested', async () => {
    const id = getApp('CLAUDE_CODE')!.profileId;
    setDailyPoolTokens(10_000);
    // Claude Code (10% = 1,000 tokens) is over its share.
    getDb().prepare(`INSERT INTO elp_app_usage_daily (profile_id, day, input_tokens) VALUES (?, ?, 1500)
      ON CONFLICT(profile_id, day) DO UPDATE SET input_tokens = 1500, output_tokens = 0`).run(id, utcDay());
    // Pool lightly used: the unused capacity of the other apps is available.
    expect((await request('POST', '/v1/messages', { token: KEYS.CLAUDE_CODE, headers: { 'anthropic-version': '2023-06-01' }, body: { model: 'x', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] } })).status).not.toBe(429);
    // Pool at 65%: above the development congestion threshold.
    getDb().prepare(`INSERT INTO request_hourly (hour, total_requests, success_count, error_count, input_tokens, output_tokens)
      VALUES (?, 1, 1, 0, 6500, 0)`).run(`${utcDay()} 00:00:00`);
    const throttled = await request('POST', '/v1/messages', { token: KEYS.CLAUDE_CODE, headers: { 'anthropic-version': '2023-06-01' }, body: { model: 'x', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] } });
    expect(throttled.status).toBe(429);
    expect(throttled.body.error.code).toBe('elp_app_allocation');
    // A production app inside its share still gets through at the same pool level.
    expect((await chat(KEYS.IQUASH)).status).toBe(200);
    // Hard ceiling: no app beyond 70% of the pool.
    getDb().prepare('UPDATE elp_app_usage_daily SET input_tokens = 7100 WHERE profile_id = ? AND day = ?').run(getApp('IQUASH')!.profileId, utcDay());
    expect((await chat(KEYS.IQUASH)).body.error.code).toBe('elp_app_pool_ceiling');
    getDb().prepare('DELETE FROM elp_app_usage_daily').run();
    getDb().prepare('DELETE FROM request_hourly').run();
    setDailyPoolTokens(10_000_000);
  });

  it('enables web search for app keys under the provider policy', async () => {
    const body = { query: 'Quinta do Vale Douro winery', max_results: 2 };
    // The live instance runs Keenable keyless (the 'no-key' sentinel row); mirror it.
    const enc = encrypt('no-key');
    getDb().prepare(`INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled)
      VALUES ('keenable', '', ?, ?, ?, 'healthy', 1)`).run(enc.encrypted, enc.iv, enc.authTag);
    getDb().prepare(`INSERT INTO media_models (platform, model_id, display_name, modality, priority, enabled)
      VALUES ('keenable', 'keenable-search', 'Keenable Search', 'search', 1, 1)`).run();
    // Never reach the real search API from a test.
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = String(input?.url ?? input);
      if (/^https:\/\/[^/]*keenable\.ai\//.test(url)) {
        return new Response(JSON.stringify({ results: [{ title: 'Quinta do Vale', url: 'https://example.com/quinta', description: 'Douro estate' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return realFetch(input, init);
    });
    // Production app (strict): keyless search engines are unverified, so none is eligible.
    const prod = await request('POST', '/v1/search', { token: KEYS.GRUS_BRANDGROWTH, body });
    expect(prod.body?.error?.code).not.toBe('elp_endpoint_not_enabled');
    expect(prod.status).toBe(403);
    expect(prod.body.error.code).toBe('elp_no_eligible_provider');
    // Once the owner promotes an engine, the production app may use it.
    await request('PUT', '/api/elp-gateway/providers/keenable/policy', { token: dashToken, body: { commercial: 'permitted' } });
    await request('PUT', '/api/elp-gateway/providers/parallel/policy', { token: dashToken, body: { commercial: 'permitted' } });
    clearPolicyCache();
    const allowed = await request('POST', '/v1/search', { token: KEYS.GRUS_BRANDGROWTH, body });
    expect(allowed.body?.error?.code).not.toBe('elp_no_eligible_provider');
    await request('PUT', '/api/elp-gateway/providers/keenable/policy', { token: dashToken, body: { commercial: null } });
    await request('PUT', '/api/elp-gateway/providers/parallel/policy', { token: dashToken, body: { commercial: null } });
    clearPolicyCache();
    fetchSpy.mockRestore();
    getDb().prepare("DELETE FROM api_keys WHERE platform = 'keenable'").run();
    getDb().prepare("DELETE FROM media_models WHERE platform = 'keenable' AND modality = 'search'").run();
  });

  it('refuses endpoints where policy cannot be enforced', async () => {
    const res = await request('POST', '/v1/images/generations', { token: KEYS.ELP_GPT, body: { prompt: 'a cat' } });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('elp_endpoint_not_enabled');
  });

  it('treats a disabled app like an unknown key', async () => {
    updateAppPolicy('GRUS_BRANDGROWTH', { enabled: false });
    const res = await chat(KEYS.GRUS_BRANDGROWTH);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Invalid API key');
    updateAppPolicy('GRUS_BRANDGROWTH', { enabled: true });
  });

  it('lets an app read its own usage', async () => {
    await chat(KEYS.IQUASH);
    const res = await request('GET', '/v1/elp/usage', { token: KEYS.IQUASH });
    expect(res.status).toBe(200);
    expect(res.body.slug).toBe('IQUASH');
    expect(res.body.today.requests).toBeGreaterThan(0);
    expect((await request('GET', '/v1/elp/usage', { token: getUnifiedApiKey() })).status).toBe(401);
  });

  it('admin API requires the dashboard session and never returns keys', async () => {
    expect((await request('GET', '/api/elp-gateway/overview')).status).toBe(401);
    expect((await request('GET', '/api/elp-gateway/overview', { token: KEYS.IQUASH })).status).toBe(401);
    for (const path of ['/api/elp-gateway/overview', '/api/elp-gateway/apps', '/api/elp-gateway/providers']) {
      const res = await request('GET', path, { token: dashToken });
      expect(res.status).toBe(200);
      for (const key of Object.values(KEYS)) expect(res.text).not.toContain(key);
      expect(res.text).not.toContain(getUnifiedApiKey());
    }
    const overview = await request('GET', '/api/elp-gateway/overview', { token: dashToken });
    expect(overview.body.apps.map((a: any) => a.slug).sort()).toEqual(Object.keys(KEYS).sort());
    expect(overview.body.costs.freeInferenceActualCostUsd).toBe(0);
    const providers = await request('GET', '/api/elp-gateway/providers', { token: dashToken });
    expect(providers.body.providers.find((p: any) => p.platform === 'nvidia').commercial).toBe('dev_only');
  });

  it('admin can adjust policy, provider classes and the pool', async () => {
    const patched = await request('PATCH', '/api/elp-gateway/apps/IQUASH', { token: dashToken, body: { allocationPct: 45, rpmLimit: 200 } });
    expect(patched.status).toBe(200);
    expect(patched.body.policy).toMatchObject({ allocationPct: 45, rpmLimit: 200 });
    expect((await request('PATCH', '/api/elp-gateway/apps/IQUASH', { token: dashToken, body: { bogus: 1 } })).status).toBe(400);

    expect((await request('PUT', '/api/elp-gateway/providers/groq/policy', { token: dashToken, body: { commercial: 'permitted' } })).status).toBe(200);
    expect((await request('PUT', '/api/elp-gateway/providers/openai/policy', { token: dashToken, body: { commercial: 'permitted' } })).status).toBe(400);
    clearPolicyCache();
    await chat(KEYS.IQUASH);
    expect(seen[0].gate!('groq')).toBe(true);
    await request('PUT', '/api/elp-gateway/providers/groq/policy', { token: dashToken, body: { commercial: null } });

    const s = await request('PUT', '/api/elp-gateway/settings', { token: dashToken, body: { dailyPoolTokens: 2_000_000 } });
    expect(s.body.dailyPoolTokens).toBe(2_000_000);
    await request('PATCH', '/api/elp-gateway/apps/IQUASH', { token: dashToken, body: { allocationPct: 40, rpmLimit: 120 } });
  });

  it('provisions a dashboard app once, and refuses to rotate an env-pinned key', async () => {
    expect((await request('POST', '/api/elp-gateway/apps/IQUASH/rotate', { token: dashToken })).status).toBe(409);
    const created = await request('POST', '/api/elp-gateway/apps/PARTNER_X/provision', { token: dashToken });
    expect(created.status).toBe(201);
    expect(created.body.key).toMatch(/^sk-cp-/);
    expect((await chat(created.body.key)).headers.get('x-elp-app')).toBe('PARTNER_X');
    const rotated = await request('POST', '/api/elp-gateway/apps/PARTNER_X/rotate', { token: dashToken });
    expect(rotated.body.key).not.toBe(created.body.key);
    expect((await chat(created.body.key)).status).toBe(401);
    expect((await chat(rotated.body.key)).status).toBe(200);
  });
});
