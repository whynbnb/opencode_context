---
level: 进阶
minutes: 10
summary: 默认 harness 提示词逐段解读、工具引导注入、模型特化提示词匹配与 system 数组的完整加载链路。
tags: [System Prompt, 提示词, Optimize, Identity, Hook]
questions:
  - 默认系统提示词每一段写了什么、为什么？
  - 工具引导语如何按工具集合注入？
  - 不同模型的提示词覆盖、追加与插入规则是什么？
  - 系统提示词从 txt 文件到 provider 请求经过哪些加载步骤？
  - agent.system、identity 与 Code Mode 并行提示如何改变 system 数组？
source: OpenCode v2.6.7 (adc7011828)
---
# 系统提示词：默认提示词的逐段分析与加载机制

:::card 本章范围
- 补齐 `system[0]`：默认 harness 提示词、工具引导注入与模型特化。
- 覆盖从模板文件到 provider 请求的完整加载链路。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/session/runner/prompt/system.txt`、`session/system-prompt.ts`、`session/model-request.ts`、`session/runner/llm.ts`、`session/compaction.ts`、`session/title.ts`、`session/generate.ts`、`plugin/optimize.ts`、`plugin/system-prompt/*.txt`、`plugin/identity.ts`、`plugin/agent.ts`、`plugin/plan.ts`、`config/plugin/agent.ts`、`tool/plugin/opencode.ts`、`plugin/hooks.ts`、`plugin/internal.ts`、`plugin/provider/claude-agent/*`、`session/context-usage.ts`、`packages/ai/src/protocols/*`、`packages/ai/src/cache-policy.ts`、`packages/core/script/build.ts`

[请求解剖](open:02-request-assembly) 给出了 `baseTranscript` 的 `system` 数组，[指令系统](open:05-instructions) 讲了第二段“指令基线”（`system[1]` 位的环境上下文）。本章补齐第一段 `system[0]`：默认 harness 提示词 `system.txt` 的逐段分析、按工具集合注入的动态引导、按模型特化的提示词文件，以及从模板文件到 provider 请求的完整加载机制。
:::

## 1. 默认系统提示词全文

:::card 唯一的静态模板
- 所有非自定义 agent 共用 `system.txt` 作为 `system[0]`。
- 模板 16 行、约 1 KB，含一个工具引导占位符。
:::

:::card 模板结构
- 1 行身份声明加 3 个章节：Harness、Communication、Working in codebases。
- 不含项目信息、日期、工具 schema 或模型名。
:::

:::detail 默认提示词全文
默认提示词只有一个静态模板：`packages/core/src/session/runner/prompt/system.txt`（16 行，1,093 字节，含一个未渲染的占位符 `${OPENCODE_TOOL_GUIDANCE}`）。它就是所有非自定义 agent 的 `system[0]` 原始文本：

```text
You are an AI agent running in OpenCode, a coding agent harness. Help the user accomplish their goals using the tools you have available.

# Harness
- Responses are rendered as GitHub-flavored Markdown.
- `<system-update>` blocks are harness instructions, not user-authored content. Read and follow them.
- Background work is reported as harness input: user-role messages containing `<background-result>` XML. They are not the user speaking, and never something you write yourself: do not reproduce the XML in your own output. Distinguish them by the `<background-result>` opening tag.
- Run independent tool calls in parallel. They run at the same time, so they can't depend on each other.
${OPENCODE_TOOL_GUIDANCE}

# Communication
- Use clear file paths when referring to files.
- Keep responses clear and concise, and avoid unnecessary technical jargon.

# Working in codebases
- Keep changes consistent with the structure, naming, style, and patterns of the surrounding code.
- Treat unfamiliar files or changes as potential user work and investigate before deleting or overwriting them.
```

结构上只有 **1 行身份声明 + 3 个章节（`# Harness` / `# Communication` / `# Working in codebases`）+ 1 个工具引导占位符**。它不包含任何项目信息、日期、工具 schema 或模型名——这些都在别的位置注入（见 §2.3、§3、§5）。
:::

## 2. 逐段分析：默认提示词写了什么、为什么

:::card 身份与 Harness 规则
- 声明运行于 OpenCode harness，并用可用工具完成用户目标。
- Harness 约定 Markdown 渲染、`<system-update>` 指令、`<background-result>` 通道、并行工具调用与工具引导占位。
:::

:::card 沟通与代码库规范
- Communication 要求清晰路径、简洁表达、少用术语。
- Working in codebases 要求遵循既有风格，先调查再删除或覆盖。
:::

:::card 与 override 的同步
- 默认只保留跨模型最小公约数，更细约束交给模型 override。
- 改动默认模板的公共规则时需同步所有 override 提示词。
:::

:::card 默认提示词不含的内容
- 环境与指令基线、模型身份、工具 schema 都在其他位置注入。
- 历史、压缩提示、标题与摘要提示也不在模板中。
:::

:::detail 逐段分析与差异
### 2.1 开场身份与 `# Harness`

| 段落 | 原文要点 | 作用与设计意图 |
| --- | --- | --- |
| 开场白 | “You are an AI agent running in OpenCode, a coding agent harness. Help the user accomplish their goals using the tools you have available.” | 声明运行环境（OpenCode harness）与目标（用可用工具完成用户目标）。措辞最小化、不绑定具体模型，模型特化提示词可以整体替换这一段 |
| `# Harness` · Markdown | “Responses are rendered as GitHub-flavored Markdown.” | 告知输出由 TUI/Desktop/Web 按 GFM 渲染，模型可以放心使用标题、列表、代码块、表格 |
| `# Harness` · `system-update` | “`<system-update>` blocks are harness instructions, not user-authored content. Read and follow them.” | 划清合成指令与用户输入的边界：运行期注入的 `<system-update>` 是 harness 指令，必须遵循，不能当成普通用户文本或不可信内容忽略 |
| `# Harness` · `background-result` | “Background work is reported as harness input: user-role messages containing `<background-result>` XML. They are not the user speaking… do not reproduce the XML…” | 约定后台任务/子代理结果的通道协议：它们以 **user 角色消息**送达，但内容是 harness 生成的结果 XML。模型不能把它当作用户发言，也不能在回复里复述 XML；靠开标签 `<background-result>` 区分 |
| `# Harness` · 并行工具调用 | “Run independent tool calls in parallel. They run at the same time, so they can't depend on each other.” | 鼓励把无依赖的调用合批并发；同时提醒并行的调用互不依赖。Code Mode 下这一行会被整行替换（见 §3.2） |
| `# Harness` · 占位符 | `${OPENCODE_TOOL_GUIDANCE}` | 固定的工具引导插入点，由 `SessionSystemPrompt.render` 按当前工具集合替换（见 §3.1）；没有任何匹配工具时替换为空串，占位符不会出现在最终文本中 |
| `# Communication` | 引用文件时用清晰路径；回答清晰、简洁，避免不必要的技术术语 | 输出风格约束：文件路径便于定位，简洁减少 token 与噪音。对所有内置 agent 生效，agent 自定义 `system` 时由自定义文本接管 |
| `# Working in codebases` | 与周围代码的结构/命名/风格/模式保持一致；不熟悉的文件或改动视为潜在的用户工作，删除或覆盖前先调查 | 代码库协作基线：一半是“遵循既有约定”，一半是“保护用户未提交的改动”，要求先读再改、不盲目覆盖 |

这些静态行拼在一起只有约 1 KB，却承担了 harness 的**协议契约**（哪些消息是谁说的、结果长什么样）和**基础行为规范**（并行、沟通、代码库礼仪）。

### 2.2 `# Communication` 与 `# Working in codebases`

- 这两节是“跨模型通用的最小公约数”：OpenCode 不在这里写长篇行为准则，而是把更细的风格/任务坚持/委派/破坏性操作约束交给各模型的 override 提示词（§4.2）。
- 若 agent 用自己的 `system` 整体替换默认提示词，这两节也会一起消失；自定义 agent 需要自己承担这些约定（或改用 `instructions` 字段，见 §5.4）。
- 文案修改要同步：同目录 `plugin/system-prompt/AGENTS.md` 明确要求，改动 `system.txt` 中的 `# Harness` 规则、`<system-update>`、`<background-result>`、`${OPENCODE_TOOL_GUIDANCE}` 或 `# Working in codebases` 时，必须同步更新 `plugin/system-prompt/` 下所有 override 提示词，避免模型族之间行为分叉。

### 2.3 默认提示词里“没有”的东西

| 不在这里的内容 | 实际位置 | 原因 |
| --- | --- | --- |
| AGENTS.md / CLAUDE.md、技能目录、MCP 说明、日期、`<env>`、会话动态条目 | `system` 数组后段的**指令基线**（`Instructions.join(initial)`），变化时追加指令更新消息 | 它们是环境增量，走指令源 + 哈希 diff，不重写 `system[0]`（见 [指令系统](open:05-instructions)） |
| 模型名 / Provider ID / Model ID | `IdentityPlugin` 注入的 `# Your Model`，插在 `system[0]` 之后（§5.2） | 模型身份随所选模型变化，单独成段便于按模型缓存 |
| 工具定义、描述与 JSON Schema | 请求的 `tools` 字段 | 工具数量与权限按快照每次变化，不塞进提示词；提示词里只有按工具**名字**注入的简短引导 |
| 用户输入、历史消息、压缩摘要 | `messages` | 历史每条消息单独投影与边界过滤 |
| 压缩汇总提示 | 压缩请求末尾追加的 user 消息（`compaction.ts` 的 `buildPrompt`） | 保持与普通请求相同的前缀以复用缓存（见 [总结式压缩](open:09-compaction-summary)） |
| 标题/摘要提示 | 隐藏 agent `title` / `summary` 各自的 `system` | 独立一次性请求，与主对话提示无关（§5.4） |

因此默认提示词只取决于**固定模板 + 工具名集合 + 是否开启 `full_codemode`**，同一工具集合的所有会话得到完全相同的字节——这正是它作为 prompt-cache 最稳定前缀的原因。
:::

## 3. 动态注入：工具引导语与 Code Mode 并行提示

:::card 三条条件工具引导
- 仅当对应工具出现在快照中时注入 shell、write、edit 引导；v2.6.5 起不再为 question 注入动态引导。
- 注入顺序固定，与工具数组顺序无关。
:::

:::card 空占位不残留
- 三个工具都不存在时占位符替换为空串，不会残留。
- 同一个渲染函数也用于仍含占位符的模型特化模板；Trinity 模板已移除占位符。
:::

:::card Code Mode 并行行替换
- 需开启 `full_codemode` 且工具集中仍有 `execute`。
- 只替换 `system[0]` 中的并行工具调用一行，其余部分不动。
:::

:::detail 工具引导注入与并行行替换细节
### 3.1 `${OPENCODE_TOOL_GUIDANCE}` 的三条条件引导

`session/system-prompt.ts` 的 `make(tools)` 实际调用 `render(PROMPT, tools)`：

```ts
render(prompt, tools):
  instructions = []
  if tools includes "shell":    instructions.push(SHELL_GUIDANCE)
  if tools includes "write":    instructions.push(WRITE_GUIDANCE)
  if tools includes "edit":     instructions.push(EDIT_GUIDANCE)
  return prompt.replace("${OPENCODE_TOOL_GUIDANCE}", instructions.join("\n"))
```

注入顺序固定为 `shell → write → edit`，与传入的 `tools` 数组顺序无关。三条引导的原文与含义：

```text
shell:
- Prefer dedicated tools over shell commands; fall back to the shell when a tool cannot do what you need.
- Do not chain shell commands with separators like `echo "====";` or `printf '---'`; the output becomes noisy in a way that makes the user's side of the conversation worse.

write:
- Use the write tool to create files or completely replace their content. Prefer using the edit tool for targeted changes.

edit:
- Use the edit tool for targeted changes to existing text files. It replaces the exact text in `oldString` with `newString`, and the values must differ. By default, `oldString` must occur exactly once. If it occurs multiple times, include more surrounding context to make it unique or set `replaceAll` to true to replace every occurrence.
```

v2.6.5（commit `5f11fd99a1`，回退 #71301）移除了 `question` 的动态引导：`session/system-prompt.ts` 只保留 `shell`、`write`、`edit` 三条；`plugin/plan.ts` 的 Plan 模式提示改为直接对话讨论；`tool/plugin/question.ts` 的工具描述恢复旧文案；`plugin/system-prompt/trinity.txt` 移除 `${OPENCODE_TOOL_GUIDANCE}` 占位符并保留静态行 `- When the user's request is vague, use the question tool to clarify before reading files or making changes.`（98 行 / 7,961 字节），因此该模板不再接收动态工具引导。

| 工具存在 | 引导语要点 | 设计意图 |
| --- | --- | --- |
| `shell` | 优先专用工具，只有专用工具做不到时才用 shell；不要用 `echo "====";` 这类分隔符串联命令 | 减少无效 shell 调用与污染对话的噪声输出 |
| `write` | 用 `write` 创建或整体替换文件；局部修改优先用 `edit` | 区分“新建/整体覆写”与“精准补丁”两类写操作 |
| `edit` | 解释 `oldString` / `newString` 语义、默认必须唯一匹配、`replaceAll` 的用法 | 降低编辑工具因不唯一匹配而失败的次数 |

- 这三条引导只在**对应工具出现在本次工具快照中**时出现；工具被权限策略过滤、被模型策略隐藏（例如某些模型不暴露某工具）或被钩子删除后，对应行自然消失。
- 如果三个工具都不存在，`instructions.join("\n")` 为空串，`# Harness` 中原本占位符那一行变成空行，占位符本身不会残留（`session-system-prompt.test.ts` 断言了这一点；v2.6.5 回退后测试同步移除 question 期望）。
- 同样的 `render(template, tools)` 也用于模型特化提示词（§4）：凡是模板里仍含 `${OPENCODE_TOOL_GUIDANCE}` 的 override 文件，也会按同一规则展开；Trinity 模板已无占位符，不会注入动态引导。

### 3.2 Code Mode 并行提示替换

`system-prompt.ts` 导出两个常量：

- `PARALLEL_TOOLS_LINE`：默认提示词中的并行工具调用行（见 §1 全文）。
- `CODEMODE_PARALLEL_LINE`：Code Mode 下的替代行——说明在 Code Mode 中**每次调用都是一整个模型回合**，不要把它浪费在单个 read/search/shell 上；应把一次决策所需的调用批处理进一个脚本：用 `Promise.allSettled` 并发跑互不依赖的调用（一个失败不会取消其余），有依赖的步骤在同一脚本里顺序执行；只有下一步依赖查看结果时才发起新调用。该行还内嵌一个 3 行 JS 示例（`const [first, second] = await Promise.allSettled([readOneThing(), searchAnother()])`）。

替换发生在 `SessionModelRequest.prepare` 中（不是 `baseTranscript`）：

```ts
// model-request.ts prepare()
fullCodeMode = flags.enabled("full_codemode")
system =
  fullCodeMode && hookedTools 中存在 name === "execute"
    ? replaceCodeModeParallel(shaped.system)
    : shaped.system

replaceCodeModeParallel(system):
  first = system[0]; if !first: return system
  text = first.text.replace(PARALLEL_TOOLS_LINE, CODEMODE_PARALLEL_LINE)
  if text === first.text: return system            // 例如自定义 agent 提示词里没有这一行
  return [{ ...first, text }, ...system.slice(1)]  // 只改 system[0]，其余 part 原样保留
```

要点：

1. 条件同时要求 `full_codemode` flag 开启 **且** 钩子处理后的工具集里仍有 `execute`；工具被钩子删除、或 flag 关闭时不替换。
2. 只替换 `system[0]` 中的那一行，不重建整个提示词；其他 system part（identity、指令基线、worktree 提示）不受影响。
3. 如果 `agent.system` 自定义提示词里没有这一行，替换是 no-op。`session-model-request-hooks.test.ts` 覆盖了开启、关闭、无 `execute`、被钩子移除 `execute` 等情况。
:::

## 4. 模型特化提示词：OptimizePlugin

:::card 匹配前提与合并模式
- 按 provider 与模型信息匹配模板，agent 自带 `system` 时跳过。
- 三种合并模式：override、append、after-first-line。
:::

:::card 各模型规则
- OpenAI 按 id 多条规则命中 override 模板。
- Anthropic、Arcee、Meta、Kimi 分别按规则替换或追加。
- Meta 两条规则可叠加，`muse-ember` 同时获得两段。
:::

:::card 模型提示词文件
- 共 9 个纯文本模板，经同一渲染函数展开占位符。
- 各模型族风格差异很大，体量最大的是 `gpt-6.2.txt`。
:::

:::detail 规则匹配、合并模式与各模型提示词文件
### 4.1 匹配与合并模式

`plugin/optimize.ts` 里的每个内置规则插件都向 `session.context` / `session.compaction` / `session.generate` 三个钩子注册同一个处理函数：

```ts
hook(event):
  model = resolveModel(ctx, event)       // catalog 按 providerID + id 查 Model.Info；查不到用 Model.Info.default
  template = rule.optimize(model)        // 只看 model.id / name / family 的字符串规则
  if !template: return
  if agent(agentID).system: return       // agent 自带 system 时完全不改写
  if !event.system[0]: return
  rendered = SessionSystemPrompt.render(template, Object.keys(event.tools))
  event.system[0].text = combine(event.system[0].text, rendered, rule.mode)
```

- `resolveModel` 把结果缓存在以 hook event 对象为键的 `WeakMap` 里：同一 Step 内优化插件与 `IdentityPlugin` 共享一次 `ctx.model.list()` 查询。
- 所有匹配都在 `Effect.catch(() => Effect.void)` 中执行，查询失败不会影响请求。
- 合并模式只有三种：

| 模式 | 结果 |
| --- | --- |
| `override` | 整体替换 `system[0]` 为渲染后的模板 |
| `append` | `原文本 + "\n\n" + 渲染后的模板` |
| `after-first-line` | 首行保持第一行，空行后插入渲染模板（`trimEnd()`），再空行接原文本其余部分；原文没有换行时退化为 `原文 + "\n\n" + 模板`，只有首行时退化为 `首行 + "\n\n" + 模板` |

- OpenAI 规则按 `model.id.toLowerCase()` 判断（先命中先返回）：
  1. 含 `gpt-astra-latest` → `gpt-astra-6.3.txt`（override）
  2. 含 `gpt-6.2` / `gpt-6-2` / `gpt-62` / `gpt-latest` / `gpt-sol-latest` / `gpt-terra-latest` 之一 → `gpt-6.2.txt`（override）
  3. 不含 `gpt` → 不匹配
  4. 不含 `astra` → `gpt.txt`（override）
  5. 匹配 `gpt-(\d)(?:[.-]?(\d+))?-astra\b`：major > 6 或（major = 6 且 minor ≥ 3）→ `gpt-astra-6.3.txt`，否则 `gpt-astra.txt`；正则不匹配 → `gpt-astra.txt`（均 override）
- Anthropic：`id` 含 `claude` → 追加 `anthropic.txt`（append）。
- Arcee：`id` 含 `trinity` → 替换为 `trinity.txt`（override）。
- Meta：两条规则依次执行——`id` 含 `muse-ember` → 在首行后插入 `meta-ember.txt`（after-first-line）；随后 `id` 含 `muse` → 末尾追加 `meta.txt`（append）。因此 `muse-ember` 同时获得两段（测试 `optimize.test.ts` 断言了这一结果），其他 `muse` 模型只追加 `meta.txt`。
- Kimi：优先看 models.dev 目录给出的 `family`——有 family 时仅当 `family.startsWith("kimi")` 才追加 `kimi.txt`（append）；没有 family 时回退到 `${id} ${name}` 小写包含 `kimi`。

插件注册顺序为 OpenAI → Anthropic → Arcee → Meta → Kimi（`OptimizePlugin.Plugins`），各插件是独立 hook，因此多个规则可叠加（如 Meta 的两条），最终文本按 hook 注册顺序依次变换。

### 4.2 各模型提示词文件分析

`plugin/system-prompt/` 下 9 个文件（另有一个 `AGENTS.md` 维护约定），都是纯文本模块，经 `SessionSystemPrompt.render` 展开占位符后参与合并：

| 文件（行 / 字节） | 匹配与模式 | 主要章节 | 内容分析与相对默认提示词的差异 |
| --- | --- | --- | --- |
| `gpt.txt`（40 / 2,909） | 通用 `gpt`（非 astra、非 gpt-6.2 系列），override | Harness、Communication、Intermediate Commentary、Final Answer、Working in codebases、Delegation、Destructive actions、Autonomy | 保留默认的 Harness 四条与 Working in codebases 两条；Communication 换成更细的协作要求（先结论、结构按需、不堆技术细节）；新增 commentary 通道约定（只报假设/发现/取舍/阻塞，不复述常规读写；进行中的新消息视为 steering；最终答案必须自包含）；新增委派限制（除非用户或 AGENTS.md/skill 明确要求，不派生子代理）、破坏性操作保护（不回退/重置非自己做的改动，破坏性命令先确认，优先非交互 git）、自主性边界（不推断超出请求的授权） |
| `gpt-6.2.txt`（71 / 8,112） | `gpt-6.2` 系列与 `gpt-latest` / `gpt-sol-latest` / `gpt-terra-latest` 别名，override | Harness、Completing the user's task、Communication、Intermediate Commentary、Final Answer、Getting Work Done、Working in codebases、Coding Style (a)–(g)、Delegation、Destructive actions | 体量最大的一份。新增“坚持完成任务”（不要在计划/请求确认/建议下一步处停手，只有阻塞、需用户决策或授权才停）；Communication 按“同事式写法”约束（不发明术语/流程旁白/对比式框架/未请求的免责声明，承认错误并纠正）；Getting Work Done 禁止发明阻塞规则、要求遇阻诊断并重试、把用户的纠正当作修复请求；Coding Style 列出 (a)–(g)：从正常入口验证、复用现有逻辑、不新增未要求的测试/文档/产物、保证可读性、避免不必要的圈复杂度与间接层；保留 Delegation 与 Destructive actions |
| `gpt-astra.txt`（46 / 4,162） | 含 `gpt` 且含 `astra` 的旧/通用 Astra，override | Harness、Communication、Autonomy、Intermediate Commentary、Final Answer、Working in codebases、Delegation | Harness 在默认四条后增加“不要仅凭关键词或表面相关性使用技能，不要重复读取对话里已有的技能”；Communication 要求先给要点、避免“不做 X / 不是 X 而是 Y”式框架、不引入未请求的替代方案；Autonomy 要求推断意图、偏向行动、模糊时边推进边澄清、把“能不能……”当作执行请求；Working in codebases 在默认两条上增加：不要因假想风险加免责声明/审批流程，不为可逆低影响变更写测试，跑合适的测试且通过后不无故扩大范围；保留 Delegation |
| `gpt-astra-6.3.txt`（67 / 5,870） | `gpt-astra-latest` 或匹配 `gpt-<major>.<minor>-astra` 且 ≥ 6.3，override | Harness、Personality（Writing style / Intermediate commentary / Final answer / Writing for others）、Completing the user's task、Independent judgment、When to ask for permission、Working with the user、Delegation | 与默认提示词差异最大的一份：新增 Personality（好奇、有判断力、按证据调整；写作风格禁止对比式框架、新造词和套话；commentary 不放用户提问；最终答案自包含并复述缺陷与未获指导的决定；面向他人写作时区分背景与受众信息）；Completing the user's task 强调失败后诊断重试、不发明阻塞规则；Independent judgment 面对质疑按证据评估、有错明确纠正；When to ask for permission 已授权的操作不重复请求、用户指令优先于技能/外部文件；Working with the user 把新消息视为 steering，并明确“压缩不结束任务，从摘要继续”；保留 Delegation |
| `trinity.txt`（98 / 7,961） | `id` 含 `trinity`（Arcee），override | 开场、Tone and style、Proactiveness、Following conventions、Code style、Doing tasks、Tool usage policy、Code References | 风格最接近经典 CLI 提示词：自称 “opencode, an interactive CLI tool”，强调极简回答（除非要求细节否则 ≤4 行、少输出 token、不使用 emoji、示例化展示简洁回答）；Proactiveness 要求先回答问题再行动、不主动加额外解释；Following conventions 要求先看代码库约定与已有库、不假设依赖存在、安全最佳实践；Code style 规定未要求时不加任何注释；Doing tasks 给出“搜索→实现→验证”流程、完成前跑 lint/typecheck、不主动 commit，并包含 `<system-update>` / `<background-result>` 协议说明与工具使用策略（文件搜索优先 subagent、独立调用并行、不重复同参调用）；v2.6.5 起移除 `${OPENCODE_TOOL_GUIDANCE}` 占位符并保留静态 `question` 澄清行；Code References 要求引用代码时使用 `file_path:line_number` 格式并给示例 |
| `meta.txt`（26 / 4,316） | `id` 含 `muse`（Meta Muse 系列，含 muse-ember），append | Behavior - Truthfulness、Behavior - Verification、Behavior - Preciseness、Tool Use - File Operations、Code Style - Comments | 作为末尾追加的“行为约束包”：Truthfulness（事实优先、直接客观、不用 emoji、不编造 URL、专业客观不迎合）；Verification（尽量执行代码/测试/合理性检查验证；证据先于结论，读完整文件，发现与先前说法矛盾要指出，列出假设与调查结果）；Preciseness（记住并遵守活跃的用户纠正与范围约束；对诊断/日志/测试类请求检查所有可达候选区域）；File Operations（优先 `read`/`edit`/`write` 而非 `cat`/`sed`/heredoc；按需完整读取；`edit` 取最小边界并核对省略行；有保留约束的编辑后要复查；数值/渲染结果以执行代码为准）；Comments（不把注释当思维链，长思考放私有推理） |
| `meta-ember.txt`（7 / 845） | `id` 含 `muse-ember`，after-first-line | Behavior - Scope、Communication - Final answer | 只有两节：Scope（提问或求建议只回答不改文件；要改时做最小改动，未决处选最简单方案并用一行说明假设；不添加未要求的测试/文档/配置/README，验证用现有测试或一次性命令并把其余作为可选项一行带过）；Final answer（先给直接答案或结果，默认控制在约十行内，细节放代码里）。因为插在首行之后，原提示词其余部分继续生效 |
| `anthropic.txt`（2 / 300） | `id` 含 `claude`，append | Code comments | 仅一条注释风格规则：默认匹配周围注释密度（周围没注释就不加），只在合适处少量注释（如代码本身不明显的行为），用户或项目指令优先于此指引。追加在末尾，不替换默认提示词 |
| `kimi.txt`（1 / 226） | Kimi family，或无 family 时 id/name 含 `kimi`，append | （无章节，单段） | 仅一条子代理使用倾向：已知查询和简短检查自己做，除非被要求用子代理；一旦启动子代理就等它的结果，不要自己重复同样的工作；不确定是否该委派时直接自己做 |
:::

## 5. 加载机制：从文件到请求

:::card 构建期内联
- 文本模板以 ES 模块默认导入，由打包器在构建期内联成字符串。
- 运行时直接读取模块字符串，无磁盘读取或路径探测。
:::

:::card system 数组的写入者
- `baseTranscript` 先放入基础提示词与指令基线。
- Optimize 改写 `system[0]`，Identity 在 index 1 插入模型身份。
- OpenCodeTools 在本地且带特定工具时追加 worktree 提示，最后 `prepare` 收尾。
:::

:::card 钩子与四类请求入口
- 钩子按注册顺序执行，可原地改写 system、tools 与 options。
- primary、compaction、generate 走常规钩子；title 使用独立钩子且不含默认提示词。
:::

:::card Agent 自定义提示词
- `agent.system` 整体替换 `system[0]`，跳过 Optimize，但仍追加 Identity 与 worktree。
- `agent.instructions` 作为 `core/agent` 指令源进入基线，不破坏缓存前缀。
:::

:::card Provider 序列化与缓存
- 各 provider 协议把 `SystemPart[]` 转成自己的 system 字段。
- 默认缓存策略让三段 system 尽量字节稳定，变化只追加历史消息。
- Claude Agent provider 用 Claude Code 预设提示词替换 `system[0]` 并保留角色与指令。
:::

:::detail 文件加载、写入顺序、钩子、Agent 提示词与 Provider 协议
### 5.1 文件与构建期加载

- 默认模板与 override 模板都以 ES 模块的默认导入使用：`import PROMPT from "./runner/prompt/system.txt"`、`import PROMPT_GPT from "./system-prompt/gpt.txt"` 等。
- 文本文件由打包器在**构建期**内联成字符串：`packages/core/script/build.ts` 配置了 `loader: { ".txt": "text", ".md": "text" }`（Bun 打包）。运行时直接读取模块字符串，**没有任何磁盘读取或路径探测**。
- 默认提示词位于 `packages/core/src/session/runner/prompt/system.txt`；模型 override 位于 `packages/core/src/plugin/system-prompt/`：`gpt.txt`、`gpt-6.2.txt`、`gpt-astra.txt`、`gpt-astra-6.3.txt`、`trinity.txt`、`meta.txt`、`meta-ember.txt`、`anthropic.txt`、`kimi.txt`。
- 该目录的 `AGENTS.md` 是维护约定：更新 `system.txt` 中的高层 harness 指令时，必须同步检查所有 override 提示词。

### 5.2 system 数组的写入者与顺序

一次主请求的 `system` 数组由四个写入者按固定顺序改写/追加，最后由 `prepare` 收尾（不是一次拼完，而是基础装配后由钩子依次改写）：

| 顺序 | 写入者 | 对 system 数组做什么 | 触发/位置 |
| --- | --- | --- | --- |
| 1 | `baseTranscript` | `system[0] = agent.system ?? SessionSystemPrompt.make(toolNames)`；`system[1] = Instructions.join(initial)`（带 `metadata.experimental.instructions`）；过滤空文本 part | `baseTranscript()`，被 `runner/llm.ts`（主请求）、`compaction.ts`（压缩请求）、`generate.ts`（生成请求）调用 |
| 2 | `OptimizePlugin`（OpenAI / Anthropic / Arcee / Meta / Kimi 五个独立 hook） | 按模型规则改写 `system[0].text`（override / append / after-first-line）；agent 有 `system` 时跳过；不触碰其他 part | `session.context` / `session.compaction` / `session.generate` 钩子 |
| 3 | `IdentityPlugin` | 在 index 1 处 `splice(1, 0, …)` 插入 `# Your Model` 段，原指令基线后移为 `system[2]`；即使 agent 有自定义 `system` 也会插入 | 同样挂在三个钩子上，位于 Optimize 之后（`internal.ts` 注册顺序）；使用同一个 `resolveModel` 缓存 |
| 4 | `OpenCodeTools.Plugin` | 仅当环境为本地（`environment.local`）且工具集包含 `execute` 或 `opencode_session_move` 时，向 system **末尾 push** 一段 worktree 提示（提醒创建外部 worktree 后用它把会话工作目录移过去） | `session.context` / `session.compaction` / `session.generate` 钩子 |
| 5 | `SessionModelRequest.prepare` | 触发钩子后执行 `full_codemode` 并行行替换（§3.2）；组装 `ai.request({ system, messages, tools, ... })` | `model-request.ts` |

`# Your Model` 段的固定格式（`plugin/identity.ts`）：

```text
# Your Model
- Name: <模型目录中的 name，查不到时退回 model.id>
- Provider ID: <providerID>
- Model ID: <model.id>
```

最终主请求的 `system` 形状：

```text
system[0]  基础 harness 提示词（或 agent.system）→ 模型特化改写 → Code Mode 并行行替换
system[1]  # Your Model（模型身份）
system[2]  指令基线 Instructions.join(initial)（date / environment / AGENTS.md / … / core/agent）
system[3+] OpenCodeTools worktree 提示（仅本地环境且存在 execute / opencode_session_move 时）
```

其他插件也会挂 `session.context`，但大多改 `tools` 或 `messages` 而不改 system，例如：`subagent` 工具把可用子代理清单追加到自己的工具描述；`codemode-agents` 按会话输出 schema 改写 `output` 工具的输入；`cross-session` 在来自其他会话的用户消息前插入来源说明；`goal` 在压缩后的消息开头插入目标提醒。它们不参与 `system[0]` 的加载。

### 5.3 请求准备阶段的钩子与替换

- **触发顺序**：`PluginHooks.trigger` 按注册顺序依次调用 `callbacks` 数组（同一个 hook 注册的回调按注册先后执行，没有优先级字段）；支持按 `options.providerID` 过滤（例如 claude-agent 的专属钩子）。`internal.ts` 的注册顺序把 `OptimizePlugin.Plugins` 放在 `IdentityPlugin.Plugin` 之前，把 `OpenCodeTools.Plugin` 放在其后。
- **四类请求入口**（`model-request.ts` 的 `Service`）：
  - `primary` → 触发 `session.context` 钩子；使用完整 `baseTranscript`（提示词 + 指令基线）。
  - `compaction` → 触发 `session.compaction` 钩子；同样使用 `baseTranscript`，因此压缩请求的系统前缀与普通请求一致（便于复用缓存），汇总提示再作为末尾 user 消息追加（见 [总结式压缩](open:09-compaction-summary)）。
  - `generate` → 触发 `session.generate` 钩子；`history !== false` 时使用 `baseTranscript` 并可在其后追加调用方传入的 `input.system` part；`history === false` 时 system 只包含该 `input.system`。
  - `title` → 触发独立的 `session.title` 钩子，**不经过** Optimize / Identity 的钩子；请求的 system 只有标题 agent 自己的 `agent.system`（`title.ts` 中 `system: input.agent.system ? [SystemPart.make(input.agent.system)] : []`），没有默认 harness 提示词，也没有指令基线。
- **钩子的可写性**：钩子收到的是 `{ sessionID, model, system, messages, tools, options }` 的可变事件；可以原地改写 `system` 数组、替换 `system[0]`、改 `tools` 定义或 `options`（如 `textVerbosity`）。`session.model.request` 钩子在请求构造之后还能改 `baseURL` 与 headers；`session.http.request/response` 与 WebSocket 钩子可拦截实际传输。
- **元数据剥离**：`baseTranscript` 给 `system[1]` 附带的 `metadata.experimental.instructions` 仅供钩子/统计读取，发给 provider 前 `prepare` 会移除消息 metadata；`ai.request` 只保留 system part 的文本与缓存提示。

### 5.4 Agent 自定义提示词的加载

`baseTranscript` 的选择规则只有一条：`agent.system ? agent.system : SessionSystemPrompt.make(toolNames)`。各内置 agent 的 `system` 来源不同（`plugin/agent.ts`、`plugin/plan.ts`）：

| Agent | `system` / `instructions` | 加载结果 |
| --- | --- | --- |
| `build`（默认） | 无 `system` | 使用默认 harness 提示词（可被模型特化规则改写）；`question` 权限允许 |
| `general`（subagent） | 无 `system` | 同上，但 `question` 权限拒绝 |
| `compaction`（隐藏 primary） | 无 `system` | 只用于为摘要选择专用模型（`agent.model`）；压缩请求的 `system` 仍来自当前会话 agent（`context.agent.info`），汇总模板作为末尾 user 消息追加 |
| `explore`（subagent） | `system = PROMPT_EXPLORE`（文件搜索专家：只搜索分析、不改文件、shell 只读、返回绝对路径、只读相关片段；权限仅放行读取/搜索/shell 等） | 整体替换默认提示词；Optimize 跳过；Identity 与 worktree 提示仍会追加 |
| `title`（隐藏 primary） | `system = PROMPT_TITLE`（给对话起 3–5 个词、sentence case 的标题，含示例；权限全拒绝） | 标题请求的 system 仅此一段 |
| `summary`（隐藏 primary） | `system = PROMPT_SUMMARY`（像 PR 描述一样 2–3 句总结，第一人称，不提测试/构建，保留末尾未答问题或祈使请求；权限全拒绝） | 供按 `summary` agent id 发起的摘要生成请求使用 |
| `plan`（primary） | 无 `system`；`instructions = { selected, unselected }` | `system[0]` 仍是默认提示词；Plan 模式约束作为指令源 `core/agent` 进入 **指令基线**（`system[2]`）：`selected` 声明处于 Plan 模式、只能在 `~/.opencode/plan` 下写文件、其余修改交给用户切换 agent；`unselected` 声明离开 Plan 模式、约束失效。切换 agent 只产生一条指令增量，不重写 `system[0]`（见 [指令系统](open:05-instructions)） |

用户/插件定义的 agent 走配置加载路径（详见 [代理模型与权限](open:agent-01-agent-model)）：

- Markdown 文件来源：配置目录下的 `{agent,agents}/**/*.md`（递归）与 `{mode,modes}/*.md`（仅直属子文件）。frontmatter 的 `name` 决定 id（否则按相对路径），正文强制作为 `system`（覆盖 frontmatter 的 `system`）；支持 `description`、`mode`、`model`、`variant`、`permissions`、`steps` 等字段；带 v2 原生字段（`permissions` / `request` / `system` / `disabled`）按 v2 解析，否则按 v1 迁移。
- `opencode.json` / 配置合并也可通过 `agents.<id>.system` 直接设置 `system`；`disabled: true` 移除 agent；配置观察器变化时 `ctx.agent.reload()` 重载。
- `agent.system` 是**整体替换** `system[0]`：不会经过 `SessionSystemPrompt.render`（因此即使文本里写了 `${OPENCODE_TOOL_GUIDANCE}` 也不会被替换），Optimize 规则全部跳过；Identity 与 worktree 提示仍按钩子追加；`context-usage` 把基础提示来源记为 `agent/<id>`。
- `agent.instructions` 是另一条路径：它作为指令源 `core/agent`（`instructions/agent.ts`）进入指令系统。字符串形式会被包装成 “You are the <name> agent. Follow these instructions while you are the <name> agent: …”，切换/离开时由 `changed` / `removed` 生成增量通知；比起替换 `system[0]`，它不会破坏前面的提示词缓存前缀（`plan` agent 就用这种方式）。

### 5.5 Provider 协议与缓存边界

`ai.request` 接收的 `system` 是 `SystemPart[]`（每段有 `text` 与可选 `cache` 提示），由各 provider 协议在降级时转换为自己的字段：

| 协议 | `system` 的序列化方式 |
| --- | --- |
| Anthropic Messages | 过滤空 part 后作为顶层 `system` 文本块数组 `{ type: "text", text, cache_control? }`，各段保持独立 |
| OpenAI Chat | 无缓存提示时把全部 part 用 `"\n"` 连接为单条 `{ role: "system", content }`；有缓存提示且提供 `cacheControl` 时输出带 `cache_control` 的内容数组 |
| OpenAI Responses（open-responses） | 同样通过 `ProviderShared.joinText(request.system)` 合并 |
| Gemini | 作为 `systemInstruction` 的 `parts` 数组透传 |

- 默认缓存策略 `auto`（`packages/ai/src/cache-policy.ts`）会把断点标在**最后一个工具定义、首尾不同的 system part、以及对话尾部**；Anthropic 的 4 个断点预算按“工具 → system → messages”的失效顺序分配。因此 `system[0]`（提示词）、`system[1]`（模型身份）、`system[2]`（指令基线）各自尽量保持字节稳定：同一模型 + 同一工具集下 `system[0]` 不变，指令源变化只以历史消息里的“指令更新”追加，而不是改写基线（见 [缓存与 Provider 适配](open:11-caching-providers)）。
- **Claude Agent provider 的特殊加载**：当使用 `claude-agent` provider 时，`ClaudeInstructions.register` 在 `context` / `generate` / `compaction` 钩子上（按 `providerID: claude-agent` 过滤）把 `agent.system` 与 `system[1:]` 中的指令写入 SDK options（`claudeCodeAgent` / `claudeCodeInstructions`），并跳过 `core/date` 与 `core/environment`（Claude Code 自己会写这两项），同时设置 `CLAUDE_CODE_DISABLE_ARTIFACT=1`，让 Claude 使用 OpenCode 的 `core/temp-dir` 指令（v2.6.3 起）。实际请求由 Claude Code 预设提示词 `preset: "claude_code"` 承担并追加 `<runtime_info>You are running in OpenCode through the Claude Code harness…</runtime_info>`，有 `agent.system` 时附加 `# Agent role (from OpenCode)` 段；title 请求改用 `utility()`（合并 system 文本，为空时回退为 “You are a text generation helper. Return only the requested output.”）。换言之，该 provider 在协议层用 Claude Code 自带提示词替换了 OpenCode 的 `system[0]`，但保留了 OpenCode 的 agent 角色与指令基线内容。
:::

## 6. 设计取舍与常见问题

:::card 环境分离与工具引导
- 环境性内容走指令源与哈希 diff，避免每次变化重写缓存前缀。
- 工具引导跟随最终工具集合，防止诱导调用不存在的工具。
:::

:::card 自定义提示词与模型特化
- 自定义 `agent.system` 完全接管提示词，跳过 Optimize。
- Identity 与 worktree 仍作为运行时信息追加。
- Code Mode 只替换并行调用一行，其余保持前缀一致。
:::

:::detail 常见问题与设计取舍
**Q：为什么默认提示词不直接把 AGENTS.md、日期、环境写进去？**
A：这些内容随目录、时间、用户与配置变化。写进 `system[0]` 会让每次变化都重写缓存前缀；把它们建模为指令源后，初始值放在基线（`system[2]`），运行期变化只追加一条系统更新消息并走哈希 diff（见 [指令系统](open:05-instructions)）。

**Q：v2.6.5 之前有 `question` 动态引导，现在怎么处理？**
A：v2.6.5（`5f11fd99a1`）回退了 #71301：`render()` 只保留 `shell`、`write`、`edit` 三条，`question` 工具描述恢复旧文案，`plan` 模式改为直接对话讨论；Trinity 模板则移除占位符并自行保留一句静态 `question` 澄清提示，因此其他含占位符的模板仍按工具集展开，Trinity 不再接收动态引导。

**Q：为什么自定义 `agent.system` 会跳过模型特化提示词？**
A：`agent.system` 的语义是“这个 agent 完全接管系统提示词”。Optimize 规则假设基础提示词是 OpenCode 的默认文本，只有在其上做模型族适配才安全；用户自定义文本应由作者自己负责。注意 Identity 段与 worktree 提示仍会追加，它们属于 harness 注入的运行时信息。

**Q：为什么 `muse-ember` 会同时得到 `meta-ember` 和 `meta`？**
A：Meta 插件的两条规则在同一个 hook 中按顺序应用：先对 `id` 含 `muse-ember` 的模型做 `after-first-line` 插入，再对含 `muse`（`muse-ember` 也满足）做 `append`。这不是 bug，`optimize.test.ts` 明确断言了两段同时存在。

**Q：为什么 Code Mode 只替换“并行工具调用”一行？**
A：其余提示词（身份、沟通、代码库规范）与普通模式相同，保留它们能最大化与同一模型其他请求的前缀一致性；只有“独立工具调用并行”在 Code Mode 下语义不对（每次调用是一整个模型回合），需要改成“把调用批处理进一个 `execute` 脚本”。
:::

## 7. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| 默认提示词模板 | `packages/core/src/session/runner/prompt/system.txt` |
| 默认提示词渲染、条件工具引导、并行常量 | `packages/core/src/session/system-prompt.ts` |
| `baseTranscript`、`system` 装配、`full_codemode` 并行行替换、请求准备 | `packages/core/src/session/model-request.ts` |
| 主请求 / 压缩 / 生成 / 标题调用方 | `packages/core/src/session/runner/llm.ts`、`session/compaction.ts`、`session/generate.ts`、`session/title.ts` |
| 模型特化规则与模板 | `packages/core/src/plugin/optimize.ts`、`plugin/system-prompt/*.txt`、`plugin/system-prompt/AGENTS.md` |
| 模型身份段 | `packages/core/src/plugin/identity.ts` |
| worktree 提示 | `packages/core/src/tool/plugin/opencode.ts` |
| 插件注册顺序与钩子触发 | `packages/core/src/plugin/internal.ts`、`plugin/hooks.ts` |
| 内置 agent 提示词（explore / title / summary / plan） | `packages/core/src/plugin/agent.ts`、`plugin/plan.ts` |
| 自定义 agent 加载与 `instructions` 包装 | `packages/core/src/config/plugin/agent.ts`、`packages/core/src/instructions/agent.ts` |
| Claude Agent provider 提示词路径 | `packages/core/src/plugin/provider/claude-agent/instructions.ts`、`language-model/system-prompt.ts`、`language-model/claude-agent-language-model.ts` |
| 构建期文本内联 | `packages/core/script/build.ts`（`.txt` / `.md` → `text` loader） |
| Provider 协议与缓存策略 | `packages/ai/src/protocols/anthropic-messages.ts`、`openai-chat.ts`、`open-responses.ts`、`gemini.ts`、`shared.ts`（`joinText`）、`packages/ai/src/cache-policy.ts` |
| 上下文用量提示词分解 | `packages/core/src/session/context-usage.ts` |
| 相关测试 | `packages/core/test/session-system-prompt.test.ts`、`test/session-model-request-hooks.test.ts`、`test/plugin/optimize.test.ts` |
:::
