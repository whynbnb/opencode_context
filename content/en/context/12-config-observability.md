---
level: advanced
minutes: 6
summary: Config options, flags, events, billing, HTTP endpoints, and troubleshooting.
tags: [Config, Flags, Events, Troubleshooting]
questions:
  - How do I set compaction.buffer?
  - Which experimental flags affect context?
  - Where do I look when context goes wrong?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Config, Flags, Events, and Observability

:::detail Scope and source
> Corresponding source: `packages/schema/src/config/compaction.ts`, `packages/schema/src/config/flag.ts`, `packages/schema/src/config/media.ts`, `packages/core/src/config/normalize.ts`, `packages/core/src/config/plugin/observers.ts`, `packages/schema/src/session-event.ts`, `packages/core/src/session/usage.ts`, `packages/core/src/session/context-usage.ts`, `packages/server/src/handlers/session.ts`, `packages/core/src/session/event.ts`

This chapter covers only the config and observability that affect context; for every configurable item, defaults, and tuning recipes see [Configuration Landscape](open:config-01-overview) and [Configuration Cookbook](open:config-02-examples).
:::

## 1. Config Options

:::card compaction config
- `auto`, `background` (default true), `keep.tokens` (default 15_000), `buffer` (default 15%, at least 16k).
- Legacy `preserve_recent_tokens` normalizes to `keep.tokens`, and `reserved` to `buffer`.
- Service defaults are `{ auto: true, keep: 15_000, background: true }`; `reload` rebuilds after config or plugin changes.
:::

:::card Other related config
- `tool_output.max_lines` / `max_bytes` override the 2000-line / 50 KiB defaults.
- `media.*` controls image normalization at ingestion; model `cache.ttl` and `limit.*` affect caching and window budgets.
- Provider `compaction.type` selects `"summary"` or `"native"`.
:::

:::detail compaction config and other config options
### 1.1 `compaction` (`packages/schema/src/config/compaction.ts`)

```ts
class Info {
  auto?: boolean
  background?: boolean          // Default true. Pre-writes a summary in the background near the threshold; summaries that are never used are still billed
  keep?: { tokens?: number }    // Number of tokens kept verbatim alongside the summary (default 15_000)
  buffer?: string | number      // Window share "1%"–"99%", or token count; default 15% and at least 16k
}
```

`buffer` semantics (schema description): "Room kept free below the model's context window before automatic compaction, as a share of the window from 1% to 99%, such as `20%` to compact at 80% full. A token count is also accepted."

Compatibility and normalization (`config/normalize.ts`):

- Legacy field `compaction.preserve_recent_tokens` → `keep.tokens`;
- Legacy field `compaction.reserved` → `buffer`;
- When both coexist, `prefer(legacy, native, path, diagnostics)` selects one and emits a diagnostic;
- String percentages are validated by the regex `^([1-9]\d?(\.\d+)?)%$`;
- An invalid `keep` shape produces a diagnostic and is ignored.

Effective path (`compaction` observer in `config/plugin/observers.ts`):

```ts
compaction.transform(editor => {
  for entry in layers(loaded.entries, "compaction"):
      editor.configure({ auto?, background?, buffer?, keep: keep.tokens? })
})
```

`SessionCompaction` is a service with `State.Transformable`: `transform` registers replayable synchronous edits, `reload` invalidates and rebuilds state after config/plugin changes; the defaults are `{ auto: true, keep: 15_000, background: true }`.

### 1.2 Other Related Config

| Config | Effect |
| --- | --- |
| `tool_output.max_lines` / `max_bytes` | Overrides `ToolOutput`'s 2000-line / 50 KiB defaults |
| `media.auto_resize` / `max_width` / `max_height` / `max_base64_bytes` | Image normalization at ingestion (performed by the Image service) |
| Model `cache.ttl` (provider/model config) | Passed to `ai.request` and used by `idleWindow` / `cacheLifetime` |
| Model `limit.input` / `limit.context` / `limit.output` | Window and output budgets |
| provider `compaction: { type: "summary" | "native" }` | Selects the compaction mechanism |
| `experimental.*` flags | See the next section |
:::

## 2. Feature Flags

:::card Reading flags and defaults
- Read via `Flag.enabled("<key>")`; local/dev builds enable non-`optInOnly` flags by default, release builds disable them by default.
:::

