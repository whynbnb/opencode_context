---
level: 入门
minutes: 9
summary: 一页看全 OpenCode 2.x 的可配置项：模型、提示词与 Agent 身份、权限、压缩、扩展与运行时开关，以及每一项的默认值。
tags: [配置, 权限, 模型, Agent, 提示词, 速查]
questions:
  - OpenCode 2.x 一共有哪些可配置的内容，分成哪几类？
  - 每一项配置写在哪里：opencode.jsonc、Markdown 文件、目录、环境变量还是 Flags？
  - 哪些配置有默认值，哪些默认关闭需要显式开启？
  - 提示词、Agent 身份和模型分别由哪些字段控制？
source: OpenCode v2.6.7 (adc7011828)
---
# 可配置项全景：什么可以配、在哪里配

:::card 配置的三大类
- **模型与调用**：选哪个模型、连哪个网关。
- **Agent 与行为**：身份、提示词、权限、指令、命令与技能。
- **上下文与运行时环境**：压缩、媒体、工具输出、shell、MCP、插件与 Flags。
:::

:::detail 范围与源码依据
> 对应源码：`packages/schema/src/config.ts`、`packages/schema/src/config/*.ts`、`packages/schema/src/{agent,permission,provider,model,mcp}.ts`、`core/config/{discovery,markdown}.ts`、`core/config/plugin/*.ts`、`core/plugin/agent.ts`、`core/plugin/plan.ts`、`core/config/plugin/identity.ts`。本页是可配置项的速查总览；配置如何发现、合并与热重载见 [配置系统](open:extend-01-config)，可直接套用的完整配方见 [配置配方](open:config-02-examples)。

OpenCode 的可配置内容可以拆成三类：**模型与调用**（用哪个模型、连哪个网关）、**Agent 与行为**（身份、提示词、权限、指令、命令、技能）、**上下文与运行时环境**（压缩、媒体、工具输出、shell、MCP、插件、Flags）。`Config.Info`（`packages/schema/src/config.ts`）是唯一的顶层总 schema：所有 `opencode.json(c)` 文档最终都解码成它，而 Markdown 文件只是把同一批字段的某一部分换成了更好写的格式。
:::

## 1. 配置写在哪：文档、目录与运行时开关

:::card 配置入口
- JSONC 文档：项目/全局 `opencode.json(c)`、系统目录与环境变量注入。
- Markdown 与约定目录：Agent、命令、技能、常驻指令与插件。
- 环境变量：配置文件位置、内联配置、Flags 与模型目录开关。
- 运行时开关与接口：宿主级偏好与临时覆盖，不写入项目文件。
:::

:::card 合并与热重载
- JSONC 支持注释、尾逗号与 `{env:VAR}` / `{file:path}` 替换。
- 多来源按托管策略到托管设置层叠，后者覆盖前者。
- Markdown 与配置目录由观察器扫描，改动无需重启。
- 目录扫描兼容 `.opencode`、`.agents`、`.claude`。
:::

:::detail 配置入口与合并规则
| 写法 | 典型位置 | 能配什么 |
| --- | --- | --- |
| JSONC 文档 | 项目及上层的 `.opencode/opencode.json(c)`、全局 `~/.config/opencode/opencode.json(c)`、系统目录、`OPENCODE_CONFIG`、`OPENCODE_CONFIG_CONTENT` | `Config.Info` 的全部顶层键 |
| Markdown 文件 | `.opencode/agents/<name>.md`、`.opencode/commands/<name>.md`、技能目录的 `SKILL.md`、项目/全局 `AGENTS.md` | Agent 定义、斜杠命令、技能、常驻指令；front matter 与 JSON 字段同源 |
| 约定目录 | `.opencode/plugin/`、`.opencode/skills/` 等 | 插件源码、技能、Agent、命令的自动发现 |
| 环境变量 | `OPENCODE_CONFIG`、`OPENCODE_CONFIG_CONTENT`、`OPENCODE_FLAGS`、`OPENCODE_DISABLE_FREE_MODELS` 等 | 配置文件位置、内联配置、Flags、模型目录与免费模型开关 |
| 运行期开关与接口 | `OPENCODE_FLAGS`、`Config.Patch`（`shell`、`agents.<id>.model`、`experimental.mcp_apps` / `env_secrets`）、权限回复、`/connect` | 宿主级偏好与临时覆盖，不写入项目文件 |

