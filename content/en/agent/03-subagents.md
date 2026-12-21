---
level: deep
minutes: 8
summary: Subagent tool contract, context isolation, SubagentJob cycle, state=running reports, compaction list and follow-ups.
tags: [Subagent, Background Jobs, Context Isolation, Reports]
questions:
  - What does calling subagent actually create, and what is inherited or not?
  - Why does a subagent report state="running" first, and when does the wait list appear?
  - How does the parent remember subagents after compaction, and how do follow-ups with the same sessionID work?
source: OpenCode v2.6.7 (adc7011828)
---
# Subagents: Dispatch, Background Collaboration and Reports

:::detail Scope and source
> Corresponding source: `packages/core/src/tool/plugin/subagent.ts`, `session/subagent-depth.ts`, `session/subagent-job.ts`, `session/execution/subagent-report.ts`, `session/subagent-completion.ts`, `session/background.ts`, `session/compaction-subagents.ts`

[Commands, Skills and Subagent Orchestration](open:agent-02-commands-skills-subagent) introduces the entry point and basic rules; this chapter follows one real dispatch to explain why it is an independent child session, how `SubagentJob` stays held, why a report can be `running` before `completed`, and how parent compaction and follow-ups preserve the relationship.
:::

## 1. Dispatch contract: what one tool call creates

:::card Input, output and "always background"
- Input is `agent`, `description`, `prompt`, plus optional `model` and `sessionID`; omitting `sessionID` means create, passing it means follow up.
- Output is always `{ sessionID, status: "running", output }`: the tool returns immediately and the subagent keeps working in the background.
- The tool description explicitly tells the model not to sleep, poll or duplicate the subagent's work; a `<background-result kind="subagent">` arrives on completion.
:::

:::card Checks before dispatch
- First walk `parentID` to check depth: once `experimental.subagent_depth` (default 2) is reached, fail with `Subagent depth limit reached`.
- Resolve the agent and reject `mode === "primary"`; then run `permission.assert({ action: "subagent", resources: [agent.id], save: [agent.id] })` against the parent.
- The `Available subagents` list at the end of the tool description includes only non-primary, non-hidden agents not denied by the current policy.
:::

:::card Create vs follow-up
- Create: `sessions.create({ parentID, title: description, agent: agent.id, model })`, then enqueue the prompt with a fixed prefix and `resume: false`, leaving `SubagentJob.start` to launch it.
- Follow-up: verify `existing.parentID === current session`; switching agent switches the child agent, and an explicit `model` or the switched agent's model updates the child model.
- Following up with a running child joins its current turn instead of starting another session; the tool still returns `status: "running"`.
:::

:::detail Full execution sequence in `subagent.ts`
```text
subagent({ agent, description, prompt, model?, sessionID? }):
  parent = sessions.get(context.sessionID)
  limit = SubagentDepth.reached(parent, sessions, config)
  if limit !== undefined: fail "Subagent depth limit reached (N)"

  agent = agents.resolve(input.agent)  // missing → Unknown agent
  if agent.mode === "primary": fail "cannot run as a subagent"
  permission.assert({ action: "subagent", resources: [agent.id], save: [agent.id] })

  existing = input.sessionID ? sessions.get(input.sessionID) : undefined
  if existing && existing.parentID !== context.sessionID:
      fail "not a child of the current session"
  override = input.model ? resolveModelRef(input.model) : undefined
  if existing:
      switched = existing.agent !== agent.id
      model = override ?? (switched ? agent.model : undefined)
      switchAgent / switchModel (only when needed)

  inherited = parent.model (OpenAI persistent variant downgrades to the plain variant)
  model = override ?? agent.model ?? inherited
  child = existing ?? sessions.create({ parentID, title: description, agent: agent.id, model })

  // child already executing or has a running Job: join the current turn, no resume:false
  running = existing && (sessions.active.has(existing.id) || jobs.get(existing.id)?.status === "running")
  context.progress({ sessionID: child.id, status: "running" })
  sessions.prompt({ sessionID: child.id,
    text: existing ? prompt : "You are a subagent spawned by another session.\n" + prompt,
    ...(running ? {} : { resume: false }) })

  recovery = { kind: "subagent", parentSessionID, childSessionID: child.id, agent: agent.name, description }
  subagents.start(recovery)   // creates SubagentJob; starts the child if not already running
  return { sessionID: child.id, status: "running", output: backgroundResult(...) }
```

`context.progress({ sessionID: child.id, status: "running" })` lets the tool call's own progress point at the child session; hooks also strip empty-string `model` / `sessionID` so an empty value is never treated as explicit. The `backgroundResult` wording varies with `subagent_join` and whether `wait` is offered: it tells the parent model that completion will notify it, and hands back the `sessionID` for follow-ups or new instructions.
:::