:::card Context-related flags
- `compaction_jobs`, `media_blob`, `full_codemode`, `codemode_repl`, `codemode_agents` are non opt-in.
- `idle_compaction` and `env_secrets` are opt-in-only; `opencode_api` is local-only.
:::

:::detail Flags registry and default rules
From `packages/schema/src/config/flag.ts`, read via `Flag.enabled("<key>")`; local/dev builds enable non-`optInOnly` flags by default, release builds disable them by default (rules in root `AGENTS.md`). Those directly related to context:

| Flag | Default | Effect |
| --- | --- | --- |
| `compaction_jobs` | non opt-in | Lists the session's subagents (including session IDs) and running background tasks in the compaction checkpoint (`<subagents>` / `<background-work>`) |
| `idle_compaction` | **opt-in-only** (disabled by default in any build; requires `OPENCODE_FLAGS=idle_compaction` or `experimental.idle_compaction: true`) | Pre-writes a summary for idle sessions with input ≥200k tokens before the prompt cache expires, and swaps it in on cold recovery |
| `media_blob` | non opt-in | Deduplicates media into the blob table; enables `attachmentPaths`, requests reference pasted attachments by read-only path name |
| `full_codemode` | non opt-in | Full Code Mode (`execute` tool, parallel hint replacement, tool-set folding) |
| `codemode_repl` | non opt-in | Code Mode REPL preserves top-level declarations across calls; a synthetic reset notice appears in the session context |
| `codemode_agents` | non opt-in | Allows Code Mode to use `agent()` / `llm()` subcalls; may enable `OUTPUT_TOOL` to end turns |
| `opencode_api` | local-only | `opencode://` API access (unavailable in non-local environments) |
| `env_secrets` | opt-in-only | Environment secret injection and output redaction, the `core/secrets` instruction source |
:::

## 3. Durable Events

:::card Compaction events
- `started` / `ended` / `failed` are durable; `delta` is ephemeral for the live UI only.
- `ended` completes the compaction message and becomes the new history boundary, also advancing the instruction epoch.
:::

:::card Other context events
- `instructions.updated` produces a `system` update; `synthetic` enters history as a `user` message.
- `step.*`, `tool.*`, `retry.scheduled`, `usage.recorded`, `revert.*`, `skill.activated` and others drive projection and accounting.
:::

:::card Stream events and persistence
- Text, reasoning and tool events map to `session.*`; usage / finish are carried by `session.step.ended`.
- Only durable events project into `session_message`; ephemeral deltas serve only the live UI.
:::

:::detail Event schemas, projection, and stream events
### 3.1 Compaction-related (`packages/schema/src/session-event.ts`)

| Event | Nature | Key payload | Projection effect |
| --- | --- | --- | --- |
| `session.compaction.started` | durable | `reason: "auto" \| "manual"`, `inputID?` | Append/update a `compaction` message (`status: "running"`) |
| `session.compaction.delta` | ephemeral | `text` | Live stream only, not replayed (UI shows generation progress) |
| `session.compaction.ended` | durable | `reason`, `model`, `credentialID`, `native?`, `text`, `cost?`, `tokens?` (duplicates usage numbers because `session.usage.recorded` is not sent to clients) | Completes the `compaction` message (`status: "completed"`, with metadata: `keepID`, `subagents`, `background`, etc.) → becomes the new history boundary; also advances the instruction epoch |
| `session.compaction.failed` | durable | `reason`, `error`, `inputID?`, `cost?`, `tokens?` | Changes the running row to failed or appends a failed row; does not change the boundary |

### 3.2 Other Context-related Events

| Event | Nature | Effect |
| --- | --- | --- |
| `session.instructions.updated` | durable | `{ sessionID, delta (key→hash\|"removed"), text? }`; initial sync carries metadata `instructions.initial` and no text; subsequent changes produce a `system` update message |
| `session.synthetic` | durable | Synthetic input (continuation prompt, idle hook, background results, etc.), enters history as a `user`-role message |
| `session.step.started / ended / failed` | durable | Assistant message lifecycle and `tokens` / `cost` / `finish` / `native`; `Step.Ended` usage is used for `applyUsage` and session usage |
| `session.tool.called / success / failed` | durable | Tool calls and results land in assistant content blocks |
| `session.retry.scheduled` | durable | Retry backoff state (`attempt`, `at`, `error`) |
| `session.usage.recorded` | durable (not sent to clients) | Usage accounting for sources `title` / `compaction` / `generate`; authoritative source for session totals and stats |
| `session.revert.staged / cleared / committed` | durable | On commit, deletes messages after the boundary and inbox rows, and calls `InstructionState.rewind` |
| `session.model.selected` / `agent.selected` / `session.moved` | durable | Produces `model-switched` / `agent-switched` / `location-switched` messages (the first two usually do not enter model context) |
| `session.skill.activated` | durable | Activated skill body enters history (as a `skill` message, converted to a user message) |

