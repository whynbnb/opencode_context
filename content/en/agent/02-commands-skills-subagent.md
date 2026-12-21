---
level: advanced
minutes: 7
summary: Slash commands, skill discovery and loading, and subagent dispatch and reporting.
tags: [Commands, Skills, Subagent, MCP]
questions:
  - How do you write a custom slash command, and how are arguments substituted?
  - Where are skills (SKILL.md) discovered, and when do they enter context?
  - How are subagents spawned, and what are the depth limit and reporting mechanisms?
source: OpenCode v2.6.7 (adc7011828)
---
# Commands, Skills, and Subagent Orchestration

:::card Three injection points
- **Command**: turns a template text into a user message.
- **Skill**: puts an on-demand manual into context.
- **Subagent**: opens an independent child session to do a subtask.
:::

:::detail Scope and source
> Corresponding source: `packages/core/src/command.ts`, `plugin/command.ts`, `config/plugin/command.ts`, `skill.ts`, `skill/*`, `config/plugin/skill*.ts`, `plugin/skill.ts`, `tool/plugin/{subagent,skill}.ts`, `session/subagent-*.ts`, `session/subagent-depth.ts`

All three are ways to "inject preset behavior into a session", but at different injection points: a Command turns a template text into a user message; a Skill puts an on-demand manual into context; a Subagent opens an independent session to do a subtask.
:::

## 1. Commands: a slash command is a template

:::card Three sources
- Built-in commands: `init` and `review`, with template placeholders.
- MCP prompts: named `<server>:<prompt>` and validated for arguments.
- Config and files: the `commands` field or Markdown command files.
:::

:::card Template expansion
- Supports `$ARGUMENTS`, `$1…$9`, and inline shell precomputation.
- When no placeholder appears and input is non-empty, arguments are appended.
:::

:::card Execution and child sessions
- Resolves target agent and model, overriding the current selection as needed.
- `subagent: true` or a subagent agent creates a child session; otherwise enqueues a normal prompt.
:::

:::detail Command registration, templates, and execution flow
`Command.Service` is just a registry: each command has `name`, an optional `description`, and `execute(input)`, where `input` carries `{ sessionID, prompt, delivery }` (`prompt.text` is the argument text the user typed after `/name`). Commands come from three sources:

| Source | Definition location | Notes |
| --- | --- | --- |
| Built-in commands | `plugin/command.ts` + `plugin/command/*.txt` | `init` (bootstraps `AGENTS.md`) and `review` (reviews changes, supports commit / branch / PR); `${path}` in the template is replaced with the project directory; arguments are appended after the template (replaced in place if `$ARGUMENTS` is present) |
| MCP prompts | prompts exposed by connected MCP servers | Command name is `<server>:<prompt>` (invalid characters replaced with `_`); required arguments are validated against the declaration, reporting a usage error when missing; after calling `mcp.prompt()`, the returned text messages are concatenated into the prompt |
| Config and files | the `commands` field in `opencode.json`; `command/**/*.md`, `commands/**/*.md` under config directories | Markdown frontmatter is `ConfigCommand.Info`: `description`, `agent`, `model`, `subagent` (legacy alias `subtask`); the body is `template`; the command name is the relative path with `.md` removed (e.g. `git/review.md` → `git/review`) |

Markdown command templates are expanded in `evaluateTemplate` in `config/plugin/command.ts`:

```text
$ARGUMENTS      the entire raw argument string
$1 … $9         the Nth argument split on whitespace (preserving spaces inside quotes and [Image N] placeholders)
                the last positional placeholder consumes all remaining arguments
!`shell cmd`    runs the command in the current project directory and replaces it in place with stdout/stderr (concurrency 2)
```

Expansion rules: when the template contains **neither** `$N` **nor** `$ARGUMENTS` and the user input is non-empty, the input is appended to the end of the template; otherwise placeholders are substituted: the last positional placeholder absorbs all remaining arguments (`args.slice(last - 1).join(" ")`), and out-of-range positional placeholders are replaced with an empty string.

At execution time (`config/plugin/command.ts`):

