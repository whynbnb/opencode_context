---
level: beginner
minutes: 6
summary: CLI and background service, TUI/Desktop, remote machines, automation, and background capabilities.
tags: [CLI, TUI, Desktop, automation, Machine]
questions:
  - What happens behind the scenes when you start opencode in a terminal?
  - What is the relationship between TUI and Desktop, and how is each implemented?
  - What can automation (scheduled/event-triggered) do?
  - How do remote machines, worktrees, and persistent terminals work?
source: OpenCode v2.6.7 (adc7011828)
---
# Clients, Automation, and Runtime Forms

:::detail Scope and source
> Corresponding source: `packages/cli/src/{index,commands/commands}.ts`, `cli/src/commands/handlers/*`, `packages/tui/src/{app.tsx,index.tsx,feature-plugins/*}`, `packages/desktop/ARCHITECTURE.md`, `packages/core/src/{automation,machine,worktree,pty,persistent-pty,push}.ts`, `packages/schema/src/automation.ts`

By default, OpenCode 2.x places its capabilities in a **local background service** (`opencode serve --service`), and the terminal interface, desktop app, scripts, and automation are all just clients connected to it. This split lets the same session be observed and operated simultaneously by TUI, Desktop, and HTTP clients, and provides a unified entry point for automation and remote machines.
:::

## 1. CLI: A Scriptable Entry Point

:::card Global entry and flags
- The root command takes a directory, continue/session/prompt arguments, and enters the TUI client by default.
- `--standalone` spawns a private child process `serve --stdio --port 0` (random Basic password + stdin lease); `--server` connects to a specified server (loopback defaults to http, other hosts to https).
- `--auto` automatically approves permissions not explicitly denied.
:::

:::card Subcommand groups
- Service: `serve` and `service` management (secrets such as passwords are redacted).
- Session and model: `run`, `mini`, `models`, `stats`, `session`, etc.
- Auth and integration: `auth`, `pair`, `mcp`, `plugin`, `machine`.
- Debug and interop: `api`, [acp (ACP protocol server)](open:server-04-acp), `debug`, `upgrade`, `uninstall`.
:::

:::card On-demand loading
- Commands dynamically import handlers via `Runtime.handlers`, so startup only loads modules needed by the current command.
- Service discovery and launch logic live in the client and CLI service config modules.
:::

:::detail Global flags, subcommand table, and dynamic import
The root `opencode` command can take a directory, `-c/--continue`, `-s/--session`, `-p/--prompt` to directly continue a session or send a prompt, and enters the TUI client by default; global flags include:

- `--standalone`: spawns a private child process `opencode serve --stdio --port 0`, writes a random 32-byte Basic password and uses the stdin pipe as a lease (does not connect to the background service, and is not an in-process service);
- `--server <url|host>`: connect to the specified server instead of the auto-discovered background service;
- `--auto`: automatically approve permissions that have not been explicitly denied (hidden aliases `--yolo` / `--dangerously-skip-permissions`).

Subcommands cover the full surface of operations and integration:

| Category | Commands |
| --- | --- |
| Service | `serve` (including `--service` background mode), `service start/restart/status/stop/get/set/unset` (secrets such as passwords use `service set`, and are redacted in logs) |
| Session and model | `run` (non-interactive execution), `mini`, `models`, `stats`, `reload`, `session list/delete/export/import` |
| Auth and integration | `auth list/login/logout/export/import/switch`, `pair`, `mcp list/add/auth/logout`, `plugin list/add/check/update/remove`, `machine add/list/remove/update` |
| Debug and interop | `api` (call the service by OpenAPI operation ID or `METHOD path`), [acp (run as an Agent Client Protocol server)](open:server-04-acp), `debug agents/config/heap-dump/paths`, `upgrade`, `uninstall` |

CLI commands dynamically import specific handlers on demand via `Runtime.handlers`, so the startup path only loads modules needed for the current command; the discovery/launch logic for `service.json` lives in `packages/client/src/service*.ts` and `cli/src/services/service-config.ts` (see [HTTP API, Event Streams, and SDK](open:server-01-http-api-events-sdk)).
:::

## 2. TUI and Desktop

:::card TUI
- A Solid app based on `@opentui/solid` that connects to the server with `@opencode/client`; routes are home, session and plugin.
- Supports feature plugins, slots, theme tokens and keybindings; commands such as `/undo`, `/redo`, `/compact` ultimately turn into Core/HTTP calls.
- Full architecture: [TUI Architecture](open:server-05-tui).
:::

:::card Desktop
- An independent Rust/Rune workspace containing the native desktop app, a WebGPU browser version, and the Windows installer bootstrap.
- Organized into four layers by progressive disclosure: plugins, features, crates, apps; discovers the local service via `service.json` and supports multiple servers and remote machines.
- Full architecture: [Desktop Architecture](open:server-06-desktop).
:::

