---
level: 入门
minutes: 6
summary: 配置来源与优先级、JSONC 变量替换、热重载与 Flags。
tags: [配置, 热重载, Flags, 托管策略]
questions:
  - OpenCode 会从哪些位置读取配置，谁覆盖谁？
  - 配置里的 {env:…} 与 {file:…} 怎么展开？
  - 什么是 Flags，它们与 experimental 配置项什么关系？
  - 改了配置之后为什么不用重启就生效？
source: OpenCode v2.6.7 (adc7011828)
---
# 配置系统：分层发现、归一化与热重载

:::detail 范围与源码依据
> 对应源码：`packages/core/src/config.ts`、`config/{discovery,normalize,watch,variable,integration,markdown}.ts`、`config/plugin/*`、`packages/schema/src/config.ts`、`packages/schema/src/config/{flag,policy,experimental}.ts`、`core/flag.ts`、`core/managed-policy.ts`

OpenCode 的配置不是"读一个 `opencode.json`"，而是从系统、用户、项目、集成与托管策略多个来源收集成**有序的条目（Entry）列表**，再按层合并；同一套配置既驱动后端服务，也能在运行中热更新。按主题整理的全部可配置项、默认值与可直接套用的示例，见 [可配置项全景](open:config-01-overview) 与 [配置配方](open:config-02-examples)。
:::

## 1. 配置文件的发现范围

:::card 多来源条目
- 从系统、用户、项目、集成与托管策略收集**有序条目（Entry）**。
- 发现结果不只是单个 `opencode.json`，而是按层合并的来源集合。
:::

:::card 来源分组
- 系统目录、平台托管（macOS MDM / Windows 注册表）与全局目录。
- 兼容目录（`.claude` / `.agents`）、显式文件与项目目录。
- 项目覆盖层、集成/托管文档与环境内联内容。
:::

:::card 变量替换与 JSONC
- 先展开 `{env:VAR}` 与 `{file:path}`，再做 JSONC 解析（允许注释与尾逗号）。
- 空环境变量替换为空串；坏文件引用警告后替换为空串。
- `{file:…}` 引用的路径纳入 watcher，文件改动触发配置重载。
:::

:::detail 发现来源与变量替换细节
`ConfigDiscovery.discover()` 产出来源集合：

| 来源 | 位置 | 说明 |
| --- | --- | --- |
| 系统目录 | macOS `/Library/Application Support/opencode`、Linux `/etc/opencode`、Windows `C:\ProgramData\opencode` | 系统级配置文件与目录；可用 `options.system` 替换 |
| 平台托管 | macOS 的 MDM plist `ai.opencode.managed.plist`；Windows 注册表 `HKLM\SOFTWARE\Policies\opencode` 的 `Config` 值 | 仅平台托管开启时读取；macOS 用 `plutil -convert json` 转换后套同样的解析与变量替换 |
| 全局目录 | `~/.config/opencode`（`Global.config`） | 用户级配置与 `agents/commands/skills/plugins` 等目录 |
| 兼容目录 | `~/.claude`、`~/.agents` 以及项目上层的 `.claude` / `.agents` | 兼容 Claude Code / agents 约定；`options.claude: false` 只关闭 `.claude` 目录，`.agents` 始终读取 |
| 显式文件 | `OPENCODE_CONFIG`（`options.file`） | 作为单独一层参与合并（在全局补充之后、内联内容与项目补充之前），不跳过系统、全局或项目发现 |
| 项目目录 | 从当前目录向上查找的每个 `.opencode`、`.agents`、`.claude` 目录，以及目录中的 `opencode.json` / `opencode.jsonc` | 目录条目既包含配置文件，也包含可被各领域扫描的目录（agents、commands、skills、plugins…） |
| 项目覆盖层 | `~/.config/opencode/project/<project-id>/` | `project_overlay` flag 开启时，作为额外的 `.opencode` 目录叠加在项目自身之上 |
| 集成与托管文档 | `wellknown` 发现的远程配置、`ConfigIntegration` 文档（如 Console 组织连接） | 设置可被用户/项目覆盖，但 `policies` 保持最高优先级 |
| 环境内容 | `OPENCODE_CONFIG_CONTENT`（`options.content`） | 内联 JSON 字符串，测试与嵌入场景使用 |

