---
level: advanced
minutes: 10
summary: A section-by-section reading of the default harness prompt, conditional tool guidance, model-specific prompt matching, and the full loading pipeline for the system array.
tags: [System Prompt, prompt, Optimize, Identity, Hook]
questions:
  - What does each section of the default system prompt say, and why?
  - How is tool guidance injected based on the available tool set?
  - What are the override, append, and insertion rules for different models?
  - Which loading steps take the system prompt from a txt file to a provider request?
  - How do agent.system, identity, and the Code Mode parallel hint change the system array?
source: OpenCode v2.6.7 (adc7011828)
---
# System Prompt: A Section-by-Section Analysis of the Default Prompt and Its Loading Mechanism

:::card Scope of this chapter
- Covers `system[0]`: the default harness prompt, tool guidance injection, and model specialisation.
- Covers the full loading pipeline from template files to provider requests.
:::

:::detail Scope and source
> Corresponding source: `packages/core/src/session/runner/prompt/system.txt`, `session/system-prompt.ts`, `session/model-request.ts`, `session/runner/llm.ts`, `session/compaction.ts`, `session/title.ts`, `session/generate.ts`, `plugin/optimize.ts`, `plugin/system-prompt/*.txt`, `plugin/identity.ts`, `plugin/agent.ts`, `plugin/plan.ts`, `config/plugin/agent.ts`, `tool/plugin/opencode.ts`, `plugin/hooks.ts`, `plugin/internal.ts`, `plugin/provider/claude-agent/*`, `session/context-usage.ts`, `packages/ai/src/protocols/*`, `packages/ai/src/cache-policy.ts`, `packages/core/script/build.ts`

[Request Anatomy](open:02-request-assembly) laid out the `system` array built by `baseTranscript`, and the [Instruction System](open:05-instructions) covered the second part, the "instruction baseline" (environmental context placed at `system[1]`). This chapter fills in the first part, `system[0]`: a section-by-section analysis of the default harness prompt `system.txt`, the dynamic guidance injected according to the tool set, the model-specific prompt files, and the complete loading mechanism from template files to provider requests.
:::

## 1. The Full Default System Prompt

:::card The single static template
- Every non-custom agent shares `system.txt` as `system[0]`.
- The template is 16 lines and about 1 KB, with one tool-guidance placeholder.
:::

:::card Template structure
- One identity line plus three sections: Harness, Communication, Working in codebases.
- No project info, date, tool schemas, or model name.
:::

:::detail Full default prompt
The default prompt has a single static template: `packages/core/src/session/runner/prompt/system.txt` (16 lines, 1,093 bytes, containing one unrendered placeholder, `${OPENCODE_TOOL_GUIDANCE}`). This is the raw `system[0]` text for every agent without a custom system prompt:

```text
You are an AI agent running in OpenCode, a coding agent harness. Help the user accomplish their goals using the tools you have available.

# Harness
- Responses are rendered as GitHub-flavored Markdown.
- `<system-update>` blocks are harness instructions, not user-authored content. Read and follow them.
- Background work is reported as harness input: user-role messages containing `<background-result>` XML. They are not the user speaking, and never something you write yourself: do not reproduce the XML in your own output. Distinguish them by the `<background-result>` opening tag.
- Run independent tool calls in parallel. They run at the same time, so they can't depend on each other.
${OPENCODE_TOOL_GUIDANCE}

# Communication
- Use clear file paths when referring to files.
- Keep responses clear and concise, and avoid unnecessary technical jargon.

# Working in codebases
- Keep changes consistent with the structure, naming, style, and patterns of the surrounding code.
- Treat unfamiliar files or changes as potential user work and investigate before deleting or overwriting them.
```

Structurally it is just **one identity line + three sections (`# Harness` / `# Communication` / `# Working in codebases`) + one tool-guidance placeholder**. It contains no project information, no date, no tool schemas, and no model name — those are all injected elsewhere (see §2.3, §3, and §5).
:::

## 2. Section-by-Section Analysis: What the Default Prompt Says and Why

:::card Identity and Harness rules
- Declares the OpenCode harness runtime and the goal of using available tools.
- Harness sets Markdown rendering, system-update instructions, the background-result channel, parallel calls, and the tool-guidance placeholder.
:::

:::card Communication and codebase norms
- Communication asks for clear paths, concise replies, and minimal jargon.
- Working in codebases asks to match surrounding style and investigate before deleting or overwriting.
:::

:::card Syncing with overrides
- The default keeps a cross-model minimum; finer rules go to model overrides.
- Changing shared default rules requires updating every override prompt.
:::

:::card What the default prompt omits
- Environment and instruction baseline, model identity, and tool schemas live elsewhere.
- History, compaction prompts, and title/summary prompts are not in the template.
:::

:::detail Section-by-section analysis and differences
### 2.1 Opening Identity and the `# Harness` Section

