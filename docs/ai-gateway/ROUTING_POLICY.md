# Routing Policy

## Routing categories

Send `model: "elp-<category>"`. These are internal aliases onto the router's
existing ranking presets, not claims that any provider serves a specific
proprietary model. Capability gates (vision, tools, structured output, context
window) apply automatically from the request content.

| Model | Routes to | Notes |
|---|---|---|
| `elp-auto` | `auto` | Balanced |
| `elp-fast` | `auto:fast` | Lowest latency |
| `elp-reasoning` | `auto:smart` | Strongest models first |
| `elp-coding` | `auto:smart` | Router also detects code tasks |
| `elp-research` | `auto:smart` | Inference only — no live web data implied |
| `elp-legal` | `auto:smart` | Citations must be verified against authoritative sources |
| `elp-document-analysis` | `auto:smart` | Long-context gate applies |
| `elp-structured-output` | `auto:reliable` | Send `response_format` to require JSON support |
| `elp-long-context` | `auto:smart` | Context gate from prompt size |
| `elp-multilingual` | `auto:smart` | |
| `elp-vision` | `auto` | Vision gate applies with images |
| `elp-agent` | `auto:reliable` | Tool gate applies with `tools` |
| embeddings | `/v1/embeddings` with `model: "auto"` or a family | Same provider gate |

`auto`, `auto:<axis>`, `auto:<chain>` and concrete catalog model ids also work.
The response header `X-ELP-Routing-Category` echoes the category used.

## Provider gate

For each request the router keeps only providers where `platformAllowed()` is
true:

| Data class \ provider class | permitted | conditional | unverified | dev_only | paid |
|---|---|---|---|---|---|
| public/internal, production app (strict) | ✅ | ✅ | ❌ | ❌ | only `allow_paid` |
| public/internal, production app (standard) | ✅ | ✅ | ✅ | ❌ | only `allow_paid` |
| public/internal, development app | ✅ | ✅ | ✅ | ✅ | only `allow_paid` |
| confidential | only providers on the confidential allowlist (empty by default) |||||

When the gate removes every candidate, the request fails with HTTP 403
`elp_no_eligible_provider`. **No paid fallback is attempted.** Critical work
is never silently downgraded: the router's own capability gates still refuse a
model that cannot serve the request.

## Failover

Unchanged FreeLLMAPI behaviour: on a retryable error the fallback loop tries
the next ranked model/key, with penalties, cooldowns and health tracking. The
provider gate applies on every hop.
