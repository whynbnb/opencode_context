---
level: 进阶
minutes: 9
summary: Data at rest, retention and privacy: what lands on disk and where, how long it is kept, what leaves the machine to model Providers/MCP/telemetry, plus export redaction and backup/cleanup guidance.
tags: [Privacy, Data, Retention, Backup, Telemetry, Redaction]
questions:
  - What data does OpenCode write to disk, and in which directories and tables?
  - How long are tool output, logs, Blobs, snapshots and session data kept, and how are they cleaned?
  - What data leaves the machine (model Provider, MCP, WebSearch, OTLP telemetry), and is it on by default?
  - How do I redact data for backup, export and sharing debug output, and what survives deletion?
source: OpenCode v2.6.7 (adc7011828)
---
# Data at Rest and Privacy

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). Directory defaults live in [Environment Variables, Directories and Paths](open:reference-02-env-paths); access-control boundaries in [Trust Boundaries and Access Control](open:security-01-trust-boundaries).
:::

## 1. Where Data Lands

:::card Core database
- `<data>/opencode.db` is a `0600` SQLite database holding session history, messages, Inbox, Jobs, usage/cost, permissions and saved grants, KV, credentials, environment secrets and Blob metadata.
- WAL and `-wal` / `-shm` companions share the directory.
- The database itself is not encrypted; protection relies on directory permissions and the machine account.
:::

:::card Files and caches
- `<config>/` holds `opencode.json(c)`, `AGENTS.md`, agents/commands/skills/plugin definitions and similar.
- `<data>/tool-output/` holds oversized tool output, and `<data>/shell/<project ID>/` holds only Shell tool (non-interactive pipe/subprocess) output captures, both kept 7 days; persistent PTY terminals do not write capture files and keep replay/screen only in daemon memory.
- `<data>/blobs/<sha256>` holds content-addressed objects; `<data>/snapshot/` holds local revert snapshots; `<data>/repos/` holds reference clone caches.
:::

:::card Logs and service state
- `<data>/log/opencode-<channel>.log` is appended by all processes; over 50 MiB it is trimmed hourly keeping about 25 MiB; `--print-logs` mirrors to stderr.
- `<state>/service*.json` (mode `0600`) holds service URL, pid, password and optional remote route.
- `<state>/machine/home-key` is the machine identity key; `<cache>/npm/` and `<cache>/bin/` hold plugin cache and managed binaries.
:::

:::card Identity and unencrypted reminder
- `username` is used as display name and telemetry identity; `timezone` drives schedule display and automation time zones.
- For strong isolation keep `data/` and `state/` on a controlled disk/account so untrusted local users cannot read them.
:::

:::detail Data-at-rest locations table
| Data | Location | Notes |
| --- | --- | --- |
| Sessions, messages, events and projection tables | `<data>/opencode.db` (SQLite, POSIX mode `0600`) | Session history, messages, Inbox, Jobs, usage and cost, permission requests and saved grants, KV, credentials (`credential` table), environment secrets (`env_secret` table when the flag is on), Blob metadata all live in this DB; WAL and `-wal` / `-shm` companions share the directory. |
| Config and Markdown definitions | `<config>/` (default `~/.config/opencode`) | `opencode.json(c)`, `AGENTS.md`, `agents/`, `commands/`, `skills/`, `plugin/` and so on; may contain gateway URLs, `{env:VAR}` references and non-sensitive settings. |
| Full tool output | `<data>/tool-output/` | Full text of oversized tool output (over the default 2000 lines / 50 KiB), named `tool_<id>`, kept for 7 days. |
| Shell output captures | `<data>/shell/<project ID>/` | `sh_*.out` captures for the Shell tool only (non-interactive commands), kept 7 days; persistent PTYs are not included. |
| Content-addressed Blobs | `<data>/blobs/<sha256>` | Media attachments and externalized session objects; `blob_v2` / `blob_ref_v2` tables record size, MIME and references. |
| Revert snapshots | `<data>/snapshot/<project>/<worktree hash>/` | Git snapshot repositories for Undo/Redo, existing only in local environments with `snapshots` enabled. |
| Reference repository cache | `<data>/repos/` | Clone cache for configured `references` local directories/Git repositories. |
| Logs | `<data>/log/opencode-<channel>.log` (default `opencode-local.log`) | Appended by all processes; trimmed hourly over 50 MiB keeping about 25 MiB; `--print-logs` mirrors to stderr. |
| Service discovery and config | `<state>/service*.json` (default `~/.local/state/opencode/`, mode `0600`) | Holds service URL, pid, service password and the random route when remote access is on. |
| Persistent PTY runtime and handoff | `<state>/pty/<uuid>/`, `/tmp/opencode-pty-<uid>/` (or `OPENCODE_PTY_SOCKET_DIR`), `<state>/service.json.pty-handoff` | Daemon registration/lock/socket (dir `0700`, socket `0600`; Windows named-pipe ACL) and the handoff sidecar (0600); persistent terminal replay stays in daemon memory and is not written to `<data>/shell/`. |
| Machine identity key | `<state>/machine/home-key` | Ed25519 private seed; every paired remote machine trusts this key. |
| Plugin npm cache and managed binaries | `<cache>/npm/`, `<cache>/bin/` | Cache of auto-installed plugin packages and OpenCode-managed executables. |

