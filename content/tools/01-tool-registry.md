---
level: 进阶
minutes: 7
summary: 工具如何注册、校验、执行，以及快照与 Code Mode 目录。
tags: [Tools, 工具注册, Code Mode, 钩子]
questions:
  - 工具是怎么注册和更新的？内置工具有哪些？
  - 一次工具调用的校验、钩子与错误归一化流程是什么？
  - 每个 Step 的工具快照是怎么裁剪出来的？
source: OpenCode v2.6.7 (adc7011828)
---
# 工具注册、执行与快照

:::card 工具是唯一通道
- 模型只能通过工具与外界交互。
- 工具统一为带 Schema 的 `Tool.Info`，由 `Tool.Service` 维护。
- 每一步按权限、agent 与模型策略快照可用工具。
:::

:::detail 范围与源码依据
> 对应源码：`packages/schema/src/tool.ts`、`packages/core/src/tool.ts`、`tool/runtime.ts`、`tool/model-policy.ts`、`tool/plugin/*`、`codemode/tool.ts`、`session/context.ts`、`session/runner/step.ts`

工具是模型与外界交互的唯一通道。OpenCode 2.x 把工具定义统一成带 Schema 的 `Tool.Info`，由 `Tool.Service` 维护成可变换的注册表；每一步请求时再按权限、agent 与模型策略快照出"这一轮能用的工具"。
:::

## 1. 工具定义：`Tool.Info`

:::card 定义字段
- 包含 `name`、`input`、`output?`、`description` 与 `execute`。
- `freeform` 支持非 JSON 调用方式。
- `options` 可设命名空间、权限动作名与 Code Mode 选项。
:::

:::card 三种执行形态
- 普通函数、`Tool.idempotent` 幂等重跑、`Tool.durable` 持久阶段执行。
- `Tool.Context` 提供会话、agent、进度与嵌套 `tool.call` 等能力。
:::

:::card 插件变换与缓存
- 插件通过 `tool.transform` 增删改工具。
- 变更通知会重建定义缓存，Schema 仅转换一次直到重新注册。
:::

:::detail Tool.Info 类型与字段说明
```ts
type Tool.Info = {
  name: string                       // 暴露给模型的调用名
  input: ValueSchema                 // Effect Schema / Standard Schema / JSON Schema
  output?: ValueSchema
  description: string
  freeform?: Freeform                // 某些模型用纯文本/正则/语法而非 JSON 调用
  execute: (input, context) => Effect<Result, Tool.Error>
  options?: {
    namespace?: string
    permission?: string              // 权限 action 名（默认按 name）
    codemode?: boolean | { pinned?: boolean; description?: string; input?; output?; idempotent?: boolean }
  }
}
```

- `execute` 有三种形态：普通函数、`Tool.idempotent(fn)`（Code Mode 挂起后可用同一 key 安全重跑）、`Tool.durable({ start, wait, cancel })`（阶段化持久执行，挂起时保存 JSON 状态，恢复时从 `wait` 继续，真正取消才调 `cancel`）。直接调用时 `durable` 在同一进程内先 `start` 再 `wait`，失败/中断自动 `cancel`。
- `Tool.Context` 带 `sessionID`、`agent`、`messageID`、调用 `id`（`CallID`）、`progress(update)` 上报进度、可选 `cancel` 信号、`codemode` 标记、`automation` 标记，以及 `tool.call(name, input)` 用于在一个工具内部调用另一个已注册工具（同样经过输入校验、钩子与权限）。
- 插件通过 `ctx.tool.transform(editor => editor.add/update/remove/namespace(...))` 增删改工具；`State` 的变更通知会让 `Tool.Service` 重建内部定义缓存（每个工具的 JSON Schema 只转换一次，直到重新注册）。
:::

## 2. 内置工具一览

:::card 文件与搜索工具
- `read` 读文件目录，缺失时做规范等价名恢复与重定位。
- `write` / `edit` 写文件与精确替换；`patch` 与它们按模型互斥。
- `glob` / `grep` 做路径与内容搜索，`full_codemode` 下隐藏。
:::

:::card Shell 与交互工具
- `shell` 执行命令，支持前台超时、后台化与输出截断。
- `todowrite` 受 flag 控制；`question` 向用户提问并等待回答。
:::

:::card 编排与后台工具
- `subagent` 派生子代理，`skill` 加载技能正文。
- `wait` / `cancel` 管理后台 Job，`cd` / `machine` 受 `machines` flag 控制。
- `opencode.session.search` / `read` 在 `sqlite_fts` 开启时搜索历史会话（见 [会话全文搜索](open:session-04-session-search)）；`interrupt` 用于打断其他会话。
:::

:::card 可选能力工具
- `artifact_*`、`automation`、媒体生成、MCP 等按 flag 或配置启用。
- MCP 工具按服务器命名空间注册。
:::

:::detail 内置工具表格
内置工具位于 `packages/core/src/tool/plugin/*.ts`，通过内置插件在启动时注册：

