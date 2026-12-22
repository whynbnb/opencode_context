---
level: advanced
minutes: 6
summary: @opencode/ai protocol adaptation, streaming events, error classification, and retry policy.
tags: [AI SDK, Streaming, Retry, Error Classification, Usage]
questions:
  - What is the package structure and request execution flow of @opencode/ai?
  - How are errors returned by models classified into overflow, rate limit, or ordinary failure?
  - What is the retry backoff strategy and quota?
source: OpenCode v2.6.7 (adc7011828)
---
# @opencode/ai Request Channel and Retry

:::detail Scope and source
> Corresponding source: `packages/ai/src/{index,ai,effect,promise-api,effect-api}.ts`, `packages/ai/src/route/{client,executor,send,auth,transport/*}.ts`, `packages/ai/src/protocols/*`, `packages/ai/src/providers/*`, `packages/ai/src/provider-error.ts`, `packages/ai/src/cache-policy.ts`, `packages/core/src/model-retry.ts`, `packages/core/src/session/runner/retry.ts`

`@opencode/ai` is the sole boundary between Core and all providers: it encodes the unified `LLMRequest` message/tool/cache structure per protocol, sends HTTP or WebSocket requests, and normalizes responses into unified `StreamEvent` and `AIError`.
:::

## 1. Package Structure: From Request to Protocol

:::card Package structure and boundary
- `@opencode/ai` is the sole boundary between Core and all providers.
- Inside, it is split into schema, providers, protocols, route, cache policy, and cost estimation.
:::

:::card Public API
- `ai.generate` / `ai.stream` provide one-shot and streaming calls.
- `ai.loop` runs the tool loop automatically; `ai.text` returns only the final text.
- `ai.compact` handles native compaction; image/video/speech go through the same execution machinery.
:::

:::card Request processing chain
- Before encoding it handles async tools, tool history normalization, tool/reasoning updates, and cache breakpoints.
- Encoding produces URL/headers/body; `send` overlays body/query/header and applies Auth.
- `executor` layers TLS, timeouts, and custom fetch middleware; cost is estimated after stream events arrive.
:::

:::detail Package tree, public API, and request processing chain
```text
packages/ai/src/
├─ schema/          unified Message / ContentPart / ToolDefinition / LLMRequest / StreamEvent / AIError
├─ providers/       per-provider entry points: return a LanguageModel with auth and endpoint (chat / image / video / speech / …)
├─ protocols/       per-API codecs: openai-chat, openai-responses, anthropic-messages, gemini,
│                   bedrock-converse, open-responses, cohere-chat, mistral-chat …
├─ route/           request execution: Endpoint resolution, Auth signing, send, executor (timeout/TLS/fetch middleware),
│                   transport (HTTP and WebSocket pools), credential (credential resolution), media
├─ cache-policy.ts  maps CachePolicy ("auto" / "none" / explicit config) to the cache hints/breakpoints available per protocol
├─ tool-history.ts / tool-updates.ts / effort-updates.ts / async-tools.ts   tool history normalization and mid-stream updates
├─ cost.ts          estimates cost from model pricing and context tiers
└─ ai.ts / effect.ts two API sets: Promise version (default) and Effect version (`@opencode/ai/effect`)
```

The public API has three layers:

- `ai.generate(request)`: a single model call returning `{ message, usage?, finish }`;
- `ai.stream(request)`: the streaming version of the same call, producing protocol-independent `StreamEvent`s (text/reasoning deltas, tool call deltas, `step-start` / `step-finish`, `tool-result`, `finish`, etc.);
- `ai.loop(...)`: automatically runs the tool loop (when the model asks for a tool, execute it, send the result back and call the model again, until it stops calling tools); `ai.text` is a convenience wrapper when only the final text is wanted; there is also `ai.compact` for native compaction (`CompactionOperations` internally has only two operations, `endpoint` and `trigger`; `trigger` requests a checkpoint via `options.mechanism: "trigger"`), and `ai.image` / `video` / `speech` / `transcription` / `embedding` / `decision` go through the same request execution machinery.

Before `LLMRequest` enters protocol encoding, `route/client.ts` processes it in order: async tools (`applyAsyncTools`) → tool history normalization (`normalizeToolHistory`) → tool updates → reasoning effort updates → `cache-policy` injects cache breakpoints, then hands it to the protocol encoder to generate URL, headers, and body; `estimateCost` does not run before encoding, but instead estimates cost after the stream events `step-finish` / `finish` arrive and writes it into `usage.cost` (`source: "estimate"`). `send.ts` handles body overlays (`request.http.body`), query and header merging, and Auth application; `executor` layers on TLS, total timeout/header timeout/response body timeout, and custom `fetch` middleware.
:::

## 2. Error Classification: `classifyProviderFailure`

:::card Recoverable errors
- `ContextOverflow` / `PayloadTooLarge` trigger overflow compaction within the Step and rebuild the Step.
- Media count limits tighten the request media budget and retry.
- `RateLimit` / `Provider` / `Network` / `Timeout` are retryable; with `retryAfter`, delay accordingly (capped at 15 minutes).
:::

