# Model Inventory

The model catalog is synced at runtime from FreeLLMAPI's published catalog
(`services/catalog-sync.ts`) and lives in the production database. A fresh
install seeds 25 baseline models; production has more after catalog sync. The
exact production list needs the dashboard (`/api/models`), which this session
cannot reach without the operator's login. **No model count is claimed here.**

Once the gateway build is deployed, the full per-model view is available at:

- `GET /api/elp-gateway/providers`: per provider: models total/enabled,
  credential health, cooldowns, commercial class, confidential approval.
- `GET /v1/models` with an app key: models that app can discover.
- `GET /api/models`: full catalog with capabilities, context windows,
  tool/vision/structured-output support, ranks.

Models named in production logs: `ovh/gpt-oss-120b`, `ovh/gpt-oss-20b`,
`ovh/Mistral-Small-3.2-24B-Instruct-2506`, `ovh/Meta-Llama-3_3-70B-Instruct`
(all in cooldown on 2026-11-29).

ELP's premium routes (`services/elp-router.ts`): Claude Opus/Sonnet/Haiku 5.5,
GPT-6.1 Sol/Terra, GPT-6 Luna, Perplexity, GPT Image. **Paid.** Reachable only
through `elpgpt-auto`, explicit pins, or the public-chat subscriber routes;
never through app keys without `allow_paid`.