| 工具名 | 作用 | 备注 |
| --- | --- | --- |
| `read` | 读文件/目录 | 默认最多 2000 行/项；文件缺失时在同目录做规范等价名（NFC、空格、弯引号）恢复与错根路径重定位，近似名（`similar`）只作为错误里的 “Did you mean” 建议；读取媒体时结果文本为 `<Image|Video|Audio|PDF> read successfully: <path> [<mime>]`（v2.6.4 起附上路径与 mime；文件块带 `name: path`） |
| `write` / `edit` | 写文件 / 精确替换 | 写入与编辑经 `FileWrite` / `FileMutation`（权限、格式化、BOM/锁等；快照与撤销尚未实现，源码中只有 TODO）；`edit` 要求 `newString !== oldString` |
| `patch` | 应用补丁文本 | 与 `edit/write` 互斥：GPT-5+ 暴露 `patch`，其余模型暴露 `edit/write`（`modelTools`） |
| `shell` | 执行 shell 命令 | 前台等待默认超时、可后台化、超长输出交给 `ToolOutput` 截断 |
| `glob` / `grep` | 路径与内容搜索 | 基于 ripgrep 与文件系统搜索；`full_codemode` 下对模型隐藏 |
| `webfetch` / `websearch` | 抓取 URL / 联网搜索 | `websearch` 未启用时对模型隐藏；`full_codemode` 下隐藏 `webfetch` |
| `todowrite` | 维护 todo 列表 | 受 `todo` flag 控制（opt-in） |
| `question` | 向用户提问并等待回答 | 通过交互结算（`form` / `question`）回到会话；`general` 子代理禁用 |
| `subagent` | 派生子代理 | 见 [Commands、Skills 与子代理编排](open:agent-02-commands-skills-subagent) |
| `skill` | 加载技能正文 | 返回 `<skill_content>`（见 agent 模块） |
| `wait` / `cancel` | 等待或取消后台 Job | `wait` 需要 `full_codemode` + `codemode_wait` 且未开启 `subagent_join`；`cancel` 也需要 `full_codemode` |
| `cd` / `machine` | 切换工作目录 / 远程机器端口转发 | 受 `machines` flag 控制 |
| `opencode.session.search` / `read`（会话） | 搜索历史会话、按锚点读取消息 | 受 `sqlite_fts` flag 控制；命名空间 `opencode.session`，Code Mode 下 idempotent；见 [会话全文搜索](open:session-04-session-search) |
| `interrupt`（会话） | 打断其他会话 | 跨会话能力 |
| `artifact_*` / `automation` / `classify` / `generate_image` / `generate_video` / `request_secret` / MCP 工具等 | 可选能力 | 由对应 flag / 配置启用，MCP 工具按服务器命名空间注册 |
:::

## 3. 一次调用的执行流程

:::card 统一管线
- 输入 JSON 先按 Schema 校验，再触发 `execute.before` 钩子。
- 工具内部做权限检查后执行，再触发 `execute.after`。
- 结果做内容归一化，交回 Step 截断写入消息。
:::

:::card 错误与内容归一化
- 任意抛出值归一化为 `Tool.Error`，保留权限错误原始原因与反馈。
- `execute.before` 是唯一允许钩子失败的阶段。
- 声明 `output` Schema 时必须返回 `output`，否则报工具 bug。
:::

:::card Code Mode 细节
- 嵌套调用有独立 `CallID`，权限显示归到外层调用。
- `codemode` 选项决定沙箱签名与目录，`false` 则不入目录。
- 持久 REPL 提示模型把小结果留在变量，避免大结果进上下文。
:::

:::detail 执行管线、归一化与 Code Mode
`Tool.Service` 对每次调用（直接调用或 Code Mode 内部调用）走同一条管线：

```text
输入 JSON
  → decode（按 tool.input 或 codemode.input 校验；失败转 Tool.Error，并给出字段级提示）
  → hooks.trigger("tool", "execute.before", event)    // 插件可改 tool/input，或抛 Tool.Error 拒绝
  → 权限检查（工具实现内部调用 Permission.assert / FileAccess / ShellPermissions，见 tools 模块下一章）
  → tool.execute(input, context)
        ├─ 成功：hooks.trigger("tool", "execute.after", { status: "completed", result })
        └─ 失败：错误归一化为 Tool.Error → execute.after({ status: "error", error })
  → settle / 内容归一化（text / file 内容块，可选 output 校验）
  → 返回给 Step（结果由 runner 截断后写入消息，见上下文模块）
```

