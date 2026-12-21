---
level: 进阶
minutes: 6
summary: 工具输出截断、媒体降级、内联预算与学习式上限。
tags: [工具输出, 媒体, 截断, 预算]
questions:
  - 工具输出太大时模型看到什么？
  - 图片太多或模型不支持图片怎么办？
  - 为什么截图不会每次都把历史撑爆？
source: OpenCode v2.6.7 (adc7011828)
---
# 工具输出与媒体：截断、降级与自适应预算

:::card 三个控制层次
- 上下文被撑爆的常见原因是工具输出与内联媒体。
- 三层控制：工具侧分页、统一输出截断、请求级媒体预算与学习式上限。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/tool-output.ts`、`session/model-request.ts`（`unsupportedParts` / `boundMedia`）、`session/media-limit.ts`、`session/prompt.ts`、`tool/read-filesystem.ts`、`session/runner/step.ts`、`schema/config/compaction.ts`、`schema/config/media.ts`、`schema/config/flag.ts`

模型上下文被撑爆的常见原因不是对话文字，而是**工具输出**与**内联媒体**。OpenCode 在三个层次上控制它们的大小：工具自身分页 → 统一输出截断 → 请求级媒体预算与按 provider 反馈学习。
:::

## 1. 工具输出截断 `ToolOutput`

:::card 统一截断入口
- 每个工具结果进入历史前都经过 `ToolOutput.truncate`。
- 默认超过 2000 行或 50 KiB 时触发截断。
:::

:::card 首尾各半与完整落盘
- 从 v2.6.4 起头尾各保留一半，中间用标记说明起止行与大小。
- 完整输出先写入全局数据目录的 tool-output 下，保留 7 天。
:::

:::card 幂等与非文本块
- 已有 truncated 标记的结果直接放行。
- 文本块合并为一条，文件等非文本块原位保留。
:::

:::card 工具侧分页
- `read` 自身按 2000 行 / 50 KiB 分页并给出 next 游标。
- `grep` 超限时截断并提示缩小范围；二者构成第一道闸门。
:::

:::detail 截断算法、要点与工具侧分页
每个工具执行结果（包括 `Tool.Error` 的错误文本）在进入 `publisher` 成为历史之前都会经过 `ToolOutput.truncate`（见 `runner/step.ts`）：

```ts
const MAX_LINES = 2_000
const MAX_BYTES = 50 * 1024        // 50 KiB
const RETENTION = 7 days           // 落盘文件保留期
const DIRECTORY = "tool-output"    // 位于全局 data 目录下

truncate(result):
  if result.metadata?.truncated != undefined: return result   // 幂等：已处理过
  text = 把所有 text 块用换行拼接（前一块已以换行结尾则不额外加）
  limits = state.get()               // 可被配置 tool_output.max_lines / max_bytes 覆盖
  if countLines(text) <= limits.maxLines && utf8Bytes(text) <= limits.maxBytes:
      return { ...result, metadata: { ...metadata, truncated: false } }

  file = <global.data>/tool-output/tool_<id>   // 完整输出先落盘（失败只记日志，不阻断工具）
  // v2.6.4 起首尾各保留一半：
  //   头：至多 ceil(maxBytes/2) 字节、ceil(maxLines/2) 行
  //   尾：至多 floor(maxBytes/2) 字节、floor(maxLines/2) 行
  { start, end, cut } = keepEnds(text, limits.maxBytes, limits.maxLines)
  // cutNote 形如 "[lines 1001-2000 of 3000 cut (10 KB); full output saved to <file>]"
  // 切在行中时是 "part of lines …"；不知道总行数时只有 "[10 KB cut; full output saved to …]"
  marker = cutNote(...)
  shown = start 去掉结尾换行 + "\n\n" + marker + "\n\n" + end 去掉结尾换行
  // 所有 text 块合并为一条，放在第一个 text 块的位置；file 等非文本块留在原位
  return { ...result, content: 文本块合并为 shown、非文本块原位保留,
           metadata: { ...metadata, truncated: true, outputPath?: file } }
