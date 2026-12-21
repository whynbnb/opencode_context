---
level: 进阶
minutes: 10
summary: CLI command and flag reference: root global flags, the full command map, flags for frequent subcommands and exit behaviour.
tags: [CLI, Commands, Flags, Reference]
questions:
  - Which global flags and shortcut aliases does the root opencode command support?
  - What are the common flags of run, serve, mini, stats, api, debug and other subcommands?
  - Which behaviours affect exit codes, logs or persistent terminal cleanup?
source: OpenCode v2.6.7 (adc7011828)
---
# CLI Command Reference

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). Commands are defined in `packages/cli/src/commands/commands.ts`; exit handling lives in `packages/cli/src/index.ts` and `packages/cli/src/run/noninteractive.ts`.
:::

## 1. Root Command and Global Flags

:::card Launch and directory
- Without a subcommand it launches the TUI client.
- It accepts one optional positional `[directory]` argument for the working directory.
:::

:::card Resume and prompt
- `-c` / `--continue` continues the last session.
- `-s` / `--session <id>` continues a given session, creating it if missing.
- `-p` / `--prompt <text>` starts with a prompt already filled in.
:::

:::card Global connection and permissions
- `--standalone` spawns a private child process `serve --stdio --port 0` (random Basic password + stdin lease); `--server <url|host>` connects to a given server.
- `--auto` auto-approves permissions not explicitly denied (hidden aliases such as `--yolo`).
- `--print-logs` also writes logs to stderr.
:::

:::card Aliases and discovery
- `update` is an alias of `upgrade`; `login` is a hidden alias of `auth login`.
- Without `--server`, the CLI discovers or launches the background service via `service.json` in the state directory.
- `--standalone` spawns a private `opencode serve --stdio --port 0` child process and shares no background service (not in-process).
:::

:::detail Root command flags and notes
Without a subcommand it launches the TUI client; it accepts one directory argument plus these flags:

| Argument / flag | Description |
| --- | --- |
| `[directory]` | Working directory to start OpenCode in (optional positional argument). |
| `-c`, `--continue` | Continue the last session. |
| `-s`, `--session <id>` | Continue a given session ID, creating it if it does not exist. |
| `-p`, `--prompt <text>` | Start with a prompt already filled in. |
| `--standalone` | Spawn a private `serve --stdio --port 0` child process instead of the background service (global flag on most subcommands). |
| `--server <url\|host>` | Connect to the given server URL instead of the auto-discovered background service (global flag). |
| `--auto` | Auto-approve permissions that are not explicitly denied (global flag; hidden aliases `--yolo`, `--dangerously-skip-permissions`). |
| `--print-logs` | Also write logs to stderr (global flag; server logs require `--standalone`). |

- **Aliases**: `update` is an alias of `upgrade`; `login` is a hidden alias of `auth login`.
- **Service discovery**: without `--server`, the CLI finds or launches the background service through `service.json` in the state directory; `--standalone` spawns a private `serve` child process whose lifecycle is bound by the stdin pipe and shares no background service. Discovery and auth details live in [Auth and Local Service Discovery](open:server-01-http-api-events-sdk). `--server` defaults to `http://` for loopback and `https://` for other bare hosts, with a 5s health check classifying auth/transport/incompatible errors.
:::

## 2. Command Map

:::card Sessions and runs
- `run`, `mini`, `models`, `stats`, `reload` and `session` management commands.
- Cover non-interactive execution, minimal UI, model listing, usage stats and config reload.
:::

:::card Service and pairing
- `serve` starts the HTTP server; `service` manages the background service and its settings.
- `pair` prints one-time pairing links.
:::

:::card Accounts and integrations
- `auth` manages integration credentials; `mcp` manages MCP servers.
- `plugin` manages plugin packages; `machine` manages remote machines.
:::

:::card Debug and interop
- `api` calls the server by OpenAPI id; `debug` provides diagnostic tools.
- `acp` is the Agent Client Protocol server (`--login` only runs the login flow); see [ACP Server](open:server-04-acp); `upgrade` and `uninstall` handle installs.
:::

