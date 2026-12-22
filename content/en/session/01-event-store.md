---
level: beginner
minutes: 6
summary: Durable events, in-transaction projections, and the read/write split of session tables.
tags: [Event Sourcing, Projector, SQLite, Table Structure]
questions:
  - What does session history look like in the database?
  - Which tables are actually modified when writing a message?
  - Why doesn't deleting a session require manual cleanup table by table?
source: OpenCode v2.6.7 (adc7011828)
---
# Event Stream and Projection: How Sessions Persist

:::detail Scope and source
> Corresponding source: `packages/core/src/bus.ts`, `packages/schema/src/session-event.ts`, `packages/core/src/session/projector.ts`, `session/sql.ts`, `session/store.ts`, `database/schema.gen.ts`, `session.ts`

Sessions in OpenCode 2.x use **event sourcing**: every mutation first becomes a durable event, which a projector then projects into query-friendly session tables within the **same transaction**. The read path (`SessionStore`) only reads projection tables and never replays events.
:::

## 1. Two kinds of events: durable and ephemeral

:::card Event sourcing and transactions
- Every mutation first becomes a durable event, then a projector projects it into session tables.
- Projection runs in the same transaction as event commit; any failure rolls both back.
:::

:::card Durable and ephemeral events
- Durable events are projected into tables and receive an incrementing aggregate seq.
- Ephemeral events are UI notifications only (streaming deltas, state, usage updates) and are not projected.
- Raw payload rows are retained only when the Bus enables `persist`.
:::

:::detail Durable and ephemeral events and projection flow
`packages/schema/src/session-event.ts` declares all session events using `Event.durable` / `Event.ephemeral`:

| Category | Projected to tables? | Raw payload row retained? | Typical events |
| --- | --- | --- | --- |
| durable | Yes (same transaction as sequence allocation) | Only when the Bus enables `persist` (service option `events.persist`) | `session.created`, `session.agent.selected`, `session.inbox.enqueued`, `session.revert.staged/cleared/committed`, message and tool call events, `session.execution.*` |
| ephemeral | No | No | Streaming text/reasoning/tool input/compaction deltas, `session.usage.updated`, `session.tool.progress`, `session.status` / `session.idle`, and other UI notifications |

Durable events are sharded by `aggregate_id` (the session ID) and get an incrementing `seq` from `event_sequence`; projection functions registered via `bus.project(definition, projector)` run **inside the event-commit transaction**: if projection fails, the event rolls back with it, so a "half-projected" state cannot occur. The raw payload row `event(id, aggregate_id, seq, created, type, data)` is written only when the Bus is configured with `persist: true`: it is not retained by default on Node/CLI startup (`events.persist` is off), but is enabled in the workerd (Durable Object) runtime.

```text
Bus.publish(sessionEvent)
  ├─ allocate aggregate seq (event_sequence +1; if persist is on, append payload row to event table)
  ├─ run all projectors (synchronously write session_* tables)
  └─ after commit, notify subscribers (client SSE, plugins, side effects)
```
:::

## 2. Session tables after projection

:::card Session and message tables
- `session_v2` stores the session header, cumulative usage, staged revert and the durable wake doorbell.
- `session_message` stores all history message rows visible to the model.
- `session_part` splits assistant content so streaming updates only modify the changed row.
:::

:::card Input and attachment tables
- `session_inbox` stores enqueued but not yet delivered inputs, control items and synthetic items; `wake_on_restart` is deprecated and waking is carried by `session_v2.doorbell`.
- `session_asset` indexes attachments and media, pointing to `blob_v2` or external paths.
- Instruction state tables hold values, hashes, and epoch state of the instruction system.
:::

:::detail Session table structure
The tables in the database schema (`database/schema.gen.ts`) that are directly related to sessions:

| Table | Primary key / key columns | Purpose |
| --- | --- | --- |
| `session_v2` | `id`, `project_id`, `parent_id`, `fork_session_id`, `directory`, `agent`, `model`, `revert`, `permission`, `time_*`, `cost`, `tokens_*`, `doorbell` | Session header and cumulative usage; `parent_id` points to the parent session (subagent); `revert` stores the staged revert; `doorbell` (boolean, default false, partial index `session_v2_doorbell_idx`) records a durable wake that owes a drain (v2.6.5, migration `20261218030000_session_doorbell`, 79 migrations total) |
| `session_message` | `id`, `session_id`, `type`, `seq`, `data` (JSON) | All message rows in model-visible history: `user` / `assistant` / `compaction` / `shell` / `synthetic`, etc.; `(session_id, seq)` is unique |
| `session_part` | `(message_id, ordinal)`, `type`, `call_id`, `data` | Splits assistant content such as text / reasoning / tool into separate rows so streaming updates only modify the row that changed; on by default, falls back to rewriting the whole message when `experimental.part_rows: false` |
| `session_inbox` | `id`, `session_id`, `type`, `payload`, `delivery`, `wake_on_restart`, `enqueued_seq` | Inputs, control items and synthetic items that are enqueued but **not yet delivered**; on delivery the corresponding row is deleted and written into `session_message`; `wake_on_restart` is deprecated (retained for downgrade compatibility) and old markers migrate to the session doorbell on startup |
| `session_asset` | `id`, `session_id`, `message_id`, `seq`, `position`, `blob_id` | Session attachment/media index, pointing to `blob_v2` or external paths |
| `instruction_state` / `instruction_entry` / `instruction_blob` associated with `session_v2` | — | Values, hashes, and epoch state of the instruction system (see [Instruction System](open:05-instructions)) |

`session_message.data` stores only the **message body**; `session_part` and `session_asset` keep it small and stable. History reads are handled by `SessionHistory`, which rehydrates rows (media references, reassembling part rows, externalizing blobs, etc.; see [Message Projection and History Boundaries](open:03-message-projection) for details).

Session full-text search adds `session_search`, `session_search_document`, `session_search_source` and a set of `session_search_*` triggers in the same database; they are derived objects rebuildable from the session tables, covered in [Session Full-Text Search](open:session-04-session-search).
:::

## 3. Key projection branches

:::card Session and selection events
- `session.created` inserts the session header and throws on conflict as an idempotency guard.
- `agent.selected` / `model.selected` update the session's agent and model.
- `moved` updates directory, path, and project ownership.
:::

:::card Inbox, messages, and revert
- `inbox.enqueued` writes an inbox row; `delivered` deletes the inbox row and writes the message row in one transaction.
- Message and part events insert or incrementally rewrite table rows.
- `revert.*` maintains the `revert` column; `committed` deletes messages and inbox rows at and after the revert point.
:::

:::card Usage, fork, and delete
- `usage.recorded` accumulates cost and token statistics.
- `forked` copies source session messages to the new session in batches of 500.
- `deleted` releases blob and REPL resources, then deletes the session header and cascades the rest via foreign keys.
:::

:::detail Projection branches, pseudocode, and foreign key chain
`projectSession` is a `switch` that dispatches by event type; common branches:

| Event | Projection action |
| --- | --- |
| `session.created` | Insert into `session_v2`; on conflict throw `SessionAlreadyProjected` (idempotency guard) |
| `session.agent.selected` / `session.model.selected` | Update `session_v2.agent` / `model` |
| `session.moved` | Update `directory`, `path`, `project_id`, `workspace_id` |
| `session.inbox.enqueued` | Insert a `session_inbox` row (`payload` encoded by type); when `wake: true`, `SessionDoorbell.ring` runs in the same commit transaction (steer also rings on commit, queue does not) |
| `session.inbox.delivered` | Within the **same transaction**, delete the inbox row and insert/update the `session_message` row |
| `session.inbox.cancelled` / `session.inbox.delivery.changed` | Delete the inbox row (and release blob references) / update only `delivery` |
| `session.message.*` / `session.part.*` | Insert or rewrite `session_message` and `session_part` (streaming updates use incremental row writes) |
| `session.revert.staged` / `cleared` / `committed` | Write/clear `session_v2.revert`; `committed` deletes messages and inbox rows at and after the revert point and clears `doorbell` to false (new work rings again) |
| `session.usage.recorded` | Accumulate `session_v2.cost` and `tokens_*` |
| `session.forked` | Copy source session messages to the new session in batches of 500 (preserving `fork_session_id` / `fork_boundary`) |
| `session.deleted` | Release the session's blob references and Code Mode REPL bindings, then delete `session_v2` (foreign keys `ON DELETE CASCADE` clear message, part, inbox, and asset rows) |

```ts
// Simplified projection pseudocode
switch (event.type) {
  case "session.created":
    return db.insert(session_v2).values({ ... }).onConflictDoNothing()
  case "session.inbox.delivered":
    return tx.transaction(() => {
      db.delete(session_inbox).where(eq(id, event.data.id))
      upsertMessage(event.data.message)   // same transaction as inbox deletion
    })
  case "session.deleted":
    await SessionBlob.releaseSession(db, sessionID)
    await codeModeRepl.releaseSession(db, sessionID)
    return db.delete(session_v2).where(eq(id, sessionID))
}
```