```

要点：

- **首尾各半**（v2.6.4 起）：`keepEnds` 从头最多取 `ceil(maxBytes/2)` 字节且不超过 `ceil(maxLines/2)` 行，从尾最多取 `floor(maxBytes/2)` 字节且不超过 `floor(maxLines/2)` 行；被切掉的中间部分由 `marker` 给出起止行号、总行数与大小（`formatSize`）。头尾不会重叠；切点尽量回退到完整行（回退丢弃不超过一半时）或完整 UTF-8 字符（`splitCharacter` 不拆多字节序列），`\r\n` 也不会被劈开。
- **行数统计不 split**：`countLines` / `newlinesIn` 直接扫描 `\n` 字节，空字符串为 0 行，结尾换行不额外算一行。
- **非文本块（如文件引用）原位保留**，所有文本块合并成一条（放在第一个 text 块处），不再按原内容块结构逐块裁剪；`marker` 只出现一次。
- **完整输出落盘**：位于 `<global data>/tool-output/`，命名 `tool_<id>`；后台清扫器启动时扫一次，之后只在仍有文件时每小时清理超过 7 天的文件（`FileRetention.cleanup`）；落盘失败时 `outputPath` 不写入，说明改为 `full output could not be saved: …`。
- **幂等标记**：若工具自己已设置 `metadata.truncated`（例如 `read` 分页、`grep` 截断），统一截断直接放行。
- `execute` 与 `shell` 不再各自做前缀字符串裁剪（`94330ee312`），统一交给 `ToolOutput`；模型看到的是首尾两端加文件路径（`metadata.outputPath`），需要时可用 `read` 分页读取或 shell 探索。

### 1.1 工具侧分页

`read` 工具本身就按 **`MAX_READ_LINES = 2_000` 行 / `MAX_READ_BYTES = 50 KiB`** 分页（`tool/read-filesystem.ts`），超出时返回 `next` 游标并在文本末尾附 `[Output truncated. Continue reading with offset: N]`；单行超过 50 KiB 时只给出说明并展示该行开头 2,000 字符的摘录（Code Mode 脚本读取时改为直接报错，因为脚本需要精确文件文本）。`grep` 也会在结果超过 `ToolOutput.MAX_BYTES` 时截断并附"缩小搜索范围"的提示。这些是第一道闸门，`ToolOutput.truncate` 是第二道。读取媒体文件（图片、音频、视频、PDF）时，结果文本为 `<Image|Video|Audio|PDF> read successfully: <path> [<mime>]`（v2.6.4 起附上路径与 mime），文件块带 `name: path`。
:::

## 2. 附件入库：大小限制与图片规范化

:::card 附件大小与格式
- 单个附件上限 20 MiB，目录返回排序后的条目列表。
- 文本文件支持 start/end 行区间，目录 mime 记为目录类型。
:::

:::card 图片规范化与校验
- 可解码图片经缩放器压缩或缩放，其余格式直接透传。
- 请求装配时校验 base64 与真实格式，非法内容替换为错误说明。
:::

:::detail 附件入库流程与图片规范化
`SessionPrompt.materializeAttachment`（`session/prompt.ts`）：

- 单个附件上限 `MAX_ATTACHMENT_BYTES = 20 MiB`（data URL、文件、目录列表都受限）。
- `file:` URI 读取时若目标是目录，返回排序后的条目列表（目录在前，`name/` 形式），mime 记作 `application/x-directory`。
- 文本文件可带 `start`/`end` 查询参数，只取指定行区间（1-based，含端点）后再 base64。
- **图片规范化**：可被缩放器解码的 mime（`image/png`、`image/jpeg`、`image/gif`、`image/webp`、`image/bmp`）经 `Image.Service.normalize` 压缩/缩放（受 `config/media` 的 `auto_resize`、`max_width`、`max_height`、`max_base64_bytes` 控制）；HEIC / AVIF 等直接透传。缩放器不可用时保留原始内容。
- `media:` 引用（`media_blob` 开启时客户端读到的存储引用）会从 blob 表读回原字节再重新入库，不重复规范化。
- 图片校验：请求装配时 `unsupportedMedia` 会检查 base64 是否有效、实际嗅探格式是否仍为图片，否则替换为明确的 `ERROR: Cannot read ...` 文本告诉模型和用户。
:::

## 3. 模型能力降级：`unsupportedParts`

:::card 不支持媒体的即时降级
- 请求发出前遍历媒体部件与文件项，按模型能力检查。
- 不支持或校验失败时替换为文字错误说明，或修正 MIME。
:::

:::card 结构共享与设计意图
- 未变化的数组与消息保持原对象引用。
- 原始媒体保持不变，只在每次请求时降级，避免永久性历史毒药。
:::

:::detail unsupportedParts 算法与设计意图
请求发出前，`SessionModelRequest.prepare` 调用 `unsupportedParts(messages, capabilities, provider, api)`，用 `replaceMedia` 遍历所有 `media` 部件与工具结果中的文件项：

```ts
unsupportedMedia(media, capabilities, provider, api):
  declared = essence(media.mime)          // 去掉大小写/参数差异
  modality = image | audio | video | pdf  // 由 mime 前缀决定，其它返回 undefined（不处理）
  label    = media.name ? `"name"` : modality

  // 图片内联数据校验
  if modality == "image" && inline:
      if 数据为空或非法 base64 → "ERROR: Cannot read <label> (the image data is empty or not valid base64). Inform the user."
      detected = 嗅探真实类型
      if detected 不是图片       → "ERROR: Cannot read <label> (unsupported image format: …). Inform the user."
      if detected 存在           → mime = detected

  // 能力判断
  unsupported =
      capabilities.input 不包含该模态
      || (audio && api 不在 {generate-content, interactions, responses})
      || (video && api 不在 {generate-content, interactions})
      || (provider == "xai" && image && mime 不在 {png, jpeg, webp})   // xAI 拒绝 GIF 等

  if unsupported:
      return `ERROR: Cannot read <label> (this model does not support <modality> input). Inform the user.`

  // PDF 加密检查
  if modality == "pdf" && Pdf.needsPassword(bytes):
      return `ERROR: Cannot read "…" (the PDF is password protected). Inform the user and ask for a copy without a password.`

  if mime != declared: return { mime }      // 修复 MIME 类型
