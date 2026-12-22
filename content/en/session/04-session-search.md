---
level: deep
minutes: 9
summary: Session full-text search: SQLite FTS5 index layouts, extraction and triggers, background chunked build, query ranking, cursor-based reads, and the opencode.session.* tools with their privacy boundaries.
tags: [Session Search, FTS5, SQLite, Index, Tools]
questions:
  - When do the opencode.session.search / read tools appear, and when does indexing start?
  - How do session titles and message text enter SQLite FTS5, and what is not indexed?
  - Why are there two index layouts, compact and text?
  - How does the background build resume, handle failures and coordinate multiple processes?
  - How does search rank and snippet matches, and how does the read tool page without repeats?
source: OpenCode v2.6.7 (adc7011828)
---
# Session Full-Text Search: FTS5 Index, Background Build and Retrieval Tools

:::card Scope of this chapter
- Explains how the `sqlite_fts` flag starts the background index and how SQLite triggers keep it current.
- Covers the FTS5 table layouts, text extraction, build cursor, BM25 ranking and the inputs/outputs of `opencode.session.search` / `opencode.session.read`.
- States what is and is not indexed, and how deletion, compaction and the flag switch affect the index.
:::

:::detail Scope and source basis
> Corresponding source: `packages/core/src/session/search.ts`, `session/search-index.ts`, `session/search-build.ts`, `config/plugin/session-search.ts`, `tool/plugin/session-search.ts`, `packages/schema/src/config/flag.ts`, `packages/server/src/process.ts`

Session full-text search is a **derived index** on top of the session tables: SQLite itself maintains the FTS5 virtual table with triggers, while OpenCode only performs the initial backfill and exposes retrieval tools. It can search the current project or find historical sessions across projects; the read tool queries `session_message` rows directly, so it can find old messages already compacted out of the active context window. For event projection see [Events and Projection](open:session-01-event-store); for retention see [Background Jobs, Revert and Data Retention](open:session-02-jobs-revert-retention).
:::

## 1. Flag, Tools and Lifecycle

:::card One flag controls the index and tools
- `sqlite_fts` is an experimental flag registered in `packages/schema/src/config/flag.ts`; it is on by default in local/dev builds and off in release builds.
- When on, it builds an index in the background for **all sessions** in the database and registers the `search` / `read` tools under the `opencode.session` namespace.
- Any loaded Location turning the flag on starts the build; after that, even if the flag is turned off, SQLite triggers keep maintaining the index, but the tools disappear from the tool table.
:::

:::card Process-wide builder
- `SessionSearchBuild` is a global node; the server process forks `run` at startup, so it runs once per server process.
- `start` is opened by `ConfigSessionSearchPlugin`: it watches the flag, releases `run` after the flag first becomes true, and later calls are no-ops.
- Build state is persisted in KV key `session.search` in the same SQLite database as the index, so multiple processes share progress.
:::

:::card Tools and Code Mode
- Both tools carry `options.namespace: "opencode.session"` and `options.codemode.idempotent = true`.
- `SessionSearchTools` rebuilds the tool snapshot on every config update: removed when the flag is off, added when it is on.
- The plugin depends only on the flag, not on extra Location configuration; executing a tool queries the database directly and does not go through an HTTP route.
:::

:::detail Registration, lifecycle and configuration
- `ConfigSessionSearchPlugin` (`config/plugin/session-search.ts`) reads `Flag.Service` when a Location loads: when `flags.enabled("sqlite_fts")` is true it calls `build.start`, and it also subscribes to `flags.changes()`, filters for `sqlite_fts`, and applies the check again.
- `SessionSearchBuild.run` (`session/search-build.ts`) first waits for `start`, then runs `SessionSearchIndex.ensure(db)`; if the persisted status is `failed` it calls `retry` first, and if it is `done` it returns immediately. `packages/server/src/process.ts` forks it into the application scope with `Effect.forkIn(...)`.
- `SessionSearchTools.Plugin` (`tool/plugin/session-search.ts`) registers via `ctx.tool.transform(editor => ...)`: `editor.add` checks `flags.current().sqlite_fts.enabled`, so the tool table changes with the flag after `config.updated`.
- The `search` tool description tells the model: without `query` it lists sessions; with `query` it searches titles, user/assistant messages and compaction summaries; the returned `messageID` is passed to `opencode.session.read`. `read` uses the same `opencode.session` namespace, so in Code Mode both are called as methods of one namespace.