每个文件先用 `ConfigVariable.substitute` 展开 `{env:VAR}` 与 `{file:path}`，再做 **JSONC 解析**（允许注释与尾逗号）：

- `{env:VAR}` 读取环境变量，空值替换为空串；如果直接替换破坏 JSON 合法性，会改用转义后的值再试一次。
- `{file:path}` 相对配置文件所在目录解析（支持 `~/`），读不到文件时警告并替换为空串，避免一个坏引用让整个 Location 起不来；`//` 注释行里的 `{file:…}` 不替换（`{env:…}` 由整段文本正则替换，注释行里仍会生效）。
- `{file:…}` 引用的路径会加入 watcher 的输入集合，文件改动触发配置重载。
:::

## 2. 层叠顺序与优先级

:::card 从低到高合并
- 条目按从低到高排列，后面的覆盖前面的**设置**。
- 托管设置最后加载，可覆盖一切其他配置。
:::

:::card 托管来源拆两部分
- `policies` 单独提前加载，按"最早加载者赢"求值，实际权限最高。
- 其余托管设置放在最后，强制覆盖用户配置。
:::

:::card 条目读取
- 各领域插件逐项读取 `Config.entries()`。
- `Config.latest(entries, key)` 取最后一个定义该字段的文档。
:::

:::detail 层叠顺序与策略求值
`Config.load()` 把条目组织成从低到高的顺序（后面的覆盖前面的**设置**）：

```text
托管策略（policies）          ← 最先加载，按"最早加载者赢"求值 → 实际权限最高
集成文档 / wellknown 文档
全局目录（Global 补充文件与目录）
显式配置文件（OPENCODE_CONFIG / options.file）
直接发现的项目配置文件与目录
项目 .opencode 等目录条目
项目覆盖层（project_overlay）
OPENCODE_CONFIG_CONTENT
托管设置（system / MDM / 组策略） ← 最后加载 → 设置覆盖一切
```

托管来源在加载时被拆成两部分：`policies` 数组单独提前（`managedPolicies`），其余设置放到最后。这样既保证组织策略（`tool.use`、`provider.use`、`plugin.use` 等）能压过项目文件，又让系统级设置可以强制覆盖用户配置。`Config.entries()` 返回的文档列表会被各领域插件逐项读取，`Config.latest(entries, key)` 取"最后一个定义该字段的文档"。

`config/plugin/policy.ts` 与 `managed-policy.ts` 负责策略求值；策略动作表见 [Shell 与权限引擎](open:tools-02-shell-permissions)。
:::

## 3. 归一化与旧版迁移

:::card 旧字段迁移
- `snapshot`、`autoupdate`、`autoshare`、`attachment`、`reference`、`command` 等旧字段自动改写为新字段。
- v1 的 `permission` / `agent` / `provider` / `mcp` / `plugin` 结构会转换；新旧同现以新字段为准并记录 `conflict`。
:::

:::card 诊断与容错
- 不支持的顶层/实验字段与 provider 字段直接产出诊断。
- 解码失败的文件被忽略并记日志，不会让整个服务崩溃。
:::

:::card 顶层字段
- `Config.Info` 覆盖模型、权限、策略、agents、commands、plugins、MCP、providers 等。
- 各领域 schema 位于 `packages/schema/src/config/`。
:::

:::detail 归一化规则与顶层字段
`ConfigNormalize.normalize(input)` 在解码前做结构清洗，并给出 `Diagnostic`（`conflict | invalid | removed | unsupported`）：

