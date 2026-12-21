---
level: advanced
minutes: 12
summary: The TUI is a standalone SolidJS + OpenTUI client process: three service connection modes, a 30+ Provider runtime tree, home/session/plugin routes and session tabs, Server-driven event sync and optimistic updates, the plugin Slot system, and terminal/editor integration.
tags: [TUI, Solid, OpenTUI, client, plugin]
questions:
  - How does the TUI choose between the background service, a standalone child process, or --server at startup, and what are their lifecycles?
  - How are the Provider tree, routes, session tabs, and responsive layout organized?
  - How does the data layer sync sessions via SSE and optimistic updates, and which placeholder interactions does it support?
  - How are TUI plugins, Slots, built-in feature plugins, and Server plugins distinguished and combined?
source: OpenCode v2.6.7 (adc7011828)
---
# TUI Architecture: A Solid + OpenTUI Terminal Client

:::detail Scope and source
> Corresponding source: `packages/cli/src/commands/{commands.ts,handlers/default.ts}`, `packages/cli/src/services/{server-connection.ts,standalone.ts,update-preflight.tsx}`, `packages/cli/src/session-target.ts`, `packages/tui/src/{index.tsx,app.tsx,runtime.tsx}`, `packages/tui/src/context/*`, `packages/tui/src/component/*`, `packages/tui/src/routes/*`, `packages/tui/src/feature-plugins/*`, `packages/tui/src/plugin/*`, `packages/tui/src/config/*`, `packages/client/src/solid/{connection.ts,data.ts,pty.ts}`, `packages/plugin/src/tui/context.ts`

The TUI is a standalone **SolidJS + OpenTUI terminal client process**: the CLI's `default` handler resolves the service connection and then dynamically imports `run()` from `@opencode/tui`; the TUI itself accesses the service only through the `@opencode/client` HTTP/SSE interface and never directly holds the Core service graph. This chapter covers its startup, Provider tree, routes and tabs, keybindings, data sync, interaction flows, plugin Slots, terminal/editor integration, and performance boundaries.
:::

## 1. Positioning, Entry Point, and Startup Path

:::card The TUI is a service client, not a kernel
- A SolidJS + OpenTUI (`@opentui/solid` + `@opentui/core`) app; all business state is read and written through the `@opencode/client` HTTP/SSE API.
- Commands like `/undo`, `/redo`, and `/compact` all ultimately turn into calls to server APIs; state and history are managed uniformly by Core/the server.
- Single-endpoint client: one process connects to only one service; multi-server switching lives on the Desktop/Rust side, and the TUI connects separately via multiple processes or different `--server` values.
:::

:::card Three service connection modes
- **Default background service**: `ServerConnection.resolve` discovers/starts/replaces `opencode serve --service`; on version mismatch there is an `UpdatePreflight` transition screen.
- **`--standalone`**: spawns a separate child process `opencode serve --stdio --port 0`, with a random 32-byte Basic password + stdin pipe lease; it is **not an in-process service**.
- **`--server <url|host>`**: explicitly connects to a local or remote service; loopback defaults to `http://`, other bare hosts default to `https://`; 5-second health check, version mismatch only warns and does not take over the service lifecycle.
:::

:::card Startup and shutdown lifecycle
- `default` handler: handle directory argument → `UpdatePreflight` → `ServerConnection.resolve({ mismatch: "replace" })` → resolve whether `--session` continues or starts new → start 10-minute update check → dynamically import TUI and `run()`.
- `run()`: read and resolve config → `api.file.list` / `api.location.get` determine Location → create renderer/clipboard/exit latch → render Provider tree → wait for `destroy` and print epilogue.
- Startup overlays: `StartupLoading` (shown after >500ms, held until 3000ms), `Reconnecting` (shown after 5s connecting / 1s reconnecting), `MigrationOverlay` (polls v1 migration status every second, retrying transient errors up to 30 times).
:::

:::detail CLI startup chain, connection modes, and renderer details
- **Root command arguments** (`commands.ts`): optional `directory` (`process.chdir()` if it exists and is a directory), `-c/--continue`, `-s/--session <id>`, `-p/--prompt <text>`, global `--standalone`, `--server <url|host>`, `--auto` (hidden aliases `--yolo` / `--dangerously-skip-permissions`), `--print-logs`; `--server` and `--standalone` are mutually exclusive. The TUI's `Args` in `packages/tui/src/context/args.tsx` also supports `model` / `agent` / `fork`, but the v2.6.7 root CLI `default` handler only forwards `continue`, `sessionID`, `newSessionID`, `prompt`, `auto`, and the root command spec has no `--fork/--model/--agent` (those are on the `run`/`mini` subcommands).
- **`default.ts` order**: handle directory and `chdir` → create `UpdatePreflight` → `ServerConnection.resolve({ server, standalone, mismatch: "replace", onStart })` → `findSession()` determines whether `--session` is an existing session (`args.sessionID`) or a new one with that ID (`args.newSessionID`) → background update check every 10 minutes and connect `Updater`/`Config`/`Npm` → dynamic `import("@opencode/tui")` → `run({ app, server, args, config, updater, packages, environment, terminalHandoff, log })`; `terminalHandoff: () => preflight.finish()` lets the TUI reuse preflight's renderer, and `handoff.complete()` runs after the first frame.
- **Comparison of the three connection modes**:

| Mode | Resolution location | Actual behavior | TUI-side characteristics |
| --- | --- | --- | --- |
| Default background service | `server-connection.ts` | `Service.ensure()` discovers/starts/replaces `opencode serve --service`; `mismatch: "replace"`; version mismatch goes through `UpdatePreflight` | `local=true`; has `service.reconnect/restart`; no remote flag |
| `--standalone` (or `service.json.disabled=true`) | `standalone.ts` | `ChildProcess.make(selfCommand(), ["serve","--stdio","--port","0"])`; random 32-byte base64url password written to `OPENCODE_PASSWORD`; stdin pipe serves as ownership lease (exit on EOF); first line of stdout is `{url}` | `local=true`; no `service`/`restart`; no cross-restart management |
| `--server <url\|host>` | `server-connection.ts` | `inferServerURL()`: only loopback uses `http://`, other hosts default to `https://`; adds Basic auth when `OPENCODE_PASSWORD` is present; `server.info()` 5s health check; version mismatch only warns | `local=false`; no `service`; `storageKey = sha256(origin+path)` (unless a registered service matches); does not pass terminal env vars; `updater.remote=true` |

- **TUI startup `run()` details** (`app.tsx`): first `Config.Service.get()` then `Config.resolve(..., { terminalSuspend: process.platform !== "win32" })`; first `api.file.list({ location: { directory: process.cwd() } })` to get Location, falling back to `api.location.get()` on failure; `localPluginDirectories(process.cwd(), global.config)` resolves local plugin directories; `mediaDirectory = path.join(global.cache, "media")`; if `input.server.service` exists, wraps `reconnect` (re-runs `Service.ensure()` and rebuilds client) and `restart`; creates renderer/clipboard/exit latch/finalizers and handles `SIGHUP`; after the renderer's `destroy` waits out, outputs errors and epilogue.
- **Renderer configuration**: `externalOutputMode: "passthrough"`, `targetFps: 60`, `exitOnCtrlC: false`, `useKittyKeyboard: {}`, `autoFocus: false`, `openConsoleOnError: false`, `useMouse: config.mouse` (default true), `environment` sets `{ TMPDIR }` when `XDG_RUNTIME_DIR` exists; under `OPENCODE_DRIVE`, uses `Drive` from `@opencode/simulation/frontend` instead of the real renderer. Terminal title is controlled by `config.terminal.title ?? true`: home is `OpenCode`, session is filtered via `isFallbackTitle` and truncated to at most 40 chars as `OC | ...`, plugin route is `OC | <name>`. `useTerminalDimensions()` shares a single resize listener per renderer.
- **Overlays and handoff**: `StartupLoading` shows only after not ready for >500ms and stays until at least 3000ms after `ready`, with text switching as plugins/sessions load and wrap up (`OPENCODE_FAST_BOOT` can skip it); `Reconnecting` displays as a full-screen translucent overlay (`zIndex=10000`), with text `Restarting service…` when `restart` exists, otherwise `Connection lost…`; `MigrationOverlay` polls `client.api.experimental.migration.v1.status()` at a default 1-second interval, retries `Transport`/5xx transient errors up to 30 times, shows progress when `running`, and toasts on `error`; `UpdatePreflight` is the CLI-side split-footer three-stage transition page (`Keeping your session safe` → `Starting the new background service` → `Loading OpenCode`).
- Related chapters: [Clients, Automation, and Runtime Forms](open:server-02-clients-automation-runtime), [HTTP API, Event Streams, and SDK](open:server-01-http-api-events-sdk), [Desktop Architecture](open:server-06-desktop).
:::

