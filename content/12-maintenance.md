# 文档维护指南（长期迭代）

> 本仓库是长期维护的 OpenCode 2.x 上下文机制文档，不是一次性快照。`sample/opencode` 仅作为本地对照源码（已在 `.gitignore` 中忽略），文档正文、生成器与构建产物都在版本控制中。

## 1. 仓库结构

```text
.
├── .gitignore                # 忽略 sample/（本地对照源码）、node_modules、.DS_Store
├── README.md                 # 项目简介与快速开始
├── CHANGELOG.md              # 文档自身的变更记录
├── doc.config.json           # 站点元数据：标题、文档版本、对照源码版本与提交
├── package.json              # scripts: build / check
├── build.mjs                 # 零依赖静态站点生成器（Markdown → docs/index.html）
├── site/
│   ├── style.css             # 样式（浅色/深色、响应式、打印）
│   └── app.js                # 主题切换、滚动目录高亮、代码复制、目录搜索
├── content/
│   ├── 00-overview.md        # 各章节（按文件名排序）
│   ├── 01-request-assembly.md
│   ├── …
│   └── 12-maintenance.md
└── docs/
    └── index.html            # 构建产物（提交入库，可直接用浏览器打开或托管 Pages）
```

## 2. 构建与预览

```bash
# 重新生成 docs/index.html（零依赖，需要 Node 18+）
node build.mjs          # 或 npm run build

# 检查生成产物是否与内容同步（CI 可用）
node build.mjs --check  # 生成到内存并与 docs/index.html 比较
```

- 生成结果是**单文件 HTML 之外附带 CSS/JS 外链**（`site/style.css`、`site/app.js` 由 `docs/` 下的相对路径 `../site/…` 引用），也可以直接双击 `docs/index.html` 打开。
- 生成器只支持本仓库使用的 Markdown 子集：`#` 标题、段落、无序/有序列表（最多两层缩进）、表格、引用块、围栏代码块（带语言名）、分隔线、行内代码/加粗/斜体/删除线/链接。**不要写原始 HTML**（会被转义）。
- 页面特性：左侧章节目录（`h2` 级）、章内锚点（按"章节文件名 + 标题"哈希稳定生成，重排章节不会让链接失效）、顶部搜索过滤目录、主题切换（localStorage 记忆）、代码块复制按钮、打印样式。
- `doc.config.json` 的 `source.version` 与 `source.commit` 会显示在页眉徽标中，方便读者知道文档对照的是哪一版源码。

## 3. 源码更新后的同步流程

1. **更新对照源码**（不提交到本仓库）：

   ```bash
   git -C sample/opencode fetch --tags
   git -C sample/opencode checkout v2.x.y
   ```

2. **查看差异范围**。从 `doc.config.json` 记录的 `source.commit` 到新 `HEAD`：

   ```bash
   git -C sample/opencode diff --stat <oldCommit> HEAD -- \
     packages/core/src/session packages/core/src/instructions packages/core/src/tool-output.ts \
     packages/core/src/tool/read-filesystem.ts packages/core/src/plugin \
     packages/core/src/config packages/schema/src/config packages/schema/src/session-event.ts \
     packages/ai/src specs/v2/session.md AGENTS.md
   ```

3. **按「核对清单」逐项确认**（见下文），修改 `content/*.md` 与必要的 `doc.config.json`。

4. **跑构建与自检**：

   ```bash
   node build.mjs
   node build.mjs --check
   ```

   构建时会做基本校验：围栏代码块成对、表格列数一致、每个章节文件以一级标题开头、章节序号连续，失败时报出文件与行号。

5. **记录变更**：在 `CHANGELOG.md` 顶部新增条目，写清 `docVersion`、`source.version` / `source.commit`、变更摘要（新增/修订/勘误）。`docVersion` 遵循语义化版本：
   - **major**：章节结构重组、生成器不兼容变更；
   - **minor**：新增章节或大段新机制说明（对应 OpenCode 小版本升级）；
   - **patch**：措辞修正、常量/行号更新。

