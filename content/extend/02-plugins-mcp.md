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
source: OpenCode v2.6.4 (a448ad5c1c)
---
# 插件扩展与 MCP

> 对应源码：`packages/core/src/plugin.ts`、`plugin/{hooks,host,module,service,source-directory}.ts`、`config/plugin/source.ts`、`config/plugin/{entry-observer,skill-scan,skill-file}.ts`、`packages/plugin/src/effect/*`、`packages/core/src/mcp/*`、`packages/schema/src/mcp.ts`、`core/formatter.ts`、`formatter/builtins.ts`

插件与 MCP 都是"在不改核心代码的前提下扩展 OpenCode"的机制：插件运行在 OpenCode 进程内，通过类型化 Context 改注册表、监听钩子和订阅事件；MCP 则是外部进程/远程服务器，通过标准协议向会话提供工具、提示词、资源、技能与说明。

## 1. 插件的来源与加载

`ConfigPluginSource` + `PluginModule` 决定加载哪些插件，顺序为"先发现、后配置"：

| 来源 | 形式 |
| --- | --- |
| 配置目录内自动发现 | 每个配置目录（`.opencode`、全局配置目录等）下的 `plugin/` 与 `plugins/` 目录中的 `.ts` / `.js` 文件或子目录 |
| `opencode.json` 的 `plugins` | 字符串（npm 包名、`file://`、相对路径）或 `{ package, options }`；以 `-` 开头的字符串表示移除已发现的同名插件 |
| 内置插件 | Core 自带，与外部插件走同一套 `define({ id, effect })` 接口 |

- 本地目录插件可以是单文件，也可以是带 `package.json` 的目录（由 `Host.resolve` 找 `server` / `tui` / `rpc` / `gui` 入口）；npm 包在本地不存在时由 `Npm` 自动安装并缓存到 `~/.cache/opencode/npm/<cacheKey>/<generation>/node_modules`（按包与目标分代）。
- **组织策略**：`plugin.use` 策略可拒绝某插件目标；被拒的插件不会加载（对 npm 包同时匹配解析后的目标与原始 spec）。
- **热重载**：插件源路径（含配置根之外的本地路径）由 `ConfigPluginSource` 与 watcher 监听；`PluginModule` 在本地插件源码摘要变化后重新加载、生成新的 source version（`revision = JSON.stringify([operation, version])`），变化后重新激活并替换旧 generation；`Plugin.Service.awaitActivation` 让会话入口等待插件激活完成后再读取命令、技能、钩子与模型目录。
- **上下文能力**：插件拿到 `Context`（`packages/plugin/src/effect/plugin.ts`），包含 `app`、`location`、`options` 以及各领域对象：`agent`、`command`、`model`、`provider`、`integration`、`tool`、`skill`、`mcp`、`session`、`permission`、`storage`（KV 命名空间为 `plugin:` + 对插件 id 逐字符十六进制编码 + `:`）、`event`、`rpc`、`websearch`、`worktree`、`reference` 等，以及挂在 `ctx.experimental` 下的 `artifact`、`automation`、`push`；每个领域要么提供 `transform(editor => …)` 修改注册表（agent/tool/command/skill/provider/model…），要么提供 `hook(name, cb)` 监听运行期钩子。

## 2. 钩子域与触发时机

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

## 3. MCP：配置与连接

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
- **认证**：remote 服务器可配置 `oauth`（标准 OAuth 流程，另有 `headers` 静态头）或 `identity`（用某个 OIDC 身份的 Bearer token）；OAuth 凭据保存在全局凭据表并关联一个 integration，`refresh` / `revoke` 复用凭据模块的串行刷新逻辑（见 [Provider 与模型解析](open:model-01-providers-models-auth) 相关小节）。CLI 提供 `opencode mcp list/add/auth/logout`；无头或不可交互环境可走表单/配对流程。发现文档里的 issuer 接受含 `{tenantid}` 的 Microsoft Entra 模板（v2.6.4）；晚到的未知响应只记 debug 日志，不再覆盖断连原因（v2.6.3）。
- **工具与命名空间**：服务器列出的工具注册进当前 Location 的工具表并归属该服务器命名空间；在 Code Mode 下默认通过 `execute` 的 `tools["<namespace>"].…` 暴露（`codemode: false` 可关闭）；同时提供 `list_mcp_resources` / 资源读取、`list_mcp_events`（实验性 MCP Events 订阅，状态 `pending / active / ended`）等内置工具。服务器暴露的 prompts 会被 `opencode.command` 注册成 `/server:prompt` 命令（见 [Commands、Skills 与子代理编排](open:agent-02-commands-skills-subagent)）。

## 4. MCP 生命周期与韧性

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

## 5. 格式化与 LSP 配置

- **Formatter**（`core/formatter.ts` + `formatter/builtins.ts`）：文件写入/编辑成功后由 `Formatter.file(target)` 触发；只对本地环境生效，按扩展名匹配启用的格式化器（内置包括 prettier、oxfmt、biome、clang-format、ruff、air、uv、ocamlformat、pint 等，命令按 `command` / `extensions` 配置且 `$FILE` 替换为文件路径）。`formatter` 配置为 `true` 时只启用已安装工具的内置格式化器，或按 `{ "prettier": { "disabled": true, "command": [...], "extensions": [...], "environment": {...} } }` 精细覆盖。
- **LSP**：配置 schema 已有 `lsp` 字段（启用内置语言服务器或覆盖 server 配置），当前核心代码中 LSP 运行时仍以 TODO 形式存在；相关配置用于与未来/客户端侧能力对齐。

## 6. 小结

| 机制 | 运行位置 | 扩展点 | 与上下文的关系 |
| --- | --- | --- | --- |
| 插件 | 进程内 | 注册表 transform + 钩子 | `session.context` / `compaction` 直接参与请求装配与压缩；工具/技能/命令进快照与指令 |
| MCP | 外部进程或远程 | 协议（tools / prompts / resources / skills / instructions） | 工具进快照；prompts 变命令；instructions 进指令源 |
| Formatter | 本地子进程 | 文件编辑后执行 | 不直接改上下文，但影响后续 `read` 结果与文件快照 |

## 7. 源码索引

- 对应源码：`packages/core/src/plugin.ts`、`plugin/{hooks,host,module,service,source-directory}.ts`、`config/plugin/source.ts`、`config/plugin/{entry-observer,skill-scan,skill-file}.ts`、`packages/plugin/src/effect/*`、`packages/core/src/mcp/*`、`packages/schema/src/mcp.ts`、`core/formatter.ts`、`formatter/builtins.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.4，提交 `a448ad5c1c`）
