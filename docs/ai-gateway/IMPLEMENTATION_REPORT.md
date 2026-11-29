# Implementation Report — ELP AI Gateway

Date: 2026-11-29. Branch: `elp/gateway` on `dnawebai/elpgpttokens`.

**Overall status: built and tested; NOT deployed; platform integrations NOT
done.** The rollout is blocked by an expired Railway trial and by this
session's lack of GitHub access to push and to read the private platform
repos. Nothing in production was changed.

## Verified facts

| Item | Evidence |
|---|---|
| Production gateway up | `GET /api/public/status` on the Railway domain and on chat.elpgpt.com → 200 |
| No unauthenticated inference | `GET /v1/models` without a key → 401 |
| Production code | Railway deployment `dd8c08f7` runs commit `d2b9a069` (ELP GPT public chat, Stripe, premium allowance, live interpreter, pinned unified key) |
| `main` ≠ production | GitHub `main` is `b25cd32` and lacks ~19.6k lines of the ELP GPT work. An auto-deploy from `main` would remove paid features |
| Provider failures | Railway logs: OVH (1 key) in cooldown on gpt-oss-120b, gpt-oss-20b, Mistral-Small-3.2, Llama-3.3-70B. No enabled+healthy key for groq, nvidia, cloudflare, clod, electronhub, inferbase, dreamprompting, airforce |
| Platform sites up | iquash.com, elpgpt.com, grusdrinks.com/brandgrowth → 200 |
| Platform deployments | Vercel: `iquash` ← `dnawebai/iquash`; `grus-drinks` ← `dnawebai/grus-drinks` (active branch `feature/brandgrowth-cinematic-intelligence-2026-11-29`); `elp-gpt` ← `dnawebai/elp-gpt` |
| iQuash already uses FreeLLMAPI | Vercel env names `IQUASH_FREELLMAPI_API_KEY`, `IQUASH_FREELLMAPI_MODEL`, `IQUASH_FREE_ROUTERS` (values not read) |
| Upstream sync | 142 upstream commits merged onto `d2b9a069`; 7 conflicts resolved; ELP features preserved |
| Build / lint / tests | `npm run build` ✅, `npm run lint` ✅, server suite **478 files, 6,236 passed, 6 skipped, 0 failed** |
| Gateway tests | 21 HTTP integration tests + 2 real-router tests, all passing (see below) |

## What was built

See ARCHITECTURE.md. Four app identities (IQUASH, ELP_GPT, GRUS_BRANDGROWTH,
CLAUDE_CODE), each with:
- its own key (env-pinned), request tracking, usage ledger, RPM limit and
  daily cap
- its own model allowlist, allocation, priority, paid and confidential
  permissions
- independent rotation and revocation

On top of the identities:
- **Routing:** 12 routing categories.
- **Provider policy** enforced inside the router and the embeddings chain.
- **Cost protection:** a free-only default, no paid fallback, and
  `elpgpt-auto` blocked for app keys.
- **Data protection:** confidential refusal and optional PII redaction.
- **Admin:** an admin API and app self-service usage.

### Test evidence (`server/src/__tests__/integration/elp-gateway.test.ts`, `services/elp-gateway-router.test.ts`)

- Apps seeded 40/30/20/10. Re-bootstrap keeps operator policy.
- App key → 200 with `X-ELP-App`, and usage lands only in that app's ledger.
- Unified key unaffected.
- Production gate: cloudflare/google allowed; openai/anthropic (paid),
  nvidia/cohere (dev_only), groq (unverified) refused. Development gate allows
  dev_only and still refuses paid.
- **Real router:** a paid model ranked first is skipped for a production app
  and the free model is served. An all-ineligible chain → `elp_no_eligible_provider`.
- `elpgpt-auto` → 403. Model allowlist → 403. Categories rewritten.
- Confidential: refused unless the app is allowed **and** a provider is
  approved, and then only that provider.
- PII redaction of email, phone and SIN.
- RPM isolation between apps. Daily cap. Allocation redistribution,
  congestion throttling and the 70% ceiling.
