---
level: beginner
minutes: 9
summary: Every configurable option in OpenCode 2.x on one page: models, prompts and agent identity, permissions, compaction, extensions and runtime switches, with their defaults.
tags: [config, permissions, models, Agent, prompt, reference]
questions:
  - What can be configured in OpenCode 2.x, and how does it divide into categories?
  - Where does each option live: opencode.jsonc, Markdown files, directories, environment variables, or Flags?
  - Which options have defaults, and which are off by default and must be enabled explicitly?
  - Which fields control prompts, agent identity, and models?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Configuration Landscape: What Can Be Configured, and Where

> Corresponding source: `packages/schema/src/config.ts`, `packages/schema/src/config/*.ts`, `packages/schema/src/{agent,permission,provider,model,mcp}.ts`, `core/config/{discovery,markdown}.ts`, `core/config/plugin/*.ts`, `core/plugin/agent.ts`, `core/plugin/plan.ts`, `core/config/plugin/identity.ts`. This page is a quick-reference overview of what can be configured; for how config is discovered, merged, and hot-reloaded see [Configuration System](open:extend-01-config), and for complete copy-paste recipes see [Configuration Cookbook](open:config-02-examples).

OpenCode's configurable surface splits into three groups: **models and calls** (which model to use, which gateway to talk to), **agents and behavior** (identity, prompts, permissions, instructions, commands, skills), and **context and runtime environment** (compaction, media, tool output, shell, MCP, plugins, Flags). `Config.Info` (`packages/schema/src/config.ts`) is the single top-level schema: every `opencode.json(c)` document decodes into it, while Markdown files simply express parts of the same fields in an easier-to-write form.

## 1. Where Config Lives: Documents, Directories, and Runtime Switches

| Form | Typical location | What it configures |
| --- | --- | --- |
| JSONC document | `.opencode/opencode.json(c)` in the project and its ancestors, global `~/.config/opencode/opencode.json(c)`, system directories, `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT` | Every top-level key of `Config.Info` |
| Markdown file | `.opencode/agents/<name>.md`, `.opencode/commands/<name>.md`, a skill's `SKILL.md`, project/global `AGENTS.md` | Agent definitions, slash commands, skills, ambient instructions; front matter shares the same fields as JSON |
| Convention directory | `.opencode/plugin/`, `.opencode/skills/`, etc. | Automatic discovery of plugin sources, skills, agents, and commands |
| Environment variable | `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`, `OPENCODE_FLAGS`, `OPENCODE_DISABLE_FREE_MODELS`, etc. | Config file location, inline config, Flags, model catalog and free-model switches |
| Runtime switches and APIs | `OPENCODE_FLAGS`, `Config.Patch` (`shell`, `agents.<id>.model`, `experimental.mcp_apps` / `env_secrets`), permission replies, `/connect` | Host-level preferences and temporary overrides that are not written to project files |

- JSONC documents allow comments and trailing commas and support `{env:VAR}` / `{file:path}` variable substitution (see the variable substitution section of [Configuration System](open:extend-01-config)); the same set of files layers as "managed policy → integrations → global → explicit file → project → project overlay → `OPENCODE_CONFIG_CONTENT` → managed settings", with later settings overriding earlier ones.
- Markdown files and config directories are scanned and hot-reloaded by their own `config/plugin/*` observers: `agent.ts`, `command.ts`, `skill.ts`, `source.ts` (plugins), `instruction.ts`, and so on; file changes take effect without a restart.
- Directory scanning follows compatibility conventions: `.opencode`, `.agents`, `.claude` (`options.claude: false` only disables `.claude`); agent directories are `agent/` and `agents/`, while legacy `mode/` and `modes/` scan only direct child files.

## 2. Overview of Configurable Content (Eight Categories)

