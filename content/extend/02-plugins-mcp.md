---
level: 进阶
minutes: 7
summary: 插件来源与钩子域、内置插件，以及 MCP 连接、生命周期和工具注入。
tags: [插件, Hooks, MCP, OAuth, Formatter]
questions:
  - 插件从哪里加载、能扩展哪些能力？
  - 插件钩子有哪些域、按什么顺序触发？
  - MCP 服务器怎么连接、共享连接与掉线恢复？
  - MCP 的工具、提示词和说明怎么进入会话？
source: OpenCode v2.6.7 (adc7011828)
---
# 插件扩展与 MCP

:::detail 范围与源码依据
> 对应源码：`packages/core/src/plugin.ts`、`plugin/{hooks,host,module,service,source-directory}.ts`、`config/plugin/source.ts`、`config/plugin/{entry-observer,skill-scan,skill-file}.ts`、`plugin/home-memory.ts`、`packages/plugin/src/effect/*`、`packages/core/src/mcp/*`、`packages/schema/src/mcp.ts`、`core/formatter.ts`、`formatter/builtins.ts`

插件与 MCP 都是"在不改核心代码的前提下扩展 OpenCode"的机制：插件运行在 OpenCode 进程内，通过类型化 Context 改注册表、监听钩子和订阅事件；MCP 则是外部进程/远程服务器，通过标准协议向会话提供工具、提示词、资源、技能与说明。
:::

## 1. 插件的来源与加载

:::card 三类插件来源
- 配置目录内自动发现：`plugin/` 与 `plugins/` 下的 `.ts` / `.js` 文件或子目录。
- `opencode.json` 的 `plugins`：字符串或 `{ package, options }`，`-` 前缀移除已发现插件。
- 内置插件与外部插件共用同一套 `define({ id, effect })` 接口。
:::

:::card 本地与 npm 加载
- 本地插件可为单文件或带 `package.json` 的目录（按 `server` / `tui` / `rpc` / `gui` 解析入口）。
- 缺失的 npm 包自动安装并按包与目标分代缓存到用户缓存目录。
:::

:::card 组织策略与热重载
- `plugin.use` 策略可拒绝插件目标。
- 插件源路径被监听，源码摘要变化后重载并生成新 source version、替换旧 generation。
- 会话入口通过 `awaitActivation` 等待插件激活完成。
:::

:::card Context 能力
- 插件拿到类型化 `Context`，包含各领域对象与 `ctx.experimental` 下的 `artifact`、`automation`、`push`。
- 每个领域通过 `transform(editor => …)` 改注册表或 `hook(name, cb)` 监听钩子。
- 插件 KV 存储使用 `plugin:` 前缀的独立命名空间。
:::

:::detail 插件来源、加载与上下文能力
`ConfigPluginSource` + `PluginModule` 决定加载哪些插件，顺序为"先发现、后配置"：

| 来源 | 形式 |
| --- | --- |
| 配置目录内自动发现 | 每个配置目录（`.opencode`、全局配置目录等）下的 `plugin/` 与 `plugins/` 目录中的 `.ts` / `.js` 文件或子目录 |
| `opencode.json` 的 `plugins` | 字符串（npm 包名、`file://`、相对路径）或 `{ package, options }`；以 `-` 开头的字符串表示移除已发现的同名插件 |
| 内置插件 | Core 自带，与外部插件走同一套 `define({ id, effect })` 接口 |

