---
level: 进阶
minutes: 7
summary: 斜杠命令、技能发现与加载、子代理派发和回报。
tags: [Commands, Skills, Subagent, MCP]
questions:
  - 自定义斜杠命令怎么写、参数怎么替换？
  - 技能（SKILL.md）从哪里发现、什么时候进入上下文？
  - 子代理如何派生、深度限制与回报机制是什么？
source: OpenCode v2.6.7 (adc7011828)
---
# Commands、Skills 与子代理编排

:::card 三种注入方式
- **Command**：把模板文本变成一条用户消息。
- **Skill**：把按需加载的说明书放进上下文。
- **Subagent**：开一个独立子会话去完成子任务。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/command.ts`、`plugin/command.ts`、`config/plugin/command.ts`、`skill.ts`、`skill/*`、`config/plugin/skill*.ts`、`plugin/skill.ts`、`tool/plugin/{subagent,skill}.ts`、`session/subagent-*.ts`、`session/subagent-depth.ts`

这三样东西都是"把预置行为注入会话"的方式，但注入点不同：Command 把一段模板文本变成用户消息；Skill 把一份按需加载的说明书放进上下文；Subagent 则开一个独立会话去做子任务。
:::

## 1. Commands：斜杠命令是一个模板

:::card 三个来源
- 内置命令：`init` 与 `review`，模板占位符可替换。
- MCP prompts：以 `<server>:<prompt>` 命名并校验参数。
- 配置与文件：`commands` 字段或 Markdown 命令文件。
:::

:::card 模板展开
- 支持 `$ARGUMENTS`、`$1…$9` 与行内 shell 预计算。
- 未出现占位符且输入非空时，参数追加到模板末尾。
:::

:::card 执行与子会话
- 解析目标 agent 与模型，按优先级覆盖当前选择。
- `subagent: true` 或子代理 agent 会创建子会话，否则入队为普通 prompt。
:::

:::detail 命令注册、模板与执行流程
`Command.Service` 只是注册表：每个命令有 `name`、可选 `description` 和 `execute(input)`，`input` 携带 `{ sessionID, prompt, delivery }`（`prompt.text` 是用户在 `/name` 后输入的参数文本）。命令有三个来源：

| 来源 | 定义位置 | 说明 |
| --- | --- | --- |
| 内置命令 | `plugin/command.ts` + `plugin/command/*.txt` | `init`（引导生成 `AGENTS.md`）与 `review`（审查改动，支持 commit / branch / PR）；模板中的 `${path}` 替换为项目目录；参数追加在模板之后（有 `$ARGUMENTS` 则原地替换） |
| MCP prompts | 已连接 MCP 服务器暴露的 prompts | 命令名为 `<server>:<prompt>`（非法字符替换为 `_`）；按声明校验必选参数，缺参数时报用法错误；调用 `mcp.prompt()` 后把返回的文本消息拼成提示词 |
| 配置与文件 | `opencode.json` 的 `commands` 字段；配置目录下的 `command/**/*.md`、`commands/**/*.md` | Markdown frontmatter 即 `ConfigCommand.Info`：`description`、`agent`、`model`、`subagent`（旧别名 `subtask`），正文是 `template`；命令名是相对路径去掉 `.md`（如 `git/review.md` → `git/review`） |

Markdown 命令模板在 `config/plugin/command.ts` 的 `evaluateTemplate` 里展开：

```text
$ARGUMENTS      整段原始参数
$1 … $9         按空白分割的第 N 个参数（保留引号内空格与 [Image N] 占位符）
                最后一个位置占位符会吃掉剩余所有参数
