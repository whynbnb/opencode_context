---
level: 入门
minutes: 6
summary: Agent 的字段、内置角色、配置加载与选择规则。
tags: [Agent, 配置, 权限, 模型]
questions:
  - 一个 Agent 由哪些字段定义？
  - 内置的 build / general / explore 有什么区别？
  - 自定义 Agent 的 Markdown 文件放在哪里、怎么合并？
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Agent 模型：字段、内置角色与加载

:::card Agent 是什么
- 决定一次会话的系统提示、指令增量、模型与工具权限。
- 运行时存在于 `Agent.Service`，可被配置与插件变换并热重载。
:::

:::detail 范围与源码依据
> 对应源码：`packages/schema/src/agent.ts`、`packages/core/src/agent.ts`、`plugin/agent.ts`、`config/plugin/agent.ts`、`session/context.ts`（agent 的指令与工具过滤）

Agent 是 OpenCode 里"一次会话如何思考与行动"的配置单元：它同时决定系统提示、指令增量、模型、工具权限与可调用哪些子代理。运行时所有 Agent 都放在 `Agent.Service` 的状态里，可被配置与插件 `transform`，并可热重载。
:::

## 1. `Agent.Info` 的字段

:::card 基本信息
- `id`、`name`、`description` 标识与说明 Agent。
- `model` 为 `provider/model#variant` 引用。
:::

:::card 模式与提示词
- `mode` 决定只能主会话、只能子代理或两者皆可。
- `system` 存在时整体替换默认提示词，不是追加。
- `instructions` 才是叠加的指令源。
:::

:::card 权限与请求配置
- `permissions` 是有序规则集，运行时 last-match-wins。
- `request` 目前仅保存 headers / body，v2.6.4 尚未消费。
- `steps` 限制单次执行的步数上限。
:::

:::detail Agent.Info 完整字段与说明
```ts
type Agent.Info = {
  id: Agent.ID
  name: string
  model?: Model.Ref              // "provider/model#variant"
  request: {                     // 配置层只拷贝 headers / body（无 settings）；v2.6.4 请求路径尚未消费
    headers: Record<string, string>
    body: Record<string, unknown>
  }
  system?: string                // 存在时整体替换默认系统提示（不是追加）
  instructions?: string | { selected: string; unselected: string }
  description?: string           // 给父代理/用户看的说明
  mode: "subagent" | "primary" | "all"
  hidden: boolean
  color?: string
  steps?: number                 // 该 agent 单次执行的步数上限
  permissions: Permission.Ruleset
}
```

- **`mode`**：`primary` 只能作为主会话代理；`subagent` 只能被 `subagent` 工具/子会话使用；`all` 两者皆可。选择列表会过滤掉 `subagent` 与 `hidden`。
- **`system` vs `instructions`**：`system` 存在时**整体替换**默认 harness 提示词（`baseTranscript` 二选一）；`instructions` 才是在提示之外叠加的指令源（`core/agent`），随"当前选中 agent"以指令增量方式出现/消失（字符串形式会在切换离开时收到一条停止生效的更新；`{ selected, unselected }` 形式则原样发送两段文本）。
- **`permissions`**：有序规则集（`{ action, resource, effect }`，`effect` 为 `allow | ask | deny`）。运行时评估是 last-match-wins：后加载/更具体的规则覆盖前面的；会话级权限再叠加在 agent 权限之上（见 [Shell 与权限引擎](open:tools-02-shell-permissions)）。
- **`request`**：配置层只把 headers / body 拷贝进 `Agent.Info.request`（`Config.Provider.Request` 没有 `settings`）；v2.6.4 的 `ModelResolver` 等请求路径尚未读取它。
:::

## 2. 内置 Agent

:::card 默认主代理
- `build` 是默认代理（`Agent.defaultID`），公开 `question` 的 `allow`。
:::

:::card 子代理角色
- `general` 负责通用多步任务与并行研究，`question` 被拒绝。
- `explore` 是只读搜索专家，使用专属提示词与白名单权限。
:::

:::card 隐藏代理与默认权限
- `compaction`、`title`、`summary` 为隐藏角色，后两者权限全拒绝。
- `Agent.default` 默认允许一切，但读敏感 `.env` 文件需要确认。
:::

