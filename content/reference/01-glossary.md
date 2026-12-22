---
level: 入门
minutes: 8
summary: 全站术语表：会话与存储、上下文与模型、代理工具与扩展、服务与运行时四组核心概念，中英对照并直达详解章节。
tags: [术语, 词汇表, 索引, 概念]
questions:
  - 这份文档反复出现的 Boundary、Anchor、Epoch、Projection 分别是什么意思？
  - Provider、Integration、Credential、Identity 之间是什么关系？
  - 想快速查某个术语的详细解释，应该去读哪一章？
source: OpenCode v2.6.7 (adc7011828)
---
# 术语表：中英对照与概念索引

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。每条只给一句话定义；“详见”直达展开讲解的章节。术语按模块归组，中英文共用同名章节。
:::

## 1. 会话、存储与组织

:::card 会话与事件
- **Session / Message / Inbox**：会话是带持久事件历史的对话单元；输入先入 Inbox，投递后才成为消息。
- **Durable / Ephemeral**：持久事件分配 seq 并同事务投影；短暂事件只做通知。
- **Projection**：把持久事件应用到 SQLite 表的逻辑，与事件写入同事务。
:::

:::card 后台与持久化
- **Job**：后台工作单元，支持重启恢复与合成通知结算。
- **Revert**：`stage` 恢复文件、`clear` 撤销、`commit` 才真正删除历史。
- **Blob / KV**：SHA-256 内容寻址对象与通用 JSON 键值表。
:::

:::card 位置与工作树
- **Location**：会话或工具操作所处的工作目录上下文。
- **Project**：工作目录所属项目记录，用于配置覆盖、快照与权限作用域。
- **Worktree**：依附 Git 仓库的独立检出目录。
:::

:::detail 完整术语表
| 术语（中 / EN） | 一句话定义 | 详见 |
| --- | --- | --- |
| 会话 Session | 一段带持久事件历史的对话单元，保存消息、用量、回退标记与模型选择。 | [事件流与投影](open:session-01-event-store) |
| 消息 Message | 投影后的会话行，分为用户、助手、工具结果、合成通知、空闲标记等类型。 | [会话如何落库](open:session-01-event-store) |
| Inbox 收件箱 | 尚未投递进会话历史的输入队列；被投递的那一条才会变成模型可见消息。 | [事件流与投影](open:session-01-event-store) |
| 投递 Delivery | 把 Inbox 项变成消息的动作；`steer` 在下一个安全边界投递，`queue` 等到空闲边界。 | [执行生命周期](open:04-step-lifecycle) |
| 持久事件 / 短暂事件 Durable / Ephemeral event | 持久事件分配 seq 并在同一事务投影进表；短暂事件只做通知（流式 delta、权限询问等）。 | [事件流与投影](open:session-01-event-store) |
| 投影 Projection | 把持久事件应用到 SQLite 表的逻辑，和事件写入处于同一事务。 | [事件流与投影](open:session-01-event-store) |
| Job 后台任务 | 会话的后台工作单元（长命令、子代理、Code Mode 脚本），可靠重启恢复与合成通知结算。 | [后台任务、回退与数据保留](open:session-02-jobs-revert-retention) |
| 回退 Revert | Undo/Redo 的三段式状态：`stage` 恢复文件并记录边界，`clear` 撤销，`commit` 才真正删除历史。 | [回退与数据保留](open:session-02-jobs-revert-retention) |
| Blob 内容寻址对象 | 按 SHA-256 命名的大对象（媒体、工具输出），以引用计数保护并由回收器清理。 | [Blob 与保留](open:session-02-jobs-revert-retention) |
| KV 键值存储 | SQLite 里的通用 JSON 键值表；插件使用带命名空间前缀的视图。 | [KV 与格式化存储](open:session-02-jobs-revert-retention) |
| Location 位置 | 一个会话/工具操作所处的工作目录上下文，可带项目、工作区与远程机器信息。 | [会话如何落库](open:session-01-event-store) |
| 项目 Project | 工作目录所属的项目记录，用于配置覆盖、快照、Blob 与权限作用域。 | [事件流与投影](open:session-01-event-store) |
| Worktree 工作树 | 依附于 Git 仓库的独立检出目录，可在其中开启新会话而不影响主工作区。 | [客户端与自动化](open:server-02-clients-automation-runtime) |
| 会话全文搜索 Session search | 由 SQLite FTS5 与触发器维护的会话派生索引，向模型提供 `opencode.session.search` / `read` 工具。 | [会话全文搜索](open:session-04-session-search) |
:::

