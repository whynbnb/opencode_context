---
level: 入门
minutes: 8
summary: Site-wide glossary: core concepts for sessions and storage, context and models, agents/tools/extensions, and server/runtime, with Chinese–English terms and links into the detailed chapters.
tags: [Glossary, Vocabulary, Index, Concepts]
questions:
  - What do Boundary, Anchor, Epoch and Projection mean throughout these docs?
  - How do Provider, Integration, Credential and Identity relate to one another?
  - Where should I go to read the full explanation of a given term?
source: OpenCode v2.6.7 (adc7011828)
---
# Glossary: Chinese–English Terms and Concept Index

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). Each entry gives a one-line definition; “See” jumps straight to the chapter that explains the mechanism. Terms are grouped by module and share the same chapter anchors in both languages.
:::

## 1. Sessions, Storage and Organization

:::card Sessions and events
- **Session / Message / Inbox**: a session is a conversation unit with durable event history; input enters the Inbox and becomes a message only after delivery.
- **Durable / Ephemeral**: durable events get a seq and project in the same transaction; ephemeral events only notify.
- **Projection**: applies durable events to SQLite tables in the same transaction as the write.
:::

:::card Background and persistence
- **Job**: a unit of background work with restart recovery and synthetic-notice settlement.
- **Revert**: `stage` restores files, `clear` undoes it, and only `commit` truly deletes history.
- **Blob / KV**: SHA-256 content-addressed objects and a generic JSON key-value table.
:::

:::card Location and worktree
- **Location**: the working-directory context of a session or tool operation.
- **Project**: the project record used for config overlays, snapshots and permission scopes.
- **Worktree**: a separate checkout attached to a Git repository.
:::

:::detail Full glossary
| Term (EN / 中文) | One-line definition | See |
| --- | --- | --- |
| Session 会话 | A conversation unit with a durable event history, holding messages, usage, revert marks and model selection. | [Events and Projection](open:session-01-event-store) |
| Message 消息 | A projected session row: user, assistant, tool result, synthetic notice, idle marker and so on. | [How Sessions Land in the Database](open:session-01-event-store) |
| Inbox 收件箱 | The queue of input not yet delivered into session history; only delivered items become model-visible messages. | [Events and Projection](open:session-01-event-store) |
| Delivery 投递 | The act of turning an Inbox item into a message; `steer` delivers at the next safe boundary, `queue` waits for the idle boundary. | [Step Lifecycle](open:04-step-lifecycle) |
| Durable / Ephemeral event 持久事件 / 短暂事件 | Durable events get a seq and are projected into tables in the same transaction; ephemeral events only notify (streaming deltas, permission asks, etc.). | [Events and Projection](open:session-01-event-store) |
| Projection 投影 | The logic applying durable events to SQLite tables inside the same transaction as the event write. | [Events and Projection](open:session-01-event-store) |
| Job 后台任务 | A unit of background session work (long shell commands, subagents, Code Mode scripts) with restart recovery and synthetic-notice settlement. | [Background Jobs, Revert and Data Retention](open:session-02-jobs-revert-retention) |
| Revert 回退 | The three-step Undo/Redo state: `stage` restores files and records a boundary, `clear` undoes it, and `commit` actually deletes history. | [Revert and Retention](open:session-02-jobs-revert-retention) |
| Blob 内容寻址对象 | Content-addressed large object named by SHA-256 (media, tool output), protected by references and cleaned by a collector. | [Blobs and Retention](open:session-02-jobs-revert-retention) |
| KV 键值存储 | A generic JSON key-value table in SQLite; plugins see a namespaced view. | [KV and Formatter Storage](open:session-02-jobs-revert-retention) |
| Location 位置 | The working-directory context a session or tool operation runs in, optionally carrying project, workspace and remote-machine information. | [How Sessions Land in the Database](open:session-01-event-store) |
| Project 项目 | The project record a working directory belongs to, used for config overlays, snapshots, Blobs and permission scopes. | [Events and Projection](open:session-01-event-store) |
| Worktree 工作树 | A separate checkout attached to a Git repository, where a new session can run without touching the main working tree. | [Clients and Automation](open:server-02-clients-automation-runtime) |
| Session search 会话全文搜索 | A derived session index maintained by SQLite FTS5 and triggers, exposed to the model as the `opencode.session.search` / `read` tools. | [Session Full-Text Search](open:session-04-session-search) |
:::

## 2. Context and Models

:::card Context and boundaries
- **Context maintenance**: every Step re-assembles a read-only request from persisted history.
- **Boundary / Anchor**: the boundary starts the active window; the anchor provides known usage for incremental estimates.
- **Instruction source / Epoch**: instruction sources form the baseline; compaction starts a new epoch.
:::

:::card Compaction and caching
- **Tool snapshot / Compaction checkpoint**: the per-Step tool set; the new history start after compaction.
- **Overflow / Native / Precompute**: in-Step compaction on overflow, provider-native window replacement, and advance summary generation.
- **Prompt cache**: reuse of a stable prefix, with changes pushed toward the end.
:::

