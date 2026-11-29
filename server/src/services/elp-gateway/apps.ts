/**
 * ELP AI Gateway — application identities, quotas and usage ledgers.
 *
 * An "app" is a client profile (client_profiles row) with an app_slug. Its
 * key is a normal `sk-cp-…` profile key, so every /v1 surface already accepts
 * it; this module adds the policy the gateway middleware enforces and the
 * per-app daily ledgers the admin API reports from.
 *
 * Keys can be pinned from the environment (ELP_APP_KEY_<SLUG>), which is how
 * the production deployment provisions them: the secret lives only in the
 * Railway variable and in the consuming platform's server-side env, never in
 * git or the dashboard. Rotation = change the variable and redeploy.
 */
import { getDb, getSetting, setSetting } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';
import { CLIENT_PROFILE_KEY_PREFIX, hashClientProfileKey, mintClientProfileKey } from '../../lib/system-prompt.js';

export const APP_SLUGS = ['IQUASH', 'ELP_GPT', 'GRUS_BRANDGROWTH', 'CLAUDE_CODE'] as const;
export type AppSlug = (typeof APP_SLUGS)[number] | string;

export interface AppDefaults {
  name: string;
  priority: 'production' | 'development';
  allocationPct: number;
  rpmLimit: number;
}

/** Provisional starting configuration — not purchased or guaranteed capacity. */
export const APP_DEFAULTS: Record<(typeof APP_SLUGS)[number], AppDefaults> = {
  IQUASH: { name: 'iQuash', priority: 'production', allocationPct: 40, rpmLimit: 120 },
  ELP_GPT: { name: 'ELP GPT', priority: 'production', allocationPct: 30, rpmLimit: 120 },
  GRUS_BRANDGROWTH: { name: 'GRUS BrandGrowth', priority: 'production', allocationPct: 20, rpmLimit: 60 },
  CLAUDE_CODE: { name: 'Claude Code', priority: 'development', allocationPct: 10, rpmLimit: 60 },
};

export interface AppPolicy {
  profileId: number;
  slug: string;
  name: string;
  enabled: boolean;
  priority: 'production' | 'development';
  allocationPct: number | null;
  rpmLimit: number | null;
  dailyTokenLimit: number | null;
  allowedModels: string[] | null;
  allowPaid: boolean;
  allowConfidential: boolean;
  redactPii: boolean;
  keySource: 'env' | 'dashboard';
}

interface AppRow {
  id: number;
  name: string;
  enabled: number;
  app_slug: string;
  app_priority: string;
  allocation_pct: number | null;
  rpm_limit: number | null;
  daily_token_limit: number | null;
  allowed_models: string | null;
  allow_paid: number;
  allow_confidential: number;
  redact_pii: number;
  key_source: string;
}

const APP_COLUMNS = `id, name, enabled, app_slug, app_priority, allocation_pct, rpm_limit, daily_token_limit,
  allowed_models, allow_paid, allow_confidential, redact_pii, key_source`;

function toPolicy(row: AppRow): AppPolicy {
  let allowedModels: string[] | null = null;
  if (row.allowed_models) {
    try {
      const parsed = JSON.parse(row.allowed_models);
      if (Array.isArray(parsed)) allowedModels = parsed.map(String);
    } catch { allowedModels = null; }
  }
  return {
    profileId: row.id,
    slug: row.app_slug,
    name: row.name,
    enabled: row.enabled === 1,
    priority: row.app_priority === 'development' ? 'development' : 'production',
    allocationPct: row.allocation_pct,
    rpmLimit: row.rpm_limit,
    dailyTokenLimit: row.daily_token_limit,
    allowedModels,
    allowPaid: row.allow_paid === 1,
    allowConfidential: row.allow_confidential === 1,
    redactPii: row.redact_pii === 1,
    keySource: row.key_source === 'env' ? 'env' : 'dashboard',
  };
}

/** Policy for an inference token, or null when it is not an app key. */
export function appPolicyForToken(token: string | undefined): AppPolicy | null {
  if (!token || !token.startsWith(CLIENT_PROFILE_KEY_PREFIX)) return null;
  const row = getDb().prepare(
    `SELECT ${APP_COLUMNS} FROM client_profiles WHERE token_hash = ? AND app_slug IS NOT NULL`,
  ).get(hashClientProfileKey(token)) as AppRow | undefined;
  return row ? toPolicy(row) : null;
}

export function listApps(): AppPolicy[] {
  const rows = getDb().prepare(
    `SELECT ${APP_COLUMNS} FROM client_profiles WHERE app_slug IS NOT NULL ORDER BY id`,
  ).all() as AppRow[];
  return rows.map(toPolicy);
}

