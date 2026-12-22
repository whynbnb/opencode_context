---
level: advanced
minutes: 7
summary: Plugin sources and hook domains, built-in plugins, plus MCP connections, lifecycle, and tool injection.
tags: [plugin, Hooks, MCP, OAuth, Formatter]
questions:
  - Where are plugins loaded from, and what capabilities can they extend?
  - What domains do plugin hooks have, and in what order do they fire?
  - How do MCP servers connect, share connections, and recover from disconnects?
  - How do MCP tools, prompts, and instructions enter a session?
source: OpenCode v2.6.7 (adc7011828)
---
# Plugin Extensions and MCP

:::detail Scope and source
> Corresponding source: `packages/core/src/plugin.ts`, `plugin/{gui,hooks,host,module,service,source-directory}.ts`, `config/plugin/source.ts`, `config/plugin/{entry-observer,skill-scan,skill-file}.ts`, `plugin/home-memory.ts`, `packages/plugin/src/effect/*`, `packages/core/src/mcp/*`, `packages/schema/src/mcp.ts`, `core/formatter.ts`, `formatter/builtins.ts`

Plugins and MCP are both mechanisms for "extending OpenCode without changing core code": plugins run in-process inside OpenCode, modifying registries through a typed Context, listening to hooks, and subscribing to events; MCP consists of external processes or remote servers that expose tools, prompts, resources, skills, and instructions to sessions over standard protocols.
:::

## 1. Plugin Sources and Loading

:::card Three plugin sources
- Auto-discovery in config directories: `.ts` / `.js` files or subdirectories under `plugin/` and `plugins/`.
- `plugins` in `opencode.json`: a string or `{ package, options }`; a `-` prefix removes a discovered plugin.
- Built-in plugins share the same `define({ id, effect })` interface as external plugins.
:::

:::card Local and npm loading
- A local plugin can be a single file or a directory with `package.json` (entry resolved via `server` / `tui` / `rpc` / `gui`).
- Missing npm packages auto-install and cache per package and target generation in the user cache directory.
:::

:::card Policy and hot reload
- A `plugin.use` policy can reject a plugin target.
- Plugin source paths are watched; a changed digest reloads and creates a new source version, replacing the old generation.
- The session entry waits for activation via `awaitActivation`.
:::

:::card Context capabilities
- Plugins receive a typed `Context` with domain objects plus `artifact`, `automation`, `push` under `ctx.experimental`.
- Each domain uses `transform(editor => …)` to edit registries or `hook(name, cb)` to observe hooks.
- Plugin KV storage uses a dedicated namespace prefixed with `plugin:`.
:::

:::detail Plugin sources, loading and context capabilities
`ConfigPluginSource` + `PluginModule` determine which plugins are loaded, in the order "discover first, then configure":

| Source | Form |
| --- | --- |
| Auto-discovery in config directories | `.ts` / `.js` files or subdirectories in the `plugin/` and `plugins/` directories of each config directory (`.opencode`, the global config directory, etc.) |
| `plugins` in `opencode.json` | A string (npm package name, `file://`, relative path) or `{ package, options }`; a string starting with `-` removes an already-discovered plugin of the same name |
| Built-in plugins | Bundled with Core and using the same `define({ id, effect })` interface as external plugins |

