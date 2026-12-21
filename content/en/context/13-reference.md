---
level: deep
minutes: 8
summary: Constants, invariants, single-page end-to-end pseudocode, and source map.
tags: [Quick Reference, Constants, Invariants, Source Map]
questions:
  - What are the defaults for the key constants?
  - Which invariants must be remembered?
  - Is there a one-page end-to-end pseudocode?
source: OpenCode v2.6.7 (adc7011828)
---
# Reference: Constants, Invariants, End-to-End Pseudocode, and Source Index

:::detail Scope and source
> This chapter is a quick-reference manual. All constants are taken from OpenCode v2.6.7 (`sample/opencode`, commit `adc7011828`); after upgrading the source, verify each item in this chapter.
:::

## 1. Constants Quick Reference

:::card Compaction and window defaults
- `Settings` defaults are `{ auto: true, keep: 15_000, background: true }`; 15% reserve (at least 16k), unknown window 200k.
- Shrink steps are `0.85 / 0.7 / 0.5 / 0.35`; idle compaction threshold is 200k with TTL ≥ 30 minutes.
- Cache constants: `CACHE_LIFETIME` 5 minutes, `CACHE_MARGIN` 30 seconds, `PRECOMPUTE_LEAD` 60 seconds.
:::

:::card Output budget and estimation
- Estimation uses `CHARS_PER_TOKEN = 4`; output fallback 32k, max 256k, min 1024.
- `ESTIMATE_ERROR = 0.15`, `WINDOW_HEADROOM = 0.01`.
:::

:::card Tool and media limits
- Tool output over 2000 lines / 50 KiB keeps head and tail halves; full output is retained 7 days.
- Image trigger 25 MiB / target 15 MiB; audio/video trigger 60 MiB / 4 items, target 30 MiB / 2 items.
- At most 4 media recoveries; WebSocket idle timeout 30 minutes.
:::

:::card Provider caps and other constants
- OpenAI ChatGPT old window 272k, new window 500k, switched at `gpt-6.1+`; `astra` always 272k.
- Claude window cap 432k (trigger point 367.2k).
- General retry is initial + at most 10 retries; at most 2 continuations.
:::

:::detail Full constants tables
### 1.1 Compaction and Window

| Name | Value | Location |
| --- | --- | --- |
| `Settings` defaults | `{ auto: true, keep: 15_000, background: true }` | `session/compaction.ts` L306 |
| `RESERVE_SHARE` | `0.15` | `session/compaction.ts` |
| `RESERVE_MIN` | `16_000` | Same as above |
| `UNKNOWN_WINDOW` | `200_000` | Same as above |
| `SUMMARY_OUTPUT_FLOOR` | `32_000` | Same as above |
| `SHRINK_STEPS` | `[0.85, 0.7, 0.5, 0.35]` | Same as above |
| Empty-response continuation limit | The last 3 user/assistant messages all empty stops → fail (at most 2 continuations, `{ type: "empty-response" }`) | `session/runner/llm.ts` L517–538 |
| `TRANSCRIPT_LEVELS` | `[0, 1, 2, 3, 4]` (full / clipped output / no output / user only / omitted) | Same as above |
| `TRANSCRIPT_CLIP` | `2_000` characters (1000 each from start and end) | Same as above |
| `IMAGE_TOKEN_ESTIMATE` | `1_500` | Same as above |
| `PDF_TOKEN_ESTIMATE` | `2_000` | Same as above |
| `VIDEO_BASE64_PER_TOKEN` | `500` | Same as above |
| `AUDIO_BASE64_PER_TOKEN` | `650` | Same as above |
| `PRECOMPUTE_LEAD` | `60_000` | Same as above |
| `CACHE_LIFETIME` | `5 * 60_000` ms | Same as above |
| `CACHE_MARGIN` | `30_000` ms | Same as above |
| `PRECOMPUTED_TAIL_SHARE` | `0.4` | Same as above |
| `PRECOMPUTE_MAX_FAILURES` | `2` | Same as above |
| Idle compaction threshold | `promptTokens(anchor) >= 200_000`, cache TTL ≥ 30 minutes | `idleAnchor` / `idleWindow` |
| Idle summary trigger point | `start + ttl * 0.9` | `idleWindow` |
| Subagent list cap | Running direct child sessions first + at most 10 most recent idle, total truncated to 20 (more than 20 running ones are also truncated) | `compaction-subagents.ts` |
| Background task list cap | 20; shell commands clipped to 200 characters | `compaction-background.ts` |