:::card Non-retryable errors and error details
- Auth, quota, content policy, and invalid request errors are generally not retryable; certificate verification failure is permanent.
- `Incomplete` is decided by the session layer: continue or report an error.
- Errors keep http status, rate limit details, and raw response body; only when no explanation text exists do they attach up to a 2000-character preview.
:::

:::detail Error classification table and notes
`provider-error.ts` normalizes the error texts and error codes of various vendors into a small set of reasons (`AIError.reason`):

| Reason | Source of determination (examples) | Upstream handling |
| --- | --- | --- |
| `ContextOverflow` | `isContextOverflowMessage` matches a large set of "context length / prompt too long / too many tokens" patterns (excluding false positives such as rate limits, quotas, invalid `max_tokens`); `PayloadTooLarge` matches request-body-too-large patterns | Triggers overflow compaction within the Step and rebuilds the Step (see [Execution Lifecycle](open:04-step-lifecycle)) |
| Media count limit exceeded | `MEDIA_LIMIT_CODES` and `mediaLimitPatterns` (`too many images` / `too much media`, etc.) | Tightens the request media budget and retries |
| `RateLimit` | HTTP 429, `retryAfterMs` (from `retry-after` / `retry-after-ms` response headers) | Retryable, delayed by `retryAfter` (capped at 15 minutes) |
| `Provider` | 5xx, overloaded, server error, etc. | Retryable (if `isRetryable`) |
| `Network` | Connection failure, DNS, TLS, unreachable | Retryable; certificate verification failure is a permanent error and is not retried |
| `Timeout` | Total timeout / header timeout / chunk timeout | Retryable but subject to a retry count cap |
| Auth / quota / content policy / invalid request | `AUTH_CODES`, `QUOTA_CODES`, `CONTENT_POLICY_CODES`, `INVALID_REQUEST_CODES`, etc. | Not retryable (or requires the user to handle credentials/quota/rewrite input) |
| `Incomplete` | Stream ends early or `ai.text` does not get a complete answer | Decided by the session layer whether to continue or report an error |

Failure reasons also carry the `http` status code, `retryAfterMs`, rate limit details `HttpRateLimitDetails` (parsing OpenAI `x-ratelimit-*` and Anthropic `anthropic-ratelimit-*` headers), and the raw response body `reason.body` (kept in full); only when no recognized provider explanation text is available does the error `message` include a response body preview of up to 2000 characters. Error messages prefer the explanation text returned by the provider; for HTML error pages they fall back to `Provider request failed with HTTP <status> (<method> <url>)`.
:::

## 3. Retry Policy: `ModelRetry`

:::card Normal backoff
- Exponential backoff starts at 2 seconds, per-interval cap 10 seconds, with jitter, up to 10 retries (total wait about 84 seconds).
- With `retryAfterMs`, use `max(backoff, retryAfter)`, with the latter capped at 15 minutes.
:::

:::card Special budgets
- Unreachable network errors use separate backoff: 2 seconds start, 30 seconds cap, up to 1 hour window, not consuming the normal quota.
- `Timeout` errors count up to 3 retries then stop; certificate failures are never retried.
:::

:::card One-shot calls
- `ONE_SHOT_RETRIES = 3`, retrying only errors confirmed not executed by the provider to avoid double billing.
- Streaming calls have partial output recorded by the session runner and are handled by their own rules.
:::