- **错误归一化**：`settleError` 把任意抛出值转成 `Tool.Error`，但保留权限错误（`BlockedError` / `CorrectedError`）的原始原因与用户反馈文案；`execute.before` 是唯一允许钩子失败的阶段（返回 `Tool.Error` 即拒绝调用）。
- **内容归一化**：`normalizeContent` 保证结果内容是 `text` / `file` 内容块数组；声明了 `output` Schema 的工具必须返回 `output`，否则视为工具 bug 报错。
- **嵌套调用可见性**：Code Mode 里一次 `execute` 内部调用的工具拥有自己的 `CallID`，但权限请求通过 `Permission.nested(call, parent)` 归到外层调用行上显示；`execute.before` 的 outcome 在挂起恢复后直接复用，不重复触发。
- **Code Mode 工具目录**：`options.codemode` 决定工具在 `execute` 沙箱里的签名（可用 `pinned: true` 常驻目录，或自定义 `description/input/output` 缩短签名）；`snapshot()` 生成 `codeModeCatalog`，由 `CodeModeTool` 构造成 `tools.<path>(...)` 目录。没有 `codemode` 选项的工具默认也进入目录，但 `codemode: false` 的（如 `subagent`）不会。
- **持久 REPL 提示**（v2.6.4）：`execute` 在持久 REPL 模式下提示模型把中间结果留在变量里、只返回下一步决策需要的内容，避免大结果直接进入对话上下文。
- **Code Mode `llm()` 与 `agent()` 指南**（v2.6.5）：`llm(prompt, { schema?, system?, model?, label?, retries? })` 改用无状态 `Generate.text`（不读会话历史；有 `schema` 时强制调用 `respond` 工具并在 provider 拒绝具名 `tool_choice` 时回退 `auto` + 提示；未指定 `#variant` 优先 `low → minimal → none`；`retries` 0–3 且用量/速率限制后不再调用；`ModelRetry.retryOneShot`）；`agent.start()` 句柄的 `jobs()` 返回 `{ id, kind: "shell" | "codemode", title, command?, status: "running", startedAt }`，worker 随脚本结束关闭（`10fc81a94d` 指南澄清）。
:::

## 4. 工具快照：这一步模型能看到什么

:::card 快照裁剪
- 从全部已注册工具出发，按有效权限策略移除被拒绝项。
- 再用隐藏与直通策略裁剪，并生成 JSON Schema 定义。
- `execute` 权限未拒绝时提供 `execute` 工具与目录。
:::

:::card 模型策略隐藏项
- GPT-5 系列保留 `patch` 并隐藏 `edit/write`，其余相反。
- `full_codemode` 下隐藏 `glob/grep/webfetch`。
- 未启用 `websearch` 时隐藏它；达到子代理深度上限隐藏 `subagent`。
:::

:::detail 快照生成步骤与模型策略
每一步请求都会通过 `Tool.Service.snapshot(policy, options)` 生成一份轻量快照（`session/context.ts`）：

```ts
snapshot(policy, { mode, services, api, agents, tools })
  ├─ list() 中全部已注册工具
  ├─ 有效权限策略 policy 过滤：被 deny 的工具整个移除；per-tool 权限保留由工具自己 assert
  ├─ policy.hidden / policy.direct 再裁剪（如模型策略、subagent 深度、Code Mode 已隐藏项）
  ├─ 生成 definitions：JSON Schema + 描述 + freeform 标记
  ├─ `execute` 权限未被策略拒绝时（`codeModeAvailable(policy)`）就提供 `execute` 工具与 codeModeCatalog；
  │    `full_codemode` 开启时进入 full 模式并隐藏 `glob/grep/webfetch`
  └─ 结果保存在请求的 `tools` 字段，供 runner 执行与模型调用共用
```

`modelTools()`（`tool/model-policy.ts`）根据模型决定隐藏项：GPT-5 系列（非 OSS、非 GPT-4）隐藏 `edit/write` 保留 `patch`，其余隐藏 `patch`；`full_codemode` 下隐藏 `glob/grep/webfetch`；`websearch` 关闭时隐藏 `websearch`。子代理深度达上限时 `subagent` 工具也会被隐藏。
:::

## 5. 与上下文模块的衔接

:::card 与上下文的三个接点
- 工具结果进入历史前统一截断并裁剪媒体预算。
- 工具定义位于稳定前缀，列表变化会改写缓存前缀。
- 工具调用与结果在消息投影中按重放规则处理。
:::

:::detail 上下文衔接说明
- 工具结果进入历史前要经过统一的首尾各半截断（上限 2000 行 / 50 KiB）与媒体预算裁剪，见 [工具输出与媒体](open:07-limits-media-tools)。
- 工具定义作为稳定前缀的一部分排在 system / 指令之后，工具列表变化会改写前缀；因此快照顺序与内容应保持确定，见 [请求解剖](open:02-request-assembly) 与 [缓存与 Provider 适配](open:11-caching-providers)。
- 工具调用/结果在消息投影中的类型与重放规则，见 [消息投影与历史边界](open:03-message-projection)。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/schema/src/tool.ts`、`packages/core/src/tool.ts`、`tool/runtime.ts`、`tool/model-policy.ts`、`tool/plugin/*`、`codemode/tool.ts`、`session/context.ts`、`session/runner/step.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