:::detail TUI and Desktop implementation
- **TUI** (`packages/tui`): a Solid app based on `@opentui/solid` that connects to the server with `@opencode/client`; routes are `home`, `session` and `plugin`, and the `feature-plugins` directory hosts feature plugins for home / prompt / sidebar / system as well as storybook test entries (enabled only with `OPENCODE_STORY`); it supports feature plugins, slots, theme tokens, keybindings and optimistic updates. Commands such as `/undo`, `/redo`, `/compact` in the TUI ultimately turn into Core/HTTP calls (for example, `/undo` calls `revert.stage` and waits for idle). See [TUI Architecture](open:server-05-tui).
- **Desktop** (`packages/desktop`, OpenCode Rune): an independent Rust/Rune workspace containing the native desktop app, a WebGPU browser version, and the Windows installer bootstrap. It is organized into four layers by "progressive disclosure": `plugins/` (built-in Psychoscript JS plugins, hot-reloadable), `features/` (mutually independent Rust feature crates such as composer-input, files, history, inbox, mcp, review, settings, subagents, terminal-surface, workspace-tools…), `crates/` (kernel/UI foundation, storage, session timeline `session-view`, terminal, HTTP/SSE client `opencode-kit`, plugin runtime and contracts), and `apps/` (desktop / web / installer and other hosts). It discovers the local service via `service.json` and supports multiple servers and remote machines. See [Desktop Architecture](open:server-06-desktop).
:::

## 3. Remote Machines and Workspaces

:::card Machine
- Abstracts another paired computer as a `Machine` with encrypted transport, multiplexing, and a worker protocol.
- Tool paths like `gpu:/work/train.py` resolve and execute on the remote machine.
- The `machine` tool handles port forwarding, and remote path case rules feed permission evaluation.
:::

:::card Workspace and Worktree
- The `workspace` table records remote/workspace bindings.
- The `worktree` service creates managed Git worktrees for projects, enabling multiple isolated branch sessions.
:::

:::card PTY and Push
- Ordinary PTY is a Location-scoped in-memory terminal service: about 2 MiB of output per terminal (JS string units) and the 25 most recent exits; each reconnect requests a fresh 60s one-time ticket.
- Persistent PTY is managed by the machine-level `opencode-pty` daemon (2 MiB byte replay, controller/observer); only an explicit handoff (120s window) can carry terminals across a server restart.
- `push` sends notifications after the plugin hook edits or drops them, and cleans up after they are handled; see [PTY and Persistent Terminals](open:server-03-pty) for details.
:::

:::detail Remote machines, Workspace/Worktree, PTY, and Push
- **Machine** (`packages/core/src/machine/*`, `machines` flag): abstracts another paired computer as a `Machine`, providing encrypted transport (Noise / X25519 handshake, Iroh binding), multiplexing, and a worker protocol; tool paths can be written as `gpu:/work/train.py` to resolve and execute on the remote machine, and the `machine` tool handles port forwarding. HTTP endpoints such as `machine.file.*` / `machine.link` / `machine.update` are exposed to clients; permission evaluation incorporates the remote machine's path case rules into `Permission.evaluateOptions` (see [Shell and Permission Engine](open:tools-02-shell-permissions)).
- **Workspace / Worktree**: the `workspace` table records remote/workspace bindings; the `worktree` service creates managed Git worktrees for projects (`Worktree.Service` validates the source directory, target directory, and policy, and records them in the `worktree` table), letting one project run multiple isolated branch sessions at once.
- **PTY and persistent terminals**: `pty` is a Location-scoped in-memory terminal service (each connection asks for a 60s one-time `ticket`, `/api/pty` + WebSocket, about 2 MiB JS string output buffer and 25 retained exits); `persistent-pty` is managed by the standalone Rust daemon `opencode-pty` (`/api/experimental/persistent-pty/*`, 2 MiB byte replay, controller/observer, `takeover` and 20s keepalive), and only an explicit handoff (`.pty-handoff` sidecar / `OPENCODE_PTY_HANDOFF`, 120s ticket window) lets a new server take over running terminals; when `command` is omitted, the configured shell is resolved for the session's Location (falling back to the `$SHELL` chain on failure, since v2.6.3); when `opencode run` exits it cancels the **persistent shell jobs** it started with `quiet` (not persistent PTYs, v2.6.4). See [PTY and Persistent Terminals](open:server-03-pty) for responsibilities, tickets, daemon protocol and the Shell-tool boundary.
- **Push**: the `push` module supports sending notifications to phones and other devices (the `push` plugin hook can edit or drop notifications before sending); `PushWatcher` starts with the server and subscribes to bus events (form creation, permission requests, session delivery, etc.), and on each event sends it after passing through the `push.send` hook for editing or dropping, and clears notifications when a permission is answered, a form is handled, or a session is archived/deleted.
:::

## 4. Automation