:::detail 内置角色列表与默认值
`plugin/agent.ts` 在启动时注册内置角色（可被配置覆盖）：

| ID | mode | 关键特征 |
| --- | --- | --- |
| `build` | primary | 默认代理（`Agent.defaultID`）；名称 "Build"；公开 `question` 工具的 `allow` |
| `general` | subagent | 通用多步任务/并行研究；`question` 被 `deny` |
| `explore` | subagent | 只读搜索专家，专属 `PROMPT_EXPLORE`；权限先 `* deny` 再逐项允许 `read / grep / glob / shell / webfetch / websearch`，`subagent` 为 `deny`，`.env*` 读取为 `ask`；`full_codemode` 开启时额外允许 `execute` |
| `compaction` | primary + hidden | 总结式压缩请求使用的隐藏代理 |
| `title` | primary + hidden | 用首个用户消息/近期对话生成会话标题；权限全 `deny` |
| `summary` | primary + hidden | 生成会话变更摘要（PR 描述风格）；权限全 `deny` |

`Agent.default(id)` 给出通用默认值：`mode: "primary"`、`permissions` 允许 `*`，但读取 `*.env` 与 `*.env.*` 需 `ask`（`*.env.example` 允许）。所以新建自定义 agent 默认是"能做事，但读敏感环境文件要确认"。
:::

## 3. 默认 Agent 的选择

:::card 选择优先级
- 先取可选的 `default_agent`，其次内置 `build`。
- 最后取第一个非子代理且未隐藏的 agent。
:::

:::card 列表与会话切换
- `list()` 把选中的默认 agent 排在最前，供 UI 下拉框直接使用。
- 会话可显式指定 agent，切换时发出选择事件并更新投影。
:::

:::detail 默认选择顺序与投影
`Agent.Service` 的 `select` / `resolve` 按以下顺序选默认：

```text
configured default_agent（且可选）
  → 内置 build（且可选）
  → 第一个 mode != "subagent" 且 hidden == false 的 agent
```

`list()` 返回的顺序会把选中的默认 agent 排在最前（UI 下拉框直接使用）。会话创建时可以显式指定 agent 并写入 `session_v2.agent`；之后 `switchAgent` 会发 `session.agent.selected` 事件并更新投影（见 [事件流与投影](open:session-01-event-store)）。
:::

## 4. 配置与 Markdown 加载

:::card 配置字段来源
- `opencode.json` / `opencode.jsonc` 的 `agents` 字段按键覆盖定义。
- `disabled: true` 移除内置或先前定义的 agent。
:::

:::card 目录扫描
- 递归扫描配置目录下的 `agent/`、`agents/` 中的 Markdown。
- 正文强制作为 `system`，覆盖 frontmatter 同名项。
:::

:::card 全局权限
- 顶层 `permissions` 追加到所有 agent 权限列表末尾。
- 路径类资源中的 `~` / `$HOME` 按当前用户 home 展开。
:::

:::card 加载顺序
- 内置定义 → 配置文档（低到高优先级）→ 插件 transform 编辑。
- 配置变化会触发热重载并刷新 UI 列表。
:::

:::detail 三类配置来源与加载顺序
字段级写法与完整 Markdown / JSON 示例见 [配置配方](open:config-02-examples) 与 [可配置项全景](open:config-01-overview)。`config/plugin/agent.ts` 监听配置变更并重载 `Agent.Service`，来源有三类：

1. **`opencode.json` / `opencode.jsonc` 的 `agents` 字段**（`ConfigAgent.Info`）：键是 agent ID，`disabled: true` 会移除内置或先前定义的 agent；其余字段浅合并到现有定义上；`model` 支持 `{ providerID, model, variant? }`。
2. **目录扫描**：配置目录（`.opencode/` 等）下的 `agent/`、`agents/` 递归扫描 Markdown（`{agent,agents}/**/*.md`），`mode/`、`modes/` 只扫描直接子文件（`{mode,modes}/*.md`）。agent ID 优先取 frontmatter 的 `name`，否则为去掉目录前缀与 `.md` 的相对路径；正文被强制作为 `system`（frontmatter 里的 `system` 会被正文覆盖），frontmatter 还可写 `description`、`mode`、`model`、`variant`、`permissions`、`steps` 等；不支持的字段只记警告，不影响启动。
3. **全局 `permissions`**：配置顶层的 `permissions` 会追加到每个 agent 的权限列表末尾（对配置新增的 agent 也会先继承一次），等价于"所有 agent 额外共享的规则"；路径类 action（`read` / `edit` / `external_directory`）的资源中的 `~` / `$HOME` 会按当前用户 home 展开，shell 规则保持原文。