- Resolve the target `agent` (command-specified takes precedence) and `model` (command-specified > the command agent's model > the currently selected agent's model > parent session model).
- If `subagent: true` or the target agent's `mode === "subagent"`, the command is **not** sent to the current session; instead a child session with `parentID` pointing to the current session is created, the template text is prefixed with a line `You are a subagent spawned by another session.`, sent as the prompt, and a `subagent` recovery job is registered.
- Otherwise switch the current session's agent / model as needed and enqueue the expanded text as an ordinary prompt. The command itself only "turns input into another piece of input"; message, delivery, and context mechanisms are fully reused from the session main path.
:::

## 2. Skills: on-demand manuals

:::card Skill format and discovery
- A skill is a directory with `SKILL.md` or a flat `*.md`, carrying `name` and `description`.
- Scans config directories up to 6 levels deep, ignoring hidden dirs, and can add paths or URLs.
- Built-in virtual skills include `opencode` and `report`.
:::

:::card Catalog injection
- Skills not denied by policy and not opted out of auto-invoke enter the `<available_skills>` catalog.
- It joins the instruction system as the `core/skill-guidance` source with delta updates.
:::

:::card On-demand reading
- Calling the `skill` tool returns a `<skill_content>` block with body and attachment list.
- User-triggered skills inject the same block shape.
:::

:::detail Skill scanning, catalog, and reading details
A skill is a directory containing `SKILL.md` (or a flat `*.md`), whose frontmatter has `name` and `description`, optionally `metadata.opencode/autoinvoke` or `disable-model-invocation`. `config/plugin/skill*.ts` scans config directories (`SkillScan.scan`, up to 6 levels deep, ignoring hidden directories; encountering `SKILL.md` marks a skill directory root); the `skills` config item can also add local paths or URLs (`SkillDiscovery.pull` fetches `index.json`, downloads to the cache directory, and validates safe paths). The built-in plugin `opencode.skill` also registers two virtual skills: `opencode` (answers questions about OpenCode itself) and `report` (collects diagnostics and files an issue).

Skills enter context in two steps:

1. **Catalog injection**: `SkillInstructions` organizes skills that are not denied by the current permission policy and have `autoinvoke !== false` into an `<available_skills>` catalog (each item has `id / name / description`), entering the instruction system as the `core/skill-guidance` instruction source. Adding, removing, or changing skills triggers instruction delta notifications (see [Instruction System](open:05-instructions)).
2. **On-demand reading**: when the model (or user) calls the `skill` tool with a skill ID (virtual files in the form `skill://<id>/<file>` are read by the `read` tool), `Skill.toModelOutput` returns a `<skill_content name="…">` block: body + skill catalog / `skill://` address + a list of up to 10 attached files. When the user triggers a skill directly in a message, the injected `skill_content` block has the same shape, and the model does not need to call the `skill` tool again. Permissions are controlled by the `skill` action and the `skill.use` policy (see [Shell and Permission Engine](open:tools-02-shell-permissions)).
:::

## 3. Subagents: spawning, limits, and reporting

:::card Tool interface and context
- Input has `agent`, `description`, `prompt`, and optional `model` and `sessionID`.
- The child session is a fresh context, inheriting only parent metadata and permissions.
:::

:::card Background execution and follow-ups
- The call returns `sessionID` immediately; when idle, the child reports a synthetic message.
- Passing the same `sessionID` continues the conversation; a running child joins its current turn.
:::

:::card Depth and model
- `experimental.subagent_depth` defaults to 2 generations; beyond it errors and hides the tool from snapshots.
- Model resolves parameter → subagent config → parent session and is validated as available.
:::

:::card Permissions and report flow
- Checks `subagent` permission before dispatch; primary-mode agents are rejected at execution.
- Completion reports write to the background job; checkpoints may list `<subagents>`.
:::

:::detail Subagent dispatch, limits, and report mechanism
The `subagent` tool (`tool/plugin/subagent.ts`) hands work to an **independent child session**:

```ts
// input
{ agent: string, description: string, prompt: string, model?: string, sessionID?: string }
// output
{ sessionID: SessionID, status: "running", output: string }
```