```jsonc
{
  "experimental": {
    "sqlite_fts": true
  }
}
```

> Note: `sqlite_fts` is not an opt-in-only flag; local/dev builds enable it by default and release builds disable it by default. For stable behavior set `experimental.sqlite_fts` explicitly or control it through `OPENCODE_FLAGS`.
:::

## 2. Index Structure: FTS5 Table, Document Table and Two Layouts

:::card Three core objects
- `session_search`: an FTS5 virtual table with four columns, `title`, `summary`, `user_text`, `assistant_text`, in that order.
- `session_search_document`: maps `source_id` (the session ID for titles, the message ID for messages) to a unique numeric `id` and to `session_id`.
- `session_search_source`: a plain view that extracts indexable text from `session_v2`, `session_message` and `session_part`; both indexing and rebuilding read only from it.
:::

:::card Tokenisation and folding
- FTS5 uses `tokenize='porter unicode61 remove_diacritics 2'`; queries and writes share the same extra character folding (such as `đ→d`, `ß→ss`).
- Folding happens in the view's SQL columns with `replace()`, and the query side reuses the same mapping table through `foldText()`.
- This keeps accented and some non-English letters consistent between index and search, while snippets still locate matches in the original text.
:::

:::card Two layouts
- `compact`: a contentless FTS5 table (`content=''` + `contentless_delete=1`) requiring SQLite 3.43+, where deletion works by rowid and storage is minimal.
- `text`: external-content mode, where `session_search_document` stores the original column text and triggers sync it into FTS5; it supports older SQLite (such as the version bundled with macOS 13) at about three times the size.
- `ensure` first probes JSON functions and FTS5 availability, then picks a usable layout; an existing layout is kept when this SQLite can still create it.
:::

:::detail Objects, DDL and capability probing
Core definitions in `search-index.ts`:

```sql
-- Document table shared by both layouts
CREATE TABLE session_search_document (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL
  -- text layout additionally stores title, summary, user_text, assistant_text
);

-- compact (SQLite 3.43+)
CREATE VIRTUAL TABLE session_search USING fts5(
  title, summary, user_text, assistant_text,
  content='', contentless_delete=1,
  tokenize='porter unicode61 remove_diacritics 2'
);

-- text (older SQLite)
CREATE VIRTUAL TABLE session_search USING fts5(
  title, summary, user_text, assistant_text,
  content='session_search_document', content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2'
);
```

| Constant / state | Value | Role |
| --- | --- | --- |
| `Version` | `1` | Bumped when columns, tokenizer, triggers or extraction rules change; a newer version triggers a rebuild |
| `MaxText` | `64 * 1024` | At most 64 KiB of text indexed per column |
| `ChunkLimit` | `50` | Maximum rows read per build chunk |
| `MaxChunkBytes` | `1024 * 1024` | Byte budget for stored message rows in a chunk (the first row always fits) |
| KV state key | `session.search` | Stores `{ version, layout, status, phase, after, processed, total, skipped, error }` |

`ensure(db)` decides in this order:

1. `probe` checks `json_extract` / `json_valid` / `json_type` / `json_each` and whether an FTS5 virtual table can be opened; on failure it returns `{ status: "unsupported", reason }`.
2. It reads the KV state; if a stored version is higher than `Version` it returns `{ status: "newer" }` without touching the newer index.
3. If the version matches, the layout matches and all expected objects (two tables, the view, every `session_search*` trigger) are present, it returns `ready`.
4. Otherwise, inside an IMMEDIATE transaction it rechecks, selects a layout with `pick()` (use `compact` when possible, otherwise `text`), calls `reset()` to drop and recreate objects, and writes an initial `status: "building"` state.

Triggers from `sourceTriggers` and external-content triggers all start with `session_search_*`; `probe`/`capability` treats only generic `SQLITE_ERROR` (code 1) as unsupported, while locks, read-only files or corruption are raised as defects.
:::

## 3. Indexed Content: Extraction Rules, Folding and Triggers