- JSONC 文档允许注释与尾逗号，支持 `{env:VAR}` 与 `{file:path}` 变量替换（见 [配置系统](open:extend-01-config) 的变量替换一节）；同一组文件按"托管策略 → 集成 → 全局 → 显式文件 → 项目 → 项目覆盖层 → `OPENCODE_CONFIG_CONTENT` → 托管设置"层叠，后面的覆盖前面的设置。
- Markdown 文件与配置目录由各自的 `config/plugin/*` 观察器扫描并热重载：`agent.ts`、`command.ts`、`skill.ts`、`source.ts`（插件）、`instruction.ts` 等；文件改动无需重启即可生效。
- 目录扫描遵循兼容约定：`.opencode`、`.agents`、`.claude`（`options.claude: false` 只关闭 `.claude`）；agent 目录是 `agent/`、`agents/`，旧的 `mode/`、`modes/` 只扫直接子文件。
:::

## 2. 可配置内容总览（八类）

:::card 核心配置类别
- 模型与调用：模型、Provider、网关、联网搜索与生成工具默认模型。
- Agent 与提示词：默认 Agent、自定义 Agent、指令、命令与技能。
- 权限与安全：工具规则、组织策略、子代理嵌套与密钥保护。
- 上下文与压缩：自动压缩、保留历史、工具输出截断、图片限制与缓存保活。
:::

:::card 环境、扩展与运行时
- 工具执行环境：shell、格式化、LSP、快照、worktree 与监听忽略。
- 扩展与外部引用：插件、MCP 服务器、本地目录或 Git 引用。
- 服务与客户端：更新、分享、企业服务、显示名、时区与自动化。
- 实验性开关：按 flag 名开关功能及少量实验项。
:::

:::detail 八类可配置内容总表
| 类别 | 涉及键与文件 | 一句话说明 |
| --- | --- | --- |
| 模型与调用 | `model`、`providers`、`websearch`、`identities`、`experimental.video_generate` / `image_generate` | 选哪个模型、走哪个网关、模型窗口与价格、生成工具默认模型 |
| Agent 与提示词 | `default_agent`、`agents`、`agents/<name>.md`、`instructions`、`commands`、`skills` | 会话由谁执行、系统提示词与指令从哪来、斜杠命令与技能 |
| 权限与安全 | `permissions`、`policies`、`experimental.env_secrets`、`experimental.subagent_depth` | 工具放行/询问/拒绝规则、组织级策略、子代理嵌套与密钥保护 |
| 上下文与压缩 | `compaction`、`tool_output`、`media.image`、`warming` | 何时自动压缩、保留多少历史、工具输出截断、图片限制与缓存保活 |
| 工具执行环境 | `shell`、`formatter`、`lsp`、`snapshots`、`worktree.directory`、`watcher.ignore` | 用哪个 shell、写入后是否格式化、语言服务器、撤销快照、worktree 位置与监听忽略 |
| 扩展 | `plugins`、`mcp` | 进程内插件与外部 MCP 服务器（含超时、OAuth、连接池、协议） |
| 外部引用 | `references` | 把本地目录或 Git 仓库登记为可按需读取的外部上下文 |
| 服务与客户端行为 | `update`、`share`、`enterprise.url`、`username`、`timezone`、`automations`、`experimental.location_idle_timeout` / `machine_relays` | 更新策略、分享开关（保留字段）、企业分享服务、显示名、调度时区、自动卸载空闲 Location 与远程机器中继 |
| 实验性开关 | `experimental.*`、`experimental.all_flags`、`OPENCODE_FLAGS` | 按 flag 名开启/关闭的功能与少量实验项 |
:::

## 3. 顶层键逐项速查

:::card 模型与身份键
- `model` 与 `providers`：默认模型、Provider 声明与模型目录。
- `identities`：命名 OIDC 或命令式公司身份。
- `agents` 与 `default_agent`：Agent 定义与默认 Agent。
- `websearch`：关闭或指定联网搜索 Provider。
:::