## 2. Runtime Skeleton and Provider Tree

:::card The Provider chain is the dependency and lifecycle order
- `app.tsx` nests 30+ Providers: the outer layer is logging/exit/paths/storage/lifecycle/platform environment, the middle layer is client/data/location/permission/tabs/terminals, and the inner layer is theme/local selection/dialog/toast/panel/media/plugins.
- Outer Providers establish connections and persistent state first, and inner Providers subscribe to them; the plugin Provider sits innermost, wrapping the app root and global Slots.
:::

:::card Core state layers
- `ClientProvider` holds the connection, event bus, API, `persistentPty`, media cache, and `restart`; `DataProvider` uses `createData()` from `@opencode/client/solid` to build the reactive projection store.
- `LocationProvider` manages the current directory/workspace target; `SessionTabsProvider` manages tabs, unread, and attention; `SessionTerminalsProvider` manages per-session terminals; `LocalProvider` manages Agent/model/variant selection plus recent/favorites.
- `ConfigProvider` handles TUI config hot reload and write-back; `ThemeProvider` handles themes and terminal palette; `PromptStash/History/Frecency` handle drafts, history, and recent access.
:::

:::card Storage and startup environment switches
- Persistent storage lives at `<state>/<channel>/tui/<key>[-<serverKey>].json`, synced across multiple TUI instances using file locks + atomic writes + directory watch (50ms coalescing); memory store exists only within the process.
- Common keys: `layout`, `tabs`, `session-terminal-selection`, `system-theme`, `update-notifications`, `go-upsell`, `plugin.<id>.<key>`; local model's `model.json` / `session.json` live in `<state>`.
- Environment switches: `OPENCODE_STORY` opens the Storybook route, `OPENCODE_ROUTE` specifies the initial route as JSON, `OPENCODE_FAST_BOOT` skips the initial loading overlay.
:::

:::detail Provider responsibilities, storage mechanism, and defaults
| Provider | File (`packages/tui/src/`) | Responsibilities/state |
| --- | --- | --- |
| `LogProvider` / `ExitProvider` / `EpilogueProvider` | `context/log.tsx`, `context/exit.tsx`, `context/epilogue.tsx` | Structured logging; exit callbacks; post-exit session/version hints |
| `TuiApp/TuiPaths/TuiLifecycle/TuiTerminalEnvironment/TuiStartup` | `context/runtime.tsx` | App name/version/channel/highlights; `cwd/home/state/worktree`; initial route and fast boot; platform/terminal environment; finalizer registration |
| `StorageProvider` | `context/storage.tsx` | JSON persistent store + memory store; file locks, atomic writes, directory watch hot sync |
| `ClipboardProvider` / `ArgsProvider` | `context/clipboard.tsx`, `context/args.tsx` | System clipboard read/write; startup arguments and one-shot `takePrompt()` / `takeNewSessionID()` |
| `ConfigProvider` / `Keymap.Provider` / `ToastProvider` | `config/index.tsx`, `context/keymap.tsx`, `ui/toast.tsx` | Config hot reload and `update()` write-back; OpenTUI keymap instance, layers and mode stack; toast queue |
| `RouteProvider` / `ClientProvider` / `PermissionProvider` | `context/route.tsx`, `context/client.tsx`, `context/permission.tsx` | home/session/plugin routes; API/events/connection/persistentPty/media/restart; permission mode (`args.auto` → `autoaccept`, otherwise `config.session.permissions`) |
| `DataProvider` / `LocationProvider` | `context/data.tsx`, `context/location.tsx` | `createData()` wrapper, `session.title.generate()`, `location.sync()`; current Location ref/current/error/`set()` |
| `SessionTabsProvider` / `SessionTerminalsProvider` | `context/session-tabs.tsx`, `context/session-terminals.tsx` | Tab list/current/recently closed/unread/attention/busy/persistence; persistent terminal capability, per-session terminal list and selection, input buffering |
| `ThemeProvider` / `ClientMcp` / `LocalProvider` | `context/theme.tsx`, `context/client-mcp.tsx`, `context/local.tsx` | Theme/mode/lock/palette/syntax; registers `tui` client MCP with the server; Agent/model/variant and pinned quick slots |
| `PromptStash/History/Frecency/PromptRef` | `prompt/*`, `context/prompt.tsx` | Draft stash, history, frecency, current composer ref |
| `DialogProvider` / `EditorContextProvider` / `AttentionProvider` | `ui/dialog.tsx`, `context/editor.ts`, `context/attention.tsx` | Dialog stack; editor connection and selection mention; notifications/sound and focus detection |
| `UpdateNotificationProvider` / `PanelProvider` / `MediaProvider` / `PluginProvider` | `context/update-notification.tsx`, `context/panel.tsx`, `context/media.tsx`, `plugin/context.tsx` | Client/server update notifications; right-side plugin panel; media cache/viewer/PiP; plugin discovery/activation/hot reload/route/slot |

- **Storage details**: `store(key, { initial, perServer, key })` on each change re-reads the disk draft within a file lock → applies the mutation → atomically writes → reconciles to the Solid store; it also watches the directory, reloading after 50ms coalescing to sync multiple TUI instances. `memory(key, { initial })` is shared within the process, survives hot reload, is lost on exit, and can hold non-JSON values. The lock directory is `<state>/<channel>/locks/`.
- **Key defaults/switches** (after `config` resolution): `mouse=true`, `leader=ctrl+x` (timeout 2000ms), `attention.notifications=false` / `sound=false` / `volume=0.4`, `tabs.mode=auto` / `scope=cwd` / `layout=horizontal`, `session.sidebar=auto`, `session.new_location=launch`, `session.permissions=prompt`, `session.tps=true`, `terminal.copy` is `select` on non-Windows / `manual` on Windows; Windows forces `terminal.suspend=false` and adds `ctrl+z` to `input.undo`.
- **Initial route overrides** (`context/route.tsx`): `OPENCODE_STORY` → `{ type: "plugin", id: "opencode.storybook", name: "storybook", data: { story? } }`; `OPENCODE_ROUTE` → the `JSON.parse`d route.
- Related chapters: [Plugin Extensions and MCP](open:extend-02-plugins-mcp), [Session Event Stream](open:session-01-event-store).
:::

## 3. Routes, Layout, and Session Tabs

:::card Three routes and page frames
- The only route types are `home`, `session`, `plugin`: home shows the Logo, update hints, Prompt, `home.footer` slot, and global form overlay; session renders `SessionFrame` keyed by `sessionID`; plugin routes are registered by the plugin router and crash-isolated with `PluginBoundary`.
- `SessionFrame` puts the session main timeline on the left/top and displays on the right by priority: plugin panel > sidebar > selected terminal > sidebar; the sidebar has fixed width `SESSION_SIDEBAR_WIDTH = 42` (`config.session.sidebar` defaults to `auto`).
- Wide-screen check is `dimensions.width - verticalTabsWidth > 120`; the right pane is drag-resizable and persists to `layout.paneWidth` (compatible with legacy `terminalWidth`); fullscreen panels hide tabs and focus the right side.
:::