:::card What is and is not indexed
- Indexed: non-empty session titles, `user` message text, summaries of `compaction` messages with `status = "completed"`, and text parts of finished `assistant` messages.
- Not indexed: tool call inputs/outputs, reasoning, system/synthetic/skill/shell messages, unfinished assistant messages, and failed or in-progress compaction content.
- This is the static `MessageTypes` map: adding a new message type requires an explicit indexing decision, otherwise type checking fails.
:::

:::card Where assistant text comes from
- It first reads `session_part` rows with `type = "text"` ordered by `ordinal`, then appends text parts inline in `session_message.data.content`.
- The merged sequence is truncated to 64 KiB as a whole; blank text is filtered out.
- A streaming assistant has no `time.completed` yet, so trigger conditions do not fire and half-written output is never indexed; the finished text replaces the old text once complete.
:::

:::card Triggers maintain the index
- Triggers are attached to INSERT / UPDATE / DELETE on `session_message` and `session_part`, plus title changes and deletion on `session_v2`.
- A trigger recomputes one row from `session_search_source` by `source_id` (or recomputes batches by source_id set), with no process polling or event subscription needed.
- A title's `source_id` equals its `session_id`; deleting a session cascades messages, each message's own trigger removes its index entry, and the part delete trigger skips redundant work during the cascade.
:::

:::detail Source view, message types and trigger details
`session_search_source` is a UNION ALL view:

| Source | `source_id` | Column written | Condition |
| --- | --- | --- | --- |
| `session_v2` | session ID | `title` | `trim(coalesce(title, '')) <> ''` |
| `session_message` (user) | message ID | `user_text` | `type IN ('user', 'assistant', 'compaction')` and JSON is an object |
| `session_message` (compaction) | message ID | `summary` | same condition and `json_extract(data, '$.status') = 'completed'`, taking `$.summary` |
| `session_message` (assistant) | message ID | `assistant_text` | same condition and `json_extract(data, '$.time.completed')` is non-null |

Assistant text aggregates `session_part` first (`p.type = 'text' AND json_valid(p.data)`, ordered by `ordinal`), then text items in `session_message.data.content` (`type = 'text'`, ordered by JSON array key), joins them with two newlines, filters out pieces where `trim(t) = ''`, and applies `substr(..., 1, 64 * 1024)` to the `group_concat` result.

Current `MessageTypes` values:

```ts
const MessageTypes = {
  user: true,
  assistant: true,
  compaction: true,
  "agent-switched": false,
  "model-switched": false,
  "location-switched": false,
  synthetic: false,
  system: false,
  skill: false,
  shell: false,
  idle: false,
}
```

- **Completion check**: message-level triggers require `type <> 'assistant' OR NOT json_valid(data) OR json_extract(data, '$.time.completed') IS NOT NULL`; part-level triggers additionally require the parent message to be a completed assistant.
- **Update triggers**: message `UPDATE OF type, data` recomputes when the new type needs indexing or the old type no longer does; part updates recompute when `type`, `data` or `ordinal` changes and either old or new type is `text`.
- **Delete triggers**: the part delete trigger checks that `session_v2` still exists to skip redundant recomputation during a session cascade; message deletion removes the entry by id directly.
- **Titles**: inserting a `session_v2` row or changing its title recomputes that session's title row; deleting a session removes the title and related entries.

The extra folding table (`Folds`) rewrites both database columns and query words: `đ/Đ → d/D`, `ð/Ð → d/D`, `ł/Ł → l/L`, `ø/Ø → o/O`, `ħ/Ħ → h/H`, `ı → i`, `ŋ/Ŋ → n/N`, `ß → ss`, `æ/Æ → ae/AE`, `œ/Œ → oe/OE`, `þ/Þ → th/TH`. `foldText(value)` only does these replacements; `unicode61` with `remove_diacritics 2` removes ordinary combining accents.
:::

## 4. Background Build: Cursor, Chunks and Failure Handling

:::card Two-phase backfill
- The first backfill processes titles first (`phase: "titles"`, ascending session ID, where larger IDs are newer), then messages (`phase: "messages"`, descending message ID, also newest first).
- Each chunk runs in an IMMEDIATE transaction that reads candidates, writes the index and advances the `after` cursor together; multiple server processes share one persisted cursor and never repeat a finished chunk.
- `processed` / `total` in the state are counted when the build starts and are only for progress observation; the cursor is no longer used after completion.
:::

