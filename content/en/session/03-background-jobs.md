---
level: deep
minutes: 8
summary: Job registry, blocking and backgrounding, synthetic notifications and doorbell, wait races, restart recovery and cancellation semantics.
tags: [Job, Background Jobs, Notifications, Doorbell, Recovery]
questions:
  - How does a tool call move from foreground waiting into the background and into the job table?
  - How does a finished task notify the parent session, and how do wait and synthetic notifications avoid duplicates?
  - Which tasks recover after a server restart, and what cancellation semantics exist?
source: OpenCode v2.6.7 (adc7011828)
---
# Background Jobs: Job Lifecycle, Notifications and Recovery

:::detail Scope and source
> Corresponding source: `packages/core/src/job.ts`, `job/{list,recovery,sql}.ts`, `session/background.ts`, `session/execution/subagent-report.ts`, `session/subagent-job.ts`, `session/subagent-completion.ts`, `tool/plugin/shell.ts` (`startJob` / `notify` / `reattach`)

This chapter treats a Job as a full lifecycle: how it becomes a durable row, how a blocked call is released to the background, which paths carry the result back to the session, and who owns restarts and cancellation. Revert, Blob and retention remain in [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention).
:::

## 1. Job registry and durable rows

:::card In-memory registry + durable table
- `Job.Service` keeps a running-task map keyed by `id`; each task owns a scope and several `Deferred`s.
- Background tasks with a `recovery` descriptor are written to the SQLite `job` table; its primary key is `notification_id`, not `id`.
- `backgroundJobs` merges `job` rows with in-memory background tasks that have not been persisted to the table yet.
:::

:::card Public `Info` vs internal `Active`
- Public `Info` exposes only status, timestamps, output, error, progress, metadata and `notificationID`.
- Internal `Active` also stores `recovery`, `held`, `collectors`, `delivered`, `consumed`, `settling`, `reported` and other settlement state.
- `COMPLETED_LIMIT = 25`: consumed completed tasks without a `notificationID` are kept in memory only for the 25 most recent ones.
:::

:::card Six recovery descriptors
- `RecoverySchema` kinds are `shell`, `subagent`, `codemode`, `image` and `video`.
- `shell` records `sessionID`, `shellID`, `command` and the persistent-shell marker; `subagent` records parent/child sessions, agent, description, plus optional `outstanding` and `afterSeq`.
- The `job` table also stores `session_id`, `child_session_id`, `kind`, `title`, `status`, `output`, `error` and the full `recovery` JSON.
:::

:::detail Table schema, `Info` and recovery descriptors
Schema in `packages/core/src/job/sql.ts`:

| Column | Meaning |
| --- | --- |
| `notification_id` (primary key) | Completion notification message ID; a replacement generation in the same task row updates on this key |
| `id` | Business task ID: `shellID` for a shell Job, `childSessionID` for a subagent Job |
| `session_id` | Owning session; for subagents this is `parentSessionID` |
| `child_session_id` | Only set for subagents |
| `kind` / `title` | Recovery type and display title |
| `status` | `running` / `completed` / `error` / `cancelled` |
| `output` / `error` | Settlement result (nullable) |
| `recovery` | JSON-encoded `RecoverySchema` |
| `time_created` / `time_updated` | Creation and last persistence timestamps |

```ts
type Info = {
  id: string
  type: string
  title?: string
  status: "running" | "completed" | "error" | "cancelled"
  started_at: number
  completed_at?: number
  output?: string
  error?: string
  progress?: JobProgress
  metadata?: Record<string, unknown>
  notificationID?: SessionMessage.ID
  quiet?: true
}
```

The in-memory `Active` additionally maintains `done`, `backgrounded`, `acknowledged`, `held`, `scope`, `generation`, `blockingSessions`, `isBackgrounded`, `settling`, `consumed`, `reported`, `delivered`, `collectors`, `cancelledByCaller`, `recovery` and `cancel`. `notificationID` is decided in `create()`: an explicit value wins; otherwise a new ID is generated only for a task with `background && recovery`. `persistBackground` uses `ON CONFLICT(notification_id) DO UPDATE` to refresh status, output, error, recovery and update time.

