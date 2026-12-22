---
level: advanced
minutes: 7
summary: Shell execution, rule policy evaluation, approval flow, external directories, and secret protection.
tags: [Shell, Permissions, Approval, Security]
questions:
  - How is a shell command parsed into permission requests?
  - What is the precedence of allow / ask / deny rules?
  - What does "Allow always" save, and why do some directories or commands still prompt?
  - How are environment secrets and protected paths kept from leaking?
source: OpenCode v2.6.7 (adc7011828)
---
# Shell and the Permission Engine

:::card Role of the permission engine
- Combines agent rules, session rules, saved grants, and organization policies into one policy.
- Evaluates per resource; suspends the call and waits for a reply when unsure.
- The permission engine truly decides whether this call is allowed.
:::

:::detail Scope and source
> Corresponding source: `packages/schema/src/permission.ts`, `core/permission.ts`, `permission/policy.ts`, `permission/saved.ts`, `shell.ts`, `shell/{select,scan,parse,permissions}.ts`, `file-access.ts`, `filesystem/protected.ts`, `env-secret.ts`, `env-secret/redact.ts`, `managed-policy.ts`, `server/handlers/permission.ts`

Tool definitions only state "what can be done"; what truly decides "whether this call is allowed" is the permission engine: it combines agent rules, session rules, saved grants, and organization policies into one policy, evaluates it per resource, and when the user must be asked it suspends the call, waiting for a `permission.replied` event before continuing or denying. For how `permissions` / `policies` are written in `opencode.jsonc`, with commented examples, see [Configuration Cookbook](open:config-02-examples).
:::

## 1. Rules and Policies: `PermissionPolicy`

:::card Rules and wildcards
- A rule is an `action`, `resource`, `effect` triple.
- `effect` is `allow`, `ask`, or `deny`; actions and resources support wildcards.
- Path-like actions match case-insensitively per platform rules.
:::

:::card Two composition modes
- `override` layers rules so the last match wins.
- `fallback` applies only when the base result is `ask`.
- Saved "Allow always" grants cannot overturn a deny.
:::

:::card Multi-resource evaluation
- Resources merge by effect lattice: any `deny` denies, else any `ask` asks.
- All `allow` allows; no matching rule defaults to `ask`.
- Explicit actions can only be granted by named rules, not wildcards.
:::

:::detail Rule semantics, composition, and evaluation details
A rule is `{ action, resource, effect }`, where `effect` is `allow | ask | deny`; both `action` and `resource` support wildcards (`*`, `**`, etc., `Wildcard.match`). `Policy` has two composition modes:

| Composition | Semantics | Use |
| --- | --- | --- |
| `override(base, ...rulesets)` | Ordered layering, **the last matching rule wins** (`matchLast`); new layers are appended after base | Default → agent permissions → session permissions; after a plugin `permission.evaluate` hook changes the effect, it is also overwritten by layering |
| `fallback(base, secondary)` | Only when base's result is `ask` is secondary used to settle; base's `allow` / `deny` are kept as-is | A saved "Allow always" grant only turns `ask` into `allow` and cannot overturn a deny |

`evaluateAll(policy, action, resources)` merges the results for multiple resources using the **effect lattice**: if any one is `deny` the result is `deny`, otherwise if any one is `ask` the result is `ask`, and only when all are `allow` is it `allow`. When no rule matches, the default is `ask` (unknown actions are never allowed by default).