:::detail Full ModelRetry policy
`packages/core/src/model-retry.ts` decides whether **transport-layer failures** are retried and how long to wait (the session Step's recovery loop sits on top of it, see the context module):

- **Normal backoff**: exponential backoff starting at 2 seconds, per-interval cap of 10 seconds, with jitter, up to 10 retries (total wait about 84 seconds, jitter range about 67–101 seconds); if the error carries `retryAfterMs`, use `max(backoff, retryAfter)`, with the latter capped at 15 minutes.
- **Separate budget for unreachable networks**: `ENOTFOUND` / `EAI_AGAIN` / `ENETUNREACH` / `EHOSTUNREACH` / `ENETDOWN` (note: does not include `ECONNREFUSED` — a host answering means server-side state) use a different backoff: starting at 2 seconds, per-interval cap 30 seconds, window up to 1 hour, not consuming the normal retry quota.
- **Timeout count cap**: `Timeout` errors count up to `MAX_TIMEOUT_RETRIES = 3` times and are not retried further; certificate failures (`isCertificateFailure`) are never retried.
- **One-shot calls** (`ai.text` / image / decision and other stateless generation): `ONE_SHOT_RETRIES = 3`, and only errors for which it can be confirmed the provider did not execute the request are retried: `RateLimit`, `Provider` HTTP 503/529, explicitly not-sent `Network` failures (`ECONNREFUSED` / `ENOTFOUND` / `EAI_AGAIN`, etc.), or the response header `x-should-retry: true`, to avoid double billing.
- `retry()` only retries buffered calls from the beginning; failed attempts contribute no output; streaming calls have partial output recorded by the session runner and are handled by their own rules (see [Execution Lifecycle](open:04-step-lifecycle)).
:::

## 4. Usage, Cost, and Cache

:::card Usage and quota
- `step-finish` / `finish` carry usage; the session runner aggregates into `session.usage.recorded` and accumulates into projection columns.
- `claude-agent` quota errors keep the rejected window JSON and write it into `response.body`.
:::

:::card Cost estimation
- `estimateCost` estimates from route model pricing and this call's usage and writes `usage.cost`.
- The session layer falls back to `Model.Info.cost` by context tier and cache read/write; provider-reported cost takes priority.
:::

:::card Cache policy
- Default `auto` places cache breakpoints at the last tool definition, first/last system segments, and conversation tail.
- `none` disables automatic breakpoints but keeps hand-written hints.
- TTL comes from `request.cache.ttl`; variants cannot set cache.
:::

:::detail Usage, quota, cost, and cache policy
- **Usage**: each `StreamEvent`'s `step-finish` / `finish` carries `usage` (input, output, reasoning, cache read/write tokens, and derived values such as `contextSizedTokens`). The session runner aggregates usage into `session.usage.recorded`, and projection accumulates it into `session_v2.cost` and `tokens_*` (see [Event Stream and Projection](open:session-01-event-store)).
- **Quota errors keep the usage window** (v2.6.4): the `claude-agent` `QuotaExceeded` error carries the rejected window JSON (`body`, e.g. `{ status: "rejected", rateLimitType: "five_hour", resetsAt }`), which `toSessionError` writes into `response.body` so plugins and UIs do not have to parse message text.
- **Claude Agent bare tool names** (v2.6.5): `query-options.ts` sets `toolAliases` for tools (when `ToolNames.short(name)` does not start with `mcp__opencode__`, map to `PREFIX + short`), and `session.ts` rewrites top-level assistant `tool_use.name` values back to original names before `emit`, using the rewritten names to decide whether OpenCode tools were called.
- **Retries for stateless generation** (v2.6.5): `Generate.text` (HTTP `generate.text` and Code Mode `llm()`) uses `ModelRetry.retryOneShot` (`ONE_SHOT_RETRIES = 3`, retrying only failures known not to have run; `ContentFilter` never retries; `x-should-retry` takes precedence).
- **Cost**: `estimateCost` in `ai/cost.ts` estimates from the `Cost` of the model on the `@opencode/ai` route (`overrides` / `multipliers`, cache write price can be tiered by `cacheTTL`) and this call's usage, writing the result to the stream event's `usage.cost`; the session layer's `session/usage.ts` uses `Model.Info.cost` as fallback billing: selects the context price tier by `contextTokens` (`tier.type === "context"` and exceeding `tier.size`), computes by input / output / reasoning and cache read/write (a single cache write price), with the provider-reported `usage.cost` taking priority.
- **Cache policy**: `cache-policy.ts` defaults to `"auto"`: places cache breakpoints (`CacheHint`) at the last tool definition, the first and last system segments, and the tail of the conversation, reusing the tool/system/project prefix while keeping the most recent conversation prefix reusable during long tool loops; `"none"` disables automatic breakpoints but keeps hand-written hints. Differences in breakpoint capability between Anthropic-style gateways and Qwen are handled by `gatewayCache` / `QWEN` (e.g. Gemini uses only the last breakpoint, so the auto policy must account for not rebuilding the cache every step). Cache TTL is read by `requestTTL(request)` from `request.cache.ttl`; in `session/model-request.ts` it is written from the model's `cache.ttl` (variants cannot set cache).
:::

## 5. Relationship to the Provider Module

:::card Module boundaries
- Model and credential resolution and provider package loading belong to the Provider module.
- Window limit rewriting and cache affinity belong to the caching adaptation chapter.
- Retry here only covers transport failures within one `llm.stream`; Step-level recovery is in Execution Lifecycle.
:::

:::detail Relationship to the provider module
- Model and credential resolution and provider package loading are in [Provider and Model Resolution](open:model-01-providers-models-auth).
- Per-provider rewriting of window limits and cache affinity (Claude / OpenAI caps, `PromptCacheKeyPlugin`, `OptimizePlugin`) are in [Caching and Provider Adaptation](open:11-caching-providers).
- Retry at this layer only covers "transport failures within one `llm.stream`"; Step-level overflow compaction, media downgrade, signature error recovery, and output continuation are in [Execution Lifecycle](open:04-step-lifecycle).
- For request/stream differences, compatibility fields and implementation routes across wire protocols, see [API Protocols & Compatibility](open:api-01-api-compatibility); this section only covers transport, errors and retry within one call.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/ai/src/{index,ai,effect,promise-api,effect-api}.ts`, `packages/ai/src/route/{client,executor,send,auth,transport/*}.ts`, `packages/ai/src/protocols/*`, `packages/ai/src/providers/*`, `packages/ai/src/provider-error.ts`, `packages/ai/src/cache-policy.ts`, `packages/core/src/model-retry.ts`, `packages/core/src/session/runner/retry.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