- 本地目录插件可以是单文件，也可以是带 `package.json` 的目录（由 `Host.resolve` 找 `server` / `tui` / `rpc` / `gui` 入口）；npm 包在本地不存在时由 `Npm` 自动安装并缓存到 `~/.cache/opencode/npm/<cacheKey>/<generation>/node_modules`（按包与目标分代）。
- **组织策略**：`plugin.use` 策略可拒绝某插件目标；被拒的插件不会加载（对 npm 包同时匹配解析后的目标与原始 spec）。
- **热重载**：插件源路径（含配置根之外的本地路径）由 `ConfigPluginSource` 与 watcher 监听；`PluginModule` 在本地插件源码摘要变化后重新加载、生成新的 source version（`revision = JSON.stringify([operation, version])`），变化后重新激活并替换旧 generation；`Plugin.Service.awaitActivation` 让会话入口等待插件激活完成后再读取命令、技能、钩子与模型目录。v2.6.7 起本地 GUI 插件的 `./gui-experimental` 目录整体被递归监听（忽略 `.git`/`node_modules`/`target`），任意保留文件编辑都会改变包含文件哈希的 GUI revision 并发布 `plugin.updated`。
- **GUI 插件文件包**（v2.6.6 起）：`server.plugin.gui` 支持 `include=files` 与 `revision` 查询；`Plugin.GuiBundle` 新增可选 `files: GuiFile[]`（`{ path, content }`，UTF-8）与 `filesError`；文件收集只读本地插件目录（`plugin.toml`、`icons/**/*.svg`、`.js/.jsx/.ts/.tsx/.json/.html/.css/.wgsl`，跳过 `.d.ts`/点目录/`node_modules`/`target`），限制深度 16、512 文件、单文件 2 MiB、总计 16 MiB，`realpath` 防越界；`revision = sha256([gui.revision, files])`，与客户端传入 revision 相同时不重发文件。这使 Web 与远程服务器客户端也能运行本地 GUI 插件。
- **上下文能力**：插件拿到 `Context`（`packages/plugin/src/effect/plugin.ts`），包含 `app`、`location`、`options` 以及各领域对象：`agent`、`command`、`model`、`provider`、`integration`、`tool`、`skill`、`mcp`、`session`、`permission`、`storage`（KV 命名空间为 `plugin:` + 对插件 id 逐字符十六进制编码 + `:`）、`event`、`rpc`、`websearch`、`worktree`、`reference` 等，以及挂在 `ctx.experimental` 下的 `artifact`、`automation`、`push`；每个领域要么提供 `transform(editor => …)` 修改注册表（agent/tool/command/skill/provider/model…），要么提供 `hook(name, cb)` 监听运行期钩子。
:::

## 2. 钩子域与触发时机

:::card 六个钩子域
- 钩子分为 `session`、`tool`、`permission`、`shell`、`aisdk`、`push` 六个域。
- 回调按注册顺序串行触发，可用 `{ providerID }` 限定某个 provider。
:::

:::card session 钩子
- `prompt` / `context` / `compaction` / `generate` / `title` 覆盖入队、装配、压缩与辅助请求。
- `model.resolve`、`model.request`、`http.*`、`retry` 等可改模型地址、HTTP 改写与重试决策。
:::

:::card 关键约束与观察点
- `tool.execute.before` 是唯一可失败的钩子；`after` 用于观察结果/错误。
- `permission.evaluate`、`shell.create.before`、`aisdk` 与 `push` 各自改写对应字段。
- 插件也可用 `ctx.event` 订阅公开事件与自定义 `rpc.*` 事件。
:::

:::card 内置插件
- Core 内 `plugin/*.ts` 既是功能实现也是插件范例（agent、command、skill、模型目录、计划/目标、MCP 等）。
- 与第三方插件同样通过 `define({ id, effect })` 注册，多数可关闭或覆盖。
- `opencode.provider.opencode` 与 `opencode.config.policy` 位于 `guarded` 集合，不会被 `plugins` 移除。
:::

:::detail 钩子域、触发时机与内置插件
`PluginHooks` 把钩子按六个域注册，`trigger` 按注册顺序串行调用回调（可选 `{ providerID }` 限定只对某个 provider 触发）：

