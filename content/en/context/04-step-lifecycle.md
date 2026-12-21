---
level: advanced
minutes: 7
summary: From enqueue to Step end: the boundary loop, recovery branches, and output continuation.
tags: [Step, recovery, retry, Inbox]
questions:
  - What steps does a single user message go through?
  - What happens when a provider rejects or the stream drops?
  - Why can overlong output continue automatically?
  - How is a subagent's context isolated and reported back?
source: OpenCode v2.6.7 (adc7011828)
---
# Execution Lifecycle: Drain, Step, and Recovery Branches

:::detail Scope and source
> Corresponding source: `packages/core/src/session/runner/llm.ts`, `runner/step.ts`, `runner/retry.ts`, `runner/index.ts`, `session/session.ts`, `session/inbox.ts`
:::

## 1. From Input to a Single Model Call

:::card From input to execution
- User input first projects as a durable event into the Inbox, then wakes the executor.
- The executor coalesces wakeups and serializes the same session.
- `drain` is the Turn boundary loop, advancing until `Ready` or completion.
:::

:::card Startup cleanup
- `drain` first settles leftover running compactions as failed.
- It settles leftover streaming or running tools as aborted.
:::

:::card Boundary loop advanceToStep
- Handles manual compaction and move control items, and triggers the idle hook when needed.
- Before promoting new input it tries to swap in a ready idle summary.
- Each step re-prepares context and commits instruction deltas.
:::

:::detail Full flow from enqueue to model call
```text
Session.prompt(...) ──▶ session.inbox.enqueued (durable event)
                           │ projection inserts a session_inbox row (not yet in model-visible history)
                           ▼
                     SessionExecution.wake(sessionID)
                           │ in-process coordinator coalesces wakeups and serializes the same session
                           ▼
                     SessionRunner.drain({ sessionID, at, ... })
```

`drain` is the boundary loop of a Turn; it first settles `running` compactions and open tool calls left behind by a previous process death, then calls `advanceToStep()` repeatedly until it gets `Ready` or finishes:

```ts
drain(input):
  at = input.at ?? { _tag: "Fresh", forced: false }
  step = at._tag == "Continue" ? at.step : 1
  entering = true
  if at is Fresh and not forced:
      pending = SessionInbox.boundary(db, sessionID, reach(at, entering, promotable))
      if pending is empty or Parked: return Complete()

  plugins.awaitActivation
  settleStaleCompactions(sessionID)   // leftover running compactions → emit Compaction.Failed(interrupted)
  settleStaleToolCalls(sessionID)     // leftover streaming/running tools → Tool.Failed + end assistant

  loop:
    next = advanceToStep()
    if next._tag != "Ready": return next
    continuing = runStep(next.context, step, interruption, stopReason)
    step++
    at = continuing ? { _tag:"Continue", step } : { _tag:"BetweenTurns" }
    entering = false
```

### 1.1 `advanceToStep`: What Is Redone at Every Boundary

```ts
advanceToStep():
  loop:
    if lifecycle.isClosed(): close transport; return Reloaded({ at })

    // check the boundary inside the serialization lock
    pending = inbox.boundary(db, sessionID, reach(at, entering, promotable))
    if pending is Control:
        - item.type == "compaction": publish InboxDelivered + Compaction.Started(reason:"manual", inputID)
        - item.type == "move":       close transport; publish InboxDelivered + Moved
    // boundaries that are neither Continue nor steer reset the step quota to 1

    if pending is Control("compaction"):
        selected = context.select(sessionID)
        model    = context.resolveModel(selected.session, { kind:"compaction", agent })
        history  = SessionHistory.preview(db, sessionID, selected.instructions, model)
        result   = compaction.compact({ reason:"manual", inputID,
                     context: { session, agent, tools, model, initial: history.initial, messages: history.messages } })
        if result.status == "completed": mediaLimits.clearSession(sessionID)
        continue    // the compaction result has landed as a message; the next round re-checks the boundary

    if pending is Control("move"): return Moved(...)

    // boundary where the session is about to go idle: trigger the experimental.idle hook to see if a plugin injects more input
    if (at == BetweenTurns or Fresh not forced) && pending is not Promote:
        if pending is Parked or at != BetweenTurns: return Complete()   // a drain that only handles control items does not trigger the hook
        trigger hooks("session", "experimental.idle", { sessionID, background })
        if inbox has no input: return Complete()
        continue

    // advance normally and run one step
    selected = prepareContext(sessionID)          // select + InstructionState.prepare
    if pending is Promote && at != Continue:
        // new user input is about to enter history (possibly with attachments); first try swapping in a ready idle summary,
        // to prevent new input (especially attachments) from being written into the plain-text recent part of the summary
        if compaction.resume(sessionID, context.load(selected)):
            mediaLimits.clearSession(sessionID); return undefined  // continue the loop and prepare again

    recordStep(sessionID, first)                  // context messages produced by the experimental.step hook are written directly to history
    promoted = inbox.promote(sessionID, entering && at != Continue ? promotable : "steer")
    if promoted == undefined: return undefined    // a control arrived during preparation; it takes over this boundary
    if promoted > 0:
        if no parentID and title not yet generated: generate title in background
        step = 1                                  // new user input resets the step quota
    return { _tag:"Ready", context: loadContext(selected) }
```

