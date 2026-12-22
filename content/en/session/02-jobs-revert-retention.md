---
level: advanced
minutes: 6
summary: Background jobs, revert snapshots, content-addressed blobs, and data retention policy.
tags: [Job, Revert, Blob, KV, Retention]
questions:
  - After a tool call is moved to the background, how does its result get back to the session?
  - What does Undo/Redo change in the persistence layer?
  - Where are large files, media, and shell output stored, and for how long?
source: OpenCode v2.6.7 (adc7011828)
---
# Background Jobs, Revert, and Data Retention

:::detail Scope and source
> Corresponding source: `packages/core/src/job.ts`, `packages/core/src/job/*`, `session/revert.ts`, `session/projector.ts` (Revert branch), `snapshot.ts`, `blob-store.ts`, `session/blob.ts`, `kv.ts`, `tool-output.ts`, `shell.ts`, `file-retention.ts`

A session is more than message rows: long commands, subagents, and Code Mode scripts move into background `Job`s; undo relies on snapshots and the `revert` column; media and large tool output land in content-addressed Blob storage. This chapter walks through "how they are persisted and how they are reclaimed"; for the full Job lifecycle, notifications and restart recovery see [Background Jobs: Job Lifecycle, Notifications and Recovery](open:session-03-background-jobs).
:::

## 1. Job: background work of a session

:::card Recovery and backgrounding
- `Job.Service` manages all resumable background jobs.
- `block` makes the caller block and wait; `background` moves running work to the background and frees the current Step.
- Jobs are written to the `job` table so unsettled state can recover after a restart.
:::

:::card Completion notifications and settlement
- On completion, a synthetic message keyed by `notificationID` wakes the parent session; admission carries `wake: true` and rings the doorbell in the same commit transaction, and `completeBackground(notificationID)` no longer transfers `wake_on_restart`.
- While the parent is busy, settlement can hold across idle turns; jobs whose result was taken by `wait` do not notify twice.
- In-process completed jobs keep only the 25 most recent.
:::

:::card Subagent reports
- First check whether the subagent still has unfinished non-durable background work.
- The actual parent-session synthetic report is written by subagent completion delivery; the Job only records the reported marker and outbox row.
:::

:::detail Job type, recovery descriptors, and full rules
`Job.Service` (`packages/core/src/job.ts`) manages all resumable background jobs:

```ts
type Info = {
  id: string
  type: string
  status: "running" | "completed" | "error" | "cancelled"
  title?: string
  started_at: number
  completed_at?: number
  output?: string
  error?: string
  progress?: JobProgress
  metadata?: Record<string, unknown>
  notificationID?: SessionMessage.ID   // notification message used to wake the parent session on completion
}
```

> `Recovery` is not on the public `Info`, but is kept in the service's internal `Active` records, exposed to callers that need recovery via `runningBackground` / `pendingBackground` / `unacknowledgedBackground`.

- **Recovery descriptor (Recovery)**: `shell` (command), `subagent` (parent/child session IDs and description), `codemode` (run ID), `path`, etc.; jobs are written to the `job` table so the service can recover after a restart, and `pendingBackground` / `runningBackground` / `unacknowledgedBackground` expose unsettled states.
- **Blocking and backgrounding**: `block` makes the caller block and wait; `background` / `backgroundAll` moves running work into the background and frees the current Step; `BlockingParent` marks a "session-level background request" so nested waits each keep their own timeout.
- **Completion notification**: when a job ends it updates to `completed/error/cancelled` and wakes the parent session through the synthetic message corresponding to `notificationID`; since v2.6.5 synthetic admission carries `wake: true` and calls `SessionDoorbell.ring` inside the event commit transaction (except `resume: false`), and `completeBackground(notificationID)` only settles and deletes the notification row without taking `wakeParent` or writing `session_inbox.wake_on_restart`. When the parent session is busy, settlement can `hold` across idle turns; jobs whose result is taken by a `wait` no longer send a duplicate notification (`collectors` / `delivered`); reverting sessions are muted by the doorbell.
- **Retention cap**: in-process completed jobs keep only the most recent `COMPLETED_LIMIT = 25`, older ones are evicted from the in-memory table (durable rows and notifications are cleaned up separately by settlement status).
- **Subagent report**: `SubagentReport.prepare` uses `SessionBackground.outstanding` to check whether the subagent still has unfinished non-durable background work (regular shell, grandchild agents, etc.); `Job.prepareSubagentReport` marks the background Job as reported, and `Job.recordSubagentReport` only writes the result into an outbox row in the `job` table. The actual parent-session synthetic report (`<background-result kind="subagent">`, which has `state="running"` with a wait list when there is unfinished work) is written by `SubagentCompletion.deliver` through `sessions.synthetic` (see [Execution Lifecycle](open:04-step-lifecycle)).
:::