| 域 | 钩子 | 时机 / 能改什么 |
| --- | --- | --- |
| `session` | `prompt`、`context`、`compaction`、`generate`、`title` | 消息入队前（组装入队项时，可改 prompt、metadata、delivery）/ 请求装配后 / 压缩构造后 / 生成与标题请求；`context` 可改 system、messages、tools、options；`compaction` 设置 `result` 可跳过模型摘要直接给出结果 |
| `session` | `experimental.model.resolve`、`model.request`、`http.request`、`http.response`、`experimental.ws.*`、`retry`、`experimental.step`、`experimental.idle`、`fork` | 模型解析前改地址与鉴权、HTTP 请求/响应改写、WebSocket 握手与帧、重试决策（`{ retry, delay }`）、Step/空闲/fork 观察 |
| `tool` | `execute.before` / `execute.after` | 工具调用前（唯一可失败的钩子：返回 `Tool.Error` 即拒绝，可改工具名与输入）；调用后观察结果/错误 |
| `permission` | `evaluate` | 权限求值后、询问前，可改 `effect` 与 `message` |
| `shell` | `create.before` | 创建 shell 进程前，可改命令、cwd、超时、shell、环境变量 |
| `aisdk` | `sdk`、`language` | 构造 AISDK 兼容模型时替换 SDK / LanguageModel（`sdk` 回调事件里可读到 `model` 字段） |
| `push` | 推送通知的编辑/丢弃 | 发送手机通知前 |

插件还可以用 `ctx.event` 订阅公开事件（`EventManifest.ServerEvent` 与插件自定义 `rpc.*` 事件），后者会经由事件流广播给订阅了对应类型的客户端。

### 内置插件

Core 内的 `plugin/*.ts` 既是功能实现也是插件范例：`opencode.agent`（内置 agent）、`opencode.command`（内置命令与 MCP 命令）、`opencode.skill`（内置技能）、`opencode.models.dev`（模型目录）、`opencode.plan` / `opencode.goal` / `opencode.home-memory`（计划模式、目标与全局记忆）、`opencode.mcp.skill` / `opencode.mcp.codemode.defaults`（MCP 技能与 Code Mode 默认值）、`opencode.warming`（缓存保活）、`opencode.prompt.identity` / `opencode.prompt.verbosity`（提示词调整）、`opencode.tool.input.repair`（工具输入修复）、`opencode.fork-notice`，以及 `plugin/provider/*` 下的一批 provider 与模型变换插件（上下文上限、prompt cache key、OpenAI 持久提醒等）。它们和第三方插件一样通过 `define({ id, effect })` 注册，多数可以关闭或覆盖；`opencode.provider.opencode` 与 `opencode.config.policy` 在 `guarded` 集合中，`plugins` 的移除操作不会卸载它们。
:::

:::card 全局记忆：home_memory
- `home_memory` flag 打开且运行在本地环境时，插件准备 `<data>/files` 下的 `memory/`、`memory/projects/`、`docs/`、`scripts/` 与 `<config>/skills` 目录。
- 该工作区注册为名为 `files` 的本地 Reference 源，其说明进入 `core/reference-guidance` 指令；记忆文件本身不会自动加载进上下文。
- 最多每天一次维护：把上次水位之后有更新的顶层会话（排除维护会话）压缩成 `<conversations>`，在一个归档的 `Memory maintenance` 会话里以 queue prompt 让模型整理记忆、文档与技能。
:::

:::detail 工作区、Reference 源与每日维护
`HomeMemoryPlugin`（`packages/core/src/plugin/home-memory.ts`，id `opencode.home-memory`）：

