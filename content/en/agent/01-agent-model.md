---
level: beginner
minutes: 6
summary: Agent fields, built-in roles, config loading, and selection rules.
tags: [Agent, Config, Permission, Model]
questions:
  - Which fields define an Agent?
  - What is the difference between the built-in build / general / explore agents?
  - Where do custom Agent Markdown files go, and how are they merged?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Agent Model: Fields, Built-in Roles, and Loading

> Corresponding source: `packages/schema/src/agent.ts`, `packages/core/src/agent.ts`, `plugin/agent.ts`, `config/plugin/agent.ts`, `session/context.ts` (agent instructions and tool filtering)

An Agent is the configuration unit for "how a session thinks and acts" in OpenCode: it determines the system prompt, instruction deltas, model, tool permissions, and which subagents can be called. At runtime all Agents live in `Agent.Service` state, can be `transform`ed by config and plugins, and support hot reload.

## 1. Fields of `Agent.Info`

```ts
type Agent.Info = {
  id: Agent.ID
  name: string
  model?: Model.Ref              // "provider/model#variant"
  request: {                     // config layer only copies headers / body (no settings); not yet consumed by v2.6.4 request path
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
- **`request`**: the config layer only copies headers / body into `Agent.Info.request` (`Config.Provider.Request` has no `settings`); request paths such as `ModelResolver` in v2.6.4 do not read it yet.

## 2. Built-in Agents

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

## 3. Selecting the default Agent

`Agent.Service`'s `select` / `resolve` choose the default in this order:

```text
configured default_agent (if selectable)
  → built-in build (if selectable)
  → first agent with mode != "subagent" and hidden == false
```

The order returned by `list()` puts the selected default agent first (the UI dropdown uses it directly). When creating a session you can explicitly specify an agent, written to `session_v2.agent`; afterwards `switchAgent` emits a `session.agent.selected` event and updates the projection (see [Event Stream and Projection](open:session-01-event-store)).

## 4. Config and Markdown loading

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

## 5. How an Agent affects context

During request assembly (`session/context.ts`):

- **System prompt**: `baseTranscript` chooses between `agent.system` and the default `SessionSystemPrompt` (`agent.system` replaces the default prompt entirely and skips model-specific prompts). `agent.instructions` enters the instruction system as the `core/agent` instruction source, and selection/deselection notifies the model via deltas (see [Instruction System](open:05-instructions)). For the default prompt, model specialisation, and the full loading pipeline, see [System Prompt](open:06-system-prompt).
- **Tool snapshot**: `Tool.snapshot(policy, options)` filters tools using the effective permissions of the current agent and session; the `subagent` tool description ends with the list of available subagents; the tool is hidden when the subagent depth limit is reached; when Code Mode is on, tools are trimmed according to `full_codemode` and model policy (models with `usesPatch` such as GPT-5+ hide `edit/write` and expose only `patch`; other models hide `patch` and expose `edit/write`).
- **Model and parameters**: resolution order is session explicit model → agent-configured `model` → model used by the most recent run of that session (`SessionStore.lastModel`) → resolver fallback; `agent.request` currently does not participate in request merging.
- **Steps**: `agent.steps` limits the step budget of a single execution; `build` and others are unlimited by default and controlled by global logic instead.

## 6. Relation to neighboring modules

- **Models and Providers**: an agent's `model` is just a `Model.Ref`; actual availability, variants, and authentication are determined by [Providers and Model Resolution](open:model-01-providers-models-auth).
- **Tools and permissions**: an agent's `permissions` are the base layer of the permission policy; session permissions and saved grants are layered on top to produce the final `allow / ask / deny`.
- **Subagents and skills**: `subagent` / `general` / `explore` are just particular uses of ordinary agents; dispatch, depth, and reporting mechanisms are covered in [Commands, Skills, and Subagent Orchestration](open:agent-02-commands-skills-subagent).

## 7. Source Index

- Corresponding source: `packages/schema/src/agent.ts`, `packages/core/src/agent.ts`, `plugin/agent.ts`, `config/plugin/agent.ts`, `session/context.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.4, commit `a448ad5c1c`)