- A local directory plugin may be a single file or a directory with a `package.json` (`Host.resolve` finds the `server` / `tui` / `rpc` / `gui` entry); when an npm package is not present locally, `Npm` installs it automatically and caches it at `~/.cache/opencode/npm/<cacheKey>/<generation>/node_modules` (generation-scoped per package and target).
- **Organization policy**: a `plugin.use` policy can reject a plugin target; rejected plugins are not loaded (for npm packages, both the resolved target and the original spec are matched).
- **Hot reload**: plugin source paths (including local paths outside the config root) are watched by `ConfigPluginSource` and the watcher; after the digest of local plugin source code changes, `PluginModule` reloads and produces a new source version (`revision = JSON.stringify([operation, version])`), then reactivates and replaces the old generation; `Plugin.Service.awaitActivation` makes the session entry point wait for plugin activation to complete before reading commands, skills, hooks, and the model catalog. Since v2.6.7 a local GUI plugin's `./gui-experimental` directory is watched recursively (ignoring `.git`/`node_modules`/`target`), so editing any kept file changes the file-hash-inclusive GUI revision and publishes `plugin.updated`.
- **GUI plugin file bundle** (since v2.6.6): `server.plugin.gui` accepts `include=files` and `revision`; `Plugin.GuiBundle` gains optional `files: GuiFile[]` (`{ path, content }`, UTF-8) and `filesError`; collection reads only the local plugin folder (`plugin.toml`, `icons/**/*.svg`, `.js/.jsx/.ts/.tsx/.json/.html/.css/.wgsl`, skipping `.d.ts`/dot directories/`node_modules`/`target`) with limits of depth 16, 512 files, 2 MiB per file and 16 MiB total, using `realpath` to prevent escapes; `revision = sha256([gui.revision, files])`, and matching client revisions skip re-sending files. This lets Web and remote server clients run local GUI plugins.
- **Context capabilities**: plugins receive a `Context` (`packages/plugin/src/effect/plugin.ts`) containing `app`, `location`, `options`, and domain objects: `agent`, `command`, `model`, `provider`, `integration`, `tool`, `skill`, `mcp`, `session`, `permission`, `storage` (with KV namespace `plugin:` + hex encoding of each character of the plugin id + `:`), `event`, `rpc`, `websearch`, `worktree`, `reference`, etc., plus `artifact`, `automation`, `push` mounted under `ctx.experimental`; each domain either provides `transform(editor => …)` to modify the registry (agent/tool/command/skill/provider/model…) or `hook(name, cb)` to listen to runtime hooks.
:::

## 2. Hook Domains and Trigger Timing

:::card Six hook domains
- Hooks are registered in six domains: `session`, `tool`, `permission`, `shell`, `aisdk`, `push`.
- Callbacks run serially in registration order; `{ providerID }` can restrict a hook to one provider.
:::

:::card Session hooks
- `prompt` / `context` / `compaction` / `generate` / `title` cover queueing, assembly, compaction, and auxiliary requests.
- `model.resolve`, `model.request`, `http.*`, `retry`, etc. can change model addresses, HTTP rewrites, and retry decisions.
:::

:::card Key constraints and observation points
- `tool.execute.before` is the only hook that can fail; `after` observes results/errors.
- `permission.evaluate`, `shell.create.before`, `aisdk`, and `push` each rewrite their own fields.
- Plugins can also use `ctx.event` to subscribe to public events and custom `rpc.*` events.
:::

:::card Built-in plugins
- `plugin/*.ts` inside Core are both feature implementations and plugin examples (agent, command, skill, model catalog, plan/goals, MCP, etc.).
- They register via `define({ id, effect })` like third-party plugins and most can be disabled or overridden.
- `opencode.provider.opencode` and `opencode.config.policy` are in the `guarded` set and are not removed by `plugins` removals.
:::

:::detail Hook domains, timing and built-in plugins
`PluginHooks` registers hooks in six domains, and `trigger` invokes callbacks serially in registration order (an optional `{ providerID }` restricts triggering to a particular provider):