- **启用条件**：`Flag.enabled("home_memory")` 为真；若 `Environment.Service` 存在且 `local` 为假（远程环境），直接跳过。
- **目录准备**：`directory = <data>/files`，`skills = <config>/skills`；启动时 `ensureDir` 创建 `memory/`、`memory/projects/`、`docs/`、`scripts/` 与 `skills/`，失败只记录 warning。
- **Reference 源**：通过 `ctx.reference.transform` 添加本地源 `files`（`Reference.LocalSource`，path 指向工作区），描述写明：这里跨项目、跨会话持久保存用户偏好、人物/账号/决策/纠正；只适用于单个项目的笔记放 `memory/projects/<name>/`；全局规则仍应写进项目 AGENTS.md；`docs/` 管理文档、`scripts/` 放可复用脚本、`skills/<name>/SKILL.md` 写技能；不要放临时草稿。该描述随 [指令系统](open:05-instructions) 的 `core/reference-guidance` 源进入基线。
- **维护调度**：插件启动后立即跑一次 `runMaintenance`，之后每小时 tick；内部用插件存储键 `state/global` 保存 `{ session?, pending?, last }`，首次只写入 `last = now`，之后只有距离 `last` 超过 `DAY`（24 小时）才真正执行。同一个 `directory` 用 `Semaphore` 串行化并发 Location 的维护；插件初始化本身不拿锁，避免唤醒 home Location 时死锁。
- **收集近期对话**：`session.list({ parentID: null, order: "desc", limit: 100 })` 取顶层会话，排除维护会话（`metadata.homeMemoryMaintenance === true`）与当前 `pending` 会话，只保留 `time.updated > last` 的；对每个会话调用 `session.context`，只抽取 `user` 文本与 assistant 的 `text` part，没有 user 行的会话丢弃。单条消息超过 `MESSAGE_LIMIT = 4000` 字符时保留前 `1500` + `[cut]` + 后 `2500`；单会话超过 `SESSION_LIMIT = 40000` 取末尾 40000；总转录超过 `TOTAL_LIMIT = 200000` 时停止追加。
- **维护会话**：优先复用 `pending` 指向的会话（不存在则新建标题为 `Memory maintenance`、location 指向 `home`、metadata 标记维护的会话），并立即 `archived: true` 让它不出现在普通列表。先把 `pending` 写回存储再 `session.prompt({ delivery: "queue", text: maintenance(...) })`；prompt 被接受后才写入 `{ session, last: now }` 水位并清空 pending。若没有新转录，只推进 `last`。
- **维护提示词**：要求模型只修改工作区与技能目录：从新对话中提炼值得长期记住的信息（偏好、人物、账号、决策、纠正、周期任务），更新或删除过时内容，合并/拆分/重命名保持文件小而可 grep，修正技能中变化的步骤与命令，最后汇报增删改内容。
:::

## 3. MCP：配置与连接

:::card 配置结构
- `mcp` 配置包含全局 `timeout` 与 `servers` 映射，服务器分为 local 与 remote。
- 运行时默认超时：`startup` 30 秒、`catalog` 30 秒、`execution` 12 小时（已有会话调用 10 分钟）。
:::

:::card 协议协商
- `protocol` 支持 `"auto"`（默认）、`"legacy"` 与 `"2026-07-28"`。
- `auto` 先探测 `2026-07-28`，不支持则回退 legacy；强制版本不兼容则失败。
:::

:::card 共享连接池
- remote 默认 `pool: true`，local 默认 `false`。
- 仅协商到 `2026-07-28` 的连接可共享，否则回退为每目录独立连接。
- 共享 key 含服务器配置与凭据 ID 等，不同账号不会串线。
:::

:::card 认证与 CLI
- remote 支持标准 `oauth`、静态 `headers` 或 OIDC `identity` 的 Bearer token。
- OAuth 凭据保存在全局凭据表并关联 integration，刷新/撤销复用凭据模块逻辑。
- CLI 提供 `opencode mcp list/add/auth/logout`，发现文档支持 `{tenantid}` 模板。
:::

:::card 工具与命名空间
- 服务器工具注册到当前 Location 的工具表并归属其命名空间。
- Code Mode 下默认经 `execute` 的 `tools["<namespace>"]` 暴露，可用 `codemode: false` 关闭。
- prompts 由 `opencode.command` 注册为 `/server:prompt` 命令；另有资源与 MCP Events 工具。
:::

:::detail MCP 配置、协议、连接池与认证
`mcp` 配置（`packages/schema/src/config/mcp.ts`）有全局 `timeout` 默认值与 `servers` 映射，每个服务器是 local 或 remote：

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