:::card Models and access
- **Model.Ref / Variant**: `providerID / modelID` reference and reasoning-parameter overlays.
- **Provider / Integration / Credential / Identity**: access package, external-service definition, key or token, and shareable identity.
:::

:::detail Full glossary
| Term (EN / 中文) | One-line definition | See |
| --- | --- | --- |
| Context maintenance 上下文维护 | Every Step re-assembles a read-only request from persisted history: projection, trimming, budgeting, compaction and caching. | [Context Overview](open:01-overview) |
| Boundary 历史边界 | The start of the active window: usually the latest completed compaction checkpoint, otherwise the start of the raw transcript. | [Message Projection and History Boundary](open:03-message-projection) |
| Anchor 锚点 | The latest message with known usage; `estimatePrompt` estimates incrementally from the anchor instead of recomputing everything. | [Measurement and Budget](open:08-measurement-window) |
| Instruction source 指令源 | A source feeding the system baseline: project files, config, skills, MCP instructions and so on. | [Instructions](open:05-instructions) |
| Instruction epoch 指令纪元 | The seam between the instruction baseline and history notices after compaction; old notices are not replayed across epochs. | [Instructions](open:05-instructions) |
| Tool snapshot 工具快照 | The tool set actually exposed to the model for one Step, trimmed by Agent, model and Flags. | [Tool Registration, Execution and Snapshots](open:tools-01-tool-registry) |
| Compaction checkpoint 压缩检查点 | The new history start landed after summary or native compaction, replacing the old active window. | [Summary Compaction](open:09-compaction-summary) |
| Overflow compaction 溢出压缩 | When a request fails because it exceeds the context window, compaction is triggered once inside the Step and the request is rebuilt. | [Step Lifecycle](open:04-step-lifecycle) |
| Native compaction 原生压缩 | A checkpoint built with the Provider's own window replacement/compaction capability instead of a local summary. | [Background and Native Compaction](open:10-compaction-background-native) |
| Precompute 后台预计算 | An optimization that produces the summary ahead of time; failures are capped and the result can be discarded. | [Background and Native Compaction](open:10-compaction-background-native) |
| Prompt cache 提示词缓存 | Provider-side reuse of a stable prefix; layout stays fixed and changes are pushed toward the end to keep hits. | [Caching and Provider Adaptation](open:11-caching-providers) |
| Model.Ref 模型引用 | A lightweight `providerID / modelID` reference (optionally with `#variant`) validated for availability and auth by the resolver. | [Providers and Model Resolution](open:model-01-providers-models-auth) |
| Variant 变体 | A per-model overlay of reasoning effort/parameters (e.g. reasoningEffort, budgetTokens); it cannot change cache settings. | [Providers and Model Resolution](open:model-01-providers-models-auth) |
| Provider 提供方 | A loadable model access package declaring its model inventory, protocols and settings. | [Providers and Model Resolution](open:model-01-providers-models-auth) |
| Integration 集成 | The access definition of an external service, declaring available sign-in methods (key / OAuth / command / external). | [Credentials and Identity](open:model-01-providers-models-auth) |
| Credential 凭据 | A key or OAuth token stored in the credential table; one integration may hold several, with only one active. | [Credentials and Identity](open:model-01-providers-models-auth) |
| Identity 身份 | An OIDC/OAuth identity shareable across integrations, letting one account's token serve several services. | [Credentials and Identity](open:model-01-providers-models-auth) |
:::

## 3. Agents, Tools and Extensions

:::card Agents and commands
- **Agent / Subagent**: an agent defines session behaviour; a subagent has its own context and reports back to the parent.
- **Command / Skill**: template-driven commands and on-demand instructions.
:::

:::card Tools and permissions
- **Tool.Info / Code Mode**: tool definitions; batched calls through persistent REPL scripts.
- **Permission policy**: last match wins, deciding allow / ask / deny.
- **Saved grant / Managed policy**: revocable saved grants; mandatory policies evaluated first.
:::

:::card Extension mechanisms
- **MCP / Plugin / Hook**: external tool/resource servers, in-process extensions and runtime hooks.
- **Formatter / Flags**: external format commands after writes; experimental feature switches.
:::