:::card Chunk budgets and yielding the write lock
- Title chunks process at most 50 sessions; message chunks process at most 50 rows and stop at 1 MiB of stored message JSON plus related part size (the first row always fits; the compact layout measures bytes with `octet_length`, the text layout characters with `length`).
- Each chunk sleeps 5 ms before the next, giving requests waiting on the JS thread or write lock a turn; `SQLITE_BUSY` / `SQLITE_LOCKED` (codes 5/6) retry the same chunk after one second.
- The message phase filters indexable types but still advances the cursor over all candidate rows; `octet_length` is used only in the compact layout, while the text layout uses `length`.
:::

:::card Failure handling
- After any chunk failure the builder enters single-row mode: `single` is set to `ChunkLimit`, upcoming chunks use `limit: 1`, and each successful chunk decrements `single` until batch processing resumes.
- A failure inside single-row mode skips that row (`skip: true`) and moves on; after `MAX_FAILURES = 3` consecutive failures it writes `status: "failed"` with the error text, and a server restart or the next `ensure` calls `retry` and starts over from the title phase.
- Completion writes `status: "done"` and logs duration, chunk count, slowest chunk and skipped rows; after `done` the builder does not run again and only triggers maintain the index incrementally.
:::

:::detail State machine, chunk algorithm and retry
State shape (KV `session.search`):

```ts
type State = {
  version: number
  layout: "compact" | "text"
  status: "building" | "done" | "failed"
  phase: "titles" | "messages"
  after?: string          // last ID processed in the current phase
  processed: number
  total: number
  skipped: number
  error?: string
}
```

`buildChunk(db, { limit, skip })` works inside one IMMEDIATE transaction:

1. Reads state; if it is not `building` it returns `{ done: true }`.
2. In the `titles` phase: `WHERE id > after ORDER BY id LIMIT limit` (no `after` condition on the first run), batch-reindexes the fetched rows by `id` with `reindexBatch`; when fewer than `limit` rows are returned it switches to the `messages` phase and clears `after`, otherwise it writes the last ID back to `after`. With `skip: true` it advances `after` and counters without writing the index.
3. In the `messages` phase: fetches candidates with `id DESC` and computes `indexed` and `bytes` per row (`data` length plus the lengths of all `session_part.data` rows for that message); `budget()` selects a batch within the 1 MiB budget; `reindexBatch` runs only for rows with `indexed = 1`. When fewer than `limit` rows exist or the budget stops the batch, it writes `status: "done"`, otherwise it writes the last ID to `after`.
4. With `skip: true` both `processed` and `skipped` increase; normal mode only increases `processed`.

The `SessionSearchBuild.run` loop:

- Each chunk is wrapped in `retryOnBusy`, where `isBusy` checks the underlying error code 5 (BUSY) or 6 (LOCKED).
- After a successful chunk, if `done` it reads the final state and logs `session search build finished`; otherwise it sleeps `5 millis` and continues.
- On failure, if `stats.single === 0` it sets it to `ChunkLimit` and continues the main loop: the following chunks run with `limit: 1`, and each success decrements `single`, gradually returning to batch mode; if the failure happens in single-row mode (`single > 0`) it increments `stats.failures` and calls `chunk({ limit: 1, skip: true })` to skip the bad row, calling `fail()` and exiting as `failed` after 3 consecutive failures.
- On entering `run`, an `unsupported` result from `ensure` only logs a warning; a `failed` state calls `retry` first; a `done` state returns immediately. The builder does not depend on a Location lifecycle — its scope is application-wide, so closing one Location does not interrupt it.
:::

## 5. Search: Listing Sessions and Full-Text Queries

:::card Two calling modes
- Without `query` (or with only whitespace) it calls `listSessions`: lists sessions ordered by `time_updated`, then `id`, descending, 20 by default (1–100), with `offset` paging and a `next` cursor.
- With `query` it calls `searchSessions`: filters to the current project by default (`scope: "all"` spans all projects), and search **includes** subagent sessions by default; listing excludes them unless `subagents: true`.
- Common filters: `sessionID` targets a single session (overrides `projectID` and includes subagents); `directory` matches the normalized directory and subdirectory prefixes (escaping `%` and `_`).
:::

