---
level: deep
minutes: 7
summary: Stable prefix, compaction/media cache strategy, TTL, and Provider window caps.
tags: [caching, affinity, Provider, caps]
questions:
  - Why avoid rewriting a prefix that has already been sent?
  - Why does Claude's 1M window compact at 367k?
  - How do plugins rewrite OpenAI's window caps?
source: OpenCode v2.6.7 (adc7011828)
---
# Prompt Cache Affinity Design and Provider Limit Adaptation

:::card Core goal
- Make each step's request prefix as byte-for-byte identical to the previous step as possible, hitting the provider's prompt cache.
- Rewrite the prefix only when necessary and at minimal cost.
:::

:::detail Scope and source
> Corresponding source: `session/context.ts` (instruction ordering comment), `session/compaction.ts`, `session/model-request.ts`, `session/affinity.ts`, `session/usage.ts`, `session/thinking-signature.ts`, `session/history.ts`, `plugin/provider/openai-context-caps.ts`, `plugin/provider/claude-context-caps.ts`, `plugin/optimize.ts`, `plugin/warming.ts`, `packages/ai/src/cache-policy.ts`, `packages/ai/src/protocols/utils/cache.ts`, `packages/ai/src/schema/options.ts`, `plugin/host.ts` (`session.model.request` and other hooks)

Many details of OpenCode's context maintenance that look like "over-engineering" serve the same goal: **make the prefix of each step's request byte-for-byte identical to the previous step as much as possible, thereby hitting the provider's prompt cache; at the same time, rewrite the prefix only when necessary and at minimal cost.**
:::

## 1. Prefix-Friendly Layout

:::card Layout of the stable prefix
- From top to bottom: base system, model identity, instruction baseline, tool definitions, and history messages.
- The instruction baseline is ordered by "cross-session shareability", with `AgentInstructions` always last.
:::

:::card Instruction deltas
- When an instruction source changes, the baseline is not modified; a `system` update message is appended at the tail.
- Only when compaction lands (epoch advances) does the baseline update to the new values at once.
:::

:::card Compaction cache strategy
- Summary requests reuse the previous step's cache, and background precompute summarizes only the prefix before the anchor.
- Background summaries are not swapped in early; rolling compaction, media hysteresis and overflow shrink steps all preserve the prefix.
:::

:::card Session affinity and cache TTL
- The affinity key is the parent session / fork source / own session ID, sent via HTTP headers and the `affinity` field.
- Cache TTL is inferred from provider usage and used for idle summary start time and cache margin checks.
:::

:::card Model-specific state replay
- Only the same model and credential replay `native` metadata; after an empty-signature rejection the route enables `requireSignature`.
- `toLLMMessages` drops partial output so retries never carry content the provider cannot accept.
:::

:::card Provider cache breakpoints
- Default `auto` places `CacheHint`s on the last tool, the first/last system parts, and the last message; manual hints count against a default cap of 4.
- Only endpoints with `capabilities.cache.explicit` receive inline markers; OpenAI-style routes use `prompt_cache_key` and request-level TTL.
- See [Prompt Injection and Cache Preservation](open:14-prompt-injection-cache) for the full breakpoint policy, TTL, and cache contract.
:::

:::detail Prefix layout, instruction ordering, and cache strategy
A request's stable prefix is arranged from top to bottom as:

```text
[system[0] base prompt (may be rewritten by OptimizePlugin per model, constant for the same model)]
[system[1] # Your Model (model identity injected by IdentityPlugin, varies with the model)]
[system[2] instruction baseline: concatenated in order of sources sorted by "cross-session shareability"]
[tools    tool definitions (stable under the same agent/policy/model)]
[messages history: old → new; compaction / instruction updates only append at the tail; media cut points have hysteresis]
```

### 1.1 Instruction Ordering

The order of `Instructions.combine` in `SessionContext.select` is intentionally designed (source comment):

- First the **most shared across sessions**: Code Mode catalog, Code Mode Agents, MCP instructions, References, Skills, Machines;
- Then project-level: Discovery instructions, built-in date and environment, cwd instructions, Secrets, dynamic entries;
- **`AgentInstructions` is always last**: it changes as the user switches agents, and putting it last keeps the cache prefix of earlier sources stable.

### 1.2 Instruction Delta Rather Than Rewriting the Baseline

When an instruction source changes at runtime:

- The baseline (`system[2]`, after the identity part is inserted) is **not modified** — changing it would rewrite the prefix of the entire request;
- Changes are rendered as a `system` update message **appended at the tail of history**; the model reads in chronological order "some context has changed, the following is the new value";
- Only when compaction lands (the epoch advances) does `initial_values ← current_values`, and the baseline is updated to the new value all at once after the new boundary; compaction also discards old update notifications and old history, so there is no case where "the prefix quietly changes mid-session."