6. **提交**：`docs: sync with opencode vX.Y.Z`（可参考根 `AGENTS.md` 的 `type(scope): summary` 习惯，scope 可用 `docs`）。

## 4. 每次同步必查的符号与常量

这些是文档中数值/逻辑的核心锚点，源码改动时最容易失配。建议直接 `grep` 核对：

| 文件 | 核对项 |
| --- | --- |
| `session/compaction.ts` | `Settings` 默认值、`SHRINK_STEPS`、`RESERVE_SHARE`、`RESERVE_MIN`、`UNKNOWN_WINDOW`、`SUMMARY_OUTPUT_FLOOR`、`TRANSCRIPT_LEVELS`、`TRANSCRIPT_CLIP`、`PRECOMPUTE_LEAD`、`CACHE_LIFETIME`、`CACHE_MARGIN`、`PRECOMPUTED_TAIL_SHARE`、`PRECOMPUTE_MAX_FAILURES`、`IMAGE_TOKEN_ESTIMATE`、`PDF_TOKEN_ESTIMATE`、`VIDEO_BASE64_PER_TOKEN`、`AUDIO_BASE64_PER_TOKEN`、`idleAnchor` 门槛（200k）、`SUMMARY_TEMPLATE` 章节、`buildPrompt` 文案、`NUDGE`、`flattenMessage` 五级行为、`fitOutput` 公式、`recentUserMessages` |
| `session/context.ts` | 指令 `combine` 顺序、`MINIMAL_REASONING_VARIANTS`、subagent 深度隐藏、codemode 模式 |
| `session/model-request.ts` | `outputLimit` 常量与公式、`IMAGE_BYTES_TRIGGER/TARGET`、`AUDIO_VIDEO_TRIGGER/TARGET`、`unsupportedMedia` 规则、`replaceCodeModeParallel`、钩子顺序 |
| `session/runner/to-llm-message.ts` | 各消息类型分支、assistant `canReplay` / `cut` 规则、compaction 渲染标签、`userAttachmentContent` 去重 |
| `session/runner/llm.ts` | 恢复标志初值、`MAX_MEDIA_RECOVERIES`、`MAX_STEPS_PROMPT`、`CONTINUE_AFTER_OUTPUT_LIMIT`、续写判定（最近 3 条）、`resume` 调用位置、`precompute` 调用参数 |
| `session/runner/step.ts` | 错误分支优先级（媒体 → 溢出 → 签名）、`Outcome` 变体、`COOPERATIVE_STOP` |
| `session/history.ts` | `Boundary` 语义、`latestCompaction` SQL、`replayable` / `sameCredential`、`messageEntries` 过滤顺序、`withRecentText` |
| `session/instruction-state.ts` / `instructions/index.ts` | diff/commit/apply/advanceEpoch/rewind/preview 语义与渲染文案 |
| `session/media-limit.ts` | `parseMediaCountLimit` 正则、`toWindow` 0.75、`recordPayloadFailure` 策略、路由/会话作用域规则 |
| `tool-output.ts` | `MAX_LINES`、`MAX_BYTES`、`RETENTION`、marker 文案 |
| `session/recent-text.ts` | `TOOL_OUTPUT_MAX_CHARS`、各类型序列化格式 |
| `session/usage.ts` | `cacheTTL` 探测字段、`contextSizedTokens` 逻辑、成本 tier |
| `session/context-usage.ts` / `context-usage-classify.ts` | 桶 ID 集合、校准 ratio 范围（0.3–3.0）、cache miss 判定（<0.5）、`steps` 截取（200） |
| `plugin/provider/*-context-caps.ts` | 窗口常量与规则 |
| `plugin/optimize.ts` | 模型匹配规则与提示词文件列表 |
| `packages/schema/src/config/compaction.ts`、`flag.ts` | 配置字段默认值/描述、flag 列表及 `optInOnly` / `localOnly` 集合 |
| `packages/schema/src/session-event.ts` | compaction 事件字段与语义 |
| `specs/v2/session.md`、根 `AGENTS.md` | 语义契约与架构约束是否变化 |