### 1.2 Output Budget and Estimation

| Name | Value | Location |
| --- | --- | --- |
| `CHARS_PER_TOKEN` | `4` | `util/token.ts` |
| Context usage chars/token | Default 4.0; code/schema/tool I/O 3.5; recent-context 3.1; summary body 4.0 | `context-usage-classify.ts`, `context-usage.ts` |
| `OUTPUT_TOKEN_FALLBACK` | `32_000` | `session/model-request.ts` |
| `OUTPUT_TOKEN_MAX` | `256_000` | Same as above |
| `OUTPUT_TOKEN_MIN` | `1_024` | Same as above |
| `ESTIMATE_ERROR` | `0.15` | Same as above |
| `WINDOW_HEADROOM` | `0.01` | Same as above |
| provenance penalty | `reasoning` is scaled proportionally when the provider drops older thinking | calibration logic in `context-usage.ts` |

### 1.3 Tools and Media

| Name | Value | Location |
| --- | --- | --- |
| `ToolOutput.MAX_LINES` / `MAX_BYTES` | `2_000` / `50 * 1024` | `tool-output.ts` |
| `ToolOutput.RETENTION` / `DIRECTORY` | 7 days / `tool-output` | Same as above |
| `ToolOutput` keep ratio (`keepEnds`) | Half from each end (bytes ceil/floor, lines ceil/floor) | Same as above |
| `MAX_ATTACHMENT_BYTES` | `20 * 1024 * 1024` | `session/prompt.ts` |
| `MAX_READ_LINES` / `MAX_READ_BYTES` | `2_000` / `50 * 1024` | `tool/read-filesystem.ts` |
| `IMAGE_BYTES_TRIGGER` / `TARGET` | `25 MiB` / `15 MiB` | `session/model-request.ts` |
| `AUDIO_VIDEO_TRIGGER` | `{ bytes: 60 MiB, count: 4 }` | Same as above |
| `AUDIO_VIDEO_TARGET` | `{ bytes: 30 MiB, count: 2 }` | Same as above |
| Learned count cap margin | `target = max(1, floor(cap * 0.75))` | `session/media-limit.ts` |
| `MAX_MEDIA_RECOVERIES` | `4` | `session/runner/llm.ts` |
| `TOOL_OUTPUT_MAX_CHARS` (recent text) | `1_250` | `session/recent-text.ts` |
| `COOPERATIVE_STOP` | 5 seconds (wait for tools to stop themselves when the user stops) | `session/runner/step.ts` |
| WebSocket idle timeout | `30 minutes` | `session/model-transport.ts` |

### 1.4 Provider Cap Plugins

| Name | Value | Location |
| --- | --- | --- |
| OpenAI ChatGPT old window / new window | `272_000` / `500_000` | `plugin/provider/openai-context-caps.ts` |
| `gpt-6.1+` switch point | `major > 6 \|\| (major == 6 && minor >= 1)`; `astra` is always 272k; parse failure defaults to 500k | Same as above |
| Claude window cap | `432_000` (trigger point `432k × 0.85 = 367.2k`) | `plugin/provider/claude-context-caps.ts` |

### 1.5 Other

| Name | Value | Location |
| --- | --- | --- |
| `TITLE` minimum reasoning-effort variant priority | `none` → `minimal` → `low` (`low` only when ranked lower than the current variant) | `session/context.ts` |
| Continuation cap | Fails when the last 3 entries are all assistant with `finish == "length"` (i.e., at most 2 continuations) | `session/runner/llm.ts` |
| General retry | Initial + up to 10 retries (`Timeout` up to 3; unreachable networks have a separate 1-hour budget), jittered exponential backoff | `model-retry.ts` |
| Default `maxTokens` (title/generate) | Not set; compaction does not apply `WINDOW_HEADROOM` | `session/model-request.ts` L505–518 |
:::

