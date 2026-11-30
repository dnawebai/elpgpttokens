/**
 * ELP AI Gateway — provider usage policy.
 *
 * Every provider is classified for COMMERCIAL ELIGIBILITY of its free tier:
 *
 *   permitted    the provider's own terms allow production/commercial use of
 *                the free allocation
 *   conditional  permitted with conditions that the gateway cannot check for
 *                the caller (see `conditions`); allowed for production apps
 *                only on public/internal data
 *   dev_only     the provider's terms restrict the free tier to development,
 *                testing or evaluation — never production
 *   paid         a paid, bring-your-own-key provider; blocked unless an app is
 *                explicitly granted allow_paid
 *   unverified   commercial terms not confirmed; production apps are refused
 *                under the default `strict` policy
 *
 * The classification is a starting point taken from the providers' published
 * terms on 2026-11-29 (see docs/ai-gateway/COMMERCIAL_ELIGIBILITY.md). The
 * owner can override any provider from the admin API once they have reviewed
 * the terms for their own account — overrides live in the settings table.
 *
 * NO provider is approved for confidential data by default. Confidential
 * requests (legal documents, tax, identity) are refused unless the owner adds
 * a provider to the confidential allowlist after putting appropriate
 * contractual privacy protection (e.g. a DPA / zero-retention agreement) in
 * place.
 */
import { getSetting, setSetting } from '../../db/index.js';

export type CommercialClass = 'permitted' | 'conditional' | 'dev_only' | 'paid' | 'unverified';

export interface ProviderPolicy {
  commercial: CommercialClass;
  /** Provider may use prompts/outputs to train or improve its models. */
  trainsOnData: boolean | 'unknown';
  conditions?: string;
  source?: string;
}

/** Defaults from published terms. Anything not listed is `unverified`. */
export const DEFAULT_PROVIDER_POLICIES: Record<string, ProviderPolicy> = {
  anthropic: { commercial: 'paid', trainsOnData: false, source: 'ELP paid BYOK provider' },
  openai: { commercial: 'paid', trainsOnData: false, source: 'ELP paid BYOK provider' },
  perplexity: { commercial: 'paid', trainsOnData: false, source: 'ELP paid BYOK provider' },
  cloudflare: {
    commercial: 'permitted',
    trainsOnData: false,
    conditions: '10,000 neurons/day free; overage fails instead of billing unless Workers Paid is enabled.',
    source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
  },
  google: {
    commercial: 'conditional',
    trainsOnData: true,
    conditions: 'Unpaid tier: Google uses prompts and outputs to improve products and human reviewers may read them. '
      + 'Apps serving EEA, Switzerland or UK users may only use the paid tier. Never for confidential data.',
    source: 'https://ai.google.dev/gemini-api/terms',
  },
  nvidia: {
    commercial: 'dev_only',
    trainsOnData: true,
    conditions: 'API Trial Terms: trial purposes only, no production use or serving real end users.',
    source: 'https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317',
  },
  cohere: {
    commercial: 'dev_only',
    trainsOnData: 'unknown',
    conditions: 'Trial keys are not permitted for production or commercial purposes (1,000 calls/month).',
    source: 'https://cohere.com/pricing',
  },
  mistral: {
    commercial: 'unverified',
    trainsOnData: true,
    conditions: 'Experiment (free) plan requests may be used for training; production use is described as requiring a paid tier.',
    source: 'https://help.mistral.ai/en/articles/455206-how-can-i-try-the-api-for-free-with-the-experiment-plan',
  },
  groq: {
    commercial: 'unverified',
    trainsOnData: false,
    conditions: 'Free plan capped by per-model rate limits (429 on overage, no charge). Commercial terms of the free plan not confirmed.',
    source: 'https://console.groq.com/docs/rate-limits',
  },
  openrouter: {
    commercial: 'unverified',
    trainsOnData: 'unknown',
    conditions: ':free models: 50 req/day (1,000/day after $10 lifetime credits), 20 req/min. Upstream logging varies per model.',
    source: 'https://openrouter.ai/docs/api/reference/limits',
  },
  cerebras: {
    commercial: 'unverified',
    trainsOnData: 'unknown',
    conditions: 'Open free tier reportedly ended for new accounts in 2026; existing Free Trial keys have per-model limits.',
    source: 'https://inference-docs.cerebras.ai/support/rate-limits',
  },
};

export const PAID_PLATFORMS = new Set(
  Object.entries(DEFAULT_PROVIDER_POLICIES).filter(([, p]) => p.commercial === 'paid').map(([k]) => k),
);

const OVERRIDES_KEY = 'elp_gateway_provider_overrides';
const CONFIDENTIAL_KEY = 'elp_gateway_confidential_platforms';
const POLICY_MODE_KEY = 'elp_gateway_commercial_mode';

export type CommercialMode = 'strict' | 'standard';

let cache: { at: number; overrides: Record<string, CommercialClass>; confidential: Set<string>; mode: CommercialMode } | null = null;
const CACHE_MS = 10_000;