:::card Query syntax and fallback
- After `foldText`, a query containing double quotes, `*` or the `AND`/`OR`/`NOT` keywords is passed through as FTS5 query syntax.
- Otherwise every non-empty word is quoted and joined with `OR` (`plainOrQuery`), so an ordinary multi-word query matches any word.
- If the FTS syntax fails it automatically falls back to the OR query; if both fail (or the index is unavailable) it returns `IndexUnavailableError`, not an ordinary empty result.
:::

:::card Ranking, grouping and snippets
- `bm25(session_search, 3.0, 2.0, 1.5, 1.0)` scores matches: title weight 3, summary 2, user text 1.5, assistant text 1; more and rarer matches rank higher.
- The scan window is `hitLimit = min(400, max(100, limit * 20))`; results are grouped by session with at most 3 matches per session (deduplicated by `source_id`).
- It returns 5 sessions by default (1–20); each match carries `type`, `time` and `snippet`; a title match has `type: "title"` and no `messageID`.
- Snippets are built from original text: normalize to locate query terms (including stem approximations), then take 120 characters on each side of the match and collapse whitespace.
:::

:::detail Inputs/outputs, filters and snippet location
`SearchInput` (`tool/plugin/session-search.ts`):

| Field | Meaning |
| --- | --- |
| `query?` | Keywords, names, numbers or a phrase; omit to list sessions |
| `scope?` | `"project"` (default) or `"all"`; when `scope` is `all` no `projectID` is passed |
| `sessionID?` | Search only inside this session (can cross projects) and force-include subagents |
| `directory?` | Only search sessions in this directory or below it |
| `subagents?` | Effective only when listing; `false` by default, while search includes subagents by default |
| `limit?` | Search defaults to 5, max 20; listing defaults to 20, max 100 |
| `offset?` | Offset used only when listing |

`SearchOutput` session items come from `SessionSummary` (`sessionID`, `title`, `directory`, `created`, `updated`, optional `parentID`); search results also carry `matches`, each a `Match` of `{ messageID?, type, time, snippet }`.

Query execution details:

1. `plainOrQuery(folded)` builds the fallback expression first; if there is no alphanumeric character it returns an empty result immediately. When `hasFtsSyntax()` matches `["*]|\b(?:AND|OR|NOT)\b` it prefers the raw folded query; otherwise it uses the fallback expression directly.
2. SQL joins `session_search`, `session_search_document` and `session_v2` with `WHERE session_search MATCH expression AND <filters>`, ordering by `bm25` ascending (smaller bm25 is more relevant in SQLite) with `LIMIT hitLimit`.
3. Grouping follows hit order and collects up to `MAX_MATCHES_PER_SESSION = 3` distinct `source_id`s per `session_id`, ignoring later sessions once the session count reaches `limit`.
4. Title matches (`source_id === session_id`) require a non-empty `title` and snippet `session.title`; message matches extract text by message type via `extractIndexedText()` (user text, completed compaction summary, merged assistant text parts).
5. Message rows are decoded by `decodeWindowRows` without hydrating media blobs, and undecodable rows are skipped; the match `time` uses `time_created`, formatted as `YYYY-MM-DD HH:mm`.

How `makeSnippet` locates matches: `parseSnippetTerms` normalizes the query, splits it into terms (dropping `and/or/not`, deduplicating and sorting by length descending); `normalizeWithOffsets` builds normalized text character by character while recording the original character offset for each normalized character; it first looks for an exact term, then for the prefix after `stemPrefix` strips common English inflections (`ies/ing/ed/es/s/ly/er/est/tion/ment/ness`, handling doubled consonants), and slices `SNIPPET_CONTEXT = 120` characters on each side of the located offset.
:::

## 6. Reading History: Cursor Paging and Message Rendering

:::card around / before / after
- `direction` defaults to `"around"`: with `messageID` it centers on that message and returns `floor((limit - 1) / 2)` before it plus the remaining after it (including the anchor).
- Without `messageID`: `around` and `before` read the newest page, while `after` starts from the oldest page; with an anchor, `before` / `after` exclude the anchor itself.
- `limit` defaults to 7 and maxes at 50; the returned `older` / `newer` are the oldest/newest message IDs on the page, and feeding the cursor back pages without repeats.
- To continue: pass `older` as `messageID` with `direction: "before"`, and `newer` as `messageID` with `direction: "after"`.
:::