:::card 规则与指令键
- `permissions` 与 `policies`：工具级规则与组织级策略。
- `instructions`、`commands`、`skills`：指令来源、斜杠命令与技能。
- `references`：本地目录或 Git 仓库引用。
:::

:::card 扩展与上下文键
- `plugins` 与 `mcp`：插件目标与 MCP 服务器。
- `compaction`、`tool_output`、`media.image`：压缩、截断与图片限制。
- `warming`：缓存保活。
:::

:::card 工具环境与运行时键
- `shell`、`formatter`、`lsp`、`snapshots`：执行与编辑环境。
- `worktree.directory`、`watcher.ignore`：worktree 与监听忽略。
- `update`、`share`、`enterprise.url`、`username`、`timezone`、`automations`：服务与客户端行为。
- `experimental`：实验性开关。
:::

:::detail 顶层键完整速查表
下表覆盖 `Config.Info` 的全部顶层键（顺序与源码大致一致）。"未配置时"只写对使用有影响的默认值。

| 顶层键 | 关键取值 | 未配置时 | 详见 |
| --- | --- | --- | --- |
| `$schema` | 配置 JSON Schema URL（如 `https://opencode.ai/config.json`） | 仅编辑器补全 | [配置系统](open:extend-01-config) |
| `model` | `"provider/model"`、`"provider/model#variant"` 或 `{ providerID, model, variant? }` | 最近会话用过的模型 → 第一个可用聊天模型 | [模型解析](open:model-01-providers-models-auth) |
| `providers` | 按 Provider ID 映射：`name`、`package`、`env`、`settings`、`headers`、`body`、`models`、`identity`、`discovery`、`canonical` | 只用内置 Provider 插件与 models.dev 目录 | [Provider 解析](open:model-01-providers-models-auth) |
| `identities` | 命名身份：`oidc`（issuer、client_id…）或 `command`（输出 token 的命令） | 无共享身份 | [Provider 与模型解析](open:model-01-providers-models-auth) |
| `agents` | 按 Agent ID 映射：`model`、`request`、`system`、`description`、`mode`、`hidden`、`color`、`steps`、`disabled`、`permissions` | 内置 build / general / explore / plan / compaction / title / summary | [Agent 字段](open:agent-01-agent-model) |
| `default_agent` | Agent ID | `build`（若可选） | [默认 Agent](open:agent-01-agent-model) |
| `permissions` | 有序规则数组 `{ action, resource, effect }`，`effect` 为 `allow` / `ask` / `deny` | 每个 agent 默认允许 `*`，读取 `*.env*` 需 `ask`（`*.env.example` 允许） | [Shell 与权限引擎](open:tools-02-shell-permissions) |
| `policies` | 有序策略数组 `{ action, resource, effect }`，`effect` 为 `allow` / `deny` | 不限制 | [组织策略](open:tools-02-shell-permissions) |
| `instructions` | 额外指令来源：文件、目录、glob、`~/…` 或 URL 的字符串数组 | 自动发现 AGENTS.md / CLAUDE.md 等 | [指令系统](open:05-instructions) |
| `commands` | 按命令名映射：`template`、`description`、`agent`、`model`、`subagent` | 只有内置 `init` / `review` 与 MCP prompts | [Commands](open:agent-02-commands-skills-subagent) |
| `skills` | 额外技能路径或索引 URL 的字符串数组 | 只扫描配置目录与兼容目录 | [Skills](open:agent-02-commands-skills-subagent) |
| `references` | 按名称映射：字符串（以 `.` / `/` / `~` 开头视为本地目录，否则视为 Git 仓库）或 `{ path }` / `{ repository, branch? }`，可带 `description`、`hidden` | 无外部引用 | [配置系统](open:extend-01-config) |
| `plugins` | 插件目标字符串或 `{ package, options }`；以 `-` 开头表示移除 | 只加载自动发现与内置插件 | [插件扩展](open:extend-02-plugins-mcp) |
| `mcp` | `timeout`（`startup` / `catalog` / `execution`）与 `servers`（local / remote 配置） | 无 MCP 服务器 | [MCP](open:extend-02-plugins-mcp) |
| `compaction` | `auto`、`background`、`keep.tokens`、`buffer`（如 `"20%"` 或 token 数） | `auto: true`、`background: true`、`keep: 15000`、`buffer` 为 `max(15%, 16k)` 留空 | [总结式压缩](open:09-compaction-summary) |
| `tool_output` | `max_lines`、`max_bytes` | `2000` 行、`51200` 字节（50 KiB）；超限时首尾各半截断 | [工具输出](open:07-limits-media-tools) |
| `media.image` | `auto_resize`、`max_width`、`max_height`、`max_base64_bytes` | `true`、`2000`、`2000`、`5 MiB` | [工具输出与媒体](open:07-limits-media-tools) |
| `warming` | 布尔值或 `{ prompt, interval, duration }`；`interval` 可为 `"auto"` | `false`（不保活） | [缓存与 Provider 适配](open:11-caching-providers) |
| `shell` | 可执行文件路径 | 由 `ShellSelect` 从 `/etc/shells` 等选择（禁止 fish、nu） | [Shell 与权限引擎](open:tools-02-shell-permissions) |
| `formatter` | 布尔值或按格式化器映射的 `{ disabled, command, environment, extensions }` | 不启用格式化器；设为 `true` 才启用已安装工具对应的内置格式化器 | [格式化与 LSP](open:extend-02-plugins-mcp) |
| `lsp` | 布尔值或按服务器映射的 `{ command, extensions, disabled, env, initialization }` | 使用内置配置 | [格式化与 LSP](open:extend-02-plugins-mcp) |
| `snapshots` | 布尔值 | `true`（用于撤销/回退快照） | [回退与数据保留](open:session-02-jobs-revert-retention) |
| `worktree.directory` | 新 worktree 的父目录（可相对主检出或 `~/…`） | 使用默认策略目录 | [服务与客户端](open:server-02-clients-automation-runtime) |
| `watcher.ignore` | glob 字符串数组 | 不额外忽略 | [配置系统](open:extend-01-config) |
| `websearch` | `false` 或 `{ provider: "random" | "<id>" }` | 未指定默认 Provider（沿用已保存的选择，或由用户/客户端选择） | [工具注册](open:tools-01-tool-registry) |
| `update` | `"disable"` / `"notify"` / `"auto"` | 宿主默认 | [服务与客户端](open:server-02-clients-automation-runtime) |
| `share` | `"manual"` / `"auto"` / `"disabled"` | 仅保留在 schema 与归一化中；2.6.x 核心不再消费（会话分享已移除） | [配置系统](open:extend-01-config) |
| `enterprise.url` | 企业分享服务地址 | 未启用 | [服务与客户端](open:server-02-clients-automation-runtime) |
| `username` | 显示名与遥测身份 | 系统/宿主默认 | — |
| `timezone` | IANA 时区名，如 `Asia/Shanghai` | 服务器本地时区（用于调度） | [服务与客户端](open:server-02-clients-automation-runtime) |
| `automations` | 布尔值 | `true` | [服务与客户端](open:server-02-clients-automation-runtime) |
| `experimental` | 各 flag 的布尔值、`all_flags`、`subagent_depth`、`location_idle_timeout`、`machine_relays`、`video_generate` / `image_generate` 等 | 由 Flag 通道默认值决定 | [配置系统](open:extend-01-config) |
:::

