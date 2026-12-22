---
level: beginner
minutes: 10
summary: Follow one conversation turn chronologically: input inbox and projection, wake and turn boundary, context assembly and compaction, model routing and protocol encoding, streaming write-back, tool calls and permissions, persistence and wrap-up.
tags: [trace, end-to-end, request lifecycle, guided tour]
questions:
  - What steps does a user message pass through before the model sees it?
  - How does a streaming response travel from the Provider back to the UI and onto disk?
  - After the model decides to call a tool, how do permission checks, tool execution and the next call connect?
  - Where do compaction, snapshots, revert and background jobs fit in the chain?
source: OpenCode v2.6.7 (adc7011828)
---
# End-to-End Request Trace: From Input to Disk

:::card How to read this trace
- One normal turn passes through seven stages in chronological order; each stage maps to a module chapter.
- Cards give the quick tour of a stage; "Details" gives the key calls, state transitions and source entry points.
- Only the happy path is traced; failure recovery, parallelism and compaction branches are noted at the relevant stage.
:::

:::detail Scope and source
> Source: OpenCode v2.6.7 (`adc7011828`), tracing `packages/core/src/{session,context,permission,bus}.ts`, `packages/core/src/session/*`, `packages/ai/src/*`, `packages/server/src/*` and `packages/cli/src/*`. Each stage's "see also" points to the chapter that expands it; this chapter only reorganizes existing facts and adds no new conclusions.

```text
client input
  → session.prompt → session.inbox.enqueued (durable)
  → doorbell / wake → drain → advanceToStep
  → prepareContext (select + load) → assemble request
  → model routing → @opencode/ai preprocessing → protocol encode → HTTP send
  → streaming write-back (durable messages + ephemeral deltas)
  → tool call → permission check → execute → result written back as message
  → next Step or finish → persist / compaction / snapshot / notifications
```
:::

## 1. Stage 1: Input Enqueue and Event Projection

:::card Input enters the Inbox first
- Clients (TUI / Desktop / CLI / SDK) call operations such as `session.prompt`; the server verifies Location and session ownership.
- User input first becomes the durable event `session.inbox.enqueued`, projected into a `session_inbox` row; it is not in model-visible history yet.
- With `wake: true`, `session_v2.doorbell` is rung in the same transaction to notify the executor of new work.
:::

:::card Delivery turns it into a message
- `session.inbox.delivered` deletes the inbox row and writes `session_message` in the same transaction, so a crash cannot stop halfway.
- `delivery` decides whether input is a `steer` for the current Step or queued for promotion at the next boundary.
- If the session has no title yet, the boundary that promotes new input generates one in the background without blocking the main chain.
:::

:::detail Key points of enqueue and delivery
- `Session.prompt(...)` first publishes the input as `session.inbox.enqueued`; the projector inserts a `session_inbox` row (not yet in model-visible history).
- The executor is woken by `SessionExecution.wake(sessionID)`, which coalesces wakes and serializes the same session.
- Only when stage 2's `advanceToStep` reaches the new input does `inbox.promote` publish `InboxDelivered`: the inbox row is deleted and the message row is written in one transaction.
- See [Events and Projection](open:session-01-event-store), [Step Lifecycle](open:04-step-lifecycle), and [HTTP API, Event Stream and SDK](open:server-01-http-api-events-sdk).
:::

## 2. Stage 2: Wake, Serialization, and Turn Boundary

:::card Wake and serialize
- `SessionExecution.wake` coalesces wakes through an in-process coordinator; turns of the same session run serially.
- Each turn starts in `SessionRunner.drain`, which first settles leftover `running` compactions as failed and leftover tool calls as aborted.
:::

:::card Boundary loop `advanceToStep`
- Handles control items such as manual compaction and move; before new input is promoted it tries to swap in a ready idle summary.
- Every context preparation commits instruction deltas, then `inbox.promote` delivers pending input as messages and resets the step quota.
- Only `Ready` moves on to the next stage; otherwise the loop continues or the turn ends.
:::

:::detail Responsibilities of drain and advanceToStep
```text
drain:
  settleStaleCompactions → settleStaleToolCalls
  loop:
    advanceToStep()
      ├─ control items: compaction / move
      ├─ idle boundary: experimental.idle hook
      ├─ prepareContext → InstructionState.prepare
      ├─ swap in ready idle summary (compaction.resume)
      ├─ inbox.promote → new input enters history
      └─ return Ready(context)
    runStep(context, step, ...)
```

- Startup cleanup ensures the previous process crash leaves no permanent `running` tools or compactions.
- Each branch of `advanceToStep` may change the context, so the request is only assembled after `Ready`.
- With no new input and no control items, `drain` returns `Complete()` and the turn ends.
- See [Step Lifecycle](open:04-step-lifecycle), [Instruction System](open:05-instructions), and [Background Jobs](open:session-03-background-jobs).
:::

## 3. Stage 3: Context Assembly and Compaction

:::card Two-phase assembly
- `select` (Location level) fixes the Agent, effective permission policy, model candidates, tool snapshot and instruction sources.
- `load` (more expensive) resolves the model and reads active history and the instruction baseline in one transaction.
- The Agent decides the model, permissions and system prompt; model resolution tries `session.model`, the Agent model, the last model and then fallback.
:::