`JobList.read` merges two sources: durable rows from `job`, and in-memory tasks with `isBackgrounded && !consumed && !settling && recovery` that are not already in the table; for the same generation of a `notification_id`, live state takes precedence over the database row.
:::

## 2. start / block / background: how foreground waiting moves to background

:::card `start`: persist first, then fork
- `start()` creates the task uninterruptibly: it registers the in-memory entry, persists the `job` row first when backgrounded, and only then forks `run`.
- The `Exit` of `run` decides `completed` / `error` / `cancelled`; on success a `held` task waits for the hold to clear before settling.
- `settle` writes the result into memory `Info`, persists the row and publishes a `Job.Updated` event.
:::

:::card `block`: session-level blocking
- A foreground tool calls `block({ id, sessionID })`: it records that `sessionID` in `blockingSessions` and waits on both the `done` and `backgrounded` `Deferred`s.
- `BlockingParent` marks nested session-level background requests so an outer blocker can be released while nested waits keep their own deadlines.
- If the task returns `backgrounded`, the caller gets `{ type: "backgrounded" }` and the block is released immediately.
:::

:::card `background`: move to background
- `background(id)` sets `isBackgrounded`, clears `blockingSessions`, mints a `notificationID` if missing, and writes the row.
- It succeeds the `backgrounded` Deferred, waking the blocked caller; the tool call can then finish the current Step with a “moved to background” result.
- `backgroundAll({ sessionID, type? })` moves every running task blocking that session (optionally filtered by type) in one pass.
:::

:::detail Control flow of `block` / `background` / `wait` / `collect`
```text
start(input):
  create Active (done / backgrounded / acknowledged / optional held)
  notificationID = input.notificationID ?? (background && recovery ? newID : undefined)
  if background && persist: persistBackground()   // write the job row first
  fork run
    on exit: settle → status, output/error, persistBackground, resolve done, publish Updated

block(id, sessionID):
  no job → undefined
  status != running → consume(); return { type: "finished", info }
  isBackgrounded → return { type: "backgrounded", info }
  record blockingSessions[sessionID]++
  race(done, backgrounded)
    done         → consume() → { type: "finished", info }
    backgrounded → { type: "backgrounded", info }
  finally remove from blockingSessions

background(id):
  if running and not backgrounded:
    isBackgrounded = true
    clear blockingSessions
    if recovery exists and no notificationID → generate and persist
    persistBackground()
    resolve backgrounded
```

`wait({ id, timeout? })` simply waits on `done` (optionally with a timeout) and fits single-task result queries. `collect(ids, until)` increments `collectors` for the relevant tasks while `until` runs; if `until` succeeds and a task has finished, it claims those results and sets `delivered = true`. A later `deliver(id)` returns `false` for those tasks, skipping a duplicate synthetic notice. `isBackgrounded` never reverts; at `settle`, a `consume()`d task without a notification ID stays only in the in-memory history, where `COMPLETED_LIMIT` evicts old entries.
:::

## 3. Notifications, outbox and doorbell

:::card Shell: a synthetic notice back to the session
- `startJob` creates a Job per shell call: `id = shellID`, `type = "shell"`, `recovery.kind = "shell"`, with a `notificationID` for background tasks.
- When the command ends, `notify()` calls `sessions.synthetic` with metadata `source: "shell"` and a body rendered by `ShellResult.notification` as `<background-result kind="shell">`.
- The synthetic message is admitted with `wake: true` and rings the doorbell inside the same commit transaction; it is sent only if `wait` did not already take the result.
:::

:::card Subagents: outbox row separated from delivery
- `SubagentReport.prepare` inspects `SessionBackground.blocking`; if the child still has non-persistent blockers and `subagent_join` is on, it stays `held` and emits no report yet.
- When reporting, `Job.recordSubagentReport` only writes the result into the `job` outbox row (pure SQL inside the event commit callback).
- After commit, `SubagentCompletion.deliver` admits `<background-result kind="subagent">` into the parent via `sessions.synthetic` / `inbox.admit(wake: true)`.
:::

