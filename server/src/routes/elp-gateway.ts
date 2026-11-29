/**
 * ELP AI Gateway admin API (mounted at /api/elp-gateway behind the dashboard
 * session gate) and the app self-service usage endpoint (GET /v1/elp/usage,
 * authenticated with the app's own key).
 *
 * Nothing here returns a provider credential or an app key, except the
 * one-time key returned by provision/rotate for dashboard-managed apps.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb, getSetting, setSetting } from '../db/index.js';
import {
  APP_DEFAULTS, APP_SLUGS, appModelsSince, appPolicyForToken, appTokensToday, appUsageSince, getApp,
  getDailyPoolTokens, listApps, poolTokensToday, provisionApp, setDailyPoolTokens, updateAppPolicy, utcDay,
  CONGESTION_THRESHOLD, DEV_CONGESTION_THRESHOLD, MAX_SINGLE_APP_SHARE, type AppPolicy,
} from '../services/elp-gateway/apps.js';
import {
  DEFAULT_PROVIDER_POLICIES, getCommercialMode, getConfidentialPlatforms, providerPolicyFor,
  setCommercialMode, setConfidentialPlatforms, setProviderOverride, type CommercialClass,
} from '../services/elp-gateway/policy.js';
import { ROUTING_CATEGORIES } from '../services/elp-gateway/request-shaping.js';

export const elpGatewayAdminRouter = Router();
export const elpGatewaySelfRouter = Router();

const PRICE_KEY = 'elp_gateway_reference_price_per_mtok';
/** Reference list price used ONLY to estimate avoided cost (USD per 1M tokens).
 *  An assumption, reported as such; override in settings. */
const DEFAULT_REFERENCE_PRICE = { input: 0.5, output: 1.5 };

function referencePrice(): { input: number; output: number } {
  try {
    const v = JSON.parse(getSetting(PRICE_KEY) ?? 'null');
    if (v && Number.isFinite(v.input) && Number.isFinite(v.output)) return v;
  } catch { /* default */ }
  return DEFAULT_REFERENCE_PRICE;
}

function avoidedCostUsd(inputTokens: number, outputTokens: number): number {
  const p = referencePrice();
  return Math.round(((inputTokens / 1e6) * p.input + (outputTokens / 1e6) * p.output) * 100) / 100;
}

function monthStart(now = new Date()): string {
  return `${now.toISOString().slice(0, 7)}-01`;
}

function appReport(app: AppPolicy) {
  const today = utcDay();
  const pool = getDailyPoolTokens();
  const todayUsage = appUsageSince(app.profileId, today);
  const monthUsage = appUsageSince(app.profileId, monthStart());
  const allocated = app.allocationPct != null ? Math.floor(pool * app.allocationPct / 100) : null;
  const consumed = appTokensToday(app.profileId);
  return {
    slug: app.slug,
    name: app.name,
    enabled: app.enabled,
    keySource: app.keySource,
    policy: {
      priority: app.priority,
      allocationPct: app.allocationPct,
      rpmLimit: app.rpmLimit,
      dailyTokenLimit: app.dailyTokenLimit,
      allowedModels: app.allowedModels,
      allowPaid: app.allowPaid,
      allowConfidential: app.allowConfidential,
      redactPii: app.redactPii,
    },
    quota: {
      allocatedTokensToday: allocated,
      consumedTokensToday: consumed,
      remainingAllocationToday: allocated != null ? Math.max(0, allocated - consumed) : null,
      hardCeilingTokensToday: Math.floor(pool * MAX_SINGLE_APP_SHARE),
    },
    today: { ...todayUsage, actualCostUsd: 0, estimatedAvoidedCostUsd: avoidedCostUsd(todayUsage.inputTokens, todayUsage.outputTokens) },
    month: { ...monthUsage, actualCostUsd: 0, estimatedAvoidedCostUsd: avoidedCostUsd(monthUsage.inputTokens, monthUsage.outputTokens) },
    activeModels: appModelsSince(app.profileId, monthStart()),
  };
}

