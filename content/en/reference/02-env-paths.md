---
level: 进阶
minutes: 10
summary: Quick reference for environment variables, config files and directories: XDG paths, data/state/cache/log locations, config discovery sources and OPENCODE_* switches.
tags: [Environment variables, Paths, Config, Directories, Logs]
questions:
  - Where do config, data, state, cache and logs live by default, and how are they overridden?
  - In what order are config files discovered, and where do managed system sources and project overlays sit?
  - Which OPENCODE_* environment variables are for users, and which are set by OpenCode itself?
  - What are the background service's service.json, database file and log files called, and where are they?
source: OpenCode v2.6.7 (adc7011828)
---
# Environment Variables, Directories and Paths

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). Path defaults come from `packages/util/src/global-roots.ts` and `util/global.ts`, database naming from `packages/cli/src/database-path.ts`, and config discovery from `packages/core/src/config/discovery.ts`.
:::

## 1. Directories and Paths

:::card XDG directory conventions
- With a HOME it uses the XDG roots, otherwise the system temp directory.
- Every subdirectory is suffixed with `opencode`.
- `config`, `data`, `state` and `cache` roots can each be replaced via their env var.
:::

:::card Key directories
- `config`: global config and Markdown definitions; `OPENCODE_CONFIG_DIR` replaces it.
- `data`: persistent data such as database, logs, Blobs, snapshots, shell and tool output.
- `state`: the service discovery file `service.json` and leases/locks.
- `cache`: caches, managed binaries and the auto-installed plugin cache.
:::

:::card Database and self-check
- The default database is `<data>/opencode.db`; `OPENCODE_DB` overrides it or selects `:memory:`.
- `latest` / `dev` / `beta` / `next` / `prod` use `opencode.db`; other channels get a `-<channel>` suffix.
- `opencode debug paths` prints all paths; on POSIX the database is tightened to `0600`.
:::

:::detail Path table and notes
OpenCode's global directories follow XDG conventions: when a HOME is available it uses the XDG roots, otherwise it falls back to the system temp directory; every subdirectory is suffixed with `opencode`.

| Name | Default location | Notes and overrides |
| --- | --- | --- |
| `home` | `$HOME` (`os.homedir()`) | Overridable with `OPENCODE_TEST_HOME` for isolated test environments. |
| `config` | `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode` | Global config and Markdown definition directory; `OPENCODE_CONFIG_DIR` replaces it entirely. |
| `data` | `$XDG_DATA_HOME/opencode`, else `~/.local/share/opencode` | Persistent data: database, logs, Blobs, snapshots, shell and tool output. |
| `state` | `$XDG_STATE_HOME/opencode`, else `~/.local/state/opencode` | Service discovery `service.json`, leases/locks, and the persistent PTY daemon runtime directory `pty/<uuid>/` (`service.json`/`service.lock`) plus the `.pty-handoff` sidecar. |
| `cache` | `$XDG_CACHE_HOME/opencode`, else `~/.cache/opencode` | Cache data; `bin/` holds managed binaries, `npm/` caches auto-installed plugins. |
| `tmp` | `opencode` inside the system temp directory (e.g. `/tmp/opencode`) | Runtime temporary files, created and resolved to a real path at startup. |
| `log` | `<data>/log` | Directory of the shared log file, see §4. |
| `bin` | `<cache>/bin` | Executables managed by OpenCode. |
| `repos` | `<data>/repos` | Local clone cache for `references` repositories. |
| Database `db` | `<data>/opencode.db` (`OPENCODE_DB` overrides with a file path or `:memory:`) | `latest` / `dev` / `beta` / `next` / `prod` channels use `opencode.db`, other channels use `opencode-<channel>.db`; `OPENCODE_DISABLE_CHANNEL_DB=1` or `true` forces `opencode.db`. |

- **Fixed subdirectories under data**: `tool-output/` (full text of oversized tool output), `shell/` (shell output captures), `blobs/` (content-addressed Blobs), `snapshot/<project>/<worktree hash>/` (Git directory of revert snapshots), `log/`. Retention and cleanup for each are covered in [Background Jobs, Revert and Data Retention](open:session-02-jobs-revert-retention) and [Tool Output and Media](open:07-limits-media-tools).
- **Self-check command**: `opencode debug paths` prints every path; `opencode debug paths db` prints one (`db` / `home` / `data` / `config` / `cache` / `state` / `tmp` / `bin` / `log` / `repos`).
- **Database file permissions**: on POSIX the database file is tightened to owner-only read/write (`0600`) when opened; most state lives in this SQLite file.
:::