| Category | Keys and files involved | In one sentence |
| --- | --- | --- |
| Models and calls | `model`, `providers`, `websearch`, `identities`, `experimental.video_generate` / `image_generate` | Which model to use, which gateway to route through, model windows and prices, default models for generation tools |
| Agents and prompts | `default_agent`, `agents`, `agents/<name>.md`, `instructions`, `commands`, `skills` | Who executes a session, where system prompts and instructions come from, slash commands and skills |
| Permissions and security | `permissions`, `policies`, `experimental.env_secrets`, `experimental.subagent_depth` | Tool allow/ask/deny rules, organization-level policies, subagent nesting and secret protection |
| Context and compaction | `compaction`, `tool_output`, `media.image`, `warming` | When to auto-compact, how much history to keep, tool output truncation, image limits and cache warming |
| Tool execution environment | `shell`, `formatter`, `lsp`, `snapshots`, `worktree.directory`, `watcher.ignore` | Which shell to use, formatting after writes, language servers, undo snapshots, worktree location and watcher ignores |
| Extensions | `plugins`, `mcp` | In-process plugins and external MCP servers (timeouts, OAuth, pools, protocol) |
| External references | `references` | Register local directories or Git repositories as external context to read on demand |
| Server and client behavior | `update`, `share`, `enterprise.url`, `username`, `timezone`, `automations`, `experimental.location_idle_timeout` / `machine_relays` | Update policy, sharing switch (retained field), enterprise sharing service, display name, schedule timezone, idle Location unloading and remote machine relays |
| Experimental switches | `experimental.*`, `experimental.all_flags`, `OPENCODE_FLAGS` | Features toggled by flag name plus a few experimental options |

## 3. Top-Level Keys at a Glance

This table covers every top-level key of `Config.Info` (roughly in source order). The "Unset" column lists only defaults that affect usage.