## 2. Isolation boundary: inherited and not inherited

:::card Inherited and not inherited
- Inherited: `parentID`, Location / directory / project, permission rules, metadata, plus the dispatch title, agent and model selection.
- Not inherited: any parent message history, tool calls, reasoning or compaction checkpoint; the child history starts from zero.
- The system prompt, tool snapshot, instruction baseline, permission evaluation and compaction boundary are all assembled independently for the subagent agent.
:::

:::card Cache affinity and compaction
- `SessionAffinity.get(session) = parentID`, so child requests share the parent's cache route, while their prefix contents stay independent.
- A child session skips idle compaction (`idleAnchor` returns early for sessions with `parentID`), but can still auto, manually or overflow compact.
- Each `drain` runs its own boundary loop; the parent's step quota, compaction and revert never rewrite child history.
:::

:::card Model, permissions and depth
- Model precedence: explicit `model` > subagent agent config > parent model; an OpenAI `persistent` parent variant is downgraded to the plain variant first.
- At dispatch, only the `subagent` action is asserted; tool calls inside the child still assert their own inherited permissions.
- At the depth limit, the parent's tool snapshot hides `subagent`; forcing the call past the snapshot also fails at execution.
:::

:::detail Inheritance matrix and assembly differences
| Dimension | Child session | Notes |
| --- | --- | --- |
| Session ID / `parentID` | New; `parentID` points at parent | Follow-ups reuse the same child ID |
| History and checkpoints | Empty | Does not fork parent messages; parent compaction never rewrites child history |
| Location / directory / project | Inherited | File tools and shell run under the same workspace semantics |
| Permission rules | Inherited | May be influenced by session `permissions`; each tool call inside the child evaluates again |
| Title / agent / model | Title is `description`; agent explicit; model resolved by precedence | `model` must be an available chat model |
| System prompt / tools / instructions | Assembled independently | Child agent instructions, tool filtering and model specialisation |
| Cache affinity | `parentID` | Same cache route as parent; no shared prefix content |
| Idle compaction | Skipped | `idleAnchor` returns directly for `session.parentID` |

`SubagentDepth.reached` counts upward from the current session along `parentID`; `experimental.subagent_depth` defaults to `2`, meaning at most two generations (parent → child → grandchild). At the limit, context assembly filters `subagent` out of the tool snapshot and `subagent.ts` checks again during execution.

Dispatch permission checks the parent policy: only when `Permission.evaluate(name, agent.id, selected.permissions).effect !== "deny"` does an agent enter the `Available subagents` list. Note that the source checks `hidden` when building the list, while the execution path only rejects `primary` and does not separately re-check `hidden` — so never rely on hidden as a security boundary; permission policy remains the boundary.
:::

## 3. SubagentJob and the child cycle

:::card One child session, one Job
- `SubagentJob.start` creates a background Job with `id = childSessionID`, `type = "subagent"`, and a `recovery` recording parent/child sessions, agent and description.
- The Job's `run` first calls `execution.resume(child, { continued })`, then `jobs.awaitHeld(child)`; it only settles after the hold is released or cancelled.
- Its cancel hook stops the whole subtree when idle-held; a caller cancel additionally settles a `cancelled` report.
:::

:::card One settlement per busy period
- `SubagentReport` records a `Period` per child session (`startedSeq`, `boundGeneration`, `subagentJoin`) and settles that period in `prepare`.
- Success with no blockers produces the final report immediately; failure or interruption hands an `error` / `cancelled` report straight to the parent.
- Success with blockers and `subagent_join` on stores the result in the in-memory `held` map, keeps the Job `held`, and lets `recheck` finish the report once blockers clear.
:::

:::card Who decides the blockers
- `SessionBackground.blocking` checks in order: unacknowledged background Jobs and outbox rows, pending inbox (user / synthetic), then active descendant sessions.
- Persistent shells are skipped at every level; regular shells, Code Mode, grandchild agents and undelivered input all block.
- Other tasks trigger `recheckAll` through `Job.onSettled` on quiet/teardown cancel, so a held subagent cannot wait forever.
:::