function load() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  let overrides: Record<string, CommercialClass> = {};
  let confidential = new Set<string>();
  // Owner decisions pinned in the environment (survive a diskless restart),
  // then any made through the admin API on top.
  overrides = envOverrides();
  try { overrides = { ...overrides, ...JSON.parse(getSetting(OVERRIDES_KEY) ?? '{}') }; } catch { /* keep env */ }
  try { confidential = new Set(JSON.parse(getSetting(CONFIDENTIAL_KEY) ?? '[]')); } catch { confidential = new Set(); }
  const modeRaw = getSetting(POLICY_MODE_KEY);
  const mode: CommercialMode = modeRaw === 'standard' ? 'standard' : 'strict';
  cache = { at: Date.now(), overrides, confidential, mode };
  return cache;
}

/** ELP_GATEWAY_PROVIDER_OVERRIDES='{"keenable":"permitted"}'. Invalid entries and
 *  any attempt to relabel a paid provider are ignored. */
export function envOverrides(env: NodeJS.ProcessEnv = process.env): Record<string, CommercialClass> {
  const out: Record<string, CommercialClass> = {};
  let parsed: unknown;
  try { parsed = JSON.parse(env.ELP_GATEWAY_PROVIDER_OVERRIDES ?? '{}'); } catch { return out; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  for (const [platform, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!/^[a-z0-9-]{2,40}$/.test(platform) || !VALID_CLASSES.includes(value as CommercialClass)) continue;
    if (PAID_PLATFORMS.has(platform) && value !== 'paid') continue;
    out[platform] = value as CommercialClass;
  }
  return out;
}

export function clearPolicyCache(): void { cache = null; }

export function getCommercialMode(): CommercialMode { return load().mode; }

export function setCommercialMode(mode: CommercialMode): void {
  setSetting(POLICY_MODE_KEY, mode);
  clearPolicyCache();
}

export function commercialClassFor(platform: string): CommercialClass {
  const { overrides } = load();
  if (overrides[platform]) return overrides[platform];
  return DEFAULT_PROVIDER_POLICIES[platform]?.commercial ?? 'unverified';
}

export function providerPolicyFor(platform: string): ProviderPolicy & { overridden: boolean; confidentialApproved: boolean } {
  const base = DEFAULT_PROVIDER_POLICIES[platform] ?? { commercial: 'unverified' as const, trainsOnData: 'unknown' as const };
  const { overrides, confidential } = load();
  return {
    ...base,
    commercial: overrides[platform] ?? base.commercial,
    overridden: overrides[platform] !== undefined,
    confidentialApproved: confidential.has(platform),
  };
}

const VALID_CLASSES: CommercialClass[] = ['permitted', 'conditional', 'dev_only', 'paid', 'unverified'];

export function setProviderOverride(platform: string, value: CommercialClass | null): void {
  const { overrides } = load();
  const next = { ...overrides };
  if (value === null) delete next[platform];
  else {
    if (!VALID_CLASSES.includes(value)) throw new Error(`Invalid commercial class: ${value}`);
    // Paid providers can never be relabelled free by an override.
    if (PAID_PLATFORMS.has(platform) && value !== 'paid') throw new Error(`${platform} is a paid provider`);
    next[platform] = value;
  }
  setSetting(OVERRIDES_KEY, JSON.stringify(next));
  clearPolicyCache();
}

export function getConfidentialPlatforms(): string[] { return [...load().confidential].sort(); }

export function setConfidentialPlatforms(platforms: string[]): void {
  setSetting(CONFIDENTIAL_KEY, JSON.stringify([...new Set(platforms)].sort()));
  clearPolicyCache();
}

export type DataClass = 'public' | 'internal' | 'confidential';

export function parseDataClass(raw: unknown): DataClass | null {
  if (raw === undefined || raw === null || raw === '') return 'public';
  const v = String(Array.isArray(raw) ? raw[0] : raw).trim().toLowerCase();
  if (v === 'public' || v === 'internal' || v === 'confidential') return v;
  if (v === 'sensitive' || v === 'legal' || v === 'tax' || v === 'pii') return 'confidential';
  return null;
}

export interface PlatformGateInput {
  priority: 'production' | 'development';
  allowPaid: boolean;
  dataClass: DataClass;
}

/**
 * Whether `platform` may serve a request with these properties. Used both at
 * the door (to explain refusals) and inside the router on every failover hop.
 */
export function platformAllowed(platform: string, gate: PlatformGateInput): boolean {
  const cls = commercialClassFor(platform);
  if (gate.dataClass === 'confidential') {
    if (!load().confidential.has(platform)) return false;
    if (cls === 'paid') return gate.allowPaid;
    return true;
  }
  if (cls === 'paid') return gate.allowPaid;
  if (gate.priority === 'development') return true;
  // Production workloads.
  if (cls === 'dev_only') return false;
  if (cls === 'permitted' || cls === 'conditional') return true;
  // unverified
  return getCommercialMode() === 'standard';
}