```

返回字符串时，媒体部件被替换为纯 `TextPart` 错误说明；返回 `{ mime }` 时修正 MIME（内联 `data:` URI 重写 `data:` 前缀里的 MIME，没有 data URI 的文件项也改写 `item.mime`）。`replaceMedia` 通过 `mapChanged` 实现**结构共享**：没有发生变化的数组/消息保持原对象引用。

> 设计意图：不让"某模型不支持某媒体"成为**永久性历史毒药**——库里存的原始媒体不变，但每次给不同模型的请求都即时降级为模型能理解的文字，避免后续每一轮都失败。
:::

## 4. 媒体预算 `boundMedia`（默认阈值 + 滞回）

:::card 默认阈值与目标
- 图片 25 MiB 触发，裁到 15 MiB。
- 音视频 60 MiB / 4 个触发，裁到 30 MiB / 2 个。
:::

:::card 滞回与缓存友好
- 超过 trigger 才裁，且一次裁到 target。
- 切割点不动则缓存前缀不动；远程媒体不占内联预算。
:::

:::detail boundMedia 算法、滞回与移除说明
`model-request.ts` 在 `unsupportedParts` 之后调用 `boundMedia(messages, mediaLimits?.bounds(sessionID, model))`：

```ts
const IMAGE_BYTES_TRIGGER = 25 MiB     // 超过则开始裁
const IMAGE_BYTES_TARGET  = 15 MiB     // 裁到不超过此值
const AUDIO_VIDEO_TRIGGER = { bytes: 60 MiB, count: 4 }
const AUDIO_VIDEO_TARGET  = { bytes: 30 MiB, count: 2 }
```

核心算法 `bound(messages, matches, trigger, target)`（按消息顺序、从旧到新扫描）：

```ts
sizes = 所有匹配媒体的内联 base64 字节数（字符串长度即大小）
if sizes 为空: return messages

cut = 0; kept = 0
for index in 0..sizes.length-1:
    kept += sizes[index]
    if kept <= trigger.bytes && (index + 1 - cut) <= trigger.count ?? ∞:
        continue
    while kept > target.bytes || (index + 1 - cut) > target.count ?? ∞:
        kept -= sizes[cut++]

if cut == 0: return messages

