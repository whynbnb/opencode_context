---
level: beginner
minutes: 5
summary: The six layers, request composition, maintenance timing, and core terminology.
tags: [architecture, terminology, overview]
questions:
  - How is the context of OpenCode 2.x composed?
  - When are compaction or maintenance triggered?
  - What are Boundary, Anchor, and Epoch?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Overview: OpenCode 2.x LLM Context Maintenance Mechanism

> This document is based on the `sample/opencode` source code (OpenCode **v2.6.4**, commit `a448ad5c1c`) and covers only the **2.0+ architecture**, excluding 1.x and earlier versions. Every conclusion can be traced to `packages/core/src/session/`, `packages/core/src/instructions/`, and `packages/ai/src/` in the repository.

## 1. What Is "Context Maintenance"

The "context" of an LLM request is not a continuously growing array; rather, it is **a read-only request re-assembled from persisted history on every step (Step)**. In OpenCode 2.x, context maintenance consists of six cooperating parts:

| Layer | Problem solved | Main modules |
| --- | --- | --- |
| Assembly | What exactly are the `system`, `tools`, `messages`, and `maxTokens` sent to the model on this step | `session/context.ts`, `session/model-request.ts`, `session/runner/to-llm-message.ts` |
| History Boundary | Starting from which entry in the full SQLite transcript does reading yield the "active history" | `session/history.ts` |
| Instructions | How the instruction baseline (AGENTS.md, date/environment, skill catalog, etc.) is incrementally updated as the environment changes without breaking the cached prefix | `session/instruction-state.ts`, `instructions/index.ts` |
| Budget | How to know how big the request is, how much room the window has left, and how much to leave for output | `session/compaction.ts` (`estimatePrompt`/`calculateCeiling`), `session/context-usage.ts` |
| Compaction | How to replace old history with a summary or native checkpoint when approaching the window cap or when the provider has already rejected the request | `session/compaction.ts` |
| Degradation | How to converge when tool output is too large, media is too large/too many/unsupported, streaming fails, or output is too long | `tool-output.ts`, `session/model-request.ts`, `session/media-limit.ts`, `session/runner/step.ts` |

There is one principle that runs through the entire design:

> **The full transcript is always persisted in the database; what the model sees is only the "active window" projected by the rules. Context maintenance is not deleting history; it decides, for each step, "which rows to read, how to render them, and how to compact when they do not fit."**

## 2. Architectural Layers

```text
                 ┌────────────────────────────────────────────────────────────┐
                 │                    SQLite (persistence layer)              │
                 │  session_message(seq, type, data) / session_part / blob_v2  │
                 │  instruction_state / instruction_blob / session_inbox       │
                 └───────────────▲──────────────────────────┬─────────────────┘
                                 │ event projection         │ history read
                 ┌───────────────┴──────────────┐  ┌────────▼──────────────────┐
                 │  Bus + SessionEvent durable  │  │ SessionHistory.entries-    │
                 │  events (compaction.ended…)  │  │ ForRunner / Boundary filter│
                 └───────────────▲──────────────┘  └────────┬──────────────────┘
                                 │                          │
  user input/control item ──▶ SessionInbox ──▶ SessionRunner.drain │
                                        │  reload each Step   ▼
                                        │        SessionContext.select / load
                                        │          ├─ Agent / Model resolution
                                        │          ├─ tool snapshot (by permission & policy)
                                        │          ├─ instruction source load + incremental commit
                                        │          └─ active history + initial instruction baseline
                                        ▼
                              runStep (logical step)
                                 │  estimatePrompt → compaction decision (auto)
                                 │  precompute (background summary precompute)
                                 │  baseTranscript → ModelRequest.primary (hooks, media budget, output cap)
                                 ▼
                              Step.attempt (one physical LLM call)
                                 │  llm.stream → concurrent tool execution → ToolOutput.truncate
                                 │  failure classification → Retry / Compacted / TrimMedia / RequireSignature …
                                 ▼
                              persist Step events → project back to session_message → reread next Step
```

Key characteristics:

1. **Every step is an explicit `llm.stream` call**, continuing from the reloaded history; there is no long-lived in-memory tool loop (see the Session Core constraints in `AGENTS.md` and `specs/v2/session.md`).
2. **A logical Step can contain multiple physical attempts (Physical Attempt)**: general retries, replay after overflow compaction, media trimming, signature retry, output-length continuation, etc. all happen without redelivering user input.
3. **All inputs enter the Inbox first, then are delivered as visible messages**; `session_inbox` stores only unconsumed work, and the delivery event consumes rows and inserts messages within a transaction.
4. **Compaction is also a durable event**: `session.compaction.started / ended / failed` are written into `session_message` (`type = "compaction"`) by the projector, and history reads use the most recent compaction row with `status = completed` as the new boundary.

## 3. Context Sources of a Request

The `LLMRequest` finally received by the model is assembled from four pieces:

```text
┌──────────────────────────── LLMRequest ────────────────────────────┐
│ system:  [0] base harness prompt / agent.system                     │
│          [1] # Your Model (model identity injected by IdentityPlugin) │
│          [2] instruction baseline (Instructions.join(initial))      │
│ tools:   filtered tool definitions in Tool.Snapshot (incl. Code Mode catalog) │
│ messages: toLLMMessages(active history)                             │
│           ├─ history user / synthetic / skill / shell / system …    │
│           ├─ assistant (incl. tool-call / tool-result / reasoning)  │
│           ├─ compaction checkpoint (<conversation-checkpoint>…)     │
│           └─ appended synthetic hints (last-step hint, continuation hint, etc.) │
│ options: maxTokens (fitted to window room), generation params, cache TTL │
│ http:    session affinity headers (x-session-affinity, etc.)        │
└────────────────────────────────────────────────────────────────────┘
```