## 4. 权限与策略：能做什么由谁决定

:::card `permissions`：工具级规则
- 有序 `{ action, resource, effect }` 数组，`effect` 为 `allow` / `ask` / `deny`。
- **最后匹配的规则生效**；顶层规则追加在每个 Agent 规则之后。
- 已保存的"Allow always"只能把 `ask` 变为 `allow`，不能推翻 `deny`。
:::

:::card `policies`：组织级策略
- 只有 `allow` / `deny`，按受控资源种类生效。
- 覆盖 Provider、工具、MCP、技能、插件、联网搜索与集成等动作。
- 托管来源的策略最先单独求值，项目文件无法解除。
:::

:::card 匹配细节
- `write` 与 `patch` 按 `edit` 动作检查。
- 路径类动作的 `~` / `$HOME` 按主目录展开，默认大小写不敏感。
- `shell` 的 `resource` 是原始 shell 文本，不做路径展开。
:::

:::detail 权限、策略与示例
权限与策略是两套分工不同的机制：

- **`permissions`（工具级规则）**：有序数组，每条 `{ action, resource, effect }`。`action` 是工具名或伪动作（`read`、`edit`、`write` 也走 `edit`、`patch`、`shell`、`glob`、`grep`、`webfetch`、`websearch`、`question`、`subagent`、`skill`、`execute`、`external_directory` 等），`resource` 支持通配符，`effect` 为 `allow` / `ask` / `deny`。**最后匹配的规则生效**：顶层 `permissions` 追加到每个 agent 规则之后，会话规则再叠在其上；已保存的"Allow always"只能把 `ask` 变成 `allow`，不能推翻 `deny`。
- **`policies`（组织级资源策略）**：只有 `allow` / `deny`，`action` 是受控资源的种类：`provider.use`、`tool.use`、`experimental.tool.auto`、`experimental.permission.save`、`experimental.server.pair`、`integration.connect`、`integration.use`、`mcp.use`、`skill.use`、`plugin.use`、`websearch.use`。托管来源的 `policies` 单独提前求值，项目文件无法解除。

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