| Top-level key | Key values | When unset | Details |
| --- | --- | --- | --- |
| `$schema` | Config JSON Schema URL (such as `https://opencode.ai/config.json`) | Editor completion only | [Configuration System](open:extend-01-config) |
| `model` | `"provider/model"`, `"provider/model#variant"`, or `{ providerID, model, variant? }` | Last model used by a session → first available chat model | [Model Resolution](open:model-01-providers-models-auth) |
| `providers` | Map keyed by provider ID: `name`, `package`, `env`, `settings`, `headers`, `body`, `models`, `identity`, `discovery`, `canonical` | Only built-in provider plugins and the models.dev catalog | [Provider Resolution](open:model-01-providers-models-auth) |
| `identities` | Named identities: `oidc` (issuer, client_id…) or `command` (a command printing a token) | No shared identities | [Providers and Models](open:model-01-providers-models-auth) |
| `agents` | Map keyed by agent ID: `model`, `request`, `system`, `description`, `mode`, `hidden`, `color`, `steps`, `disabled`, `permissions` | Built-in build / general / explore / plan / compaction / title / summary | [Agent Fields](open:agent-01-agent-model) |
| `default_agent` | Agent ID | `build` (when selectable) | [Default Agent](open:agent-01-agent-model) |
| `permissions` | Ordered rule array `{ action, resource, effect }`, where `effect` is `allow` / `ask` / `deny` | Every agent allows `*` by default; reading `*.env*` asks (`*.env.example` is allowed) | [Shell and Permission Engine](open:tools-02-shell-permissions) |
| `policies` | Ordered policy array `{ action, resource, effect }`, where `effect` is `allow` / `deny` | No restriction | [Organization Policies](open:tools-02-shell-permissions) |
| `instructions` | Extra instruction sources: string array of files, directories, globs, `~/…`, or URLs | Auto-discovered AGENTS.md / CLAUDE.md and so on | [Instruction System](open:05-instructions) |
| `commands` | Map keyed by command name: `template`, `description`, `agent`, `model`, `subagent` | Only built-in `init` / `review` and MCP prompts | [Commands](open:agent-02-commands-skills-subagent) |
| `skills` | String array of extra skill paths or index URLs | Only config and compatibility directories are scanned | [Skills](open:agent-02-commands-skills-subagent) |
| `references` | Map keyed by name: a string (directory or repository) or `{ path }` / `{ repository, branch? }`, optionally with `description`, `hidden` | No external references | [Configuration System](open:extend-01-config) |
| `plugins` | Plugin target strings or `{ package, options }`; a leading `-` removes one | Only auto-discovered and built-in plugins | [Plugins](open:extend-02-plugins-mcp) |
| `mcp` | `timeout` (`startup` / `catalog` / `execution`) and `servers` (local / remote configs) | No MCP servers | [MCP](open:extend-02-plugins-mcp) |
| `compaction` | `auto`, `background`, `keep.tokens`, `buffer` (such as `"20%"` or a token count) | `auto: true`, `background: true`, `keep: 15000`; `buffer` reserves `max(15%, 16k)` | [Summary Compaction](open:09-compaction-summary) |
| `tool_output` | `max_lines`, `max_bytes` | `2000` lines, `51200` bytes (50 KiB); over-limit output keeps head and tail halves | [Tool Output](open:07-limits-media-tools) |
| `media.image` | `auto_resize`, `max_width`, `max_height`, `max_base64_bytes` | `true`, `2000`, `2000`, `5 MiB` | [Tool Output and Media](open:07-limits-media-tools) |
| `warming` | Boolean or `{ prompt, interval, duration }`; `interval` may be `"auto"` | `false` (no keep-alive) | [Caching and Provider Adaptation](open:11-caching-providers) |
| `shell` | Executable path | `ShellSelect` picks from `/etc/shells` etc. (fish and nu are refused) | [Shell and Permission Engine](open:tools-02-shell-permissions) |
| `formatter` | Boolean or map per formatter: `{ disabled, command, environment, extensions }` | No formatters enabled; `true` enables built-in formatters whose tools are installed | [Formatting and LSP](open:extend-02-plugins-mcp) |
| `lsp` | Boolean or map per server: `{ command, extensions, disabled, env, initialization }` | Built-in configuration | [Formatting and LSP](open:extend-02-plugins-mcp) |
| `snapshots` | Boolean | `true` (used for undo/revert snapshots) | [Revert and Retention](open:session-02-jobs-revert-retention) |
| `worktree.directory` | Parent directory for new worktrees (relative to the primary checkout, or `~/…`) | Default strategy directory | [Server and Clients](open:server-02-clients-automation-runtime) |
| `watcher.ignore` | Glob string array | No extra ignores | [Configuration System](open:extend-01-config) |
| `websearch` | `false` or `{ provider: "random" | "<id>" }` | No default provider (uses a saved choice, or the user/client picks one) | [Tool Registry](open:tools-01-tool-registry) |
| `update` | `"disable"` / `"notify"` / `"auto"` | Host default | [Server and Clients](open:server-02-clients-automation-runtime) |
| `share` | `"manual"` / `"auto"` / `"disabled"` | Retained in schema and normalization only; 2.6.x core no longer consumes it (session sharing was removed) | [Configuration System](open:extend-01-config) |
| `enterprise.url` | Enterprise sharing service URL | Not enabled | [Server and Clients](open:server-02-clients-automation-runtime) |
| `username` | Display name and telemetry identity | System/host default | — |
| `timezone` | IANA time zone name, such as `Asia/Shanghai` | Server local zone (used for schedules) | [Server and Clients](open:server-02-clients-automation-runtime) |
| `automations` | Boolean | `true` | [Server and Clients](open:server-02-clients-automation-runtime) |
| `experimental` | Booleans per flag, `all_flags`, `subagent_depth`, `location_idle_timeout`, `machine_relays`, `video_generate` / `image_generate`, etc. | Determined by the Flag channel defaults | [Configuration System](open:extend-01-config) |

## 4. Permissions and Policies: Who Decides What Can Happen

Permissions and policies are two mechanisms with different jobs:

- **`permissions` (tool-level rules)**: an ordered array of `{ action, resource, effect }`. `action` is a tool name or pseudo-action (`read`, `edit`, `write` also checks `edit`, `patch`, `shell`, `glob`, `grep`, `webfetch`, `websearch`, `question`, `subagent`, `skill`, `execute`, `external_directory`, etc.), `resource` supports wildcards, and `effect` is `allow` / `ask` / `deny`. **The last matching rule wins**: top-level `permissions` are appended after every agent's rules, and session rules layer on top of those; a saved "Allow always" can only turn `ask` into `allow`, never overturn `deny`.
- **`policies` (organization-level resource policies)**: only `allow` / `deny`, where `action` is the kind of controlled resource: `provider.use`, `tool.use`, `experimental.tool.auto`, `experimental.permission.save`, `experimental.server.pair`, `integration.connect`, `integration.use`, `mcp.use`, `skill.use`, `plugin.use`, `websearch.use`. Policies from managed sources are evaluated separately and first; project files cannot override them.

```jsonc
{
  "permissions": [
    { "action": "shell", "resource": "*", "effect": "ask" },
    { "action": "shell", "resource": "git status*", "effect": "allow" },
    { "action": "shell", "resource": "git diff*", "effect": "allow" },
    { "action": "read", "resource": "*.env", "effect": "ask" }
  ],
  "policies": [
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "anthropic", "effect": "allow" }
  ]
}
```

For path actions (`read`, `edit`, `external_directory`), `~` / `$HOME` in `resource` expands to the current user's home directory and matching is case-insensitive by default (macOS / Windows); for `shell`, `resource` is raw shell text with no path expansion. The full evaluation chain, opaque commands, and `Unattended` rules are covered in [Shell and Permission Engine](open:tools-02-shell-permissions).

## 5. Agent Identity and Prompts: Which Field to Change

Built-in agents are registered by `plugin/agent.ts` and `plugin/plan.ts`; config can only override them by ID or remove them with `disabled: true`:

| Agent ID | Mode | Identity and prompt | Permission highlights |
| --- | --- | --- | --- |
| `build` | primary, default | Default system prompt; description "The default agent. Executes tools based on configured permissions." | Default rules + allows `question` |
| `general` | subagent | Default system prompt; general multi-step tasks and parallel research | Default rules + denies `question` |
| `explore` | subagent | `system = PROMPT_EXPLORE` (read-only search specialist, replaces the default prompt entirely) | `* deny` first, then allows `read` / `grep` / `glob` / `shell` / `webfetch` / `websearch` etc.; `.env*` reads are `ask`; denies `subagent` |
| `plan` | primary | `instructions = { selected, unselected }`: injects read-only planning instructions when entering Plan mode, and sends "no longer in Plan mode" when switching away | Allows `question`; `edit` denied overall except `~/.opencode/plan/*` |
| `compaction` | primary + hidden | No `system`; only used to pick a dedicated model for summaries | Default rules |
| `title` | primary + hidden | `system = PROMPT_TITLE` (3–5 word title with examples) | Everything denied |
| `summary` | primary + hidden | `system = PROMPT_SUMMARY` (PR-description style summary) | Everything denied |

The fields that decide "who an agent is and what it says" come in two layers:

- **Identity**: `name` (writable in Markdown front matter; JSON overrides only set `description`, `color`, `hidden`), `description` (shown in the picker and the subagent list), `mode` (`primary` / `subagent` / `all`), `hidden`, `color`, `steps`. The agent ID comes from the `agents` key or the Markdown file name.
- **Prompt and model**: `system` **replaces** the default system prompt entirely (its presence skips model-specific templates, though the `# Your Model` identity block is still inserted); `instructions` is an instruction source layered on top of the prompt (`core/agent`) and is used by plugins and the built-in `plan` outside the JSON config schema — `opencode.json` and Markdown agent files do not expose an `instructions` field, so to add without replacing use top-level `instructions` files or a plugin. `model`, `request` (`headers` / `body`), and `permissions` decide which model it uses, what request overrides it carries, and its permissions.

