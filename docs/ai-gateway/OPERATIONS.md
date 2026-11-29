# Operations

## Admin API (dashboard session required)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/elp-gateway/overview` | Global totals, pool, costs, per-app reports |
| GET | `/api/elp-gateway/apps` | Apps + unprovisioned defaults |
| PATCH | `/api/elp-gateway/apps/:slug` | `enabled, priority, allocationPct, rpmLimit, dailyTokenLimit, allowedModels, allowPaid, allowConfidential, redactPii` |
| POST | `/api/elp-gateway/apps/:slug/provision` · `/rotate` | Mint a key (dashboard-managed apps; refused for env-pinned) |
| GET | `/api/elp-gateway/providers` | Credential health, models, cooldowns, commercial class |
| PUT | `/api/elp-gateway/providers/:platform/policy` | `{"commercial": "permitted"|…|null}` |
| PUT | `/api/elp-gateway/confidential-platforms` | `{"platforms": [...]}` |
| PUT | `/api/elp-gateway/settings` | `dailyPoolTokens`, `commercialMode`, `referencePricePerMTok` |

Emergency stop for one app: `PATCH /apps/:slug {"enabled": false}`. For all
production apps on unverified providers: `commercialMode: "strict"` (default).

## Quota mechanics

- Daily window is UTC. App usage = its ledger. Pool usage = all gateway
  traffic (`request_hourly`).
- An app over its allocation keeps working while pool usage is below 80%
  (60% for development apps). That is dynamic redistribution of unused
  capacity. Above that it gets 429 `elp_app_allocation`.
- Hard ceiling: 70% of the pool per app (`elp_app_pool_ceiling`).
- Optional per-app hard cap `dailyTokenLimit` (`elp_app_daily_limit`).
- RPM is in-memory per instance (single replica today).

## Error codes (all JSON `error.code`)

`elp_endpoint_not_enabled`, `elp_invalid_data_class`,
`elp_confidential_not_permitted`, `elp_no_confidential_provider`,
`elp_paid_not_permitted`, `elp_model_not_permitted`, `elp_app_rate_limited`,
`elp_app_daily_limit`, `elp_app_pool_ceiling`, `elp_app_allocation`,
`elp_no_eligible_provider`.

## Upstream synchronisation

```bash
git remote add upstream https://github.com/tashfeenahmed/freellmapi.git
git fetch upstream main
git checkout -b sync/upstream-$(date +%Y%m%d) <production-branch>
git merge upstream/main
```

ELP code lives in new files (`services/elp-gateway/*`, `middleware/elp-app-gateway.ts`,
`routes/elp-gateway.ts`, `services/elp-router.ts`, `routes/public.ts`, …).
Upstream files carry small, commented hooks. Expected conflicts are the
migration lists (`db/migrate/defaults.ts`, roundtrip test): keep both sides,
ordered by filename date. Then `npm install`, `npm run lint`, `npm run build`,
`npm test -w server`. Never deploy upstream directly over production.

Last sync: upstream `6a5705a8` (142 commits) merged 2026-11-29.

## Deploying

Railway service `freellmapi` deploys from `dnawebai/elpgpttokens`. Production
runs `d2b9a069`, which is not on `main` (see REGISTRATION_REQUIREMENTS.md).
Recommended: push `elp/gateway`, deploy it pinned by commit
(`connect-service-source` with `commitSha`), verify, then fast-forward `main`
to it. Rollback: redeploy the previous deployment (`dd8c08f7…`, rollback-capable).