路径类动作（`read`、`edit`、`external_directory`）的 `resource` 中的 `~` / `$HOME` 按当前用户主目录展开，匹配默认大小写不敏感（macOS / Windows）；`shell` 的 `resource` 是原始 shell 文本，不做路径展开。完整求值链路、无法解析命令与 `Unattended` 规则见 [Shell 与权限引擎](open:tools-02-shell-permissions)。
:::

## 5. Agent 身份与提示词：改哪个字段

:::card 内置 Agent
- `build` 是默认主 Agent；`general` 与 `explore` 是子代理。
- `explore` 使用只读专用提示词与受限权限。
- `plan` 通过 `instructions` 注入只读规划说明。
- `compaction`、`title`、`summary` 为隐藏辅助 Agent。
:::

:::card 身份字段
- `name`、`description`、`mode`、`hidden`、`color`、`steps` 决定 Agent 是谁。
- Agent ID 来自 `agents` 的键或 Markdown 文件名。
- JSON 覆盖只能改 `description`、`color`、`hidden`。
:::

:::card 提示词与模型字段
- `system` **整体替换**默认系统提示词，但 `# Your Model` 仍会插入。
- `instructions` 是叠加指令源，仅由插件或内置 `plan` 使用。
- `model`、`request`、`permissions` 决定模型、请求覆盖与权限。
:::

:::card `identities` 不是 Agent 身份
- 配置的是公司身份提供方：`oidc` 或 `command`。
- Provider 或远程 MCP 用 `identity` 引用，token 以 Bearer 发送。
- 一次登录可共享给多个 Provider 与 MCP。
:::

:::detail 内置 Agent 表与字段说明
内置 Agent 由 `plugin/agent.ts` 与 `plugin/plan.ts` 注册，配置只能按 ID 覆盖或 `disabled: true` 移除：

| Agent ID | 模式 | 身份与提示词 | 权限要点 |
| --- | --- | --- | --- |
| `build` | primary，默认 | 默认系统提示词；描述 "The default agent. Executes tools based on configured permissions." | 默认规则 + 允许 `question` |
| `general` | subagent | 默认系统提示词；通用多步任务与并行研究 | 默认规则 + 拒绝 `question` |
| `explore` | subagent | `system = PROMPT_EXPLORE`（只读搜索专家，整体替换默认提示词） | 先 `* deny`，再允许 `read` / `grep` / `glob` / `shell` / `webfetch` / `websearch` 等；`.env*` 读取为 `ask`；`subagent` 拒绝 |
| `plan` | primary | `instructions = { selected, unselected }`：进入 Plan 模式时注入只读规划说明，切走时发送"不再处于 Plan 模式" | 允许 `question`；`edit` 全拒绝但 `~/.opencode/plan/*` 允许 |
| `compaction` | primary + hidden | 无 `system`；仅用于为摘要选择专用模型 | 默认规则 |
| `title` | primary + hidden | `system = PROMPT_TITLE`（3–5 个词的标题，含示例） | 全部拒绝 |
| `summary` | primary + hidden | `system = PROMPT_SUMMARY`（PR 描述风格摘要） | 全部拒绝 |