- **超时**：`timeout` 的三个字段在 schema 中都可选、无内置默认值；运行时未配置时默认 `startup` 30 秒、`catalog` 30 秒、`execution` 12 小时（挂接到已有会话的调用为 10 分钟）；上面示例里的数值只是示例。
- **协议协商**：`protocol` 支持 `"auto"`（默认：先探测 `2026-07-28` 修订版，不支持则回退 legacy）、`"legacy"`（initialize 握手，最高支持 `2025-11-25` 修订版）与 `"2026-07-28"`（强制该版本，不兼容则失败）。
- **共享连接池**（`McpPool`）：`pool` 决定多个目录配置相同服务器时是否共享一条连接。remote 默认 `true`，local 默认 `false`；只有协商到 `2026-07-28` 的连接才可共享（legacy 或被池握手拒绝的服务器在本进程生命周期内回退为每目录独立连接）。共享 key 由客户端信息、超时、协议、服务器配置与**凭据 ID**等共同决定（密钥只以指纹参与），所以不同账号不会串线。
- **认证**：remote 服务器可配置 `oauth`（标准 OAuth 流程，另有 `headers` 静态头）或 `identity`（用某个 OIDC 身份的 Bearer token）；OAuth 凭据保存在全局凭据表并关联一个 integration，`refresh` / `revoke` 复用凭据模块的串行刷新逻辑（见 [Provider 与模型解析](open:model-01-providers-models-auth) 相关小节）。CLI 提供 `opencode mcp list/add/auth/logout`；无头或不可交互环境可走表单/配对流程。发现文档里的 issuer 接受含 `{tenantid}` 的 Microsoft Entra 模板（v2.6.4）；晚到的未知响应只记 debug 日志，不再覆盖断连原因（v2.6.3）。v2.6.5 起 `loggedFetch` 仅对与目标服务器**同源**的请求合并其配置 `headers`（`init.headers` 覆盖同名键），跨源请求不携带，避免配置敏感头泄漏给第三方 OAuth 端点。
- **工具与命名空间**：服务器列出的工具注册进当前 Location 的工具表并归属该服务器命名空间；在 Code Mode 下默认通过 `execute` 的 `tools["<namespace>"].…` 暴露（`codemode: false` 可关闭）；同时提供 `list_mcp_resources` / 资源读取、`list_mcp_events`（实验性 MCP Events 订阅，状态 `pending / active / ended`）等内置工具。服务器暴露的 prompts 会被 `opencode.command` 注册成 `/server:prompt` 命令（见 [Commands、Skills 与子代理编排](open:agent-02-commands-skills-subagent)）。
:::

## 4. MCP 生命周期与韧性

:::card 状态机阶段
- `Starting` 可转为 `Idle`、`Disabled`、`NeedsAuth` 或 `Failed`。
- `NeedsAuth` 与 `Failed` 携带错误；只有 `Failed`（及 `Starting`）能携带重试退避。
:::

:::card 保留（retained）
- 断连或启动失败时保留最近成功列出的工具、说明与技能，避免工具快照突变改写前缀缓存。
- 实际调用失败时会明确报错；`Reset` 回到 `Idle` 并保留内容，`Disabled` 必须清空。
:::

:::card 重试与事件
- 失败后按退避计划重连，`status` 为 `failed`/`needs_auth`。
- latch 在离开 `Starting` 时打开，避免调用方白等。
- `PromptsChanged` / `SkillsChanged` 触发命令与技能注册表刷新。
:::

:::card 说明注入
- 只收集当前工具快照中至少有一个工具的服务器 `instructions`。
- 工具被权限完全过滤时，其说明也不会进入上下文。
- 服务器集合或说明变化通过指令增量通知。
:::

:::detail 生命周期状态机与韧性机制
`mcp/lifecycle.ts` 用纯状态机描述每个服务器的阶段：

```text
Starting { started, settled, retained?, retry? }
   ├─ Settled → Idle { retained? }
   ├─ Disabled（配置禁用）
   ├─ NeedsAuth { error, retained? }
   └─ Failed { error, retained?, retry? }
```