### 1.3 Compaction Cache Strategy

| Scenario | Approach | Reason |
| --- | --- | --- |
| Summary request | Send the **entire unmodified conversation** + append a user summary prompt at the end; the retained suffix (keep tail) is included too | The prefix of the normal request stays untouched; the summary request directly reuses the cache just written by the previous step |
| Summary request doesn't fit | First degrade to sending the old history as-is with the "retained tail removed"; then degrade to a plain-text transcript | Preserve the longest reusable prefix as much as possible; plain text no longer shares a prefix, so tool definitions are dropped too |
| Background precompute | Summarize only the prefix **before** the anchor (`messages.slice(0, anchorIndex)`) | This prefix is exactly the body of the previous request and hits the cache; the cost is mainly the summary output |
| Holding the background summary | After generation, **do not swap in immediately**; swap in only when automatic compaction `due()` is reached, on cold recovery (`resume`), or when manual/overflow compaction lands | Swapping in early rewrites the prefix and invalidates the cache of every subsequent step |
| Tail on swap-in | Keep the recent messages from the anchor as `<recent-context>` (up to 40% of budget); if exceeded, discard and rewrite | The tail is the recent messages just written to cache; keep them; give up only when too long |
| Request after automatic compaction | The checkpoint is a **single** `user` message (`<conversation-checkpoint>`) in front, new messages after | Forms a new stable prefix after compaction |
| Rolling compaction | When updating the summary, the summary merges the existing summary in, rather than inserting before/in the middle of the old summary | One compaction produces only one new prefix |
| Overflow retry | After rejection in `deliver`, the target shrinks successively by 0.85/0.7/0.5/0.35 | Character estimation can be quite inaccurate; approach stepwise to avoid cutting too much at once |
| Media budget | `trigger`/`target` hysteresis; the cut point moves only every `trigger - target` | Avoid rewriting the entire prefix for every new image, which invalidates the cache every round |
| Failure retry | Generic retries on failure do not modify completed messages in the session history; retries that produced no output reuse the same logical Step and assistant ID | Make the retry request byte-identical to the first request as much as possible |
| Output length continuation | Open a new assistant message and append a synthetic continuation prompt at the end | The old prefix is unchanged; only append |

### 1.4 Session Affinity

```ts
// session/affinity.ts
affinity(session) = session.parentID ?? session.fork?.sessionID ?? session.id
```

The HTTP headers sent to the provider carry all of:

- `x-opencode-session-id` is the literal `session.id`; `x-session-affinity` / `X-Session-Id` / `x-opencode-session` are `affinity` (requests from the same session or the same parent/source session land on the same cache route);
- `x-opencode-parent-session-id` / `x-parent-session-id`: subagents only;
- `x-opencode-project`, `x-opencode-client`, `User-Agent`;
- `ai.request`'s `affinity` field (passed with the prefix stripped only in the `ses_<64 hex digits>` form, for the cache keys of some providers);
- `cache: { ttl }`: passed through when the model configures `cache.ttl` (e.g. `"5m"`, `"1h"`).

### 1.5 Cache TTL Detection and Utilization

`SessionUsage.cacheTTL(usage, metadataKey)` infers from the provider's raw usage the lifetime of newly written cache:

- Anthropic style: `native[key].cache_creation.ephemeral_1h_input_tokens > 0 → "1h"`, `ephemeral_5m_input_tokens > 0 → "5m"`;
- OpenAI style: under `input_tokens_details / prompt_tokens_details`, `cache_write_tokens_details.ttl_30m_tokens → "30m"`, `ttl_12h_tokens → "12h"`.

When `Step.attempt` ends successfully it returns `cache: { started, ttl: cacheTTL(...) }`; `runStep` passes it to `precompute(..., { idle })` when the session is about to become idle, and `idleWindow` uses `ttl ?? model.cache?.ttl` to decide the idle summary's start time (`start + ttl * 0.9`) and expiry time; normal background precompute uses `anchor.time.created + cacheLifetime(model.cache?.ttl)` to check whether at least `CACHE_MARGIN` (30 seconds) remains, and does not start otherwise, to avoid rebuilding the cache at the same time as the user's next request.

### 1.6 Replay of Model/Account-Specific State

Cache hits rely on "the provider being able to recognize this is the same conversation":