决定"Agent 是谁、说什么"的字段分两层：

- **身份**：`name`（Markdown front matter 可写；JSON 覆盖只改 `description`、`color`、`hidden`）、`description`（下拉框与子代理清单里展示）、`mode`（`primary` / `subagent` / `all`）、`hidden`、`color`、`steps`。agent ID 由 `agents` 的键或 Markdown 文件名决定。
- **提示词与模型**：`system` 是**整体替换**默认系统提示词（存在时跳过模型特化模板，但 `# Your Model` 身份块仍会插入）；`instructions` 是叠加在提示之外的指令源（`core/agent`），只在 JSON 配置 schema 之外由插件或内置 `plan` 使用——`opencode.json` / Markdown agent 文件不暴露 `instructions` 字段，想追加而不替换请用顶层 `instructions` 指令文件或插件。`model`、`request`（`headers` / `body`）、`permissions` 决定它用哪个模型、带什么请求覆盖与权限。

默认提示词的逐段内容、模型特化与加载顺序见 [系统提示词](open:06-system-prompt)；Agent 字段、加载顺序与子代理派发见 [Agent 字段](open:agent-01-agent-model) 与 [Commands、Skills 与子代理](open:agent-02-commands-skills-subagent)。

另外，`identities` 配置的是**公司身份提供方**（不是 Agent 身份）：`oidc` 走 OpenID Connect 登录，`command` 执行一条命令打印 token；Provider 或远程 MCP 服务器在自身配置里写 `identity: "<id>"`，就会把该身份的 token 作为 `Authorization: Bearer` 发送，一次登录可共享给多个 Provider 与 MCP。详见 [Provider 与模型解析](open:model-01-providers-models-auth)。
:::

## 6. LLM / Provider：模型从哪里来

:::card 模型解析顺序
- 会话显式模型 → `agent.model` → 该会话最近用过的模型。
- 再回退到配置的 `model` → 最近未归档会话模型 → 第一个可用聊天模型。
:::

:::card Provider 配置要点
- `model` 支持 `provider/model#variant` 或显式对象。
- `providers.<id>` 声明接入包、`settings`、请求覆盖、模型目录与身份。
- 模型级字段覆盖能力、上下文与输出上限、价格与变体。
- `websearch` 可关闭、随机复用或指定 Provider。
:::

:::card 共享 `settings` 字段
- 超时、`compaction` 类型、`cache` TTL 与 `warming`。
- `transport`、`encoding`、`tls` 等连接选项。
- 凭据不直接写 JSON：用 `/connect`、`env` 或 `{env:…}`。
:::

:::detail 模型解析与 Provider 字段说明
模型解析顺序是：会话显式模型 → `agent.model` → 该会话最近一次运行用过的模型 → resolver 回退（配置的 `model` → 最近未归档会话用过的模型 → 第一个可用聊天模型）。LLM 相关配置集中在四处：

- **`model`**：默认模型，支持 `provider/model#variant` 简写或 `{ providerID, model, variant }` 显式对象。
- **`providers.<id>`**：声明或覆盖一个 Provider。`package` 指定接入包（内置 `@opencode/ai/providers/*`、`file://` 或 npm 包），`settings` 里的 `baseURL`、`apiKey` 与超时/编码/传输/缓存/压缩策略会注入接入包；`headers` / `body` 做请求覆盖；`env` 声明可用的环境变量名；`models` 覆盖或新增模型；`identity` 绑定 `identities`；`discovery` 从网关拉取模型列表（`openai` / `openrouter` / `litellm`）；`canonical` 把自定义 ID 指向另一家 Provider 的目录。
- **`providers.<id>.models.<id>`**：模型级覆盖，包括 `modelID`（别名指向原始模型）、`name`、`family`、`capabilities`（`tools`、`input` / `output` 模态、`temperature`、`reasoning`）、`limit`（`context` / `input` / `output`）、`cost`（输入/输出/缓存读写价与上下文档位）、`variants`、`settings` / `headers` / `body`、`disabled`、`package`、`releaseDate`、`realtime`。
- **`websearch`**：`false` 关闭联网搜索工具，`{ provider: "random" }` 在可用 Provider 间随机复用，或指定 provider ID。