// ── Overview ───────────────────────────────────────────────────────────────

elpGatewayAdminRouter.get('/overview', (_req: Request, res: Response) => {
  const db = getDb();
  const today = `${utcDay()} 00:00:00`;
  const month = `${monthStart()} 00:00:00`;
  const sum = (since: string) => db.prepare(`SELECT COALESCE(SUM(total_requests),0) r, COALESCE(SUM(success_count),0) s,
      COALESCE(SUM(error_count),0) e, COALESCE(SUM(input_tokens),0) i, COALESCE(SUM(output_tokens),0) o
      FROM request_hourly WHERE hour >= ?`).get(since) as Record<string, number>;
  const t = sum(today);
  const m = sum(month);
  const latency = db.prepare("SELECT AVG(latency_ms) a FROM requests WHERE status = 'success' AND created_at >= ?").get(today) as { a: number | null };
  const providers = db.prepare(`SELECT COUNT(DISTINCT platform) n FROM api_keys WHERE enabled = 1 AND status IN ('healthy','unknown')`).get() as { n: number };
  const models = db.prepare('SELECT COUNT(*) n FROM models WHERE enabled = 1').get() as { n: number } | undefined;
  const pool = getDailyPoolTokens();
  let premiumMicrosMonth = 0;
  try {
    premiumMicrosMonth = (db.prepare('SELECT COALESCE(SUM(premium_micros),0) p FROM elp_usage WHERE day >= ?').get(monthStart()) as { p: number }).p;
  } catch { premiumMicrosMonth = 0; }
  res.json({
    generatedAt: new Date().toISOString(),
    activeProviders: providers.n,
    enabledModels: models?.n ?? null,
    commercialMode: getCommercialMode(),
    pool: {
      dailyPoolTokens: pool,
      dailyPoolIsEstimate: getSetting('elp_gateway_daily_pool_tokens') == null,
      tokensUsedToday: poolTokensToday(),
      remainingToday: Math.max(0, pool - poolTokensToday()),
      congestionThreshold: CONGESTION_THRESHOLD,
      developmentCongestionThreshold: DEV_CONGESTION_THRESHOLD,
      maxSingleAppShare: MAX_SINGLE_APP_SHARE,
    },
    today: { requests: t.r, success: t.s, failed: t.e, inputTokens: t.i, outputTokens: t.o, avgLatencyMs: latency.a != null ? Math.round(latency.a) : null },
    month: { requests: m.r, success: m.s, failed: m.e, inputTokens: m.i, outputTokens: m.o },
    costs: {
      freeInferenceActualCostUsd: 0,
      // ELP GPT premium spend (paid providers for subscribers), separately reported.
      premiumInferenceEstimatedCostUsdMonth: Math.round(premiumMicrosMonth / 10_000) / 100,
      estimatedAvoidedCostUsdMonth: avoidedCostUsd(m.i, m.o),
      avoidedCostAssumption: { referencePricePerMTokUsd: referencePrice(), note: 'Estimate: tokens × reference list price. Not a measured saving.' },
      hostingCostNote: 'Railway hosting is billed by Railway and is not visible to the gateway.',
    },
    apps: listApps().map(appReport),
  });
});

// ── Apps ───────────────────────────────────────────────────────────────────

elpGatewayAdminRouter.get('/apps', (_req: Request, res: Response) => {
  const existing = new Set(listApps().map(a => a.slug));
  res.json({
    apps: listApps().map(appReport),
    notProvisioned: APP_SLUGS.filter(s => !existing.has(s)).map(s => ({ slug: s, ...APP_DEFAULTS[s] })),
  });
});

const slugParam = z.string().regex(/^[A-Za-z0-9_]{2,40}$/);