## 2. Config File and Directory Discovery

:::card Config layering order
- Low to high: system directory → global config → explicit file → project config → project overlay → inline config.
- Managed system policy loads last with the system directory, highest precedence, and evaluates first.
- Compatibility directories (`.claude`, `.agents`) are scanned and can be disabled separately.
:::

:::card Explicit and project config
- `OPENCODE_CONFIG` points to an explicit file merged between global and project config.
- Project config walks up looking for `.opencode/opencode.json(c)` and `opencode.json(c)`.
- `OPENCODE_DISABLE_PROJECT_CONFIG=1` disables project config.
:::

:::card Subdirectories and substitution
- `.opencode/agent(s)/`, `command(s)/`, `skills/<name>/SKILL.md`, `plugin(s)/` are scanned and hot-reloaded.
- JSONC supports comments, trailing commas and `{env:VAR}` / `{file:path}` substitution.
- A missing `{env:VAR}` silently becomes an empty string without error.
:::

:::detail Config source table and notes
Config sources layer from lower to higher precedence (full merging, variable substitution and hot-reload rules live in [Config System](open:extend-01-config)):

| Source | Location / trigger | Notes |
| --- | --- | --- |
| System config directory | Linux `/etc/opencode`; macOS `/Library/Application Support/opencode`; Windows `C:\ProgramData\opencode` (on the system drive); overridable via `options.system` | Platform-level config deployed by administrators. |
| Managed system policy | macOS managed preferences `ai.opencode.managed.plist` (looked up by user and machine paths); Windows registry value `Config` under `HKLM\SOFTWARE\Policies\opencode` | Loaded last together with the system directory, highest precedence; policies are split off and evaluated first. |
| Global config directory | `<config>/opencode.json` or `opencode.jsonc` (default `~/.config/opencode/`) | User-level config plus the Markdown definitions directory (agent / command / skill / plugin). |
| Explicit config file | File pointed to by `OPENCODE_CONFIG` | Participates between global and project config in the merge. |
| Project config | `.opencode/opencode.json(c)` and upward-discovered `opencode.json(c)` walking up from the working directory; set `OPENCODE_DISABLE_PROJECT_CONFIG=1` (or `OPENCODE_CONFIG_PROJECT_DISABLE`) to disable project config | Applies to the project and its subdirectories. |
| Project overlay | `<config>/project/<project ID>/opencode.json(c)` | Personal overlay for a project inside the global config directory, ranked above the project's own `.opencode`. |
| Inline config | Environment variable `OPENCODE_CONFIG_CONTENT` (JSONC text) | Supplies a config document without writing a file. |
| Compatibility directories | Global `~/.claude`, `~/.agents` and `.claude`, `.agents`, `.opencode` in project ancestors | Compatible with Claude Code / Agents conventions; `OPENCODE_DISABLE_CLAUDE_CODE`, `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`, `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` disable scanning respectively; `options.claude: false` only disables `.claude`. |

- **Common subdirectories**: `.opencode/agent(s)/`, `.opencode/command(s)/`, `.opencode/skills/<name>/SKILL.md` and `.opencode/plugin(s)/` are scanned by their own watchers and hot-reloaded; JSONC supports comments, trailing commas and `{env:VAR}` / `{file:path}` variable substitution.
- **Variable substitution fails silently**: a missing `{env:VAR}` becomes an empty string; see the troubleshooting table in [Configuration Recipes](open:config-02-examples).
:::

## 3. Environment Variable Reference

:::card Config and paths
- `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT` and `OPENCODE_CONFIG_DIR` control config sources.
- `OPENCODE_DISABLE_PROJECT_CONFIG` / `OPENCODE_CONFIG_PROJECT_DISABLE` ignore project config.
- `OPENCODE_FLAGS` overrides flags comma-separated: `key` on, `-key` off, `all` on.
:::

