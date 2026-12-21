---
level: beginner
minutes: 6
summary: Agent fields, built-in roles, config loading, and selection rules.
tags: [Agent, Config, Permission, Model]
questions:
  - Which fields define an Agent?
  - What is the difference between the built-in build / general / explore agents?
  - Where do custom Agent Markdown files go, and how are they merged?
source: OpenCode v2.6.7 (adc7011828)
---
# Agent Model: Fields, Built-in Roles, and Loading

:::card What an Agent is
- Decides a session's system prompt, instruction deltas, model and tool permissions.
- Lives in `Agent.Service` at runtime; config and plugins can transform it and it hot-reloads.
:::

:::detail Scope and source
> Corresponding source: `packages/schema/src/agent.ts`, `packages/core/src/agent.ts`, `plugin/agent.ts`, `config/plugin/agent.ts`, `session/context.ts` (agent instructions and tool filtering)

An Agent is the configuration unit for "how a session thinks and acts" in OpenCode: it determines the system prompt, instruction deltas, model, tool permissions, and which subagents can be called. At runtime all Agents live in `Agent.Service` state, can be `transform`ed by config and plugins, and support hot reload.
:::

## 1. Fields of `Agent.Info`

:::card Basic info
- `id`, `name`, and `description` identify and describe the Agent.
- `model` is a `provider/model#variant` reference.
:::

:::card Mode and prompts
- `mode` allows primary-only, subagent-only, or both.
- When `system` is present it replaces the default prompt entirely, not appended.
- `instructions` is what layers instruction sources on top.
:::

:::card Permissions and request config
- `permissions` is an ordered ruleset evaluated last-match-wins at runtime.
- `request` only stores headers / body and is not consumed yet in v2.6.7.
- `steps` limits the step budget of a single execution.
:::

:::detail Full Agent.Info fields and notes
```ts
type Agent.Info = {
  id: Agent.ID
  name: string
  model?: Model.Ref              // "provider/model#variant"
  request: {                     // config layer only copies headers / body (no settings); not yet consumed by v2.6.7 request path
    headers: Record<string, string>
    body: Record<string, unknown>
  }
  system?: string                // when present, replaces the default system prompt entirely (not appended)
  instructions?: string | { selected: string; unselected: string }
  description?: string           // description for the parent agent / user
  mode: "subagent" | "primary" | "all"
  hidden: boolean
  color?: string
  steps?: number                 // step limit for a single execution of this agent
  permissions: Permission.Ruleset
}
```

- **`mode`**: `primary` can only be used as the main session agent; `subagent` can only be used by the `subagent` tool / child sessions; `all` allows both. The selection list filters out `subagent` and `hidden`.
- **`system` vs `instructions`**: when `system` is present it **entirely replaces** the default harness prompt (`baseTranscript` picks one of the two); `instructions` is what adds instruction sources on top of the prompt (`core/agent`), appearing/disappearing as an instruction delta with the "currently selected agent" (the string form receives a stop-applying update when switching away; the `{ selected, unselected }` form sends both text segments as-is).
- **`permissions`**: an ordered ruleset (`{ action, resource, effect }`, where `effect` is `allow | ask | deny`). Runtime evaluation is last-match-wins: later-loaded / more specific rules override earlier ones; session-level permissions are layered on top of agent permissions (see [Shell and Permission Engine](open:tools-02-shell-permissions)).
- **`request`**: the config layer only copies headers / body into `Agent.Info.request` (`Config.Provider.Request` has no `settings`); request paths such as `ModelResolver` in v2.6.7 do not read it yet.
:::

## 2. Built-in Agents

:::card Default primary agent
- `build` is the default agent (`Agent.defaultID`) and exposes `allow` for `question`.
:::

:::card Subagent roles
- `general` handles general multi-step tasks and parallel research; `question` is denied.
- `explore` is a read-only search specialist with its own prompt and allowlist permissions.
:::