:::card Session tabs and unread model
- `tabs.mode` is `auto|on|off` (default `auto`, auto-disabled when `HERDR_ENV=1` or `HC_TERMINAL_ID` is detected); `scope` defaults to `cwd` but can be `global`; `layout` defaults to `horizontal` but can be `vertical`; `indicators` defaults to `status` but can be `numbers`.
- Only root sessions are tabs (child sessions map to the root); unread check: `time.idle !== undefined && (time.viewed === undefined || time.idle > time.viewed)`; `outcome === "failed"` marks `error`, otherwise `activity`.
- Attention state is driven by permissions (`permission`), forms (`question`), and busy (running or non-synthetic pending); focusing the current session `session.view` confirms read, with failure backoff `250ms * 2^n` (capped at 5s).
:::

:::card Responsive layout thresholds
- Constants (`ui/layout.ts`): `SESSION_SIDEBAR_WIDTH = 42`, `SESSION_SIDEBAR_MAX_WIDTH = 72`, `SESSION_CONTENT_MIN_WIDTH = 44`, `SESSION_CONTENT_PREFERRED_WIDTH = 64`, `SESSION_PANEL_SPLIT_MIN_WIDTH = 108`, `SESSION_TABS_COMPACT_WIDTH = 5`, `SESSION_TABS_COMPACT_BREAKPOINT = 12`.
- When `width < 44`, Home/Session horizontal padding drops from 2 to 1; Home footer visibility thresholds: overall `height >= 14 && width >= 44`, version/`/mcps` hint `width >= 64`, `/plugins` hint `width >= 80`; Prompt footer progressively drops extras by width.
:::

:::detail Route, tab implementation, layout clamps, and shortcuts
- **Routes** (`context/route.tsx`): `Route = { type: "home"; prompt?; location? } | { type: "session"; sessionID; prompt? } | { type: "plugin"; id; name; data? }`; `navigate()` uses Solid `reconcile`. The `home` route's `--prompt` auto-`submit()`s once after model/agent are ready; a `plugin` route with no matching page shows `PluginRouteMissing` and can return home.
- **Session tabs** (`context/session-tabs.tsx`, `session-tabs-model.ts`, `component/session-tabs*.tsx`): perServer store key `tabs` with structure `{ global, cwd }`, reconcile key `sessionID`; multiple TUIs share tabs through the same JSON file, and deletion/reordering uses `cancelledTabs` to handle races; recently-closed stack max 25, history stack max 100; shortcuts `session.tab.select.1..10` (`<leader>1..0` / `ctrl+1..0`), `next/previous`, `next_unread/previous_unread`, `close` (`<leader>w`), `reopen` (`ctrl+shift+t`). Other tabs prefetch messages/pending/permissions/forms after connecting with a delay `TAB_PREFETCH_DELAY = 300ms`; `createSessionRetention({ keep, limit: 3 })` reclaims non-current tab caches; `createProgramStatus()` calls `renderer.setProgramStatus()` to report root summary and per-session `working/blocked/done/error`.
- **Layout functions**: `sessionTabsFitVertically(total, width=42)` is true when `total >= width + 64`; `clampSessionTabsWidth()` limits to `5..72` while preserving a content minimum of 44; `clampSessionPaneWidth()` preserves equal split and shrinks by minimum width when necessary. Legacy field `terminalWidth` is read for compatibility.
- **Home/session pages**: Home (`routes/home.tsx`) contains Logo, update hints, Prompt, `home.footer` slot, and a `FormPrompt` overlay for global MCP elicitation; the session page (`routes/session/index.tsx`) toggles between timeline and right-side panel/terminal, with the `session.panel` slot hosting plugin panels and dragged width persisted to `layout.paneWidth`.
:::

## 4. Keybindings, Command Palette, Slash, and Dialogs

:::card Commands are everything
- Keybindings, command palette, slash, and shortcut hints share one `KeymapCommand` registry (`id/title/description/group/enabled/bind/palette/slash/suggested/run`).
- Uses `@opentui/keymap`: layers `{ mode, enabled, target, priority, commands, bindings }` + input mode stack (`base/global/composer/modal/autocomplete/menu/form`) + leader (default `ctrl+x`, timeout `leader.timeout` default 2000ms).
- Global shortcut handling skips when an input is focused or an overlay is open; `app.exit` is enabled only when no composer is focused or the composer text is empty.
:::

:::card Slash and command palette
- Command palette shortcut `ctrl+p,ctrl+shift+p,super+k`, aggregating plugin/session commands and settings; typing something like a session ID queries sessions online for jumping; supports pinning `suggested` items to the top and a shortcut footer.
- TUI built-in slash commands (e.g. `/agents`, `/cd`, `/compact`, `/connect`, `/diff`, `/editor`, `/fork`, `/models`, `/new`, `/open`, `/redo`, `/restart`, `/settings`, `/status`, `/terminal`, `/timeline`, `/undo`, `/usage`, `/worktrees`, etc.) are handled directly by the TUI; other same-named commands execute via the server's `session.command`.
- `config.keybinds` can override default bindings per command ID (string/array/object/`false`/`"none"`); `config/v1/keybind.ts` handles v1 keybind name migration.
:::

:::card Dialogs and settings
- `DialogProvider` uniformly manages `replace()` / `clear()` / stack, pushing the `"modal"` keymap mode when opened.
- Main dialogs: model/Agent/variant/session list/Open/Status/Config/Help/Theme/MCP/Usage/Pair/Debug/Highlights/Integration/Update/Rename/ShellOutput/Skill/Stash/Workspaces/Worktree/Fork/Timeline/Export/Question/GoUpsell, etc.; plugins can register their own dialogs.
- The settings dialog (`dialog-config.tsx`) aggregates each settings page and provides an `Experiments` entry; `DialogHelp` suggests using the command palette to see commands reachable in the current context.
:::