Path-type actions (`external_directory`, `read`, `edit`) match case-insensitively (the default on macOS / Windows, or according to the remote machine's `hello` information); on macOS and Windows `.OPENCODE/x` and `.opencode/x` are treated as the same path, and rule matching follows this as well. `explicitActions` (currently `artifact_publish`) can only be granted by an explicitly named allow rule; a wildcard `allow *` does not automatically allow it.
:::

## 2. Evaluation Order: What One `Permission.assert` Goes Through

:::card Evaluation pipeline
- Merge agent and session rules first; an existing deny blocks immediately.
- Apply managed policies next, including whether saving grants is disabled.
- Finally use saved grants to settle `ask` and trigger plugin hooks.
:::

:::card ask and reply
- On ask, a request is created and the call waits for `permission.replied`.
- `once` allows this call; `always` allows and persists saveable resources.
- `reject` denies and can pass text feedback back to the model.
:::

:::card Unattended and saved grants
- Unattended asks must be allowed by explicit rules, otherwise denied.
- Saved grants only change `ask → allow`, never a deny.
- URLs save only the origin; wildcard or credentialed URLs are not saved.
:::

:::detail assert pipeline, approval flow, and saved grants
```text
Permission.assert(input)
  1. configured = fromRules(agent.permissions, session.permissions)
       - if the agent is not found, degrade to deny for everything
  2. if configured already denies → BlockedError immediately
  3. ManagedPolicy.toolPolicy(policies, input)
       - policies come from `policies` in config/organization documents (tool.use / experimental.tool.auto, etc.)
       - tool.use deny takes precedence over everything; experimental.tool.auto deny forces re-asking every time
  4. saveDenied = ManagedPolicy.saveDenied(policies, input)
       - when experimental.permission.save denies: neither read nor save "Allow always"
  5. effective = fallback(configured, savedPolicy(projectID))
  6. effect = evaluateAll(effective, action, resources)
  7. trigger plugin hook permission.evaluate (may change effect / message)
  8. Unattended (unattended, e.g. scheduled automation): ask is settled by rules, otherwise deny directly
```

- **On `ask`**: creates a `Permission.Request` (`id = per_…`) attached to the `pending` Map and publishes a `permission.asked` event; the caller awaits a `Deferred`. In the HTTP layer, `POST /api/session/:sessionID/permission` creates it and `POST …/permission/:requestID/reply` replies (`once` / `always` / `reject`, optionally with text feedback); `GET /api/permission/request` lists pending requests.
- **`reply`**: `once` allows this call; `always` allows it and writes the saveable resource into the `permission` table (recording `action + resource` as `allow` per `project_id`, taking effect as a fallback afterwards); `reject` fails with `DeclinedError`, and with feedback it uses `CorrectedError(feedback)` to pass the user's opinion back to the model; when the Location closes, pending requests end with `CancelledError`, and when a session is deleted or moved, `InteractionSettlement.settle` rejects pending requests one by one (`DeclinedError`).
- **`Unattended`**: when nobody is present (automation, cron-triggered sessions), `ask` must be allowed by an explicit `Unattended` rule, otherwise it is denied with a "nobody can approve" message; requests that cannot be auto-allowed by an `always` rule are marked with `metadata.required: true` to require in-person confirmation; in an `Unattended` context such requests are denied directly with a message that nobody can approve.
- **Saved grants**: `PermissionSaved`'s `list/update/remove` correspond to HTTP `permission.saved.*` for UI management; `add` is only called inside `reply("always")`, and there is no corresponding HTTP `permission.saved.add` endpoint. It only affects `ask → allow`; for web URLs, `site(url)` saves only the origin and `origin/*`, preventing "allow one page" from becoming "allow the whole internet"; URLs containing wildcards or credentials are not saved as patterns.
:::

## 3. How Shell Commands Become Permission Requests

:::card Shell selection and lifecycle
- The `shell` config takes priority, else read `/etc/shells` or platform defaults.
- `fish` and `nu` are filtered by `deny` only in the Shell tool compatibility mode (`priority: "compat"`); mainstream shells use login mode.
- The Shell tool is not a PTY: it runs non-interactive pipe/subprocess commands whose capture files last 7 days; see [PTY and Persistent Terminals](open:server-03-pty).
:::

:::card Non-interactive environment defaults
- Pipe-backed shell commands inject no-pager, no-color, no-prompt env vars.
- Avoid pagers, prompts, and progress bars hanging or polluting output.
- Interactive PTYs keep their own terminal settings.
:::

:::card Parsing and request generation
- Each subcommand produces a `shell` resource and saveable prefix.
- Directories in arguments outside the project produce `external_directory` requests.
- `once` mode clears saveable patterns, disallowing "Allow always".
:::

:::card Unparseable commands and tool side
- Command substitution, heredocs, etc. are not guessed: reject if shell deny rules exist.
- Otherwise emit external directory and whole-command requests, never saveable.
- The tool calls `Permission.assert` per request and the Step reacts to error types.
:::

:::detail Shell selection, environment, and parsing details
The `shell` tool's permission requests are generated by `requests()` in `shell/permissions.ts`, centered on `ShellParse.scan(command, program, cwd)`:

- **Shell selection** (`shell/select.ts`): the `shell` config takes priority; otherwise read `/etc/shells` (on Windows the order is `pwsh → powershell → Git Bash → COMSPEC`). The `META` marks `fish` and `nu` as `deny: true` (incompatible with the agreed shell syntax/hooks), filtered only when `priority: "compat"` (the Shell tool); interactive ordinary/persistent PTYs use `priority: "config"` and are not filtered by that `deny`. `bash/dash/ksh/sh/zsh` use login mode, and the PowerShell family is handled separately. The `Shell` tool runs **non-interactive commands**: locally it uses `create_pipe` (a pipe with no terminal) when the `opencode-pty` daemon is available, otherwise a local/remote subprocess; captured output files live under `<data>/shell/<projectID>/` for 7 days (see [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention)). `persistent: true` on the Shell tool is a persistent Shell job marker (`ShellPersistent`), not a persistent PTY. When a persistent terminal is created without an explicit `command`, it resolves the configured shell for the session's location, falling back to the `$SHELL` chain on failure (since v2.6.3). See [PTY and Persistent Terminals](open:server-03-pty) for the full PTY/daemon/handoff picture; for the shell tool's end-to-end flow from scanning to execution, timeout-to-background and output truncation see [Shell Execution: Parsing, Permissions, Backgrounding and Output](open:tools-03-shell-execution).
- **Non-interactive environment defaults** (`NON_INTERACTIVE_ENV`, v2.6.4): pipe-backed shell commands inject `TERM=dumb`, `NO_COLOR=1`, `COLORTERM=""`, `PAGER=cat`, `GIT_PAGER=cat`, `GH_PAGER=cat`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=false`, `GIT_SEQUENCE_EDITOR=false`, `DEBIAN_FRONTEND=noninteractive`, `CARGO_TERM_PROGRESS_WHEN=never`, `PIP_NO_INPUT=1`, `PIP_PROGRESS_BAR=off` and `OPENCODE_TERMINAL=1`, so pagers, prompts, ANSI styling and progress bars neither hang nor pollute captured output; interactive PTYs keep their own terminal settings.
- **Scan results**: the parser splits the command into subcommands (`&&`, `||`, `;`, pipes, etc.) and redirection/directory arguments, producing:
  - Directory requests: if a directory parsed from command arguments falls outside the project directory, an `external_directory` request is produced (resource is the target directory);
  - Shell requests: each subcommand produces a `shell` resource (also giving a saveable prefix pattern `save`); `once` mode clears `save` (i.e. "Allow always" is not allowed), and resources are still given per parsed subcommand, falling back to the whole original command only when there is no parseable subcommand.
- **Unparseable commands** (`OpaqueReason`: command substitution, compound commands, dynamic command names, heredocs, dynamic execution, etc.): no guessing. If the current policy contains any `shell` deny rule, reject directly with `UnverifiableError` ("cannot verify whether it violates a deny, please rewrite the command"); otherwise produce two requests, `external_directory: *` and `shell: <original command>`, with empty `save` — such commands can **never** be remembered by "Allow always".
- **Tool side**: before executing, the `shell` tool passes each result of `requests()` to `Permission.assert`; if denied it throws `Permission.BlockedError`, and a feedback-style decline throws `CorrectedError`; the Step decides whether to end or let the model continue based on the error type.
:::

## 4. File, Directory, and Secret Protection

:::card External directory boundary
- File tools resolve paths to targets; outside the project they ask for external directory first.
- The same path in different environments is treated as different files.
- "Always" saves a wildcard on the target machine, not a single file.
:::

:::card Protected directories
- Scanning the user home skips system and private directories.
- Prevents default search or traversal from pulling in private files.
:::

:::card Environment secrets
- Secrets are write-only; the API returns only summaries and never logs values.
- Reserved environment variable names cannot be written; runtime injects secrets into shell env.
- Secret values in output are redacted, covering recently rotated or deleted secrets.
:::

:::detail Paths, protected directories, and secrets implementation
- **External directory boundary** (`FileAccess`): all file tools first resolve paths into a `Target` (absolute path, environment/machine, resource identifier); when outside the project they first request `external_directory`, then `read` / `edit`. The same target in different environments (local / paired machine) is two different files even if the path is the same (the key includes the environment ID). For file actions, "Always" saves a wildcard `*` (or `<machine>:*`) on the target machine rather than a single file.
- **Protected directories** (`filesystem/protected.ts`): when scanning the user's home directory, system directories are skipped (on macOS Music/Pictures/Movies/Downloads/Desktop/Documents/Public/Applications/Library; on Windows AppData/Downloads/Desktop/Documents/Pictures/Music/Videos/OneDrive), so default search/traversal does not pull in private directories.
- **Environment secrets** (`env-secret.ts`, `env_secrets` flag): secrets are stored **write-only** in the `env_secret` table; the API returns only summaries (name, scope, timestamps), and `set/remove` never record values; reserved names (`PATH`, `HOME`, `USER`, `SHELL`, `IFS`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`, `NODE_OPTIONS`, `BUN_OPTIONS`, and the `OPENCODE_*` ones `OPENCODE_SESSION_ID` / `OPENCODE_PASSWORD` / `OPENCODE_FLAGS` / `OPENCODE_CONFIG`) cannot be written. At runtime `resolve(projectID)` injects them into the shell environment (project-level overrides global-level), and `redactor(projectID)` uses cached regexes to replace secret values appearing in output, covering current and recently rotated/deleted secrets. The `request_secret` tool lets the model ask the user to fill in a secret in the conversation, after which the user chooses a scope to save it.
:::