### 3.3 Stream Events and Persistence

`publisher` (`runner/publish-stream-event.ts`) maps provider stream events to:

- Text: `session.text.started` / `session.text.delta` (ephemeral) / `session.text.ended` (durable, with `native`);
- Reasoning: `session.reasoning.started` / `delta` / `ended`;
- Tools: `session.tool.input.started/delta/ended`, `session.tool.called` (with `input`, `executed`, `native`), `session.tool.success/failed`;
- Usage and finish: `session.step.ended`.

Only durable events are projected into `session_message`; ephemeral deltas only serve the live UI and do not participate in history reads.
:::

## 4. Usage and Cost Accounting

:::card Token normalization
- `tokens(usage)` separates non-cached input, visible output, reasoning, and cache read / write.
- `contextSizedTokens` adjusts input and cache proportions against the provider-reported `contextTokens`.
:::

:::card Cost and billing
- Catalog pricing selects a tier by context size: the highest tier with `size < context`, otherwise base price; provider-sourced cost takes precedence.
- Booking happens as soon as each model call ends, so failed compactions are billed too; `session.usage.recorded` is also published.
:::

:::detail Usage, cost, and billing semantics
`session/usage.ts`:

```ts
tokens(usage) = {
  input:    non-cached input tokens (nonCachedInputTokens)
  output:   visible output tokens (Usage.visibleOutputTokens)
  reasoning: reasoning tokens
  cache:    { read, write }
}

record(usage, costs):
  billed = tokens(usage)
  contextTokens = usage.contextTokens
  tokens = contextSizedTokens(billed, contextTokens)
    // If the provider-reported contextTokens differs from the prompt total of billed:
    //   larger: merge the difference into input
    //   smaller: scale cache.read / cache.write proportionally, remainder goes to input
  cost = usage.cost?.source == "provider" ? authoritative USD value : calculateCost(costs, billed, contextTokens)
         // Catalog pricing selects the tier by context size: take the highest tier with size < context, otherwise the non-tier base price
```

- The `tokens` persisted on each assistant message is exactly `record(...).tokens`; `estimatePrompt` uses it as the "measured anchor".
- Compaction (including multiple calls of a background summary, failed/interrupted calls), title generation, and generate all publish `session.usage.recorded` and count toward the session total; `compaction.ended/failed` events themselves also carry this compaction's `cost/tokens` for client display.
- The semantics of `SessionCompaction.spent`: "booking happens as soon as each model call finishes, so failed compactions are also billed; the compaction message shows the sum of all calls; the same session never runs two compactions concurrently, and a background summary keeps its own total until it is swapped in by a compaction."
:::

## 5. Observability

:::card Observability HTTP endpoints
- `session.contextUsage`: window, bucket breakdown, at most the last 200 steps, cache and media stats.
- `session.contextRaw`: lightweight segment index in provider wire order; `session.context`: raw view of active history.
- `GET /api/experimental/flag` returns the 5 UI flags; `compacted` / `compactionCount` / `throughSeq` identify the current boundary.
:::

:::card Logs and spans
- `runStep` / `attempt` annotate `gen_ai.*`, `opencode.*` and `error.type`.
- Watch background compaction replaced / discarded / failed and rejection logs for media, too-long requests and empty signatures.
:::

:::card Typical troubleshooting entry points
- Unexpectedly large context: look at `buckets`, `steps` and the measured gap in `session.contextUsage`.
- Slow or failing compaction: check `background`, discard/replace logs and `deliver` shrink logs.
- Poor cache hit rate or stale instructions: check `cache.misses`, model/credential switches and `session.instructions.updated`.
:::

:::detail HTTP endpoints, logs and spans, and troubleshooting paths
### 5.1 HTTP Endpoints

