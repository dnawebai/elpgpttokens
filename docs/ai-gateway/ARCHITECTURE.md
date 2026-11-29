# ELP AI Gateway — Architecture

One FreeLLMAPI deployment serves every ELP platform. There is no per-platform
installation.

```
iQuash (Vercel, server-side) ─┐
ELP GPT (Railway/Vercel)  ────┤  ELP app key (sk-cp-…)   ┌─ elp-app-gateway middleware ─┐
GRUS BrandGrowth (Vercel) ────┼──────────────────────────▶│ enabled · endpoint allowlist │
Claude Code (developer)  ─────┘  HTTPS                    │ data class · paid block      │
                                                          │ category alias · model ACL   │
Unified key / public chat ─────────── unchanged ────────▶ │ RPM · daily cap · allocation │
                                                          └──────────────┬───────────────┘
                                                                         ▼
                                       FreeLLMAPI router (routeRequest) — provider gate applied
                                       on every failover hop · health · cooldowns · key rotation
                                                                         ▼
                                              eligible providers (free / paid when authorised)
```

## Components

| Component | File | Role |
|---|---|---|
| App registry and ledgers | `server/src/services/elp-gateway/apps.ts` | App identities, env-pinned keys, quotas, RPM, per-app daily usage |
| Provider policy | `server/src/services/elp-gateway/policy.ts` | Commercial eligibility, paid platforms, confidential allowlist |
| Request shaping | `server/src/services/elp-gateway/request-shaping.ts` | `elp-<category>` aliases, model allowlist matching, PII redaction |
| Gateway middleware | `server/src/middleware/elp-app-gateway.ts` | Enforcement for `/v1` and `/v1beta` |
| Router hook | `server/src/services/router.ts` (`routeRequest`) | Drops providers the app may not use, on every hop |
| Embeddings hook | `server/src/services/embeddings.ts` | Same provider gate for embeddings |
| Token ledger hook | `server/src/lib/request-log.ts` | Writes tokens to the app ledger |
| Admin API | `server/src/routes/elp-gateway.ts` | `/api/elp-gateway/*` (dashboard session) and `GET /v1/elp/usage` |
| Migration | `server/src/db/migrations/20261129_000001_elp_gateway_apps.ts` | Policy columns and ledgers |

## What already existed and was reused

FreeLLMAPI already provides: an OpenAI-compatible API (`/v1/chat/completions`,
`/v1/completions`, `/v1/embeddings`, `/v1/models`), an Anthropic Messages API
(`/v1/messages`, used by Claude Code), the OpenAI Responses API, a native Gemini
surface (`/v1beta`), streaming, tool calling, structured output, vision gates,
context-window gates, automatic failover, key health checks, cooldowns,
provider quota observation, request analytics, and hashed, revocable client
profile keys. The gateway layer adds only what was missing: per-app policy,
quotas, attribution and commercial/confidential routing.

## Design rules

- **No behaviour change for existing credentials.** The unified key, plain
  client profiles and URL tokens bypass the gateway middleware entirely.
- **Fail closed.** If the gateway cannot enforce an app's policy on an
  endpoint, the endpoint is refused for app keys.
- **Policy inside the router.** Provider exclusions apply to every failover
  hop, so fallback can never reach a paid or ineligible provider.
- **Small hooks into upstream files.** Upstream files gained 3–10 lines each;
  all logic lives in new files to keep upstream merges simple (see OPERATIONS.md).
