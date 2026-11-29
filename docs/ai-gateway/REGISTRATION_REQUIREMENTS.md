# Registration Requirements (human action)

Each needs the account owner to sign up and create a key, then add it in the
FreeLLMAPI dashboard → Keys. Keys never go in git or chat. One account per
provider: never create duplicate accounts to multiply free quota (several
providers' terms forbid it, e.g. Mistral blocks multiple free accounts per
phone number).

Priority order by value for **production** traffic:

| # | Provider | Official key page | Notes |
|---|---|---|---|
| 1 | Cloudflare Workers AI | https://dash.cloudflare.com/profile/api-tokens | Commercially permitted. Needs account ID + API token with Workers AI permission. |
| 2 | Google Gemini | https://aistudio.google.com/app/apikey | Conditional: trains on unpaid data; not for EEA/UK/CH end users. |
| 3 | Groq | https://console.groq.com/keys | Review the free-plan commercial terms, then promote via the admin API. |
| 4 | OpenRouter | https://openrouter.ai/settings/keys | `:free` models; 50/day (1,000/day after $10 lifetime credits: a purchase, needs owner authorisation). |
| 5 | Mistral | https://console.mistral.ai/api-keys | Experiment plan trains on data. |
| 6 | Hugging Face | https://huggingface.co/settings/tokens | Monthly free inference credits. |
| 7 | SambaNova | https://cloud.sambanova.ai/apis | Review terms. |
| 8 | Z.ai (zhipu) | https://z.ai/manage-apikey/apikey-list | Review terms and data residency. |
| 9 | Cerebras | https://cloud.cerebras.ai | Free tier reportedly closed to new accounts. |
| — | NVIDIA | https://build.nvidia.com | **Development only** (Claude Code). |
| — | Cohere | https://dashboard.cohere.com/api-keys | **Development only** (trial). |
| — | OVH AI Endpoints | https://endpoints.ai.cloud.ovh.net | Already configured; key in cooldown. |

## Blocking actions for this rollout

1. **Railway plan.** The Railway trial has expired ("Your trial has expired.
   Please select a plan"). New environments/forks are refused. Choosing a plan
   is a financial decision for the owner.
2. **GitHub access for this Claude session.** Connect GitHub at
   https://claude.ai/connect-github and install the Claude GitHub App on
   `dnawebai/elpgpttokens`, `dnawebai/iquash`, `dnawebai/grus-drinks`,
   `dnawebai/elp-gpt`. Without it the session cannot push or read the private
   platform repos.
3. **Commit production's code to GitHub.** Production runs `d2b9a069`
   (`claude/hopeful-hawking-153rv2`), which is **not on `main`**. Railway
   auto-deploys `main`, so a push to `main` today would remove the ELP GPT
   public chat and Stripe subscriptions. The gateway branch contains
   production's code; merge it (or `d2b9a069`) into `main` before any `main`
   push.