- 旧字段迁移：`snapshot` → `snapshots`、`autoupdate` → `update`（`true→auto`、`false→disable`、`"notify"→notify`）、`autoshare` → `share`、`attachment` → `media`、`reference` → `references`、`command` → `commands`、v1 的 `permission` / `agent` / `provider` / `mcp` / `plugin` 结构转换；同名字段同时出现时以新字段为准并记录 `conflict`。
- 不支持字段直接诊断：顶层 `logLevel`、`server`、`subagent_depth`、`layout`，以及 `experimental` 下的 `disable_paste_summary`、`batch_tool`、`openTelemetry`、`primary_tools`、`continue_loop_on_deny`，provider 的 `id/whitelist/blacklist` 等。
- 通过 `Schema.decodeUnknownOption(Info, { onExcessProperty: "ignore" })` 解码成类型化的 `Config.Info`；解码失败的文件被忽略并记日志，不会让整个服务崩溃。

顶层 `Config.Info` 的主要字段：`model`、`default_agent`、`permissions`、`policies`、`agents`、`commands`、`skills`、`plugins`、`mcp`、`providers`、`references`、`instructions`、`formatter`、`lsp`、`compaction`、`media`、`tool_output`、`websearch`、`worktree`、`warming`、`automations`、`shell`、`snapshots`、`share`、`update`、`timezone`、`username`、`experimental` 等；各领域 schema 位于 `packages/schema/src/config/`。
:::

## 4. 热重载：Config 是变更源头

:::card 变更源头
- `Config` 维护根目录拓扑与 watcher 计划。
- 文件内容、新配置文件、`.opencode` 目录增删都产生 `Watcher.Update`。
:::

:::card 观察者重载
- `changes()` 流驱动所有领域观察器。
- agents/commands 重新扫描目录；formatter、MCP、plugins、providers、skills、instructions 各自重载状态。
:::

:::card 防抖与额外监听
- 重载自身做防抖与并发合并；托管来源与集成文档走同一路径。
- 插件源码路径由 `ConfigPluginSource` 直接 watch，变化后重新激活。
:::

:::card 无需重启
- 下一次请求装配读取新的 agent / 工具 / 指令状态。
- 改 `AGENTS.md`、加命令文件或改 MCP 配置都无需重启。
:::

:::detail 热重载链路与观察器
`Config` 不直接刷新业务状态，而是维护一个根目录拓扑与 watcher 计划（`ConfigWatch.plan`）：

- 文件内容、新出现的配置文件、`.opencode` 目录增删都会产生 `Watcher.Update`；
- `Config` 的 `changes()` 流是所有领域观察器的输入：`ConfigEntryObserver.observeSources` 让 agents 与 commands 按目录集合重新扫描并 `reload()`；formatter、MCP、plugins、providers、skills、instructions 等则通过 `ConfigEntryObserver.observe`（监听 `config.updated`）或各自的 watcher 重新加载 `State`；
- 配置重载自身也做防抖与并发合并，避免编辑器保存时抖动；托管来源或集成文档变化走同一条路径；
- 插件源码（本地目录或 `plugins/` 目录）另有 `ConfigPluginSource` 直接 watch 配置根之外的插件路径，变化后重新激活插件；
- 监听器本身也在 v2.6.4 补了稳健性：缺失目录不再在启动时反复抖动，技能监听不再反复重置，重新订阅被替换的目录前先等待旧的取消完成。v2.6.7 起本地 GUI 插件目录被递归监听（`PluginModule.watch` 支持忽略列表并按其去重），任意保留文件变化会触发 GUI revision 更新与 `plugin.updated`。v2.6.5 起配置编辑 `editConfigJson` 对不存在的路径（`value === undefined` 且路径不存在）直接返回原文，不做无意义写回或格式化。

这就是"改 `AGENTS.md`、加一个 `command/*.md` 或修改 `opencode.json` 的 MCP 配置，无需重启即生效"的机制来源；下一次请求装配会读取新的 agent / 工具 / 指令状态（见上下文模块 [指令系统](open:05-instructions) 与 [请求解剖](open:02-request-assembly)）。
:::

## 5. Flags：实验性开关

:::card 三层优先级
- `OPENCODE_FLAGS` 环境变量优先级最高（支持 `all` 与 `-flag`）。
- 其次是 `experimental.<key>` 的显式 true/false，再到通配 `experimental.all_flags`。
- 最后是构建通道默认值：本地/dev 默认开，发布构建默认关。
:::