:::card Database and logs
- `OPENCODE_DB` overrides the database path or `:memory:`; `OPENCODE_DISABLE_CHANNEL_DB` forces `opencode.db`.
- `OPENCODE_LOG_LEVEL` defaults to `INFO`; `OPENCODE_PRINT_LOGS=1` also writes stderr.
- `OPENCODE_FILEWATCHER_DISABLE` / `OPENCODE_DISABLE_FILEWATCHER` disable the file watcher.
:::

:::card Models and catalog
- `OPENCODE_DISABLE_FREE_MODELS` disables the free-model fallback when signed out.
- `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH` control the model catalog.
- `OPENCODE_DISABLE_FFF` disables the FFF file search backend.
:::

:::card Compatibility and service auth
- `OPENCODE_DISABLE_CLAUDE_CODE*` disables `.claude` compatibility scanning.
- `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` set the service password; `OPENCODE_API_KEY` is for OpenCode's own provider.
- `OPENCODE_DISABLE_AUTOUPDATE` disables automatic update checks.
:::

:::card Automatically set variables
- `OPENCODE_TERMINAL` and `OPENCODE_SESSION_ID` are injected by OpenCode; no manual setup needed.
- `OPENCODE_PTY_HANDOFF` is an internal protocol field; do not set it.
- `OPENCODE_CLIENT` labels the client name and rarely needs setting.
:::

:::detail Full environment variable table
| Variable | Purpose | Notes |
| --- | --- | --- |
| `OPENCODE_CONFIG` | Points to one explicit config file path | Participates in config layering. |
| `OPENCODE_CONFIG_CONTENT` | Supplies JSONC config text directly | Handy for containers and temporary overrides. |
| `OPENCODE_CONFIG_DIR` | Overrides the global config root (default `~/.config/opencode`) | Both server startup and client path resolution use the same override. |
| `OPENCODE_DISABLE_PROJECT_CONFIG` / `OPENCODE_CONFIG_PROJECT_DISABLE` | Ignore project-level config | Either truthy value takes effect. |
| `OPENCODE_DB` | Overrides the SQLite database filename or path; `:memory:` for an in-memory database | Resolved relative to the data directory. |
| `OPENCODE_DISABLE_CHANNEL_DB` | `1` or `true` forces `opencode.db` | Ignores the channel suffix. |
| `OPENCODE_TEST_HOME` | Overrides `home` (and test path roots) | Used for test isolation. |
| `XDG_CONFIG_HOME` / `XDG_DATA_HOME` / `XDG_STATE_HOME` / `XDG_CACHE_HOME` | Override the respective XDG root | Fall back to `~/.config`, `~/.local/share`, `~/.local/state`, `~/.cache`. |
| `OPENCODE_FLAGS` | Comma-separated flag overrides: `key` on, `-key` off, `all` enables everything except opt-in-only flags | Takes precedence over config; see [Flags](open:extend-01-config). |
| `OPENCODE_LOG_LEVEL` | Log level: `DEBUG` / `INFO` / `WARN` / `ERROR` | Defaults to `INFO`. |
| `OPENCODE_PRINT_LOGS` | `1` also writes logs to stderr | CLI flag `--print-logs`; background service logs need `--standalone` to be visible. |
| `OPENCODE_CLIENT` | Client name label | For example the `acp` subcommand sets `acp`; rarely needs setting manually. |
| `OPENCODE_TERMINAL` | Set to `1` automatically by OpenCode in spawned Shell / PTY child processes | Marks processes running inside an OpenCode terminal; no need to set it. |
| `OPENCODE_SESSION_ID` | Automatically injected with the current session ID for Shell tool execution | Read-only environment; cannot be used as an Env Secret name. |
| `OPENCODE_DISABLE_FREE_MODELS` | `1` / `true` keeps free models out of the default list when signed out | See [Providers and Model Resolution](open:model-01-providers-models-auth). |
| `OPENCODE_DISABLE_AUTOUPDATE` | `1` / `true` disables automatic update checks | `opencode upgrade` still works manually. |
| `OPENCODE_FILEWATCHER_DISABLE` / `OPENCODE_DISABLE_FILEWATCHER` | Disables the file watcher | Shared by the `--standalone` server process and TUI. |
| `OPENCODE_DISABLE_CLAUDE_CODE`, `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`, `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` | Disable config, skill or prompt scanning of `.claude` compatibility directories | Config `options.claude: false` also works. |
| `OPENCODE_DISABLE_FFF` | Disables the FFF file search backend | Disabled when truthy. |
| `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH` | Point at a local catalog file, a custom catalog URL, or forbid fetching from models.dev | See [Providers and Model Resolution](open:model-01-providers-models-auth). |
| `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` | Service password used when connecting to an explicit `--server`, running manually or running standalone | The latter is the legacy name; the local service password can also be stored in `service.json` via `opencode service set password`. |
| `OPENCODE_API_KEY` | API key for OpenCode's own provider | Other providers declare their env var names via their integration/catalog; config can also use `{env:VAR}`. |
| `OPENCODE_PTY_HANDOFF` | Carries persistent PTY handoff information when the CLI restarts the service process | Internal protocol field; do not set it manually; the server reads and deletes it at startup, with a 120s ticket window. |
| `OPENCODE_PTY_BIN` / `OPENCODE_PTY_SOCKET_DIR` / `OPENCODE_NODE_PTY_PATH` | Path to the `opencode-pty` daemon binary / Unix socket directory (absolute, no `..`) / Node node-pty module path | See [PTY and Persistent Terminals](open:server-03-pty). |
:::