:::card `completeBackground` and the doorbell
- `completeBackground(notificationID)` does only two things: delete the `job` row; update the matching memory entry (resolve `acknowledged`, release held work, remove finished entries).
- It no longer takes `wakeParent` or writes `session_inbox.wake_on_restart`; ringing happens inside the notification admission transaction.
- While the parent is busy, the notice can queue first; reverting sessions are muted by the doorbell until the revert clears.
:::

:::detail Notification paths for the three task families
| Task | Settlement payload | Path back to the session | Cleanup |
| --- | --- | --- | --- |
| Shell (`kind: "shell"`) | `<background-result kind="shell" id="..." state="..." command="...">` built by `ShellResult.notification` | `notify()` calls `sessions.synthetic` (possibly with `notificationID` and `resume: false`, worker case excepted); admission transaction does `wake: true` + doorbell | After admission, `completeBackground(notificationID)` deletes the row and releases the shell |
| Subagent (`kind: "subagent"`) | Last assistant text (or `NO_TEXT`); if outstanding work remains and `subagent_join` is off, `state="running"` plus a wait list | First `recordSubagentReport` writes the outbox row; after commit `deliverReport` calls `SubagentCompletion.deliver`, then `poke`s the parent | `SubagentCompletion.deliver` finishes with `completeBackground`; missing/stopped parents also clean up directly |
| Other recoverable tasks (Code Mode / image / video) | The task's own settlement output | Follows each task's own recovery/notification logic; Job supplies the shared registry and settlement | Same `completeBackground` semantics |

Key points of `SubagentCompletion.deliver`:

```ts
// Only delivered when status !== "running"
body = status === "completed" ? output ?? NO_TEXT
     : status === "error" ? error ?? "Subagent failed"
     : status === "cancelled" ? output ?? error ?? "Subagent cancelled" : ...
outstanding = options.join ? [] : recovery.outstanding
state = status === "completed" && outstanding?.length ? "running" : status
text = BackgroundResult.render(
  `kind="subagent" sessionID="${childID}" state="${state}" description="${description}"`,
  formatBody(body, childID, outstanding),
)
sessions.synthetic({ id: notificationID, sessionID: parentID, description, text,
  metadata: { source: "subagent", childID, agent, state: status } })
// then completeBackground(notificationID)
```

Note that `metadata.state` carries the raw Job status (`completed` / `error` / `cancelled`) while the XML attribute `state` may be overridden to `running` when outstanding work remains. The parent receives a `type: "synthetic"` message projected as a `user` message; it carries no child history or tool calls.
:::

## 4. Restart recovery and cancellation

:::card What survives a restart
- The in-memory registry is lost, but `running` rows in the `job` table remain; `pendingBackground` reads them all back.
- `runningBackground` returns only live in-memory tasks that are backgrounded, running, not settling, not consumed and have `recovery`; `unacknowledgedBackground` returns backgrounded, unconsumed tasks (including completed ones whose notice is unacknowledged).
- The new server uses these descriptors to reconnect shells, rehydrate subagent Jobs, or wait for notification acknowledgement.
:::

:::card Shell handoff and reattach
- With a local process daemon, shell commands run in the daemon; on service shutdown `handoffPrepared(id)` makes the interrupt handler leave the command running and keep its result for the next server.
- The new server adopts pipes through daemon `at(location)`, then calls `reattach()` for each shell that needs a notice, registering a Job and watching for completion.
- Without a daemon (remote environments or daemon refusal), shutdown ends the command with `killed: "Command was killed"` instead of pretending it recovered.
:::

:::card Three cancellation semantics
- **Caller cancel** (`cancel(id)`): sets `cancelledByCaller`, persists `cancelled` and keeps a notice so waiters still observe failure/cancellation.
- **Quiet cancel** (`cancel(id, { quiet: true })`): deletes the background row and memory entry without a completion notice; the caller reports the cancellation itself.
- **Teardown cancel** (`cancelSession`): on shutdown or session cleanup, stops work without notices and deletes `job` rows for the session and its children.
:::

:::detail Restart and cancellation ordering
**Restart path**