`Provider.Settings` 的公共字段（也是 provider / model / variant 共享的 `settings`）：`timeout`（总超时）、`headerTimeout`、`chunkTimeout`、`compaction`（`{ type: "summary" | "native" }`）、`cache`（`ttl` 如 `"5m"` / `"1h"`，`warming` 布尔或 `{ interval, duration }`）、`transport`（`"http"` / `"websocket"`）、`encoding`（`"zstd"` / `"gzip"` / `"none"`）、`tls`（`cert` / `key` / `passphrase`，常配 `{file:…}`）；其余键原样传给接入包（如 `baseURL`、`apiKey`、`region`）。凭据不直接写在 JSON 里：优先走 `/connect` 保存到凭据表，或用 `env` / `{env:…}` 变量替换。机制细节见 [Provider 与模型解析](open:model-01-providers-models-auth)。
:::

## 7. 上下文、压缩与工具环境

:::card 压缩（`compaction`）
- `auto` 控制自动压缩，`background` 后台预写摘要。
- `keep.tokens` 是压缩后保留的最近历史预算。
- `buffer` 可用百分比或 token 数，未设时留 `max(15%, 16k)`。
:::

:::card 工具输出与媒体
- `tool_output` 超过行数或字节阈值时首尾各半截断，完整输出落盘保留 7 天。
- `media.image` 开启 `auto_resize` 时先缩放，否则按上限拒绝。
:::

:::card 缓存保活与工具环境
- `warming` 为活跃会话发保活请求，可由 `settings.cache.warming` 覆盖。
- `shell`、`formatter`、`lsp`、`snapshots` 控制执行与编辑环境。
- `worktree.directory` 与 `watcher.ignore` 控制 worktree 与文件监听。
:::

:::detail 上下文、压缩与工具环境说明
- **`compaction`**：`auto` 控制自动压缩，`background` 在接近自动压缩时后台预写摘要，`keep.tokens` 是压缩后保留的最近历史预算，`buffer` 是在窗口下方预留的空间（百分比字符串 `"1%"`–`"99%"` 或 token 数；未设时 `calculateCeiling` 取 `max(15%, 16k)`，窗口不足 32k 时只留 15%）。详见 [总结式压缩](open:09-compaction-summary) 与 [后台与原生压缩](open:10-compaction-background-native)。
- **`tool_output`**：工具输出超过 `max_lines` 或 `max_bytes` 时首尾各半截断，完整输出落盘并保留 7 天；详见 [工具输出与媒体](open:07-limits-media-tools)。
- **`media.image`**：图片输入开关与限制，`auto_resize` 开启时先尝试缩放，否则直接按 `max_base64_bytes` 拒绝；详见 [工具输出与媒体](open:07-limits-media-tools)。
- **`warming`**：为最近活跃的会话发保活请求，避免 prompt cache 过期；可在 provider / model 的 `settings.cache.warming` 上按范围覆盖；详见 [缓存与 Provider 适配](open:11-caching-providers)。
- **`shell` / `formatter` / `lsp` / `snapshots` / `worktree.directory` / `watcher.ignore`**：执行与编辑工具的环境参数；`formatter` 的 `command` 用 `$FILE` 占位待格式化文件；`watcher.ignore` 追加到 Location 文件监听忽略列表；详见 [Shell 与权限引擎](open:tools-02-shell-permissions) 与 [格式化与 LSP](open:extend-02-plugins-mcp)。
:::

## 8. 默认值与默认关闭清单

:::card 关键默认值
- `compaction`：`auto` 与 `background` 为 `true`，`keep.tokens` 为 `15000`。
- `tool_output`：`2000` 行、`51200` 字节（50 KiB）。
- `media.image`：`auto_resize: true`，宽高上限 `2000`，上限 `5 MiB`。
- `snapshots: true`、`automations: true`、`warming: false`。
:::