:::card Hidden agents and defaults
- `compaction`, `title`, and `summary` are hidden; the latter two deny all permissions.
- `Agent.default` allows everything by default, but reading sensitive `.env` files asks for confirmation.
:::

:::detail Built-in role list and defaults
`plugin/agent.ts` registers built-in roles at startup (can be overridden by config):

| ID | mode | Key characteristics |
| --- | --- | --- |
| `build` | primary | Default agent (`Agent.defaultID`); name "Build"; exposes `allow` for the `question` tool |
| `general` | subagent | General multi-step tasks / parallel research; `question` is `deny` |
| `explore` | subagent | Read-only search specialist with its own `PROMPT_EXPLORE`; permissions start with `* deny` then allow `read / grep / glob / shell / webfetch / websearch` individually, `subagent` is `deny`, reading `.env*` is `ask`; when `full_codemode` is on, additionally allows `execute` |
| `compaction` | primary + hidden | Hidden agent used for summary-style compaction requests |
| `title` | primary + hidden | Generates session titles from the first user message / recent conversation; all permissions `deny` |
| `summary` | primary + hidden | Generates a summary of session changes (PR description style); all permissions `deny` |

`Agent.default(id)` provides generic defaults: `mode: "primary"`, `permissions` allow `*`, but reading `*.env` and `*.env.*` requires `ask` (`*.env.example` is allowed). So a newly created custom agent is by default "can do the work, but needs confirmation to read sensitive environment files".
:::

## 3. Selecting the default Agent

:::card Selection priority
- First the configured `default_agent` if selectable, then built-in `build`.
- Finally the first non-subagent, non-hidden agent.
:::

:::card List ordering and switching
- `list()` puts the selected default agent first for the UI dropdown.
- A session can specify an agent explicitly; switching emits a selection event and updates projection.
:::

:::detail Default selection order and projection
`Agent.Service`'s `select` / `resolve` choose the default in this order:

```text
configured default_agent (if selectable)
  → built-in build (if selectable)
  → first agent with mode != "subagent" and hidden == false
```

The order returned by `list()` puts the selected default agent first (the UI dropdown uses it directly). When creating a session you can explicitly specify an agent, written to `session_v2.agent`; afterwards `switchAgent` emits a `session.agent.selected` event and updates the projection (see [Event Stream and Projection](open:session-01-event-store)).
:::

## 4. Config and Markdown loading

:::card Config field source
- The `agents` field in `opencode.json` / `opencode.jsonc` overrides definitions by key.
- `disabled: true` removes a built-in or previously defined agent.
:::

:::card Directory scan
- Recursively scans Markdown under `agent/` and `agents/` in config directories.
- The body is forced to be `system`, overriding the same frontmatter field.
:::

:::card Global permissions
- Top-level `permissions` are appended to the end of every agent's permission list.
- `~` / `$HOME` in path-like resources are expanded against the user's home.
:::

:::card Loading order
- Built-in definitions → config documents (low to high priority) → plugin transform edits.
- Config changes trigger hot reload and refresh the UI list.
:::

:::detail Three config sources and loading order
For field-level syntax and complete Markdown / JSON examples see [Configuration Cookbook](open:config-02-examples) and [Configuration Landscape](open:config-01-overview). `config/plugin/agent.ts` watches config changes and reloads `Agent.Service`, from three kinds of sources:

1. **The `agents` field in `opencode.json` / `opencode.jsonc`** (`ConfigAgent.Info`): the key is the agent ID; `disabled: true` removes a built-in or previously defined agent; other fields are shallow-merged onto the existing definition; `model` supports `{ providerID, model, variant? }`.
2. **Directory scan**: recursively scan Markdown under `agent/`, `agents/` in config directories (`.opencode/`, etc.) (`{agent,agents}/**/*.md`); `mode/`, `modes/` scan only direct children (`{mode,modes}/*.md`). The agent ID prefers the frontmatter `name`, otherwise the relative path with directory prefix and `.md` stripped; the body is forced to be `system` (a `system` in frontmatter is overridden by the body); frontmatter may also include `description`, `mode`, `model`, `variant`, `permissions`, `steps`, etc.; unsupported fields only log warnings and do not affect startup.
3. **Global `permissions`**: the top-level `permissions` in config are appended to the end of every agent's permission list (agents added via config also inherit them once first), equivalent to "extra rules shared by all agents"; for path-like actions (`read` / `edit` / `external_directory`), `~` / `$HOME` in resources are expanded against the current user's home, while shell rules keep their original text.