// 把被裁掉的前 cut 个匹配媒体替换为"移除说明"文本
replaceMedia(messages, media => position < cut ? removedNote(media) : pass)
```

**滞回（hysteresis）的意义**：保留量超过 `trigger` 才裁，且一次裁到 `target`，使新的媒体到来时"切割点"每隔 `trigger - target` 才移动一次，而不是每次请求都挪一格。被替换掉的字符串是稳定前缀的一部分——**切割点不动，provider 的 prompt cache 前缀就不动**。这正是缓存友好设计在媒体上的体现。

移除说明（`removedNote`）：

- 图片：`[This image was removed to reduce the request size and is no longer visible. Do not make claims about its contents from memory. If needed, retrieve it again with an available tool or ask the user to attach it again.]`
- PDF / 音视频 / 其它：`[This PDF was removed ... Do not make claims about its contents from memory. If needed, read <name> again or ask the user to attach it again.]`

注意：远程/平台引用的媒体（`source.type` 不是 `base64`/`bytes`）字节数计为 0，不占内联预算；当 `trigger.count` 未设置时，它们即使位于被裁前缀中也保留（裁它们无助于解决字节问题）。
:::

## 5. 学习式媒体限制 `MediaLimit`

:::card 从拒绝中学习上限
- 按 provider 拒绝文本解析数量上限或 payload 字节上限。
- 路由级跨会话共享，会话级处理折半与临时上限。
:::

:::card 恢复流程与生命周期
- 尚未产生持久输出时捕获错误，记录上限后以 TrimMedia 重试。
- 单个 Step 最多重试 4 次；学习状态在内存中，压缩后清理会话级值。
:::

:::detail 学习式媒体限制算法与恢复流程
固定的 25 MiB / 60 MiB 预算不一定符合某个 provider/模型的实际限制（如"最多 5 张图"、"payload too large"）。`MediaLimit` 服务根据 provider 拒绝结果**在线学习**更严格的 cap：

```ts
routeKey(resolved) = `${providerID}/${modelID}/${baseURL}`

// 两类作用域：
//   - 路由级（跨会话共享）：provider 明确给出的、非 "per turn/message" 的数量上限
//   - 会话级：兜底折半、per-turn/per-message 上限、payload 字节上限

recordCountFailure(sessionID, resolved, message, sentCounts):
  parsed = parseMediaCountLimit(message)
      // 按错误文本里的 pdf/video/audio/image 关键词确定种类（无匹配则全部 4 种）
      // 用若干正则提取 "max 5 images"、"at most 2 pdfs"、"N > 3" 等数字
  for kind in parsed.kinds (且 sentCounts[kind] > 0):
      prev = min(routeCap, sessionCap)   // 取已有更严格者
      if prev < sent 且 (max == undefined 或 max >= prev):
          cap 复用 prev（不折半）        // 其它会话已把上限降得比本次发送量更低
      else if 明确上限 max 且 max < sent 且 max < prev:  cap = max
      else if sent数 <= 1:               cap = (max == 0 && prev > 0 ? 0 : undefined)
      else:                              cap = max(1, floor(min(sent, prev) / 2))   // 折半
      若 cap 不更严格则不变
      若出错消息带 "per turn|per message" 或没有明确 max → 记在会话级；否则记在路由级
  return 是否有任何 cap 被收紧（true → 调用方允许重试）

// 把数量上限转成窗口：trigger = cap；target = cap <= 1 ? cap : max(1, floor(cap * 0.75))
// 留 ~25% 余量，让后续轮次尽量维持 prompt cache 稳定

recordPayloadFailure(sessionID, resolved, sentBytes):
  if sentBytes <= 0: return false
  prevTrigger = session 已有的 totalBytes.trigger
  trigger = prevTrigger == undefined ? sentBytes - 1 : min(prevTrigger - 1, sentBytes - 1)
  if trigger < 0: return false
  session.totalBytes = { trigger, target: floor(trigger / 2) }
  return true

