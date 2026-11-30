import { describe, it, expect, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { initDb, getDb } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';
import { clientContextMiddleware, setRequestElpApp } from '../../lib/client-context.js';
import { routeRequest } from '../../services/router.js';
import { platformAllowed } from '../../services/elp-gateway/policy.js';
import { addToActiveChain } from '../helpers/chain.js';

// The real router (no mocks): the app's provider gate must exclude providers
// on every routing decision, and an all-excluded chain must fail with a clear
// policy error instead of silently reaching a paid model.

function addKey(platform: string): void {
  const enc = encrypt(`test-key-${platform}`);
  getDb().prepare(`INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled)
    VALUES (?, ?, ?, ?, ?, 'healthy', 1)`).run(platform, platform, enc.encrypted, enc.iv, enc.authTag);
}

function addModel(platform: string, modelId: string, rank: number): number {
  const id = Number(getDb().prepare(`INSERT INTO models (platform, model_id, display_name, intelligence_rank, speed_rank, size_label,
      rpm_limit, rpd_limit, tpm_limit, tpd_limit, monthly_token_budget, context_window, enabled, supports_vision, supports_tools)
    VALUES (?, ?, ?, ?, ?, 'Large', NULL, NULL, NULL, NULL, '~1M', 128000, 1, 0, 1)`).run(platform, modelId, modelId, rank, rank).lastInsertRowid);
  getDb().prepare('INSERT OR REPLACE INTO fallback_config (model_db_id, priority, enabled) VALUES (?, ?, 1)').run(id, rank);
  addToActiveChain(id, rank);
  return id;
}

/** Run fn inside a request scope, as the express middleware would. */
function inRequestScope<T>(fn: () => T): T {
  let out!: T;
  const req = { headers: {}, ip: '127.0.0.1', socket: {} } as unknown as Request;
  clientContextMiddleware(req, {} as Response, () => { out = fn(); });
  return out;
}

const productionGate = { priority: 'production' as const, allowPaid: false, dataClass: 'public' as const };

describe('ELP gateway provider gate in the real router', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    getDb().prepare('DELETE FROM fallback_config').run();
    getDb().prepare('UPDATE models SET enabled = 0').run();
  });

  it('skips a paid model ranked first and serves the eligible free one', () => {
    addKey('openai');
    addKey('cloudflare');
    addModel('openai', 'gpt-paid', 1);
    addModel('cloudflare', '@cf/free-model', 2);

    const unrestricted = inRequestScope(() => routeRequest(100));
    expect(unrestricted.platform).toBe('openai');

    const gated = inRequestScope(() => {
      setRequestElpApp({ profileId: 1, slug: 'IQUASH', allowPlatform: p => platformAllowed(p, productionGate) });
      return routeRequest(100);
    });
    expect(gated.platform).toBe('cloudflare');
  });

  it('fails with a clear policy error when nothing eligible remains', () => {
    addKey('openai');
    addKey('nvidia');
    addModel('openai', 'gpt-paid', 1);
    addModel('nvidia', 'trial-model', 2);
    expect(() => inRequestScope(() => {
      setRequestElpApp({ profileId: 1, slug: 'IQUASH', allowPlatform: p => platformAllowed(p, productionGate) });
      return routeRequest(100);
    })).toThrow(/No eligible provider for app IQUASH/);
  });
});

describe('ELP gateway provider overrides from the environment', () => {
  it('reads valid owner decisions and ignores bad or paid relabels', async () => {
    const { envOverrides } = await import('../../services/elp-gateway/policy.js');
    expect(envOverrides({ ELP_GATEWAY_PROVIDER_OVERRIDES: '{"keenable":"permitted","parallel":"permitted","openai":"permitted","x y":"permitted","groq":"bogus"}' }))
      .toEqual({ keenable: 'permitted', parallel: 'permitted' });
    expect(envOverrides({ ELP_GATEWAY_PROVIDER_OVERRIDES: 'not json' })).toEqual({});
    expect(envOverrides({})).toEqual({});
  });
});