## 2. 上下文与模型

:::card 上下文与边界
- **Context maintenance**：每个 Step 都从持久化历史重新装配只读请求。
- **Boundary / Anchor**：边界是活动窗口起点；锚点提供已知用量以增量估算。
- **Instruction source / Epoch**：指令来源构成基线，压缩后进入新纪元。
:::

:::card 压缩与缓存
- **Tool snapshot / Compaction checkpoint**：单步工具集合；压缩后的新历史起点。
- **Overflow / Native / Precompute**：溢出时步内压缩、Provider 原生替换窗口、提前生成摘要。
- **Prompt cache**：稳定前缀复用，变更尽量后置。
:::

:::card 模型与接入
- **Model.Ref / Variant**：`providerID / modelID` 引用与推理参数覆盖。
- **Provider / Integration / Credential / Identity**：接入包、外部服务定义、密钥令牌与可共享身份。
:::

:::detail 完整术语表
| 术语（中 / EN） | 一句话定义 | 详见 |
| --- | --- | --- |
| 上下文维护 Context maintenance | 每个 Step 都从持久化历史重新装配只读请求：投影、裁剪、预算、压缩与缓存。 | [上下文总览](open:01-overview) |
| 历史边界 Boundary | 当前活动窗口的起点，通常是最近一次完成的压缩检查点，否则是原始转录开头。 | [消息投影与历史边界](open:03-message-projection) |
| 锚点 Anchor | 最近一次已知用量的消息；`estimatePrompt` 从锚点开始增量估算，避免全量重算。 | [度量与预算](open:08-measurement-window) |
| 指令源 Instruction source | 进入系统基线的指令来源：项目文件、配置、技能、MCP 说明等。 | [指令系统](open:05-instructions) |
| 指令纪元 Epoch | 压缩后指令基线与历史通知的衔接边界；跨纪元不再重放旧通知。 | [指令系统](open:05-instructions) |
| 工具快照 Tool snapshot | 单个 Step 实际暴露给模型的工具集合，按 Agent、模型与 Flags 裁剪。 | [工具注册、执行与快照](open:tools-01-tool-registry) |
| 压缩检查点 Compaction checkpoint | 摘要压缩或原生压缩落库后的新历史起点，替换旧的活跃窗口。 | [总结式压缩](open:09-compaction-summary) |
| 溢出压缩 Overflow compaction | 请求因超出上下文窗口失败时，在 Step 内触发一次压缩并重建请求。 | [执行生命周期](open:04-step-lifecycle) |
| 原生压缩 Native compaction | 借助 Provider 自身窗口替换/压缩能力生成的 checkpoint，不依赖本地摘要。 | [后台与原生压缩](open:10-compaction-background-native) |
| 后台预计算 Precompute | 在真正需要压缩前提前生成摘要的优化，失败有次数上限且可被丢弃。 | [后台与原生压缩](open:10-compaction-background-native) |
| 提示词缓存 Prompt cache | Provider 侧对稳定前缀的复用；布局固定、变更尽量后置以命中缓存。 | [缓存与 Provider 适配](open:11-caching-providers) |
| 模型引用 Model.Ref | `providerID / modelID`（可带 `#variant`）的轻量引用，由解析器校验可用性与认证。 | [Provider 与模型解析](open:model-01-providers-models-auth) |
| 变体 Variant | 同一模型上的推理强度/参数覆盖（如 reasoningEffort、budgetTokens），不能修改缓存配置。 | [Provider 与模型解析](open:model-01-providers-models-auth) |
| Provider 提供方 | 一个可加载的模型接入包，声明模型清单、协议与设置。 | [Provider 与模型解析](open:model-01-providers-models-auth) |
| 集成 Integration | 外部服务的接入定义，声明可用登录方式（key / OAuth / command / external）。 | [凭据与身份](open:model-01-providers-models-auth) |
| 凭据 Credential | 存在 credential 表里的密钥或 OAuth 令牌，同一集成可存多个、只有一个活跃。 | [凭据与身份](open:model-01-providers-models-auth) |
| 身份 Identity | 可被多个集成共享的 OIDC/OAuth 身份，用同一账号下的令牌访问多个服务。 | [凭据与身份](open:model-01-providers-models-auth) |
:::