clearSession(sessionID)   // 压缩完成后清空该会话的会话级学习值（TrimMedia 只递减重试计数，不清学习值）
```

`Step.attempt` 在**尚未产生持久输出**时捕获 `MediaLimit` 或 `PayloadTooLarge` 错误：

1. 计算当前请求的媒体统计 `measureMedia(request.messages)`（各类型数量与总内联字节）；
2. `recoverMedia`：`MediaLimit` 走 `recordCountFailure`，`PayloadTooLarge` 走 `recordPayloadFailure`；
3. 返回 `true` → `Outcome.TrimMedia` → `runStep` 中 `mediaRecoveries--`（初始 `MAX_MEDIA_RECOVERIES = 4`）并重新装配请求重试；新预算会在 `boundMedia` 中裁掉更多旧媒体。

该学习状态是**进程内内存态**（`Layer.sync` 的 Map），不落库；路由级数量上限在多会话间共享，会话级上限只在压缩完成后清理（`mediaLimits.clearSession`：手动/自动压缩成功、换入预备摘要以及 `Outcome.Compacted` 分支）；`TrimMedia` 只递减重试计数，不清理已学到的上限。
:::

## 6. 与压缩的协作

:::card 压缩后的清理与退化
- 压缩成功后清理会话级媒体学习限制。
- 压缩请求同样经过媒体校验与预算；仍超限时退化为纯文本转录。
- 保留段序列化只留文本与媒体占位，不带媒体字节。
:::

:::detail 媒体预算与压缩的联动
媒体预算与压缩在几个点上联动：

- `compaction.compact` 成功（手动或自动）后，`runner/llm.ts` 调用 `mediaLimits.clearSession(sessionID)`，因为历史被压缩后旧的"发太多了"限制可能过严。
- `Outcome.Compacted` 分支同样清理学习限制。
- 摘要压缩的请求本身也经过 `prepare` → `boundMedia` 与 `unsupportedParts`（使用 `context.model`），因此不会因为旧媒体把压缩请求撑爆；`deliver` 中遇到 `PayloadTooLarge`/`MediaLimit` 时还会把整段对话退化为纯文本转录后重试（见「总结式压缩」一章）。
- 压缩时保留段序列化 `recent-text.ts` 的 `serializeToolContent` 只保留文本与 `[Attached mime: name]` 占位，不带媒体字节；`flattenMessage` 中媒体渲染为 `[<mediaType> omitted]`。
:::

## 7. 常量速查

:::card 截断与附件
- 工具结果与 `read` 单页上限都是 2000 行 / 50 KiB，落盘保留 7 天。
- 单个附件上限 20 MiB。
:::

:::card 媒体预算与重试
- 图片 25 MiB 触发、15 MiB 目标；音视频 60 MiB / 4 个触发、30 MiB / 2 个目标。
- 单个 Step 媒体裁剪重试最多 4 次；保留段单个工具输出上限 1250 字符。
:::

:::detail 常量速查表
| 常量 | 值 | 作用 |
| --- | --- | --- |
| `ToolOutput.MAX_LINES` | 2 000 | 单次工具结果最大行数 |
| `ToolOutput.MAX_BYTES` | 50 KiB | 单次工具结果最大 UTF-8 字节 |
| `ToolOutput.RETENTION` | 7 天 | 完整输出落盘文件保留期 |
| `ReadTool MAX_READ_LINES` | 2 000 | `read` 单页最大行数 |
| `ReadTool MAX_READ_BYTES` | 50 KiB | `read` 单页最大字节 |
| `MAX_ATTACHMENT_BYTES` | 20 MiB | 单个附件上限 |
| `IMAGE_BYTES_TRIGGER / TARGET` | 25 MiB → 15 MiB | 图片内联预算 |
| `AUDIO_VIDEO_TRIGGER` | 60 MiB / 4 个 | 音视频内联预算触发 |
| `AUDIO_VIDEO_TARGET` | 30 MiB / 2 个 | 音视频内联预算目标 |
| `MAX_MEDIA_RECOVERIES` | 4 | 单个 Step 内媒体剪裁重试次数上限 |
| `TOOL_OUTPUT_MAX_CHARS`（recent text） | 1 250 | `recent-context` 中单个工具输出的字符上限 |
:::

## 8. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| 统一工具输出截断与落盘 | `packages/core/src/tool-output.ts` |
| 附件入库与图片规范化 | `packages/core/src/session/prompt.ts` |
| `unsupportedParts` / `replaceMedia` | `packages/core/src/session/model-request.ts` L330 / L249 |
| `boundMedia` / `bound` / `measureMedia` | `packages/core/src/session/model-request.ts` L375 / L412 / L362 |
| 学习式媒体限制 | `packages/core/src/session/media-limit.ts` |
| 媒体统计常量 | `packages/core/src/session/compaction.ts` L178–184（估算侧） |
| 媒体恢复接线 | `packages/core/src/session/runner/llm.ts` L441 附近、`runner/step.ts` L267 附近 |
| 工具侧分页 | `packages/core/src/tool/read-filesystem.ts`、`tool/plugin/read.ts`、`tool/plugin/grep.ts` |
| 配置 | `packages/schema/src/config/media.ts`、`config/tool_output`（见 `config/plugin/observers.ts`） |
:::