const policyPatch = z.object({
  enabled: z.boolean().optional(),
  priority: z.enum(['production', 'development']).optional(),
  allocationPct: z.number().min(0).max(100).nullable().optional(),
  rpmLimit: z.number().int().min(0).max(100_000).nullable().optional(),
  dailyTokenLimit: z.number().int().min(0).nullable().optional(),
  allowedModels: z.array(z.string().min(1).max(200)).max(200).nullable().optional(),
  allowPaid: z.boolean().optional(),
  allowConfidential: z.boolean().optional(),
  redactPii: z.boolean().optional(),
}).strict();

elpGatewayAdminRouter.patch('/apps/:slug', (req: Request, res: Response) => {
  const slug = slugParam.safeParse(req.params.slug);
  const patch = policyPatch.safeParse(req.body);
  if (!slug.success || !patch.success) {
    res.status(400).json({ error: { message: 'Invalid app policy update' } });
    return;
  }
  const updated = updateAppPolicy(slug.data, patch.data);
  if (!updated) { res.status(404).json({ error: { message: 'App not found' } }); return; }
  res.json(appReport(updated));
});

function provisionOrRotate(req: Request, res: Response): void {
  const slug = slugParam.safeParse(req.params.slug);
  if (!slug.success) { res.status(400).json({ error: { message: 'Invalid app slug' } }); return; }
  const existing = getApp(slug.data);
  if (existing?.keySource === 'env') {
    res.status(409).json({ error: { message: `${existing.slug}'s key is pinned by ELP_APP_KEY_${existing.slug}. Rotate it by changing that variable and redeploying.` } });
    return;
  }
  const { key } = provisionApp(slug.data);
  res.status(existing ? 200 : 201).json({ ...appReport(getApp(slug.data)!), key, keyNote: 'Shown once. Store it server-side only.' });
}

elpGatewayAdminRouter.post('/apps/:slug/provision', provisionOrRotate);
elpGatewayAdminRouter.post('/apps/:slug/rotate', provisionOrRotate);

// ── Providers ──────────────────────────────────────────────────────────────

elpGatewayAdminRouter.get('/providers', (_req: Request, res: Response) => {
  const db = getDb();
  const keyRows = db.prepare(`SELECT platform, COUNT(*) total, SUM(enabled) enabled,
      SUM(CASE WHEN enabled = 1 AND status = 'healthy' THEN 1 ELSE 0 END) healthy,
      MAX(last_checked_at) last_checked FROM api_keys GROUP BY platform`).all() as Array<Record<string, any>>;
  const cooldowns = new Map<string, number>();
  try {
    for (const r of db.prepare(`SELECT platform, COUNT(*) n FROM rate_limit_cooldowns WHERE expires_at_ms > ? GROUP BY platform`)
      .all(Date.now()) as Array<{ platform: string; n: number }>) cooldowns.set(r.platform, r.n);
  } catch { /* schema differs: omit */ }
  const modelRows = db.prepare('SELECT platform, COUNT(*) n, SUM(enabled) e FROM models GROUP BY platform').all() as Array<{ platform: string; n: number; e: number }>;
  const models = new Map(modelRows.map(r => [r.platform, r]));
  const platforms = new Set<string>([...keyRows.map(r => r.platform), ...Object.keys(DEFAULT_PROVIDER_POLICIES)]);
  const keyMap = new Map(keyRows.map(r => [r.platform, r]));
  res.json({
    commercialMode: getCommercialMode(),
    confidentialPlatforms: getConfidentialPlatforms(),
    providers: [...platforms].sort().map(platform => {
      const k = keyMap.get(platform);
      const pol = providerPolicyFor(platform);
      return {
        platform,
        credentials: k ? { total: k.total, enabled: k.enabled ?? 0, healthy: k.healthy ?? 0, lastCheckedAt: k.last_checked } : { total: 0, enabled: 0, healthy: 0, lastCheckedAt: null },
        operational: (k?.healthy ?? 0) > 0,
        modelsTotal: models.get(platform)?.n ?? 0,
        modelsEnabled: models.get(platform)?.e ?? 0,
        activeCooldowns: cooldowns.get(platform) ?? 0,
        commercial: pol.commercial,
        commercialOverridden: pol.overridden,
        trainsOnData: pol.trainsOnData,
        confidentialApproved: pol.confidentialApproved,
        conditions: pol.conditions ?? null,
        source: pol.source ?? null,
      };
    }),
  });
});