`loadContext` additionally handles one detail of the Code Mode REPL: if `replModeKey` exists, `CodeModeRepl.needsEmptyNotice(messages)` is true, and `repl.isEmpty(db, sessionID, replModeKey)` holds (there are no bindings in the current REPL and the notice is not a duplicate), it first writes a synthetic `EMPTY_NOTICE` and then reloads history, ensuring the model knows the REPL bindings are lost.

`prepareContext` runs `InstructionState.prepare` on every step (reads all instruction sources and hash-diffs them against current values, committing deltas). Initially it only establishes the baseline without producing update messages; if the initial sync is blocked by an "unavailable source" (`Instructions.InitializationBlocked`), delivered input is kept pending.
:::

## 2. `runStep`: The Logical Step Loop

:::card Per-round Step flow
- Re-prepare context and try auto compaction; if it completes, reread history.
- After compaction give the experimental hook a chance to write context, then start background precompute.
- Build the transcript and primary request, then perform one physical attempt.
:::

:::card Outcome dispatch
- On completion continue to the next step or return to the idle boundary.
- Retries do not consume the step quota or redeliver user input.
- Overlong output inserts a continuation hint; an empty stop response continues automatically (at most twice, three consecutive empty stops fail); overflow compaction happens at most once per step.
:::

:::detail runStep main loop and outcome dispatch
A logical Step is driven by an outer `while (true)`; each iteration re-prepares context, checks compaction, assembles the request, and performs one physical attempt:

