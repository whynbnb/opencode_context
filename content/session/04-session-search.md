---
level: 深入
minutes: 9
summary: 会话全文搜索：SQLite FTS5 索引布局、抽取与触发器、后台分块构建、查询排序、游标读取以及 opencode.session.* 工具与隐私边界。
tags: [Session Search, FTS5, SQLite, 索引, 工具]
questions:
  - opencode.session.search / read 工具什么时候出现，索引什么时候开始构建？
  - 会话标题与消息文本如何进入 SQLite FTS5，有哪些内容不会被索引？
  - 为什么需要 compact 与 text 两种索引布局？
  - 后台构建如何断点续跑、处理失败与多进程并发？
  - 搜索如何排序和生成摘要，读取工具如何翻页并避免重复？
source: OpenCode v2.6.7 (adc7011828)
---
# 会话全文搜索：FTS5 索引、后台构建与检索工具

:::card 本章范围
- 讲清 `sqlite_fts` 开关如何启动后台索引，以及 SQLite 触发器如何增量维护它。
- 梳理 FTS5 表布局、文本抽取、构建游标、BM25 排序与 `opencode.session.search` / `opencode.session.read` 的输入输出。
- 说明哪些内容被索引、哪些不会被索引，以及删除、压缩与 flag 开关对索引的影响。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/session/search.ts`、`session/search-index.ts`、`session/search-build.ts`、`config/plugin/session-search.ts`、`tool/plugin/session-search.ts`、`packages/schema/src/config/flag.ts`、`packages/server/src/process.ts`

会话全文搜索是建立在会话表之上的**派生索引**：SQLite 自己用触发器维护 FTS5 虚表，OpenCode 只负责首次回填与提供检索工具。它既能搜索当前项目，也能跨项目找到历史会话；读取工具直接查 `session_message` 行，因此能找到已经被压缩出当前上下文窗口的旧消息。与事件投影的关系见 [事件流与投影](open:session-01-event-store)；与数据保留的关系见 [后台任务、回退与数据保留](open:session-02-jobs-revert-retention)。
:::

## 1. 开关、工具与生命周期

:::card 一个 flag 控制索引与工具
- `sqlite_fts` 是注册在 `packages/schema/src/config/flag.ts` 的实验性 flag，本地/dev 构建默认开启、发布构建默认关闭。
- 打开后后台构建数据库内**所有会话**的索引，并注册命名空间为 `opencode.session` 的 `search` / `read` 两个工具。
- 任一已加载 Location 打开 flag 就会启动构建；之后即使 flag 关闭，SQLite 触发器仍继续维护索引，但工具不再出现在工具表。
:::

:::card 进程级构建器
- `SessionSearchBuild` 是全局节点；服务进程启动时 fork `run`，每个服务进程只运行一次。
- `start` 由 `ConfigSessionSearchPlugin` 打开：它监听 flag，首次为 true 后让 `run` 放行，之后重复调用无效。
- 构建状态持久化在 KV 键 `session.search`，与索引放在同一个 SQLite 数据库里，多个进程可共享进度。
:::

:::card 工具与 Code Mode
- 两个工具都带 `options.namespace: "opencode.session"` 与 `options.codemode.idempotent = true`。
- `SessionSearchTools` 每次配置更新都会重建工具快照：flag 关闭时移除，打开时加入。
- 插件只依赖 flag，不要求 Location 额外配置；工具执行直接查数据库，不经过 HTTP 路由。
:::

:::detail 注册、生命周期与配置
- `ConfigSessionSearchPlugin`（`config/plugin/session-search.ts`）在 Location 加载时读取 `Flag.Service`：`flags.enabled("sqlite_fts")` 为真则调用 `build.start`，同时订阅 `flags.changes()` 过滤 `sqlite_fts` 并重复应用。
- `SessionSearchBuild.run`（`session/search-build.ts`）先等待 `start`，再执行 `SessionSearchIndex.ensure(db)`；若状态为 `failed` 会先 `retry`，状态为 `done` 则直接返回。`packages/server/src/process.ts` 把它 `Effect.forkIn(...)` 到应用作用域。
- `SessionSearchTools.Plugin`（`tool/plugin/session-search.ts`）通过 `ctx.tool.transform(editor => ...)` 注册：`editor.add` 时检查 `flags.current().sqlite_fts.enabled`，所以 `config.updated` 后工具表会随 flag 变化。
- 工具的 `search` 描述明确告诉模型：不带 `query` 时列出会话；带 `query` 时搜索标题、用户/助手消息与压缩摘要；结果中的 `messageID` 交给 `opencode.session.read`。`read` 的 `options.namespace` 同样是 `opencode.session`，两者在 Code Mode 里作为同一命名空间下的方法调用。

```jsonc
{
  "experimental": {
    "sqlite_fts": true
  }
}
```

> 说明：`sqlite_fts` 不是 opt-in-only flag；本地/dev 构建默认开启，发布构建默认关闭。需要稳定行为时在配置里显式写 `experimental.sqlite_fts`，或用 `OPENCODE_FLAGS` 控制。
:::

## 2. 索引结构：FTS5 表、文档表与两种布局

:::card 三张核心对象
- `session_search`：FTS5 虚表，四列依次是 `title`、`summary`、`user_text`、`assistant_text`。
- `session_search_document`：把 `source_id`（标题为会话 ID，消息为消息 ID）映射到唯一数字 `id` 与 `session_id`。
- `session_search_source`：普通视图，统一从 `session_v2`、`session_message`、`session_part` 抽取可索引文本，索引与重建都只读它。
:::

:::card 分词与折叠
- FTS5 使用 `tokenize='porter unicode61 remove_diacritics 2'`；查询与写入使用同一套额外字符折叠（如 `đ→d`、`ß→ss`）。
- 折叠在视图的 SQL 列上用 `replace()` 完成，查询侧由 `foldText()` 复用同一张映射表。
- 这让重音符号和部分非英文字母在索引与搜索两端保持一致，摘要定位仍使用原始文本。
:::

:::card 两种布局
- `compact`：`content=''` + `contentless_delete=1` 的无正文 FTS5 表（需要 SQLite 3.43+），删除只按 rowid 操作，体积最小。
- `text`：外部内容表模式，`session_search_document` 保存原始列文本再通过触发器同步 FTS5；兼容旧 SQLite（如 macOS 13 自带版本），体积约为 `compact` 的三倍。
- `ensure` 会先探测 JSON 函数与 FTS5 能力，再选择可用布局；已有布局仍可创建时保持不变。
:::

:::detail 对象、DDL 与能力探测
`session-index.ts` 中的核心定义：

```sql
-- 两种布局共用的文档表
CREATE TABLE session_search_document (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL
  -- text 布局额外保存 title, summary, user_text, assistant_text
);