export function getApp(slug: string): AppPolicy | null {
  const row = getDb().prepare(
    `SELECT ${APP_COLUMNS} FROM client_profiles WHERE app_slug = ?`,
  ).get(slug.toUpperCase()) as AppRow | undefined;
  return row ? toPolicy(row) : null;
}

export function isValidAppKey(key: string): boolean {
  return key.startsWith(CLIENT_PROFILE_KEY_PREFIX) && key.length >= 32 && !/\s/.test(key);
}

function defaultsFor(slug: string): AppDefaults {
  return (APP_DEFAULTS as Record<string, AppDefaults>)[slug]
    ?? { name: slug, priority: 'production', allocationPct: 0, rpmLimit: 60 };
}

/**
 * Create or re-key an app. Policy columns of an existing row are left as the
 * operator set them; only the key changes. Returns the profile id.
 */
export function upsertAppKey(slug: string, key: string, source: 'env' | 'dashboard'): number {
  const db = getDb();
  const s = slug.toUpperCase();
  const { encrypted, iv, authTag } = encrypt(key);
  const hash = hashClientProfileKey(key);
  const existing = db.prepare('SELECT id, token_hash FROM client_profiles WHERE app_slug = ?').get(s) as
    { id: number; token_hash: string } | undefined;
  if (existing) {
    if (existing.token_hash !== hash) {
      db.prepare(`UPDATE client_profiles SET token_hash = ?, encrypted_key = ?, iv = ?, auth_tag = ?,
        key_source = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(hash, encrypted, iv, authTag, source, existing.id);
    } else if (source === 'env') {
      db.prepare("UPDATE client_profiles SET key_source = 'env' WHERE id = ?").run(existing.id);
    }
    return existing.id;
  }
  const d = defaultsFor(s);
  const info = db.prepare(`INSERT INTO client_profiles
    (name, token_hash, encrypted_key, iv, auth_tag, system_prompt, enabled,
     app_slug, app_priority, allocation_pct, rpm_limit, allow_paid, allow_confidential, redact_pii, key_source)
    VALUES (?, ?, ?, ?, ?, NULL, 1, ?, ?, ?, ?, 0, 0, 0, ?)`)
    .run(`ELP app: ${d.name}`, hash, encrypted, iv, authTag, s, d.priority, d.allocationPct, d.rpmLimit, source);
  return Number(info.lastInsertRowid);
}

/** Provision an app with a freshly minted key (returned once). */
export function provisionApp(slug: string): { key: string; profileId: number } {
  const key = mintClientProfileKey();
  const profileId = upsertAppKey(slug, key, 'dashboard');
  return { key, profileId };
}

/**
 * Boot hook: pin every ELP_APP_KEY_<SLUG> from the environment. Invalid values
 * are skipped with a warning that never includes the value.
 */
export function bootstrapAppsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const pinned: string[] = [];
  for (const [name, raw] of Object.entries(env)) {
    const m = /^ELP_APP_KEY_([A-Z0-9_]+)$/.exec(name);
    if (!m || !raw) continue;
    const key = raw.trim();
    if (!isValidAppKey(key)) {
      console.warn(`[ELP gateway] ${name} ignored: expected an ${CLIENT_PROFILE_KEY_PREFIX}… key of 32+ characters`);
      continue;
    }
    upsertAppKey(m[1], key, 'env');
    pinned.push(m[1]);
  }
  if (pinned.length) console.log(`[ELP gateway] App keys pinned from environment: ${pinned.join(', ')}`);
  return pinned;
}

export interface AppPolicyPatch {
  enabled?: boolean;
  priority?: 'production' | 'development';
  allocationPct?: number | null;
  rpmLimit?: number | null;
  dailyTokenLimit?: number | null;
  allowedModels?: string[] | null;
  allowPaid?: boolean;
  allowConfidential?: boolean;
  redactPii?: boolean;
}

export function updateAppPolicy(slug: string, patch: AppPolicyPatch): AppPolicy | null {
  const app = getApp(slug);
  if (!app) return null;
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
  if (patch.enabled !== undefined) set('enabled', patch.enabled ? 1 : 0);
  if (patch.priority !== undefined) set('app_priority', patch.priority);
  if (patch.allocationPct !== undefined) set('allocation_pct', patch.allocationPct);
  if (patch.rpmLimit !== undefined) set('rpm_limit', patch.rpmLimit);
  if (patch.dailyTokenLimit !== undefined) set('daily_token_limit', patch.dailyTokenLimit);
  if (patch.allowedModels !== undefined) set('allowed_models', patch.allowedModels ? JSON.stringify(patch.allowedModels) : null);
  if (patch.allowPaid !== undefined) set('allow_paid', patch.allowPaid ? 1 : 0);
  if (patch.allowConfidential !== undefined) set('allow_confidential', patch.allowConfidential ? 1 : 0);
  if (patch.redactPii !== undefined) set('redact_pii', patch.redactPii ? 1 : 0);
  if (sets.length) {
    sets.push("updated_at = datetime('now')");
    getDb().prepare(`UPDATE client_profiles SET ${sets.join(', ')} WHERE id = ?`).run(...vals, app.profileId);
  }
  return getApp(slug);
}

// ── Shared pool ────────────────────────────────────────────────────────────

const POOL_KEY = 'elp_gateway_daily_pool_tokens';
/** Provisional, UNVERIFIED estimate of eligible daily capacity. The owner
 *  should replace it with the verified figure from TOKEN_CAPACITY.md. */
export const DEFAULT_DAILY_POOL_TOKENS = 10_000_000;
/** No single app may take more than this share of the pool, ever. */
export const MAX_SINGLE_APP_SHARE = 0.7;
/** Pool usage at which apps over their allocation are throttled. */
export const CONGESTION_THRESHOLD = 0.8;
/** Development apps over their allocation are throttled earlier. */
export const DEV_CONGESTION_THRESHOLD = 0.6;

export function getDailyPoolTokens(): number {
  const raw = Number(getSetting(POOL_KEY) ?? process.env.ELP_GATEWAY_DAILY_POOL_TOKENS ?? DEFAULT_DAILY_POOL_TOKENS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_DAILY_POOL_TOKENS;
}

export function setDailyPoolTokens(tokens: number): void {
  setSetting(POOL_KEY, String(Math.floor(tokens)));
}

export function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Tokens served today across ALL gateway traffic (apps, unified key, public chat). */
export function poolTokensToday(now = new Date()): number {
  const row = getDb().prepare(
    'SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS t FROM request_hourly WHERE hour >= ?',
  ).get(`${utcDay(now)} 00:00:00`) as { t: number };
  return row.t;
}

export function appTokensToday(profileId: number, now = new Date()): number {
  const row = getDb().prepare(
    'SELECT COALESCE(input_tokens + output_tokens, 0) AS t FROM elp_app_usage_daily WHERE profile_id = ? AND day = ?',
  ).get(profileId, utcDay(now)) as { t: number } | undefined;
  return row?.t ?? 0;
}

export type QuotaDecision =
  | { ok: true }
  | { ok: false; code: string; message: string; status: number };

/**
 * Quota gate. Unused allocation is redistributed automatically: an app may
 * exceed its share while the pool is uncongested. Once pool usage crosses the
 * congestion threshold (earlier for development apps), apps over their share
 * are throttled so production apps inside their share keep capacity. A hard
 * per-app ceiling stops any single platform exhausting the pool.
 */
export function checkQuota(app: AppPolicy, now = new Date()): QuotaDecision {
  const used = appTokensToday(app.profileId, now);
  if (app.dailyTokenLimit != null && used >= app.dailyTokenLimit) {
    return { ok: false, status: 429, code: 'elp_app_daily_limit', message: `Daily token limit for ${app.slug} reached (${app.dailyTokenLimit} tokens). Resets 00:00 UTC.` };
  }
  const pool = getDailyPoolTokens();
  if (used >= pool * MAX_SINGLE_APP_SHARE) {
    return { ok: false, status: 429, code: 'elp_app_pool_ceiling', message: `${app.slug} has used ${Math.round(MAX_SINGLE_APP_SHARE * 100)}% of today's shared pool, the per-app ceiling. Resets 00:00 UTC.` };
  }
  if (app.allocationPct != null && app.allocationPct >= 0) {
    const share = pool * (app.allocationPct / 100);
    if (used >= share) {
      const poolUsed = poolTokensToday(now);
      const threshold = app.priority === 'development' ? DEV_CONGESTION_THRESHOLD : CONGESTION_THRESHOLD;
      if (poolUsed >= pool * threshold) {
        return { ok: false, status: 429, code: 'elp_app_allocation', message: `${app.slug} is over its ${app.allocationPct}% allocation and the shared pool is congested. Retry later or after 00:00 UTC.` };
      }
    }
  }
  return { ok: true };
}

// ── Rate limiting ──────────────────────────────────────────────────────────

const windows = new Map<number, number[]>();

export function checkRpm(app: AppPolicy, now = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
  if (!app.rpmLimit || app.rpmLimit <= 0) return { ok: true };
  const cutoff = now - 60_000;
  const hits = (windows.get(app.profileId) ?? []).filter(t => t > cutoff);
  if (hits.length >= app.rpmLimit) {
    windows.set(app.profileId, hits);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((hits[0] + 60_000 - now) / 1000)) };
  }
  hits.push(now);
  windows.set(app.profileId, hits);
  return { ok: true };
}