## 2. Revert: staged / clear / commit

:::card Three persistence steps
- stage (`/undo`): restores files and records the revert marker without changing message history.
- clear (`/redo`): restores files to their pre-stage state using the recorded snapshot and files.
- commit: actually deletes records after the revert point when new input or `/compact` is sent.
:::

:::card Boundary and snapshots
- commit deletes `session_message` rows with `seq >= boundary` and inbox rows in the projection transaction, and rewinds instruction state.
- `Snapshot` relies on Git to capture a content-addressed tree and applies only to local environments.
- `files: false` (since v2.6.3) skips file operations and records only the revert boundary `messageID`.
:::

:::card Busy restriction
- Calling `revert.stage` during session execution returns `BusyError`.
- The caller must interrupt and wait for idle first.
:::

:::detail Revert operation table and key points
Undo in the persistence layer has three steps; `session/revert.ts` handles files and the projector handles messages:

| Operation | Entry point | File system | Database / events |
| --- | --- | --- | --- |
| **stage** (`/undo`) | `SessionRevert.stage` | Reads `snapshot.start` of each assistant message after the revert point and restores those files to the `start` tree; diffs before and after to obtain the `files` diff | Emits `session.revert.staged` → projector writes `session_v2.revert = { messageID, snapshot, files }`; `repl.forget(sessionID)` discards REPL bindings |
| **clear** (`/redo`) | `SessionRevert.clear` | Restores files to their pre-stage state using the recorded `snapshot` and `files` | Emits `session.revert.cleared` → `revert = null`; `repl.forget` |
| **commit** (when sending new input or `/compact`) | `SessionRevert.commit` | Files no longer change | Emits `session.revert.committed` → deletes `session_message` rows with `seq >= boundary` (including compaction checkpoints) and `session_inbox` rows with `enqueued_seq >= boundary`, clears `revert` and `doorbell` (v2.6.5), and rewinds instruction state (`InstructionState.rewind`; see [Instruction System](open:05-instructions)) |

Key points:

- **stage does not change message history**: stage only restores files and records the revert marker; messages and the cached prefix remain, so Redo can undo Undo without rebuilding context. The TUI merely hides messages after the revert point in the UI and puts the reverted user input back into the input box.
- **Only commit actually deletes history**: deletion happens inside the projection transaction, removing all messages with `seq >= boundary.seq` together with inbox rows; if a compaction checkpoint was deleted, the history boundary naturally falls back to an earlier checkpoint or the original transcript.
- **`files: false` moves only the message boundary** (since v2.6.3): `revert.stage` accepts `files: false`, skipping all Git snapshot capture, file restore and diff computation; the staged result has `snapshot` as `undefined` and an empty `files` array, recording only the revert boundary `messageID`.
- **Snapshot (`Snapshot`)**: `capture()` captures the file tree within the Location as a content-addressed tree ID (depends on Git; a no-op when `snapshots: false` or in non-local environments); each assistant message records `snapshot.start` and the list of changed files, which stage uses to choose files to restore; `diff` / `files` can compare two trees. Snapshots apply only to local environments (`environment.local`).
- **Cannot Undo while busy**: calling `revert.stage` during session execution returns `BusyError`; the caller (CLI/TUI) first interrupts and waits for idle.
:::

## 3. Blob: content-addressed large objects

:::card Content addressing and reference protection
- Stored by SHA-256 under `blobs/<sha256>`, so identical byte content is naturally deduplicated.
- Deleting while referenced by a message or inbox returns `InUseError`.
- Session deletion releases references; periodic `reclaim` collects unreferenced files (about 5 seconds).
:::

:::card Media externalization
- Inline base64 media is extracted into blob references before messages are persisted.
- On read, `media:` references are hydrated back to content.
- `session_asset` subscribes to durable session events and incrementally maintains the media index per message.
:::

:::card Output retention
- Tool output over 2000 lines / 50 KiB is truncated; the full text is persisted on disk for 7 days.
- Shell output files are likewise retained for 7 days, and the 25 most recent exited processes are kept in memory.
:::

:::detail Blob store, externalization, and output persistence
`BlobStore` (`packages/core/src/blob-store.ts`) solves "large media and large output should not be stored repeatedly in every message row":