!`shell cmd`    在当前项目目录执行命令，把 stdout/stderr 结果原地替换进模板（并发 2）
```

展开规则：模板里**既没有** `$N` 也**没有** `$ARGUMENTS` 且用户输入非空时，把输入追加到模板末尾；否则按占位符替换：最后一个位置占位符会吸收剩余全部参数（`args.slice(last - 1).join(" ")`），越界的位置占位符替换为空串。

执行时（`config/plugin/command.ts`）：

- 解析出目标 `agent`（命令指定优先）与 `model`（命令指定 > 命令 agent 的模型 > 当前选中 agent 的模型 > 父会话模型）。
- 如果 `subagent: true` 或目标 agent 的 `mode === "subagent"`，命令**不会**发到当前会话，而是创建一个 `parentID` 指向当前会话的子会话，把模板文本前加一行 `You are a subagent spawned by another session.` 后作为 prompt 发送，并登记一个 `subagent` 恢复任务。
- 否则按需要切换当前会话的 agent / 模型，再把展开后的文本作为普通 prompt 入队。命令本身只是"把输入变成另一段输入"，消息、投递与上下文机制完全复用会话主路径。
:::

## 2. Skills：按需加载的说明书

:::card 技能格式与发现
- 技能是带 `SKILL.md` 或平铺 `*.md` 的目录，含 `name` 与 `description`。
- 扫描配置目录最多 6 层并忽略隐藏目录，也可追加路径或 URL。
- 内置虚拟技能包括 `opencode` 与 `report`。
:::

:::card 目录注入
- 未被权限拒绝且未禁用自动调用的技能进入 `<available_skills>` 目录。
- 作为 `core/skill-guidance` 指令源参与增量更新。
:::

:::card 按需读取
- 调用 `skill` 工具返回 `<skill_content>` 块，含正文与附带文件清单。
- 用户直接触发技能时注入的块形状相同。
:::

:::detail 技能扫描、目录与读取细节
技能是一个带 `SKILL.md`（或平铺 `*.md`）的目录，frontmatter 有 `name`、`description`，可选 `metadata.opencode/autoinvoke` 或 `disable-model-invocation`。`config/plugin/skill*.ts` 在配置目录中扫描（`SkillScan.scan`，最深 6 层，忽略隐藏目录；遇到 `SKILL.md` 即视为一个技能目录根）；`skills` 配置项还能追加本地路径或 URL（`SkillDiscovery.pull` 拉取 `index.json` 后下载到缓存目录并校验安全路径）。内置插件 `opencode.skill` 还注册了两个虚拟技能：`opencode`（回答 OpenCode 自身问题）与 `report`（收集诊断并提 issue）。

技能进入上下文分两步：

1. **目录注入**：`SkillInstructions` 把当前权限策略未拒绝、且 `autoinvoke !== false` 的技能整理成 `<available_skills>` 目录（每项 `id / name / description`），作为指令源 `core/skill-guidance` 进入指令系统。技能增删改会走指令增量通知（见 [指令系统](open:05-instructions)）。
2. **按需读取**：模型（或用户）调用 `skill` 工具时传入技能 ID（`skill://<id>/<file>` 形式的虚拟文件由 `read` 工具读取），`Skill.toModelOutput` 返回 `<skill_content name="…">` 块：正文 + 技能目录/`skill://` 地址 + 最多 10 个附带文件清单。用户直接在消息里触发技能时，注入的 `skill_content` 块形状相同，模型无需再次调用 `skill` 工具。权限上通过 `skill` 动作与 `skill.use` 策略控制（见 [Shell 与权限引擎](open:tools-02-shell-permissions)）。
:::

## 3. 子代理：派生、限制与回报

:::card 工具接口与上下文
- 输入含 `agent`、`description`、`prompt`，可选 `model` 与 `sessionID`。
- 子会话是独立新上下文，仅继承父会话元数据与权限。
:::

:::card 后台运行与续聊
- 调用立即返回 `sessionID`，子会话空闲时以合成消息回报父会话。
- 传入同一 `sessionID` 可继续对话；运行中会加入当前这一轮。
:::

:::card 深度与模型
- `experimental.subagent_depth` 默认 2 代，超限时报错并从快照隐藏。
- 模型按参数 → 子代理配置 → 父会话解析并校验可用。
:::

:::card 权限与报告回流
- 派发前校验 `subagent` 权限，主代理角色被拒绝执行。
- 完成报告写入后台任务；压缩时可附 `<subagents>` 列表。
:::

:::detail 子代理派发、限制与报告机制
`subagent` 工具（`tool/plugin/subagent.ts`）把工作交给一个**独立的子会话**：

```ts
// 输入
{ agent: string, description: string, prompt: string, model?: string, sessionID?: string }
// 输出
{ sessionID: SessionID, status: "running", output: string }
```