:::detail Full command map
| Category | Subcommands | Description |
| --- | --- | --- |
| Sessions and runs | `run`, `mini`, `models`, `stats`, `reload`, `session list / delete / export / import` | Non-interactive execution, minimal interactive UI, model listing, usage statistics, config reload and session management. |
| Service and pairing | `serve`, `service start / restart / status / stop / get / set / unset`, `pair` | Start the HTTP server, manage the background service and its settings (such as the password), print one-time pairing links. |
| Accounts and integrations | `auth list / login / logout / export / import / switch`, `mcp list / add / auth / logout`, `plugin list / add / check / update / remove`, `machine add / list / remove / update` | Manage integration credentials, MCP servers, plugin packages and remote machines. |
| Debug and interop | `api`, `debug agents / config / heap-dump / paths`, [acp](open:server-04-acp), `upgrade`, `uninstall` | Call the server by OpenAPI id, debugging and troubleshooting tools, Agent Client Protocol server, upgrade and uninstall. |
:::

## 3. Frequent Subcommands and Flags

:::card Run and minimal UI
- `run`: non-interactive execution with session resume, model, agent, JSON format and file flags.
- On exit `run` cancels the persistent shell jobs it started.
- `mini`: minimal interactive UI with replay and replay limit (default 200).
:::

:::card Server and stats
- `serve`: starts the v2 API and web server, with host, port, CORS, background service and stdio flags.
- `stats`: shareable usage statistics filterable by day/year/project/model/tool and JSON output.
:::

:::card API and debug
- `api` calls the running service by operation id or `METHOD path`, with data, headers and params.
- `debug` provides `agents`, `config`, `heap-dump` and `paths` diagnostic subcommands.
:::

:::card Auth and extension management
- `auth` supports multiple sign-in methods, export/import and switching; `mcp` manages server connections.
- `plugin` manages npm/Git plugin packages; `machine` manages remote machine joining and upgrades.
:::

:::card Sessions, service and upgrades
- `pair` pairs local/remote services; `session` exports and imports sessions.
- `service` manages the background service; `upgrade` upgrades versions; `uninstall` removes the program but keeps data.
:::

:::detail Full list of frequent subcommand flags
- **`opencode run [message...]`**: send one message and run to completion (non-interactive, scriptable). Flags: `-c/--continue`, `-s/--session <id>`, `--fork`, `-w/--worktree [name]`, `-m/--model provider/model#variant`, `--agent <id>`, `--format default|json`, `-f/--file <path>` (up to 100), `--title <text>`, `--archived`, `--thinking`, `--auto`. On exit it cancels the persistent shell jobs started by this run (quietly since v2.6.4).
- **`opencode mini`**: minimal interactive interface. Flags: `-c/--continue`, `-s/--session <id>`, `--fork`, `--replay` / `--no-replay`, `--replay-limit <n>` (default 200), `-m/--model`, `--agent`, `-p/--prompt`.
- **`opencode serve`**: start the v2 API and web server. Flags: `--hostname <host>`, `--port <port>` (0–65535), `--cors <origin>` (repeatable), `--service` (background service mode), `--stdio`.
- **`opencode stats`**: shareable usage statistics. Flags: `--days <n>` (0 means today), `--year <yyyy>`, `--all`, `--project <id or .>`, `--models`, `--tools`, `--cost`, `--full`, `--limit <n>` (default 5), `--json`.
- **`opencode api <operationId | METHOD path>`**: make a request to the running server. `-d/--data <body>`, `-H/--header <name:value>` (up to 100), `--param <key=value>` (path or query parameter); also accepts `--server` / `--standalone`.
- **`opencode debug`**: `agents`, `config` (list config sources and effective entries), `heap-dump [--directory <dir>]` (defaults to the log directory), `paths [db|home|data|config|cache|state|tmp|bin|log|repos]`.
- **`opencode auth login [target]`**: connect an integration. Flags: `--method <id>`, `--answer key=value` (repeatable); `auth export [target]` prints JSON including secrets, `auth import [file]` imports from a file or stdin; `auth list [--format default|json]`.
- **`opencode mcp`**: `add <name> [--url <url>] [--header k=v] [--env k=v] [--global] [-- <command...>]`, `list`, `auth [name]`, `logout <name>`.
- **`opencode plugin`**: `list [--builtin]`, `add <package>` (npm or Git package written to global config), `check [target]`, `update [target]`, `remove <package>`.
- **`opencode machine`**: `add <name> [--url <url>] [--replace]` (prints a one-time join string), `list`, `remove <name>`, `update [name] [--all] [--to <version>] [--force] [--wait]`.
- **`opencode pair`**: `--url <url>`, `--remote` (pair through the OpenTunnel remote address and expose the server), `-y/--yes` (non-interactive confirmation of first-time remote exposure).
- **`opencode session`**: `list [-n/--max-count <n>] [--format table|json]`, `delete <sessionID>`, `export [session] [--sanitize]`, `import <file-or-url> [--directory <dir>]`.
- **`opencode service`**: `start`, `restart`, `status`, `stop`, `get [key] [name]`, `set <key> <value> [env-value]`, `unset <key> [name]`; sensitive values such as the password can be stored in service config.
- **`opencode upgrade [target] [-m/--method <method>]`**: upgrade to the latest or a specific version (with or without a leading `v`). **`opencode uninstall [--dry-run] [-f/--force]`**: uninstall the program while keeping session data, configuration and state.
:::