-- compact（SQLite 3.43+）
CREATE VIRTUAL TABLE session_search USING fts5(
  title, summary, user_text, assistant_text,
  content='', contentless_delete=1,
  tokenize='porter unicode61 remove_diacritics 2'
);

-- text（旧 SQLite）
CREATE VIRTUAL TABLE session_search USING fts5(
  title, summary, user_text, assistant_text,
  content='session_search_document', content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2'
);
```

| 常量 / 状态 | 值 | 作用 |
| --- | --- | --- |
| `Version` | `1` | 列、分词器、触发器或抽取规则变化时递增；版本更新会触发重建 |
| `MaxText` | `64 * 1024` | 每列最多索引 64 KiB 文本 |
| `ChunkLimit` | `50` | 每个构建块最多读取的行数 |
| `MaxChunkBytes` | `1024 * 1024` | 消息块按存储行字节数计算的上限（首条总是放入） |
| KV 状态键 | `session.search` | 保存 `{ version, layout, status, phase, after, processed, total, skipped, error }` |

`ensure(db)` 的判定顺序：

1. 用 `probe` 检查 `json_extract` / `json_valid` / `json_type` / `json_each` 以及 FTS5 虚表能否打开；失败返回 `{ status: "unsupported", reason }`。
2. 读取 KV 状态；若已有状态版本高于 `Version`，返回 `{ status: "newer" }`，不动较新版本建的索引。
3. 当前版本、布局匹配且所有预期对象（两张表、视图、全部 `session_search*` 触发器）都在时直接返回 `ready`。
4. 否则在 IMMEDIATE 事务里重新确认、按 `pick()` 选择布局（能建 `compact` 就用它，否则 `text`），`reset()` 删除旧对象并重建，写入 `status: "building"` 的初始状态。

`sourceTriggers` 与外部内容表的触发器名都以 `session_search_*` 开头；`probe`/`capability` 只把通用 `SQLITE_ERROR`（code 1）当作不支持，锁、只读文件或损坏会作为缺陷抛出。
:::

## 3. 索引内容：抽取规则、折叠与触发器

:::card 被索引与不被索引的内容
- 被索引：会话标题（非空）、`user` 消息文本、`compaction` 且 `status = "completed"` 的摘要、`assistant` 且已完成的文本 part。
- 不被索引：工具调用参数/输出、推理（reasoning）、system/synthetic/skill/shell 消息、未完成的助手消息，以及 compaction 失败或进行中的内容。
- 这是 `MessageTypes` 的静态映射：新增消息类型必须显式决定是否索引，否则类型检查会失败。
:::

:::card 助手文本从哪里来
- 优先读取 `session_part` 中 `type = "text"` 的行（按 `ordinal` 排序），再追加内联在 `session_message.data.content` 里的 text part。
- 两部分按顺序合并后整体再截断到 64 KiB；空白文本会被过滤。
- 流式写入中的 assistant 还没有 `time.completed`，触发器条件不满足，因此不会把半截输出写进索引；完成后才替换旧文本。
:::

:::card 触发器维护索引
- `session_message` 的 INSERT / UPDATE / DELETE、`session_part` 的 INSERT / UPDATE / DELETE、`session_v2` 的标题与删除都挂了触发器。
- 触发器从 `session_search_source` 按 `source_id` 重新计算一行（或批量按 source_id 集合重算），无需进程轮询或事件订阅。
- 标题的 `source_id` 等于 `session_id`；删除会话时级联删除消息，消息自身的触发器负责移除索引条目，part 删除触发器会跳过级联中的重复工作。
:::

:::detail Source 视图、消息类型与触发器细节
`session_search_source` 是一个 UNION ALL 视图：

| 来源 | `source_id` | 写入的列 | 条件 |
| --- | --- | --- | --- |
| `session_v2` | 会话 ID | `title` | `trim(coalesce(title, '')) <> ''` |
| `session_message`（user） | 消息 ID | `user_text` | `type IN ('user', 'assistant', 'compaction')` 且 JSON 是对象 |
| `session_message`（compaction） | 消息 ID | `summary` | 上述条件且 `json_extract(data, '$.status') = 'completed'`，取 `$.summary` |
| `session_message`（assistant） | 消息 ID | `assistant_text` | 上述条件且 `json_extract(data, '$.time.completed')` 非空 |

助手文本的聚合顺序是先 `session_part`（`p.type = 'text' AND json_valid(p.data)`，按 `ordinal`），再 `session_message.data.content` 中 `type = 'text'` 的项（按 JSON 数组 key），用两个换行连接并过滤 `trim(t) = ''` 的片段；`group_concat` 外再 `substr(..., 1, 64 * 1024)`。

`MessageTypes` 当前取值：

```ts
const MessageTypes = {
  user: true,
  assistant: true,
  compaction: true,
  "agent-switched": false,
  "model-switched": false,
  "location-switched": false,
  synthetic: false,
  system: false,
  skill: false,
  shell: false,
  idle: false,
}
```

- **完成判断**：消息级触发器要求 `type <> 'assistant' OR NOT json_valid(data) OR json_extract(data, '$.time.completed') IS NOT NULL`；part 级触发器还要求父消息是已完成的 assistant。
- **更新触发器**：消息的 `UPDATE OF type, data` 在新类型需要索引或旧类型不再被索引时触发重算；part 的更新在 `type`、`data`、`ordinal` 变化且新/旧是 text 时重算。
- **删除触发器**：part 删除前检查 `session_v2` 是否存在，用于避免会话级联删除时做多余重算；消息删除直接按 id 移除。
- **标题**：`session_v2` 插入或标题变化会重算该会话的标题行；会话删除时移除标题与相关条目。

额外字符折叠表（`Folds`）会把数据库列和查询词同时转换：`đ/Đ → d/D`、`ð/Ð → d/D`、`ł/Ł → l/L`、`ø/Ø → o/O`、`ħ/Ħ → h/H`、`ı → i`、`ŋ/Ŋ → n/N`、`ß → ss`、`æ/Æ → ae/AE`、`œ/Œ → oe/OE`、`þ/Þ → th/TH`。`foldText(value)` 仅做这些替换；`unicode61` 的 `remove_diacritics 2` 再负责去掉普通组合重音。
:::

## 4. 后台构建：游标、分块与失败处理

:::card 两阶段顺序回填
- 第一次回填先标题（`phase: "titles"`，按会话 ID 升序，ID 越大越新），再消息（`phase: "messages"`，按消息 ID 降序，同样新→旧）。
- 每个构建块都在 IMMEDIATE 事务里完成"读取候选 → 写索引 → 推进 `after` 游标"；多个服务进程共享同一个持久游标，不会重复做完同一块。
- 状态里的 `processed` / `total` 在构建开始时统计，仅用于进度观察；构建结束后不再使用游标。
:::

:::card 分块预算与让出写锁
- 标题阶段每块最多 50 个会话；消息阶段每块最多 50 行，并按消息 JSON 与关联 part 的存储大小累计到 1 MiB（首条总是放入；compact 布局用 `octet_length` 计字节，text 布局用 `length` 计字符）。
- 每块之间休眠 5ms，给等待 JS 线程或写锁的请求让路；遇到 `SQLITE_BUSY` / `SQLITE_LOCKED`（code 5/6）每秒重试同一块。
- 消息阶段会先筛选可索引类型，但游标仍推进所有候选行；`octet_length` 只在 compact 布局使用，text 布局用 `length`。
:::

:::card 失败处理
- 任意一块失败后，构建器进入单行模式：`single` 设为 `ChunkLimit`，接下来的块改用 `limit: 1` 逐行处理，每成功一块 `single` 减 1，直到恢复正常批量。
- 单行模式再次失败时跳过这一行（`skip: true`）继续下一行；连续失败达到 `MAX_FAILURES = 3` 时写入 `status: "failed"` 与错误文本，服务重启或再次 `ensure` 会调用 `retry` 从 title 阶段重来。
- 构建完成写 `status: "done"` 并记录耗时、块数、最慢块与跳过数量；`done` 后不再继续构建，只靠触发器增量维护。
:::

:::detail 状态机、块算法与重试
状态结构（KV `session.search`）：

```ts
type State = {
  version: number
  layout: "compact" | "text"
  status: "building" | "done" | "failed"
  phase: "titles" | "messages"
  after?: string          // 当前阶段最后处理的 ID
  processed: number
  total: number
  skipped: number
  error?: string
}
```

`buildChunk(db, { limit, skip })` 在一个 IMMEDIATE 事务内：

1. 读状态；不是 `building` 直接返回 `{ done: true }`。
2. `titles` 阶段：`WHERE id > after ORDER BY id LIMIT limit`（首次无 `after` 条件），对已取到的行按 `id` 批量 `reindexBatch`；不足 `limit` 条时切到 `messages` 阶段并清空 `after`，否则把最后一条 ID 写回 `after`。`skip: true` 时只推进 `after`/计数而不写索引。
3. `messages` 阶段：按 `id DESC` 取候选并计算每行 `indexed` 与 `bytes`（`data` 长度 + 该消息所有 `session_part.data` 长度）；用 `budget()` 选出满足 1 MiB 预算的批次；只对 `indexed = 1` 的行执行 `reindexBatch`。批次因行数不足或预算截断而无法继续时写 `status: "done"`，否则写回 `after`。
4. `skip: true` 时 `processed` 与 `skipped` 同时增加；普通模式只增加 `processed`。

`SessionSearchBuild.run` 的循环：

- 每块通过 `retryOnBusy` 包装，`isBusy` 判断底层错误码 5（BUSY）或 6（LOCKED）。
- 成功块后若 `done` 则读最终状态并记录 `session search build finished` 日志；否则休眠 `5 millis` 继续。
- 失败时若 `stats.single === 0`，把它设为 `ChunkLimit` 并继续主循环：之后的块以 `limit: 1` 执行，成功一块就把 `single` 减 1，从而逐块恢复批量；若失败发生在单行模式（`single > 0`），累计 `stats.failures` 并调用 `chunk({ limit: 1, skip: true })` 跳过坏行，连续 3 次失败就 `fail()` 并退出 `failed`。
- 进入 `run` 时若 `ensure` 返回 `unsupported` 只记录 warning；若是 `failed` 状态先 `retry`；若是 `done` 直接返回。构建器不依赖 Location 生命周期，作用域在应用级，不会因某个 Location 关闭而中断。
:::

## 5. 检索：列出会话与全文查询

:::card 两种调用模式
- 不带 `query`（或只有空白）时走 `listSessions`：按 `time_updated`、`id` 倒序列出会话，默认 20 条（1–100），`offset` 翻页，返回 `next` 游标。
- 带 `query` 时走 `searchSessions`：默认按当前项目过滤（`scope: "all"` 跨全部项目），搜索默认**包含**子代理会话；列表默认不含，`subagents: true` 才列出。
- 通用过滤：`sessionID` 锁定单个会话（覆盖 `projectID`，此时包含子代理）；`directory` 按规范化目录及子目录前缀匹配（转义 `%` / `_`）。
:::

:::card 查询语法与回退
- 查询做 `foldText` 后若包含双引号、`*` 或 `AND/OR/NOT` 关键字，就当作 FTS5 查询语法原样使用。
- 否则把每个非空词加双引号并用 `OR` 连接（`plainOrQuery`），所以普通多词输入是"命中任意词即可"。
- FTS 语法出错时自动回退到 OR 查询；两者都失败（或索引不可用）返回 `IndexUnavailableError`，不当作普通空结果。
:::

:::card 排序、分组与摘要
- 使用 `bm25(session_search, 3.0, 2.0, 1.5, 1.0)` 打分：标题权重 3、摘要 2、用户文本 1.5、助手文本 1；命中越多、词越稀有越靠前。
- 扫描窗口 `hitLimit = min(400, max(100, limit * 20))`；结果按会话聚合，每个会话最多保留 3 条匹配（同一 `source_id` 去重）。
- 默认返回 5 个会话（1–20）；每条匹配带 `type`、`time`、`snippet`，标题匹配的 `type` 为 `"title"` 且没有 `messageID`。
- 摘要由原始文本生成：先归一化定位查询词（含词干近似），以命中点为中心取前后各 120 个字符并去掉多余空白。
:::

:::detail 输入输出、过滤条件与摘要定位
`SearchInput`（`tool/plugin/session-search.ts`）：

| 字段 | 说明 |
| --- | --- |
| `query?` | 关键词、名称、数字或短语；省略则列出会话 |
| `scope?` | `"project"`（默认）或 `"all"`；`scope` 是 `all` 时不带 `projectID` |
| `sessionID?` | 只在指定会话内搜索（可跨项目），并强制包含子代理 |
| `directory?` | 只搜该目录或其子目录下的会话 |
| `subagents?` | 仅列表模式生效；默认 `false`，搜索模式默认包含 |
| `limit?` | 搜索默认 5、最大 20；列表默认 20、最大 100 |
| `offset?` | 仅列表使用的偏移 |

`SearchOutput` 的会话项来自 `SessionSummary`（`sessionID`、`title`、`directory`、`created`、`updated`、可选 `parentID`），搜索模式额外带 `matches`；每条 `Match` 为 `{ messageID?, type, time, snippet }`。

查询执行要点：

1. `plainOrQuery(folded)` 先构造回退表达式；若没有任何字母数字字符则直接返回空结果。`hasFtsSyntax()` 命中 `["*]|\b(?:AND|OR|NOT)\b` 时优先用原始折叠查询，否则直接用回退表达式。
2. SQL 把 `session_search`、`session_search_document` 与 `session_v2` 连接，`WHERE session_search MATCH expression AND <filters>`，按 `bm25` 升序（SQLite 的 bm25 越小越相关）`LIMIT hitLimit`。
3. 分组时按命中顺序为每个 `session_id` 收集最多 `MAX_MATCHES_PER_SESSION = 3` 个不同 `source_id`，会话数达到 `limit` 后忽略后续会话。
4. 标题匹配（`source_id === session_id`）要求 `title` 非空，摘要来自 `session.title`；消息匹配按消息类型通过 `extractIndexedText()` 取文本（与视图类似：user 文本、completed compaction 摘要、assistant 的 text part 合并）。
5. 消息行通过 `decodeWindowRows` 解码（不水合媒体 blob），无法解码的行被跳过；匹配的 `time` 使用 `time_created`，格式化为 `YYYY-MM-DD HH:mm`。

`makeSnippet` 的定位方式：`parseSnippetTerms` 把查询归一化后拆成词（去掉 `and/or/not`、按长度降序去重）；`normalizeWithOffsets` 逐字符生成归一化文本并记录每个归一化字符对应的原文字符偏移；先找精确词，再找 `stemPrefix` 去掉常见英文屈折后缀（`ies/ing/ed/es/s/ly/er/est/tion/ment/ness`，处理双写辅音）后的前缀，找到后按偏移截取 `SNIPPET_CONTEXT = 120` 两侧。
:::

## 6. 读取历史：游标翻页与消息渲染

:::card around / before / after
- `direction` 默认 `"around"`：带 `messageID` 时以它为中心，返回前面 `floor((limit - 1) / 2)` 条和后面的剩余条数（包含锚点）。
- 不带 `messageID` 时：`around` 与 `before` 读取最新一页，`after` 从最旧一页开始；带锚点时 `before` / `after` 不包含锚点本身。
- `limit` 默认 7、最大 50；返回的 `older` / `newer` 是返回页最旧/最新消息 ID，把游标带回去即可不重复地向前或向后翻页。
- 需要继续翻页时：`older` 作为 `messageID` + `direction: "before"`，`newer` 作为 `messageID` + `direction: "after"`。
:::

:::card 可见消息类型与 full
- 默认可见类型：`user`、`assistant`、`compaction`、`shell`、`synthetic`、`skill`；`system` 仅在 `full: true` 时出现。
- 默认读取工具调用只给一行摘要 `name(input摘要)`（输入最多 120 字符，错误时末尾带 `→ error`）；`full: true` 会展开 `{ name, status, input, output, error }`。
- 默认 `shell` 只显示 `$ 命令`，`full: true` 时附完整输出；`compaction` 显示摘要、失败错误或 `(compaction running)`。
:::

:::card 直接读行，跨过压缩边界
- `readSession` 直接按 `session_id` 与 `seq` 查询 `session_message`，所以能读到压缩 checkpoint 之前的消息。
- 分页按 `seq` 比较而非时间：`older` 用 `seq <` 且 `ORDER BY seq DESC`，`newer` 用 `seq >` 且 `ORDER BY seq ASC`。
- 消息解码失败不会让整页失败：批量解码失败时逐行重试，单行失败就跳过。
:::

:::detail 读取算法、错误与输出格式
```text
session = SELECT * FROM session_v2 WHERE id = sessionID
if !session -> SessionNotFoundError
visible = full ? VISIBLE_WITH_SYSTEM : VISIBLE_TYPES
filter  = session_id = sessionID AND type IN visible

pageRows(dir, seq, count):
  where = filter AND (seq ? (dir == older ? seq < : seq >) : true)
  order = dir == older ? seq DESC : seq ASC
  limit = count + 1        // 多取一条判断是否还有下一页
  return rows

anchor = messageID ? 查 session_message (同 session) : undefined
if messageID && !anchor -> MessageNotFoundError

if anchor && direction == "around":
  beforeCount = floor((limit - 1) / 2)
  afterCount  = limit - 1 - beforeCount
  before = pageRows(older, anchor.seq, beforeCount).slice(0, beforeCount)
  after  = pageRows(newer, anchor.seq, afterCount).slice(0, afterCount)
  rows   = [reverse(before), anchor, after]
  older  = before 多取到第 beforeCount+1 条 ? rows[0].id : undefined
  newer  = after  多取到第 afterCount+1 条 ? rows.at(-1).id : undefined

if direction == "after":
  rows = pageRows(newer, anchor?.seq, limit).slice(0, limit)
  older = anchor ? (rows[0]?.id ?? anchor.id) : undefined
  newer = 还有更多 ? rows.at(-1).id : undefined

else (around/before 无锚点，或 before 有锚点):
  rows = reverse(pageRows(older, anchor?.seq, limit).slice(0, limit))
  older = 还有更多 ? rows[0].id : undefined
  newer = anchor ? (rows.at(-1)?.id ?? anchor.id) : undefined
```

格式化规则（`formatMessage`）：

| 消息类型 | 默认输出 | `full: true` 额外内容 |
| --- | --- | --- |
| `user` / `synthetic` / `system` / `skill` | `text` | 同左（`system` 本身仅在 full 的可见集合中） |
| `assistant` | 拼接后的 `text` 内容 + `calls` 摘要数组 | 每个工具调用变成 `CallDetail`，含 input、completed 的 output、error 与错误时的 output |
| `compaction` | completed 取 `summary`，failed 取 `error.message`，否则 `"(compaction running)"` | — |
| `shell` | `$ <command>` | `$ <command>\n<output.output>` |

- 默认工具调用摘要形如 `bash({"command":"..."})`，输入用 `JSON.stringify(state.input)`（streaming 状态直接用 input）并 `cap(..., 120)` 截断；`state.status === "error"` 时追加 ` → error`。
- 错误类型：`IndexUnavailableError`（索引不可用 / 查询失败）、`SessionNotFoundError`、`MessageNotFoundError`；它们经 `ToolFailure` 转成工具错误返回给模型，消息为原始错误文本。
- 工具描述建议的流程：先 `opencode.session.search({ query })` 找会话与 `messageID`，再 `opencode.session.read({ sessionID, messageID })` 查看上下文，继续用返回的 `older` / `newer` 翻页。
:::

## 7. 边界、隐私与排障

:::card 索引是派生数据
- 索引存储在同一 SQLite 数据库中，随会话历史的增删改由触发器同步；删除会话会级联清理消息与对应的搜索条目。
- 关闭 `sqlite_fts` 不会删除索引，也不会停止触发器维护；它只让构建器不再启动、工具从工具表移除。
- 重建由 `Version` 或对象缺失触发，索引在重建期间可用（重算会覆盖已有条目）；`ensure` 可返回 `unsupported`、`newer` 或 `ready`。
:::

:::card 搜索不到时的排查顺序
- 搜索需要索引存在且状态不是不可用：先确认 SQLite 支持 FTS5（旧环境会走 text 布局，完全不支持时日志有 `session search is not supported`）。
- 确认过滤条件：默认 scope 是当前项目，默认搜索包含子代理但列表不包含；`directory` 使用目录前缀匹配。
- 普通多词查询默认是 OR；需要精确短语用双引号，需要前缀用 `*`，需要布尔组合用 `AND/OR/NOT`；语法错误会自动回退。
:::

:::card 与上下文压缩、隐私的关系
- 读取工具直接读历史表，所以压缩后仍能找到被折叠的旧消息；它只影响模型工具返回，不会把旧消息重新注入当前上下文。
- 索引包含用户消息、助手文本与压缩摘要，不包含工具输出、推理过程或 system/synthetic/skill/shell 正文；需要隐私边界时把它和会话数据库按同等敏感级别看待。
- 远程/共享场景下，搜索范围由 `scope`、`projectID`、`sessionID` 与 `directory` 共同决定；跨项目搜索必须显式 `scope: "all"` 或指定 `sessionID`。
:::

:::detail 索引进出、级联与运维细节
| 数据 | 是否进入索引 | 说明 |
| --- | --- | --- |
| 会话标题 | 是（`title` 列） | 仅非空标题；`source_id = session_id` |
| `user` 消息 | 是（`user_text`） | 取 `text` 字段前 64 KiB |
| 已完成 `assistant` 文本 | 是（`assistant_text`） | 合并 text part；不索引工具调用、推理、非文本内容 |
| 已完成 `compaction` 摘要 | 是（`summary`） | 只索引 `status = "completed"` 的 `summary` |
| `system` / `synthetic` / `skill` / `shell` | 否 | 不在 `MessageTypes` 索引列表；`read` 仍可读取（受可见类型控制） |
| 工具调用参数、输出、错误 | 否 | 只存在于消息 data / content 中；`read` 的 `full` 可展示 |

- **级联删除**：`session_message` 与 `session_v2` 的删除触发器会清理索引；`session_part` 的删除触发器先判断父会话是否还在，避免级联删除中重复重算。`session_search_document` 通过 `source_id` 唯一约束保证一个来源只有一条映射。
- **写入冲突与并发**：`buildChunk` 与 `ensure` 的写操作都使用 `IMMEDIATE` 事务，避免 deferred 事务读后升级写锁时立即 `SQLITE_BUSY`；遇到 BUSY/LOCKED 时由构建器每秒重试。
- **版本升级**：若另一个较新版本已经建立更高 `Version` 的索引，当前版本返回 `newer` 并不覆盖；旧版本索引在 `ensure` 中重置重建，期间查询可能命中旧条目，重建完成后恢复一致。
- **与上下文模块的边界**：索引只服务于工具检索，不参与上下文装配、指令源或压缩决策；压缩历史仍由 [消息投影](open:03-message-projection) 与 [总结式压缩](open:09-compaction-summary) 管理。
- **与桌面端的关系**：桌面端另有自己的 `opencode-search` 全文/模糊搜索与 SQLite FTS5 支撑的本地消息搜索；本章描述的是服务端知识库 `SessionSearch` 及其给模型的 `opencode.session.*` 工具。
:::

## 8. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/session/search.ts`、`session/search-index.ts`、`session/search-build.ts`、`config/plugin/session-search.ts`、`tool/plugin/session-search.ts`、`packages/schema/src/config/flag.ts`、`packages/server/src/process.ts`
- 测试：`packages/core/test/session-search.test.ts`、`session-search-index.test.ts`、`session-search-build.test.ts`、`tool-session-search.test.ts`、`config/session-search.test.ts`
- 关键符号：`SessionSearch.service`（`search` / `read`）、`SessionSearchIndex`（`ensure` / `buildChunk` / `state` / `retry` / `foldText` / `Version` / `MaxText` / `ChunkLimit`）、`SessionSearchBuild`（`run` / `start`）、`ConfigSessionSearchPlugin`、`SessionSearchTools`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