## 3. 代理、工具与扩展

:::card 代理与指令
- **Agent / Subagent**：代理定义会话行为；子代理拥有独立上下文并对父会话回报。
- **Command / Skill**：模板命令与按需加载的说明书。
:::

:::card 工具与权限
- **Tool.Info / Code Mode**：工具定义；通过持久 REPL 脚本批量调用。
- **Permission policy**：最后匹配者生效，决定 allow / ask / deny。
- **Saved grant / Managed policy**：可撤销的已保存授权；最先求值的强制策略。
:::

:::card 扩展机制
- **MCP / Plugin / Hook**：外部工具资源服务器、进程内扩展与运行期钩子。
- **Formatter / Flags**：写入后的外部格式化命令；实验性功能开关。
:::

:::detail 完整术语表
| 术语（中 / EN） | 一句话定义 | 详见 |
| --- | --- | --- |
| 代理 Agent | 会话行为的定义：系统提示、模型、权限、工具与指令来源。 | [Agent 模型](open:agent-01-agent-model) |
| 子代理 Subagent | 由父会话派生、拥有独立上下文与会话 ID 的代理，完成后向父会话合成回报。 | [Commands、Skills 与子代理](open:agent-02-commands-skills-subagent) |
| 斜杠命令 Command | 把模板文本变成输入的用户命令，可带参数与附件提示。 | [Commands、Skills 与子代理](open:agent-02-commands-skills-subagent) |
| 技能 Skill | 按需加载的说明书（`SKILL.md` 或插件注册），在需要时进入上下文。 | [Commands、Skills 与子代理](open:agent-02-commands-skills-subagent) |
| 工具定义 Tool.Info | 工具的名称、输入/输出 schema、描述与执行函数。 | [工具注册、执行与快照](open:tools-01-tool-registry) |
| 权限策略 Permission policy | 有序规则集合，按“最后匹配者生效”决定 allow / ask / deny。 | [规则与策略](open:tools-02-shell-permissions) |
| 已保存授权 Saved grant | 用户选择“以后总是允许”后写入的授权记录，可查看与撤销。 | [权限求值](open:tools-02-shell-permissions) |
| 托管策略 Managed policy | 来自系统目录、MDM 或组策略的强制策略，最先求值且项目无法覆盖。 | [组织策略](open:tools-02-shell-permissions) |
| Code Mode 代码模式 | 让模型通过持久 REPL 脚本批量调用工具的运行时模式。 | [工具注册、执行与快照](open:tools-01-tool-registry) |
| MCP | Model Context Protocol，外部工具/资源服务器的接入协议，本地或远程运行。 | [插件扩展与 MCP](open:extend-02-plugins-mcp) |
| 插件 Plugin | 通过 `define({ id, ... })` 注册进程内扩展（transform 修改注册表，hook 监听运行期事件）。 | [插件扩展与 MCP](open:extend-02-plugins-mcp) |
| 钩子 Hook | 插件在特定时机插入的行为，如 `tool.execute.before`、`session.context`、`permission.evaluate`。 | [钩子域与触发时机](open:extend-02-plugins-mcp) |
| 格式化器 Formatter | 文件写入成功后按扩展名运行的外部格式化命令。 | [格式化与 LSP](open:extend-02-plugins-mcp) |
| 标志 Flags | 控制实验性功能开闭的开关，可来自构建默认值、配置 `experimental.<flag>` 或 `OPENCODE_FLAGS`。 | [Flags 与实验性开关](open:extend-01-config) |
| 全局记忆 Home memory | `home_memory` flag 提供的跨项目个人工作区（`memory/`、`docs/`、`scripts/` 与技能）及每日维护会话。 | [全局记忆](open:extend-02-plugins-mcp) |
:::