Among them:

- The **system prompt** is rendered by `SessionSystemPrompt.make(toolNames)` based on `session/runner/prompt/system.txt`, injecting guidance for tools such as `shell`/`write`/`edit`/`question` into `${OPENCODE_TOOL_GUIDANCE}`; then `session.context` hooks apply model-specific specialisation (`OptimizePlugin`), insert `# Your Model` at `system[1]` (`IdentityPlugin`), and push a worktree hint when applicable; if the agent defines its own `system`, the agent's text is used directly and model specialisation is skipped. See [System Prompt](open:06-system-prompt) for the section-by-section analysis and the full loading pipeline.
- The **instruction baseline** is the rendered result of the "initial instruction values" at the start of each step, stored in `instruction_state.initial_values`, concatenated in a fixed order to maximize prompt cache reuse.
- **History messages** are the rows read by `SessionHistory.entriesForRunner` after the "most recent replayable compaction boundary", converted by `toLLMMessages`; certain rows (`agent-switched`, `idle`, in-progress compaction, placeholder records for background shells, etc.) are skipped directly.
- **There are also plugin hooks before and after the request**: `session.context`, `session.model.request`, `session.http.request/response`, `session.retry`, etc. can rewrite system, messages, tools, options, and headers (`model-request.ts`).

## 4. When Maintenance Actions Are Triggered

| Timing | Action | Location |
| --- | --- | --- |
| Before each Step starts | Re-`select` + `load`; commit instruction deltas; estimate prompt and attempt **auto compaction** | `runner/llm.ts` `runStep`, `prepareContext` |
| Before each Step starts (after passing checks) | Start **background summary precompute** `precompute` | `runner/llm.ts` `runStep` |
| After the stream starts, before any durable output is produced | provider reports `ContextOverflow`/`PayloadTooLarge` → **overflow compaction and rebuild the same Step** | `runner/step.ts` → `compaction.compact({reason:"overflow"})` |
| Same as above | `MediaLimit`/`PayloadTooLarge` → tighten media budget, trim old media, then retry | `media-limit.ts`, `model-request.ts` `boundMedia` |
| Same as above | `InvalidReasoning` (empty signature) → remember at routing level and retry | `thinking-signature.ts` |
| Step ends and the session is about to go idle | `precompute(..., { idle })`; register idle summary timer when conditions are met | `runner/llm.ts`, `compaction.ts` |
| Before the next user input is promoted | `compaction.resume` tries to swap in the already-ready idle summary directly | `runner/llm.ts` `advanceToStep` |
| User runs `/compact` | Inbox control item → manual compaction, result projected as a compaction message | `session.ts` `compact`, `runner/llm.ts` |
| When each tool call completes | `ToolOutput.truncate` keeps head and tail halves when output exceeds 2000 lines / 50 KiB, full content persisted to disk | `runner/step.ts`, `tool-output.ts` |
| After tool output enters history | context usage statistics auto-calibrated against the provider's actual tokens | `session/context-usage.ts` |

## 5. Key Terms

- **Step / Physical Attempt**: A Step is one logical model call, which may produce multiple physical attempts due to retry/recovery. Every step begins by rereading history.
- **Turn**: This documentation avoids using "turn" for a single call; in 2.x it is reserved for an assistant turn "from prompt promotion until the session is about to go idle".
- **Boundary**: The history read boundary, with three forms:
  - `"latest"`: both local summaries and native windows act as boundaries (model-agnostic reads, such as UI context preview).
  - `"local"`: only local summaries act as boundaries, ignoring native checkpoints (reading the "raw transcript").
  - `{ ref, credentialID }`: a native checkpoint acts as a boundary only when the target model and credential can replay it (runner primary request).
- **Anchor**: The most recent assistant message produced by the **current provider** that carries `tokens` and has no error. The prompt token count it reports is a "measured value"; messages added after it are estimated by characters, and the sum of the two forms the current request size estimate.
- **Checkpoint**: A message written by a completed compaction. Summary-based checkpoints contain `<summary>` and an optional `<recent-context>`; native checkpoints contain the provider-generated replacement window `native.messages`.
- **Epoch**: The instruction epoch. After a compaction completes, the epoch start advances to the compaction event sequence number, the current instruction values become the new "initial baseline", and subsequent requests no longer replay instruction update notifications from before the compaction.
- **Native Compaction**: Compaction performed by the provider itself (such as Anthropic / OpenAI native context management); the replacement window can only be replayed by the model and credential that generated it.

## 6. Source Index for This Chapter

| Topic | File |
| --- | --- |
| Assembly entry | `packages/core/src/session/context.ts` |
| History read | `packages/core/src/session/history.ts` |
| Model request construction | `packages/core/src/session/model-request.ts`, `runner/to-llm-message.ts` |
| Execution and recovery | `packages/core/src/session/runner/llm.ts`, `runner/step.ts`, `runner/retry.ts` |
| Compaction | `packages/core/src/session/compaction.ts`, `compaction-background.ts`, `compaction-subagents.ts` |
| Instructions | `packages/core/src/session/instruction-state.ts`, `instruction-entry.ts`, `packages/core/src/instructions/*` |
| System prompt | `packages/core/src/session/system-prompt.ts`, `session/runner/prompt/system.txt`, `plugin/optimize.ts`, `plugin/system-prompt/*.txt`, `plugin/identity.ts` |
| Budget and metrics | `packages/core/src/session/compaction.ts` (`estimatePrompt`, etc.), `session/context-usage.ts` |
| Truncation and media | `packages/core/src/tool-output.ts`, `session/media-limit.ts`, `packages/core/src/session/runner/*` |
| Semantic spec | `specs/v2/session.md`, Session Core section of `AGENTS.md` at the repo root |