- **`username` config**: used as the display name in conversations and as the telemetry identity (if OTLP export is on); `timezone` drives schedule display and automation time zones.
- **The database is not encrypted**: protection comes from directory permissions and the machine account; for strong isolation keep `data/` and `state/` on a controlled disk/account so untrusted local users cannot read them.
:::

## 2. Retention, Cleanup and Deletion

:::card Automatic cleanup and retention
- Tool output and Shell output each declare `RETENTION = 7 days`, deleted by `FileRetention.cleanup`; the tool-output sweeper runs at startup then hourly.
- Blobs drop references on session delete; unreferenced files are reclaimed by the 5-second `reclaim`; deletion returns `InUseError` while still referenced.
- In-memory completed background jobs keep only the latest 25; durable `job` rows serve restart recovery and settlement, while notification rows are deleted after settlement.
:::

:::card Snapshots and logs
- Snapshots live in the snapshot Git directory under data, keyed by project/worktree; turning `snapshots` off only stops new captures, it does not delete existing snapshots.
- Logs are one shared file trimmed in place: over 50 MiB keeps about 25 MiB of tail; no daily rotation and the whole log file is not deleted automatically.
:::

:::card Session history and revert
- Session history does not expire automatically; `opencode session delete <id>` removes a session and its child sessions.
- `revert.commit` deletes messages with `seq >= boundary`, inbox rows and related instruction notices.
- Compaction only switches the active window and does not delete full history.
- Enabling `sqlite_fts` stores a session full-text search index (titles, message text and compaction summaries) in the same database; it is as sensitive as session history, and turning the flag off does not delete the index.
:::

:::card Uninstall and service state
- `opencode uninstall` removes only the program and cache (plus shell config and package-manager install), keeping `data/`, `config/`, `state/`, and stops the background service and persistent terminals first.
- `service.json` stays after stop/uninstall; rotating the password revokes paired sessions and media tickets.
:::

:::detail Retention, cleanup and deletion table
| Data | Retention / cleanup |
| --- | --- |
| Tool output and Shell output | Each declares `RETENTION = 7 days`, deleted by `FileRetention.cleanup`; the tool-output sweeper runs once at startup then hourly for expired files. |
| Blobs | `SessionBlob.releaseSession` drops references on session delete; unreferenced files are reclaimed by the periodic `reclaim` (5-second interval); deletion returns `InUseError` while messages/inbox still reference them. |
| Background jobs | In memory only the latest 25 completed jobs are kept; durable `job` rows serve restart recovery and settlement, and notification rows are deleted after settlement. |
| Snapshots | Stored in the snapshot Git directory under data, keyed by project/worktree; turning `snapshots` off only stops new captures and does not delete existing snapshots. |
| Logs | One shared file trimmed in place: over 50 MiB keeps about 25 MiB of tail (line-aligned); not rotated per day and the whole log file is not deleted automatically. |
| Session history | Does not expire automatically; `opencode session delete <id>` removes a session and its child sessions; `revert.commit` deletes messages with `seq >= boundary`, inbox rows and related instruction notices; compaction only switches the active window and does not delete full history. When `sqlite_fts` is on, the FTS5 derived index and document table also live in this database and update with session changes; turning the flag off does not delete them (see [Session Full-Text Search](open:session-04-session-search)). |
| Cache and uninstall | `opencode uninstall` removes only the program and cache (plus shell config and package-manager install) and **keeps `data/`, `config/`, `state/`**; it stops the background service and persistent terminals first. |
| Service state | `service.json` stays after stop/uninstall (uninstall stops the service but keeps the state directory); rotating the password revokes paired sessions and media tickets. |
:::

## 3. Data Sent to External Services

