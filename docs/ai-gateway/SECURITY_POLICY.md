# Security and Privacy Policy

## Credentials
- Each app has its own `sk-cp-…` key. Keys are stored as SHA-256 hashes (for
  auth) and AES-GCM encrypted copies (for masked display) under the existing
  `ENCRYPTION_KEY`, which is unchanged.
- Production keys are pinned from Railway variables `ELP_APP_KEY_<SLUG>` and
  copied only into each platform's **server-side** environment. They must
  never appear in browser bundles, `NEXT_PUBLIC_*` variables, git, logs or docs.
- A disabled app key gets the same `401 Invalid API key` as an unknown key.
- The master unified key (`FREEAPI_UNIFIED_API_KEY`) stays in place until every
  dependent app has migrated and been verified; it is not distributed further.
- Rotation: change the variable and redeploy (env-pinned), or
  `POST /api/elp-gateway/apps/:slug/rotate` (dashboard-managed). Revocation:
  `PATCH /api/elp-gateway/apps/:slug {"enabled": false}`.

## Admin surface
- `/api/elp-gateway/*` sits behind the existing dashboard session gate
  (`requireAuth`). App keys and the unified key are rejected there (tested).
- No endpoint returns a provider credential or an existing app key. The only
  key ever returned is a newly minted one from provision/rotate.

## Data protection
- `X-ELP-Data-Class: public | internal | confidential` (aliases: `sensitive`,
  `legal`, `tax`, `pii` → confidential). Unknown values → 400.
- Confidential requests require `allow_confidential` on the app **and** a
  provider on the confidential allowlist. The allowlist is **empty by
  default**: no free provider has a contractual privacy agreement with ELP.
  Confidential requests are refused before anything is forwarded.
- Optional PII redaction (`redact_pii` per app, or `X-ELP-Redact: pii` per
  request) replaces emails, phone numbers, card/account numbers, IBANs,
  SSN/SIN. It is data minimisation, not anonymisation: names and free-text
  identifiers remain, so it does not make confidential documents safe to send.
- Endpoints where provider policy cannot be enforced (images, video, audio,
  search, rerank, decisions, moderations) are refused for app keys.
- No response caching is added by the gateway. FreeLLMAPI's own response cache
  is keyed per credential scope; confidential traffic is refused outright.

## Transport and logging
- HTTPS via Railway and the custom domain. `/v1` without a key returns 401
  (verified against production on 2026-11-29).
- Request logs store platform, model, tokens, latency and status. The gateway
  logs app slugs, never key values. Warnings about invalid `ELP_APP_KEY_*`
  values name the variable, never the value.

## Rollback
- Every Railway deployment is retained; `canRollback` is true for the current
  production deployment. The migration is additive (new columns/tables) and
  reversible (`down`).