:::card Visible message types and full
- Visible types by default: `user`, `assistant`, `compaction`, `shell`, `synthetic`, `skill`; `system` appears only with `full: true`.
- By default tool calls are one-line summaries `name(input summary)` (input capped at 120 chars, with a trailing `→ error` on failure); `full: true` expands them into `{ name, status, input, output, error }`.
- By default `shell` shows only `$ command`; `full: true` appends the complete output; `compaction` shows its summary, failure error, or `(compaction running)`.
:::

:::card Reads rows directly, across compaction boundaries
- `readSession` queries `session_message` by `session_id` and `seq` directly, so it can read messages from before a compaction checkpoint.
- Paging compares `seq` rather than time: `older` uses `seq <` with `ORDER BY seq DESC`, `newer` uses `seq >` with `ORDER BY seq ASC`.
- Decoding one message cannot fail the whole page: when batch decoding fails it retries row by row and skips any row that still fails.
:::

:::detail Read algorithm, errors and output formatting
```text
session = SELECT * FROM session_v2 WHERE id = sessionID
if !session -> SessionNotFoundError
visible = full ? VISIBLE_WITH_SYSTEM : VISIBLE_TYPES
filter  = session_id = sessionID AND type IN visible

pageRows(dir, seq, count):
  where = filter AND (seq ? (dir == older ? seq < : seq >) : true)
  order = dir == older ? seq DESC : seq ASC
  limit = count + 1        // fetch one extra to detect a next page
  return rows

anchor = messageID ? query session_message (same session) : undefined
if messageID && !anchor -> MessageNotFoundError

if anchor && direction == "around":
  beforeCount = floor((limit - 1) / 2)
  afterCount  = limit - 1 - beforeCount
  before = pageRows(older, anchor.seq, beforeCount).slice(0, beforeCount)
  after  = pageRows(newer, anchor.seq, afterCount).slice(0, afterCount)
  rows   = [reverse(before), anchor, after]
  older  = before fetched a (beforeCount+1)th row ? rows[0].id : undefined
  newer  = after fetched an (afterCount+1)th row ? rows.at(-1).id : undefined

if direction == "after":
  rows = pageRows(newer, anchor?.seq, limit).slice(0, limit)
  older = anchor ? (rows[0]?.id ?? anchor.id) : undefined
  newer = more rows exist ? rows.at(-1).id : undefined

else (around/before without anchor, or before with anchor):
  rows = reverse(pageRows(older, anchor?.seq, limit).slice(0, limit))
  older = more rows exist ? rows[0].id : undefined
  newer = anchor ? (rows.at(-1)?.id ?? anchor.id) : undefined
```

Formatting rules (`formatMessage`):

| Message type | Default output | Additional content with `full: true` |
| --- | --- | --- |
| `user` / `synthetic` / `system` / `skill` | `text` | Same (`system` itself is only in the full visible set) |
| `assistant` | Joined `text` content plus a `calls` summary array | Each tool call becomes a `CallDetail` with input, completed output, error, and output on error |
| `compaction` | Completed uses `summary`, failed uses `error.message`, otherwise `"(compaction running)"` | — |
| `shell` | `$ <command>` | `$ <command>\n<output.output>` |

- Default tool-call summaries look like `bash({"command":"..."})`; input uses `JSON.stringify(state.input)` (or the input directly while streaming) and is capped by `cap(..., 120)`; `state.status === "error"` appends ` → error`.
- Error types: `IndexUnavailableError` (index unavailable / query failure), `SessionNotFoundError`, `MessageNotFoundError`; these become tool errors via `ToolFailure` with the original message text.
- The tool description recommends: start with `opencode.session.search({ query })` to find sessions and `messageID`s, then call `opencode.session.read({ sessionID, messageID })` for context, and continue paging with the returned `older` / `newer`.
:::

## 7. Boundaries, Privacy and Troubleshooting

