# Commercial Eligibility

Classification of free tiers for **production, commercial, public SaaS** use,
from the providers' published terms as checked on 2026-11-29. "Unverified"
means the commercial terms of the free tier were not confirmed, **not** that use
is forbidden. The owner should read each provider's terms for their own account
and promote a provider with
`PUT /api/elp-gateway/providers/:platform/policy {"commercial": "permitted"}`.

| Provider | Class | Trains on data | Basis |
|---|---|---|---|
| Cloudflare Workers AI | permitted | no | 10,000 neurons/day free; overage fails rather than bills unless Workers Paid is enabled. [docs](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| Google Gemini (unpaid) | conditional | **yes** | Unpaid tier content is used to improve Google products and may be read by human reviewers. Apps serving EEA/Switzerland/UK users may only use paid services. Never confidential. [terms](https://ai.google.dev/gemini-api/terms) |
| NVIDIA API catalog | **dev_only** | yes | API Trial Terms: trial purposes only, no production use; serving real end users counts as production. [NIM FAQ](https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317) |
| Cohere (trial key) | **dev_only** | unknown | "Trial keys … are not permitted to be used for production or commercial purposes"; 1,000 calls/month. [pricing](https://cohere.com/pricing) |
| GitHub Models (free) | **dev_only** | — | "Not designed for production use cases." [docs](https://docs.github.com/en/github-models/use-github-models/prototyping-with-ai-models) (not a compiled FreeLLMAPI platform id) |
| Mistral (Experiment) | unverified | **yes** | Experiment-plan requests may be used for training; production described as requiring a paid tier. [help](https://help.mistral.ai/en/articles/455206-how-can-i-try-the-api-for-free-with-the-experiment-plan) |
| Groq (free plan) | unverified | no (third-party summary) | Rate-limited, 429 on overage, no charge. Commercial terms of the free plan not confirmed. [limits](https://console.groq.com/docs/rate-limits) |
| OpenRouter `:free` | unverified | varies by upstream | 50 req/day (1,000/day after $10 lifetime credits), 20 req/min. [limits](https://openrouter.ai/docs/api/reference/limits) |
| Cerebras | unverified | unknown | Open free tier reportedly ended for new accounts in 2026; existing trial keys have per-model limits. [limits](https://inference-docs.cerebras.ai/support/rate-limits) |
| Anthropic, OpenAI, Perplexity | paid | no (API terms) | ELP's paid BYOK providers. Blocked for app keys unless `allow_paid`. Overrides cannot relabel them as free. |
| All other compiled providers (~95) | unverified | unknown | Not reviewed in this pass. |

## Effect under the default `strict` mode

Production apps (iQuash, ELP GPT, GRUS) may use only **Cloudflare** and
**Gemini (non-confidential, non-EEA/UK/CH users)** until the owner promotes more
providers. Claude Code (development) may use every non-paid provider.

This is deliberately conservative. It follows the mandate rule that free
developer accounts must not carry commercial production traffic unless the
provider explicitly permits it. Switching to `standard` mode
(`PUT /api/elp-gateway/settings {"commercialMode":"standard"}`) admits
`unverified` providers for production and keeps `dev_only` and `paid` blocked.
That is a business/legal decision for the owner.

## Legal document processing

No free provider is approved for confidential legal, tax or identity data. The
Gemini unpaid tier explicitly allows human review of content. Confidential
iQuash workflows must stay on their current approved path (iQuash's existing
paid/contracted providers) until a provider with a DPA / zero-retention
agreement is added to the confidential allowlist.