:::card 运行时与 Agent 默认
- MCP 超时默认 30 秒 / 30 秒 / 12 小时（挂接会话 10 分钟）。
- 自定义 Agent 默认 `mode: "primary"`，允许 `*`，敏感环境文件需确认。
- 实验性 flag 本地/dev 默认开启、发布构建默认关闭。
- `subagent_depth` 默认 `2`，`location_idle_timeout` 默认 `"60 minutes"`。
:::

:::card 必须显式开启的 Flags
- opt-in-only：`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction`。
- `opencode_api` 为 localOnly，发布构建始终不可用。
- `all_flags` / `OPENCODE_FLAGS=all` 打开其余全部 flag。
- 逐 flag 显式配置优先于 `all_flags`。
:::

:::detail 默认值完整表格与 Flags 说明
| 配置 | 未配置时的默认行为 |
| --- | --- |
| `compaction` | `auto: true`、`background: true`、`keep.tokens: 15000`；`buffer` 取 `window - max(floor(window × 0.15), window >= 32000 ? 16000 : 0)` |
| `tool_output` | `max_lines: 2000`、`max_bytes: 51200`（50 KiB） |
| `media.image` | `auto_resize: true`、`max_width: 2000`、`max_height: 2000`、`max_base64_bytes: 5 MiB` |
| `snapshots` | `true` |
| `warming` | `false`；开启后 `interval: "auto"`（模型缓存 TTL 的 90%，无 TTL 为 4 分钟）、`duration: "30 minutes"` |
| `automations` | `true` |
| `mcp.timeout` | `startup` 30 秒、`catalog` 30 秒、`execution` 12 小时（挂接到已有会话的调用 10 分钟）；示例里的数值只是示例 |
| `mcp.servers.<name>.pool` | remote 默认 `true`，local 默认 `false`；`codemode` 默认 `true`；`protocol` 默认 `"auto"` |
| `agents` | 内置 7 个 Agent；新建自定义 Agent 默认 `mode: "primary"`、权限允许 `*` 且 `*.env` / `*.env.*` 为 `ask`、`*.env.example` 为 `allow` |
| `permissions` | 没有匹配规则时求值为 `ask`；agent 默认规则里有一条 `* allow` 兜底，顶层 `permissions` 追加其后 |
| `experimental` flags | 除 opt-in-only 外，本地与 dev 构建默认开启、发布构建默认关闭 |
| `subagent_depth` | `2` |
| `location_idle_timeout` | `"60 minutes"`；`false` 表示永不卸载 |

**必须显式开启的 opt-in-only flags**：`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction`——即使本地/dev 构建也不会默认打开，必须在 `experimental.<key>` 或 `OPENCODE_FLAGS` 里点名。**发布构建始终不可用**：`opencode_api`（localOnly）。用 `experimental.all_flags: true` 或 `OPENCODE_FLAGS=all` 可打开其余全部 flag（不含 opt-in-only），逐 flag 显式配置优先于 `all_flags`。完整 registry 见 [配置系统](open:extend-01-config) 与 `packages/schema/src/config/flag.ts`。
:::

## 9. 源码索引

:::detail 源码位置
- 总 schema 与各领域：`packages/schema/src/config.ts`、`packages/schema/src/config/{agent,model,provider,compaction,media,tool-output,shell,formatter,lsp,mcp,plugin,policy,reference,command,websearch,worktree,warming,watcher,identity,experimental,flag}.ts`
- 运行时结构与默认值：`packages/schema/src/{agent,permission,provider,model,mcp}.ts`
- 配置加载与观察器：`packages/core/src/config.ts`、`config/{discovery,normalize,variable,markdown}.ts`、`config/plugin/{agent,command,skill,instruction,provider,identity,mcp,formatter,observers,source}.ts`
- 内置 Agent 与权限默认：`core/plugin/agent.ts`、`core/plugin/plan.ts`、`core/agent.ts`、`core/permission.ts`、`core/permission/policy.ts`
- 上下文相关默认值：`core/session/compaction.ts`（`RESERVE_SHARE` / `RESERVE_MIN`）、`core/tool-output.ts`、`core/image.ts`、`core/plugin/warming.ts`
:::