```ts
runStep(first, stepNumber, interruption, stopReason):
  assistantMessageID = new ID
  retry = SessionRunnerRetry.make(bus, sessionID)
  initial = first
  recoverOverflow = true          // a Step performs at most one overflow compaction
  mediaRecoveries  = 4            // MAX_MEDIA_RECOVERIES
  recoverSignature = true
  recoverContinuation = true
  compactedSinceStep = false
  retryAttempt = undefined

  loop:
    // 1. re-prepare context (use `first` passed from the boundary the first time; re-select + load after retry/compaction)
    checked = initial ?? prepareContext(...).flatMap(retryAttempt ? context.load
                                                                 : loadContext)
    initial = undefined

    // 2. auto compaction check (runs before every physical attempt)
    checkedEstimate = SessionCompaction.estimatePrompt(checked)
    compacted = compaction.compact({ reason: "auto", context: checked, estimate: checkedEstimate })
    if compacted.status == "failed":     fail StepFailedError(compacted.error)
    if compacted.status == "completed":
        mediaLimits.clearSession(sessionID)
        assistantMessageID = new ID           // after compaction this is a new assistant message
        compactedSinceStep = true
        continue                             // go back to the top of the loop and re-read the history rewritten by compaction

    // 3. if compaction just happened, first give the experimental.step hook a chance to write new context
    loaded = compactedSinceStep && recordStep(sessionID, false) ? reload() : checked
    compactedSinceStep = false

    // 4. background summary precompute (no waiting, non-blocking)
    estimate = (loaded === checked) ? checkedEstimate : estimatePrompt(loaded)
    compaction.precompute(Effect.succeed(loaded), { estimate })

    // 5. build baseTranscript and issue the primary request
    stepLimitReached = agent.steps != undefined && stepNumber >= agent.steps
    transcript = baseTranscript({
        agent, model, tools, initial: loaded.initial,
        messages: loaded.messages, attachmentPaths: loaded.attachmentPaths
    })
    requestMessages =
        stepLimitReached
          ? [...transcript.messages,
             assistant(endsTurnTool == undefined
               ? "This is your last step: tools won't run. Reply with what you did, what's left, and what to do next."
               : `This is your last step: only ${endsTurnTool} will run. Call ${endsTurnTool} now with your result.`)]
          : transcript.messages
    prepared = context.request.primary({
        session, agent, model, tools,
        system: transcript.system, messages: requestMessages,
        webSocket: "session", inputTokens: estimate
    })

    // 6. one physical attempt (see section 3)
    outcome = steps.attempt({ ..., prepared, retryAttempt,
        recoverOverflow: only when recoverOverflow: compact({reason:"overflow"}) and return whether completed,
        recoverMedia:    record into mediaLimits learned values and return whether another retry is possible,
        recoverSignature: signatures.reject(model) and return true,
        recoverContinuation })
    retryAttempt = undefined

    // 7. dispatch on outcome
    switch outcome:
      Completed:
        if !outcome.needsContinuation:
            // session is about to go idle: try background precompute once more with this response's cache start/TTL (idle window)
            compaction.precompute(store.context(sessionID).map(m => ({ ...loaded, messages: m })),
                                  { idle: outcome.cache })
        return outcome.needsContinuation      // true → continue in the next step; false → BetweenTurns

      Retry:
        retryAttempt = outcome.decision.attempt
        retry.wait({ decision, error, assistantMessageID })
          // interruption cleanup: not a new assistant and not shutdown → settleAssistant(aborted)
        if outcome.freshAssistant: assistantMessageID = new ID
        continue

      OutputLimit:
        // the last 3 user/assistant messages are all finish == "length" → truncated even after two consecutive continuations → fail
        if exhausted: fail StepFailedError({ type:"output-limit", ... })
        if outcome.needsContinuation: return true
        // otherwise insert a synthetic continuation prompt, switch to a new assistant ID, and continue the loop
        bus.publish(SessionEvent.Synthetic, {
          text: "Your last response hit the output token limit (stop reason: length). " +
                "Do not apologize, recap, or repeat yourself. Break the remaining work into smaller pieces."
        })
        assistantMessageID = new ID
        continue

      EmptyResponse:               // v2.6.5: finish == "stop" with no visible output
        // the last 3 user/assistant messages are all empty stops → fail StepFailedError({ type:"empty-response" })
        // otherwise publish CONTINUE_AFTER_EMPTY_RESPONSE, switch to a new assistant ID, and continue
        continue

      Compacted:
        recoverOverflow = false               // no second overflow compaction within the same Step
        mediaLimits.clearSession(sessionID)
        assistantMessageID = new ID
        compactedSinceStep = true
        continue

      TrimMedia:        mediaRecoveries--;      continue
      RequireSignature: recoverSignature = false; continue
      RecoverFull:      recoverContinuation = false; continue
```

> Note: on the normal path, `compaction.precompute` is called **every round** with the current `loaded` and `estimate` (internally it decides based on thresholds and cache conditions whether to actually start a background job), not only at the end; the final call with `{ idle }` additionally manages the "idle summary timer".
:::

## 3. Physical Attempt `SessionStep.attempt`

:::card Streaming and tool execution
- Capture a git snapshot in the background without blocking the request.
- Stream events publish as durable events; local tools run concurrently and truncate output.
- Wait until the stream really ends so the next request can reuse the cache.
:::

:::card Recoverable failures
- Before output starts, recover via the `MediaLimit`, `ContextOverflow` or `InvalidReasoning` branches.
- Generic retry does at most 10 tries, using the longer backoff or provider delay.
- Certificate failures are not retried; plugins can alter decisions via `session.retry`.
:::

:::card Termination conditions
- An agent can configure a step limit; the last step appends an assistant-role hint.
- A successful `endsTurnTool` call can end the turn directly.
- Completion checks whether local tool results still need delivery on the next step.
:::

:::card Stale state cleanup
- Every `drain` settles interrupted compactions as failed.
- It settles leftover running tools as aborted and ends their assistants.
:::