For the section-by-section default prompt, model specialisation, and loading order see [System Prompt](open:06-system-prompt); for agent fields, load order, and subagent dispatch see [Agent Fields](open:agent-01-agent-model) and [Commands, Skills, and Subagents](open:agent-02-commands-skills-subagent).

Separately, `identities` configures **company identity providers** (not agent identity): `oidc` signs in through OpenID Connect, and `command` runs a command that prints a token; a provider or remote MCP server that writes `identity: "<id>"` in its own config sends that identity's token as `Authorization: Bearer`, so one sign-in can be shared across providers and MCP servers. See [Providers and Models](open:model-01-providers-models-auth).

## 6. LLM / Providers: Where Models Come From

Model resolution order is: session explicit model → `agent.model` → the model last used by that session → resolver fallback (configured `model` → model used by the most recent unarchived session → first available chat model). LLM config concentrates in four places:

- **`model`**: the default model, either the `provider/model#variant` shorthand or an explicit `{ providerID, model, variant }` object.
- **`providers.<id>`**: declare or override a provider. `package` names the integration package (built-in `@opencode/ai/providers/*`, a `file://` module, or an npm package); `settings` such as `baseURL`, `apiKey`, and timeout/encoding/transport/cache/compaction policies are injected into the package; `headers` / `body` override the request; `env` declares usable environment variable names; `models` overrides or adds models; `identity` binds an entry from `identities`; `discovery` pulls the model list from the gateway (`openai` / `openrouter` / `litellm`); `canonical` points a custom ID at another provider's catalog.
- **`providers.<id>.models.<id>`**: model-level overrides including `modelID` (an alias pointing at the original model), `name`, `family`, `capabilities` (`tools`, `input` / `output` modalities, `temperature`, `reasoning`), `limit` (`context` / `input` / `output`), `cost` (input/output/cache read-write prices and context tiers), `variants`, `settings` / `headers` / `body`, `disabled`, `package`, `releaseDate`, `realtime`.
- **`websearch`**: `false` disables the web search tool, `{ provider: "random" }` reuses one random available provider, or name a provider ID.

The shared fields of `Provider.Settings` (the `settings` common to provider / model / variant): `timeout`, `headerTimeout`, `chunkTimeout`, `compaction` (`{ type: "summary" | "native" }`), `cache` (`ttl` such as `"5m"` / `"1h"`, `warming` boolean or `{ interval, duration }`), `transport` (`"http"` / `"websocket"`), `encoding` (`"zstd"` / `"gzip"` / `"none"`), `tls` (`cert` / `key` / `passphrase`, often with `{file:…}`); every other key is passed to the package as-is (such as `baseURL`, `apiKey`, `region`). Credentials are not written directly into JSON: sign in through `/connect` to save them in the credential table, or use `env` / `{env:…}` substitution. For the mechanics see [Providers and Models](open:model-01-providers-models-auth).

## 7. Context, Compaction, and Tool Environment

- **`compaction`**: `auto` controls automatic compaction, `background` pre-writes a summary in the background as auto-compaction approaches, `keep.tokens` is the recent-history budget kept after compaction, and `buffer` is the room reserved below the context window (a percentage string `"1%"`–`"99%"` or a token count; when unset `calculateCeiling` reserves `max(15%, 16k)`, or only 15% when the window is below 32k). See [Summary Compaction](open:09-compaction-summary) and [Background and Native Compaction](open:10-compaction-background-native).
- **`tool_output`**: tool output exceeding `max_lines` or `max_bytes` keeps head and tail halves, with the full output written to disk and retained for 7 days; see [Tool Output and Media](open:07-limits-media-tools).
- **`media.image`**: image input switches and limits; when `auto_resize` is on it tries resizing first, otherwise images over `max_base64_bytes` are refused; see [Tool Output and Media](open:07-limits-media-tools).
- **`warming`**: sends keep-alive requests for recently active sessions so the prompt cache does not expire; can be overridden per provider / model through `settings.cache.warming`; see [Caching and Provider Adaptation](open:11-caching-providers).
- **`shell` / `formatter` / `lsp` / `snapshots` / `worktree.directory` / `watcher.ignore`**: environment parameters for execution and editing tools; `formatter`'s `command` uses `$FILE` as the file placeholder; `watcher.ignore` is appended to the Location watcher's ignore list; see [Shell and Permission Engine](open:tools-02-shell-permissions) and [Formatting and LSP](open:extend-02-plugins-mcp).