:::detail Keybinding system, default bindings, Slash list, and command sequencing
- **Keymap implementation** (`context/keymap.tsx`, `config/keybind.ts`, `config/v1/keybind.ts`): `createDefaultOpenTuiKeymap(renderer)`; alias expansion `enter→return`, `esc→escape`, `pgdown→pagedown`, `pgup→pageup`; `createTextareaBindings()` binds `input.*`; `config.keybinds` overrides support string/array/object/`false`/`"none"`; `app.tsx` uses `appBindingCommands`, `sessionTabBindingCommands`, `pinnedSessionBindingCommands`, `appGlobalBindingCommands` to control which command bindings are active under different conditions; some global/tab bindings pause while the media viewer is open.
- **Default keybinding excerpt**: `leader = ctrl+x`; `command.palette.show = ctrl+p,ctrl+shift+p,super+k`; `app.exit = ctrl+c,ctrl+d,<leader>q`; `session.new = <leader>n`; `session.list = <leader>l`; `open.menu = ctrl+o`; `session.tab.next/previous = ctrl+tab,alt+down / ctrl+shift+tab,alt+up`; `session.tab.next_unread/previous_unread = alt+shift+down / alt+shift+up`; `session.tab.close = <leader>w`; `session.tab.reopen = ctrl+shift+t`; `session.timeline = <leader>g`; `session.find = <leader>f,super+f`; `session.compact = <leader>c`; `session.undo/redo = <leader>u / <leader>r`; `session.export = <leader>x`; `session.rename = ctrl+r`; `session.delete = ctrl+d`; `session.interrupt = escape`; `session.background = ctrl+b`; `session.queued_prompts = <leader>q`; `model.list/agent.list = <leader>m / <leader>a`; `prompt.editor = <leader>e`; `prompt.queue = <leader>return`; `messages.copy = <leader>y`; `session.sidebar.toggle = <leader>b`; `terminal.toggle = <leader>t`; `pane.focus.left/right = <leader>left / <leader>right`; `opencode.status = <leader>s`.
- **Selection and terminal priority**: Selection's key intercept priority is 101, ahead of app bindings and terminal raw forwarding; the terminal pane's key intercept priority is 100; when a terminal is focused and not in a leader sequence, keys are forwarded directly to it.
- **Slash command parsing**: `parseSlashHead()` in `prompt/parse.ts` splits on whitespace, and `KeymapCommand.slash` marks TUI commands; `/goal` goes through the server command system (`feature-plugins/prompt/goal.tsx` displays goal state), `/btw` calls `session.generate` and opens an answer dialog; `!` on empty input enters shell mode (Enter uses `session.shell`), and `esc` or backspace on empty input exits; queued input can set `delivery: "queue"` with `<leader>return` and be changed back or cancelled via `session.inbox.update`.
- **Dialog and panel inventory**: `DialogModel` (including `openAfterSignIn` after login), `DialogAgent`, `DialogVariant`, `DialogSessionList`, `DialogOpen` (`DialogOpenKey` singleton), `DialogStatus`, `DialogConfig`, `DialogHelp`, `DialogThemeList`, `DialogMcp`, `DialogUsage`, `DialogPair`, `DialogDebug`, `DialogHighlights`, `DialogIntegration`, `DialogUpdate`, `DialogSessionRename`, `DialogShellOutput`, `DialogSkill`, `DialogStash`, `DialogWorkspaces`, `DialogWorkspaceFileChanges`, `DialogWorktreeName`, `DialogImagePreview`, `DialogExecute`, `DialogFork`, `DialogMessage`, `DialogTimeline`, `DialogExportOptions`/`DialogExportResult`, queued prompts selector, `DialogGoUpsell`; plugins bring their own `DialogPlugins` (`/plugins`) etc.; `DialogProvider` maintains stack and `zIndex`.
- **Command palette** (`component/command-palette.tsx`): `command.palette.show` defaults to `ctrl+p,ctrl+shift+p,super+k`; search threshold `filterThreshold=0.7`; aggregates `palette`-reachable commands from `Keymap.useCommands()`, settings entries (`setting:<id>` direct jump), and online session ID matching; `suggested` pinned to top.
- **Windows differences**: `Config.resolve()` on Windows forces `terminal.suspend=false` (`"none"`) and adds `ctrl+z` to `input.undo`.
:::

## 5. Data and Sync: HTTP, SSE, and Optimistic Updates

:::card One event stream drives the Solid store
- `ClientProvider` calls `createClientConnection(api, options)` from `@opencode/client/solid`; the event stream comes from `api.event.subscribe()` (`/api/event` SSE).
- Key constants: connection timeout `2_000ms`, reconnect interval `1_000ms`, idle watchdog `45_000ms` (server sends a keepalive comment every 15s), event batching `flushInterval = 10ms` (applied via `batch()`), connection history max 50 entries.
- The first event must be `server.connected`, otherwise the connection fails and reconnects; `useEvent()` in `event.ts` injects `{ directory: event.location?.directory }` on `on/listen` so the TUI filters events for the current directory.
:::

:::card Data projection and on-demand reads
- `DataProvider` uses `createData()` to build the store: `session` (info/missing/family/active/message/pending/permission/form), `project`, `location[...]` (vcs/agent/command/config/integration/mcp/model/provider/skill/shell/flags etc.), and `job/jobTree`.
- `locationKey(ref) = JSON.stringify([directory, workspaceID])`; `location.sync/syncInfo` concurrently fetches each directory resource and caches it; message pagination `messagePageLimit = 20`, `bridgePageLimits = [20, 40, 140]`, `loadMore()` loops with `limit: 200` until cursor ends.
- Inactivity/reconnect: on disconnect, sync is fully invalidated; `server.connected` re-fetches running active sessions, Location, VCS, project, flags, jobs; event-triggered same-key refreshes coalesce with `settle(key, load)` after a delay `settleMs = 150ms`.
:::

:::card Optimistic writes and send ordering
- `session.create` can pre-generate an ID and immediately `remember()` a temporary record; rolls back on failure if not confirmed by the server.
- `session.prompt` pre-generates a `SessionMessage.ID` and synchronously `admitLocal()`s one pending/inbox row (`outbox` marks unconfirmed); the send chain `sending` is serialized per session, server `session.inbox.enqueued` echo upserts with the same ID or the HTTP response confirms it, and failure rolls back only this unconfirmed row.
- `session.compact` similarly pre-generates an ID and adds optimistically; permission/form replies converge idempotently on `PermissionNotFoundError`/`FormNotFoundError`/`FormAlreadySettledError`; `sequence()` queues shell/command requests behind earlier prompt/compact requests (`SEQUENCE_HANDOFF_MS = 250ms`).
:::

:::card Location and workspace selection
- Startup first uses `api.file.list` to get Location, falling back to `api.location.get()` on failure; `LocationProvider` blocks the composer only on `LocationNotFoundError`, retries other errors via `@opencode/util/retry`, and re-`sync(ref())` on `server.connected`.
- On each Home effect, `route.location ?? data.location.default()` becomes the current Location; `/cd` uses `location.get` + `location.set` when there is no session, or `session.move` when there is one; new session directory `config.session.new_location` defaults to `"launch"`, and `"inherit"` inherits the current session/project.
:::