:::card Triggers and scheduling
- Supports one-shot, periodic, cron, and MCP event triggers; `automations: false` disables automation entirely.
- A KV Leader lease ensures only one scheduling instance at a time.
- Supports pause/resume/manual runs; missed and expired runs record their states.
:::

:::card Three action types
- prompt: delivers to an existing session, or spawns a subsession per run that does not report to the parent.
- code: restricted Code Mode script with no model calls, no fetch, and a 32 KB output limit.
- shell: directly runs a fixed command without going through a model.
:::

:::card Permission and timeout constraints
- `timeout` applies only to code / shell actions; a timeout stops the run and records it as `failed`.
- Static `tools.<path>(...)` calls in a script are permission-checked once at automation creation.
- Automation runs in an unattended context, where `ask` permissions must be resolved by `Unattended` rules.
:::

:::detail Automation type definition, scheduling, actions, and permissions
`packages/core/src/automation.ts` + `packages/schema/src/automation.ts` let projects automatically execute actions on a schedule or on events; setting `automations: false` disables this entirely (enabled by default).

```ts
type Info = {
  id: "aut_…"
  name: string
  projectID / directory
  trigger:
    | { type: "at", at: string, tz?: string }         // one-shot: instant / local time / "in 10 minutes"
    | { type: "every", every: string, tz?: string }   // periodic: "1 hour"
    | { type: "cron", cron: string, tz?: string }     // cron expression
    | { type: "event", server, event, args? }         // event pushed by a connected MCP server
  action:
    | { type: "prompt", prompt, to: Target }          // send to an existing session, or spawn a subagent subsession (to can be omitted in creation input, defaulting to the creator)
    | { type: "code", code, args? }                   // restricted Code Mode script (no model calls, no fetch)
    | { type: "shell", command }                      // fixed shell command
  status: "active" | "paused" | "done"
  nextDueAt?, runCount, lastRunAt?, lastOutcome?: "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"
  timeout?, state?: Json, expires?
}
```

- **Triggers and scheduling**: the `Automation` service uses `LeaderLease` (a KV lease) to ensure only one service instance schedules at a time; supports `pause` / `resume` / `run` manual triggers; runs that are due but missed are recorded as `late`/`skipped`, and expiration as `expired`.
- **Prompt action**: `to.session` delivers the prompt to the specified session; `to.subagent` creates a subsession on each run, with the ID determined by `runSessionID(id, run) = ses_<automationID>_<run>` (retries reuse the same subsession), and such run sessions (`isRunSession`, prefix `ses_aut_`) do not report back to or wake the parent session when they complete.
- **Code action**: executes a script in a restricted Code Mode runtime (no models, no `fetch`, 32 KB output limit); `tools.<path>(...)` calls written statically in the script are permission-checked once at automation creation time (running in unattended mode, see [Shell and Permission Engine](open:tools-02-shell-permissions)); the script receives `{ state, now, runs, args }` (plus `event` for event triggers) and may return a new `state`, `done: true`, and at most one `send` (sending a message to the creating session, or spawning a subagent that does not report back).
- **Shell action**: runs a fixed command directly without going through a model; `timeout` applies only to code / shell actions, and a timeout stops the run and records it as `failed`.
- **Scheduling and permissions**: automation runs in an unattended context, where `ask`-type permission requests must be resolved by `Unattended` rules or else they are denied outright (see the permissions chapter). Automation also migrates `project_id` when a project moves (see the `Worktree.Event.Resolved` handling in event projection).
:::

## 5. The Client Path of a Request

:::card Request path and layered diagnosis
- TUI/Desktop/CLI connect over HTTP to a local or remote background service; the Core service graph lives inside the service.
- `run`/`api`/SDK use the same HTTP API and `/api/event`; automation calls directly inside the server.
- Diagnose by layer: client → protocol/auth → Core.
:::

:::detail Client path of a request
```text
User
  ├─ TUI / Desktop / CLI ──HTTP──▶ opencode serve (local or remote background service)
  │                                  └─ Core service graph (Session / Agent / Tool / Provider / …)
  ├─ opencode run / api / SDK ─────▶ the same HTTP API and /api/event event stream
  └─ Automation (scheduled/event) ─▶ calls Session / Code Mode / Shell directly inside the server
```

Therefore, when troubleshooting, you can locate issues layer by layer along this chain: for client issues look at TUI/Desktop or the HTTP client; for protocol and authentication issues look at `server/` and `protocol/`; session, tool, model, and context issues all live in Core — corresponding to the chapters of this page and other modules.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/cli/src/{index,commands/commands}.ts`, `cli/src/commands/handlers/*`, `packages/tui/src/{app.tsx,index.tsx,feature-plugins/*}`, `packages/desktop/ARCHITECTURE.md`, `packages/core/src/{automation,machine,worktree,pty,persistent-pty,push}.ts`, `packages/schema/src/automation.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
