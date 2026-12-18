---
level: beginner
minutes: 6
summary: Config sources and precedence, JSONC variable substitution, hot reload, and Flags.
tags: [config, hot reload, Flags, managed policy]
questions:
  - Where does OpenCode read config from, and who overrides whom?
  - How are {env:…} and {file:…} expanded in config?
  - What are Flags, and how do they relate to experimental config options?
  - Why does a config change take effect without a restart?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Configuration System: Layered Discovery, Normalization, and Hot Reload

> Corresponding source: `packages/core/src/config.ts`, `config/{discovery,normalize,watch,variable,integration,markdown}.ts`, `config/plugin/*`, `packages/schema/src/config.ts`, `packages/schema/src/config/{flag,policy,experimental}.ts`, `core/flag.ts`, `core/managed-policy.ts`

OpenCode's configuration is not "reading a single `opencode.json`"; rather, it collects an **ordered list of entries (Entry)** from multiple sources — system, user, project, integration, and managed policy — and then merges them by layer. The same configuration both drives the backend server and supports hot updates at runtime. For every configurable item organized by topic, with defaults and copy-paste examples, see [Configuration Landscape](open:config-01-overview) and [Configuration Cookbook](open:config-02-examples).

## 1. Discovery Scope of Configuration Files

`ConfigDiscovery.discover()` produces the set of sources:

| Source | Location | Description |
| --- | --- | --- |
| System directory | macOS `/Library/Application Support/opencode`, Linux `/etc/opencode`, Windows `C:\ProgramData\opencode` | System-level config files and directories; can be replaced with `options.system` |
| Platform managed | macOS MDM plist `ai.opencode.managed.plist`; Windows registry `HKLM\SOFTWARE\Policies\opencode` `Config` value | Read only when platform management is enabled; on macOS, converted with `plutil -convert json` and then given the same parsing and variable substitution |
| Global directory | `~/.config/opencode` (`Global.config`) | User-level config and directories such as `agents/commands/skills/plugins` |
| Compatibility directories | `~/.claude`, `~/.agents`, and `.claude` / `.agents` in parent project directories | Compatible with Claude Code / agents conventions; `options.claude: false` only disables `.claude` directories, while `.agents` is always read |
| Explicit file | `OPENCODE_CONFIG` (`options.file`) | Participates in the merge as a separate layer (after global additions, before inline content and project additions); does not skip system, global, or project discovery |
| Project directories | Every `.opencode`, `.agents`, `.claude` directory found by walking up from the current directory, plus `opencode.json` / `opencode.jsonc` in those directories | Directory entries contain both config files and directories scanned by individual domains (agents, commands, skills, plugins…) |
| Project overlay | `~/.config/opencode/project/<project-id>/` | When the `project_overlay` flag is enabled, layered on top of the project itself as an additional `.opencode` directory |
| Integration and managed documents | Remote config discovered via `wellknown`, `ConfigIntegration` documents (such as Console organization connections) | Settings can be overridden by user/project, but `policies` retain highest precedence |
| Environment content | `OPENCODE_CONFIG_CONTENT` (`options.content`) | Inline JSON string, used in testing and embedding scenarios |

Each file first expands `{env:VAR}` and `{file:path}` via `ConfigVariable.substitute`, then undergoes **JSONC parsing** (comments and trailing commas allowed):

- `{env:VAR}` reads an environment variable, with empty values replaced by an empty string; if direct substitution breaks JSON validity, it retries once with an escaped value.
- `{file:path}` is resolved relative to the directory containing the config file (supports `~/`); if the file cannot be read, a warning is logged and it is replaced with an empty string, so a single bad reference does not prevent an entire Location from starting; `{file:…}` inside `//` comment lines is not substituted (while `{env:…}` is replaced by a whole-text regex and still takes effect in comment lines).
- Paths referenced by `{file:…}` are added to the watcher's input set, and changes to those files trigger config reload.

## 2. Layering Order and Precedence

`Config.load()` organizes entries from lowest to highest (later entries override the **settings** of earlier ones):

```text
Managed policy (policies)              ← loaded first, evaluated as "first loader wins" → actually highest authority
Integration docs / wellknown docs
Global directory (Global additions files and directories)
Explicit config file (OPENCODE_CONFIG / options.file)
Directly discovered project config files and directories
Project .opencode and other directory entries
Project overlay (project_overlay)
OPENCODE_CONFIG_CONTENT
Managed settings (system / MDM / group policy) ← loaded last → settings override everything
```

Managed sources are split into two parts at load time: the `policies` array is moved ahead on its own (`managedPolicies`), while the remaining settings are placed at the end. This ensures both that organization policies (`tool.use`, `provider.use`, `plugin.use`, etc.) can override project files and that system-level settings can forcibly override user config. The document list returned by `Config.entries()` is read item by item by each domain plugin, and `Config.latest(entries, key)` takes "the last document that defines that field".

`config/plugin/policy.ts` and `managed-policy.ts` handle policy evaluation; for the policy action table see [Shell and Permission Engine](open:tools-02-shell-permissions).

## 3. Normalization and Legacy Migration

`ConfigNormalize.normalize(input)` performs structural cleanup before decoding and emits a `Diagnostic` (`conflict | invalid | removed | unsupported`):