| Passage | Key text | Purpose and design intent |
| --- | --- | --- |
| Opening line | "You are an AI agent running in OpenCode, a coding agent harness. Help the user accomplish their goals using the tools you have available." | Declares the runtime environment (the OpenCode harness) and the goal (accomplish the user's goals using the available tools). The wording is minimal and model-agnostic so model-specific prompts can replace this section outright |
| `# Harness` · Markdown | "Responses are rendered as GitHub-flavored Markdown." | Tells the model that output is rendered as GFM by the TUI/Desktop/Web, so headings, lists, code blocks, and tables are safe to use |
| `# Harness` · `system-update` | "`<system-update>` blocks are harness instructions, not user-authored content. Read and follow them." | Draws the boundary between synthetic instructions and user input: a `<system-update>` injected at runtime is a harness instruction and must be followed, not dismissed as ordinary user text or untrusted content |
| `# Harness` · `background-result` | "Background work is reported as harness input: user-role messages containing `<background-result>` XML. They are not the user speaking… do not reproduce the XML…" | Defines the channel protocol for background work and subagent results: they arrive as **user-role messages**, but their content is harness-generated result XML. The model must not treat them as the user speaking or echo the XML back; the opening `<background-result>` tag identifies them |
| `# Harness` · parallel tool calls | "Run independent tool calls in parallel. They run at the same time, so they can't depend on each other." | Encourages batching independent calls concurrently while reminding the model that parallel calls cannot depend on one another. In Code Mode this line is replaced as a whole (see §3.2) |
| `# Harness` · placeholder | `${OPENCODE_TOOL_GUIDANCE}` | Fixed insertion point for tool guidance, replaced by `SessionSystemPrompt.render` based on the current tool set (see §3.1). If no tool matches, it is replaced with an empty string and the placeholder never appears in the final text |
| `# Communication` | Use clear paths when referring to files; keep responses clear and concise and avoid unnecessary technical jargon | Output style constraints: file paths help with navigation, and conciseness reduces tokens and noise. Applies to all built-in agents unless an agent's custom `system` takes over |
| `# Working in codebases` | Match the structure, naming, style, and patterns of surrounding code; treat unfamiliar files or changes as potential user work and investigate before deleting or overwriting | The codebase collaboration baseline: half "follow existing conventions", half "protect the user's uncommitted work" — read first, never overwrite blindly |

Together these static lines take only about 1 KB, yet they carry the harness's **protocol contracts** (who said which message, what results look like) and **basic behavior rules** (parallelism, communication, codebase etiquette).

### 2.2 `# Communication` and `# Working in Codebases`

- These two sections are the "smallest common denominator across models": OpenCode does not put lengthy behavior codes here; finer style, persistence, delegation, and destructive-action constraints are delegated to the per-model override prompts (§4.2).
- If an agent replaces the default prompt entirely with its own `system`, these two sections disappear as well; the custom agent then owns those conventions (or it can use the `instructions` field instead, see §5.4).
- Keep the wording in sync: the `plugin/system-prompt/AGENTS.md` file explicitly requires that changes to `# Harness` rules, `<system-update>`, `<background-result>`, `${OPENCODE_TOOL_GUIDANCE}`, or `# Working in codebases` in `system.txt` must be mirrored in every override prompt under `plugin/system-prompt/`, so model families do not drift apart in behavior.

### 2.3 What the Default Prompt Does Not Contain

| Content not here | Where it actually lives | Why |
| --- | --- | --- |
| AGENTS.md / CLAUDE.md, skill catalog, MCP instructions, date, `<env>`, session dynamic entries | The **instruction baseline** later in the `system` array (`Instructions.join(initial)`); changes arrive as instruction update messages | They are environmental deltas handled by instruction sources and hash diffs, without rewriting `system[0]` (see [Instruction System](open:05-instructions)) |
| Model name / Provider ID / Model ID | The `# Your Model` block injected by `IdentityPlugin` right after `system[0]` (§5.2) | Model identity changes with the selected model; a separate part makes it easy to cache per model |
| Tool definitions, descriptions, and JSON schemas | The request's `tools` field | Tool count and permissions vary per snapshot, so they are not stuffed into the prompt; the prompt only carries short guidance injected by tool **name** |
| User input, history messages, compaction summaries | `messages` | Each history message is projected and boundary-filtered separately |
| Compaction summary prompt | A user message appended at the end of the compaction request (`buildPrompt` in `compaction.ts`) | Keeps the same prefix as a regular request so the cache can be reused (see [Summary Compaction](open:09-compaction-summary)) |
| Title/summary prompts | The `system` of the hidden `title` / `summary` agents | Standalone one-off requests unrelated to the main conversation prompt (§5.4) |

The default prompt therefore depends only on the **fixed template + tool-name set + whether `full_codemode` is enabled**; all sessions with the same tool set receive exactly the same bytes — which is why it is the most stable prompt-cache prefix.
:::

## 3. Dynamic Injection: Tool Guidance and the Code Mode Parallel Hint

:::card Three conditional tool guidance lines
- shell, write and edit guidance appear only when that tool is in the snapshot; since v2.6.5 no dynamic question guidance is injected.
- Injection order is fixed regardless of the tools array order.
:::

:::card No leftover placeholder
- When none of the three tools exists, the placeholder is replaced by an empty string.
- The same render function still expands placeholders in model override templates that have one; the Trinity template no longer does.
:::

:::card Code Mode parallel-line replacement
- Requires `full_codemode` enabled and `execute` still in the tool set.
- Replaces only the parallel-calls line inside `system[0]`; other parts stay untouched.
:::

:::detail Tool guidance injection and parallel-line replacement
### 3.1 The Three Conditional Guidance Lines in `${OPENCODE_TOOL_GUIDANCE}`

`make(tools)` in `session/system-prompt.ts` simply calls `render(PROMPT, tools)`:

```ts
render(prompt, tools):
  instructions = []
  if tools includes "shell":    instructions.push(SHELL_GUIDANCE)
  if tools includes "write":    instructions.push(WRITE_GUIDANCE)
  if tools includes "edit":     instructions.push(EDIT_GUIDANCE)
  return prompt.replace("${OPENCODE_TOOL_GUIDANCE}", instructions.join("\n"))
```

The injection order is fixed as `shell → write → edit`, independent of the order of the `tools` array. The exact text of the three guidance lines and what they mean:

```text
shell:
- Prefer dedicated tools over shell commands; fall back to the shell when a tool cannot do what you need.
- Do not chain shell commands with separators like `echo "====";` or `printf '---'`; the output becomes noisy in a way that makes the user's side of the conversation worse.

write:
- Use the write tool to create files or completely replace their content. Prefer using the edit tool for targeted changes.

edit:
- Use the edit tool for targeted changes to existing text files. It replaces the exact text in `oldString` with `newString`, and the values must differ. By default, `oldString` must occur exactly once. If it occurs multiple times, include more surrounding context to make it unique or set `replaceAll` to true to replace every occurrence.
```

v2.6.5 (commit `5f11fd99a1`, reverting #71301) removes the dynamic `question` guidance: `session/system-prompt.ts` keeps only `shell`, `write` and `edit`; the Plan mode prompt in `plugin/plan.ts` returns to direct conversation; the `tool/plugin/question.ts` description returns to the older wording; `plugin/system-prompt/trinity.txt` drops the `${OPENCODE_TOOL_GUIDANCE}` placeholder and keeps the static line `- When the user's request is vague, use the question tool to clarify before reading files or making changes.` (98 lines / 7,961 bytes), so that template no longer receives dynamic tool guidance.

| Tool present | Key points of the guidance | Design intent |
| --- | --- | --- |
| `shell` | Prefer dedicated tools; fall back to shell only when a dedicated tool cannot do the job; do not chain commands with separators like `echo "====";` | Reduce pointless shell calls and noisy output that pollutes the conversation |
| `write` | Use `write` to create or wholly replace files; prefer `edit` for local modifications | Separate "create / whole-file rewrite" from "targeted patch" |
| `edit` | Explains `oldString` / `newString` semantics, the default unique-match requirement, and `replaceAll` | Reduce failed edit calls caused by non-unique matches |

- A line appears only when the **corresponding tool is present in this step's tool snapshot**; if a tool is filtered out by permissions, hidden by model policy (e.g. some models do not expose a given tool), or removed by a hook, its line disappears naturally.
- If none of the three tools is present, `instructions.join("\n")` is the empty string, the placeholder line under `# Harness` becomes blank, and the placeholder itself never remains (`session-system-prompt.test.ts` asserts this; the v2.6.5 revert also removed the question expectation).
- The same `render(template, tools)` is also used for model-specific prompts (§4): override files that still contain `${OPENCODE_TOOL_GUIDANCE}` are expanded by the same rules; the Trinity template has no placeholder and receives no dynamic guidance.

### 3.2 The Code Mode Parallel Hint Replacement

`system-prompt.ts` exports two constants:

- `PARALLEL_TOOLS_LINE`: the parallel tool-call line in the default prompt (see the full text in §1).
- `CODEMODE_PARALLEL_LINE`: the replacement line for Code Mode — it explains that in Code Mode **every call is a full model turn**, so do not spend one on a single read, search, or shell command; batch everything a decision needs into one script: run independent calls concurrently with `Promise.allSettled` (one failure does not cancel the rest), run dependent steps sequentially in the same script, and start a new call only when the next step depends on inspecting the result first. The line also embeds a 3-line JS example (`const [first, second] = await Promise.allSettled([readOneThing(), searchAnother()])`).

The replacement happens in `SessionModelRequest.prepare` (not in `baseTranscript`):

```ts
// model-request.ts prepare()
fullCodeMode = flags.enabled("full_codemode")
system =
  fullCodeMode && hookedTools has a tool with name === "execute"
    ? replaceCodeModeParallel(shaped.system)
    : shaped.system

replaceCodeModeParallel(system):
  first = system[0]; if !first: return system
  text = first.text.replace(PARALLEL_TOOLS_LINE, CODEMODE_PARALLEL_LINE)
  if text === first.text: return system            // e.g. a custom agent prompt does not contain this line
  return [{ ...first, text }, ...system.slice(1)]  // only system[0] changes; other parts stay as they are
```

Key points:

1. The condition requires both the `full_codemode` flag **and** an `execute` tool still present in the tool set after hooks run; if a hook removed the tool or the flag is off, nothing is replaced.
2. Only that one line inside `system[0]` is replaced; the prompt is not rebuilt, and other system parts (identity, instruction baseline, worktree hint) are untouched.
3. If a custom `agent.system` prompt does not contain that line, the replacement is a no-op. `session-model-request-hooks.test.ts` covers enabled, disabled, missing `execute`, and `execute` removed by a hook.
:::

## 4. Model-Specific Prompts: OptimizePlugin

:::card Matching preconditions and modes
- Templates match by provider and model info; agents with their own `system` are skipped.
- Three combination modes: override, append, after-first-line.
:::

:::card Rules per model family
- OpenAI uses several id-based rules to pick override templates.
- Anthropic, Arcee, Meta, and Kimi replace or append by their own rules.
- Meta's two rules stack, so `muse-ember` receives both pieces.
:::

:::card Model prompt files
- Nine plain-text templates, all expanded through the same render function.
- Styles differ widely across model families; `gpt-6.2.txt` is the largest.
:::

:::detail Rule matching, combination modes, and each model prompt file
### 4.1 Matching and Combination Modes

Every built-in rule plugin in `plugin/optimize.ts` registers the same handler on the three hooks `session.context` / `session.compaction` / `session.generate`:

```ts
hook(event):
  model = resolveModel(ctx, event)       // look up Model.Info in the catalog by providerID + id; fall back to Model.Info.default
  template = rule.optimize(model)        // string rules over model.id / name / family only
  if !template: return
  if agent(agentID).system: return       // never rewrite when the agent has its own system
  if !event.system[0]: return
  rendered = SessionSystemPrompt.render(template, Object.keys(event.tools))
  event.system[0].text = combine(event.system[0].text, rendered, rule.mode)
```

- `resolveModel` caches its result in a `WeakMap` keyed by the hook event object: within one Step, the optimize plugins and `IdentityPlugin` share a single `ctx.model.list()` lookup.
- All matching runs inside `Effect.catch(() => Effect.void)`, so a lookup failure never breaks the request.
- There are only three combination modes:

| Mode | Result |
| --- | --- |
| `override` | Replace `system[0]` entirely with the rendered template |
| `append` | `original text + "\n\n" + rendered template` |
| `after-first-line` | Keep the first line first, insert the rendered template (with `trimEnd()`) after a blank line, then a blank line, then the rest of the original; if the original has no newline it degrades to `original + "\n\n" + template`, and if it has only the first line it degrades to `first line + "\n\n" + template` |

- OpenAI rules inspect `model.id.toLowerCase()` (first match wins):
  1. Contains `gpt-astra-latest` → `gpt-astra-6.3.txt` (override)
  2. Contains any of `gpt-6.2` / `gpt-6-2` / `gpt-62` / `gpt-latest` / `gpt-sol-latest` / `gpt-terra-latest` → `gpt-6.2.txt` (override)
  3. Does not contain `gpt` → no match
  4. Does not contain `astra` → `gpt.txt` (override)
  5. Matches `gpt-(\d)(?:[.-]?(\d+))?-astra\b`: major > 6 or (major = 6 and minor ≥ 3) → `gpt-astra-6.3.txt`, otherwise `gpt-astra.txt`; no regex match → `gpt-astra.txt` (all override)
- Anthropic: `id` contains `claude` → append `anthropic.txt`.
- Arcee: `id` contains `trinity` → replace with `trinity.txt` (override).
- Meta: two rules run in order — `id` contains `muse-ember` → insert `meta-ember.txt` after the first line (after-first-line); then `id` contains `muse` → append `meta.txt` at the end. So `muse-ember` receives both, while other `muse` models only get `meta.txt` appended.
- Kimi: it prefers the `family` from the models.dev catalog — when a family exists, `kimi.txt` is appended only if `family.startsWith("kimi")`; without a family it falls back to `${id} ${name}` containing `kimi` in lowercase.

The plugin registration order is OpenAI → Anthropic → Arcee → Meta → Kimi (`OptimizePlugin.Plugins`). Each plugin is an independent hook, so multiple rules can stack (as with Meta's two rules), and the text is transformed in hook registration order.

### 4.2 Analysis of Each Model Prompt File

There are 9 files under `plugin/system-prompt/` (plus an `AGENTS.md` maintenance convention). All are plain text modules expanded through `SessionSystemPrompt.render` before merging:

| File (lines / bytes) | Match and mode | Main sections | Content analysis and differences from the default prompt |
| --- | --- | --- | --- |
| `gpt.txt` (40 / 2,909) | Generic `gpt` (not astra, not the gpt-6.2 family), override | Harness, Communication, Intermediate Commentary, Final Answer, Working in codebases, Delegation, Destructive actions, Autonomy | Keeps the four default Harness lines and the two Working in codebases lines; Communication becomes more detailed collaboration rules (lead with the outcome, structure only as needed, include technical detail only when it helps); adds commentary-channel rules (report only assumptions, findings, trade-offs, or blockers, do not narrate routine reads/searches/edits; new messages during work count as steering; the final answer must be self-contained); adds delegation limits (do not spawn subagents unless the user or applicable AGENTS.md/skill instructions explicitly ask), destructive-action protection (do not revert/reset changes you did not make, confirm destructive commands first, prefer non-interactive git), and autonomy boundaries (do not infer authorization beyond the request) |
| `gpt-6.2.txt` (71 / 8,112) | `gpt-6.2` family and the `gpt-latest` / `gpt-sol-latest` / `gpt-terra-latest` aliases, override | Harness, Completing the user's task, Communication, Intermediate Commentary, Final Answer, Getting Work Done, Working in codebases, Coding Style (a)–(g), Delegation, Destructive actions | The largest file. Adds "persist until the task is complete" (do not stop at a plan, request for confirmation, or suggested next step; stop only when blocked, when a user decision is needed, or when authorization is required); Communication uses a "write as a colleague would" standard (no invented jargon, process narration, contrastive framing, or unsolicited disclaimers; acknowledge mistakes plainly and correct them); Getting Work Done forbids inventing blocking rules, requires diagnosing and retrying when blocked, and treats user corrections as fix requests; Coding Style lists (a)–(g): verify via normal entry points, reuse existing logic, avoid unrequested tests/docs/artifacts, keep code readable, avoid unnecessary cyclomatic complexity and indirection; keeps Delegation and Destructive actions |
| `gpt-astra.txt` (46 / 4,162) | Older/generic Astra models whose id contains both `gpt` and `astra`, override | Harness, Communication, Autonomy, Intermediate Commentary, Final Answer, Working in codebases, Delegation | Harness adds after the default four lines "do not use a skill based solely on keywords, superficial relevance, or its availability; avoid re-reading skills already available in the conversation"; Communication says state the main point early, avoid "X, not Y" contrastive framing, and do not introduce unprompted alternatives; Autonomy says infer intent and scope, bias toward action, keep progressing and ask for clarification when unclear, and treat "can you…" as a request for action; Working in codebases adds to the default two lines: do not add unsolicited warnings/disclaimers/approval flows for hypothetical risk, do not write tests for reversible low-impact changes, run appropriate tests and do not broaden testing without reason once they pass; keeps Delegation |
| `gpt-astra-6.3.txt` (67 / 5,870) | `gpt-astra-latest` or models matching `gpt-<major>.<minor>-astra` with version ≥ 6.3, override | Harness, Personality (Writing style / Intermediate commentary / Final answer / Writing for others), Completing the user's task, Independent judgment, When to ask for permission, Working with the user, Delegation | The most divergent from the default prompt: adds Personality (curious, thoughtful, evidence-driven; writing style bans contrastive framing, invented terms, and canned transitions; do not put user-facing questions in commentary; the final answer is self-contained and repeats any relevant flaws or unguided decisions; when writing for others, separate background from audience-facing information); Completing the user's task stresses diagnosing and retrying after failures and not inventing blocking rules; Independent judgment says evaluate challenges on the merits and plainly correct mistakes; When to ask for permission says do not re-request already-authorized actions and user instructions outrank skills/external files; Working with the user treats new messages as steering and states "compaction does not end the task, continue from the summarized state"; keeps Delegation |
| `trinity.txt` (98 / 7,961) | `id` contains `trinity` (Arcee), override | Opening, Tone and style, Proactiveness, Following conventions, Code style, Doing tasks, Tool usage policy, Code References | The closest to the classic CLI prompt: self-identifies as "opencode, an interactive CLI tool" and emphasizes minimal answers (fewer than 4 lines unless detail is requested, minimize output tokens, no emoji unless requested, example-driven concise replies); Proactiveness says answer first, act second, and do not add extra explanations unprompted; Following conventions says inspect codebase conventions and existing libraries first, never assume a dependency exists, and follow security best practices; Code style forbids adding any comments unless asked; Doing tasks gives a search → implement → verify workflow, requires running lint/typecheck when done, forbids committing unless asked, and includes `<system-update>` / `<background-result>` protocol notes plus tool usage policy (prefer subagent for file search, parallelize independent calls, avoid repeating the same call with the same arguments); since v2.6.5 it drops the `${OPENCODE_TOOL_GUIDANCE}` placeholder and keeps a static `question` clarification line; Code References asks for `file_path:line_number` when referencing code and includes examples |
| `meta.txt` (26 / 4,316) | `id` contains `muse` (Meta Muse family, including muse-ember), append | Behavior - Truthfulness, Behavior - Verification, Behavior - Preciseness, Tool Use - File Operations, Code Style - Comments | A "behavior constraint pack" appended at the end: Truthfulness (facts first, direct and objective, no emoji, never invent URLs, professional objectivity over flattery); Verification (verify by executing code/tests/sanity checks whenever possible; evidence before synthesis, read files in full when needed, state discrepancies with earlier claims, lay out hypotheses and investigation outcomes); Preciseness (remember and obey active user corrections and scope constraints; for diagnosis/log/test requests inspect all reachable candidate areas); File Operations (prefer `read`/`edit`/`write` over `cat`/`sed`/heredoc; read fully only when needed; derive `oldString` from current content with the smallest boundary and compare omitted lines; re-check after edits with preservation constraints; get numeric/rendered results from executed code, not mental math); Comments (never use comments for long chain-of-thought; keep thinking private) |
| `meta-ember.txt` (7 / 845) | `id` contains `muse-ember`, after-first-line | Behavior - Scope, Communication - Final answer | Only two sections: Scope (a question or request for advice gets an answer, not a file change; when asked for a change, build the smallest one, pick the simplest option when a choice is open, and state the assumption in one line; do not add unrequested tests/docs/configuration/README; verify with existing tests or a one-off command and mention the rest as optional follow-ups in one line); Final answer (lead with the direct answer or outcome, keep the answer to about ten lines unless the user asks for depth, put detail in the code). Because it is inserted after the first line, the rest of the original prompt remains active |
| `anthropic.txt` (2 / 300) | `id` contains `claude`, append | Code comments | A single commenting-style rule: match the surrounding comment density by default (add none where there are none), use comments sparingly and only where appropriate (such as behavior not obvious from the code itself), and treat user or project instructions as taking precedence over this guidance. Appended at the end; it does not replace the default prompt |
| `kimi.txt` (1 / 226) | Kimi family, or id/name containing `kimi` when no family exists, append | (no sections, single paragraph) | A single subagent-usage preference: handle known lookups and brief checks yourself unless asked to use a subagent; once a subagent is started, wait for its result instead of repeating the same work; when unsure whether to delegate, do the work directly |
:::

## 5. Loading Mechanism: From File to Request

:::card Build-time inlining
- Text templates are imported as ES module defaults and inlined into strings at build time.
- At runtime the code reads module strings directly, with no disk reads or path probing.
:::

:::card Writers of the system array
- `baseTranscript` first places the base prompt and instruction baseline.
- Optimize rewrites `system[0]`; Identity inserts model identity at index 1.
- OpenCodeTools appends the worktree hint locally with certain tools; `prepare` finishes.
:::

:::card Hooks and four request entry points
- Hooks run in registration order and may rewrite system, tools, and options in place.
- primary, compaction, and generate use regular hooks; title uses a separate hook without the default prompt.
:::

:::card Agent-specific prompts
- `agent.system` replaces `system[0]` entirely and skips Optimize, but Identity and worktree still append.
- `agent.instructions` enters the baseline as `core/agent`, preserving the cached prefix.
:::

:::card Provider serialization and cache
- Each provider protocol lowers `SystemPart[]` into its own system field.
- The default cache policy keeps the three system parts byte-stable, appending changes only to history.
- The Claude Agent provider replaces `system[0]` with the Claude Code preset prompt while keeping role and baseline.
:::

:::detail File loading, writers, hooks, agent prompts, and provider protocols
### 5.1 Files and Build-Time Loading

- Both the default template and the override templates are consumed as default ES module imports: `import PROMPT from "./runner/prompt/system.txt"`, `import PROMPT_GPT from "./system-prompt/gpt.txt"`, and so on.
- The text files are inlined into strings by the bundler at **build time**: `packages/core/script/build.ts` sets `loader: { ".txt": "text", ".md": "text" }` (Bun bundling). At runtime the code reads module strings directly — **no disk reads or path probing at all**.
- The default prompt lives at `packages/core/src/session/runner/prompt/system.txt`; the model overrides live under `packages/core/src/plugin/system-prompt/`: `gpt.txt`, `gpt-6.2.txt`, `gpt-astra.txt`, `gpt-astra-6.3.txt`, `trinity.txt`, `meta.txt`, `meta-ember.txt`, `anthropic.txt`, `kimi.txt`.
- The `AGENTS.md` in that directory is a maintenance convention: when updating high-level harness instructions in `system.txt`, every override prompt must be checked and updated accordingly.

### 5.2 Writers of the system Array and Their Order

The `system` array of a primary request is rewritten or appended to by four writers in a fixed order and finished by `prepare` (not assembled in one go, but assembled as a base and then rewritten by hooks in sequence):

| Order | Writer | What it does to the system array | Trigger / location |
| --- | --- | --- | --- |
| 1 | `baseTranscript` | `system[0] = agent.system ?? SessionSystemPrompt.make(toolNames)`; `system[1] = Instructions.join(initial)` (with `metadata.experimental.instructions`); filters out empty text parts | `baseTranscript()`, called by `runner/llm.ts` (primary), `compaction.ts` (compaction), `generate.ts` (generate) |
| 2 | `OptimizePlugin` (five independent hooks: OpenAI / Anthropic / Arcee / Meta / Kimi) | Rewrites `system[0].text` per model rules (override / append / after-first-line); skips when the agent has its own `system`; never touches other parts | `session.context` / `session.compaction` / `session.generate` hooks |
| 3 | `IdentityPlugin` | `splice(1, 0, …)` inserts the `# Your Model` block at index 1, shifting the instruction baseline to `system[2]`; inserted even when the agent has a custom `system` | On the same three hooks, after Optimize (`internal.ts` registration order); shares the same `resolveModel` cache |
| 4 | `OpenCodeTools.Plugin` | Only when the environment is local (`environment.local`) and the tool set contains `execute` or `opencode_session_move`, **pushes** a worktree hint to the end of `system` (reminding the model to move the session's working directory after creating an external worktree) | `session.context` / `session.compaction` / `session.generate` hooks |
| 5 | `SessionModelRequest.prepare` | After triggering hooks, applies the `full_codemode` parallel-line replacement (§3.2) and assembles `ai.request({ system, messages, tools, ... })` | `model-request.ts` |

The fixed format of the `# Your Model` block (`plugin/identity.ts`):

```text
# Your Model
- Name: <name from the model catalog; falls back to model.id when unknown>
- Provider ID: <providerID>
- Model ID: <model.id>
```

The shape of the `system` array in the final primary request:

```text
system[0]  default harness prompt (or agent.system) → model-specific rewrite → Code Mode parallel-line replacement
system[1]  # Your Model (model identity)
system[2]  instruction baseline Instructions.join(initial) (date / environment / AGENTS.md / … / core/agent)
system[3+] OpenCodeTools worktree hint (only in local environments with execute / opencode_session_move present)
```

Other plugins also hook `session.context`, but most modify `tools` or `messages` rather than `system`: for example `subagent` appends the available subagent list to its own tool description; `codemode-agents` rewrites the `output` tool's input schema per session output schema; `cross-session` inserts an origin note before user messages from other sessions; `goal` inserts a goal reminder at the start of compacted messages. None of them take part in loading `system[0]`.

### 5.3 Hooks and Replacements in Request Preparation

- **Trigger order**: `PluginHooks.trigger` invokes the `callbacks` array in registration order (callbacks registered on the same hook run in registration order; there is no priority field) and supports filtering by `options.providerID` (for example the claude-agent-specific hooks). The registration order in `internal.ts` places `OptimizePlugin.Plugins` before `IdentityPlugin.Plugin`, and `OpenCodeTools.Plugin` after it.
- **Four request entry points** (`Service` in `model-request.ts`):
  - `primary` → triggers the `session.context` hook; uses the full `baseTranscript` (prompt + instruction baseline).
  - `compaction` → triggers the `session.compaction` hook; also uses `baseTranscript`, so the compaction request's system prefix matches a regular request (reusing the cache), with the summary prompt appended afterward as a trailing user message (see [Summary Compaction](open:09-compaction-summary)).
  - `generate` → triggers the `session.generate` hook; when `history !== false` it uses `baseTranscript` and may append a caller-provided `input.system` part after it; when `history === false` the system contains only that `input.system`.
  - `title` → triggers the separate `session.title` hook and **does not go through** the Optimize / Identity hooks; the request's system contains only the title agent's own `agent.system` (`title.ts`: `system: input.agent.system ? [SystemPart.make(input.agent.system)] : []`), with neither the default harness prompt nor the instruction baseline.
- **Hook mutability**: hooks receive a mutable event `{ sessionID, model, system, messages, tools, options }`; they can rewrite the `system` array in place, replace `system[0]`, modify `tools` definitions or `options` (such as `textVerbosity`). The `session.model.request` hook can also change `baseURL` and headers after the request is constructed, and the `session.http.request/response` and WebSocket hooks can intercept the actual transport.
- **Metadata stripping**: the `metadata.experimental.instructions` attached to `system[1]` by `baseTranscript` is only for hooks and accounting; `prepare` strips message metadata before sending to the provider, and `ai.request` keeps only the system part's text and cache hints.

### 5.4 Loading Agent-Specific Prompts

`baseTranscript` has a single selection rule: `agent.system ? agent.system : SessionSystemPrompt.make(toolNames)`. The built-in agents draw their `system` from different places (`plugin/agent.ts`, `plugin/plan.ts`):

| Agent | `system` / `instructions` | Loading result |
| --- | --- | --- |
| `build` (default) | No `system` | Uses the default harness prompt (which model-specific rules may rewrite); `question` permission is allowed |
| `general` (subagent) | No `system` | Same as above, but `question` permission is denied |
| `compaction` (hidden primary) | No `system` | Only selects a dedicated model for summaries (`agent.model`); the compaction request's `system` still comes from the session's current agent (`context.agent.info`), with the summary template appended as a trailing user message |
| `explore` (subagent) | `system = PROMPT_EXPLORE` (file search specialist: search and analyze only, never modify files, read-only shell, return absolute paths, read only relevant excerpts; permissions allow only read/search/shell and similar) | Replaces the default prompt entirely; Optimize is skipped; Identity and worktree hints are still appended |
| `title` (hidden primary) | `system = PROMPT_TITLE` (names the conversation with a 3–5 word sentence-case title, with examples; all permissions denied) | Title requests carry only this system part |
| `summary` (hidden primary) | `system = PROMPT_SUMMARY` (a 2–3 sentence summary like a PR description, first person, no mention of tests/builds, preserve a trailing unanswered question or imperative request; all permissions denied) | Used by summary generation requests that select the `summary` agent id |
| `plan` (primary) | No `system`; `instructions = { selected, unselected }` | `system[0]` remains the default prompt; the Plan-mode constraints enter the **instruction baseline** (`system[2]`) as instruction source `core/agent`: `selected` declares Plan mode, allows writing files only under `~/.opencode/plan`, and routes other changes to the user switching agents; `unselected` declares that Plan mode has ended and its constraints no longer apply. Switching agents produces a single instruction delta without rewriting `system[0]` (see [Instruction System](open:05-instructions)) |

User/plugin-defined agents take the configuration loading path (see [Agent Model and Permissions](open:agent-01-agent-model) for details):

- Markdown sources: `{agent,agents}/**/*.md` (recursive) and `{mode,modes}/*.md` (direct children only) under configuration directories. The frontmatter `name` determines the id (otherwise the relative path), and the body is forced to be the `system` (overriding `system` in frontmatter); supported fields include `description`, `mode`, `model`, `variant`, `permissions`, `steps`, etc.; files using v2 native fields (`permissions` / `request` / `system` / `disabled`) are parsed as v2, otherwise migrated from v1.
- Configuration merging (`opencode.json` etc.) can also set `system` directly via `agents.<id>.system`; `disabled: true` removes the agent; the config watcher calls `ctx.agent.reload()` when files change.
- `agent.system` **replaces `system[0]` entirely**: it is not passed through `SessionSystemPrompt.render` (so even if the text contains `${OPENCODE_TOOL_GUIDANCE}` it is not substituted), all Optimize rules are skipped, Identity and the worktree hint are still appended by hooks, and `context-usage` records the base prompt source as `agent/<id>`.
- `agent.instructions` is a separate path: it enters the instruction system as instruction source `core/agent` (`instructions/agent.ts`). The string form is wrapped as "You are the <name> agent. Follow these instructions while you are the <name> agent: …", and switching away or changing it generates delta notifications via `changed` / `removed`. Unlike replacing `system[0]`, it does not break the preceding prompt-cache prefix (the `plan` agent uses this mechanism).

### 5.5 Provider Protocols and Cache Boundaries

The `system` accepted by `ai.request` is a `SystemPart[]` (each part has `text` and an optional `cache` hint), which each provider protocol lowers into its own field:

| Protocol | How `system` is serialized |
| --- | --- |
| Anthropic Messages | Filters empty parts and emits them as the top-level `system` array of text blocks `{ type: "text", text, cache_control? }`, keeping each part separate |
| OpenAI Chat | Without cache hints, joins all parts with `"\n"` into a single `{ role: "system", content }`; with cache hints and `cacheControl`, emits a content array carrying `cache_control` |
| OpenAI Responses (open-responses) | Also merged via `ProviderShared.joinText(request.system)` |
| Gemini | Passed through as the `parts` array of `systemInstruction` |

- The default cache policy `auto` (`packages/ai/src/cache-policy.ts`) places breakpoints on **the last tool definition, the first and last distinct system parts, and the conversation tail**; Anthropic's 4-breakpoint budget is allocated in invalidation order "tools → system → messages". So `system[0]` (prompt), `system[1]` (model identity), and `system[2]` (instruction baseline) each stay byte-stable as much as possible: for the same model and tool set, `system[0]` does not change; instruction source changes are appended to history as "instruction update" messages instead of rewriting the baseline (see [Caching and Provider Adaptation](open:11-caching-providers)).
- **Special loading in the Claude Agent provider**: with the `claude-agent` provider, `ClaudeInstructions.register` hooks `context` / `generate` / `compaction` (filtered by `providerID: claude-agent`) and writes `agent.system` plus the instructions in `system[1:]` into SDK options (`claudeCodeAgent` / `claudeCodeInstructions`), skipping `core/date` and `core/environment` (Claude Code supplies those itself) and setting `CLAUDE_CODE_DISABLE_ARTIFACT=1` so Claude uses OpenCode's `core/temp-dir` instruction instead (since v2.6.3). The actual request is handled by the Claude Code preset prompt `preset: "claude_code"` with an appended `<runtime_info>You are running in OpenCode through the Claude Code harness…</runtime_info>`, plus a `# Agent role (from OpenCode)` section when `agent.system` exists; title requests use `utility()` instead (joining the system text, falling back to "You are a text generation helper. Return only the requested output." when empty). In other words, at the protocol layer this provider replaces OpenCode's `system[0]` with Claude Code's own prompt, while keeping OpenCode's agent role and instruction baseline content.
:::

## 6. Design Trade-offs and FAQ

:::card Environment separation and tool guidance
- Environmental content uses instruction sources and hash diffs, avoiding prefix rewrites.
- Tool guidance follows the final tool set to avoid inducing calls to missing tools.
:::

:::card Custom prompts and model specialisation
- Custom `agent.system` fully takes over the prompt and skips Optimize.
- Identity and worktree hints still append as runtime information.
- Code Mode replaces only the parallel-calls line to keep the prefix consistent.
:::

:::detail FAQ and design trade-offs
**Q: Why does the default prompt not include AGENTS.md, the date, or the environment directly?**
A: Those change with the directory, time, user, and configuration. Putting them into `system[0]` would rewrite the cached prefix on every change; modeled as instruction sources, their initial values live in the baseline (`system[2]`) while runtime changes only append a system update message through a hash diff (see [Instruction System](open:05-instructions)).

**Q: There used to be dynamic `question` guidance before v2.6.5; how is it handled now?**
A: v2.6.5 (`5f11fd99a1`) reverted #71301: `render()` keeps only `shell`, `write` and `edit`; the `question` tool description returns to the older wording, and Plan mode returns to direct conversation. The Trinity template drops the placeholder and keeps a static `question` clarification line, so other templates with the placeholder still expand by tool set while Trinity receives no dynamic guidance.

**Q: Why do custom `agent.system` prompts skip the model-specific prompts?**
A: `agent.system` means "this agent fully takes over the system prompt". The Optimize rules assume the base prompt is OpenCode's default text and only adapt it safely for model families; custom text is the author's responsibility. Note that the Identity block and the worktree hint are still appended — they are runtime information injected by the harness.

**Q: Why does `muse-ember` receive both `meta-ember` and `meta`?**
A: The Meta plugin applies its two rules in order within the same hook: first `after-first-line` insertion for models whose `id` contains `muse-ember`, then `append` for models containing `muse` (`muse-ember` qualifies too). This is intentional, and `optimize.test.ts` explicitly asserts that both pieces are present.

**Q: Why does Code Mode replace only the "parallel tool calls" line?**
A: The rest of the prompt (identity, communication, codebase norms) is the same as regular mode; keeping it maximizes prefix consistency with other requests for the same model. Only "run independent tool calls in parallel" has the wrong semantics in Code Mode (each call is a whole model turn), so it must become "batch calls into one `execute` script".
:::

## 7. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| Default prompt template | `packages/core/src/session/runner/prompt/system.txt` |
| Default prompt rendering, conditional tool guidance, parallel constants | `packages/core/src/session/system-prompt.ts` |
| `baseTranscript`, `system` assembly, `full_codemode` parallel-line replacement, request preparation | `packages/core/src/session/model-request.ts` |
| Primary / compaction / generate / title callers | `packages/core/src/session/runner/llm.ts`, `session/compaction.ts`, `session/generate.ts`, `session/title.ts` |
| Model-specific rules and templates | `packages/core/src/plugin/optimize.ts`, `plugin/system-prompt/*.txt`, `plugin/system-prompt/AGENTS.md` |
| Model identity block | `packages/core/src/plugin/identity.ts` |
| Worktree hint | `packages/core/src/tool/plugin/opencode.ts` |
| Plugin registration order and hook triggering | `packages/core/src/plugin/internal.ts`, `plugin/hooks.ts` |
| Built-in agent prompts (explore / title / summary / plan) | `packages/core/src/plugin/agent.ts`, `plugin/plan.ts` |
| Custom agent loading and `instructions` wrapping | `packages/core/src/config/plugin/agent.ts`, `packages/core/src/instructions/agent.ts` |
| Claude Agent provider prompt path | `packages/core/src/plugin/provider/claude-agent/instructions.ts`, `language-model/system-prompt.ts`, `language-model/claude-agent-language-model.ts` |
| Build-time text inlining | `packages/core/script/build.ts` (`.txt` / `.md` → `text` loader) |
| Provider protocols and cache policy | `packages/ai/src/protocols/anthropic-messages.ts`, `openai-chat.ts`, `open-responses.ts`, `gemini.ts`, `shared.ts` (`joinText`), `packages/ai/src/cache-policy.ts` |
| Context-usage prompt breakdown | `packages/core/src/session/context-usage.ts` |
| Related tests | `packages/core/test/session-system-prompt.test.ts`, `test/session-model-request-hooks.test.ts`, `test/plugin/optimize.test.ts` |
:::