:::detail attempt stream handling, error classification and recovery branches
```text
attempt(input):
  pendingStartSnapshot = capture git snapshot in background (does not block sending the request)
  started = now
  publisher = createStreamEventPublisher(...)       // publishes stream events as durable events and maintains content awaiting persistence
  toolRuns = []
  endsTurn = false

  providerStream = llm.stream(prepared.request, prepared.options)
    .runForEach(event =>
        if publisher.providerFailed(): return
        if !publisher.hasStarted(): await pendingStartSnapshot
        publisher.publish(event)                    // text/reasoning/tool-input/usage etc.
        if event is a locally executed tool-call:
            forkScoped(
              executeTool(event, cancel)            // concurrent execution; supports cooperative cancellation
                .flatMap(ToolOutput.truncate)       // 2000 lines / 50 KiB truncation (see dedicated chapter)
                .flatMap(outcome => publisher.toolExecution(event.id, event.name, outcome))
                .catchTag("Tool.Error", e =>
                    ToolOutput.truncate({ text: e.message }).flatMap(b =>
                        publisher.failTool(event.id,
                          { ...toSessionError(e), message: truncated error text }, e.metadata)))
            )
    )

  stream = await providerStream          // read until the stream really ends, ensuring the next request can reuse the cache
  // tools are awaited via raceAll: any tool failure/interaction (permission denial, question cancellation) immediately stops the remaining tools
  tools = classifyToolExits(exits, ...)

  // (A) several "recoverable failures" before any durable output has been produced
  if !outputStarted && streamFailure is MediaLimit/PayloadTooLarge && recoverMedia(...):
      return Outcome.TrimMedia
  if !outputStarted && streamFailure is ContextOverflow/PayloadTooLarge && recoverOverflow:
      return Outcome.Compacted
  if !outputStarted && streamFailure is InvalidReasoning && request contains empty signature && recoverSignature:
      return Outcome.RequireSignature

  // (B) settle assistant and tools; compute usage, snapshot diff
  // (C) retryable error with no output produced → Outcome.Retry
  // (D) RecoverFull: network error and recovery is retry-full / rotate-and-retry-full and no output produced
  // (E) error after output was produced → fail assistant → return Retry{freshAssistant:true} as needed
  // (F) tool interaction (user denial/cancellation, waiting):
  //       user-initiated abort → stopReason("user") + interrupt
  //       caused only by Location closing → Completed({ needsContinuation: true })
  // (G) success:
  needsContinuation = !endsTurn && !lastStep && record.needsContinuation
  //   record.needsContinuation = this step has at least one non-provider-executed tool
  //   (called or settled; i.e. the model just called a local tool and the result must be handed to it in the next step)
  //   when endsTurn (endsTurnTool was called) or lastStep is true, forces termination
  if finish == "length": return OutputLimit({ needsContinuation })
  return Completed({ needsContinuation, cache: { started, ttl: cacheTTL(usage, metadataKey) } })
```

### 3.1 Retry Policy

- The generic scheduling retry `SessionRunnerRetry` delegates to `ModelRetry.policy`: initial request + up to 10 retries (jittered exponential backoff starting at 2s, single-interval cap of 10s; about 84s total wait if all fail); if the provider gives a longer retry delay, the longer one is used (capped at 15 minutes); `Timeout` errors count at most 3 times; unreachable network errors have a separate budget of about 1 hour; certificate failures are not retried. Plugins can modify/cancel the decision via the `session.retry` hook.
- When retrying before any output is produced, `publisher.startAssistant()` first ensures the existing assistant row exists and clears the old retry/error state; then the `session.retry.scheduled` event published by `SessionRunnerRetry.wait` projects `attempt`, `at`, `error` onto that assistant. If durable output has already been produced, `failAssistant` first settles this failed partial output, then retry continues with a new assistant message ID (`freshAssistant`), keeping the old partial output.
- Retries do not consume the agent's step quota (steps are logical); user input is not re-delivered.
- `ContextOverflow`, `PayloadTooLarge`, and `MediaLimit` do not go through generic retry; they take the compaction or media trimming branches respectively.
- When the stream has not started producing output (`!outputStarted`), failed tool calls are already settled; `publisher` guarantees every Step eventually publishes `session.step.ended` or `session.step.failed`.

### 3.2 Step Limit and Termination Conditions