const classSchema = z.object({ commercial: z.enum(['permitted', 'conditional', 'dev_only', 'paid', 'unverified']).nullable() }).strict();

elpGatewayAdminRouter.put('/providers/:platform/policy', (req: Request, res: Response) => {
  const platform = String(req.params.platform);
  const parsed = classSchema.safeParse(req.body);
  if (!/^[a-z0-9-]{2,40}$/.test(platform) || !parsed.success) {
    res.status(400).json({ error: { message: 'Invalid provider policy' } });
    return;
  }
  try {
    setProviderOverride(platform, parsed.data.commercial as CommercialClass | null);
  } catch (e) {
    res.status(400).json({ error: { message: (e as Error).message } });
    return;
  }
  res.json({ platform, ...providerPolicyFor(platform) });
});

elpGatewayAdminRouter.put('/confidential-platforms', (req: Request, res: Response) => {
  const parsed = z.object({ platforms: z.array(z.string().regex(/^[a-z0-9-]{2,40}$/)).max(50) }).strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: { message: 'Invalid platform list' } }); return; }
  setConfidentialPlatforms(parsed.data.platforms);
  res.json({ confidentialPlatforms: getConfidentialPlatforms() });
});

elpGatewayAdminRouter.put('/settings', (req: Request, res: Response) => {
  const parsed = z.object({
    dailyPoolTokens: z.number().int().positive().optional(),
    commercialMode: z.enum(['strict', 'standard']).optional(),
    referencePricePerMTok: z.object({ input: z.number().min(0), output: z.number().min(0) }).strict().optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: { message: 'Invalid gateway settings' } }); return; }
  if (parsed.data.dailyPoolTokens) setDailyPoolTokens(parsed.data.dailyPoolTokens);
  if (parsed.data.commercialMode) setCommercialMode(parsed.data.commercialMode);
  if (parsed.data.referencePricePerMTok) setSetting(PRICE_KEY, JSON.stringify(parsed.data.referencePricePerMTok));
  res.json({ dailyPoolTokens: getDailyPoolTokens(), commercialMode: getCommercialMode(), referencePricePerMTok: referencePrice() });
});

elpGatewayAdminRouter.get('/routing-categories', (_req: Request, res: Response) => {
  res.json({ categories: ROUTING_CATEGORIES });
});

// ── App self-service ───────────────────────────────────────────────────────

function bearer(req: Request): string | undefined {
  return req.headers.authorization?.replace(/^Bearer\s+/i, '').trim()
    || (Array.isArray(req.headers['x-api-key']) ? req.headers['x-api-key'][0] : req.headers['x-api-key'])?.trim()
    || undefined;
}

elpGatewaySelfRouter.get('/elp/usage', (req: Request, res: Response) => {
  const app = appPolicyForToken(bearer(req));
  if (!app || !app.enabled) {
    res.status(401).json({ error: { message: 'An ELP app key is required', type: 'authentication_error' } });
    return;
  }
  res.json(appReport(app));
});

elpGatewaySelfRouter.get('/elp/routing-categories', (req: Request, res: Response) => {
  const app = appPolicyForToken(bearer(req));
  if (!app || !app.enabled) {
    res.status(401).json({ error: { message: 'An ELP app key is required', type: 'authentication_error' } });
    return;
  }
  res.json({ categories: ROUTING_CATEGORIES });
});