- **保留（retained）**：连接断开或启动失败时，最近一次成功列出的工具、说明与技能会被保留在 `retained` 中，会话仍能看到并使用这些工具定义（实际调用失败时会明确报错），避免一次抖动让工具快照突变、连带改写前缀缓存。`Reset` 会回到 `Idle` 并带上保留内容；`Disabled` 必须清空保留；`NeedsAuth` 与 `Failed` 携带错误，只有 `Failed`（以及 `Starting`）能携带重试退避。
- **重试**：失败后按退避计划重连（`McpResilience.Retry`），期间 `status` 为 `failed`/`needs_auth`；启动窗口由 latch 控制，任何离开 `Starting` 的转换都会打开 latch，避免调用方白等。
- **事件**：`PromptsChanged` / `SkillsChanged` 等短暂事件触发命令与技能注册表刷新；每台服务器的连接状态从 `pending / connected / disabled / needs_auth / failed` 暴露给客户端（内部 `Starting` 阶段对外映射为 `pending`）。
- **说明注入**：`McpInstructions` 只收集"在当前工具快照里至少有一个工具"的服务器的 `instructions`，以指令源 `core/mcp-guidance` 渲染 `<mcp_instructions><server name="…">…`；当服务器工具因权限被完全过滤掉时，它的说明也不会进入上下文。服务器集合或说明变化通过指令增量通知（见 [指令系统](open:05-instructions)）。
:::

## 5. 格式化与 LSP 配置

:::card Formatter
- 文件写入/编辑成功后由 `Formatter.file(target)` 触发，仅本地环境生效。
- 按扩展名匹配启用格式化器（prettier、oxfmt、biome、clang-format、ruff 等）。
- `formatter: true` 只启用已安装工具的内置格式化器，也可按工具精细覆盖。
:::

:::card LSP
- 配置 schema 已有 `lsp` 字段，可启用内置语言服务器或覆盖 server 配置。
- 当前核心代码中 LSP 运行时仍以 TODO 形式存在，用于对齐未来/客户端侧能力。
:::

:::detail Formatter 与 LSP 细节
- **Formatter**（`core/formatter.ts` + `formatter/builtins.ts`）：文件写入/编辑成功后由 `Formatter.file(target)` 触发；只对本地环境生效，按扩展名匹配启用的格式化器（内置包括 prettier、oxfmt、biome、clang-format、ruff、air、uv、ocamlformat、pint 等，命令按 `command` / `extensions` 配置且 `$FILE` 替换为文件路径）。`formatter` 配置为 `true` 时只启用已安装工具的内置格式化器，或按 `{ "prettier": { "disabled": true, "command": [...], "extensions": [...], "environment": {...} } }` 精细覆盖。
- **LSP**：配置 schema 已有 `lsp` 字段（启用内置语言服务器或覆盖 server 配置），当前核心代码中 LSP 运行时仍以 TODO 形式存在；相关配置用于与未来/客户端侧能力对齐。
:::

## 6. 小结

:::card 三种机制对比
- 插件运行在进程内，通过注册表 transform 与钩子直接参与请求装配和压缩。
- MCP 是外部进程或远程服务器：工具进快照，prompts 变命令，instructions 进指令源。
- Formatter 在文件编辑后执行，不直接改上下文但影响后续 `read` 结果与文件快照。
:::

:::detail 机制对比表
| 机制 | 运行位置 | 扩展点 | 与上下文的关系 |
| --- | --- | --- | --- |
| 插件 | 进程内 | 注册表 transform + 钩子 | `session.context` / `compaction` 直接参与请求装配与压缩；工具/技能/命令进快照与指令 |
| MCP | 外部进程或远程 | 协议（tools / prompts / resources / skills / instructions） | 工具进快照；prompts 变命令；instructions 进指令源 |
| Formatter | 本地子进程 | 文件编辑后执行 | 不直接改上下文，但影响后续 `read` 结果与文件快照 |
:::

## 7. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/plugin.ts`、`plugin/{gui,hooks,host,module,service,source-directory}.ts`、`config/plugin/source.ts`、`config/plugin/{entry-observer,skill-scan,skill-file}.ts`、`plugin/home-memory.ts`、`packages/plugin/src/effect/*`、`packages/core/src/mcp/*`、`packages/schema/src/mcp.ts`、`core/formatter.ts`、`formatter/builtins.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