| Domain | Hooks | Timing / what can be changed |
| --- | --- | --- |
| `session` | `prompt`, `context`, `compaction`, `generate`, `title` | Before a message is queued (while assembling the queue item; can change prompt, metadata, delivery) / after request assembly / after compaction construction / for generation and title requests; `context` can change system, messages, tools, options; for `compaction`, setting `result` skips model summarization and supplies the result directly |
| `session` | `experimental.model.resolve`, `model.request`, `http.request`, `http.response`, `experimental.ws.*`, `retry`, `experimental.step`, `experimental.idle`, `fork` | Change address and authentication before model resolution, rewrite HTTP requests/responses, WebSocket handshakes and frames, retry decisions (`{ retry, delay }`), Step/idle/fork observation |
| `tool` | `execute.before` / `execute.after` | Before a tool call (the only hook that can fail: returning `Tool.Error` rejects it; can change tool name and input); after a call, observe the result/error |
| `permission` | `evaluate` | After permission evaluation and before prompting; can change `effect` and `message` |
| `shell` | `create.before` | Before creating a shell process; can change command, cwd, timeout, shell, environment variables |
| `aisdk` | `sdk`, `language` | Replace the SDK / LanguageModel when constructing an AISDK-compatible model (the `sdk` callback event exposes a `model` field) |
| `push` | Edit/drop of push notifications | Before sending a phone notification |

Plugins can also use `ctx.event` to subscribe to public events (`EventManifest.ServerEvent` and plugin-defined `rpc.*` events); the latter are broadcast via the event stream to clients subscribed to the corresponding types.

### Built-in Plugins

The `plugin/*.ts` files inside Core are both feature implementations and plugin examples: `opencode.agent` (built-in agent), `opencode.command` (built-in commands and MCP commands), `opencode.skill` (built-in skills), `opencode.models.dev` (model catalog), `opencode.plan` / `opencode.goal` / `opencode.home-memory` (plan mode, goals, and global memory), `opencode.mcp.skill` / `opencode.mcp.codemode.defaults` (MCP skills and Code Mode defaults), `opencode.warming` (cache keep-alive), `opencode.prompt.identity` / `opencode.prompt.verbosity` (prompt adjustments), `opencode.tool.input.repair` (tool input repair), `opencode.fork-notice`, plus a set of provider and model transform plugins under `plugin/provider/*` (context limits, prompt cache key, OpenAI persistent reminders, etc.). Like third-party plugins, they register via `define({ id, effect })` and most can be disabled or overridden; `opencode.provider.opencode` and `opencode.config.policy` are in the `guarded` set, so removal operations in `plugins` will not unload them.
:::

:::card Global memory: home_memory
- When the `home_memory` flag is on and OpenCode runs locally, the plugin prepares `memory/`, `memory/projects/`, `docs/`, `scripts/` under `<data>/files`, plus `<config>/skills`.
- That workspace is registered as a local Reference source named `files`, whose description enters the `core/reference-guidance` instruction; memory files themselves are not loaded into context automatically.
- At most once a day it compacts recently updated top-level sessions (excluding maintenance sessions) since the last watermark into `<conversations>`, and sends a queue prompt to an archived `Memory maintenance` session asking the model to tidy memory, docs and skills.
:::

:::detail Workspace, Reference source and daily maintenance
`HomeMemoryPlugin` (`packages/core/src/plugin/home-memory.ts`, id `opencode.home-memory`):