## 4. 服务与运行时

:::card 本地服务与发现
- **Local server**：`opencode serve --service` 启动的后台 HTTP 服务，是各客户端的唯一事实来源。
- **service.json / Pairing**：服务发现文件与一次性配对码接入。
- **SSE / PTY**：`/api/event` 事件流与可跨重启接管的伪终端。
:::

:::card 远端与自动化
- **Remote machine**：通过加入密钥接入同一服务的另一台机器。
- **Automation**：由时间或事件触发的脚本/提示词任务。
:::

:::card 客户端与 SDK
- **Client / SDK**：HTTP/SSE 客户端；`@opencode/sdk` 进程内宿主直接执行路由。
- **HttpApi 分组**：协议层组合的 33 个组，OpenAPI 与各语言客户端都由它生成。
:::

:::detail 完整术语表
| 术语（中 / EN） | 一句话定义 | 详见 |
| --- | --- | --- |
| 本地服务 Local server | 默认由 `opencode serve --service` 启动的后台 HTTP 服务，也是 TUI、Desktop、CLI 与自动化的唯一事实来源。 | [HTTP API 与事件流](open:server-01-http-api-events-sdk) |
| 服务发现文件 service.json | 服务启动后写入 state 目录的 `{ id, version, url, pid, password? }`，客户端据此发现或拉起服务。 | [鉴权与本地服务发现](open:server-01-http-api-events-sdk) |
| 配对 Pairing | 用一次性配对码/链接把浏览器或另一台设备安全接入本地服务。 | [鉴权与本地服务发现](open:server-01-http-api-events-sdk) |
| SSE 事件流 / Event feed | `/api/event` 把总线上的公开事件编码成 Server-Sent Events 推给客户端。 | [/api/event 事件流](open:server-01-http-api-events-sdk) |
| PTY 伪终端 | 为工具或交互终端分配的伪终端会话；持久 PTY 可在服务重启后继续接管。 | [客户端与自动化](open:server-02-clients-automation-runtime) |
| 远程机器 Remote machine | 通过加入密钥连接到同一服务的另一台机器，可在其上执行工具与运行终端。 | [客户端与自动化](open:server-02-clients-automation-runtime) |
| 自动化 Automation | 由时间/事件触发、按脚本或提示词执行的任务配置与运行记录。 | [客户端与自动化](open:server-02-clients-automation-runtime) |
| 客户端 Client | 通过 HTTP/SSE 连接本地服务的界面或程序（TUI、Desktop、CLI、SDK）。 | [HTTP API 与 SDK](open:reference-04-http-api) |
| SDK | `@opencode/sdk` 是进程内的 OpenCode 宿主，直接执行 Server 路由而不监听端口。 | [HTTP API 与 SDK](open:reference-04-http-api) |
| HttpApi 分组 | `packages/protocol/src/api.ts` 组合的 33 个组，OpenAPI 与各语言客户端都由它生成。 | [HTTP API 与 SDK](open:reference-04-http-api) |
:::

## 5. 源码索引

:::detail 源码位置
- 术语出处：本仓库各模块正文（每条「详见」直达）与 `sample/opencode` v2.6.7 源码
- 跨模块 schema 与核心实现：`packages/schema/src/*.ts`、`packages/core/src/{session,permission,credential,env-secret,tool-output,snapshot,blob-store,compaction}*`、`packages/server/src/{auth,cors,remote-access}.ts`、`packages/ai/src/{provider-error,schema/errors}.ts`
- 术语一致性：维护术语表时同步更新中英文行，并核对各章中的常量与字段名
:::
