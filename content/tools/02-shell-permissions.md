---
level: 进阶
minutes: 7
summary: Shell 执行、规则策略求值、审批流、外部目录与密钥保护。
tags: [Shell, 权限, 审批, 安全]
questions:
  - 一条 shell 命令怎么被解析成权限请求？
  - allow / ask / deny 规则的优先级是怎样的？
  - 「Allow always」保存了什么，为什么有些目录或命令还会再问？
  - 环境密钥与受保护路径是如何防泄漏的？
source: OpenCode v2.6.7 (adc7011828)
---
# Shell 与权限引擎

:::card 权限引擎的职责
- 把 agent 规则、会话规则、保存授权与组织策略合成一个策略。
- 对每个资源求值；需要询问时挂起调用并等待回复。
- 真正决定"这次调用放不放行"的是权限引擎。
:::

:::detail 范围与源码依据
> 对应源码：`packages/schema/src/permission.ts`、`core/permission.ts`、`permission/policy.ts`、`permission/saved.ts`、`shell.ts`、`shell/{select,scan,parse,permissions}.ts`、`file-access.ts`、`filesystem/protected.ts`、`env-secret.ts`、`env-secret/redact.ts`、`managed-policy.ts`、`server/handlers/permission.ts`

工具定义只说明"能做什么"，真正决定"这次调用放不放行"的是权限引擎：它把 agent 规则、会话规则、已保存授权与组织策略合成一个策略，对每个资源求值；需要询问用户时挂起调用，等待 `permission.replied` 事件再继续或拒绝。`permissions` / `policies` 在 `opencode.jsonc` 中的写法与带注释示例见 [配置配方](open:config-02-examples)。
:::

## 1. 规则与策略：`PermissionPolicy`

:::card 规则与通配符
- 规则为 `action`、`resource`、`effect` 三元组。
- `effect` 取 `allow`、`ask`、`deny`；动作与资源支持通配符。
- 路径类动作按平台规则做大小写不敏感匹配。
:::

:::card 两种组合方式
- `override` 层叠时最后匹配的规则生效。
- `fallback` 只在基础结果为 `ask` 时生效。
- 保存的 "Allow always" 不能推翻拒绝。
:::

:::card 多资源求值
- 多个资源按效果格合并：有 `deny` 即拒绝，否则有 `ask` 即询问。
- 全部允许才放行；没有规则匹配默认询问。
- 显式动作只能被具名规则授予，通配允许不算。
:::

:::detail 规则语义、组合与求值细节
一条规则是 `{ action, resource, effect }`，`effect` 为 `allow | ask | deny`；`action` 与 `resource` 都支持通配符（`*`、`**` 等，`Wildcard.match`）。`Policy` 有两种组合方式：

| 组合 | 语义 | 用途 |
| --- | --- | --- |
| `override(base, ...rulesets)` | 有序层叠，**最后匹配的规则生效**（`matchLast`）；新层追加在 base 之后 | 默认 → agent 权限 → 会话权限；插件 `permission.evaluate` 钩子改 effect 后也会按层叠覆写 |
| `fallback(base, secondary)` | 只有 base 的结果是 `ask` 时才用 secondary 结算；base 的 `allow` / `deny` 原样保留 | 已保存的"Allow always"授权只负责把 `ask` 变成 `allow`，不能推翻拒绝 |

`evaluateAll(policy, action, resources)` 把多个资源的结果按**效果格**合并：只要有一个 `deny` 就是 `deny`，否则只要有一个 `ask` 就是 `ask`，全部 `allow` 才 `allow`。没有任何规则匹配时默认是 `ask`（未知动作不会默认放行）。

路径类 action（`external_directory`、`read`、`edit`）按大小写不敏感匹配（macOS / Windows 默认，或根据远程机器的 `hello` 信息）；macOS 和 Windows 上 `.OPENCODE/x` 与 `.opencode/x` 会被视为同一路径，规则匹配也遵循这一点。`explicitActions`（目前是 `artifact_publish`）只能被显式命名的 allow 规则授予，通配 `allow *` 不会自动放行它。
:::

## 2. 求值顺序：一次 `Permission.assert` 经过什么

:::card 求值管线
- 先合并 agent 与会话规则，已拒绝则直接阻断。
- 再应用托管策略，判断是否禁用保存授权。
- 最后用已保存授权兜底 `ask`，并触发插件钩子。
:::

:::card ask 与 reply
- 询问时创建请求并挂起，等待 `permission.replied`。
- `once` 放行本次，`always` 放行并持久化可保存资源。
- `reject` 拒绝且可回传文字反馈给模型。
:::