- **Enablement**: `Flag.enabled("home_memory")` must be true; if `Environment.Service` is present and `local` is false (remote environment), the plugin returns immediately.
- **Directory setup**: `directory = <data>/files`, `skills = <config>/skills`; at startup `ensureDir` creates `memory/`, `memory/projects/`, `docs/`, `scripts/` and `skills/`, logging only a warning on failure.
- **Reference source**: `ctx.reference.transform` adds the local source `files` (`Reference.LocalSource`, with path pointing at the workspace). Its description says: this persists user preferences, people, accounts, decisions and corrections across projects and sessions; notes that apply to one project go in `memory/projects/<name>/`, while global rules belong in the project's AGENTS.md; `docs/` is for managed documents, `scripts/` for reusable scripts, and `skills/<name>/SKILL.md` for skills; no throwaway scratch work. That description enters the baseline through the [Instructions](open:05-instructions) `core/reference-guidance` source.
- **Maintenance schedule**: the plugin runs `runMaintenance` once at startup, then ticks hourly; plugin storage key `state/global` holds `{ session?, pending?, last }`, the first run only writes `last = now`, and later runs execute only when `now - last >= DAY` (24 hours). A `Semaphore` per `directory` serializes maintenance from concurrently active Locations sharing one personal workspace; plugin initialization deliberately does not take the lock, avoiding a deadlock when prompting the home Location.
- **Collecting recent conversations**: `session.list({ parentID: null, order: "desc", limit: 100 })` fetches top-level sessions, excluding maintenance sessions (`metadata.homeMemoryMaintenance === true`) and the current `pending` session, keeping only those with `time.updated > last`; for each it calls `session.context` and extracts only `user` text and assistant `text` parts, dropping sessions with no user line. Messages longer than `MESSAGE_LIMIT = 4000` chars keep the first `1500` + `[cut]` + last `2500`; a session longer than `SESSION_LIMIT = 40000` keeps its last 40000 chars; once total transcripts reach `TOTAL_LIMIT = 200000`, no more are appended.
- **Maintenance session**: it reuses the session referenced by `pending` when it still exists (otherwise creates a session titled `Memory maintenance` with its location set to `home` and maintenance metadata), and immediately marks it `archived: true` so it stays out of normal lists. It writes `pending` to storage before calling `session.prompt({ delivery: "queue", text: maintenance(...) })`, and only after the prompt is accepted does it commit `{ session, last: now }` and clear pending. When there are no new transcripts, it simply advances `last`.
- **Maintenance prompt**: it instructs the model to work only inside the workspace and skills directory: extract durable information from new conversations (preferences, people, accounts, decisions, corrections, recurring tasks), update or delete stale content, merge/split/rename to keep files small and greppable, fix changed steps and commands in skills, and finish with a short summary of additions, changes and removals.
:::

## 3. MCP: Configuration and Connection

:::card Configuration shape
- The `mcp` config has a global `timeout` and a `servers` map; each server is local or remote.
- Runtime defaults when unconfigured: `startup` 30s, `catalog` 30s, `execution` 12h (10min for calls attached to an existing session).
:::

:::card Protocol negotiation
- `protocol` supports `"auto"` (default), `"legacy"`, and `"2026-07-28"`.
- `auto` probes `2026-07-28` first and falls back to legacy; forcing a version fails if incompatible.
:::

:::card Shared connection pool
- Remote defaults to `pool: true`, local to `false`.
- Only connections negotiated to `2026-07-28` can be shared; others fall back to per-directory connections.
- The shared key includes server config and credential ID, among others, so different accounts never cross wires.
:::

:::card Authentication and CLI
- Remote servers support standard `oauth`, static `headers`, or an OIDC `identity` Bearer token.
- OAuth credentials are stored in the global credentials table and linked to an integration; refresh/revoke reuse credential module logic.
- The CLI provides `opencode mcp list/add/auth/logout`; discovery documents accept `{tenantid}` templates.
:::

:::card Tools and namespaces
- Server tools register in the current Location's tool table under that server's namespace.
- In Code Mode they are exposed by default via `tools["<namespace>"]` on `execute`, or disabled with `codemode: false`.
- Prompts are registered by `opencode.command` as `/server:prompt` commands; resource and MCP Events tools are also provided.
:::

:::detail MCP configuration, protocol, pool and auth
The `mcp` config (`packages/schema/src/config/mcp.ts`) has a global `timeout` default and a `servers` map, where each server is local or remote:

```jsonc
{
  "mcp": {
    "timeout": { "startup": 30000, "catalog": 10000, "execution": 60000 },
    "servers": {
      "files": { "type": "local", "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."],
                 "cwd": ".", "environment": {}, "codemode": true, "protocol": "auto", "pool": false },
      "docs":  { "type": "remote", "url": "https://example.com/mcp", "headers": {},
                 "oauth": { "client_id": "…", "scope": "…" }, "identity": "work",
                 "codemode": true, "protocol": "auto", "pool": true }
    }
  }
}
```

