# Platform Integrations

Base URL: `https://chat.elpgpt.com/v1` (or the Railway domain). Every call is
**server-side only**, with `Authorization: Bearer $ELP_GATEWAY_KEY`.

| App | Slug | Priority | Allocation | RPM | Paid | Confidential |
|---|---|---|---|---|---|---|
| iQuash | `IQUASH` | production | 40% | 120 | no | no (until a provider is approved) |
| ELP GPT | `ELP_GPT` | production | 30% | 120 | no | no |
| GRUS BrandGrowth | `GRUS_BRANDGROWTH` | production | 20% | 60 | no | no |
| Claude Code | `CLAUDE_CODE` | development | 10% | 60 | no | no |

Allocations are provisional starting values, not purchased capacity.

## Provisioning (operator)

Generate one key per app (`sk-cp-` + 48 hex chars), e.g.
`node -e "console.log('sk-cp-'+require('crypto').randomBytes(24).toString('hex'))"`,
then set it in **two places only**:

1. Railway → freellmapi → Variables: `ELP_APP_KEY_IQUASH`, `ELP_APP_KEY_ELP_GPT`,
   `ELP_APP_KEY_GRUS_BRANDGROWTH`, `ELP_APP_KEY_CLAUDE_CODE`.
2. The consuming platform's server-side env (below).

## iQuash (`dnawebai/iquash`, Vercel project `iquash`)

iQuash already integrates FreeLLMAPI through `IQUASH_FREELLMAPI_API_KEY` /
`IQUASH_FREELLMAPI_MODEL` (with `IQUASH_FREE_ROUTERS`,
`IQUASH_FREE_ASSISTANT`). Migration:

1. Set `IQUASH_FREELLMAPI_API_KEY` = the `IQUASH` app key in a **Preview**
   environment first; keep the unified key in Production until verified.
2. Send `X-ELP-Data-Class` on every gateway call:
   - `public`: general conversation, translation, public-law research,
     customer support.
   - `confidential`: anything containing a member's documents, matters,
     identity, tax or financial data. The gateway **refuses** these today
     (no approved provider), so they must stay on iQuash's existing
     contracted route. This preserves the investigation-first workflow and
     its professional-review safeguards: fallback cannot bypass them.
3. Optionally `X-ELP-Redact: pii` for public-class traffic that may carry
   incidental contact details.
4. Use `elp-legal` / `elp-document-analysis` / `elp-structured-output` /
   `elp-multilingual` as the model. Legal citations still go through iQuash's
   own verification against authoritative sources.

## ELP GPT (`dnawebai/elp-gpt` on Vercel + the gateway's own `/chat`)

The public chat at chat.elpgpt.com already runs **inside** the gateway (not an
app-key client) and is unchanged: subscribers' paid routes, Stripe and premium
allowances are preserved. For server-side ELP GPT services calling the gateway,
use the `ELP_GPT` key with `auto` or `elp-*` categories. `elpgpt-auto` (paid
routing) is refused for app keys unless the operator grants `allowPaid`.
Responses report the actual served model (`model` field), so disclosure is
truthful.

## GRUS BrandGrowth (`dnawebai/grus-drinks`, Vercel project `grus-drinks`)

Use the `GRUS_BRANDGROWTH` key for **analysis only**: classification,
extraction, sentiment, positioning, proposal drafting. Live data (websites,
social APIs, maps, wine platforms) must come from BrandGrowth's existing
retrieval services. Free tokens do not include data access. Pass the retrieved
data in the prompt, and keep BrandGrowth's labelling of verified data vs.
estimates vs. simulations. Use `response_format` with `elp-structured-output`
for machine-read results.

## Claude Code

```bash
export ANTHROPIC_BASE_URL="https://chat.elpgpt.com"
export ANTHROPIC_AUTH_TOKEN="<CLAUDE_CODE app key>"
```

Claude Code's model names (`claude-sonnet-*`, etc.) map to `auto` on the free
pool (Anthropic model map). The served models are **not** Claude. To return to
native Claude, unset both variables. The existing Claude login is not touched.

## Self-service usage

`GET /v1/elp/usage` with the app key returns that app's quota, usage, models
and estimated avoided cost.

## Status (2026-11-30)

### iQuash: switched (production + preview)
iQuash calls FreeLLMAPI only as its `freellmapi` router in
`lib/ai/direct-fallback.ts`; with `IQUASH_FREE_ROUTERS=all` (production) members'
and visitors' words reach it. No code change was needed:

| Vercel variable | Value |
|---|---|
| `IQUASH_FREELLMAPI_URL` (new, plain) | `https://http--elp-gateway--8fdjjpqnfkxy.code.run/v1` |
| `IQUASH_FREELLMAPI_API_KEY` (sensitive) | the `IQUASH` app key (pasted by the owner from Northflank) |
| `IQUASH_FREELLMAPI_MODEL` (unchanged) | `gpt-oss-120b,...` → resolves to Cloudflare `@cf/openai/gpt-oss-120b` |

Effect: iQuash's free route is now policy-enforced (commercially permitted
providers only, Cloudflare today) instead of the unified-key pool that included
non-production providers. When Cloudflare's daily allowance is exhausted the
gateway refuses and iQuash falls through to its other configured routes.
Rollback: delete `IQUASH_FREELLMAPI_URL`, restore the previous key, redeploy.

### ELP GPT, GRUS BrandGrowth: not yet switched
Their repos have not been attached to this session; keys are ready in
Northflank (`ELP_APP_KEY_ELP_GPT`, `ELP_APP_KEY_GRUS_BRANDGROWTH`).