- Legacy field migration: `snapshot` → `snapshots`, `autoupdate` → `update` (`true→auto`, `false→disable`, `"notify"→notify`), `autoshare` → `share`, `attachment` → `media`, `reference` → `references`, `command` → `commands`, and conversion of v1 `permission` / `agent` / `provider` / `mcp` / `plugin` structures; when old and new fields of the same name appear together, the new field wins and a `conflict` is recorded.
- Unsupported fields are diagnosed directly: top-level `logLevel`, `server`, `subagent_depth`, `layout`, as well as `disable_paste_summary`, `batch_tool`, `openTelemetry`, `primary_tools`, `continue_loop_on_deny` under `experimental`, provider `id/whitelist/blacklist`, etc.
- Decoded into typed `Config.Info` via `Schema.decodeUnknownOption(Info, { onExcessProperty: "ignore" })`; files that fail to decode are ignored and logged, and do not crash the whole service.

The main top-level fields of `Config.Info`: `model`, `default_agent`, `permissions`, `policies`, `agents`, `commands`, `skills`, `plugins`, `mcp`, `providers`, `references`, `instructions`, `formatter`, `lsp`, `compaction`, `media`, `tool_output`, `websearch`, `worktree`, `warming`, `automations`, `shell`, `snapshots`, `share`, `update`, `timezone`, `username`, `experimental`, etc.; domain schemas live under `packages/schema/src/config/`.

## 4. Hot Reload: Config as the Change Source

`Config` does not refresh business state directly; instead it maintains a root-directory topology and watcher plan (`ConfigWatch.plan`):

- File content changes, newly appearing config files, and additions/removals of `.opencode` directories all produce `Watcher.Update`;
- `Config`'s `changes()` stream is the input for all domain observers: `ConfigEntryObserver.observeSources` causes agents and commands to rescan their directory sets and `reload()`; formatter, MCP, plugins, providers, skills, instructions, etc. reload their `State` via `ConfigEntryObserver.observe` (listening to `config.updated`) or their own watchers;
- Config reload itself also debounces and coalesces concurrent events to avoid churn when editors save; changes to managed sources or integration documents go through the same path;
- Plugin source code (local directories or the `plugins/` directory) is additionally watched directly by `ConfigPluginSource` at plugin paths outside the config root, and plugins are reactivated after changes;
- The watcher itself gained robustness in v2.6.4: missing directories no longer churn at boot, skill watchers no longer reset repeatedly, and resubscribing a replaced directory awaits the prior unsubscribe first.

This is the mechanism behind "editing `AGENTS.md`, adding a `command/*.md`, or changing the MCP config in `opencode.json` takes effect without a restart"; the next request assembly reads the new agent / tool / instruction state (see the context module [Instructions System](open:05-instructions) and [Request Anatomy](open:02-request-assembly)).

## 5. Flags: Experimental Switches

`packages/schema/src/config/flag.ts` defines `registry` (the description of each flag), and the Flag service combines three layers of input into the current value:

1. The `OPENCODE_FLAGS` environment variable (comma-separated; `all` means everything except opt-in-only, and `-flag` is also supported to turn one off) has the highest precedence;
2. An explicit true/false for `experimental.<key>` in config comes next, followed by the wildcard `experimental.all_flags` (which likewise does not apply to opt-in-only);
3. Build-channel defaults: local / dev builds are on by default (except `optInOnly`), while release builds are off by default.

A few constraints:

- `optInOnly`: `todo`, `codemode_wait`, `env_secrets`, `model_speeds`, `idle_compaction` must be explicitly enabled in `experimental.<key>` or `OPENCODE_FLAGS`, and are not on by default even in local/dev;
- `localOnly`: `opencode_api` is never available in release builds, no matter what the config says;
- The `ui` list (`full_codemode`, `mcp_apps`, `env_secrets`, `sidebar_multi_select`, `no_project`) is exposed to clients via `GET /api/experimental/flag` for UI adaptation;
- Modules that depend on a flag listen to `Flag.changes()` and reload related state after toggling (for example, `full_codemode` triggers `agent.reload()`, and `models-dev` refreshes the model catalog when `model_speeds` / `model_promotions` toggles).

Context-related flags (`compaction_jobs`, `idle_compaction`, `subagent_join`, `full_codemode`, `codemode_repl`, `codemode_agents`, `sqlite_fts`, etc.) are described together in [Config, Flags, Events, and Observability](open:12-config-observability).

## 6. Common Pitfalls

- **Project files cannot undo organization policy**: managed `policies` are split out from managed sources separately and evaluated first; `integration.use` can prevent an integration from providing documents, but does not remove the policies it carries.
- **A missing `{env:…}` is replaced with an empty string**: no error is raised, so a typo may look like "the config doesn't seem to take effect"; `opencode debug config` can list the currently loaded config entries (`document` / `directory` and their paths), while normalization diagnostics are only written to the server log.
- **Directory entries are also config**: an `opencode.json(c)` appearing under `.opencode/` and `agents/commands/skills` directories are all scanned, so do not treat these directories as ordinary source directories and drop unrelated Markdown into them.
- **The explicit file is a separate layer**: `OPENCODE_CONFIG` does not skip system/global/project discovery; it is just one layer in the layering order of Section 2, and still merges with other sources.

## 7. Source Index

- Corresponding source: `packages/core/src/config.ts`, `config/{discovery,normalize,watch,variable,integration,markdown}.ts`, `config/plugin/*`, `packages/schema/src/config.ts`, `packages/schema/src/config/{flag,policy,experimental}.ts`, `core/flag.ts`, `core/managed-policy.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.4, commit `a448ad5c1c`)