> Foreign key chain: `session_message.session_id`, `session_inbox.session_id`, `session_part.session_id`, and `session_asset.session_id` all reference `session_v2(id) ON DELETE CASCADE`; `session_part.message_id` references `session_message(id)` with cascading deletes. So "deleting a session" only needs to release external resources in the projection and then delete the single session header row.
:::

## 4. Read path: `SessionStore`

:::card Queries and pagination
- `SessionStore` is the read-only query layer and never replays events.
- `get` reads `session_v2` and decodes it into `Session.Info`.
- `messages` pages by `seq` cursor and hydrates parts and media.
:::

:::card Assistant message helper queries
- `lastAssistantAfter` / `turnFinalAssistantsAfter` find the most recent completed assistant messages.
- `lastModel` reads the model of the most recent assistant without loading the whole message.
- `messagesWithRefs` retains `media:` references for clients that fetch media themselves.
:::

:::detail Query methods and real-time view
`packages/core/src/session/store.ts` is the read-only query layer:

- `get(sessionID)` reads `session_v2` and decodes it into `Session.Info` (`fromRow` handles legacy `revert` versions, cwd, etc.).
- `messages({ sessionID, limit, order, type, cursor })` pages through `session_message` by `seq` cursor and hydrates parts / media.
- `lastAssistantAfter({ sessionID, afterSeq })` pages from newest to oldest to find the "most recent completed assistant without errors"; `turnFinalAssistantsAfter` finds the last completed assistant of each turn (separated by idle periods).
- `lastModel(sessionID)` directly reads the model of the most recent assistant without loading the whole message.
- `messagesWithRefs` returns messages that retain `media:` references for clients that fetch media themselves.

The real-time view of session state (busy or not, recent errors, usage) is provided jointly by ephemeral events published during projection and `session_v2` columns; clients subscribe through the event stream (see [HTTP API, Event Stream, and SDK](open:server-01-http-api-events-sdk)).
:::

## 5. Why it is designed this way

:::card Single write entry point
- Any state change must first become an event.
- Plugins, HTTP, automation, and the UI share the same projection path, preventing direct UPDATEs that skip projection.
:::

:::card Transactional consistency and recovery
- `inbox.delivered` deletes the inbox row and writes the message row together, so a crash cannot stop midway.
- The executor recovers after a restart using `session_v2.doorbell` and the claim (the old `wake_on_restart` is migrated by `transferWakeOnRestart` and cleared; see [v2.6.5](open:versions-06-v2-6-5)).
:::

:::card Replayability and clear cascades
- Projection tables are read-optimized materialized views; with `events.persist`, the `event` table retains full payloads for replay.
- Foreign key cascades plus explicit resource release make delete and fork behavior predictable.
:::

:::detail Design rationale
- **Single write entry point**: any state change must first become an event; plugins, HTTP, automation, and the UI all go through the same projection path, so "somewhere did a direct UPDATE and skipped projection" cannot happen.
- **Transactional consistency**: `session.inbox.delivered` deletes the inbox row and writes the message row together, so a crash cannot stop in an intermediate state; after a restart the executor recovers using `session_v2.doorbell`/claim (since v2.6.5 `session_inbox.wake_on_restart` is deprecated and startup migration turns old markers into the doorbell). `SessionDoorbell` (`session/doorbell.ts`) operations `ring/peek/take/claimAndTake/silence/abandon/listRinging` and executor `wake`/`poke` semantics are in [v2.6.4 → v2.6.5](open:versions-06-v2-6-5).
- **Replayability and auditability**: events are the sole write entry point, and projection tables such as `session_message` are materialized views optimized for reads; `fork` copies `session_message`, `stats` reads the message table and the `event` table (compaction usage), and `EventLogger` listens to the live bus events. When `events.persist` is enabled, the `event` table also retains full durable event payloads for historical log reads and replay.
- **Clear cascades**: foreign keys plus explicit resource release (blob, REPL) make delete and fork behavior predictable.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/bus.ts`, `packages/schema/src/session-event.ts`, `packages/core/src/session/projector.ts`, `session/sql.ts`, `session/store.ts`, `database/schema.gen.ts`, `session.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