```text
Loading order (later entries override / append):
  agents defined by built-in plugin
  → config documents (one by one from low to high priority)
     · agents field and Markdown files
     · top-level permissions appended to all agents
  → plugin transform edits (editor.update / remove / list)
```

All modifications happen inside `State.transform` edit callbacks; the config watcher `ConfigEntryObserver` triggers `ctx.agent.reload()` when files change, and the UI refreshes the list after receiving the `agent.updated` event.
:::

## 5. How an Agent affects context

:::card System prompt and instructions
- `agent.system` replaces the default prompt and skips model specialisation.
- `agent.instructions` enters as the `core/agent` instruction source via deltas.
:::

:::card Tool snapshot
- Filters tools by the effective permissions of agent and session.
- The `subagent` description lists available subagents; hidden at the depth limit.
- Code Mode trims `edit/write` vs `patch` by model policy.
:::

:::card Model and steps
- Model resolution: session explicit → agent config → last used → fallback.
- `agent.steps` limits a single run; default roles are unlimited.
:::

:::detail Behavior during request assembly
During request assembly (`session/context.ts`):

- **System prompt**: `baseTranscript` chooses between `agent.system` and the default `SessionSystemPrompt` (`agent.system` replaces the default prompt entirely and skips model-specific prompts). `agent.instructions` enters the instruction system as the `core/agent` instruction source, and selection/deselection notifies the model via deltas (see [Instruction System](open:05-instructions)). For the default prompt, model specialisation, and the full loading pipeline, see [System Prompt](open:06-system-prompt).
- **Tool snapshot**: `Tool.snapshot(policy, options)` filters tools using the effective permissions of the current agent and session; the `subagent` tool description ends with the list of available subagents; the tool is hidden when the subagent depth limit is reached; when Code Mode is on, tools are trimmed according to `full_codemode` and model policy (models with `usesPatch` such as GPT-5+ hide `edit/write` and expose only `patch`; other models hide `patch` and expose `edit/write`).
- **Model and parameters**: resolution order is session explicit model → agent-configured `model` → model used by the most recent run of that session (`SessionStore.lastModel`) → resolver fallback; `agent.request` currently does not participate in request merging.
- **Steps**: `agent.steps` limits the step budget of a single execution; `build` and others are unlimited by default and controlled by global logic instead.
:::

## 6. Relation to neighboring modules

:::card Module boundaries
- Model availability and authentication belong to Providers and Model Resolution.
- `permissions` is the base layer of the permission policy.
- Subagent mechanics are an orchestration use of ordinary agents.
:::

:::detail Division of labor with neighbors
- **Models and Providers**: an agent's `model` is just a `Model.Ref`; actual availability, variants, and authentication are determined by [Providers and Model Resolution](open:model-01-providers-models-auth).
- **Tools and permissions**: an agent's `permissions` are the base layer of the permission policy; session permissions and saved grants are layered on top to produce the final `allow / ask / deny`.
- **Subagents and skills**: `subagent` / `general` / `explore` are just particular uses of ordinary agents; dispatch, depth, and reporting mechanisms are covered in [Commands, Skills, and Subagent Orchestration](open:agent-02-commands-skills-subagent).
:::

## 7. Source Index

:::detail Source locations
- Corresponding source: `packages/schema/src/agent.ts`, `packages/core/src/agent.ts`, `plugin/agent.ts`, `config/plugin/agent.ts`, `session/context.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