## 8. Defaults and Off-by-Default List

| Config | Default behavior when unset |
| --- | --- |
| `compaction` | `auto: true`, `background: true`, `keep.tokens: 15000`; `buffer` gives `window - max(floor(window × 0.15), window >= 32000 ? 16000 : 0)` |
| `tool_output` | `max_lines: 2000`, `max_bytes: 51200` (50 KiB) |
| `media.image` | `auto_resize: true`, `max_width: 2000`, `max_height: 2000`, `max_base64_bytes: 5 MiB` |
| `snapshots` | `true` |
| `warming` | `false`; when enabled `interval: "auto"` (90% of the model's cache TTL, or 4 minutes without one) and `duration: "30 minutes"` |
| `automations` | `true` |
| `mcp.timeout` | `startup` 30 seconds, `catalog` 30 seconds, `execution` 12 hours (10 minutes for calls attached to an existing session); the numbers in examples are only illustrative |
| `mcp.servers.<name>.pool` | remote defaults to `true`, local to `false`; `codemode` defaults to `true`; `protocol` defaults to `"auto"` |
| `agents` | Seven built-in agents; a new custom agent defaults to `mode: "primary"`, permissions allowing `*` with `*.env` / `*.env.*` as `ask` and `*.env.example` as `allow` |
| `permissions` | With no matching rule, evaluation yields `ask`; the default agent ruleset has a `* allow` fallback, and top-level `permissions` are appended after it |
| `experimental` flags | Except opt-in-only flags, on by default in local and dev builds and off in release builds |
| `subagent_depth` | `2` |
| `location_idle_timeout` | `"60 minutes"`; `false` means never unload |

**Opt-in-only flags that must be enabled explicitly**: `todo`, `codemode_wait`, `env_secrets`, `model_speeds`, `idle_compaction` — even local/dev builds do not turn these on by default; they must be named in `experimental.<key>` or `OPENCODE_FLAGS`. **Never available in release builds**: `opencode_api` (localOnly). `experimental.all_flags: true` or `OPENCODE_FLAGS=all` turns on all other flags (except opt-in-only), and an explicit per-flag setting takes precedence over `all_flags`. For the full registry see [Configuration System](open:extend-01-config) and `packages/schema/src/config/flag.ts`.

## 9. Source Index

- Top-level schema and domains: `packages/schema/src/config.ts`, `packages/schema/src/config/{agent,model,provider,compaction,media,tool-output,shell,formatter,lsp,mcp,plugin,policy,reference,command,websearch,worktree,warming,watcher,identity,experimental,flag}.ts`
- Runtime structures and defaults: `packages/schema/src/{agent,permission,provider,model,mcp}.ts`
- Config loading and observers: `packages/core/src/config.ts`, `config/{discovery,normalize,variable,markdown}.ts`, `config/plugin/{agent,command,skill,instruction,provider,identity,mcp,formatter,observers,source}.ts`
- Built-in agents and permission defaults: `core/plugin/agent.ts`, `core/plugin/plan.ts`, `core/agent.ts`, `core/permission.ts`, `core/permission/policy.ts`
- Context-related defaults: `core/session/compaction.ts` (`RESERVE_SHARE` / `RESERVE_MIN`), `core/tool-output.ts`, `core/image.ts`, `core/plugin/warming.ts`