- **Timeouts**: all three fields of `timeout` are optional in the schema and have no built-in defaults; at runtime, when unconfigured, the defaults are `startup` 30 seconds, `catalog` 30 seconds, `execution` 12 hours (10 minutes for calls attached to an existing session); the values in the example above are only illustrative.
- **Protocol negotiation**: `protocol` supports `"auto"` (default: probe the `2026-07-28` revision first, falling back to legacy if unsupported), `"legacy"` (initialize handshake, supporting up to the `2025-11-25` revision), and `"2026-07-28"` (force that version, failing if incompatible).
- **Shared connection pool** (`McpPool`): `pool` determines whether multiple directories configured with the same server share one connection. Remote defaults to `true`, local defaults to `false`; only connections negotiated to `2026-07-28` can be shared (legacy servers or servers rejected by the pool handshake fall back to per-directory connections for the lifetime of this process). The shared key is determined jointly by client info, timeouts, protocol, server config, and **credential ID**, among others (secrets participate only as fingerprints), so different accounts never cross wires.
- **Authentication**: remote servers can configure `oauth` (standard OAuth flow, plus static `headers`) or `identity` (using the Bearer token of an OIDC identity); OAuth credentials are stored in the global credentials table and associated with an integration, and `refresh` / `revoke` reuse the credential module's serialized refresh logic (see the relevant subsection in [Providers and Model Resolution](open:model-01-providers-models-auth)). The CLI provides `opencode mcp list/add/auth/logout`; headless or non-interactive environments can use the form/pairing flow. The issuer in the discovery document accepts Microsoft Entra templates containing `{tenantid}` (v2.6.4); late responses for unknown message IDs are only logged at debug level instead of overwriting the disconnect cause (v2.6.3). Since v2.6.5 `loggedFetch` merges the target server's configured `headers` only into **same-origin** requests (`init.headers` overrides duplicate keys); cross-origin requests never carry them, so configured sensitive headers are not leaked to third-party OAuth endpoints.
- **Tools and namespaces**: tools listed by a server are registered into the current Location's tool table under that server's namespace; in Code Mode they are exposed by default via `tools["<namespace>"].…` on `execute` (can be disabled with `codemode: false`); built-in tools such as `list_mcp_resources` / resource reading and `list_mcp_events` (experimental MCP Events subscription with states `pending / active / ended`) are also provided. Prompts exposed by servers are registered by `opencode.command` as `/server:prompt` commands (see [Commands, Skills, and Subagent Orchestration](open:agent-02-commands-skills-subagent)).
:::

## 4. MCP Lifecycle and Resilience

:::card State machine phases
- `Starting` transitions to `Idle`, `Disabled`, `NeedsAuth`, or `Failed`.
- `NeedsAuth` and `Failed` carry errors; only `Failed` (and `Starting`) can carry retry backoff.
:::

:::card Retention (retained)
- On disconnect or startup failure, the last successfully listed tools, instructions, and skills stay in `retained` to avoid snapshot churn and prefix cache rewrites.
- Actual calls fail with an explicit error; `Reset` returns to `Idle` keeping retained content, and `Disabled` must clear it.
:::

:::card Retry and events
- After failure, reconnect per backoff schedule with `status` = `failed`/`needs_auth`.
- A latch opens on any transition leaving `Starting`, so callers do not wait needlessly.
- `PromptsChanged` / `SkillsChanged` refresh command and skill registries.
:::

:::card Instruction injection
- Only servers with at least one tool in the current tool snapshot contribute `instructions`.
- When permissions filter out all of a server's tools, its instructions do not enter context.
- Server set or instruction changes propagate via instruction delta notifications.
:::

:::detail Lifecycle state machine and resilience mechanics
`mcp/lifecycle.ts` describes each server's phase with a pure state machine:

```text
Starting { started, settled, retained?, retry? }
   ├─ Settled → Idle { retained? }
   ├─ Disabled (disabled by config)
   ├─ NeedsAuth { error, retained? }
   └─ Failed { error, retained?, retry? }
```

