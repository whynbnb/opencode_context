---
level: 进阶
minutes: 10
summary: CLI command and flag reference: root global flags, the full command map, flags for frequent subcommands and exit behaviour.
tags: [CLI, Commands, Flags, Reference]
questions:
  - Which global flags and shortcut aliases does the root opencode command support?
  - What are the common flags of run, serve, mini, stats, api, debug and other subcommands?
  - Which behaviours affect exit codes, logs or persistent terminal cleanup?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# CLI Command Reference

> Reference source: OpenCode v2.6.4 (`a448ad5c1c`). Commands are defined in `packages/cli/src/commands/commands.ts`; exit handling lives in `packages/cli/src/index.ts` and `packages/cli/src/run/noninteractive.ts`.

## 1. Root Command and Global Flags

Without a subcommand it launches the TUI client; it accepts one directory argument plus these flags:

| Argument / flag | Description |
| --- | --- |
| `[directory]` | Working directory to start OpenCode in (optional positional argument). |
| `-c`, `--continue` | Continue the last session. |
| `-s`, `--session <id>` | Continue a given session ID, creating it if it does not exist. |
| `-p`, `--prompt <text>` | Start with a prompt already filled in. |
| `--standalone` | Run with a private server inside this process instead of the background service (global flag on most subcommands). |
| `--server <url\|host>` | Connect to the given server URL instead of the auto-discovered background service (global flag). |
| `--auto` | Auto-approve permissions that are not explicitly denied (global flag; hidden aliases `--yolo`, `--dangerously-skip-permissions`). |
| `--print-logs` | Also write logs to stderr (global flag; server logs require `--standalone`). |

- **Aliases**: `update` is an alias of `upgrade`; `login` is a hidden alias of `auth login`.
- **Service discovery**: without `--server`, the CLI finds or launches the background service through `service.json` in the state directory; `--standalone` runs entirely in-process and does not share the background service. Discovery and auth details live in [Auth and Local Service Discovery](open:server-01-http-api-events-sdk).

## 2. Command Map

| Category | Subcommands | Description |
| --- | --- | --- |
| Sessions and runs | `run`, `mini`, `models`, `stats`, `reload`, `session list / delete / export / import` | Non-interactive execution, minimal interactive UI, model listing, usage statistics, config reload and session management. |
| Service and pairing | `serve`, `service start / restart / status / stop / get / set / unset`, `pair` | Start the HTTP server, manage the background service and its settings (such as the password), print one-time pairing links. |
| Accounts and integrations | `auth list / login / logout / export / import / switch`, `mcp list / add / auth / logout`, `plugin list / add / check / update / remove`, `machine add / list / remove / update` | Manage integration credentials, MCP servers, plugin packages and remote machines. |
| Debug and interop | `api`, `debug agents / config / heap-dump / paths`, `acp`, `upgrade`, `uninstall` | Call the server by OpenAPI id, debugging and troubleshooting tools, Agent Client Protocol server, upgrade and uninstall. |

## 3. Frequent Subcommands and Flags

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

## 4. Exit and Signal Behaviour

- **`run`'s exit code comes from this prompt's outcome**: it reads the first durable message (or idle marker) recording the turn's result — 0 on success; on failure or abort it sets `process.exitCode = 1` and reports the error on stderr or via `--format json`; if the prompt was not promoted or no result was recorded, an `unknown` error is reported.
- **Interrupts and signals**: when the CLI entry receives a termination signal (e.g. SIGINT mapping to 130) and the service has terminated, the final exit status becomes 143; normally commands report failures through `process.exitCode`, and queued pipe output is flushed before exiting.
- **Persistent shell cleanup**: when `opencode run` ends it calls `stopPersistentShells()` to cancel the persistent shell jobs started by this run quietly, avoiding leftover background terminals.
- **Logs**: startup failure reasons are written to stderr so the background service (`serve --service`) launcher can capture them; add `--print-logs` or `OPENCODE_PRINT_LOGS=1` to send regular logs to stderr too.

## 5. Source Index

- Command and flag definitions: `packages/cli/src/commands/commands.ts`, `packages/cli/src/commands/handlers/*`
- Framework and global flags: `packages/cli/src/framework/spec.ts`, `packages/cli/src/framework/runtime.ts`, `packages/cli/src/framework/flag.ts`
- Run and exit: `packages/cli/src/index.ts`, `packages/cli/src/run/noninteractive.ts`, `packages/cli/src/services/server-connection.ts`
- Service and database paths: `packages/cli/src/services/updater.ts`, `packages/cli/src/database-path.ts`, `packages/cli/src/env.ts`