- Unsupported endpoints → 403. Disabled app → 401.
- Admin API needs the dashboard session and never returns keys.
- Provision and rotate. Env-pinned rotate refused.

## Totals

| Metric | Value | Basis |
|---|---|---|
| Providers discovered (compiled) | 110 platform ids / 74 adapters | source |
| Providers activated by this work | 0 | no new keys could be added (needs dashboard + registration) |
| Providers with commercial status verified | 7 (cloudflare permitted; google conditional; nvidia, cohere, GitHub Models dev_only; anthropic/openai/perplexity paid) | official docs, see COMMERCIAL_ELIGIBILITY.md |
| Models discovered / tested in production | not measured | catalog lives in the production DB; no dashboard access |
| Verified free daily / monthly capacity | **not verified** | see TOKEN_CAPACITY.md |
| Advertised 10.1B tokens/month | **unverified**, not used |
| Successful production API requests through app keys | **0** | build not deployed |
| Actual inference cost added | $0 | nothing deployed |
| Infrastructure cost | unknown to the gateway | Railway trial expired; plan choice pending |
| Estimated avoided cost | formula only: tokens × reference $0.50/M in, $1.50/M out (configurable), labelled as an estimate | |

## Platform integration status

| Platform | Status | Blocker |
|---|---|---|
| iQuash | not integrated | private repo unreadable from this session; needs `IQUASH` key in Vercel (Preview first) |
| ELP GPT | public chat unchanged inside the gateway; server-side clients not integrated | private repo `dnawebai/elp-gpt` unreadable |
| GRUS BrandGrowth | not integrated | private repo; active parallel work on a feature branch today |
| Claude Code | config documented, not verified live | gateway build not deployed |

## Security audit results

- Keys hashed and encrypted with the existing key. No secret in git, docs,
  logs or API responses (tested for app keys and the unified key).
- Admin surface session-gated (tested). No unauthenticated `/v1` (verified
  live).
- Confidential data refused by default. PII redaction is available but
  documented as minimisation only.
- Endpoints without enforceable provider policy are refused for app keys.
- Two upstream CVE fixes included via the sync.

## GitHub / deployment references

- Local branch `elp/gateway`: `d21a260b` (upstream merge), `28e783b5`
  (gateway), `3a9e4f2e` (merge of `main`), followed by the docs commit.
  **Not pushed**: the git proxy refused (no GitHub account linked to this
  session).
- Production deployment untouched: Railway `dd8c08f7` (commit `d2b9a069`),
  rollback-capable.

## Actions requiring human intervention

1. **Railway:** pick a plan (trial expired). Financial decision.
2. **GitHub:** connect at https://claude.ai/connect-github and install the
   Claude GitHub App on `elpgpttokens`, `iquash`, `grus-drinks`, `elp-gpt`.
   Then a session can push `elp/gateway` and integrate the platforms.
3. **Provider keys:** register Cloudflare first, then Gemini, Groq and the
   rest (REGISTRATION_REQUIREMENTS.md).
4. **Commercial review:** confirm Groq/OpenRouter/Mistral free-tier terms for
   commercial use, then promote them via the admin API, or keep strict.
5. **Confidential provider:** decide whether any provider gets a DPA /
   zero-retention agreement for iQuash legal documents. Until then
   confidential traffic stays on iQuash's existing route.
6. **`main` hygiene:** merge production's code into `main` before any push to
   `main` (the gateway branch already contains it).

## Next steps once unblocked

1. Push `elp/gateway`; deploy to Railway pinned to its commit. Watch logs: the
   migration is additive and runs at boot.
2. Set `ELP_APP_KEY_*` variables. Verify with real requests per app:
   chat, stream, tools, structured output, `/v1/elp/usage`, a 429, a confidential refusal.
3. iQuash Preview → Production key swap. Then ELP GPT server clients, then
   BrandGrowth (coordinate with the active feature branch), then Claude Code.
4. Fast-forward `main` to the deployed commit.