:::card 无人值守与保存授权
- 无人值守时 `ask` 必须被显式规则允许，否则拒绝。
- 只能保存 `ask → allow`，不改变拒绝结果。
- URL 仅保存 origin，防止放行整站；含通配符或凭据不保存。
:::

:::detail assert 管线、审批流与保存授权
```text
Permission.assert(input)
  1. configured = fromRules(agent.permissions, session.permissions)
       - 找不到 agent 时退化为全体 deny
  2. 若 configured 已 deny → 直接 BlockedError
  3. ManagedPolicy.toolPolicy(policies, input)
       - policies 来自配置/组织文档的 `policies`（tool.use / experimental.tool.auto 等）
       - tool.use deny 优先于一切；experimental.tool.auto deny 强制每次重新询问
  4. saveDenied = ManagedPolicy.saveDenied(policies, input)
       - experimental.permission.save deny 时：不读取、也不保存"Allow always"
  5. effective = fallback(configured, savedPolicy(projectID))
  6. effect = evaluateAll(effective, action, resources)
  7. 触发插件钩子 permission.evaluate（可改 effect / message）
  8. Unattended（无人值守，例如定时自动化）：ask 会被规则结算，否则直接 deny
```

- **`ask` 时**：创建 `Permission.Request`（`id = per_…`）挂到 `pending` Map，发布 `permission.asked` 事件；调用方等待一个 `Deferred`。HTTP 层由 `POST /api/session/:sessionID/permission` 创建、`POST …/permission/:requestID/reply` 回复（`once` / `always` / `reject`，可带文字反馈）；`GET /api/permission/request` 列出待处理请求。
- **`reply`**：`once` 放行本次；`always` 放行并把可保存的资源写入 `permission` 表（按 `project_id` 记录 `action + resource` 为 `allow`，之后作为 fallback 生效）；`reject` 以 `DeclinedError` 失败，带反馈时以 `CorrectedError(feedback)` 把用户意见回传给模型；Location 关闭时挂起请求以 `CancelledError` 结束，删除或移动会话时由 `InteractionSettlement.settle` 把挂起请求逐个 `reject`（`DeclinedError`）。
- **`Unattended`**：没有人在场（自动化、cron 触发的会话）时，`ask` 必须被显式 `Unattended` 规则允许，否则拒绝并提示"没人能批准"；不能由 `always` 规则自动放行的请求会被打上 `metadata.required: true` 要求现场确认；在 `Unattended` 上下文里这类请求直接拒绝并提示没人能批准。
- **保存的授权**：`PermissionSaved` 的 `list/update/remove` 对应 HTTP `permission.saved.*` 供 UI 管理；`add` 只在 `reply("always")` 内部调用，没有对应的 HTTP `permission.saved.add` 接口。只影响 `ask → allow`；对于 web URL，`site(url)` 只保存 origin 与 `origin/*`，防止"允许一个页面"变成"允许整个互联网"；含通配符或凭据的 URL 不保存模式。
:::

## 3. Shell 命令如何变成权限请求

:::card Shell 选择与生命周期
- `shell` 配置优先，否则读取 `/etc/shells` 或平台默认。
- `fish` 与 `nu` 在 Shell 工具的兼容模式（`priority: "compat"`）下被 `deny` 过滤；主流 shell 用登录模式。
- Shell 工具不是 PTY：它运行非交互 pipe/子进程，输出捕获保留 7 天；交互式终端见 [PTY 与持久终端](open:server-03-pty)。
:::

:::card 非交互环境默认值
- 管道 shell 注入无分页、无色、无交互提示的环境变量。
- 避免分页器、提示与进度条挂起或污染输出。
- 交互式 PTY 保持自己的终端设置。
:::

:::card 解析与请求生成
- 每个子命令产生一个 `shell` 资源及可保存前缀。
- 参数中的目录落在项目外时产生 `external_directory` 请求。
- `once` 模式清空可保存模式，不允许 "Allow always"。
:::

:::card 无法解析与工具侧
- 命令替换、heredoc 等不猜测：有 shell 拒绝规则就拒绝。
- 否则生成外部目录与整条命令请求，且永远不可保存。
- 工具执行前逐个 `Permission.assert`，按错误类型决定后续。
:::

:::detail Shell 选择、环境与解析细节
`shell` 工具的权限请求由 `shell/permissions.ts` 的 `requests()` 生成，核心是 `ShellParse.scan(command, program, cwd)`：