## 4. Service Discovery, Logs and Retention

:::card Discovery file
- Lives in the state directory: `latest` / `dev` / `beta` / `next` use `service.json`, others use `service-<channel>.json`.
- Holds `{ id, version, url, pid, password? }` so clients discover, launch or restart the service.
- Defaults to `~/.local/state/opencode/service.json`, overridable via `XDG_STATE_HOME`.
:::

:::card Log location and output
- Logs live in `<data>/log/`; the local channel writes `opencode-<channel>.log` (default `opencode-local.log`), others write `opencode.log`.
- Over 50 MiB it is trimmed hourly to about 25 MiB on a line boundary.
- File only by default; `--print-logs` or `OPENCODE_PRINT_LOGS=1` also writes stderr.
:::

:::card Data retention
- Tool output and shell output are kept for 7 days.
- Unreferenced Blobs are reclaimed by the periodic collector.
- Reference clones live in `<data>/repos`; heap snapshots default to the log directory.
:::

:::detail Service discovery, logs and retention notes
- **Service discovery file**: in the state directory; `latest` / `dev` / `beta` / `next` channels use `service.json`, other channels use `service-<channel>.json`; defaults to `~/.local/state/opencode/service.json`, overridable via `XDG_STATE_HOME`. It contains `{ id, version, url, pid, password? }`, used by clients to discover, launch or restart the background service.
- **Log location**: `<data>/log/`. The local channel writes `opencode-<channel>.log` (default `opencode-local.log`); non-local channels write `opencode.log`. All opencode processes append to the shared file; once it exceeds 50 MiB an hourly trim drops the head and keeps roughly 25 MiB, rounded to a line boundary.
- **Log output**: file only by default; `--print-logs` or `OPENCODE_PRINT_LOGS=1` also writes to stderr; `OPENCODE_LOG_LEVEL=DEBUG` raises verbosity. `opencode debug heap-dump` writes heap snapshots to the log directory by default.
- **Data retention**: tool output and shell output are kept for 7 days; unreferenced Blobs are reclaimed by the periodic collector; sessions and database migration live in [Events and Projection](open:session-01-event-store); reference repository clones live in `<data>/repos`.
:::

## 5. Source Index

:::detail Source locations
- Directories and paths: `packages/util/src/global-roots.ts`, `packages/util/src/global.ts`, `packages/cli/src/database-path.ts`
- Config discovery and env vars: `packages/core/src/config/discovery.ts`, `packages/core/src/config.ts`, `packages/cli/src/server-process.ts`, `packages/cli/src/env.ts`
- Logging: `packages/util/src/observability/logging.ts`, `packages/util/src/observability.ts`
- Data subdirectories: `packages/core/src/tool-output.ts`, `packages/core/src/blob-store.ts`, `packages/core/src/snapshot.ts`, `packages/core/src/shell.ts`
- Service discovery: `packages/client/src/service.ts`, `packages/client/src/service-probe.ts`
:::