export function resetRpmWindowsForTests(): void { windows.clear(); }

// ── Ledgers ────────────────────────────────────────────────────────────────

export function recordAppRequest(profileId: number, outcome: 'success' | 'error' | 'rejected', latencyMs: number, now = new Date()): void {
  try {
    getDb().prepare(`INSERT INTO elp_app_usage_daily (profile_id, day, requests, success_count, error_count, rejected_count, latency_ms_total)
      VALUES (?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(profile_id, day) DO UPDATE SET
        requests = requests + 1,
        success_count = success_count + excluded.success_count,
        error_count = error_count + excluded.error_count,
        rejected_count = rejected_count + excluded.rejected_count,
        latency_ms_total = latency_ms_total + excluded.latency_ms_total`)
      .run(profileId, utcDay(now), outcome === 'success' ? 1 : 0, outcome === 'error' ? 1 : 0, outcome === 'rejected' ? 1 : 0, Math.max(0, Math.round(latencyMs)));
  } catch (e) {
    console.error('[ELP gateway] Failed to record app request:', (e as Error).message);
  }
}

export function recordAppTokens(profileId: number, platform: string, modelId: string, inputTokens: number, outputTokens: number, now = new Date()): void {
  const day = utcDay(now);
  const i = Math.max(0, Math.round(inputTokens || 0));
  const o = Math.max(0, Math.round(outputTokens || 0));
  try {
    const db = getDb();
    db.prepare(`INSERT INTO elp_app_usage_daily (profile_id, day, input_tokens, output_tokens) VALUES (?, ?, ?, ?)
      ON CONFLICT(profile_id, day) DO UPDATE SET input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens`)
      .run(profileId, day, i, o);
    db.prepare(`INSERT INTO elp_app_model_usage_daily (profile_id, day, platform, model_id, requests, input_tokens, output_tokens) VALUES (?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(profile_id, day, platform, model_id) DO UPDATE SET requests = requests + 1,
        input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens`)
      .run(profileId, day, platform, modelId, i, o);
  } catch (e) {
    console.error('[ELP gateway] Failed to record app tokens:', (e as Error).message);
  }
}