:::card Instructions, history, and budget
- Instructions combine in a fixed order: built-in date/environment, instruction discovery, skills/references/MCP instructions, and finally Agent instructions (switching Agent only changes the tail).
- History is projected into `LLMRequest` messages from the latest compaction boundary; media is deduplicated by Blob and hydrated into inline content on read.
- `estimatePrompt` and the model window derive the output budget `maxTokens`; prefix layout stays cache-friendly and cache breakpoints are injected before encoding.
:::

:::card Compaction happens before the request
- Each `runStep` re-prepares context and attempts `auto` compaction, then re-reads history when done.
- The auto-compaction threshold comes from `buffer` below the window (default `max(15%, 16k)`); `overflow` compaction triggers when the Provider rejects an over-long request.
- Background summary precompute and native compaction are dispatched in `compact(trigger)`; a finished result is appended as one compaction message.
:::

:::detail Where assembly meets compaction
```text
prepareContext(sessionID)
  select(sessionID)              // agent, policy, model candidates, tool snapshot, instruction sources
  InstructionState.prepare(...)  // instruction deltas and hash diff
  load(selected)                 // active history, instruction baseline, output budget

runStep:
  context = reload (with post-compaction history)
  compaction.compact({ reason: "auto" })   // when due() holds
  hooks → background precompute
  request = buildLLMRequest(context, maxTokens)
  ai.stream(request, options)
```

- Finishing a compaction advances the instruction Epoch; the new baseline no longer resends content already folded into the summary.
- See [Request Anatomy](open:02-request-assembly), [Message Projection and History Boundary](open:03-message-projection), [Instruction System](open:05-instructions), [System Prompt](open:06-system-prompt), [Measurement and Budget](open:08-measurement-window), [Compaction](open:09-compaction-summary), [Background and Native Compaction](open:10-compaction-background-native), [Caching](open:11-caching-providers), and [Agent Model](open:agent-01-agent-model).
:::

## 4. Stage 4: Model Routing, Protocol Encoding, and Send

:::card From model reference to Provider
- `Model.Ref` resolves through the catalog and `models.dev` to a concrete Provider / model; credentials come from the `/connect` credential table, environment variables or a company identity.
- Provider, model record and API selection together decide the protocol implementation; compatible hosts use the `openai-compatible` / `anthropic-compatible` packages.
:::

:::card Encoding, sending, and retry
- Before encoding, `@opencode/ai` applies async tools, tool-history normalization, tool/reasoning updates and cache breakpoints in order.
- The protocol encoder builds URL, headers and body; `send` overlays configured body/query/header and applies Auth, while `executor` handles TLS, timeouts and custom fetch.
- Errors are retried by class; ordinary retries do not consume step quota. Empty stop responses auto-continue, and overflow compacts then retries.
:::

:::detail Request channel at a glance
```text
core SessionStep.attempt
  → ai.stream(LLMRequest, options)
      route/client:
        applyAsyncTools → normalizeToolHistory → toolUpdates → effortUpdates → cache-policy
      protocol.encode → { url, headers, body }
      send(+auth, +body/query/headers) → executor(TLS, timeouts, fetch middleware)
      → provider HTTP/WebSocket
      ← StreamEvent…
```

- Failure classes and recovery branches (`MediaLimit` / `ContextOverflow` / `InvalidReasoning`, no retry on certificate failures) live in [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry).
- Protocol shapes, API selection and compatibility fields live in [API Protocols and Compatibility](open:api-01-api-compatibility); credentials and identity live in [Provider and Model Resolution](open:model-01-providers-models-auth).
:::

## 5. Stage 5: Streaming Write-Back

:::card Two destinations for stream events
- The Provider stream is normalized into `StreamEvent` (text/reasoning deltas, tool-argument deltas, `step-start` / `step-finish` / `tool-result` / `finish`, etc.).
- Streaming deltas notify the UI as ephemeral events, while completed message parts and tool calls are persisted as durable events; the first delta publishes immediately and later ones batch for about 100ms.
- After `step-finish` / `finish`, usage and cost are estimated and written to ephemeral events such as `session.usage.updated`.
:::

:::card Clients receive events
- The UI subscribes to public events via the `GET /api/event` SSE stream, optionally filtered by `types`; the connection first receives `server.connected`.
- The event stream is a volatile contract: disconnects are not replayed; clients refetch REST state or read the durable event table when they need to recover.
- Tool progress also travels as ephemeral events (`session.tool.progress`) and does not block the model stream.
:::

:::detail Streaming publish and SSE path
```text
provider stream
  → publisher: event classification
      ├─ durable: completed text/tool calls/stream-finish events → Bus.publish → same-transaction projection
      └─ ephemeral: text/reasoning/tool-input deltas, usage, status → notify only
  → EventFeed (GET /api/event) → SSE frames → client UI
```