:::detail Connection management, Data store event list, optimistic protocol, and Location details
- **Connection management** (`context/client.tsx`, `packages/client/src/solid/connection.ts`): `createClientConnection(api, options)`; on disconnect it first calls `options.reconnect(signal)` (under a managed service, the CLI's `service.reconnect()` re-runs `Service.ensure()` and rebuilds API/headers/url/persistentPty); if successful on the first attempt it continues immediately, otherwise waits for `reconnectDelay`; `resync(reason)` forcibly aborts the current stream and reconnects immediately; `ClientProvider` also maintains `media = createMediaCache(() => api)`, `persistentPty = createPersistentPtyClient(api, { url })`, and `restart` (only when a service exists).
- **Data store** (`packages/client/src/solid/data.ts`): `createData()` wraps `withMediaRefs(client.api)` (only the transcript can read `media:<hash>`); the API includes `session.sync/list/get/family/status/pending.sync/list/status/message.sync/loadMore/permission.sync/reply/form.sync/reply/cancel`, `location.sync/syncInfo` (concurrently fetches flags/VCS/agent/command/integration/MCP/model/provider/reference/skill/shell/global forms), `project.sync`, `job.sync`, `shell.*`; `SessionNotFoundError` → `markDeleted`, `MessageNotFoundError` is ignored; `omitToolFileData` nulls `data:` file payloads in tool results when there is no preview to save memory, and `message.restoreFiles()` restores them on demand after opening a preview; `DataProvider` additionally provides `session.title.pending/generate()` (actively invalidates + syncs after `session.update({ title: "" })`).
- **Event handling switch groups**: connection `server.connected`; session metadata `session.created/deleted/renamed/archived/unarchived/moved/viewed/usage.updated/agent.selected/model.selected/permissions/metadata.updated`; Inbox/execution `session.inbox.*`, `session.execution.*`; streaming `session.step.*`, `session.text.*`, `session.reasoning.*`, `session.tool.*`, `session.retry.scheduled`, `session.compaction.*`, `session.revert.*`, `session.shell.*`, `session.synthetic`, `session.instructions.updated`; interaction `permission.*`, `form.*`; directory/resources `provider.updated/model.updated/agent.updated/command.updated/skill.updated/integration.updated/config.updated/mcp.status.changed/mcp.resources.changed/reference.updated/vcs.branch.updated/worktree.resolved/project.updated/experimental.job.updated/websearch.updated/location.shutdown`; plugins `plugin.updated` (subscribed by `PluginProvider`).
- **Optimistic protocol**: on session creation, `remember()` + `registerSession()` and mark related syncs complete to prevent empty fetches after mount; roll back on failure if not confirmed by echo; the `creating` Map gates dependent requests on the creation promise; the prompt send chain `sending` is serialized per session (`sendAdmission()` waits for the previous POST to settle + gate + create); `pending.sync()` merges in-flight outbox rows to prevent old snapshots overwriting new input; `pending.status()` computes `starting | steering | stranded | queued`; permission/form replies have dual protection of local removal and event removal, `PermissionNotFoundError` is treated as idempotent success, and `FormNotFoundError`/`FormAlreadySettledError` also converge idempotently and re-sync; `session.shell`/`session.command` POSTs may remain open until execution ends, so `SEQUENCE_HANDOFF_MS = 250ms` handles long request chains.
- **Location**: `DataProvider` defaults initial state to `{ directory: props.directory }`, and `location.syncInfo()` may canonicalize the directory; `LocationProvider` passes `undefined` to sync if ref equals the default Location to avoid duplication; only `LocationNotFoundError` sets `error` and blocks the composer; `newSessionLocation(mode, launchDirectory, current, unavailable)` handles invalid Location fallback; `/worktrees` → `DialogWorkspaces`; the session-level `location` can differ from the current Location, and `DialogOpen`/session jumping calls `location.set(session.location)`.
:::

## 6. Session Timeline, Composer, and Interaction Flows

:::card Prompt submission and streaming display
- `Prompt` uses OpenTUI `TextareaRenderable` + extmarks to track files/agents/skills/pasted; pastes images/text, defaults to compact paste summaries, and `@` triggers file/Agent/Skill/reference/directory completion.
- Submit flow: re-entry guard → sync plainText (handles the last IME character) → exit words → parse TUI slash → same-named server command goes to `session.command` → new session first does `session.create` optimistic navigation → switch Agent/Model → if editor context present, first `session.synthetic` → if revert present, commit first → `session.prompt` (default `delivery: "steer"`).
- The timeline is incrementally projected from SSE into parts/rows; `session.verbosity` (`low/medium/high`), `session.grouping` (`auto/none`), `session.thinking` (`show/hide`) control collapsing and display; `TRANSCRIPT_TAIL_ROWS = 40` mounts only the tail initially, and `TRANSCRIPT_BACKFILL_CHUNK = 60` backfills incrementally.
:::

:::card Tools, Diff, permissions, and forms
- Tool renderers cover Shell/Read/Write/Glob/Grep/WebFetch/WebSearch/Edit/ApplyPatch/TodoWrite/Question/Skill/Diagnostics/Subagent/Execute and generic tools; output is collapsed via `collapseToolOutput` / `collapseShellOutput`.
- PatchDiff splits by hunk and virtualizes above `VIRTUAL_MIN_LINES = 3000` in chunks of `VIRTUAL_CHUNK_LINES = 128`; the diff viewer is the built-in plugin `opencode.diffs`, rendered through the `session.panel` slot or a plugin route.
- PermissionPrompt: when `mode=autoaccept`, automatically replies `once` for requests without `metadata.required`; otherwise shows once/always/reject, Edit diff preview, reject input box, and `always` save scope; FormPrompt supports multiple tabs/conditional fields/validation and retains drafts by form id.
:::

:::card Session operations and statistics
- `/undo`: finds the last non-empty user message; if it is a pending input, cancels and restores it; otherwise restores the prompt and then sequentially `session.interrupt()` → `experimental.session.wait()` → `session.revert.stage({ messageID })`, putting the input back into the composer; `/redo` calls `session.revert.clear` and cleans up restored state.
- `/compact` calls `session.compact` and inserts optimistically; Find/Timeline/Fork open `session.find`, `DialogTimeline`, `DialogFork` respectively; `escape` must be pressed twice within 5 seconds to interrupt execution.
- The notification plugin `opencode.notifications` listens to permission/form/execution events, distinguishing system notifications and sounds by session/subagent; `/stats` opens the `opencode.stats` plugin route, fetching yearly statistics via `experimental.session.stats` and rendering a terminal poster.
:::

:::detail Submit, row rendering, permissions/forms, Undo/Redo, notifications, and statistics details
- **Composer details** (`component/prompt/index.tsx`, `prompt/*`): `!` on empty input enters shell mode; `slash` first matches TUI Keymap slash and calls `run(input)`; non-TUI slash with a same-named command in `data.location.command` goes to `session.command({ sessionID, name, text, files, agents, skills, delivery })`; a new session first calls `data.session.create()` to pre-generate an ID + optimistic record + `route.navigate`, waiting for `created.request` + `session.environment` gate; switch via `session.switchAgent` / `session.switchModel` if needed; on failure, if the user has not typed new content, restore drafts and extmarks and toast; `parseSlashHead()` splits on whitespace, and slash with `arguments: true` preserves arguments; the common slash set includes `agents, btw, cd, clear, connect, debug, diff, editor, exit, find, fork, help, highlights, mcps, models, new, open, pair, plugins, redo, reload, rename, restart, sessions, settings, skills, stats, status, terminal, themes, timeline, undo, update, usage, variants, worktrees`; server custom/built-in commands are provided by `data.location.command` (`/goal` etc.).
- **Timeline and collapsing** (`routes/session/index.tsx`, `routes/session/grouping/*`, `rows.ts`, `mount-budget.ts`): collapsed groups count as 1 by `rowWeight()`; scrolling up/jumping mounts incrementally by budget while preserving the viewport anchor, and on resize only rows near the viewport are kept (except when Find is open); `ScrollBox` uses `layoutMode: "list"` with sticky bottom, and `Jump to latest` returns to the bottom; `scrollAnchors` saves the current anchor per session; message navigation (`session.message.next/previous`, `first/last`, etc.) locates via anchors and temporarily inserts bottom slack; `session.find` is gated by `experimental["session-find"]` and matches loaded prompt/assistant text; `/undo`/`/redo` handling is in the card; `/compact` collapsible summaries and `CompactionQueued` state are updated by `session.compaction.*`; usage threshold alerts are computed by `useUsageAlerts`.
- **Tool rendering**: `tool-display.ts` unifies canonical names (`bash→shell`, `task→subagent`, `apply_patch→patch`); `collapseToolOutput(output, maxLines, maxChars)` keeps the head and appends `…` on overflow, `collapseShellOutput()` keeps the first 2 lines for shell commands, keeps the tail when there is no input and shows `(N earlier lines)`, and the Execute preview uses `collapseToolOutput(output, 4, 4 * max(20, width - 6))`; `component/patch-diff.tsx` virtualizes large files above `VIRTUAL_MIN_LINES = 3000` in chunks of `VIRTUAL_CHUNK_LINES = 128` using whole-file tree-sitter highlight slices; diff config `diffs.source` defaults to `"branch"`, `diffs.wrap` (`word|none`), `tree`, `single`, `fullscreen`, `view` (`auto|split|unified`); `session.fork` opens `DialogFork` then calls `session.fork`.
- **Permissions and forms** (`routes/session/permission.tsx`, `routes/session/form.tsx`, `feature-plugins/system/notifications.ts`): `PermissionProvider.mode = args.auto ? "autoaccept" : config.session.permissions` (default `"prompt"`); `autoaccept` automatically `reply("once")` for requests where `metadata.required !== true`, removing from `autoApproved` and toasting on failure; permission prompts show source tool input/metadata and Edit diff (auto-split when width >120), `RejectPrompt` allows entering a rejection reason, and `always` shows the save scope from `permissionAlwaysLines()`; forms use a separate keymap mode `"form"`, supporting boolean/string+options/external/conditional `when`/multi-tab/validation, with drafts stored in memory by form id, Home shows global elicitation with sessionID `"global"`, and replies go via `session.form.reply/cancel`; `opencode.notifications` listens to `form.created/replied/cancelled`, `permission.asked/replied`, `session.execution.started/succeeded/interrupted/failed`; subagents do not pop system notifications but may have sound, `provider.free-limit/go-limit/go-access` do not pop ordinary failure notifications, and failures also toast `Session failed`; Attention (`attention.ts`) defaults to `notifications=false`, `sound=false`, `volume=0.4`, `sound_pack="opencode.default"`, with built-in events `default/question/permission/error/done/subagent_done`, focus judged by `when: "blurred" | "focused" | "always"`, title/message limits 80/240, and ANSI/control character cleanup.
- **Undo/Redo and compaction**: `/undo` cancels and restores if the last non-empty user message is still a pending input; otherwise after `restorePrompt()` it does `session.interrupt()` → `experimental.session.wait()` → `session.revert.stage({ messageID })` and fills the composer; `/redo` calls `session.revert.clear({ sessionID })` and restores prompt state; `session.revert.staged/cleared/committed` events drive hiding/restoring messages and files; `/compact` calls `data.session.compact({ sessionID, model? })` to optimistically insert a compaction pending, with streaming summary updated by `session.compaction.started/delta/ended/failed`.
- **Statistics** (`feature-plugins/system/stats.tsx`, `stats-data.ts`): `statsMetrics()` returns `tokens` (`TokenUsage.total`), `best streak`, `active days`, `sessions`; `statsNumber()` uses `Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })`; calls `experimental.session.stats({ from: January 1 of the current year, timezone, tools: "none" })`; `DialogUsage` queries usage limits and model usage.
:::

## 7. Plugins, Slots, and Client Extensions

:::card TUI plugins are Solid extensions inside the client process
- `Plugin.define({ id, setup(context) })`, where `setup` returns a cleanup function; `Plugin.Context` provides `options/location/app/renderer/client/data/attention/theme/themeMode`, `markdown.registerCodeBlockRenderer/registerInlineMathRenderer`, `keymap.layer/dispatch/shortcuts/commands/pending/active/mode`, `storage.store/memory`, `ui.dialog/toast/format/path/router/panel/tabs/model`, and `slot(value)`.
- Plugins can register plugin routes among `home`, `session`, `plugin` routes, slots, command/keymap layers, Markdown code block renderers, and math renderers, and mount global commands/return `null` at the App root `<Slot path="app" />`.
- `PluginBoundary` isolates plugin route/slot/dialog crashes, only toasting and unmounting the corresponding boundary; raw text output is rejected and errors.
:::

:::card Discovery, composition, and hot reload
- Plugin sources merge: local `localPluginDirectories(cwd, global.config)` (global config directory `plugins` + `.opencode/plugins` at each level from repo root to cwd) → entries in the server manifest where `state.status === "active"`, `features.tui === true`, and source is `package`/`local` → explicit entries in TUI config `config.data.plugins` (string or `{ package, options }`; `-` prefix disables and supports wildcards).
- Lifecycle operations are serialized via `enqueue()`, merged as resolve → compare → swap; structural changes rebuild everything, non-structural changes only replace changed plugins; failures keep the last working version and record status/toast.
- `createSourceWatcher()` watches plugin directories, local entrypoints, and symlink targets, calling `reconcile()` after 100ms coalescing; `plugin.updated` and `server.connected` refresh the server plugin manifest.
:::

:::card Built-in feature plugins and Client MCP
- Built-in plugins (`feature-plugins/*`): `opencode.home.footer`, `opencode.prompt.footer`, `opencode.btw`, `opencode.sidebar.{context,limit,mcp,todo,footer}`, `opencode.notifications`, `opencode.plugins`, `opencode.stats`, `opencode.merman`, `opencode.latex`, `opencode.diffs`, and `opencode.storybook` loaded only under `OPENCODE_STORY`.
- Client MCP (`experimental["client-mcp"]`): the TUI registers via the `/api/experimental/client-mcp` WebSocket under client name `"tui"`, exposing `tui_open_terminal` / `tui_write_terminal` tools to the model.
- **TUI plugins vs Server plugins**: Server plugins run in `opencode serve`/Core with capabilities tools/hooks/provider/event/RPC/permission/shell; TUI plugins run in each client process with capabilities Solid/OpenTUI UI, routes, slots, keymap, dialog/toast, theme/storage, and client MCP. The same package can export entries for both sides.
:::

:::detail Plugin sources, Slot semantics, built-in plugins, and Client MCP details
- **Sources and resolution** (`plugin/context.tsx`, `discovery.ts`, `source.ts`, `watch.ts`): local directory resolution rule is global config directory `plugins` + `.opencode/plugins` at every level from repo root (finding `.git`/`.hg`) to cwd, keeping only directories that exist and discovering directory/symlink directories beneath them; `config.data.plugins` entries starting with `-` disable matches (wildcards), matches against built-in IDs (`*`, `opencode.*`, exact/wildcard) enable/disable them, and others are external npm/Git/local paths; a local path that does not exist but is declared as a local source is watched first so it auto-reloads once fixed; plugin states are `active | inactive | failed | unsupported`; `plugins.list()/server()/registered()/route(id,name)/slots.resolved()/markdown()/inlineMath()/activate/deactivate()`; lifecycle operation traces exceeding 5s log a stalled warning.
- **Slot paths and Placement** (`plugin/structure.ts`, `plugin/render.tsx`, `packages/plugin/src/tui/context.ts`): public paths `app`, `home.footer`, `home.footer.status`, `prompt.footer`, `prompt.footer.status`, `prompt.footer.file`, `session.composer.top` (`{ sessionID }`), `session.panel` (`PanelInput`: name, sessionID, width, presentation, focused, focus, close, toggleFullscreen), `sidebar.content` (`{ sessionID }`), `sidebar.footer` (`{ sessionID }`); Placement: `prepend/append` (inside target at start/end), `before/after` (adjacent outside target), `replace` (takes over target, last enabled wins, ancestor replace takes precedence over descendants); when a path does not exist, an additive claim degrades to `append` of the nearest live ancestor, and a replace that loses its target is suppressed; when `<Slot>` mounts, `slots.register(path)` is reference-counted, child paths must start with `ancestor.`, and only directory plugins may mount slots; the `SlotParent` context enforces legal nesting.
- **Built-in plugin inventory and responsibilities**: `opencode.home.footer` (Home footer MCP status, failure hints, version, responsive thresholds), `opencode.prompt.footer` (live count, cost/context/cache%, goal/Agent/command hints), `opencode.btw` (`/btw` calls `session.generate` and pops an answer), `opencode.sidebar.{context,limit,mcp,todo,footer}`, `opencode.notifications`, `opencode.plugins` (`/plugins` and plugin dialog: TUI/Server plugin list, enable/disable, update/check), `opencode.stats`, `opencode.merman`, `opencode.latex`, `opencode.storybook` (only under `OPENCODE_STORY`), `opencode.diffs`. `feature-plugins/prompt/goal.tsx` is not a standalone `Plugin.define`; it is composed by `PromptFooter` to display goal state and calls the `goal` RPC/command.
- **Diff Viewer plugin**: `context.ui.slot({ append: "session.panel", render })` renders `DiffViewer` only when the panel name is `ROUTE`; `context.ui.router.register({ name: ROUTE, render })` renders full-screen as a plugin route when there is no session; `context.ui.slot({ append: "app", ... })` registers `/diff` (`diff.open`); the internal keymap layer includes `diff.close/down/up/page.*/next_hunk/previous_hunk/next_file/previous_file/mark_reviewed/toggle_file_tree/switch_source/toggle_view/toggle_fullscreen/help` etc.; the file menu pushes mode `"menu"`, and panel and fullscreen are managed by `PanelProvider`.
- **Client MCP** (`context/client-mcp.tsx`): toggled by `config.experimental["client-mcp"] === true`; `connectClientMcp()` connects to the `/api/experimental/client-mcp` WebSocket with client name `"tui"` and tool names `tui_<tool>` (`tui_open_terminal`, `tui_write_terminal`); it rebuilds on flag/url/headers/directory changes and listens to `server.connected` to re-sync; `open_terminal` resolves the calling session, confirms it is open in this TUI (root session in the current route or tabs), refreshes the terminal, selects/creates a terminal but does not steal focus; `write_terminal` writes text to the selected/latest/new terminal (the caller includes newlines).
- **Storybook and mini**: `feature-plugins/system/storybook/index.tsx` is added to built-ins only when `process.env.OPENCODE_STORY` exists; `OPENCODE_STORY=1` opens the index, other values open the specified story; registers route `opencode.storybook` and command `app.storybook`; existing stories include `mermanLayoutsStory`, `sessionTabsStory`, `sessionLocationMissingStory`, `oneCellSpinnerStory`, `linkClicksStory`, `highlightsStory`, `todoStory`, `mediaStory`, `jobsStory`; `packages/tui/src/mini` is the standalone minimal interactive interface of `opencode mini`, sharing some util/theme/plugin APIs with the full TUI but with different entry/render paths.
- **TUI vs Server plugin table**: run location (client process vs `opencode serve`/Core); entrypoints (`./tui` or local `tui` entry vs `server`/`index` from `Host.resolve()`); capabilities (UI/routes/slots/keymap/dialog/toast/storage/client MCP vs tools/hooks/provider/event/RPC/permission/shell); discovery (local directories/config `plugins`/server `features.tui` vs server `plugin.list`); lifecycle (`PluginProvider` reconcile + watcher + crash boundary vs server hot update + `plugin.updated`); packages with only a TUI entry are loaded by the TUI itself, not by the server.
:::

## 8. Terminal, Editor, Clipboard, Media, and Theme

:::card Persistent terminal integration
- `SessionTerminalsProvider` calls `server.info()` on the first `server.connected` to detect `capabilities.persistentPty !== false` (older servers missing the field are treated as supported); listens to `persistent-pty.added/removed/updated` to refresh each session's terminal list; the selected terminal persists per `sessionID` to `session-terminal-selection` (perServer).
- `newTerminal(sessionID)` calls `experimental.persistentPty.create` with the session Location's directory, `args: []`, `env: {}`, and title `"Terminal"`; input is buffered before the pane mounts and drained by `attachWriter` after mount.
- `TerminalPane` first `GET /snapshot`s to write the checkpoint and dimensions into `EmbeddedTerminalRenderable`, then connects the persistent PTY WebSocket with `cursor = snapshot.info.output.tail`, `takeover: true`, `input_protocol=1`; the controller can be promoted via `promote_latest` on disconnect, and observers are read-only.
:::

:::card Editor context and clipboard/links/media
- `/editor` or `<leader>e` opens a temporary Markdown file with `$VISUAL || $EDITOR`, `renderer.suspend()` yields the terminal, and after returning it reads back the content and rebuilds mentions; `discoverEditorConnection()` reads `~/.claude/ide/*.lock` matching the editor WebSocket, and Zed uses local SQLite polling (`ZED_TERM` / `TERM_PROGRAM=zed`).
- Clipboard is based on `@opentui/core`'s `createClipboard()`, read preference `["image/png","text/plain"]`, writes replace NUL; `terminal.copy` defaults to `select` on non-Windows (copy on selection) and `manual` on Windows; Selection key priority is 101, terminal pane priority is 100.
- Links open via OSC 8 hyperlinks and `clickedLink()`; MediaProvider manages the `<global.cache>/media` cache, viewer/PiP, and terminal image protocols (Kitty/Sixel/Blocks), gated by the `rich_media` flag and `session.image_preview`.
:::

:::card Themes and UI localization
- Default themes are `opencode` (new look) and `opencode-classic`, with `opencode2` → `opencode` compatibility, and `system` generated from the terminal palette; `config.theme.mode` is `system|dark|light`, at startup `waitForThemeMode(1000)` probes and falls back to `dark` on failure.
- Theme tokens cover hue/categorical/source/text/background/border/scrollbar/diff/find/syntax/markdown, `surface(name)` is the absolute view of the same theme on a raised surface; `generateSyntax()` creates a SyntaxStyle.
- The TUI has no full i18n string system (UI copy is English, `util/locale.ts` only handles number/date/case/width/grapheme formatting); Desktop's `opencode-i18n` is a separate implementation.
:::

:::detail Terminal consumption, editor protocol, clipboard/media constants, and theme details
- **TerminalPane details** (`context/session-terminals.tsx`, `component/terminal-pane.tsx`): after connecting, decodes messages: `attached` checks `inputProtocol === 1` (older servers error and prompt restart), resizes by `info.size` and records controller; `resized` updates canonical size and redraws with `ESC c` + checkpoint; `replay_complete` enters ready and flushes pending input; `exited` marks exited; `controller_changed` updates control; `title_changed`/`foreground_process_changed` are parsed by schema; clicks/resizes send `persistentPtyFrame(size)` (type 0 control), keyboard input sends `persistentPtyFrame(size, data)` (type 1 input); redraws are throttled via `renderer.intermediateRender()` every 16ms; `keymap.intercept("key", ..., { priority: 100 })` forwards keyboard events when the terminal is focused and not in a leader sequence; terminals opened by `ClientMcp` do not steal focus. Under a remote `--server` service, persistent terminals run on the server host and the TUI is only a WebSocket rendering endpoint; local env vars are not injected.
- **Composer panel**: `routes/session/composer/*` has fixed tab order `subagents`, `shell`, `jobs`, `terminals`; opening pushes keymap mode `"composer"`, left/right switches tabs, Esc/Ctrl+C closes; `busyTab()` defaults to opening subagents if subagents exist, jobs if scripts/images/videos exist, shell if shells exist, otherwise subagents; the Prompt footer shows the live count and can open the corresponding tab (`session.child.first`).
- **Editor** (`editor.ts`, `editor-zed.ts`, `context/editor.ts`): connects the editor WebSocket (JSON-RPC, MCP protocol version `2025-11-25`), supporting `selection_changed`, `at_mentioned`, `initialize`, etc.; the port comes from `CLAUDE_CODE_SSE_PORT` or `OPENCODE_EDITOR_SSE_PORT`, otherwise lock files are auto-discovered; reconnects on disconnect with exponential backoff (cap 10s), and Zed selection polling is 1s; selection context is injected as a synthetic prompt with the next submission, tagged pending/sent; `sessions route` calls `editor.reconnect(info.location.directory)` when the session directory changes.
- **Clipboard/link/media constants**: `createClipboard()` adapts host and terminal clipboard, `destination: "all-available"`, NUL replacement, empty text returns `undefined`; `terminal.copy` is `select` on non-Windows / `manual` on Windows; `Selection.copyOnSelectRelease()` is handled on mouseup, manual right-click copies, and Ctrl+Y in the console also copies and toasts; `<Link>` renders OSC 8 and calls `openUrl()`, global mouseup uses `clickedLink()` to detect plain left-click, and Ctrl/Alt/Shift modified clicks are not intercepted; MediaProvider `MEDIA_VIEWER_Z_INDEX = 2500`, PiP `2000`, dialog `3000`, thumbnail frame rates Kitty 15 / Sixel 10 / Blocks 12, at most 4 poster players, `POSTER_GRACE_MS = 2000`; video sound is disabled when rendering remotely; `MediaHost` mounts at the App root layer, and route switches auto-close the viewer.
- **Theme details** (`context/theme.tsx`, `packages/theme/src/tui/*`): defaults `opencode`/`opencode-classic`, `opencode2` maps to `opencode`, `system` is generated by `generateSystem(colors, mode)`; v1 migration `migrateV1()`/`migrateV1NewDesigns()`; custom theme discovery `discoverThemes(configDirectories(config, cwd))` reads `themes/*.json`, `SIGUSR2` triggers reload (refresh delay `[250, 1000]ms`); `mode` supports `lock()/unlock()`, terminal palette is probed via `CliRenderEvents.PALETTE` and `renderer.getPalette({ size: 16 })` and cached in `system-theme`; `SyntaxStyle` is destroyed lazily after `renderer.idle()`; custom theme parse failure emits error → `ThemeErrorToast` and falls back to `opencode`; `config.experimental["new-designs"]` is on by default, the `experiments` registry in `dialog-experiments.tsx` hosts experiment toggles; `DevToolsBar` displays on debug/local channel, and `config.debug.devtools/timing/turn_tokens` control debugging.
- **Update notifications**: `UpdateNotificationProvider` receives CLI updater state and server `installation.update-available/updated` events; dedupe key `${source}:${version}` (max 100 entries); client updates take priority over server notifications; under `--server`, `remote=true`, remote updates only show a dismissible notification and offer no local restart; local installs write `updatedVersion` into epilogue and hint to run `opencode`.
:::

## 9. Tests, Performance, and Engineering Boundaries

:::card Tests and Storybook
- `packages/tui/test/` has about 268 test files; the test command is `bun test --timeout 30000 --only-failures --parallel=2 --no-isolate`, and `bunfig.toml` preloads `@opentui/solid/preload` and `test/preload.ts`.
- Covers `test/{ui,context,feature-plugins,mini,util}/*` plus session/prompt/plugin/plugin slot/storybook tests; the `experiments` registry in `dialog-experiments.tsx` is the temporary experiment entry convention.
- Storybook loads only under `OPENCODE_STORY`, uses fixture-driven fullscreen production component simulations, and takes over Escape itself to return to the storybook index.
:::

:::card Performance techniques
- Timeline tail mount budget `TRANSCRIPT_TAIL_ROWS = 40`, backfill `TRANSCRIPT_BACKFILL_CHUNK = 60`; large diff virtualization `VIRTUAL_MIN_LINES = 3000` / `VIRTUAL_CHUNK_LINES = 128`; other tabs prefetch with a `300ms` delay; `createSessionRetention({ keep, limit: 3 })` reclaims caches.
- `omitToolFileData` drops large `data:` payloads from tool results, restored on demand via `restoreFiles()` when previewing; SSE batches with `flushInterval = 10ms`; event-triggered resource sync coalesces with `settleMs = 150ms`.
- After the first frame, `afterFrame()` runs `afterPaint()` (palette probing) and `warmHighlighter()` (tree-sitter markdown/markdown_inline warm-up) delayed by 50ms; `useTerminalDimensions()` shares the resize listener; `ThemeProvider` delays palette probing.
:::

:::card Boundaries and sharing with Desktop/Web
- Common: all use the same HTTP/SSE API and `/api/event`, sharing `/undo` `/redo` `/compact` and other server semantics and `service.json` discovery.
- Differences: the TUI is a SolidJS + OpenTUI terminal client using `createClientConnection` and `createData` from `@opencode/client/solid`; Desktop/Web is Rust/Rune, using an independent `opencode-kit` HTTP/SSE client, independent state machine and storage (SQLite/localStorage), supporting multi-server/native browser/rich plugins.
- Plugin models are completely different: TUI plugins are in-process Solid/OpenTUI extensions (slot/route/keymap API); Desktop plugins are a Psychoscript JS/Rust runtime (contract/UI nodes); the two only combine at the level of "the same package can export server/tui/gui entries".
:::

:::detail Test directories, performance constants, comparison table, and documentation corrections
- **Tests**: `packages/tui/test/` directory distribution includes UI components (dialog layout/pane resize/link/select-controller/layout), context (session-tabs/storage/media/theme/program-status/local/retention), feature-plugins (home/prompt footer, sidebar, storybook, diff viewer file tree), mini, and root-level session/prompt/plugin tests (plugin-slot-output, plugin-structure, plugin-markdown, startup-prompt, session-history-interactions, session-timeline, session-find, compact-admission, session-redo-prompt, new-session-id, prompt-cursor, etc.); `AGENTS.md` mandates that temporary experiments go in the `experiments` registry of `src/component/dialog-experiments.tsx` and are controlled by `config.experimental`.
- **Performance scripts and DevTools**: `perf/transcript-resize.tsx` performance script; `DevTools` registration (`devtools/index.ts`) includes timings like `theme-performance`; `DevToolsBar` displays them; debug config `config.debug.devtools/timing/turn_tokens`.
- **TUI vs Desktop/Web comparison**:

| Dimension | TUI | Desktop / Web (Rune) |
| --- | --- | --- |
| Tech stack | SolidJS + OpenTUI | Rust / Rune + WebGPU/wasm |
| Service client | `@opencode/client/solid` (`createClientConnection` + `createData`) | `opencode-kit` (HTTP/SSE/WS, service.json discovery, multi-server primitives) |
| Multi-server | Single endpoint (multiple processes or different `--server`) | Supports multi-server, Home across servers, remote machines |
| Storage | JSON files + file locks + memory store | SQLite write-back/draft logs (wasm localStorage/IndexedDB) |
| Plugins | In-process Solid/OpenTUI plugins (slot/route/keymap) | Psychoscript JS plugins + Rust feature crates |
| Terminal | Persistent PTY WebSocket + `EmbeddedTerminalRenderable` | Ghostty-VT terminal surfaces + persistent PTY + sidecar handoff |
| Rich media/browser | Adaptive terminal protocols (Kitty/Sixel/Blocks) | Native windows, built-in CEF browser, MCP Apps, Office preview |

- **Corrections to existing docs**: `server/02`, `reference/03-cli`, `reference/06-troubleshooting`, `reference/02-env-paths` describe `--standalone` as an "in-process private service", which should be "spawns a private `serve --stdio --port 0` child process + random Basic password + stdin lease"; the omitted `plugin` route in TUI routing is completed in this chapter; `mini` is a separate entry point and should not be mixed with the full TUI; the TUI has no global polling, only local polling such as MigrationOverlay/ShellOutput.
- **Uncertainties/boundaries**: the root CLI does not forward `--fork/--model/--agent` (only supported by TUI `Args`/programmatic entries; docs should not claim they are available on the root command); whether all options in the server plugin manifest are passed to the TUI entry needs confirmation against `PluginInfo` fields; `opencode.prompt.goal` is not a standalone `Plugin.define` but composed by `PromptFooter`; the TUI and Desktop share only protocol/server semantics, not frontend stores.
:::

## 10. Source Index

:::detail Source locations
- Entry and CLI: `packages/cli/src/commands/{commands.ts,handlers/default.ts}`, `packages/cli/src/services/{server-connection.ts,standalone.ts,update-preflight.tsx}`, `packages/cli/src/session-target.ts`, `packages/tui/src/{index.tsx,app.tsx,runtime.tsx}`
- Runtime and context: `packages/tui/src/context/{client,event,data,route,location,permission,session-tabs,session-tabs-model,session-terminals,local,theme,keymap,args,storage,prompt,editor,attention,update-notification,panel,media,runtime,log,exit,epilogue}.tsx`, `packages/tui/src/config/*`, `packages/tui/src/ui/*`
- Routes and interaction: `packages/tui/src/routes/{home,session}/*`, `packages/tui/src/component/{prompt,session-frame,session-tabs*,terminal-pane,patch-diff,command-palette,dialog-*,reconnecting,startup-loading,migration-overlay}.tsx`, `packages/tui/src/prompt/*`, `packages/tui/src/util/*`
- Plugins and built-ins: `packages/tui/src/plugin/*`, `packages/tui/src/feature-plugins/{home,prompt,sidebar,system}/**`, `packages/plugin/src/tui/context.ts`, `packages/theme/src/tui/*`, `packages/client/src/solid/{connection.ts,data.ts,pty.ts}`
- Tests and assets: `packages/tui/test/**`, `packages/tui/perf/*`, `packages/tui/src/mini/*`, `packages/tui/src/devtools/*`
- Source location: `sample/opencode/` (reference tag v2.6.7, commit `adc7011828`)
:::