:::detail Full glossary
| Term (EN / 中文) | One-line definition | See |
| --- | --- | --- |
| Agent 代理 | The definition of session behavior: system prompt, model, permissions, tools and instruction sources. | [Agent Model](open:agent-01-agent-model) |
| Subagent 子代理 | An agent spawned by a parent session with its own context and session ID that reports back through a synthetic message. | [Commands, Skills and Subagents](open:agent-02-commands-skills-subagent) |
| Command 斜杠命令 | A user command turning a template into input, optionally with parameters and attachment hints. | [Commands, Skills and Subagents](open:agent-02-commands-skills-subagent) |
| Skill 技能 | On-demand instructions (`SKILL.md` or plugin-registered) that enter context only when needed. | [Commands, Skills and Subagents](open:agent-02-commands-skills-subagent) |
| Tool definition Tool.Info | A tool's name, input/output schemas, description and execute function. | [Tool Registration, Execution and Snapshots](open:tools-01-tool-registry) |
| Permission policy 权限策略 | An ordered rule set where the last match wins and decides allow / ask / deny. | [Rules and Policies](open:tools-02-shell-permissions) |
| Saved grant 已保存授权 | A grant recorded after the user chooses “always allow”, which can be inspected and revoked. | [Permission Evaluation](open:tools-02-shell-permissions) |
| Managed policy 托管策略 | A mandatory policy from the system directory, MDM or Group Policy; evaluated first and not overridable by projects. | [Organization Policies](open:tools-02-shell-permissions) |
| Code Mode 代码模式 | A runtime mode where the model calls tools in batches through persistent REPL scripts. | [Tool Registration, Execution and Snapshots](open:tools-01-tool-registry) |
| MCP | Model Context Protocol, the integration protocol for external tool/resource servers running locally or remotely. | [Plugins and MCP](open:extend-02-plugins-mcp) |
| Plugin 插件 | An in-process extension registered with `define({ id, ... })` (transforms edit registries, hooks observe runtime events). | [Plugins and MCP](open:extend-02-plugins-mcp) |
| Hook 钩子 | A plugin behaviour at a specific point, such as `tool.execute.before`, `session.context` or `permission.evaluate`. | [Hook Domains and Triggers](open:extend-02-plugins-mcp) |
| Formatter 格式化器 | An external formatting command run by file extension after a successful write. | [Formatter and LSP](open:extend-02-plugins-mcp) |
| Flags 标志 | Switches for experimental features, coming from build defaults, `experimental.<flag>` config or `OPENCODE_FLAGS`. | [Flags and Experimental Switches](open:extend-01-config) |
| Home memory 全局记忆 | The cross-project personal workspace (`memory/`, `docs/`, `scripts/` and skills) provided by the `home_memory` flag, with a daily maintenance session. | [Global Memory](open:extend-02-plugins-mcp) |
:::

## 4. Server and Runtime

:::card Local service and discovery
- **Local server**: the background HTTP service started by `opencode serve --service`, the single source of truth for clients.
- **service.json / Pairing**: the discovery file and one-time pairing-code access.
- **SSE / PTY**: the `/api/event` stream and pseudo-terminals that survive restarts.
:::

:::card Remote and automation
- **Remote machine**: another machine joined to the same service with a join key.
- **Automation**: script or prompt tasks triggered by time or events.
:::

:::card Clients and SDK
- **Client / SDK**: HTTP/SSE clients; `@opencode/sdk` hosts routes in-process without a port.
- **HttpApi groups**: the 33 groups composed in the protocol layer, generating OpenAPI and every language client.
:::

:::detail Full glossary
| Term (EN / 中文) | One-line definition | See |
| --- | --- | --- |
| Local server 本地服务 | The background HTTP service started by `opencode serve --service` by default; the single source of truth for TUI, Desktop, CLI and automation. | [HTTP API and Event Stream](open:server-01-http-api-events-sdk) |
| Service discovery file service.json | Written to the state directory by the server as `{ id, version, url, pid, password? }`; clients discover or launch the service from it. | [Auth and Local Service Discovery](open:server-01-http-api-events-sdk) |
| Pairing 配对 | Connecting a browser or another device securely to the local service with a one-time code/link. | [Auth and Local Service Discovery](open:server-01-http-api-events-sdk) |
| SSE event stream / Event feed | `/api/event` encodes public bus events as Server-Sent Events and pushes them to clients. | [The /api/event Event Stream](open:server-01-http-api-events-sdk) |
| PTY 伪终端 | A pseudo-terminal session allocated for tools or interactive terminals; persistent PTYs survive service restarts. | [Clients and Automation](open:server-02-clients-automation-runtime) |
| Remote machine 远程机器 | Another machine joined to the same service with a join key, where tools and terminals can run. | [Clients and Automation](open:server-02-clients-automation-runtime) |
| Automation 自动化 | A task definition and its run records triggered by time or events, running a script or prompt. | [Clients and Automation](open:server-02-clients-automation-runtime) |
| Client 客户端 | An interface or program connected to the local service over HTTP/SSE (TUI, Desktop, CLI, SDK). | [HTTP API and SDK](open:reference-04-http-api) |
| SDK | `@opencode/sdk` is an in-process OpenCode host that executes Server routes without listening on a port. | [HTTP API and SDK](open:reference-04-http-api) |
| HttpApi group | One of the 33 groups composed by `packages/protocol/src/api.ts`, from which OpenAPI and every language client are generated. | [HTTP API and SDK](open:reference-04-http-api) |
:::

## 5. Source Index

:::detail Source locations
- Term sources: the module chapters in this repository (each “See” links directly) and `sample/opencode` v2.6.7 source
- Cross-module schemas and core implementations: `packages/schema/src/*.ts`, `packages/core/src/{session,permission,credential,env-secret,tool-output,snapshot,blob-store,compaction}*`, `packages/server/src/{auth,cors,remote-access}.ts`, `packages/ai/src/{provider-error,schema/errors}.ts`
- Term consistency: when editing the glossary, update both Chinese and English rows and verify constants and field names against the chapters
:::