:::card Model Providers
- Each Step sends the assembled system prompt, instruction sources, tool definitions, message history, tool results and media attachments to the chosen Provider.
- Native compaction checkpoints also contain provider-generated state.
- Choosing a Provider/gateway means entrusting it with that context; use a controlled gateway or local model for sensitive contexts.
:::

:::card MCP and search/fetch
- Tool call arguments go to the matching local or remote MCP server; returned results, resources and instructions enter the context.
- Local MCP servers are local child processes running as your user; remote servers communicate over the network and may use OAuth credentials.
- WebSearch / WebFetch requests go to the configured search provider or target URL; `websearch.use` can restrict providers.
:::

:::card Model catalog and telemetry
- Refreshes from models.dev by default (TTL 5 minutes, cached in KV, old data kept on failure); avoid egress with `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH=1`.
- OTLP telemetry is off by default and exports logs/traces only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; init failure falls back to local logging.
:::

:::card Session sharing and remote pairing
- The `share` field remains in schema, but 2.6.x core no longer consumes it (sharing was removed), so sessions are not auto-uploaded.
- `pair --remote` exposes the local service to the internet through OpenTunnel, end-to-end encrypted with the server password still required; close it with `experimental.server.pair: deny`.
:::

:::detail External data flow details
- **Model Providers**: each Step sends the assembled system prompt, instruction sources, tool definitions, message history, tool results and media attachments from [Request Anatomy](open:02-request-assembly) to the chosen Provider; native compaction checkpoints also contain provider-generated state. Choosing a Provider/gateway means entrusting it with that context; use a controlled gateway or local model for sensitive contexts.
- **MCP servers**: tool call arguments go to the matching local or remote MCP server; tool results, resources and instructions returned by MCP enter the context. Local MCP servers are local child processes running as your user; remote MCP servers communicate over the network and may use OAuth credentials.
- **WebSearch / WebFetch**: search/fetch requests go to the configured search provider or target URL; `websearch.use` policies can restrict available providers.
- **Model catalog**: refreshes from models.dev by default (TTL 5 minutes, cached in KV, old data kept on failure); offline/restricted environments can avoid egress with `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH=1`.
- **OTLP telemetry (off by default)**: logs and traces are exported to the collector only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (`OTEL_EXPORTER_OTLP_HEADERS` for auth headers, `OTEL_RESOURCE_ATTRIBUTES` as resource attributes); otherwise logs stay local. Initialization failure falls back to the local logging layer.
- **Session sharing (`share`)**: the field remains in schema, but 2.6.x core no longer consumes it (session sharing was removed), so sessions are not auto-uploaded to a sharing service.
- **Remote pairing**: `pair --remote` exposes the local service to the internet through OpenTunnel (end-to-end encrypted, server password still required); this explicitly changes the network egress boundary, enable it only when needed and close it with an `experimental.server.pair: deny` policy when required.
:::

## 4. Export, Sharing and Redaction Boundaries

:::card Export commands
- `opencode session export [session]` exports session JSON; `--sanitize` redacts transcript and file data for shareable debugging material.
- `opencode auth export [target]` prints credential JSON including secrets; `auth import` restores it; use only in controlled environments.
- `opencode debug config` masks fields and credential URLs as `***` and masks all `headers` values, but review before sharing.
:::

:::card Environment secrets and logs
- With `env_secrets` on, secrets are write-only and APIs return summaries; injected into Shell and tool environments at runtime; secret values in output become `[REDACTED:<NAME>]`.
- Logs may contain error messages, tool call summaries, paths and event metadata; `debug heap-dump` is a memory snapshot that may contain sessions and credentials; treat both as sensitive.
:::

:::card Session export and Provider boundary
- Local summaries are portable, but provider-specific assistant state replays only with the same model and credential.
- Exported session JSON still contains full messages and tool results; `--sanitize` and review before sharing.
:::

:::detail Export and redaction details
- **`opencode session export [session]`**: exports session JSON; adding `--sanitize` redacts transcript and file data for shareable debugging material.
- **`opencode auth export [target]`**: **prints credential JSON including secrets**; `auth import` restores it; use only in controlled environments and never paste it into tickets or chats.
- **`opencode debug config`**: redacts by field name (api_key / secret / password / token / authorization / cookie / credential / private_key) and credential-bearing URLs to `***`; every value under `headers` is masked; it still reflects effective config, so review before sharing.
- **Environment secret redaction**: with the `env_secrets` flag on, secrets are write-only, APIs return summaries only; at runtime they are injected into Shell and tool environments, and secret values appearing in output (length ≥6 and base64 / base64url / JSON-escaped / URL-encoded variants) are replaced with `[REDACTED:<NAME>]`.
- **Logs and debug output**: log files may contain error messages, tool call summaries, paths and event metadata; `opencode debug heap-dump` is a service process memory snapshot that may contain sessions and credentials; treat both as sensitive files.
- **Session export and Provider boundary**: local summaries are portable, but provider-specific assistant state replays only with the same model and credential; exported session JSON still contains full messages and tool results, so `--sanitize` and review before sharing.
:::