:::card The index is derived data
- The index lives in the same SQLite database and is kept in sync with session history by triggers; deleting a session cascades message deletion and removes the corresponding search entries.
- Turning `sqlite_fts` off does not delete the index or stop trigger maintenance; it only stops the builder from starting and removes the tools from the tool table.
- Rebuilds are triggered by `Version` changes or missing objects, and the index stays queryable during a rebuild (recomputation overwrites existing entries); `ensure` can return `unsupported`, `newer` or `ready`.
:::

:::card Troubleshooting when search finds nothing
- Search needs an existing index whose state is not unavailable: first confirm SQLite supports FTS5 (older environments fall back to the text layout; completely unsupported ones log `session search is not supported`).
- Check filters: default scope is the current project, search includes subagents by default but listing does not, and `directory` uses directory-prefix matching.
- Ordinary multi-word queries default to OR; use double quotes for exact phrases, `*` for prefixes, and `AND`/`OR`/`NOT` for boolean combinations; syntax errors fall back automatically.
:::

:::card Relation to compaction and privacy
- The read tool queries history tables directly, so old messages folded away by compaction remain findable; it only affects tool output to the model and does not re-inject old messages into active context.
- The index contains user messages, assistant text and compaction summaries, but not tool output, reasoning, or system/synthetic/skill/shell bodies; treat it with the same sensitivity as the session database for privacy boundaries.
- In remote/shared scenarios the search scope is decided jointly by `scope`, `projectID`, `sessionID` and `directory`; cross-project search requires an explicit `scope: "all"` or a specific `sessionID`.
:::

:::detail Index in/out, cascades and operational details
| Data | In the index? | Notes |
| --- | --- | --- |
| Session title | Yes (`title` column) | Only non-empty titles; `source_id = session_id` |
| `user` message | Yes (`user_text`) | First 64 KiB of the `text` field |
| Completed `assistant` text | Yes (`assistant_text`) | Merged text parts; tool calls, reasoning and non-text content are not indexed |
| Completed `compaction` summary | Yes (`summary`) | Only `summary` when `status = "completed"` |
| `system` / `synthetic` / `skill` / `shell` | No | Not in `MessageTypes`; `read` can still return them under visible types |
| Tool call inputs, outputs, errors | No | Only in message data/content; `read` with `full` can show them |

- **Cascade deletion**: delete triggers on `session_message` and `session_v2` remove index entries; the `session_part` delete trigger first checks that the parent session still exists to avoid redundant recomputation during a cascade. The unique `source_id` constraint on `session_search_document` guarantees one mapping per source.
- **Write conflicts and concurrency**: writes in `buildChunk` and `ensure` use IMMEDIATE transactions so a deferred read-to-write upgrade does not fail immediately with `SQLITE_BUSY`; the builder retries BUSY/LOCKED once per second.
- **Version upgrades**: if a newer version has already built an index with a higher `Version`, the current version returns `newer` without overwriting it; an older-version index is reset and rebuilt in `ensure`, so queries may hit stale entries during the rebuild and become consistent once it finishes.
- **Boundary with the context module**: the index only serves tool retrieval and does not take part in context assembly, instruction sources or compaction decisions; compaction history remains managed by [Message Projection](open:03-message-projection) and [Summary Compaction](open:09-compaction-summary).
- **Relation to Desktop**: Desktop has its own `opencode-search` full-text/fuzzy search and local message search backed by SQLite FTS5; this chapter covers the server-side `SessionSearch` knowledge base and the `opencode.session.*` tools exposed to the model.
:::

## 8. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/session/search.ts`, `session/search-index.ts`, `session/search-build.ts`, `config/plugin/session-search.ts`, `tool/plugin/session-search.ts`, `packages/schema/src/config/flag.ts`, `packages/server/src/process.ts`
- Tests: `packages/core/test/session-search.test.ts`, `session-search-index.test.ts`, `session-search-build.test.ts`, `tool-session-search.test.ts`, `config/session-search.test.ts`
- Key symbols: `SessionSearch.service` (`search` / `read`), `SessionSearchIndex` (`ensure` / `buildChunk` / `state` / `retry` / `foldText` / `Version` / `MaxText` / `ChunkLimit`), `SessionSearchBuild` (`run` / `start`), `ConfigSessionSearchPlugin`, `SessionSearchTools`
- Source location: `sample/opencode/` (reference tag v2.6.7, commit `adc7011828`)
:::