## 2. Key Invariants

:::card Persistence and rereads
- Full history is persisted; the active window is only a read projection; compaction / trimming / truncation never delete original messages.
- Every step (before every physical attempt) re-runs `select` / `load` / estimation and never shares an in-memory array across steps.
- Compaction boundaries only recognize `completed` rows; a native window is replayable only by the model + credential that produced it.
:::

:::card Prefix, budget, and recovery
- Prefix first; changes are expressed as tail appends, compaction rewrites, or trimming with hysteresis.
- The primary request's `maxTokens` and estimation share one accounting; `input + maxTokens` stays within 99% of the window.
- Overflow retries only once; recovery is allowed only before output, and persisted output is settled first, then retried with a new assistant ID.
:::

:::card Instructions, templates, tools, and media
- The summary must contain at least one `##` heading from the template; otherwise NUDGE once, then fail.
- Initial instruction sync is complete (`Unavailable` blocks); updates are monotonic and compaction is the only time they fold in.
- Tool output truncation is idempotent; media degradation is immediate and lossless; every model call is billed at completion.
- A Step is one explicit `llm.stream`; there is no hidden multi-turn tool loop.
:::

:::detail The fifteen key invariants
1. **Full history persisted**: compaction, media trimming, and tool truncation never delete original messages from the database (except explicit revert/deleting the session). The active window is just a read projection.
2. **Re-read every step**: before every physical attempt it re-`select`/`load`s and estimates, never using an in-memory message array shared across steps.
3. **Prefix first**: avoid modifying prefixes that have already been sent; changes are expressed as suffix appends, compaction rewrites, or trimming with hysteresis.
4. **Compaction boundary only recognizes completed**: `running`/`failed` compaction rows are never used as a history start.
5. **Native window is model-bound**: only the model + credential that produced it can replay it; otherwise fall back to an earlier replayable boundary or the raw transcript.
6. **Overflow retries only once**: within the same logical Step, `recoverOverflow` can succeed only once; a second overflow is a terminal failure.
7. **Recoverable only before output**: `TrimMedia` / `Compacted` / `RequireSignature` / `RecoverFull` and `Retry` when no output has been produced require `!recorded.outputStarted`; a retryable failure with persisted output first settles the failed assistant, then retries with a new assistant ID (`freshAssistant`), never silently redoing the already-output part.
8. **Template enforced**: the summary reply must contain at least one `##` heading from the template, otherwise NUDGE once, and failing again is `compaction.failed`.
9. **Budget consistency**: the primary request's `maxTokens` and estimation use the same `measured + estimated` accounting; `input + maxTokens` does not exceed 99% of the window.
10. **Initial instruction sync is complete**: the initial `diff` blocks when encountering an `Unavailable` source (`InitializationBlocked`), and is not allowed to start with an incomplete baseline; later temporary unavailability only keeps the old values.
11. **Instruction updates are monotonic**: updates are appended in time order as `system` messages; compaction (epoch advance) is the only time they are folded into the baseline; after revert, either rebuild to the state before the boundary, or clear and rebuild.
12. **Tool output truncation is idempotent**: if `metadata.truncated` already exists, do not truncate again; error text and successful output go through the same truncation and persistence logic; over-limit output keeps head and tail halves (v2.6.4).
13. **Media degradation is immediate and lossless**: unsupported/over-budget media is replaced with a text description at request assembly, and the original data in the store is unchanged; the `boundMedia` cut-point hysteresis keeps the cache stable.
14. **Cost honesty**: every model call (including failed, interrupted, and background summaries) is billed at completion, never missed because compaction failed or was discarded.
15. **A Step is one explicit `llm.stream`**: there is no hidden in-process multi-turn tool loop; after tool results are persisted, the next Step reassembles history and continues.
:::

## 3. End-to-End Pseudocode (Single-Page Version)

:::card Single-page flow
- Prepare context: `prepareContext` selects and commits instruction deltas; `loadContext` reads active history.
- `runStep` estimates, attempts auto compaction and background precompute, then builds `ModelRequest.primary`.
- The physical attempt handles streaming, concurrent tools, failure classification and recovery; the next Step reassembles from the database.
:::

