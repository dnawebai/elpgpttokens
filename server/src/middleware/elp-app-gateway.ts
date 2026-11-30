/**
 * ELP AI Gateway — per-application enforcement for /v1 and /v1beta.
 *
 * Runs before the inference routers. A request authenticated with an ELP app
 * key (a client-profile key that carries an app_slug) is checked against its
 * app's policy; every other credential (the unified key, plain client
 * profiles, URL tokens) passes through untouched, so existing integrations
 * keep their current behaviour.
 *
 * Order of checks: enabled → endpoint allowlist → data class → paid model →
 * routing category / model allowlist → RPM → daily quota / allocation. Then
 * the app's provider gate is attached to the request scope, where the router
 * and the embeddings chain apply it on every failover hop.
 */
import type { NextFunction, Request, Response } from 'express';
import { appPolicyForToken, checkQuota, checkRpm, recordAppRequest, type AppPolicy } from '../services/elp-gateway/apps.js';
import { parseDataClass, platformAllowed, getConfidentialPlatforms, type DataClass } from '../services/elp-gateway/policy.js';
import { modelAllowed, redactRequestBody, resolveRoutingCategory } from '../services/elp-gateway/request-shaping.js';
import { setRequestElpApp } from '../lib/client-context.js';

const ELP_AUTO = 'elpgpt-auto';

/** Inference endpoints where the provider gate is enforced end to end. */
const ENFORCED_POST = [
  /^\/chat\/completions\/?$/,
  /^\/completions\/?$/,
  /^\/messages(\/count_tokens)?\/?$/,
  /^\/responses\/?$/,
  /^\/embeddings\/?$/,
  /^\/search\/?$/,
  /^\/models\/[^/]+:(generateContent|streamGenerateContent|countTokens|embedContent|batchEmbedContents)$/,
];

function extractToken(req: Request): string | undefined {
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
  if (bearer) return bearer;
  for (const h of ['x-api-key', 'x-goog-api-key']) {
    const v = req.headers[h];
    const s = (Array.isArray(v) ? v[0] : v)?.trim();
    if (s) return s;
  }
  return undefined;
}

function reject(res: Response, app: AppPolicy, status: number, code: string, message: string, started: number): void {
  recordAppRequest(app.profileId, 'rejected', Date.now() - started);
  res.status(status).json({ error: { message, type: status === 429 ? 'rate_limit_error' : 'permission_error', code } });
}

export function elpAppGateway(req: Request, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  let app: AppPolicy | null;
  try {
    app = appPolicyForToken(token);
  } catch {
    app = null; // DB not ready or columns missing: behave as before.
  }
  if (!app) { next(); return; }

  const started = Date.now();
  res.setHeader('X-ELP-App', app.slug);

  if (!app.enabled) {
    // Same answer as an unknown key, so a revoked app learns nothing.
    res.status(401).json({ error: { message: 'Invalid API key', type: 'authentication_error' } });
    return;
  }

  const isPost = req.method === 'POST';
  if (isPost && !ENFORCED_POST.some(re => re.test(req.path))) {
    reject(res, app, 403, 'elp_endpoint_not_enabled', `The ${req.path} endpoint is not enabled for ELP app keys: the gateway cannot enforce `
      + 'the app\'s free-only and confidentiality policy on it. Use the unified key from a server-side operator tool instead.', started);
    return;
  }

  const dataClass: DataClass | null = parseDataClass(req.headers['x-elp-data-class']);
  if (!dataClass) {
    reject(res, app, 400, 'elp_invalid_data_class', 'X-ELP-Data-Class must be public, internal or confidential.', started);
    return;
  }
  if (dataClass === 'confidential') {
    if (!app.allowConfidential) {
      reject(res, app, 403, 'elp_confidential_not_permitted', `${app.slug} is not authorised to send confidential data through the gateway.`, started);
      return;
    }
    if (getConfidentialPlatforms().length === 0) {
      reject(res, app, 403, 'elp_no_confidential_provider', 'No provider is approved for confidential data. Confidential legal, tax and identity '
        + 'documents are not sent to free inference services without a contractual privacy agreement. The request was not forwarded.', started);
      return;
    }
  }

  const body = (isPost && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body as Record<string, unknown> : null;
  if (body) {
    const requested = typeof body.model === 'string' ? body.model : undefined;
    if (requested && requested.trim().toLowerCase() === ELP_AUTO && !app.allowPaid) {
      reject(res, app, 403, 'elp_paid_not_permitted', `${ELP_AUTO} routes to paid providers, which ${app.slug} is not authorised to use. Use "auto" or an elp-<category> model.`, started);
      return;
    }
    if (requested && !modelAllowed(requested, app.allowedModels)) {
      reject(res, app, 403, 'elp_model_not_permitted', `Model "${requested}" is not in ${app.slug}'s model access policy.`, started);
      return;
    }
    const category = resolveRoutingCategory(requested);
    if (category) {
      body.model = category;
      res.setHeader('X-ELP-Routing-Category', requested!.trim().toLowerCase());
    }
    const redactHeader = String(req.headers['x-elp-redact'] ?? '').toLowerCase();
    if (app.redactPii || redactHeader === 'pii') {
      const n = redactRequestBody(body);
      if (n > 0) res.setHeader('X-ELP-Redactions', String(n));
    }
  }

  const rpm = checkRpm(app);
  if (!rpm.ok) {
    res.setHeader('Retry-After', String(rpm.retryAfterSec));
    reject(res, app, 429, 'elp_app_rate_limited', `${app.slug} exceeded its ${app.rpmLimit} requests/minute limit.`, started);
    return;
  }

  if (isPost) {
    const quota = checkQuota(app);
    if (!quota.ok) {
      reject(res, app, quota.status, quota.code, quota.message, started);
      return;
    }
  }

  const gate = { priority: app.priority, allowPaid: app.allowPaid, dataClass };
  setRequestElpApp({ profileId: app.profileId, slug: app.slug, allowPlatform: platform => platformAllowed(platform, gate) });

  if (isPost) {
    const profileId = app.profileId;
    let recorded = false;
    const finish = () => {
      if (recorded) return;
      recorded = true;
      recordAppRequest(profileId, res.statusCode < 400 ? 'success' : 'error', Date.now() - started);
    };
    res.on('finish', finish);
    res.on('close', finish);
  }
  next();
}