- **全新上下文**：子会话不是 fork，只有 `parentID`、Location、权限与 metadata 继承自父会话，历史从零开始；系统提示、工具、指令、压缩都按子代理 agent 独立装配（详见 [执行生命周期](open:04-step-lifecycle) 的"子代理的上下文"一节）。
- **始终后台运行**：调用立即返回 `sessionID`；子会话第一次空闲（以及之后每轮后续工作空闲）时，父会话收到一条合成消息 `<background-result kind="subagent">`。开启 `subagent_join` flag 时，子代理会等自己未完成的**非持久**后台工作（普通 shell、孙代理、待处理 inbox 等）结束后再报告，并停止提供 `wait` 工具；持久 shell 被排除在阻塞项之外，可以继续运行到报告之后。
- **续聊**：把同一个 `sessionID` 再传给 `subagent` 工具，会给现有子会话发后续消息；对正在运行的子代理，这会 join 到它当前这一轮而不是另起会话。
- **深度限制**：`SubagentDepth.reached` 从当前会话沿 `parentID` 向上走 `experimental.subagent_depth`（默认 2）代；到达上限时 `subagent` 工具的执行直接报错 `Subagent depth limit reached`，上下文装配时也会把该工具从快照隐藏（见 [请求解剖](open:02-request-assembly)）。
- **模型解析**：`model` 参数（必须是聊天模型，`provider/model#variant` 格式）> 子代理 agent 配置的模型 > 父会话模型（OpenAI `persistent` 推理变体会降级为普通变体）；`resolveModelRef` 会校验模型存在且可用。
- **权限**：派发前先对父会话执行 `permission.assert({ action: "subagent", resources: [agent.id], save: [agent.id] })`；执行路径拒绝 `mode === "primary"` 的 agent；`hidden` 或当前策略拒绝的 agent 不会出现在工具说明末尾的 `Available subagents` 清单里（执行处不单独校验 `hidden`）。
- **结果回流**：`SubagentJob` 负责恢复任务与完成报告；`SubagentReport.prepare` 通过 `SessionBackground.outstanding` 检查子会话是否还有未完成的非持久后台工作，`Job.prepareSubagentReport` / `recordSubagentReport` 负责把后台 Job 标记为已报告并写入 `job` 表的 outbox 行；父会话侧的合成消息 `<background-result kind="subagent">`（有未完成工作时 `state="running"` 并附等待列表，否则给最终结果）由 `SubagentCompletion.deliver` 通过 `sessions.synthetic` 写入。`compaction_jobs` flag 开启时，父会话压缩出的 checkpoint 会附带 `<subagents>` 列表（运行中的直接子会话 + 最多 10 个最近空闲，总数上限 20），让压缩后的模型仍知道这些子代理的存在，之后可以继续用 `sessionID` 续聊。完整的 SubagentJob 周期、held/recheck、`state="running"` 回报与取消语义见 [子代理：派发、后台协作与回报](open:agent-03-subagents)。
:::

## 4. 三者如何协作

:::card 按需求选机制
- 可复用提示词、带参数与预计算：选 Command。
- 领域手册、按需读全文：选 Skill。
- 并行、隔离上下文与专门化角色：选 Subagent。
:::

:::detail 协作对照表与跨模块链接
| 需求 | 推荐机制 | 注入点 |
| --- | --- | --- |
| 可复用的提示词/工作流入口，可带参数与 shell 预计算 | Command | 变成一条用户消息进入当前会话或新子会话 |
| 领域知识/操作手册，需要时再读全文 | Skill | 目录常驻指令上下文，正文通过 `skill` 工具按需加载 |
| 并行、隔离上下文、专门化角色 | Subagent | 新子会话 + 合成报告回流父会话 |

子代理的上下文隔离、压缩后 `<subagents>` 列表与报告合成属于上下文机制，见 [执行生命周期](open:04-step-lifecycle)；子会话的存储与 `parent_id` 投影见 [事件流与投影](open:session-01-event-store)；派发会经过权限引擎，见 [Shell 与权限引擎](open:tools-02-shell-permissions)。
:::

## 5. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/command.ts`、`plugin/command.ts`、`config/plugin/command.ts`、`skill.ts`、`skill/*`、`config/plugin/skill*.ts`、`plugin/skill.ts`、`tool/plugin/{subagent,skill}.ts`、`session/subagent-*.ts`、`session/subagent-depth.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