:::detail How `SubagentJob` and `SubagentReport` cooperate
```text
SubagentJob.start(recovery):
  jobs.start({
    id: recovery.childSessionID, type: "subagent", title: recovery.description,
    recovery, background: true,
    run: execution.resume(child, { continued }) → jobs.awaitHeld(child) → "",
    cancel: cancelHook,   // idle held: stopTree; caller cancel also sends the cancelled report
  })

SubagentReport.prepare(sessionID, outcome):
  period = periods.get(sessionID); periods.delete(sessionID)
  jobState = jobs.prepareSubagentReport(sessionID, boundGeneration)
  if child has no parentID, or is an automation / stopped Code Mode worker:
      release the session and report nothing (unless a tracked Job asks for a report)

  join = observed subagent_join flag (fresh period or held recheck)
  if join && outcome.type === "succeeded" && reportEligible:
      loop:
        blocking = SessionBackground.blocking(sessionID, { jobs, store, pending, active })
        if blocking is empty: break
        if not held yet: store held; if liveJob exists → jobs.hold(sessionID, startedSeq)
                         else → jobs.start({ id: sessionID, type: "subagent", held: true,
                                             run: jobs.awaitHeld(sessionID) })
      // still held: commit/deliver do nothing; recheck after blockers clear
  else:
      running = join ? [] : SessionBackground.outstanding(jobs, store, sessionID, draining)
      // prepare returns commit / deliver phases
```

Key points:

- `prepare`'s returned `commit` runs inside `Bus.publish`'s commit callback and does pure SQL plus session release only; it never touches the `Job` `SynchronizedRef` or opens a nested transaction. `deliver` runs after commit.
- The non-join path uses `lastAssistantAfter(startedSeq)` for the last assistant text; join uses `turnFinalAssistantsAfter(startedSeq)` to join every final assistant text of the period, falling back to `SubagentCompletion.NO_TEXT`.
- If a successful period is `held`, `SubagentJob` sets `settling = true` while status stays `running`; `completeBackground` resolves `held`, after which `settle` marks the Job `completed`.
- `SubagentJob.rehydrate` on restart calls `jobs.rehydrate(..., { held: true })` and keeps the original `notificationID`, so held reports keep their association across restarts.
- The source deliberately isolates `shouldHoldOutcome`: today only succeeded turns defer/hold, while failures and cancellations report immediately; changing that policy only touches this predicate.
:::

## 4. Synthetic reports: state, wait list and delivery

:::card Reports carry only results and running items
- A report comes from assistant message text in the child; it contains no tool calls, reasoning, history or file content.
- When background work remains, `state` is written as `"running"` (only when `status === "completed"` and `subagent_join` is off), and the body appends a `Background work still running:` list.
- `metadata.state` preserves the raw Job status (`completed` / `error` / `cancelled`) and `metadata.source = "subagent"`.
:::

:::card From outbox to parent inbox
- A `SubagentOutboxReport`'s `status` never contains `running`; running state is only an override on the synthetic message.
- The transaction writes the result into the `job` outbox row; after commit, `deliverReport` calls `SubagentCompletion.deliver`.
- Delivery goes through parent `inbox.admit({ type: "synthetic", delivery: "steer", wake: true })`, ringing the doorbell in the same commit; then it `poke`s the parent to start draining.
:::

:::card Avoiding duplicate and invalid delivery
- If the parent was deleted, is stopping, or sits under an inactive worker ancestor, the report is acknowledged and cleaned up directly (`completeBackground`) without delivery.
- On a notification ID conflict (`LifecycleConflict`), the outbox row is retained and a warning is logged, so a report is never both undelivered and deleted.
- With `subagent_join` on, reports never carry `state="running"` or a wait list: `outstanding` is forced empty, and reporting waits for blockers to clear.
:::

:::detail Report rendering and delivery order
```text
resolveReport(status, outcome, startedSeq, join):
  failed      → status = "error",     body = error.message
  interrupted → status = "cancelled", body = "Subagent cancelled"
  completed:
      join ? texts(turnFinalAssistantsAfter(startedSeq))   // possibly multiple
           : text(lastAssistantAfter(startedSeq))          // last text only
      no text: mode === "background" ? NO_TEXT : do not report

outstanding = join ? [] : SessionBackground.outstanding(child, draining)
state = status === "completed" && outstanding.length > 0 ? "running" : status
text = BackgroundResult.render(
  `kind="subagent" sessionID="${childID}" state="${state}" description="${description}"`,
  formatBody(body, childID, outstanding))

sessions.synthetic({ id: notificationID, sessionID: parentID, description, text,
  metadata: { source: "subagent", childID, agent, state: status } })
completeBackground(notificationID)
```

Each line of `formatBody`'s wait list looks like this; items inside the child session omit `in <sessionID>`:

```text
Background work still running:
- shell (sh_7f3a12): npm test -- --runInBand
- subagent (explore, sessionID: ses_grand): check migrations
- Code Mode script (job_42)
```

On the real inbox path, `deliverReport` does not call `sessions.synthetic` directly; it wraps `inbox.admit` into a `synthetic` callback for `SubagentCompletion.deliver`:

```ts
inbox.admit({
  id: notice.id ?? report.notificationID,
  sessionID: parentID,
  item: { type: "synthetic", payload: SyntheticPayload.make({ text, description, metadata }),
          delivery: "steer" },
  wake: true,
})
```

After successful delivery, the parent is `poke`d only if it still exists, has no `revert`, `poke` is not disabled, and no inactive worker ancestor exists. During `revert`, the parent's doorbell is muted and the report waits in the inbox until the revert clears; this also prevents a report from waking a session that is rolling back.

`context-usage` uses `metadata.source = "subagent"` to assign this synthetic message to the `agents` bucket; on the parent's next Step it enters model context as a `user` message, occupying only a small piece of text rather than the child's full transcript.
:::

## 5. Parent compaction, follow-ups and cancellation

:::card The post-compaction `<subagents>` list
- With the `compaction_jobs` flag on, parent compaction appends a `<subagents>` block produced by `SessionCompactionSubagents.collect` (see [Execution Lifecycle](open:04-step-lifecycle)).
- It lists all running direct child sessions, plus up to 10 most recently idle ones, at most 20 total; each line is `- <sessionID> (<agent>, running|idle): <title>`.
- Automation and Code Mode `agent()` child sessions are excluded unless tracked as `subagent`; this lets the model continue those conversations after compaction.
:::

:::card Follow-ups with the same `sessionID`
- A follow-up reuses the existing child session; it neither copies parent history nor creates new context, while the child's own history keeps growing.
- You can switch agent or model: with a new agent and no explicit `model`, the new agent's configured model applies; an explicit `model` always wins.
- A follow-up to a running subagent joins its current turn; the tool still returns `status: "running"` immediately and later rounds report as usual.
:::

:::card Cancellation and stopping the subtree
- When a caller cancels an idle held subagent, `cancelHook` stops the whole subtree and settles a `cancelled` report; quiet and teardown cancels send no report.
- On session deletion or service shutdown, quiet cancellation also removes the child session's `job` rows; `stopTree` recursively stops descendants.
- Cancelling a running subagent takes the execution interrupt path; `isCancelled` distinguishes caller cancellation from service cleanup so reports are not sent by mistake.
:::

:::detail Edge cases for the compaction list, follow-ups and cancellation
**`<subagents>` list collection**

```text
SessionCompactionSubagents.collect(sessionID):
  children = direct child sessions (excluding archived)
  running  = busy ones (outstanding work or time.busy > time.idle)
  idle     = remaining children, newest first, top 10
  list     = all running + first 10 idle, truncated to 20 total
  exclude  automation sessions and Code Mode agent() children (unless tracked as subagent)
  render   `- ${sessionID} (${agent}, ${running ? "running" : "idle"}): ${title}`
```

The list only records who is still around, their IDs and roughly what they do; it does not copy child results, which still arrive through synthetic reports or later follow-ups. Enabling `compaction_jobs` lets a compacted parent find these IDs again; when off, the checkpoint has no `<subagents>` block.

**Model and state on follow-up**

- Create branch: `model = override ?? agent.model ?? parent.model`, where an OpenAI `persistent` variant downgrades to a plain model Ref.
- Follow-up branch: if the agent is unchanged and no `model` is given, the child model stays unchanged; if the agent changes and no explicit `model` is given, the new agent's configured model applies.
- `running` checks both `sessions.active` and `jobs.get(existing.id)?.status === "running"`; when true, `prompt` omits `resume: false` so the message joins the current run; otherwise `SubagentJob.start` owns waking it.

**Cancellation and cleanup**

- When `execution.isActive(id)` is false (idle held), `SubagentJob.cancelHook` runs: after `stopTree`, only a caller cancel lets `execution.cancelIdleSubagent(..., { report: true })` settle a `cancelled` report.
- Cancelling an active run goes through the Job `cancel` path into `run`'s interrupt handler: if `jobs.isCancelled(id)` is true, `execution.interrupt(id)`; teardown such as shutdown adds no report.
- Related source: `session/subagent-job.ts`, `session/execution/subagent-report.ts`, `session/subagent-completion.ts`, `session/background.ts`, `session/compaction-subagents.ts`.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/tool/plugin/subagent.ts`, `packages/core/src/session/subagent-depth.ts`, `packages/core/src/session/subagent-job.ts`, `packages/core/src/session/execution/subagent-report.ts`, `packages/core/src/session/subagent-completion.ts`, `packages/core/src/session/background.ts`, `packages/core/src/session/compaction-subagents.ts`, `packages/core/src/session/affinity.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