## 5. 覆盖矩阵（源码模块 → 文档章节）

| 源码模块 | 主要章节 |
| --- | --- |
| `session/context.ts`、`system-prompt.ts`、`runner/prompt/system.txt` | 01 请求解剖 |
| `session/model-request.ts`、`runner/to-llm-message.ts`、`runner/model.ts` | 01 / 02 / 05 / 09 |
| `session/history.ts`、`recent-text.ts`、`message-updater.ts`、`projector.ts` | 02 / 07 / 08 |
| `session/runner/llm.ts`、`runner/step.ts`、`runner/retry.ts`、`session/inbox.ts` | 03 |
| `instructions/*`、`session/instruction-state.ts`、`instruction-entry.ts`、`cwd-instructions.ts` | 04 |
| `tool-output.ts`、`session/media-limit.ts`、`session/prompt.ts`、`tool/read-filesystem.ts` | 05 |
| `util/token.ts`、`session/context-usage.ts`、`context-usage-classify.ts`、压缩估算函数 | 06 |
| `session/compaction.ts`（summary 路径） | 07 |
| `session/compaction.ts`（precompute / idle / native）、`compaction-subagents.ts`、`compaction-background.ts`、`packages/ai` compact | 08 |
| `session/affinity.ts`、`session/usage.ts`（cache TTL）、`thinking-signature.ts`、`plugin/provider/*`、`plugin/optimize.ts` | 09 |
| 配置/flag schema、事件 schema、HTTP handler、日志与 span | 10 |
| 全量 | 11 速查 / 12 维护 |

## 6. 尚未覆盖 / 后续可扩展主题

以下主题与上下文间接相关，目前仅在相关章节简略提及；若后续需要深入，可新增章节（注意同步更新 `doc.config.json`、README 与覆盖矩阵）：

- TUI / Desktop 如何渲染 `session.contextUsage`、压缩进度与上下文环；
- MCP 工具指令（`McpInstructions`）、技能（`SkillInstructions`）、引用（`ReferenceInstructions`）、配对机器（`MachineInstructions`）、环境密钥（`EnvSecretInstructions`）各自的内容生成细节；
- `subagent` / `background` 结果如何以 `<background-result>` 合成消息回流并参与后续压缩列表；
- `packages/ai` 中各 provider 对 `Message` / `ToolCallPart` / `native` 元数据的具体编码与降级细节（Anthropic、OpenAI Responses、Google 等）；
- Code Mode（`full_codemode`、`codemode_repl`、`codemode_agents`）对工具快照与上下文目录的完整影响；
- 数据库 schema 与迁移历史（`database/migration/*`）。

## 7. 写作约定

- 每章以 `# 标题` 开头，二级标题 `##` 会进入页面目录；尽量保持标题简短明确。
- 引用源码时写**仓库相对路径**（如 `packages/core/src/session/compaction.ts`），必要时附行号范围；行号随源码版本漂移，升级时优先保证"函数名 + 文件路径"正确，行号可批量重算。
- 伪代码使用 ` ```ts ` 或 ` ```text ` 围栏块；伪代码不是可编译代码，重点是控制流与不变量；变量命名尽量与源码一致。
- 常量、错误文案、事件名、标签名（如 `<conversation-checkpoint>`）使用行内代码精确引用。
- 表格用于速查与对比；避免单表格超过约 15 行，必要时拆分。
- 标注"设计意图"时尽量引用源码注释的直译或转述，并说明其为注释观点而非规范。
- 需要读者注意的风险、坑点用 `> ` 引用块（"注意""设计意图"）。
