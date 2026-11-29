# Token Capacity

## Status: no account-specific capacity has been verified

Verifying capacity needs the providers' account dashboards or the gateway's
stored keys (dashboard login), and neither was available to this session.
Every figure below is labelled by how it was established. The **advertised
10.1 billion tokens/month is unverified** and is not used anywhere.

| Provider | Published free limit | Kind | Commercially eligible (strict) |
|---|---|---|---|
| Cloudflare Workers AI | 10,000 neurons/day, resets 00:00 UTC | published (official docs) | yes |
| Google Gemini (unpaid) | per-model RPM/RPD in AI Studio | published, varies by model, not checked per account | conditional |
| Groq | per-model, per-organisation RPM/RPD/TPM/TPD (third party cites 30 RPM / 14,400 RPD for some models) | third-party, unverified | no (unverified) |
| OpenRouter `:free` | 50 req/day, or 1,000/day after $10 lifetime credits; 20 req/min | published (official docs) | no (unverified) |
| Cohere trial | 1,000 calls/month; 20 req/min chat | published (official docs) | **no (dev_only)** |
| NVIDIA API catalog | unpublished, per-model rate limits | official statement that limits are unpublished | **no (dev_only)** |
| Cerebras trial | 1M tokens/day per model (if an existing trial key) | third-party, possibly stale | no (unverified) |
| OVH AI Endpoints | anonymous, rate-limited | observed: production key in cooldown | no (unverified) |

Where a provider publishes request limits and not token limits, only the
request limit is shown. No token figure is derived from it.

## Gateway pool setting

`elp_gateway_daily_pool_tokens` defaults to a **provisional 10,000,000
tokens/day**. It is a planning number for allocation shares, not a measured
capacity. `GET /api/elp-gateway/overview` reports `dailyPoolIsEstimate: true`
until the owner sets a verified value. Measured consumption comes from
`request_hourly` (all traffic) and the per-app ledgers.

## How to verify (after deploy)

1. `GET /api/elp-gateway/providers`: healthy credentials per provider.
2. FreeLLMAPI dashboard → Keys: provider-reported quota (`provider_quota_state`)
   where the provider exposes it.
3. Sum the commercially eligible daily limits, then set
   `PUT /api/elp-gateway/settings {"dailyPoolTokens": <verified>}`.