- An agent can configure a `steps` limit: when `stepNumber >= agent.steps`, **a prompt with the assistant role is appended** (not user!) to the end of the messages, with content `MAX_STEPS_PROMPT` (if `codemode_agents` is enabled and the session has a structured output tool, the prompt switches to `OUTPUT_TOOL`). At this point `lastStep: true` is passed to attempt, and all tool calls except `endsTurnTool` directly return `"Tools are disabled on the last step."`.
- If `endsTurnTool` exists (Code Mode Agents' `OUTPUT_TOOL`), a successful call to it by the model can end the turn (`endsTurn = true`), so there is no longer a need to stop via a tool-less response.
- After `Compaction.Ended`, the assistant message ID is reset; if `Step.Started` finds an assistant row with the same ID already exists, it reopens it in place (clearing `retry`/`error`/`finish`/`native`/`time.completed` etc.); otherwise it first marks the current unfinished assistant as completed, then appends a new row.

### 3.3 Stale State Cleanup

At the start of every `drain`:

- `settleStaleCompactions`: compactions still `running` (whose finalizer did not run when the process died) publish `Compaction.Failed` with error `{ type: "compaction.interrupted" }`, settled in reverse chronological order.
- `settleStaleToolCalls`: for tools still `streaming` or `running` in an unfinished assistant, publish `Tool.Failed(aborted)` (carrying the original `assistantMessageID`, tool name, subagent sessionID, etc.), and end that assistant. This way "event projection" never leaves tools that run forever.
:::

## 4. Sequence Overview

:::card Execution main line
- After wakeup, `drain` cleans stale state and enters the boundary loop.
- `advanceToStep` handles control items, idle, or the ready step.
- `runStep` loops through compaction, precompute, request and outcome until done.
:::

:::detail Sequence overview diagram
```text
Wake ─▶ drain ─▶ [settle stale] ─▶ advanceToStep ─┬─ Control(compact) ─▶ compact(manual) ─  ┐
                                                   ├─ Control(move)    ─▶ Moved             │
                                                   ├─ idle hook / no input ─▶ Complete      │
                                                   └─ Ready(loadContext) ◀───────────────── ┘
                                                        │
                                                        ▼
                                       runStep ─┬─ compact(auto) ─ done ─▶ reload ─         ┐
                                                ├─ precompute(estimate)                     │
                                                ├─ build transcript + primary request       │
                                                ├─ steps.attempt ──▶ Retry/TrimMedia/       │
                                                │                    RequireSignature/      │
                                                │                    Compacted/… ─          ┤
                                                ├─ OutputLimit ─▶ synthetic continuation    │
                                                └─ Completed ─▶ precompute(idle) ─          ┘
```
:::

## 5. Subagent Context

:::card Independent child session
- A subagent is a separate Session whose `parentID` points to the parent session.
- Parent history never enters the child, and the child's full transcript never flows back.
- The parent only receives one very small synthetic report.
:::

:::card Dispatch and isolation
- The `subagent` tool is exposed only to allowed non-primary agents and is depth-limited.
- The child inherits location, project and permissions but starts with empty, independently assembled history.
- The child does no idle compaction, but can still do auto, manual or overflow compaction.
:::

:::card Reporting results
- When the subagent goes idle, its last assistant text becomes a synthetic message to the parent.
- The synthetic message contains only result text and still-running background items, no history or tool calls.
- The parent can call `subagent` again with the same `sessionID` to continue. For the full SubagentJob cycle, held/recheck and report delivery see [Subagents: Dispatch, Background Collaboration and Reports](open:agent-03-subagents).
:::

:::card Subagent list after compaction
- With `compaction_jobs` on, a `<subagents>` block is generated.
- It lists running child sessions plus the most recent idle ones, at most 20 total.
- Each line has session ID, agent, state and title for assigning more work.
:::

:::detail Subagent isolation, dispatch and reporting
A subagent is not a loop inside the parent session, but a **separate child Session** (`parentID` points to the parent session): the parent session's history does not enter the child session, the child session's full transcript does not flow back to the parent either, and the parent only receives one very small synthetic report.

### 5.1 Dispatch: The `subagent` Tool

`tool/plugin/subagent.ts` is only exposed to agents that are not primary, not hidden, and allowed by the parent session's policy; the tool description automatically gets an `Available subagents` list appended at the end.

```text
subagent({ agent, description, prompt, model?, sessionID? }):
  1. SubagentDepth.reached(parent, sessions, config)   // experimental.subagent_depth, default 2
     over limit → ToolFailure("Subagent depth limit reached (N)")
  2. resolve agent (cannot be primary) → permission check for action "subagent"
  3. if sessionID given: must have existing.parentID == current session; can switch agent / model (follow-up chat)
  4. new child session model = explicit model ?? agent.model ?? parent session model
     if the parent session is on the OpenAI persistent variant, downgrade to the normal variant (do not implicitly inherit persistent reasoning)
  5. sessions.create({ parentID, title: description, agent: agent.id, model })
       ├─ inherit the parent session's location / directory / project / permissions / metadata
       └─ history is empty: no parent session messages are copied (brand-new context)
  6. sessions.prompt(child.id, {
       text: new session ? "You are a subagent spawned by another session.\n" + prompt : prompt,
       ...(already running ? {} : { resume: false })      // if not running, SubagentJob.start is responsible for waking it
     })
  7. SubagentJob.start({ kind: "subagent", parentSessionID, childSessionID, agent, description })
       → background Job: execution.resume(childID) → jobs.awaitHeld(childID)
  8. immediately return { sessionID: child.id, status: "running", output: hint not to poll }
```

Context-related key points:

- **Independent assembly**: the child session has its own `select`/`load`, instruction baseline, tool snapshot, and history; `SessionAffinity.get(session) = parentID`, so child and parent share the cache route (same affinity ID in request headers), but prefix content remains independent.
- **No idle compaction**: `idleAnchor` returns directly upon seeing `session.parentID`; child sessions can still do auto/manual/overflow compaction, with their own boundary and instruction epoch.
- **Depth limit**: count upward along the `parentID` chain against `experimental.subagent_depth` (default 2); at the limit, the parent session's tool snapshot adds `subagent` to the hidden set, and direct calls also fail.

### 5.2 Reporting Back: `<background-result kind="subagent">`

The subagent runs in a `SubagentJob` background Job; the parent session learns the result via a **synthetic message** (`session/subagent-completion.ts`):

```text
subagent finishes a turn and goes idle:
  body  = last assistant text of the child assistant (if none, "Subagent completed without a text response.")
  state = completed && still outstanding (subagent's own shell / codemode / grandchild agents…) ? "running" : original status
  text  = BackgroundResult.render(
            `kind="subagent" sessionID="${childID}" state="${state}" description="${description}"`,
            formatBody(body, childID, outstanding))
  sessions.synthetic({ sessionID: parentSessionID, description, text,
                       metadata: { source: "subagent", childID, agent, state: original job status } })
```

> Note: `metadata.state` records the original job status (`input.status`: `completed` / `error` / `cancelled`), whereas the `state` attribute in the XML at the start of the synthetic message is the only one that may have been overwritten to `running`.

- The parent session receives one message with `type: "synthetic"`, which `toLLMMessages` renders as a `user` message; **it contains only the result text and the list of still-running background items**, no child session history, tool calls, or reasoning. `context-usage` groups `metadata.source = "subagent"` into the `agents` bucket.
- If the subagent still has unfinished background work, `state` stays `running` with a `Background work still running:` list, and it reports once more after truly going idle; the `subagent_join` flag disables this waiting list and the `running` status.
- The parent session can call `subagent` again with the same `sessionID` to continue the conversation (for an already running child session, it joins its current run).

### 5.3 The `<subagents>` List After Parent Session Compaction

When the `compaction_jobs` flag is on, when the parent session's compaction lands, `SessionCompactionSubagents.collect` generates a `<subagents>` block (see chapter 9): it lists the parent session's direct non-archived child sessions — all running ones (with outstanding work or `time.busy > time.idle`) are listed, plus up to 10 most recently idle ones, at most 20 in total; automation and Code Mode `agent()` child sessions are excluded (unless currently tracked as `subagent`). Each line is `- <sessionID> (<agent>, <running|idle>): <title>`, so after compaction the parent session still knows subagent IDs and statuses and can keep assigning work.
:::

## 6. Chapter Source Index

:::detail Source locations
| Content | Location |
| --- | --- |
| `drain` / `advanceToStep` / `loadContext` | `session/runner/llm.ts` L97 ff / L115 / L298 |
| `runStep` main loop and recovery flags | `session/runner/llm.ts` L315–557 (`continueOutputLimit` L486, `continueEmptyResponse` L517–538) |
| Stale compaction/tool settlement | `session/runner/llm.ts` L531–585 |
| `attempt` stream handling and error classification | `session/runner/step.ts` L82 ff (`EmptyResponse` at L434) |
| Retry policy | `session/runner/retry.ts`, `packages/core/src/model-retry.ts` |
| Model resolution | `session/runner/model.ts` |
| Manual compaction entry | `session/session.ts` `Session.compact` |
| Subagent tool / depth / background Job / reporting back | `tool/plugin/subagent.ts`, `session/subagent-depth.ts`, `session/subagent-job.ts`, `session/subagent-completion.ts` |
| Subagent list in parent session compaction | `session/compaction-subagents.ts` |
| Contract description | `specs/v2/session.md` "One Step May Have Several Physical Attempts" "Retry Is Narrow And Observable" |
:::