## 5. Organization Policies (Managed Policy)

:::card Managed action scope
- Controls providers and search, tools, saving grants, integrations, MCP, skills, and plugins.
- `tool.use` deny directly blocks calls, taking precedence over permission rules.
- `experimental.tool.auto` forces re-confirmation every time.
:::

:::card Loading precedence
- Managed-source policies come first, then integration docs, then remote/user/project config.
- Policies are evaluated "earliest loader wins".
- Project config cannot override away organization policy restrictions.
:::

:::detail Managed policy actions and loading order
`policies` in config/organization documents are interpreted by `ManagedPolicy`; actions include:

| action | resource | Effect |
| --- | --- | --- |
| `provider.use` / `websearch.use` | provider / search provider ID | Forbid or allow using a provider |
| `tool.use` | `<tool>:<input>` | deny directly blocks tool calls (takes precedence over permission rules) |
| `experimental.tool.auto` | same as above | deny requires re-confirmation every time, disallowing "Allow always" |
| `experimental.permission.save` | same as above | disables saving and replaying grants, but does not turn allowed calls into prompts |
| `integration.connect` / `integration.use` | integration ID / `<integration>#<account>` | controls which integrations/accounts can serve as sources of models and tools |
| `mcp.use` / `skill.use` / `plugin.use` | server name / skill ID / plugin target | blocks MCP, skills, or plugins |
| `experimental.server.pair` | `*` | disables remote pairing, paired devices, and tunnels |