:::detail Single-page end-to-end pseudocode
```text
┌─────────────────────────────────────── One physical attempt ───────────────────────────────────────┐
│ prepareContext(sessionID):                                                                         │
│   plugins.awaitActivation                                                                          │
│   sel = SessionContext.select(sessionID)                                                           │
│         agent, policy, codeMode mode, modelTools, tool snapshot                                    │
│         cwd + 9 instruction sources → instructions (fixed cache-friendly order)                    │
│   InstructionState.prepare(sel.instructions)                                                       │
│         read all sources → hash diff → publish instructions.updated                                │
│         (initial: baseline only; change: render text → system message)                             │
│                                                                                                    │
│ loadContext(sel):                                                                                  │
│   model = resolveModel(sel.session, kind="primary") |> ThinkingSignature                           │
│   { initial, entries } = SessionHistory.entriesForRunner(                                          │
│         boundary = { ref: model.ref, credentialID })                                               │
│     boundaryRow = latest completed compaction (native requires model match)                        │
│     rows = seq >= boundaryRow.seq                                                                  │
│     decode + parts + blobs; non-replayable native → fall back to earlier boundary                  │
│     keepID → rebuild recent text                                                                   │
│     filter: pre-native system, pre-epoch instruction notices, non-replayable                       │
│   initial = render(instruction_state.initial_values)                                               │
│   messages = entries; attachmentPaths                                                              │
│                                                                                                    │
│ runStep:                                                                                           │
│   est = estimatePrompt(loaded)                                                                     │
│     anchor = latest same-provider assistant with tokens                                            │
│     measured = anchor.input + cache.read + cache.write + output + reasoning                        │
│     estimated = Σ estimate messages after anchor not covered by anchor (first unsupportedParts     │
│                   then boundMedia matching the real request)                                       │
│   compaction.compact({ reason:"auto", context, estimate: est })                                    │
│     └─ due? → held? swap : native? native : summarize → publish Ended                              │
│   compaction.precompute(loaded, { estimate: est })                                                 │
│     └─ distance to ceiling < min(60k, (ceiling-cycleStart)/2) → background summary (before anchor) │
│         else if idle conditions met → register timer                                               │
│   transcript = baseTranscript(loaded)                                                              │
│     system = [agent.system || basePrompt(toolNames), join(initial)]                                │
│     messages = flatMap(toLLMMessages)                                                              │
│   if stepLimitReached: messages += assistant(MAX_STEPS_PROMPT)                                     │
│   req = ModelRequest.primary({ system, messages, inputTokens: est })                               │
│     hooks(context) → maxTokens=outputLimit(limit, est, 1%)                                         │
│     → unsupportedParts → boundMedia(learned caps) → model.request hook                             │
│     → http hooks / ws interceptor                                                                  │
│                                                                                                    │
│ attempt:  llm.stream(req)                                                                          │
│   publish deltas; local tool-call → concurrent executeTool → ToolOutput.truncate                   │
│   stream end: await tools (race on first failure)                                                  │
│   if !outputStarted:                                                                               │
│     MediaLimit/PayloadTooLarge → learn caps → TrimMedia                                            │
│     ContextOverflow/PayloadTooLarge → recoverOverflow? → Compacted                                 │
│     InvalidReasoning + empty signature → reject route → RequireSignature                           │
│   errors → Retry (jittered exp backoff, ≤10) / RecoverFull                                         │
│   finish == length → OutputLimit (≤2 synthetic continuations)                                      │
│   Completed → needsContinuation? next step : idle precompute → BetweenTurns                        │
│                                                                                                    │
│ next step: reassemble from DB (after compaction, start at compaction row) → loop                   │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
:::

## 4. Source Index (by Directory)

:::detail Source locations
| File | Responsibility |
| --- | --- |
| `session/context.ts` | `select` / `load` / `resolveModel` / `selectTitle`; instruction and tool snapshot assembly |
| `session/history.ts` | Boundary, latest compaction query, Parts/Blob hydration, `withRecentText`, `entriesForRunner`, `preview`, `synthetics`, `incompleteAssistants` |
| `session/model-request.ts` | `baseTranscript`, `outputLimit`, `unsupportedParts`, `boundMedia`, `prepare` pipeline, four request entry points (primary/compaction/generate/title) |
| `session/runner/to-llm-message.ts` | Each message type → LLM message; assistant replay; compaction wrapping |
| `session/runner/llm.ts` | `drain`, `advanceToStep`, `runStep`, recovery branches, stale state settlement |
| `session/runner/step.ts` | Physical attempt: stream, tool concurrency, failure classification, settlement |
| `session/runner/retry.ts` | Retry policy wrapper and `RetryScheduled` |
| `session/runner/model.ts` | Model selection and resolution (`select` / `resolve`); title/small model selection is `selectTitle` in `session/context.ts` |
| `session/prompt.ts` | Input materialization: attachment reading, image normalization, skill text, 20 MiB limit |
| `session/instructions.ts` (`instructions/`) | Instruction source abstraction, diff, rendering, builtin/agent sources |
| `session/instruction-state.ts` | Instruction state rows, observe/commit, apply, advanceEpoch, at, rewind, preview |
| `session/instruction-entry.ts` | Session-level `api/<key>` dynamic entries |
| `session/cwd-instructions.ts` | The session cwd's own AGENTS.md/CLAUDE.md source and its discoverability |
| `session/system-prompt.ts` | Default prompt rendering, conditional tool guidance, Code Mode parallel constants |
| `session/runner/prompt/system.txt`, `plugin/system-prompt/*.txt` | Default harness prompt template and per-model override templates (see [System Prompt](open:06-system-prompt)) |
| `plugin/identity.ts`, `tool/plugin/opencode.ts` | `# Your Model` identity block and worktree hint hook |
| `session/compaction.ts` | All compaction logic: triggering, summarization, background precompute, idle compaction, native compaction, shrinking, estimation, ceiling |
| `session/compaction-background.ts` / `compaction-subagents.ts` | Background task / subagent lists in compaction metadata |
| `session/recent-text.ts` | Text serialization for the retained suffix and older messages, 1250-character truncation |
| `session/media-limit.ts` | Learned media count/byte caps (route-level + session-level) |
| `session/usage.ts` | Token normalization, cost, cache TTL probing |
| `session/context-usage.ts` / `context-usage-classify.ts` | Context usage breakdown, bucket classification, provider measured calibration, raw index |
| `session/thinking-signature.ts` | Route-level `requireSignature` learning |
| `session/affinity.ts` | Cache route affinity (parent/source session) |
| `session/event.ts` (`schema/session-event.ts`) | Event definitions and publish types |
| `session/projector.ts` / `message-updater.ts` | Event → row-level projection; compaction, instructions, tools, Step lifecycle |
| `session/session.ts` | Session facade: prompt, compact, revert, skill, shell, etc. |
| `session/inbox.ts` | Input queueing, control items, delivery boundary |
| `session/sql.ts`, database migrations | Table schema (`session_message`, `session_part`, `instruction_state`, `instruction_blob`, `session_inbox`, etc.) |
| `tool-output.ts` | Tool output truncation, full output persistence to disk, 7-day cleanup |
| `tool/read-filesystem.ts`, `tool/plugin/read.ts` | Read pagination, nearby AGENTS.md discovery and injection |
| `plugin/provider/openai-context-caps.ts` / `claude-context-caps.ts` | Provider window/caps plugins |
| `plugin/optimize.ts` | Matching rules and combination modes (override / append / after-first-line) for model-specific prompts |
| `instructions/index.ts`, `instructions/builtins.ts`, `instructions/agent.ts` | Instruction value delta model and concrete sources |
| `packages/schema/src/config/compaction.ts`, `config/flag.ts` | Config and flag contracts |
| `packages/ai/src/text.ts`, `packages/ai/src/route/client.ts` | Low-level `canCompact` / `compact` native compaction |
| `specs/v2/session.md` | Semantic contract for sessions, Steps, instructions, compaction, and recovery |
| `AGENTS.md` (root) | Session Core architecture constraints (each `Keep …` item) |
:::

## 5. FAQ

:::card Compaction and estimation
- After compaction completes, the runner goes back to the top of the loop and reassembles—effectively a brand-new physical attempt.
- `estimatePrompt` builds increments only from the anchor; a background summary keeps the anchor and later messages via `keepID`.
:::

:::card Boundaries and history
- `"local"` reads the raw transcript and is used only by `compactNatively` triggers; old messages are not deleted because full history serves audit, revert, fork and model switching.
- Instruction notices disappear after compaction because `advanceEpoch` updates `initial_values` and filters old notices.
:::

:::card System prompt and recovery
- System prompt templates are inlined at build time, overridden / appended / after-first-line per model, then `# Your Model` is inserted.
- Overflow compaction is allowed only once; old sessions still work after switching models, with portable local summaries and model/credential-bound native state.
:::

:::detail Full FAQ
**Q: Why doesn't the request, after compaction completes, do a "re-estimate immediately and keep sending"?**
A: After `compaction.compact` returns `completed`, the runner `continue`s back to the top of the loop, re-runs `prepareContext` + `loadContext` (reading history from the new boundary), then estimates and assembles the request—that is essentially exactly this action, and it is a brand-new physical attempt.

**Q: Why does `estimatePrompt` build the base transcript starting only from the anchor?**
A: The prompt token count reported by the anchor already includes system, tools, and all history before the anchor; only the increment outside the anchor itself needs to be re-estimated (its output/reasoning and unmeasured messages after the anchor).

**Q: Background summary only covers before the anchor—why does swapping it in keep the anchor and the messages after it?**
A: `startSummary` sets `precomputed.keepID` to `anchor.id`, and `usePrecomputed` writes that `keepID` into the result metadata. Once the compaction message is persisted, `SessionHistory.withRecentText` rebuilds the `recent` text from `keepID` to the compaction row, which is exactly the anchor and the messages after it.

**Q: Why is the native checkpoint sometimes not visible in the `"local"` boundary?**
A: The `"local"` semantics are "read the raw transcript, ignore native windows"; it is currently only used by the trigger mechanism of `compactNatively` (it needs to hand the original messages back to the provider to generate a new checkpoint). Context usage analysis does not use `"local"`; it filters boundaries itself and identifies native windows of the same model.

**Q: Why not just delete old messages to save tokens?**
A: The full history is used for auditing, revert, fork, context usage retrospective, and model switching (different models need different windows); compaction only switches the starting point of the active window.

**Q: Why do instruction update notices disappear after compaction?**
A: When compaction ends, `advanceEpoch` turns `current_values` into the new `initial_values`, and `history.ts` filters out instructions notices with `seq < epoch_start`; the new request's system baseline already contains the current values.

**Q: Where is the default system prompt loaded, and how is it overridden per model?**
A: `system.txt` and `plugin/system-prompt/*.txt` are inlined into strings at build time by Bun's `text` loader; `baseTranscript` first renders with `SessionSystemPrompt.make(toolNames)` and injects tool guidance (replacing the parallel line when `full_codemode` is on), `OptimizePlugin` hooks apply override / append / after-first-line on `system[0]` by model id/family, and `IdentityPlugin` inserts `# Your Model` after it. See [System Prompt](open:06-system-prompt) for the section-by-section analysis and the full pipeline.

**Q: Why is overflow compaction allowed only once?**
A: After one overflow compaction, the request is rebuilt within the same logical Step; if it still overflows after compaction, the remaining content (for example, the latest turn being too large) cannot be resolved by compaction, and further retries would only loop forever or consume cost, so the second one is a terminal failure (the error lands in the session via `StepFailedError`).

**Q: Can an old session continue after switching models?**
A: Yes. Local summaries are fully portable; assistant provider-specific state (encrypted reasoning, signatures, call IDs) is only replayed with the same model and credential, otherwise it degrades to readable text or is dropped; a native window serves as a boundary only when the model/credential match, otherwise it falls back to an earlier replayable boundary.

> For more symptom-driven troubleshooting (overflow, media limits, compaction, logs and commands) see [Troubleshooting](open:reference-06-troubleshooting).
:::