- Stream compression (gzip), keep-alive and backpressure (4096-slot queue per subscriber) live in [HTTP API, Event Stream and SDK](open:server-01-http-api-events-sdk).
- The data model of durable and ephemeral events lives in [Events and Projection](open:session-01-event-store); for troubleshooting when old events are not replayed see [Troubleshooting](open:reference-06-troubleshooting).
:::

## 6. Stage 6: Tool Calls, Permissions, and the Next Step

:::card The call pipeline
- After the model emits a `tool-call`, `Tool.Service` validates input against the Schema, triggers the `execute.before` hook, then runs the permission check.
- Inside the tool implementation it calls `Permission.assert` / `FileAccess` / `ShellPermissions`; when confirmation is needed it emits `permission.asked` and waits for a user or rule reply.
- On success it triggers `execute.after` and normalizes content blocks; any thrown value becomes a `Tool.Error`, preserving the original cause for permission errors.
:::

:::card Results return to history and feed the next step
- The runner truncates tool results (head and tail halves beyond thresholds, full content written to disk) and writes them to `session_message` / `session_part`, making them visible history for the next step.
- After parallel local tools settle, `runStep` continues with the next Step if outputs still need to be delivered to the model; otherwise it wraps up by `endsTurnTool` or the step limit.
- The subagent tool creates a separate session whose result returns to the parent by report; background shell / Code Mode tasks settle through Jobs and synthesize notifications.
:::

:::detail Permission and tool execution details
- Rule evaluation is last-match-wins; when unattended, `ask` must be allowed by an `Unattended` rule; `--auto` never overrides `deny` or organization policies.
- Nested Code Mode calls have their own `CallID`, while permission requests are shown on the outer call; a persistent REPL encourages keeping small results in variables.
- Tool output thresholds, media degradation and adaptive budgets live in [Tool Output and Media](open:07-limits-media-tools).
- See [Tool Registration, Execution, and Snapshots](open:tools-01-tool-registry), [Shell and Permission Engine](open:tools-02-shell-permissions), [Shell Execution](open:tools-03-shell-execution), [Background Jobs](open:session-03-background-jobs), and [Subagents](open:agent-03-subagents).
:::

## 7. Stage 7: Persistence, Wrap-Up, and the Next Wake

:::card Events and content hit disk
- Every durable event allocates an aggregate seq and runs projectors in the same transaction, updating projection tables such as `session_message`, `session_part` and `session_v2`.
- Media is content-addressed by SHA-256 in the Blob table; streaming `session_part` updates only the changed row, and the full transcript is never deleted.
- Every model call is accounted and publishes usage; cost is estimated after stream events arrive and written to usage.
:::

:::card Snapshots, revert, and background jobs
- A git snapshot is captured in the background when a Step starts, without blocking the request; `revert.stage` restores files, `revert.clear` cancels it, and only `revert.commit` actually deletes history.
- During a revert the session doorbell is silenced for protection; the `revert.commit` projection clears `doorbell` to `false`, so new work rings it again.
- Finished background jobs enqueue a synthetic message carrying `notificationID` (with `wake: true`) to wake the parent session; after restart they recover via the durable doorbell and claim.
:::

:::card Turn completion
- When the boundary loop finds no new input and no control items it returns `Complete()`; the UI receives ephemeral events such as `session.status` / `session.idle`.
- The next input starts over at stage 1: enqueue, projection, ring, wake.
- For symptom-driven troubleshooting beyond the happy path, go to [Troubleshooting](open:reference-06-troubleshooting).
:::

:::detail Data shapes for persistence and wrap-up
```text
attempt start:
  background git snapshot (does not block sending)

durable events (same transaction):
  session.inbox.delivered → delete session_inbox + insert session_message
  message/tool-call/compaction/revert events → projector → session_* tables
  media content → SessionBlob (SHA-256) → blob_v2

turn end:
  session.status / session.idle (ephemeral) → SSE → UI
  Complete(); doorbell waits for the next ring

background jobs:
  Job finishes → synthetic notification enqueued (wake: true) → back to stage 1
```

- Data retention, Blob reclamation and Job settlement details live in [Background Jobs, Revert, and Retention](open:session-02-jobs-revert-retention) and [Background Jobs](open:session-03-background-jobs).
- The full table schema for events and projection lives in [Events and Projection](open:session-01-event-store).
:::

## 8. Source Index

:::detail Source locations
- Sessions and events: `packages/schema/src/session-event.ts`, `packages/core/src/bus.ts`, `packages/core/src/session/{projector,sql,store}.ts`, `packages/core/src/session/doorbell.ts`
- Execution and context: `packages/core/src/session/{runner,context,model-request,history}.ts`, `packages/core/src/session/runner/to-llm-message.ts`, `packages/core/src/session/compaction.ts`
- Models and protocols: `packages/ai/src/route/client.ts`, `packages/ai/src/protocols/*`, `packages/core/src/plugin/provider/*`
- Tools and permissions: `packages/core/src/tool/*`, `packages/core/src/permission.ts`, `packages/core/src/permission/policy.ts`
- Server and event stream: `packages/protocol/src/api.ts`, `packages/server/src/event-feed.ts`, `packages/server/src/handlers/session.ts`
:::