export interface AppUsageSummary {
  requests: number;
  successCount: number;
  errorCount: number;
  rejectedCount: number;
  inputTokens: number;
  outputTokens: number;
  avgLatencyMs: number | null;
}

export function appUsageSince(profileId: number, sinceDay: string): AppUsageSummary {
  const r = getDb().prepare(`SELECT COALESCE(SUM(requests),0) requests, COALESCE(SUM(success_count),0) s, COALESCE(SUM(error_count),0) e,
      COALESCE(SUM(rejected_count),0) rj, COALESCE(SUM(input_tokens),0) i, COALESCE(SUM(output_tokens),0) o, COALESCE(SUM(latency_ms_total),0) l
    FROM elp_app_usage_daily WHERE profile_id = ? AND day >= ?`).get(profileId, sinceDay) as Record<string, number>;
  const served = r.s + r.e;
  return {
    requests: r.requests,
    successCount: r.s,
    errorCount: r.e,
    rejectedCount: r.rj,
    inputTokens: r.i,
    outputTokens: r.o,
    avgLatencyMs: served > 0 ? Math.round(r.l / served) : null,
  };
}

export function appModelsSince(profileId: number, sinceDay: string): Array<{ platform: string; modelId: string; requests: number; inputTokens: number; outputTokens: number }> {
  return (getDb().prepare(`SELECT platform, model_id, SUM(requests) requests, SUM(input_tokens) i, SUM(output_tokens) o
    FROM elp_app_model_usage_daily WHERE profile_id = ? AND day >= ? GROUP BY platform, model_id ORDER BY requests DESC LIMIT 20`)
    .all(profileId, sinceDay) as Array<{ platform: string; model_id: string; requests: number; i: number; o: number }>)
    .map(r => ({ platform: r.platform, modelId: r.model_id, requests: r.requests, inputTokens: r.i, outputTokens: r.o }));
}