- **Shell 选择**（`shell/select.ts`）：`shell` 配置优先；否则读取 `/etc/shells`（Windows 走 `pwsh → powershell → Git Bash → COMSPEC`）。`META` 表把 `fish` 与 `nu` 标为 `deny: true`（不兼容约定的 shell 语法/钩子），仅在 `priority: "compat"`（Shell 工具）时被过滤；交互式普通/持久 PTY 使用 `priority: "config"`，不会因该 `deny` 被过滤。`bash/dash/ksh/sh/zsh` 使用登录模式，PowerShell 系列单独处理。`Shell` 工具运行的是**非交互命令**：本地有 `opencode-pty` 守护进程时经 `create_pipe`（pipe，无终端），否则本地/远程子进程；输出捕获文件在 `<data>/shell/<projectID>/` 保留 7 天（见 [后台任务、回退与数据保留](open:session-02-jobs-revert-retention)）。Shell 工具的 `persistent: true` 是持久 Shell 作业标记（`ShellPersistent`），不是持久 PTY；持久终端创建时若未显式给 `command`，会按会话所在位置解析配置的 shell，失败回退 `$SHELL` 体系（v2.6.3 起）。完整 PTY/持久终端/守护进程与 handoff 见 [PTY 与持久终端](open:server-03-pty)；Shell 工具从扫描到执行、超时后台化与输出截断的完整流程见 [Shell 执行：解析、权限、后台化与输出](open:tools-03-shell-execution)。
- **非交互环境默认值**（`NON_INTERACTIVE_ENV`，v2.6.4）：管道驱动的 shell 命令注入 `TERM=dumb`、`NO_COLOR=1`、`COLORTERM=""`、`PAGER=cat`、`GIT_PAGER=cat`、`GH_PAGER=cat`、`GIT_TERMINAL_PROMPT=0`、`GIT_EDITOR=false`、`GIT_SEQUENCE_EDITOR=false`、`DEBIAN_FRONTEND=noninteractive`、`CARGO_TERM_PROGRESS_WHEN=never`、`PIP_NO_INPUT=1`、`PIP_PROGRESS_BAR=off`、`OPENCODE_TERMINAL=1`，避免分页器、交互提示、ANSI 样式与进度条挂起或污染输出；交互式 PTY 保持自己的终端设置。
- **扫描结果**：解析器把命令拆成各子命令（`&&`、`||`、`;`、管道等）与重定向/目录参数，生成：
  - 目录请求：命令参数中解析出的目录若落在项目目录之外，产生 `external_directory` 请求（资源为目标目录）；
  - shell 请求：每个子命令产生 `shell` 资源（同时给出可保存的前缀模式 `save`）；`once` 模式会清空 `save`（即不允许 “Allow always”），资源仍按解析出的各子命令给出，仅在没有可解析子命令时回退为整条原始命令。
- **无法解析的命令**（`OpaqueReason`：命令替换、复合命令、动态命令名、heredoc、动态执行等）：不猜测。如果当前策略里存在任何 `shell` 的 deny 规则，直接以 `UnverifiableError` 拒绝（"无法验证是否违反 deny，请改写命令"）；否则生成 `external_directory: *` 与 `shell: <原始命令>` 两个请求，且 `save` 为空——这类命令**永远不能**被"Allow always"记住。
- **工具侧**：`shell` 工具在执行前把 `requests()` 的结果逐个交给 `Permission.assert`；被拒则抛 `Permission.BlockedError`，反馈式拒绝抛 `CorrectedError`，Step 根据错误类型决定结束或让模型继续。
:::

## 4. 文件、目录与密钥保护

:::card 外部目录边界
- 文件工具先把路径解析为目标，项目外先请求外部目录再读/写。
- 不同环境即使路径相同也视为不同文件。
- "Always" 保存目标机器上的通配符而非单个文件。
:::

:::card 受保护目录
- 扫描用户 home 时跳过系统与私人目录。
- 避免默认搜索或遍历卷入私人文件。
:::

:::card 环境密钥
- 密钥只写存储，接口只返回摘要，不记录值。
- 保留环境变量名禁止写入，运行时注入 shell 环境。
- 输出中的密钥值会被脱敏，覆盖近期轮换或删除的密钥。
:::