- Only messages from the **same model** (same provider, same model id) and **same credential** (`sameCredential`) replay `native` metadata (item ID, encrypted reasoning, Gemini thought signature, caller-side attestation); when switching models/accounts, reasoning keeps only readable text, and tool calls drop native; hosted tool results retain native only within the same provider, while locally executed tool results require the same model and same credential (`canReplay`);
- `ThinkingSignature` learns "signature required" at the route level (provider/model/baseURL): once rejected for an empty signature, all sessions on that route enable `requireSignature` thereafter, avoiding repeated failures;
- On model switch, the `model-switched` message produces only an `effort` change notice (reasoning-level switch within the same model and provider), not fabricating other content;
- `toLLMMessages` drops in-progress/failed partial output (`cut` rule), ensuring retries and subsequent requests do not carry half-baked content the provider cannot accept.
:::

## 2. Provider Limit Adaptation

:::card Model limit field
- The effective input window is decided by `input` and `context`: `inputWindow = min(input, context)`.
- `outputLimit` fits output by input size; provider plugins can rewrite catalog values.
:::

:::card OpenAI context caps
- ChatGPT plans default to 272k, 500k from `gpt-6.1`, and `astra` stays at 272k.
- When not signed in, pay-as-you-go GPT models are capped at the price-tier jump point.
:::

:::card Claude context caps
- For Claude models with `inputWindow > 432_000`, `limit.context` is set to 432_000.
- The default 15% reserve gives 432k × 0.85 = 367.2k, aligning with the vendor's compaction point.
:::

:::card Model-customized prompts
- `OptimizePlugin` rewrites `system[0]` by model id / family / name.
- Merge modes are `override`, `append`, `after-first-line`; an agent's own system is skipped.
:::

:::card Request transport and timeout
- With `model.transport = "websocket"`, the main request and native compaction can use a stateful WebSocket.
- Idle timeout is 30 minutes; both http and ws hook families are provided, and `session.model.request` can rewrite `baseURL` and `headers`.
:::

:::detail Provider limit adaptation in detail
### 2.1 Model `limit` Field

```ts
limit = { context: number, input?: number, output: number }
```

- `inputWindow(limit) = both ? min(input, context) : input || context || 0` — effective input window.
- `outputLimit` further fits the request output by input size (`min(catalog output or 32k, 256k)`, leaving headroom in the window).
- Different provider plugins can **rewrite catalog values** to match actual billing/quota policies.

### 2.2 OpenAI Context Caps `openai-context-caps`

The plugin ID is `opencode.provider.openai-context-caps` (`plugin/provider/openai-context-caps.ts`), which adjusts `limit.input` and `limit.context` on all models via `ctx.model.transform`:

- Background: the OpenAI backend accepts the model's full input window, but larger requests under ChatGPT plans consume more quota; the ChatGPT plan default window is 272k, 500k starting from `gpt-6.1`, newer models are assumed to stay at 500k, and `astra` models stay at 272k across all versions (`legacyInput = 272_000`, `currentInput = 500_000`).
- When the login method is OAuth and methodID ∈ `chatgpt-browser`, `chatgpt-headless`, `chatgpt-token-sharing`, it is treated as a ChatGPT plan (`signedIn`), applying `cap(id)`: parse `gpt-<major>[.<minor>]`, `major > 6 || (6 && minor >= 1)` and not astra → 500k, otherwise 272k; unparseable → 500k.
- When not signed in, OpenAI's `gpt-<n>[.<n>]-(sol|terra)` models are still handled by `cap(id)` (Codex's recommended value); the rest go through `standardInput(model)`: for pay-as-you-go GPT models (family matches `/^gpt(?:-|$)/`, or id/modelID matches `/(^|[/.])gpt-/`), take the smallest `tier.size` among all price tiers that are more expensive in at least one item than the base price (the entry without `tier`) as the input cap — that is, once the context length exceeds some point the price jumps a tier, cap it before the jump point.
- Update only when `SessionCompaction.inputWindow(model.limit) > input`: `limit.input = input`, `limit.context = min(original context or ∞, input + limit.output)`.
- On credential switch, reload and refresh the provider via `ProviderRefresh.onSwitch(...)`.

### 2.3 Claude Context Caps `claude-context-caps`

The plugin ID is `opencode.provider.claude-context-caps`:

- For models whose `family` starts with `claude` and whose `inputWindow > 432_000`, set `limit.context` to `432_000`.
- Rationale (source comment): 1M-window Claude models resend the entire conversation every step and bill all tokens; if the session were allowed to grow to 850k, the per-step context cost would be about twice that of compacting around 367k; Anthropic itself compacts these models at 367k by default (400k working window − 20k reply − 13k buffer). OpenCode's automatic compaction leaves 15% by default, and 432k × 0.85 = **367.2k**, aligning with the vendor's behavior.

### 2.4 Model-Customized Prompts `OptimizePlugin`

`plugin/optimize.ts` registers several `session.context` / `session.compaction` / `session.generate` hooks:

```ts
hook(event):
  model = resolveModel(event)
  if no rule matches this model: return
  if the agent has its own system: return                        // custom agent prompts take precedence, not rewritten
  system = event.system[0]; if !system: return
  event.system[0].text = applyRules(system.text, model, Object.keys(event.tools))
```

- Rules match by model id / family / name: OpenAI GPT series (`gpt` → `PROMPT_GPT`, `gpt-astra` → `PROMPT_ASTRA`/`PROMPT_ASTRA_6_3`, `gpt-6.2` series → `PROMPT_GPT_6_2`), Anthropic Claude (`append` adds `PROMPT_ANTHROPIC`), Arcee Trinity, Meta Muse (`after-first-line` or `append`), Kimi family (`append`).
- Merge modes: `override` replaces entirely; `append` appends to the end; `after-first-line` inserts after the first line (the title line stays first).
- All templates likewise support `${OPENCODE_TOOL_GUIDANCE}` placeholder rendering.
- Since rewriting depends only on the model and tool set, it is still a stable prefix for all sessions of the same model.
- For the full matching rules, an item-by-item analysis of each template, and the loading pipeline from txt templates to the `system` array and provider protocols, see [System Prompt](open:06-system-prompt).

### 2.5 Request Transport and Timeout

`model.transport` can be `"websocket"`:

- Only the main request of a persistent runner and the compaction request of native compaction `compactNatively` can use stateful WebSocket (`webSocket: "session"`);
- Idle timeout `SessionModelTransport.IDLE_TIMEOUT_MS = 30 minutes` (or the model's `chunkTimeout`);
- Both ws and HTTP hook families (`session.http.request/response`, `session.experimental.ws.handshake/send/receive`) are provided, and the actual route decides which channel is used;
- The `session.model.request` hook can rewrite the final request's `baseURL` and `headers` (`provider()` in `model-request.ts` L637–657; since v2.6.5 `provider()` also adds `User-Agent`/`x-opencode-project`/`x-opencode-client`, while stateless `Generate.text`/Code Mode `llm()` carry only a one-off `x-opencode-session` plus those three headers, without session affinity or parent headers).
:::

## 3. When the Cache (Deliberately) Invalidates

:::card Does not rewrite the prefix
- Instruction source changes, new user messages / tool results, output length continuation and tool output truncation never rewrite the prefix.
:::

:::card Deliberate invalidation
- Media trimming, regular automatic compaction landing, idle summary swap-in on cold recovery, overflow compaction, model switches and instruction epoch advance.
- The idle summary swaps in only after the cache has expired, so the loss is zero.
:::

:::detail Cache invalidation event table
| Event | Rewrites prefix? | Avoidable? |
| --- | --- | --- |
| Instruction source changes | No (only a system update appended at the tail) | — |
| New user message / tool result | No (appended at the tail) | — |
| Media trimmed for exceeding budget | Rewrites the trimmed prefix when the cut point moves | Hysteresis reduces frequency |
| Regular automatic compaction becomes due and lands | Yes (new checkpoint prefix) | Background precompute reduces waiting, but landing necessarily rewrites |
| Idle summary swapped in on cold recovery | Yes | Swapped in only after the cache has expired (after `expires`), so the loss is zero |
| Overflow compaction | Yes | Can only be triggered by a provider rejection |
| Switching to an unsupported/different model | Reasoning/native state no longer replayed | By design |
| Instruction epoch advances (compaction ends) | The baseline becomes the current value, but history has already been rewritten by compaction | Occurs in the same compaction |
| Output length continuation | No | — |
| Tool output uniformly truncated | Truncation is the fixed content when the tool result is stored; unchanged afterwards | — |
:::

## 4. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| Instruction ordering and design comment | `session/context.ts` L251–272 |
| Summary/precompute cache strategy | `session/compaction.ts` (multiple comments and `precompute`/`next`) |
| Affinity and session headers | `session/affinity.ts`, `session/model-request.ts` L541–557 |
| Cache TTL parsing | `session/usage.ts` L9–24 |
| Model-specific state replay | `session/runner/to-llm-message.ts` L243–331, `session/history.ts` L29–91 |
| Signature learning | `session/thinking-signature.ts` |
| OpenAI caps | `plugin/provider/openai-context-caps.ts` |
| Claude caps | `plugin/provider/claude-context-caps.ts` |
| Model prompt optimization | `plugin/optimize.ts`, `plugin/system-prompt/*.txt` |
| Provider cache breakpoint policy and protocol lowering | `packages/ai/src/cache-policy.ts`, `packages/ai/src/protocols/utils/cache.ts`, `protocols/anthropic-messages.ts`, `protocols/utils/bedrock-cache.ts`, `protocols/openai-chat.ts` |
| Cache keep-alive | `plugin/warming.ts` |
| WebSocket transport | `session/model-transport.ts` |
:::