| Route | Implementation | Returns |
| --- | --- | --- |
| `session.contextUsage` | `SessionContextUsage.get({ sessionID, topItems?, includeText? })` | Window limits, measured/estimated totals, per-bucket breakdown, prompt history for at most the last 200 steps, cache stats (including misses), media stats, system/tools details, prompt source (live/estimated) |
| `session.contextRaw` | `SessionContextUsage.raw({ sessionID, includePrompt? })` | Lightweight segment index in provider wire order (category, title, chars, tokens, cumulative offset for each system / tools / messages segment; optional raw text) |
| `session.context` | `session.context(sessionID)` | Raw view of the currently active history (related to `SessionContext`) |
| `GET /api/experimental/flag` | Enablement state of the 5 UI flags listed by `ConfigFlag.ui` (`full_codemode`, `mcp_apps`, `env_secrets`, `sidebar_multi_select`, `no_project`) | Lets the UI adjust its display accordingly (not a complete registry) |

`compacted` / `compactionCount` / `throughSeq` let the client know which window after which compaction boundary is currently displayed.

### 5.2 Logs and Spans

- `runStep` / `attempt` annotate the span with `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.agent.name`, `opencode.retry.attempt`, `opencode.llm.first_output_ms`, `gen_ai.response.finish_reasons`, `gen_ai.usage.*` (input/output/cache_read/cache_creation tokens), `opencode.usage.cost_usd`, `error.type`.
- `SessionCompaction.background` spans annotate `session.id`, `compaction.keep_id`; `usePrecomputed` annotates `compaction.background.pending`, `wait_ms`, `failed`.
- Logs worth watching:
  - `"background compaction replaced"` (reason: `history changed` / `failed` / `fell behind`);
  - `"background compaction discarded"` (reason: `native compaction` / `history changed` / `tail too long`);
  - `"background compaction failed"` (with keepID and cause);
  - `"provider rejected request media; trimming older media and retrying"`;
  - `"provider rejected the request as too long; compacting"`;
  - `"provider rejected thinking with an empty signature; requiring signatures"`;
  - `"failed to save full tool output"` (persistence to disk failed; the tool result still returns a truncated preview).

### 5.3 Typical Troubleshooting Paths

| Symptom | Look first at |
| --- | --- |
| Context is unexpectedly large | `buckets` and `steps` of `session.contextUsage`; see which bucket is `primary` and the gap between `estimatedTotal` and `window.measured` |
| Compaction is slow / always waits for a summary | Whether `background` is enabled; whether there are `background compaction discarded/replaced` logs; `tail too long` means the tail share exceeds 40% |
| Compaction is frequently rejected | Shrink logs in `deliver`: `ContextOverflow` lowers the target 0.85→0.35; `PayloadTooLarge` converts the request to text |
| Compaction fails | Look at the failure message: template mismatch (still missing a heading after NUDGE), output token limit, content filter, `cannot be reduced further without losing the latest exchange or checkpoint` |
| Media is repeatedly rejected | Whether the learned `MediaLimit` values were cleared by compaction; whether the error text contains `per turn/per message` (determines whether the scope is session or route) |
| Cache hit rate is poor | `cache.misses`, `cacheRead / prompt`; check whether model/credential switches are frequent, whether the media cut point moves often, and whether manual compaction happens frequently |
| Instructions are not updated | Check whether the instruction source is `Unavailable` (initial sync blocks, and an existing baseline keeps old values); the `session.instructions.updated` event and `instruction_state`'s `through_seq` / `epoch_start` |
:::

## 6. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| Compaction config schema | `packages/schema/src/config/compaction.ts` |
| Config normalization (legacy → current fields) | `packages/core/src/config/normalize.ts` L410–446 |
| Config → service hot reload | `packages/core/src/config/plugin/observers.ts` (compaction / toolOutput / media observer) |
| Flags registry and opt-in / local-only | `packages/schema/src/config/flag.ts` |
| Event schema | `packages/schema/src/session-event.ts` L613–662 and other namespaces in the same file |
| Usage and cost | `packages/core/src/session/usage.ts` |
| Context usage | `packages/core/src/session/context-usage.ts` |
| HTTP handler | `packages/server/src/handlers/session.ts` (`session.contextUsage`, `session.contextRaw`, `session.context`) |
| Stream event publishing | `packages/core/src/session/runner/publish-stream-event.ts` |
| Projection | `packages/core/src/session/projector.ts`, `message-updater.ts` |
:::