1. A job's `run` fiber scope belongs to the global scope rather than one Location; closing a Location interrupts observers but does not settle a scope-closed cancellation as terminal, so the durable row stays `running`.
2. Shell: `Shell.create` routes local targets with an available daemon through `daemonRuns`; `makeRunPool`'s `handoffPrepared` check keeps the command alive across server exit. The new server lists and adopts pipes in `daemon.at(location)`, then `reattach()` calls `startJob(..., background: true)` and `notify`; if the command already exited, the notice is admitted immediately.
3. Subagent: `SubagentJob.rehydrate` calls `jobs.rehydrate` with the same `notificationID`, restoring the task as `held`; its `run` only waits on `jobs.awaitHeld(id)` until blockers clear or the report is acknowledged.
4. The difference between `pendingBackground` and `runningBackground` matters: the former reads durable rows (possibly completed with unacknowledged notices), while the latter only looks at live in-memory running background tasks to answer “what work is running right now?”.

**Cancellation path**

- `cancelInternal(id, mode)` changes status to `cancelled` and closes the task scope inside `SynchronizedRef.modifyEffect`; `mode = "caller"` persists the cancelled row via `persistBackground`, `mode = "quiet"` calls `deleteBackgroundRow` first, and `mode = "teardown"` writes no row.
- It then resolves `done`, publishes `Updated`, closes the `scope` and calls `consume()`; `acknowledged` and `held` are also resolved so no waiter can hang.
- For a `held` subagent, `SubagentJob.cancelHook` stops the whole subtree when `execution.isActive(id)` is false; only a real caller cancel (not quiet, not teardown) lets `cancelIdleSubagent` send a `cancelled` report.
:::

## 5. Boundaries between Shell, subagents and PTY

:::card Every Job has one owner
- A shell Job's `id` is `shellID`; it owns command waiting, output capture and timeout/cancel, and does not manage PTYs.
- A subagent Job's `id` is `childSessionID`; it drives child execution and settles reports when idle.
- PTY sessions and persistent terminals are managed by the daemon's own protocol and tickets, and never appear in the `job` table.
:::

:::card Difference between `outstanding` and `blocking`
- `SessionBackground.outstanding` collects background work still running for a session and its descendants (including persistent shells), used for cancelling a subtree and showing “work still running”.
- `SessionBackground.blocking` decides whether a subagent report can be sent: it skips persistent shells and additionally checks undelivered inbox prompts and active descendant executions.
- A persistent shell can therefore keep running past a subagent report; a regular shell keeps a `subagent_join` subagent `held`.
:::

:::detail Cross-module map and source locations
| Mechanism | Role in Job | See |
| --- | --- | --- |
| Shell tool | `startJob` wraps the command as a Job; a foreground timeout calls `background`; completion calls `notify` | [Shell Execution: Parsing, Permissions, Backgrounding and Output](open:tools-03-shell-execution) |
| Subagents | `SubagentJob` drives the child; `SubagentReport` writes the outbox; `SubagentCompletion` delivers the report | [Subagents: Dispatch, Background Collaboration and Reports](open:agent-03-subagents) |
| Execution loop | Steps interact with Jobs through `Job.block` / `Job.background`; `drain` cleans stale state | [Execution Lifecycle](open:04-step-lifecycle) |
| PTY and terminals | Terminal execution plane independent of the Job table | [PTY and Persistent Terminals](open:server-03-pty) |
| Data retention | Shell capture files and tool output files are retained for 7 days | [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention) |

- Source: `packages/core/src/job.ts`, `packages/core/src/job/{list,recovery,sql}.ts`, `packages/core/src/session/background.ts`, `session/execution/subagent-report.ts`, `session/subagent-job.ts`, `session/subagent-completion.ts`, `tool/plugin/shell.ts`
- Also see: the Job overview in `session/02` and the execution-plane split in `server/03-pty`.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/job.ts`, `packages/core/src/job/{list,recovery,sql}.ts`, `packages/core/src/session/background.ts`, `packages/core/src/session/execution/subagent-report.ts`, `packages/core/src/session/subagent-job.ts`, `packages/core/src/session/subagent-completion.ts`, `packages/core/src/session/subagent-depth.ts`, `packages/core/src/tool/plugin/shell.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