```text
加载顺序（后者覆盖/追加）：
  内置 plugin 定义的 agent
  → 配置文档（从低优先级到高优先级逐份）
     · agents 字段与 Markdown 文件
     · 顶层 permissions 追加到所有 agent
  → 插件 transform 编辑（editor.update / remove / list）
```

所有修改都发生在 `State.transform` 的编辑回调里；配置观察器 `ConfigEntryObserver` 在文件变化时触发 `ctx.agent.reload()`，UI 收到 `agent.updated` 事件后刷新列表。
:::

## 5. Agent 如何影响上下文

:::card 系统提示与指令
- `agent.system` 整体替换默认提示并跳过模型特化提示词。
- `agent.instructions` 作为 `core/agent` 指令源增量生效。
:::

:::card 工具快照
- 按 agent 与会话的有效权限过滤工具。
- `subagent` 说明附带可用清单；达到深度上限时隐藏。
- Code Mode 按补丁偏好裁剪 `edit/write` 与 `patch`。
:::

:::card 模型与步数
- 模型解析：会话显式模型 → agent 配置 → 最近使用 → fallback。
- `agent.steps` 限制单次执行步数，默认角色不限制。
:::

:::detail 装配阶段的具体行为
在请求装配阶段（`session/context.ts`）：

- **系统提示**：`baseTranscript` 在 `agent.system` 与默认 `SessionSystemPrompt` 之间二选一（`agent.system` 整体替换默认提示并跳过模型特化提示词）。`agent.instructions` 作为 `core/agent` 指令源纳入指令系统，选中/取消选中通过增量通知模型（见 [指令系统](open:05-instructions)）；默认提示词、模型特化与加载链路的完整说明见 [系统提示词](open:06-system-prompt)。
- **工具快照**：`Tool.snapshot(policy, options)` 以当前 agent 与会话的有效权限过滤工具；`subagent` 工具描述末尾附带可用子代理清单；达到子代理深度上限时工具被隐藏；Code Mode 开启时按 `full_codemode` 与模型策略裁剪（GPT-5+ 等 `usesPatch` 模型隐藏 `edit/write`、只暴露 `patch`；其余模型隐藏 `patch`、暴露 `edit/write`）。
- **模型与参数**：解析顺序为 会话显式模型 → agent 配置的 `model` → 该会话最近一次运行用过的模型（`SessionStore.lastModel`）→ resolver 的 fallback；`agent.request` 目前不参与请求合并。
- **步数**：`agent.steps` 限制单次执行的步数预算，`build` 等默认不限制由全局逻辑控制。
:::

## 6. 与相邻模块的关系

:::card 模块边界
- 模型可用性与认证交给 Provider 与模型解析。
- `permissions` 是权限策略的基础层。
- 子代理机制属于普通 agent 的编排用法。
:::

:::detail 相邻模块分工
- **模型与 Provider**：agent 的 `model` 只是一个 `Model.Ref`，真正的可用性、变体与认证由 [Provider 与模型解析](open:model-01-providers-models-auth) 决定。
- **工具与权限**：agent 的 `permissions` 是权限策略的 base 层，叠加会话权限与保存的授权后才得出最终 `allow / ask / deny`。
- **子代理与技能**：`subagent` / `general` / `explore` 只是普通 agent 的一种用法；派发、深度与回报机制见 [Commands、Skills 与子代理编排](open:agent-02-commands-skills-subagent)。
:::

## 7. 源码索引

:::detail 源码位置
- 对应源码：`packages/schema/src/agent.ts`、`packages/core/src/agent.ts`、`plugin/agent.ts`、`config/plugin/agent.ts`、`session/context.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.4，提交 `a448ad5c1c`）
:::