- **Retention (retained)**: when a connection drops or startup fails, the most recently and successfully listed tools, instructions, and skills are kept in `retained`, so sessions can still see and use those tool definitions (actual calls fail with an explicit error), preventing a single blip from suddenly changing the tool snapshot and rewriting the prompt cache. `Reset` returns to `Idle` carrying the retained content; `Disabled` must clear retention; `NeedsAuth` and `Failed` carry an error, and only `Failed` (as well as `Starting`) can carry retry backoff.
- **Retry**: after a failure, reconnect according to the backoff schedule (`McpResilience.Retry`), during which `status` is `failed`/`needs_auth`; the startup window is controlled by a latch, and any transition leaving `Starting` opens the latch so callers do not wait needlessly.
- **Events**: transient events such as `PromptsChanged` / `SkillsChanged` trigger refreshes of the command and skill registries; each server's connection state is exposed to clients as `pending / connected / disabled / needs_auth / failed` (the internal `Starting` phase maps externally to `pending`).
- **Instruction injection**: `McpInstructions` only collects `instructions` from servers that have "at least one tool in the current tool snapshot", rendering `<mcp_instructions><server name="…">…` via instruction source `core/mcp-guidance`; when a server's tools are completely filtered out by permissions, its instructions also do not enter the context. Changes to the server set or instructions are propagated through instruction delta notifications (see [Instructions System](open:05-instructions)).
:::

## 5. Formatter and LSP Configuration

:::card Formatter
- Triggered by `Formatter.file(target)` after a file write/edit succeeds; local environments only.
- Matches enabled formatters by extension (prettier, oxfmt, biome, clang-format, ruff, etc.).
- `formatter: true` enables only built-in formatters for installed tools, with optional per-tool overrides.
:::

:::card LSP
- The config schema already has an `lsp` field for enabling built-in language servers or overriding server config.
- In the current core code the LSP runtime still exists only as a TODO and aligns with future/client-side capabilities.
:::

:::detail Formatter and LSP details
- **Formatter** (`core/formatter.ts` + `formatter/builtins.ts`): triggered by `Formatter.file(target)` after a file write/edit succeeds; applies only to local environments and matches enabled formatters by extension (built-ins include prettier, oxfmt, biome, clang-format, ruff, air, uv, ocamlformat, pint, etc.; commands are configured via `command` / `extensions` with `$FILE` replaced by the file path). When the `formatter` config is `true`, only built-in formatters for installed tools are enabled, or override finely with `{ "prettier": { "disabled": true, "command": [...], "extensions": [...], "environment": {...} } }`.
- **LSP**: the config schema already has an `lsp` field (enable built-in language servers or override server config), but in the current core code the LSP runtime still exists only as a TODO; the related config is used to align with future/client-side capabilities.
:::

## 6. Summary

:::card Comparing the three mechanisms
- Plugins run in-process and directly join request assembly and compaction via registry transforms and hooks.
- MCP is an external process or remote server: tools enter snapshots, prompts become commands, and instructions enter instruction sources.
- Formatter runs after file edits; it does not change context directly but affects subsequent `read` results and file snapshots.
:::

:::detail Mechanism comparison table
| Mechanism | Where it runs | Extension points | Relation to context |
| --- | --- | --- | --- |
| Plugin | In-process | Registry transform + hooks | `session.context` / `compaction` directly participate in request assembly and compaction; tools/skills/commands enter snapshots and instructions |
| MCP | External process or remote | Protocol (tools / prompts / resources / skills / instructions) | Tools enter snapshots; prompts become commands; instructions enter instruction sources |
| Formatter | Local subprocess | Executed after file edits | Does not directly change context, but affects subsequent `read` results and file snapshots |
:::

## 7. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/plugin.ts`, `plugin/{gui,hooks,host,module,service,source-directory}.ts`, `config/plugin/source.ts`, `config/plugin/{entry-observer,skill-scan,skill-file}.ts`, `plugin/home-memory.ts`, `packages/plugin/src/effect/*`, `packages/core/src/mcp/*`, `packages/schema/src/mcp.ts`, `core/formatter.ts`, `formatter/builtins.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