:::card 特殊约束
- `optInOnly`（`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction`）必须显式开启。
- `localOnly` 的 `opencode_api` 在发布构建中永远不可用。
:::

:::card UI 与变更响应
- `ui` 列表通过 `GET /api/experimental/flag` 暴露给客户端。
- 模块监听 `Flag.changes()` 在切换后重载相关状态。
:::

:::detail Flag 服务与约束细节
`packages/schema/src/config/flag.ts` 定义 `registry`（每个 flag 的说明），Flag 服务把三层输入合成当前值：

1. `OPENCODE_FLAGS` 环境变量（逗号分隔，`all` 表示除 opt-in-only 外全部，也支持 `-flag` 关闭）优先级最高；
2. 配置 `experimental.<key>` 的显式 true/false 次之，其次是通配 `experimental.all_flags`（同样不作用于 opt-in-only）；
3. 构建通道默认值：本地 / dev 构建默认开启（除 `optInOnly`），发布构建默认关闭。

几个约束：

- `optInOnly`：`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction` 必须在 `experimental.<key>` 或 `OPENCODE_FLAGS` 里显式开启，本地/dev 也不默认开；
- `localOnly`：`opencode_api` 在发布构建中永远不可用，无论配置怎么写；
- `ui` 列表（`full_codemode`、`mcp_apps`、`env_secrets`、`sidebar_multi_select`、`no_project`）通过 `GET /api/experimental/flag` 暴露给客户端做 UI 适配；
- 依赖 flag 的模块监听 `Flag.changes()`，切换后重载相关状态（例如 `full_codemode` 会触发 `agent.reload()`、`models-dev` 在 `model_speeds` / `model_promotions` 切换时刷新模型目录）。

与上下文相关的 flag（`compaction_jobs`、`idle_compaction`、`subagent_join`、`full_codemode`、`codemode_repl`、`codemode_agents`、`sqlite_fts` 等）在 [配置、Flags、事件与可观测性](open:12-config-observability) 中集中说明。
:::

## 6. 常见坑

:::card 项目无法解除策略
- 托管 `policies` 单独拆出并最先求值。
- `integration.use` 可阻止集成提供文档，但不会移除其携带的策略。
:::

:::card 环境变量缺失静默
- `{env:…}` 缺失替换为空串而不报错，拼写错误表现为配置未生效。
- `opencode debug config` 可列出当前加载条目；归一化诊断只写入服务日志。
:::

:::card 目录条目也是配置
- `.opencode/` 下的 `opencode.json(c)` 与 `agents/commands/skills` 目录都会被扫描。
- 不要向这些目录随意放置无关 Markdown。
:::

:::card 显式文件仍是单独一层
- `OPENCODE_CONFIG` 不跳过系统/全局/项目发现。
- 它只是层叠顺序中的一层，仍与其他来源合并。
:::

:::detail 常见坑与排查方式
- **项目文件无法解除组织策略**：托管 `policies` 从托管来源单独拆出并最先求值；`integration.use` 可以阻止某个集成提供文档，但不会移除它携带的策略。
- **`{env:…}` 缺失会被替换为空串**：不会报错，所以拼写错误可能表现为"配置看起来没生效"；`opencode debug config` 可以列出当前加载的配置条目（`document` / `directory` 及其路径），归一化诊断只写入服务日志。
- **目录条目也是配置**：`.opencode/` 下出现 `opencode.json(c)` 与 `agents/commands/skills` 目录都会被扫描，不要把这些目录当成普通源码目录随意放无关 Markdown。
- **显式文件是单独一层**：`OPENCODE_CONFIG` 并不跳过系统/全局/项目发现，它只是第 2 节层叠顺序里的一层，仍会与其它来源合并。
:::

## 7. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/config.ts`、`config/{discovery,normalize,watch,variable,integration,markdown}.ts`、`config/plugin/*`、`packages/schema/src/config.ts`、`packages/schema/src/config/{flag,policy,experimental}.ts`、`core/flag.ts`、`core/managed-policy.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