- **Fresh context**: the child session is not a fork; only `parentID`, Location, permissions, and metadata are inherited from the parent session, and history starts from zero; system prompt, tools, instructions, and compaction are all assembled independently for the subagent agent (see the "Subagent Context" section in [Execution Lifecycle](open:04-step-lifecycle) for details).
- **Always runs in the background**: the call returns `sessionID` immediately; when the child session first becomes idle (and after each subsequent turn's follow-up work becomes idle), the parent session receives a synthetic message `<background-result kind="subagent">`. When the `subagent_join` flag is on, the subagent waits for its own unfinished **non-durable** background work (regular shell, grandchild agents, pending inbox, etc.) to finish before reporting, and stops providing the `wait` tool; durable shells are excluded from blockers and can keep running past the report.
- **Follow-up conversation**: passing the same `sessionID` to the `subagent` tool again sends a follow-up message to the existing child session; for a running subagent this joins its current turn rather than starting another session.
- **Depth limit**: `SubagentDepth.reached` walks `experimental.subagent_depth` (default 2) generations up from the current session along `parentID`; once the limit is reached, execution of the `subagent` tool directly errors with `Subagent depth limit reached`, and context assembly also hides the tool from the snapshot (see [Request Anatomy](open:02-request-assembly)).
- **Model resolution**: the `model` parameter (must be a chat model, `provider/model#variant` format) > the subagent agent's configured model > the parent session model (OpenAI `persistent` reasoning variants degrade to the regular variant); `resolveModelRef` verifies that the model exists and is available.
- **Permissions**: before dispatch, `permission.assert({ action: "subagent", resources: [agent.id], save: [agent.id] })` is run against the parent session; the execution path rejects agents with `mode === "primary"`; agents that are `hidden` or denied by the current policy do not appear in the `Available subagents` list at the end of the tool description (execution does not separately check `hidden`).
- **Result flow**: `SubagentJob` handles the recovery job and completion report; `SubagentReport.prepare` uses `SessionBackground.outstanding` to check whether the child session still has unfinished non-durable background work; `Job.prepareSubagentReport` / `recordSubagentReport` mark the background Job as reported and write an outbox row into the `job` table; the parent-side synthetic message `<background-result kind="subagent">` (with `state="running"` and a wait list when there is unfinished work, otherwise giving the final result) is written by `SubagentCompletion.deliver` through `sessions.synthetic`. When the `compaction_jobs` flag is on, a checkpoint compacted by the parent session carries a `<subagents>` list (running direct child sessions + up to 10 most recently idle, capped at 20 total), so the model still knows these subagents exist after compaction and can continue the conversation with `sessionID` later. For the full SubagentJob cycle, held/recheck, `state="running"` reports and cancellation semantics see [Subagents: Dispatch, Background Collaboration and Reports](open:agent-03-subagents).
:::

## 4. How the three work together

:::card Choosing a mechanism
- Reusable prompts with arguments and precomputation: use a Command.
- Domain manuals read in full on demand: use a Skill.
- Parallelism, isolated context, specialized roles: use a Subagent.
:::

:::detail Collaboration table and cross-module links
| Need | Recommended mechanism | Injection point |
| --- | --- | --- |
| Reusable prompt/workflow entry with arguments and shell precomputation | Command | Becomes a user message entering the current session or a new child session |
| Domain knowledge/runbook, full text read only when needed | Skill | Catalog persists in instruction context, body loaded on demand via the `skill` tool |
| Parallelism, isolated context, specialized roles | Subagent | New child session + synthetic report flowing back to the parent session |

Subagent context isolation, the post-compaction `<subagents>` list, and report synthesis belong to context mechanisms, see [Execution Lifecycle](open:04-step-lifecycle); child session storage and `parent_id` projection are in [Event Stream and Projection](open:session-01-event-store); dispatch goes through the permission engine, see [Shell and Permission Engine](open:tools-02-shell-permissions).
:::

## 5. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/command.ts`, `plugin/command.ts`, `config/plugin/command.ts`, `skill.ts`, `skill/*`, `config/plugin/skill*.ts`, `plugin/skill.ts`, `tool/plugin/{subagent,skill}.ts`, `session/subagent-*.ts`, `session/subagent-depth.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