## 5. Backup, Migration and Cleanup Guidance

:::card Backup
- To keep sessions and config, back up `<config>/` and `<data>/opencode.db` (stop the service first, or back up `-wal`, `-shm` together).
- Back up `<data>/blobs/` and `<data>/snapshot/` if needed.
- `<state>/service*.json` and `<state>/machine/home-key` are local identity/runtime state — keep them if needed and treat them as secrets.
:::

:::card Moving to another machine
- Copy config and the database to restore local summaries and settings.
- Provider credentials inside the database move with it; transfer encrypted and verify target disk permissions.
- After moving the machine identity key, existing remote machines still trust the same home; guard it as a secret.
:::

:::card Selective cleanup
- Delete a session with `opencode session delete <id>` (with child sessions); unreferenced Blobs disappear within the 5-second reclaim cycle.
- Remove credentials with `opencode auth logout` / `opencode mcp logout` / `auth switch`.
- Clear all local data: stop the service, delete `<data>/` and `<cache>/`, keep `<config>/` if wanted; deleting `<state>/` loses discovery and machine identity.
- Close the remote surface: `opencode service set remote false`, rotate the password, revoke paired devices, or lock off with `experimental.server.pair: deny`.
:::

:::card Ongoing hardening
- Keep `data/` and `state/` readable only by the current user.
- Periodically clean unneeded session exports and heap snapshots.
- Make sure `OTEL_EXPORTER_OTLP_ENDPOINT` is not set accidentally.
:::

:::detail Backup, migration and cleanup details
- **Backup**: to keep sessions and config, back up `<config>/` and `<data>/opencode.db` (stop the service first so WAL is merged or back up `-wal`, `-shm` together), plus `<data>/blobs/` and `<data>/snapshot/` if needed; `<state>/service*.json` and `<state>/machine/home-key` are local identity/runtime state — keep them if needed and treat them as secrets.
- **Moving to another machine**: copy config and the database to restore local summaries and settings; Provider credentials inside the database move with it, so transfer encrypted and verify target disk permissions; after moving the machine identity key existing remote machines still trust the same home, but guard it as a secret.
- **Selective cleanup**:
  - Delete a session: `opencode session delete <id>` (with child sessions); unreferenced Blobs disappear within the 5-second reclaim cycle.
  - Remove credentials: `opencode auth logout` / `opencode mcp logout` / `auth switch`; old credentials in the database are removed with the credential or integration.
  - Clear all local data: stop the service (`opencode service stop`), then delete `<data>/` (database, logs, Blobs, tool output, snapshots) and `<cache>/`; keep `<config>/` if you want config; deleting `<state>/` loses service discovery and machine identity.
  - Close the remote surface: `opencode service set remote false` (or remove remote config), rotate the password, revoke paired devices, and optionally lock it off with `experimental.server.pair: deny`.
- **Ongoing hardening**: keep `data/` and `state/` user-readable only; periodically clean unneeded session exports and heap snapshots; make sure `OTEL_EXPORTER_OTLP_ENDPOINT` is not set accidentally.
:::

## 6. Source Index

:::detail Source locations
- Paths and retention: `packages/util/src/global.ts`, `packages/cli/src/database-path.ts`, `packages/core/src/tool-output.ts`, `packages/core/src/shell.ts`, `packages/core/src/file-retention.ts`, `packages/core/src/blob-store.ts`, `packages/core/src/snapshot.ts`, `packages/util/src/observability/logging.ts`
- Database and sessions: `packages/core/src/database/*`, `packages/core/src/session/projector.ts`, `packages/core/src/session/blob.ts`, `packages/core/src/session/revert.ts`, `packages/core/src/kv.ts`
- Credentials, secrets and export: `packages/core/src/credential.ts`, `packages/core/src/env-secret.ts`, `packages/core/src/env-secret/redact.ts`, `packages/cli/src/commands/handlers/auth/*`, `packages/cli/src/commands/handlers/session/*`, `packages/cli/src/commands/handlers/debug/*`
- Network egress and telemetry: `packages/util/src/observability/otlp.ts`, `packages/core/src/models-dev/*`, `packages/server/src/remote-access.ts`, `packages/cli/src/services/remote-tunnel.ts`
:::