- **Named by SHA-256**: `Bytes.of(data)` computes the hash; files are stored at `blobs/<sha256>`, so identical byte content is naturally deduplicated. The `blob_v2` table records metadata such as size, MIME (determined by sniffing the first bytes; the MIME declared at write time is only a hint), and references; `blob_ref_v2` records "which session message / pending input references it".
- **Reference protection**: deleting while referenced by a message or inbox returns `InUseError`; when a session is deleted, `SessionBlob.releaseSession` releases references, after which periodic `reclaim` (`RECLAIM_INTERVAL = 5s`) collects unreferenced files.
- **Media externalization on the session side**: `session/blob.ts` extracts inline base64 media into blob references before messages are persisted (controlled by the `media_blob` flag, etc.), and hydrates `media:` references back to content on read; the `session_asset` index is maintained by `SessionAsset` (`session/asset.ts`), which subscribes to durable session events and updates incrementally per message (recording positions of images/videos/audio/documents in messages).
- **Tool output to disk**: `ToolOutput` (`tool-output.ts`) truncates overlong output to 2000 lines / 50 KiB, writes the full text to the data directory and retains it for `RETENTION = Duration.days(7)`; the truncation message carries a marker pointing to the full output path, and by default the model only sees the truncated part.
- **Shell output**: `Shell` output capture files are likewise retained for 7 days (`shell.ts: RETENTION = Duration.days(7)`), and the most recently exited processes are kept in memory up to `EXITED_LIMIT = 25` for callers that have not yet read the result.
:::

## 4. KV and formatted storage

:::card KV table
- A generic JSON key-value table in SQLite offering `get` / `set` / `remove` / `scan`.
- `scan` sorts by key and pages 1–1000 per page (default 100).
- Plugin `storage` is namespaced (hex-encoded plugin id) to prevent overwriting each other.
:::

:::card Leases and the Inbox/Job boundary
- `kv/lease.ts` provides a Leader lease for cross-process work.
- Inbox stores undelivered inputs; Job stores running or unsettled work.
- Both return to the session by writing messages.
:::

:::detail KV, leases, and boundary notes
- **KV** (`kv.ts`): a generic JSON key-value table `kv(key, value, time_updated)` in SQLite, offering `get` / `set` / `remove` / `scan({ prefix, after, limit })`; `scan` sorts by key and pages, with 1–1000 per page (default 100). The `storage` given to plugins is a namespaced KV: the prefix is `plugin:` + character-by-character hex encoding of the plugin id + `:` (e.g. `plugin:0078:`), preventing plugins from overwriting each other.
- **Sequence/lease**: `kv/lease.ts` provides a Leader lease for cross-process work such as automation, ensuring there is only one executor at a time.
- **Boundary between Inbox and Job**: Inbox stores only inputs that are "not yet delivered into session history"; Job stores work that is "running or already ran and needs settlement/wakeup". Both return to the session on completion by writing messages (synthetic notifications or delivered inputs).
:::

## 5. Data directory and retention

:::card Data directory and database
- `Global` resolves data / cache / config / state / log and other directories.
- The database file is `opencode.db` (channel suffix when applicable, overridable via `OPENCODE_DB`) with `0600` permissions.
- SQLite uses WAL, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON`, and related settings.
:::

:::card Logging and cleanup
- `EventLogger` writes info logs only for a few key config/directory change events.
- `FileRetention.cleanup` deletes expired files by retention period with concurrency 8.
- Shell output and tool output each declare 7 days; Blob reclamation runs on its own timer.
:::

:::detail Locations, SQLite settings, event logging, and cleanup
- **Location**: `Global` resolves `data / cache / config / state / log` and other directories; the SQLite file lives in the data directory named `opencode.db` (channels other than `latest` / `dev` / `beta` / `next` / `prod` get a `-<channel>` suffix; can be overridden with `OPENCODE_DB`). Database files are tightened to owner-only read/write on open (POSIX `0600`).
- **SQLite settings**: WAL journal, `synchronous = NORMAL`, `busy_timeout = 5000`, `cache_size = -64000`, `foreign_keys = ON` (PRAGMA is only set on platforms without native managed transactions; e.g. Durable Object enforces foreign keys itself). Migrations and legacy credential import are run serially at startup by `DatabaseMigration`.
- **Event log**: `EventLogger` (`event-logger.ts`) writes info logs only for a few key events (`agent.updated`, `provider.updated`, `model.updated`, `command.updated`, `config.updated`) to avoid flushing every streaming event step into the log.
- **Search derived tables**: once `sqlite_fts` is enabled, the same database also holds the `session_search*` FTS5 table, document table and triggers; they follow session-table updates and remain maintained even after the flag is turned off — see [Session Full-Text Search](open:session-04-session-search).
- **Cleanup**: `FileRetention.cleanup` scans and deletes expired files according to retention periods (concurrency 8); shell output and tool output each declare 7 days; Blob reclamation is handled by its own timer.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/job.ts`, `packages/core/src/job/*`, `session/revert.ts`, `session/projector.ts`, `snapshot.ts`, `blob-store.ts`, `session/blob.ts`, `kv.ts`, `tool-output.ts`, `shell.ts`, `file-retention.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
