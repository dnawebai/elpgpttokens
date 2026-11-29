# Provider Inventory

## Compiled into the gateway (source of truth: `shared/types.ts` `Platform`)

110 platform identifiers; 74 provider adapter modules in
`server/src/providers/`, plus the generic OpenAI-compatible adapter used by
many of them. Includes every provider named in the mandate that FreeLLMAPI
supports: google (Gemini), groq, cerebras, nvidia, openrouter, mistral,
huggingface, cloudflare, cohere, zhipu (Z.ai), opencode (OpenCode Zen), ovh,
sambanova, pollinations, plus ~95 others. Together AI, Fireworks AI and
DeepInfra are **not** built-in platforms (they can be added as `custom`
OpenAI-compatible endpoints, but none offers an ongoing free tier).
GitHub Models is not a built-in platform.

## Production state (from Railway logs, 2026-11-29 20:00–21:46 UTC)

The gateway's periodic probe reports models it cannot route. It does not list
healthy providers, so "configured and healthy" cannot be read from logs, and
the key list needs dashboard access (not available to this session).

| Provider | State in production | Diagnosis |
|---|---|---|
| ovh | 1 key, **cooldown** on all 4 models (gpt-oss-120b, gpt-oss-20b, Mistral-Small-3.2-24B, Llama-3.3-70B) | One shared key in cooldown explains all four "model failures". OVH anonymous/free access is rate-limited; the cooldown re-probes automatically. |
| groq | **no enabled+healthy key** | Not a code fault: no usable credential is stored. Needs a key (REGISTRATION_REQUIREMENTS.md). |
| nvidia | **no enabled+healthy key** | Same. Also dev_only for production traffic. |
| cloudflare | **no enabled+healthy key** | Same. Highest-value free production provider; register it first. |
| clod, electronhub, inferbase, dreamprompting, airforce | no enabled+healthy key | Same. |

"Exhausted fallback routing" in earlier logs follows directly: the remaining
healthy pool is small, and the OVH models sit in cooldown.

## What was repaired in code

- 142 upstream commits merged, including: Cloudflare neuron metering that
  keeps the free 10K/day free (#2016, #1817), Gemini/Ollama streamed usage
  reporting (#2128), round-robin key selection (#2022), "unverifiable key"
  state shown as neutral (#2146), `max_completion_tokens` retry (#2056), two
  CVE fixes (CVE-2026-84375, CVE-2026-90711), bare `/v1` POST handling (#2157).
- Provider credentials cannot be fixed in code. They need keys (see
  REGISTRATION_REQUIREMENTS.md).