:::detail 路径、保护目录与密钥实现
- **外部目录边界**（`FileAccess`）：所有文件工具先把路径解析成 `Target`（绝对路径、环境/机器、资源标识），落在项目外部时先请求 `external_directory`，再请求 `read` / `edit`。同一个目标在不同环境（本机 / 配对机器）即使路径相同也是两个文件（key 带环境 ID）。"Always" 对文件动作保存的是目标机器上的通配符 `*`（或 `<machine>:*`），而不是单个文件。
- **受保护目录**（`filesystem/protected.ts`）：扫描用户 home 目录时跳过系统目录（macOS 的 Music/Pictures/Movies/Downloads/Desktop/Documents/Public/Applications/Library；Windows 的 AppData/Downloads/Desktop/Documents/Pictures/Music/Videos/OneDrive），避免默认搜索/遍历把私人目录卷进来。
- **环境密钥**（`env-secret.ts`，`env_secrets` flag）：密钥以**只写**方式存于 `env_secret` 表，接口只返回摘要（名称、作用域、时间），`set/remove` 从不记录值；保留名（`PATH`、`HOME`、`USER`、`SHELL`、`IFS`、`LD_PRELOAD`、`LD_LIBRARY_PATH`、`DYLD_INSERT_LIBRARIES`、`DYLD_LIBRARY_PATH`、`NODE_OPTIONS`、`BUN_OPTIONS`，以及 `OPENCODE_SESSION_ID` / `OPENCODE_PASSWORD` / `OPENCODE_FLAGS` / `OPENCODE_CONFIG` 这几个 `OPENCODE_*`）禁止写入。运行时 `resolve(projectID)` 注入到 shell 环境（项目级覆盖全局级），`redactor(projectID)` 用缓存的正则把输出中出现的密钥值替换掉，覆盖当前与近期轮换/删除的密钥。`request_secret` 工具让模型可以请求用户在对话中补全密钥，再由用户选择作用域保存。
:::

## 5. 组织策略（Managed Policy）

:::card 托管动作范围
- 可控制提供方与搜索、工具、权限保存、集成、MCP、技能与插件。
- `tool.use` 的 deny 直接阻止调用，优先于权限规则。
- `experimental.tool.auto` 强制每次重新确认。
:::

:::card 加载优先级
- 托管来源策略排在最前，其次集成文档，再到远程/用户/项目配置。
- 策略按"最早加载者赢"求值。
- 项目配置无法覆盖移除组织策略的限制。
:::

:::detail 托管策略动作与加载顺序
配置/组织文档里的 `policies` 由 `ManagedPolicy` 解释，动作包括：

| action | resource | 效果 |
| --- | --- | --- |
| `provider.use` / `websearch.use` | provider / 搜索提供方 ID | 禁止或允许使用某提供方 |
| `tool.use` | `<tool>:<input>` | deny 直接阻止工具调用（优先于权限规则） |
| `experimental.tool.auto` | 同上 | deny 要求每次重新确认，不允许"Allow always" |
| `experimental.permission.save` | 同上 | 关闭保存与重放授权，但不把已允许调用变成询问 |
| `integration.connect` / `integration.use` | 集成 ID / `<integration>#<account>` | 控制哪些集成/账号可作为模型与工具来源 |
| `mcp.use` / `skill.use` / `plugin.use` | 服务器名 / 技能 ID / 插件目标 | 阻止 MCP、技能或插件 |
| `experimental.server.pair` | `*` | 关闭远程配对、已配对设备与隧道 |

加载优先级上，托管来源（系统目录、macOS MDM plist、Windows 组策略）的 `policies` 在配置合并时被拆出为 `managedPolicies`、反转顺序后放到最前面，集成文档紧随其后加载（仍高于远程/用户/项目配置），因为策略按"最早加载者赢"求值；项目文件无法通过覆盖配置来移除组织策略施加的限制。
:::

## 6. 与其他模块的连接

:::card 与外围模块
- 权限拒绝作为工具错误进入结果，模型可见。
- 会话可携带自己的权限规则集临时收紧或放宽。
- 自动化运行在无人值守模式，走对应策略与逻辑。
:::

:::detail 跨模块连接
- 权限拒绝会作为 `Tool.Error` 进入工具结果，最终成为模型可见的错误信息（见 [工具注册、执行与快照](open:tools-01-tool-registry)）。
- 会话可以携带自己的 `permissions` 规则集（`session.permissions` 由 `switchAgent` / `Session.setPermissions` 更新），从而临时收紧或放宽（见 [事件流与投影](open:session-01-event-store)）。
- 自动化运行在无人值守模式，相关策略与 `Unattended` 逻辑见 [客户端、自动化与运行形态](open:server-02-clients-automation-runtime)。
- 安全边界、凭据保护与信任假设见 [信任边界与访问控制](open:security-01-trust-boundaries)。
:::

## 7. 源码索引

:::detail 源码位置
- 对应源码：`packages/schema/src/permission.ts`、`core/permission.ts`、`permission/policy.ts`、`permission/saved.ts`、`shell.ts`、`shell/{select,scan,parse,permissions}.ts`、`file-access.ts`、`filesystem/protected.ts`、`env-secret.ts`、`env-secret/redact.ts`、`managed-policy.ts`、`server/handlers/permission.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