## 4. Exit and Signal Behaviour

:::card run exit code
- Decided by this prompt's outcome: 0 on success, 1 on failure or abort.
- On failure the error goes to stderr or via `--format json`.
- If the prompt is not promoted or no result is recorded, an `unknown` error is reported.
:::

:::card Signals and cleanup
- On a termination signal (e.g. SIGINT → 130) with the service terminated, the final status becomes 143.
- Commands report failures via `process.exitCode` without dropping unflushed pipe output.
- Before `run` ends it cancels the persistent shell jobs it started quietly.
:::

:::card Logs
- Startup failure reasons are written to stderr for the background service launcher to capture.
- `--print-logs` or `OPENCODE_PRINT_LOGS=1` also sends regular logs to stderr.
:::

:::detail Exit codes, signals and cleanup notes
- **`run`'s exit code comes from this prompt's outcome**: it reads the first durable message (or idle marker) recording the turn's result — 0 on success; on failure or abort it sets `process.exitCode = 1` and reports the error on stderr or via `--format json`; if the prompt was not promoted or no result was recorded, an `unknown` error is reported.
- **Interrupts and signals**: when the CLI entry receives a termination signal (e.g. SIGINT mapping to 130) and the service has terminated, the final exit status becomes 143; normally commands report failures through `process.exitCode`, and queued pipe output is flushed before exiting.
- **Persistent shell cleanup**: when `opencode run` ends it calls `stopPersistentShells()` to cancel the persistent shell jobs started by this run quietly, avoiding leftover background terminals.
- **Logs**: startup failure reasons are written to stderr so the background service (`serve --service`) launcher can capture them; add `--print-logs` or `OPENCODE_PRINT_LOGS=1` to send regular logs to stderr too.
:::

## 5. Source Index

:::detail Source locations
- Command and flag definitions: `packages/cli/src/commands/commands.ts`, `packages/cli/src/commands/handlers/*`
- Framework and global flags: `packages/cli/src/framework/spec.ts`, `packages/cli/src/framework/runtime.ts`, `packages/cli/src/framework/flag.ts`
- Run and exit: `packages/cli/src/index.ts`, `packages/cli/src/run/noninteractive.ts`, `packages/cli/src/services/server-connection.ts`
- Service and database paths: `packages/cli/src/services/updater.ts`, `packages/cli/src/database-path.ts`, `packages/cli/src/env.ts`
:::