For loading precedence, `policies` from managed sources (system directories, macOS MDM plist, Windows Group Policy) are split out as `managedPolicies` during config merge, reversed in order and placed at the very front; integration docs are loaded right after them (still above remote/user/project config), because policies are evaluated as "earliest loader wins"; project files cannot remove restrictions imposed by organization policies by overriding config.
:::

## 6. Connections to Other Modules

:::card Surrounding modules
- Permission denials enter the tool result as errors visible to the model.
- A session can carry its own ruleset to temporarily tighten or loosen permissions.
- Automation runs unattended, using corresponding policies and logic.
:::

:::detail Cross-module connections
- A permission denial enters the tool result as a `Tool.Error`, eventually becoming an error message visible to the model (see [Tool Registration, Execution, and Snapshots](open:tools-01-tool-registry)).
- A session can carry its own `permissions` ruleset (`session.permissions` is updated by `switchAgent` / `Session.setPermissions`) to temporarily tighten or loosen it (see [Event Stream and Projection](open:session-01-event-store)).
- Automation runs in unattended mode; for the related policies and `Unattended` logic see [Clients, Automation, and Runtime Shapes](open:server-02-clients-automation-runtime).
- For security boundaries, credential protection, and trust assumptions see [Trust Boundaries and Access Control](open:security-01-trust-boundaries).
:::

## 7. Source Index

:::detail Source locations
- Corresponding source: `packages/schema/src/permission.ts`, `core/permission.ts`, `permission/policy.ts`, `permission/saved.ts`, `shell.ts`, `shell/{select,scan,parse,permissions}.ts`, `file-access.ts`, `filesystem/protected.ts`, `env-secret.ts`, `env-secret/redact.ts`, `managed-policy.ts`, `server/handlers/permission.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
