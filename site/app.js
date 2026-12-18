/* OpenCode 2.x architecture docs — single-page app router, per-view scroll memory + interactive widgets. No dependencies. */
;(() => {
  const doc = document
  const html = doc.documentElement
  const THEME_KEY = "opencode-context-doc-theme"
  const SCROLL_PREFIX = "opencode-context-doc-scroll:"
  const ROUTE_SPLIT = "#/split"
  const $ = (sel, root = doc) => root.querySelector(sel)
  const $$ = (sel, root = doc) => Array.from(root.querySelectorAll(sel))
  const esc = (value) =>
    String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  const fmt = (n) => Math.round(n).toLocaleString("en-US")
  const fmtK = (n) => {
    const v = Math.round(n)
    if (v >= 1000000) return (v / 1000000).toFixed(v % 1000000 === 0 ? 0 : 1) + "M"
    if (v >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + "k"
    return String(v)
  }

  const lvClass = (level, levelKey) =>
    levelKey || (level === "入门" ? "beginner" : level === "深入" ? "deep" : "advanced")

  const LANG_KEY = "opencode-context-doc-lang"

  // ── UI strings (chrome + interactive widgets) per locale ─────────────────
  const I18N = {
    zh: {
      htmlLang: "zh-CN",
      langButton: { label: "EN", title: "Switch to English" },
      chrome: {
        "nav.label": "页面导航",
        "nav.hub": "首页",
        "nav.cheatsheet": "速查卡",
        "nav.modules": "模块",
        "nav.demo": "上下文演示",
        "search.placeholder": "搜索章节 / 问题…",
        "search.aria": "搜索",
        "theme.toggleTitle": "切换浅色/深色主题",
        "theme.toggleAria": "切换主题",
        "theme.toDark": "切换为深色主题",
        "theme.toLight": "切换为浅色主题",
        "print.label": "打印",
        "print.title": "打印 / 另存为 PDF",
        "split.text": "并排阅读 · 左：上下文演示 / 右：上下文机制",
        "split.exit": "退出并排",
        "top.label": "回到顶部",
        "gsearch.trigger": "全站搜索",
        "gsearch.aria": "全站搜索（Ctrl 或 ⌘ + K）",
        "gsearch.title": "全站搜索：全部章节正文、术语、配置键 (Ctrl/⌘ K)",
        "gsearch.heading": "全站搜索",
        "gsearch.inputAria": "搜索全部章节正文",
        "gsearch.placeholder": "搜索全部章节正文、术语、配置键…",
        "gsearch.close": "Esc",
        "gsearch.closeTitle": "关闭搜索",
        "gsearch.hintKeys": "↑↓ 选择 · Enter 打开 · Esc 关闭",
        "gsearch.scope": "索引全部章节正文与标题 · 中英文各自索引",
        "shortcutsOpenAria": "键盘快捷键",
        "shortcutsOpenTitle": "键盘快捷键 (?)",
        "shortcuts.title": "键盘快捷键",
        "shortcuts.close": "Esc",
        "shortcuts.closeTitle": "关闭",
        "shortcuts.searchView": "聚焦当前视图过滤框（模块 / 章节 / 速查卡）",
        "shortcuts.searchAll": "打开全站搜索浮层",
        "shortcuts.chapter": "上一章 / 下一章（模块视图）",
        "shortcuts.theme": "切换浅色 / 深色主题",
        "shortcuts.help": "打开 / 关闭本快捷键面板",
        "shortcuts.escape": "关闭搜索 / 帮助面板，或清空当前过滤",
      },
      search: { split: "并排阅读中…", hub: "搜索模块 / 章节…", module: "搜索章节 / 问题…", cheatsheet: "搜索速查主题…" },
      gsearch: {
        idleTitle: "搜索全部章节正文",
        idleText: (chapters, sections) =>
          `输入关键词搜索全部 ${chapters} 章、${sections} 个小节的标题与正文，支持空格分隔多个关键词；结果按相关度排序并直达小节锚点。`,
        hintExamples: ["keepEnds", "OPENCODE_CONFIG_CONTENT", "权限规则", "checkpoint"],
        count: (n) => `找到 ${n} 处相关内容`,
        countTruncated: (shown, total) => `显示前 ${shown} 条，共 ${total} 处匹配 · 输入更具体的关键词缩小范围`,
        empty: "没有找到匹配内容，换个关键词试试。",
        chapterLabel: (num, title) => `第 ${num} 章 · ${title}`,
        overview: "章节概览",
      },
      continue: { label: "继续看", title: (num, title) => `第 ${num} 章 · ${title}` },
      copy: { done: "已复制", failed: "复制失败" },
      pipeline: {
        aria: "请求流水线阶段",
        stage: (i, n) => `阶段 ${i} / ${n}`,
        details: "细节与源码",
        stages: [
          {
            key: "inbox",
            label: "输入与投递",
            tag: "Inbox",
            title: "先入队，投递后才进入历史",
            one: "输入与控制项先进 session_inbox；被投递的那一项才变成模型可见消息。",
            points: [
              "steer 默认在下一个安全边界按顺序投递；queue 在空闲边界投递。",
              "投递是持久事件投影：消费 inbox 行并插入消息在同一事务完成。",
              "新输入被提升会重置 step 配额；/compact 与移动控制项形成边界。",
            ],
            sources: "session/inbox.ts · session/session.ts",
          },
          {
            key: "assemble",
            label: "装配上下文",
            tag: "Select + Load",
            title: "每个 Step 都从数据库重新装配",
            one: "系统提示、指令基线、工具快照与活跃历史都是每步现算的。",
            points: [
              "select 固定 agent、权限、工具与指令源；load 解析模型并读历史。",
              "边界 = 最近一次 completed 压缩（摘要或模型匹配的原生 checkpoint）。",
              "指令变化不修改前缀，而是作为 system 更新消息追加到末尾。",
            ],
            sources: "session/context.ts · session/history.ts · instructions/",
          },
          {
            key: "measure",
            label: "度量预算",
            tag: "Measure",
            title: "先估算大小，再决定能不能发",
            one: "以最近一次 provider 返回的真实 token 为锚点，其后追加字符估算。",
            points: [
              "估算前先做与真实请求一致的媒体降级与预算裁剪。",
              "触发点 = 输入窗口 − max(15% 窗口, 16k)，可用 compaction.buffer 覆盖。",
              "maxTokens 按剩余空间拟合，输入 + 输出不超过窗口 99%。",
            ],
            sources: "session/compaction.ts · session/model-request.ts",
          },
          {
            key: "compact",
            label: "压缩决策",
            tag: "Compact?",
            title: "到期就压缩，优先换入后台摘要",
            one: "估计值越过触发点就压缩；后台预备好的摘要几乎零等待换入。",
            points: [
              "距触发约 60k token 时后台写摘要，先扣住不换入，避免改写前缀缓存。",
              "换入后生成 checkpoint（摘要 + recent-context），并推进指令纪元。",
              "provider 报 overflow 时按 85% / 70% / 50% / 35% 逐级收缩。",
            ],
            sources: "session/compaction.ts · session/history.ts",
          },
          {
            key: "call",
            label: "调用与恢复",
            tag: "Stream + Recover",
            title: "一次 llm.stream，配一整套恢复分支",
            one: "工具并发执行并统一截断；未产生输出前的失败尽量同 Step 恢复。",
            points: [
              "工具结果统一截断到 2000 行 / 50 KiB，完整内容落盘保留 7 天。",
              "Overflow → 一次压缩后重建 Step；媒体超限 → 收紧预算重试。",
              "通用错误最多重试 10 次（超时类 3 次）；输出超长最多续写 2 次。",
            ],
            sources: "session/runner/llm.ts · session/runner/step.ts · tool-output.ts",
          },
        ],
      },
      budget: {
        window: "模型窗口",
        buffer: "预留比例",
        output: "输出上限",
        used: "当前已用",
        occupancy: "窗口占用",
        safe: "安全区",
        warn: "接近上限",
        danger: "该压缩了",
        statCeiling: "触发点 ceiling",
        statMaxTokens: "本次输出上限",
        statRemaining: "距触发剩余",
        statSummaryRoom: "摘要空间（估）",
        details: "公式与 overflow 收缩",
        markTrigger: "触发 ",
        markPrecompute: "预计算 ~",
        bufferVal: (pct, reserve) => `${pct}% · 留 ${reserve}`,
        usedVal: (used, pct) => `${used} (${pct}%)`,
        adviceDanger: (ceiling) => `已越过触发点 <strong>${ceiling}</strong>，下一步会压成 checkpoint。`,
        adviceWarn: (ceiling) => `后台摘要可能已启动，到 <strong>${ceiling}</strong> 时直接换入。`,
        adviceSafe: (remaining) => `距触发还有 <strong>${remaining}</strong> token，前缀缓存稳定。`,
        formulaCeiling: (win, reserve, ceiling) =>
          `触发点 = 窗口 − max(floor(窗口 × 15%), 窗口 ≥ 32k ? 16k : 0)，可用 buffer 覆盖：当前 = ${win} − ${reserve} = <strong>${ceiling}</strong>。`,
        formulaMaxTokens: (maxTokens, summaryRoom) =>
          `maxTokens = min(输出上限, max(1024, floor(窗口 × 99%) − 已用)) = <strong>${maxTokens}</strong>；摘要空间 ≈ 窗口 − min(16k, maxTokens) = <strong>${summaryRoom}</strong>。`,
        overflow1:
          '<strong>什么是「被 provider 拒绝 overflow」？</strong>本地估算（实测锚点 + 字符估算）认为这次请求放得下，但 provider 的真实 token 计数或窗口上限更严格：请求刚发出、还没产生任何回答或工具调用，就被直接以「上下文过长」拒绝（错误类型 <code>ContextOverflow</code>，有时是 <code>PayloadTooLarge</code>）。',
        overflow2:
          "OpenCode 收到这种拒绝后，会在同一个 Step 内立即触发一次 <strong>overflow 压缩</strong>（每个 Step 最多一次），并以这次被拒请求的估计大小为基准，把摘要目标先降到它的 85%；若仍被拒，就按 70% / 50% / 35% 继续缩小，同时逐级把旧对话转录成更短的纯文本：",
        shrinkLabel: "摘要目标按当前估计逐级收缩：",
        muted:
          "教学简化：预计算线按 cycleStart = 0 估算（源码为 ceiling − min(60k, (ceiling − cycleStart) / 2)）；summaryRoom 按 16k 预留估算。",
      },
      compaction: {
        send: "发送 +1 轮（+15k）",
        manual: "手动 /compact",
        overflow: "模拟 overflow",
        reset: "重置",
        helpSummary: "什么是「预备摘要」？",
        helpP1: "<strong>预备摘要（held summary）</strong>是提前在后台写好、但先扣住不换入历史的压缩摘要。当估算值距离自动压缩触发点约 60k token 时，后台会先把当前对话的前缀（截止到最近一次响应之前）总结好——这段前缀刚被 provider 处理过，写摘要可以直接复用 prompt cache。",
        helpP2: "摘要写好后<strong>不会立刻替换历史</strong>：现在换入会改写已发送的前缀，让之后每一步的缓存全部失效。它会作为 held 状态暂存，等估计值真正越过触发点（或手动 /compact、缓存已冷的恢复时刻）再一次性换入，生成 checkpoint，几乎零等待；若期间历史变了、尾部太长（超过 40%）或连续失败，就会被丢弃并改走前台摘要。即使最终没用上，后台生成它的 token 也已经计费。",
        axis: "窗口 200k",
        initLog: "初始：4 轮对话共 72k；窗口 200k，触发点 170k。",
        heldNone: "预备摘要：无",
        heldWriting: "后台摘要：写入中…",
        heldReady: "预备摘要：已就绪（held）",
        cacheHot: "缓存：热",
        cacheCold: "缓存：前缀已重写",
        occupancy: (used) => `占用 <b>${used}</b> / 200k`,
        startAt: (label) => `起点：${label}`,
        firstMessage: "第 1 条",
        checkpointLabel: (n) => `S${n} 摘要`,
        markTrigger: "触发 ",
        markPrecompute: "预计算 ~",
        logSwapped: (reason, n, used) => `压缩完成（${reason}）→ S${n} + recent，占用降到 ${used}。`,
        logSwappedPrefix: "前缀被重写，缓存重新开始；之后追加消息前缀保持稳定。",
        logPrecomputeStart: (line) => `到达预计算线 ${line}：后台开始写摘要…`,
        logPrecomputeReady: "摘要就绪（held）：先不换入，避免改写前缀、丢掉热缓存。",
        logAutoWriting: "到达触发点时后台还在写：等它写完…",
        logAutoSwap: "到达触发点：直接换入后台摘要（swap）。",
        logAutoSummarize: "到达触发点：没有预备摘要，前台生成摘要（summarize）。",
        logTurn: (total) => `+1 轮对话 → ${total} token。`,
        logTooLittle: "内容太少，Nothing to compact yet。",
        logManualWriting: "手动 /compact：等后台摘要写完…",
        logManualSwap: "手动 /compact：直接换入预备摘要。",
        logManualSummarize: "手动 /compact：前台生成摘要。",
        logOverflowTooLittle: "内容太少，压缩无意义。",
        logOverflowReject: (rejected) => `provider 拒绝：ContextOverflow（≈ ${rejected}）。`,
        logOverflowTarget: (rejected, target) =>
          `目标 = min(170k, floor(${rejected} × 85%)) = ${target}；仍被拒再降 70% / 50% / 35%。`,
      },
      prefix: {
        aria: "前缀与撤销",
        tabPrefix: "前缀机制",
        tabUndo: "Undo / Redo 的影响",
        segSystem: ["system + 指令基线", "稳定"],
        segTools: ["tools", "稳定"],
        segHistory: ["历史前缀", "缓存复用"],
        segRewritten: (n) => [`S${n} checkpoint`, "历史前缀被重写"],
        segMessages: (n) => [`最新消息 +${n}`, "追加在末尾"],
        segMessage: ["最新消息", "末尾增长"],
        segInstruction: ["指令更新", "追加在末尾"],
        statusInit:
          "Provider 会缓存你已发送请求的<strong>开头一段完全相同的字节</strong>。前面绿色部分不变，缓存持续命中；变化只发生在末尾。",
        statusAppend:
          "追加消息只增长末尾的蓝色部分，前面所有字节不变 → <strong>前缀缓存继续命中</strong>，只有新内容需要重新计算。",
        statusInstruction:
          "改 AGENTS.md 不改 system 基线，而是追加一条「指令更新」消息 → <strong>前缀仍不变</strong>，下一个请求继续吃缓存。",
        statusCompact:
          "压缩落地：system + tools 仍可复用；从历史开始被新 checkpoint 重写（橙色），<strong>这一段缓存需要重新写入</strong>。",
        cacheCold: "缓存：历史前缀失效",
        cacheHot: "缓存：前缀命中",
        actAppend: "追加一条消息",
        actInstruction: "改 AGENTS.md",
        actCompact: "压缩落地",
        actReset: "重置",
        legendStable: "可复用",
        legendNew: "新增内容",
        legendRewritten: "前缀被重写",
        moreSummary: "什么会重写前缀？",
        moreItems: [
          "<strong>不会重写</strong>：新消息与工具结果、指令更新（追加为 system 消息）、输出续写、通用重试。",
          "<strong>会重写</strong>：压缩落地（新 checkpoint）、媒体预算裁剪点移动、切换模型或凭据（原生状态不再重放）、revert commit 删到压缩 checkpoint 或指令纪元起点。",
          "<strong>减少重写的手段</strong>：指令按共享度固定排序；后台摘要先扣住、到期才换入；媒体预算用 trigger/target 滞回；空闲摘要只在缓存已冷时换入。",
        ],
        moreSource: "session/context.ts · session/compaction.ts · session/model-request.ts · session/history.ts",
        undoItems: [
          "<strong>还没投递的输入</strong>：只从 inbox 取消并把文本放回输入框，历史不变。",
          "<strong>已进历史的输入</strong>：中断并等待空闲 → 把助手改过的文件恢复到各步开始前 → 记录 staged 回退标记；<strong>消息暂不删除</strong>，界面隐藏之后的消息并把提示词放回输入框。",
          "staged 期间<strong>历史和缓存前缀都没变</strong>，可以随时 Redo。",
        ],
        redoItems: [
          "只在 Undo 仍处于 staged 状态时可用：恢复文件、收回输入框里被还原的提示词、清掉标记。",
          "没有任何消息被删过，<strong>上下文与 prompt cache 都不受影响</strong>。",
          "一旦发送新消息或执行 <code>/compact</code>，staged undo 会先被 commit，之后不能再 Redo。",
        ],
        undoMoreSummary: "继续发送后：commit 对上下文做了什么？",
        undoMoreItems: [
          "从回退消息起（含这条用户消息）之后的全部消息行被删除——包括其间的助手/工具消息和 <strong>compaction checkpoint</strong>；对应的 inbox 行一并删除。",
          "释放仅被删消息引用的 blob 与 Code Mode REPL 绑定；<code>InstructionState.rewind</code> 回滚指令状态：能保留纪元基线则前缀只是变短、缓存仍可复用；若删掉纪元起点则清空并在下一步重建基线（前缀改变）。",
          "若删掉了压缩 checkpoint，历史会退回到更早的 checkpoint 或原始 transcript，<strong>上下文可能重新变大</strong>；随后才把新输入入队并唤醒执行。",
          "Undo 要求会话不活跃（忙碌时返回 BusyError）；TUI 会先中断并等待空闲。",
        ],
        undoMoreSource:
          "session/revert.ts · session/projector.ts（RevertEvent.Committed）· session/instruction-state.ts（rewind）· tui/src/routes/session/index.tsx",
      },
      subagent: {
        initLog: "还没有子代理。点「派生子代理」，看父子两个会话如何各自维护上下文。",
        chipParentHistory: "主对话历史",
        chipCall: "subagent 调用 → sessionID",
        chipCheckpoint: "S1 checkpoint + &lt;subagents&gt; 列表",
        chipReport: (i) => `子代理报告 #${i}`,
        childEmpty: "尚未创建",
        childParentId: "parentID = 父会话",
        childFresh: "全新历史（不继承父历史）",
        childIndependent: "独立工具 / 指令 / 压缩",
        childTurn: (i) => `E${i} · Step`,
        childIdle: "空闲，待回报",
        childReported: "已回报",
        spawn: "派生子代理",
        turn: "子代理做一轮工作",
        report: "子代理空闲回报",
        compact: "父会话压缩",
        reset: "重置",
        note: "父 → 子：一次工具调用；子 → 父：一条合成报告（只含结果文本）。",
        parentTag: "父会话",
        childTag: "子会话",
        tokens: (n) => `~${n} tokens（示意）`,
        logLaunch: "父调用 subagent：立即返回 sessionID。子会话继承 Location / 权限，但历史从零开始。",
        logTurn: (parent) => `子会话独立跑完一轮 Step（+15k）→ 父会话上下文不变（仍 ~${parent}）。`,
        logReport: (covered) =>
          `子代理空闲：父会话收到 synthetic <background-result kind="subagent">（累计 ${covered} 轮，仅结果文本，约 +0.7k）。`,
        logCompactOn:
          "父会话压缩落地：历史重写为 checkpoint，但 <subagents> 块保留子代理 ID 与状态，之后仍可续聊。",
        logCompactOff: "父会话压缩落地：没有子代理时 checkpoint 不会包含 <subagents> 块。",
        moreSummary: "细节：权限、模型、深度、缓存与压缩列表",
        moreItems: [
          "<strong>不是 fork</strong>：子会话不复制父消息，只继承 Location / 权限 / metadata；系统提示、工具、指令都按子代理 agent 独立装配。模型优先级：显式 <code>model</code> &gt; agent 配置 &gt; 父会话模型（OpenAI 的 <code>persistent</code> 推理变体会降级为普通变体）。",
          "<strong>可选 agent</strong>：不能是 primary，且需父会话策略允许；工具描述末尾自动附上 <code>Available subagents</code> 清单。",
          "<strong>深度</strong>：<code>experimental.subagent_depth</code> 默认 2（最多两代）；到上限后父会话工具列表直接隐藏 <code>subagent</code>，强行调用也会报错。",
          "<strong>缓存亲和</strong>：<code>SessionAffinity = parentID</code>，子会话请求与父会话走同一缓存路由；但两者前缀内容各自独立。子会话不做空闲压缩（<code>idleAnchor</code> 跳过带 <code>parentID</code> 的会话），自己的压缩与指令纪元照常运行。",
          "<strong>多次回报</strong>：子代理还有未完成后台工作（shell / codemode / 孙代理等）时报告带 <code>state=\"running\"</code> 和等待列表，真正空闲后再报一次；<code>subagent_join</code> flag 可关闭这一行为。报告合成消息的 <code>metadata.source = \"subagent\"</code>，在上下文用量里归入 <code>agents</code> 桶。",
          "<strong>父会话压缩列表</strong>：<code>compaction_jobs</code> flag 开启时，checkpoint 附加 <code>&lt;subagents&gt;</code> 块——运行中的直接子会话全部列出，再加最多 10 个最近空闲，总计最多 20 个，格式 <code>- &lt;sessionID&gt; (&lt;agent&gt;, running|idle): &lt;title&gt;</code>；排除 automation 与 Code Mode <code>agent()</code> 子会话（除非正被 <code>subagent</code> 追踪）。",
        ],
        moreSource:
          "tool/plugin/subagent.ts · session/subagent-job.ts · session/subagent-completion.ts · session/subagent-depth.ts · session/compaction-subagents.ts · session/affinity.ts",
      },
      cheatsheet: {
        empty: "没有匹配的速查主题，换个关键词试试。",
        cardAria: (title) => `速查主题：${title}`,
        groups: [
          {
            title: "跑起来（第一次用）",
            topics: [
              {
                id: "start",
                title: "启动与运行",
                lead: "在项目目录启动 TUI，或用 run 一次性执行",
                lines: [
                  "`opencode` 打开 TUI；`opencode /path/to/project` 指定目录",
                  '`opencode run "修复失败的测试"` 一次性执行后退出',
                  "`opencode -c` 继续上一个会话；`-m provider/model` 指定模型，`--agent` 指定 Agent",
                  "`--auto` 自动批准未被显式拒绝的权限（谨慎使用）",
                ],
              },
              {
                id: "first-run",
                title: "首次启动与升级",
                lead: "首次运行会按需拉起本地后台服务；升级与卸载都不丢数据",
                lines: [
                  "首次在项目目录运行 `opencode` 会按需启动本地后台服务，并通过 `service.json` 与 TUI / CLI 共享同一服务",
                  "`--standalone` 改为当前进程内的私有服务（不共享后台服务）；后台服务用 `opencode service start|status|stop` 管理",
                  "`opencode upgrade [版本]` 升级（别名 `update`）；`opencode uninstall` 只移除程序与缓存，保留会话数据、配置与状态",
                  "数据、配置与日志位置用 `opencode debug paths` 查看",
                ],
              },
              {
                id: "connect",
                title: "登录与选模型",
                lead: "先连上一个 Provider，再挑一个模型",
                lines: [
                  "TUI 里输入 `/connect`，选择 Provider 完成登录或填入 API Key",
                  "`/models` 切换当前会话模型；`/variants` 切换推理强度 / 变体",
                  '或写进 `.opencode/opencode.jsonc`：`"model": "provider/model"`',
                  "未登录时默认只列免费模型；`opencode auth list` 查看已保存的凭据",
                ],
              },
              {
                id: "chat",
                title: "提任务、批权限、撤销",
                lead: "说清楚要改什么，剩下的它会动手",
                lines: [
                  "用自然语言说明目标、范围与验收标准",
                  "需要确认时选 `once` 本次放行 / `always` 以后自动放行 / `reject` 拒绝（可附反馈）",
                  "`/undo` 撤销上一步、`/redo` 重做；`/diff` 查看当前改动",
                ],
              },
            ],
          },
          {
            title: "每天都会用",
            topics: [
              {
                id: "commands",
                title: "斜杠命令与自定义命令",
                lead: "内置命令够日常用，模板文件扩展自己的",
                lines: [
                  "`/init` 引导生成 `AGENTS.md`；`/review [commit|branch|pr]` 审查改动（默认未提交）",
                  "`/new` 新会话、`/sessions` 切换、`/compact` 压缩、`/status` 状态、`/help` 帮助",
                  "自定义：`.opencode/commands/<name>.md` 写正文模板，`$1` / `$ARGUMENTS` 接收参数",
                  "模板里用感叹号加反引号包住的 shell 命令（如 `git status`），会先执行并把输出内联进提示词",
                ],
              },
              {
                id: "agents",
                title: "Agent 与子代理",
                lead: "换角色、拆子任务、定义自己的 Agent",
                lines: [
                  "`/agents` 切换主 Agent：`build` 执行任务，`plan` 只读规划",
                  "子代理在独立上下文里并行研究，完成后自动回报给父会话",
                  "自定义：`.opencode/agents/<name>.md`，正文就是系统提示词，front matter 配 `mode` / `model` / `permissions`",
                  "或在 `opencode.jsonc` 的 `agents.<id>` 覆盖内置 Agent（`disabled: true` 可移除）",
                ],
              },
              {
                id: "context",
                title: "上下文与压缩",
                lead: "长会话会自动压缩，旧历史变成 checkpoint",
                lines: [
                  "`/compact` 手动触发压缩；`/usage` 或 `/stats` 查看 token 用量",
                  "工具输出超过 2000 行 / 50 KiB 自动截断，完整内容存盘保留 7 天",
                  '调阈值：`compaction.buffer: "20%"`、`compaction.keep.tokens`、`tool_output.max_lines`',
                ],
              },
              {
                id: "prompts",
                title: "提示词与规则文件",
                lead: "项目规则放 AGENTS.md，追加规则用 instructions",
                lines: [
                  "项目根及上层的 `AGENTS.md`（以及 `~/.config/opencode/AGENTS.md`）自动成为常驻指令",
                  '更多规则：`"instructions": ["docs/STYLE.md", ".cursor/rules/*.md"]`',
                  "Agent 的 `system` 会整体替换默认系统提示词；只想追加约束请用指令文件",
                ],
              },
            ],
          },
          {
            title: "安全边界",
            topics: [
              {
                id: "permissions",
                title: "权限规则",
                lead: "用有序规则决定 allow / ask / deny",
                lines: [
                  "`permissions` 是数组，每项 `{ action, resource, effect }`",
                  "最后匹配的规则生效：先写宽泛规则，再写例外",
                  "顶层 `permissions` 追加在所有 Agent 规则之后；`always` 只把 `ask` 变 `allow`",
                  '示例：`{ "action": "shell", "resource": "git status*", "effect": "allow" }`',
                ],
              },
              {
                id: "safety",
                source: "permissions",
                title: "密钥、目录与组织策略",
                lead: "默认就会挡住常见的危险读取",
                lines: [
                  "读取 `*.env` / `*.env.*` 默认需要确认，`*.env.example` 允许",
                  "项目之外的目录先请求 `external_directory`；敏感目录另有保护",
                  "`policies` 是组织级 allow/deny：`provider.use`、`tool.use`、`mcp.use`、`plugin.use` …",
                  "`env_secrets` flag（需显式开启）把密钥只写存储并从工具输出中脱敏",
                ],
              },
              {
                id: "flags",
                title: "实验性开关（Flags）",
                lead: "想尝鲜的功能用 experimental 或环境变量打开",
                lines: [
                  "`experimental.<flag>: true`，或 `OPENCODE_FLAGS=full_codemode,todo`",
                  "必须显式开启：`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction`",
                  "`experimental.all_flags: true` 打开其余全部；`-flag` 关闭单个",
                ],
              },
            ],
          },
          {
            title: "定制与排障",
            topics: [
              {
                id: "config",
                title: "配置文件与热重载",
                lead: "项目一份、全局一份，改完即生效",
                lines: [
                  "项目：`.opencode/opencode.jsonc`；全局：`~/.config/opencode/opencode.jsonc`",
                  "支持注释、尾逗号与 `{env:VAR}` / `{file:path}`；保存后热重载，无需重启",
                  "`opencode debug config` 看生效条目，`opencode debug agents` 看全部 Agent",
                  "全部可配置项与配方见「配置手册」",
                ],
              },
              {
                id: "extend",
                title: "MCP 与插件",
                lead: "外部工具用 MCP，进程内扩展用插件",
                lines: [
                  "MCP：`mcp.servers` 配 `local`（`command`）或 `remote`（`url`）；`/mcps` 查看状态",
                  "插件：自动发现 `.opencode/plugin/`，或在 `plugins` 列表加 npm 包 / 本地路径，`-name` 移除",
                  "终端里 `opencode mcp list`、`opencode plugin list` 查看",
                ],
              },
              {
                id: "sessions",
                title: "会话、撤销与 worktree",
                lead: "分叉、回退、隔离改动",
                lines: [
                  "`/new` 新会话、`/sessions` 切换、`/fork` 从当前点分叉、`/rename` 重命名",
                  "`/undo` / `/redo` 回退与恢复，`/diff` 看改动",
                  "`/worktrees` 管理隔离工作区；`opencode run --worktree` 在新 worktree 执行",
                  "`opencode session list` / `opencode session export` 管理会话",
                ],
              },
              {
                id: "troubleshoot",
                title: "排查顺序",
                lead: "先看日志和 debug 命令，再按现象对照故障排查章节",
                lines: [
                  "日志在 `<data>/log/`（默认 `opencode-local.log`）；`opencode debug paths` 找全部目录，`--print-logs` 或 `OPENCODE_LOG_LEVEL=DEBUG` 看更多",
                  "配置 / Agent 不生效先跑 `opencode debug config` / `opencode debug agents`；权限规则记住「最后匹配者生效」",
                  "服务连不上用 `opencode service status`；401 需要 `OPENCODE_PASSWORD` 或 `opencode service set password`",
                  "按症状查原因与处理：参考手册「故障排查」覆盖启动、配置、模型、权限、压缩、会话、MCP、API 与升级",
                ],
              },
            ],
          },
        ],
      },
      scenarios: {
        note: (n) => `点击在当前页面打开对应章节 · 共 ${n} 个问题`,
        more: (n) => `查看全部 ${n} 个问题 ↓`,
        less: "收起部分问题 ↑",
      },
    },
    en: {
      htmlLang: "en",
      langButton: { label: "中文", title: "切换到中文" },
      chrome: {
        "nav.label": "Page navigation",
        "nav.hub": "Home",
        "nav.cheatsheet": "Cheatsheet",
        "nav.modules": "Modules",
        "nav.demo": "Context demo",
        "search.placeholder": "Search chapters / questions…",
        "search.aria": "Search",
        "theme.toggleTitle": "Toggle light/dark theme",
        "theme.toggleAria": "Toggle theme",
        "theme.toDark": "Switch to dark theme",
        "theme.toLight": "Switch to light theme",
        "print.label": "Print",
        "print.title": "Print / Save as PDF",
        "split.text": "Side-by-side · Left: context demo / Right: Context Management",
        "split.exit": "Exit side-by-side",
        "top.label": "Back to top",
        "gsearch.trigger": "Search all",
        "gsearch.aria": "Search all docs (Ctrl or ⌘ + K)",
        "gsearch.title": "Search all chapters, terms and config keys (Ctrl/⌘ K)",
        "gsearch.heading": "Search all",
        "gsearch.inputAria": "Search all chapter text",
        "gsearch.placeholder": "Search all chapter text, terms, config keys…",
        "gsearch.close": "Esc",
        "gsearch.closeTitle": "Close search",
        "gsearch.hintKeys": "↑↓ select · Enter open · Esc close",
        "gsearch.scope": "Indexes all chapter text and headings · separate per language",
        "shortcutsOpenAria": "Keyboard shortcuts",
        "shortcutsOpenTitle": "Keyboard shortcuts (?)",
        "shortcuts.title": "Keyboard shortcuts",
        "shortcuts.close": "Esc",
        "shortcuts.closeTitle": "Close",
        "shortcuts.searchView": "Focus the current view filter (modules / chapters / cheatsheet)",
        "shortcuts.searchAll": "Open the global search overlay",
        "shortcuts.chapter": "Previous / next chapter (module view)",
        "shortcuts.theme": "Toggle light / dark theme",
        "shortcuts.help": "Open / close this shortcut panel",
        "shortcuts.escape": "Close search / help overlay, or clear the current filter",
      },
      search: {
        split: "Side-by-side reading…",
        hub: "Search modules / chapters…",
        module: "Search chapters / questions…",
        cheatsheet: "Search cheat topics…",
      },
      gsearch: {
        idleTitle: "Search all chapter text",
        idleText: (chapters, sections) =>
          `Type keywords to search the headings and body text of all ${chapters} chapters and ${sections} sections; space-separated terms are combined. Results are ranked by relevance and jump straight to the section anchor.`,
        hintExamples: ["keepEnds", "OPENCODE_CONFIG_CONTENT", "permission rules", "checkpoint"],
        count: (n) => `${n} matching passages`,
        countTruncated: (shown, total) => `Showing top ${shown} of ${total} matches · narrow the query for fewer results`,
        empty: "No matches. Try another keyword.",
        chapterLabel: (num, title) => `Ch. ${num} · ${title}`,
        overview: "Chapter overview",
      },
      continue: { label: "Continue reading", title: (num, title) => `Ch. ${num} · ${title}` },
      copy: { done: "Copied", failed: "Copy failed" },
      pipeline: {
        aria: "Request pipeline stages",
        stage: (i, n) => `Stage ${i} / ${n}`,
        details: "Details & source",
        stages: [
          {
            key: "inbox",
            label: "Input & Delivery",
            tag: "Inbox",
            title: "Enqueue first; only delivered items enter history",
            one: "Input and control items first enter session_inbox; only the item that gets delivered becomes a model-visible message.",
            points: [
              "steer delivers in order at the next safe boundary by default; queue delivers at the idle boundary.",
              "Delivery is a durable event projection: consuming the inbox row and inserting the message happen in the same transaction.",
              "Promoting new input resets the step quota; /compact and move control items form boundaries.",
            ],
            sources: "session/inbox.ts · session/session.ts",
          },
          {
            key: "assemble",
            label: "Assemble Context",
            tag: "Select + Load",
            title: "Every Step re-assembles from the database",
            one: "The system prompt, instruction baseline, tool snapshot and active history are all computed fresh on every step.",
            points: [
              "select fixes the agent, permissions, tools and instruction sources; load resolves the model and reads history.",
              "Boundary = the most recent completed compaction (summary or model-matching native checkpoint).",
              "Instruction changes do not modify the prefix; they are appended at the end as system update messages.",
            ],
            sources: "session/context.ts · session/history.ts · instructions/",
          },
          {
            key: "measure",
            label: "Measure Budget",
            tag: "Measure",
            title: "Estimate the size first, then decide whether it can be sent",
            one: "Anchor on the last real token count returned by the provider; estimate appended content by characters after that.",
            points: [
              "Before estimating, apply the same media downgrades and budget trimming as the real request.",
              "Trigger point = input window − max(15% of window, 16k); can be overridden with compaction.buffer.",
              "maxTokens is fitted to the remaining room; input + output does not exceed 99% of the window.",
            ],
            sources: "session/compaction.ts · session/model-request.ts",
          },
          {
            key: "compact",
            label: "Compaction Decision",
            tag: "Compact?",
            title: "Compact when due, preferring to swap in a background summary",
            one: "Compaction triggers once the estimate crosses the trigger point; a background prepared summary swaps in with almost zero wait.",
            points: [
              "About 60k tokens before the trigger, the summary is written in the background but held back from swapping in, to avoid rewriting the cached prefix.",
              "Swapping in produces a checkpoint (summary + recent-context) and advances the instruction epoch.",
              "When the provider reports overflow, shrink step by step through 85% / 70% / 50% / 35%.",
            ],
            sources: "session/compaction.ts · session/history.ts",
          },
          {
            key: "call",
            label: "Call & Recovery",
            tag: "Stream + Recover",
            title: "One llm.stream with a full set of recovery branches",
            one: "Tools run concurrently and are uniformly truncated; failures before any output are recovered within the same Step where possible.",
            points: [
              "Tool results are uniformly truncated to 2000 lines / 50 KiB; full content lands on disk and is kept for 7 days.",
              "Overflow → compact once then rebuild the Step; media oversized → tighten the budget and retry.",
              "Generic errors retry up to 10 times (timeout class 3 times); overlong output continues up to 2 times.",
            ],
            sources: "session/runner/llm.ts · session/runner/step.ts · tool-output.ts",
          },
        ],
      },
      budget: {
        window: "Model window",
        buffer: "Reserve ratio",
        output: "Output limit",
        used: "Currently used",
        occupancy: "Window occupancy",
        safe: "Safe zone",
        warn: "Near the limit",
        danger: "Time to compact",
        statCeiling: "Trigger point ceiling",
        statMaxTokens: "Output limit (this call)",
        statRemaining: "Room before trigger",
        statSummaryRoom: "Summary room (est.)",
        details: "Formula & overflow shrinking",
        markTrigger: "Trigger ",
        markPrecompute: "Precompute ~",
        bufferVal: (pct, reserve) => `${pct}% · reserve ${reserve}`,
        usedVal: (used, pct) => `${used} (${pct}%)`,
        adviceDanger: (ceiling) => `Already past the trigger point <strong>${ceiling}</strong>; the next step will compact into a checkpoint.`,
        adviceWarn: (ceiling) => `The background summary may have started; it swaps in directly at <strong>${ceiling}</strong>.`,
        adviceSafe: (remaining) => `<strong>${remaining}</strong> tokens left before the trigger; the prefix cache stays stable.`,
        formulaCeiling: (win, reserve, ceiling) =>
          `Trigger point = window − max(floor(window × 15%), window ≥ 32k ? 16k : 0), overridable via buffer: current = ${win} − ${reserve} = <strong>${ceiling}</strong>.`,
        formulaMaxTokens: (maxTokens, summaryRoom) =>
          `maxTokens = min(output limit, max(1024, floor(window × 99%) − used)) = <strong>${maxTokens}</strong>; summary room ≈ window − min(16k, maxTokens) = <strong>${summaryRoom}</strong>.`,
        overflow1:
          '<strong>What does “rejected as overflow by the provider” mean?</strong> The local estimate (measured anchor + character estimate) thinks the request fits, but the provider\'s real token count or window cap is stricter: right after sending, before any answer or tool call is produced, the request is rejected outright as “context too long” (error type <code>ContextOverflow</code>, sometimes <code>PayloadTooLarge</code>).',
        overflow2:
          "When OpenCode receives such a rejection, it immediately triggers one <strong>overflow compaction</strong> inside the same Step (at most once per Step) and, based on the estimated size of the rejected request, first lowers the summary target to 85% of it; if still rejected, it keeps shrinking through 70% / 50% / 35%, while progressively transcribing the old conversation into shorter plain text:",
        shrinkLabel: "Summary target shrinks step by step from the current estimate: ",
        muted:
          "Teaching simplification: the precompute line is estimated with cycleStart = 0 (the source uses ceiling − min(60k, (ceiling − cycleStart) / 2)); summaryRoom is estimated with a 16k reservation.",
      },
      compaction: {
        send: "Send +1 turn (+15k)",
        manual: "Manual /compact",
        overflow: "Simulate overflow",
        reset: "Reset",
        helpSummary: "What is a “held summary”?",
        helpP1: "<strong>A held summary</strong> is a compaction summary written ahead of time in the background but held back from swapping into history. When the estimate is about 60k tokens away from the auto-compaction trigger point, the background job summarizes the current conversation prefix (up to just before the latest response) — that prefix was just processed by the provider, so writing the summary can reuse the prompt cache directly.",
        helpP2: "Once written, the summary <strong>does not replace history immediately</strong>: swapping it in now would rewrite the already-sent prefix and invalidate the cache for every following step. It is parked as held, and swapped in all at once when the estimate truly crosses the trigger point (or on manual /compact, or a cold-cache resume), producing a checkpoint with almost zero wait. If history changes in the meantime, the tail is too long (over 40%), or it fails repeatedly, it is discarded and foreground summarization takes over. Even if it is never used, the tokens spent generating it in the background are already billed.",
        axis: "Window 200k",
        initLog: "Initial: 4 turns totaling 72k; window 200k, trigger point 170k.",
        heldNone: "Held summary: none",
        heldWriting: "Background summary: writing…",
        heldReady: "Held summary: ready (held)",
        cacheHot: "Cache: hot",
        cacheCold: "Cache: prefix rewritten",
        occupancy: (used) => `Used <b>${used}</b> / 200k`,
        startAt: (label) => `Start: ${label}`,
        firstMessage: "message 1",
        checkpointLabel: (n) => `S${n} summary`,
        markTrigger: "Trigger ",
        markPrecompute: "Precompute ~",
        logSwapped: (reason, n, used) => `Compaction complete (${reason}) → S${n} + recent; usage drops to ${used}.`,
        logSwappedPrefix: "The prefix is rewritten and the cache restarts; messages appended afterwards keep the prefix stable.",
        logPrecomputeStart: (line) => `Reached the precompute line ${line}: background summary starts writing…`,
        logPrecomputeReady: "Summary ready (held): do not swap in yet — avoid rewriting the prefix and losing the hot cache.",
        logAutoWriting: "At the trigger point the background job is still writing: wait for it…",
        logAutoSwap: "At the trigger point: swap in the background summary directly (swap).",
        logAutoSummarize: "At the trigger point: no held summary — generate it in the foreground (summarize).",
        logTurn: (total) => `+1 turn → ${total} tokens.`,
        logTooLittle: "Too little content — nothing to compact yet.",
        logManualWriting: "Manual /compact: waiting for the background summary to finish…",
        logManualSwap: "Manual /compact: swap in the held summary directly.",
        logManualSummarize: "Manual /compact: generate the summary in the foreground.",
        logOverflowTooLittle: "Too little content; compaction is pointless.",
        logOverflowReject: (rejected) => `Provider rejects: ContextOverflow (≈ ${rejected}).`,
        logOverflowTarget: (rejected, target) =>
          `Target = min(170k, floor(${rejected} × 85%)) = ${target}; if still rejected, drop to 70% / 50% / 35%.`,
      },
      prefix: {
        aria: "Prefix and undo",
        tabPrefix: "Prefix mechanics",
        tabUndo: "Undo / Redo impact",
        segSystem: ["system + instruction baseline", "stable"],
        segTools: ["tools", "stable"],
        segHistory: ["history prefix", "cache reuse"],
        segRewritten: (n) => [`S${n} checkpoint`, "history prefix rewritten"],
        segMessages: (n) => [`latest messages +${n}`, "appended at end"],
        segMessage: ["latest messages", "grows at end"],
        segInstruction: ["instruction update", "appended at end"],
        statusInit:
          "The provider caches the <strong>identical leading bytes</strong> of requests you have already sent. The green part in front stays unchanged so the cache keeps hitting; changes happen only at the end.",
        statusAppend:
          "Appending a message only grows the blue part at the end; every earlier byte is unchanged → <strong>the prefix cache keeps hitting</strong>, and only the new content needs recomputation.",
        statusInstruction:
          "Editing AGENTS.md does not change the system baseline; it appends an “instruction update” message → <strong>the prefix is still unchanged</strong>, and the next request keeps hitting the cache.",
        statusCompact:
          "Compaction lands: system + tools are still reusable; starting from history, the new checkpoint rewrites the prefix (orange), so <strong>this cache segment must be rewritten</strong>.",
        cacheCold: "Cache: history prefix invalid",
        cacheHot: "Cache: prefix hit",
        actAppend: "Append a message",
        actInstruction: "Edit AGENTS.md",
        actCompact: "Land compaction",
        actReset: "Reset",
        legendStable: "Reusable",
        legendNew: "New content",
        legendRewritten: "Prefix rewritten",
        moreSummary: "What rewrites the prefix?",
        moreItems: [
          "<strong>Does not rewrite</strong>: new messages and tool results, instruction updates (appended as system messages), output continuation, generic retries.",
          "<strong>Does rewrite</strong>: compaction landing (new checkpoint), a moved media budget trimming point, switching model or credential (native state no longer replays), revert commit deleting back to a compaction checkpoint or the instruction epoch start.",
          "<strong>Ways to reduce rewrites</strong>: instructions are ordered stably by sharedness; background summaries are held and swapped in only when due; the media budget uses trigger/target hysteresis; idle summaries swap in only when the cache is already cold.",
        ],
        moreSource: "session/context.ts · session/compaction.ts · session/model-request.ts · session/history.ts",
        undoItems: [
          "<strong>Input not yet delivered</strong>: only cancel it from the inbox and put the text back in the composer; history is unchanged.",
          "<strong>Input already in history</strong>: interrupt and wait for idle → restore files the assistant changed to their state before each step → record a staged revert marker; <strong>messages are not deleted yet</strong> — the UI hides later messages and puts the prompt back in the composer.",
          "While staged, <strong>neither history nor the cached prefix changes</strong>, so you can Redo at any time.",
        ],
        redoItems: [
          "Only available while Undo is still staged: restore files, take back the restored prompt from the composer, clear the marker.",
          "No message was ever deleted, so <strong>neither context nor the prompt cache is affected</strong>.",
          "Once a new message is sent or <code>/compact</code> runs, the staged undo is committed first and can no longer be redone.",
        ],
        undoMoreSummary: "After sending again: what does commit do to context?",
        undoMoreItems: [
          "Every message row from the reverted message onward (including this user message) is deleted — along with any assistant/tool messages and <strong>compaction checkpoints</strong> in between; the matching inbox rows are deleted too.",
          "Blobs referenced only by deleted messages and Code Mode REPL bindings are released; <code>InstructionState.rewind</code> rolls back instruction state: if the epoch baseline can be kept, the prefix merely gets shorter and the cache is still reusable; if the epoch start is deleted, state is cleared and the baseline is rebuilt on the next step (the prefix changes).",
          "If a compaction checkpoint was deleted, history falls back to an earlier checkpoint or the raw transcript, so <strong>context may grow large again</strong>; only then is the new input enqueued and execution woken.",
          "Undo requires the session to be inactive (returns BusyError while busy); the TUI interrupts first and waits for idle.",
        ],
        undoMoreSource:
          "session/revert.ts · session/projector.ts (RevertEvent.Committed) · session/instruction-state.ts (rewind) · tui/src/routes/session/index.tsx",
      },
      subagent: {
        initLog: "No subagent yet. Click “Spawn subagent” to watch the parent and child sessions maintain their own contexts.",
        chipParentHistory: "Main conversation history",
        chipCall: "subagent call → sessionID",
        chipCheckpoint: "S1 checkpoint + &lt;subagents&gt; list",
        chipReport: (i) => `Subagent report #${i}`,
        childEmpty: "Not created yet",
        childParentId: "parentID = parent session",
        childFresh: "Fresh history (does not inherit parent history)",
        childIndependent: "Independent tools / instructions / compaction",
        childTurn: (i) => `E${i} · Step`,
        childIdle: "Idle, awaiting report",
        childReported: "Reported",
        spawn: "Spawn subagent",
        turn: "Subagent does one turn",
        report: "Subagent reports while idle",
        compact: "Compact parent session",
        reset: "Reset",
        note: "Parent → child: one tool call; child → parent: one synthetic report (result text only).",
        parentTag: "Parent session",
        childTag: "Child session",
        tokens: (n) => `~${n} tokens (illustrative)`,
        logLaunch: "Parent calls subagent: returns a sessionID immediately. The child inherits Location / permissions, but its history starts from zero.",
        logTurn: (parent) => `Child session completes one Step on its own (+15k) → parent context is unchanged (still ~${parent}).`,
        logReport: (covered) =>
          `Subagent idle: parent receives a synthetic <background-result kind="subagent"> (${covered} turns covered in total, result text only, ~+0.7k).`,
        logCompactOn:
          "Parent compaction lands: history is rewritten into a checkpoint, but the <subagents> block keeps subagent IDs and state, so the conversation can continue.",
        logCompactOff: "Parent compaction lands: with no subagents, the checkpoint contains no <subagents> block.",
        moreSummary: "Details: permissions, model, depth, cache and compaction list",
        moreItems: [
          "<strong>Not a fork</strong>: the child session does not copy parent messages; it inherits only Location / permissions / metadata. System prompt, tools and instructions are assembled independently for the subagent's agent. Model precedence: explicit <code>model</code> &gt; agent config &gt; parent session model (OpenAI's <code>persistent</code> reasoning variant downgrades to the plain variant).",
          "<strong>Eligible agents</strong>: cannot be primary and must be allowed by the parent session policy; the end of the tool description automatically appends the <code>Available subagents</code> list.",
          "<strong>Depth</strong>: <code>experimental.subagent_depth</code> defaults to 2 (at most two generations); at the limit the parent tool list hides <code>subagent</code> outright, and forcing a call errors too.",
          "<strong>Cache affinity</strong>: <code>SessionAffinity = parentID</code>, so child requests follow the same cache route as the parent; their prefix contents are still independent. Child sessions skip idle compaction (<code>idleAnchor</code> skips sessions with <code>parentID</code>), while their own compaction and instruction epochs run as usual.",
          "<strong>Multiple reports</strong>: while the subagent still has unfinished background work (shell / codemode / grandchild agents, etc.), the report carries <code>state=\"running\"</code> and a wait list, and reports again once truly idle; the <code>subagent_join</code> flag disables this behavior. The synthetic report message has <code>metadata.source = \"subagent\"</code> and falls into the <code>agents</code> bucket in context usage.",
          "<strong>Parent compaction list</strong>: when the <code>compaction_jobs</code> flag is on, the checkpoint appends a <code>&lt;subagents&gt;</code> block — all running direct child sessions are listed, plus up to 10 most recent idle ones, truncated to 20 in total, in the format <code>- &lt;sessionID&gt; (&lt;agent&gt;, running|idle): &lt;title&gt;</code>; automation and Code Mode <code>agent()</code> child sessions are excluded (unless currently tracked by <code>subagent</code>).",
        ],
        moreSource:
          "tool/plugin/subagent.ts · session/subagent-job.ts · session/subagent-completion.ts · session/subagent-depth.ts · session/compaction-subagents.ts · session/affinity.ts",
      },
      cheatsheet: {
        empty: "No matching cheat topics. Try another keyword.",
        cardAria: (title) => `Cheat topic: ${title}`,
        groups: [
          {
            title: "Get running (first time)",
            topics: [
              {
                id: "start",
                title: "Start and run",
                lead: "Open the TUI in a project, or run once with run",
                lines: [
                  "`opencode` opens the TUI; `opencode /path/to/project` picks a directory",
                  '`opencode run "fix the failing tests"` runs once and exits',
                  "`opencode -c` continues the last session; `-m provider/model` picks a model, `--agent` picks an agent",
                  "`--auto` auto-approves permissions that are not explicitly denied (use with care)",
                ],
              },
              {
                id: "first-run",
                title: "First run and upkeep",
                lead: "The first run starts the local background service as needed; upgrading and uninstalling keep your data",
                lines: [
                  "The first `opencode` run in a project starts the local background service as needed and shares it with the TUI / CLI through `service.json`",
                  "`--standalone` runs a private server inside this process instead (not shared); manage the background service with `opencode service start|status|stop`",
                  "`opencode upgrade [version]` upgrades (alias `update`); `opencode uninstall` removes only the program and cache, keeping session data, config and state",
                  "Use `opencode debug paths` to see data, config and log locations",
                ],
              },
              {
                id: "connect",
                title: "Sign in and pick a model",
                lead: "Connect a provider first, then choose a model",
                lines: [
                  "In the TUI type `/connect`, choose a provider and sign in or paste an API key",
                  "`/models` switches the session model; `/variants` switches reasoning effort / variant",
                  'Or write `.opencode/opencode.jsonc`: `"model": "provider/model"`',
                  "Signed out, only free models are listed by default; `opencode auth list` shows saved credentials",
                ],
              },
              {
                id: "chat",
                title: "Ask, approve, undo",
                lead: "Say what to change; the agent does the work",
                lines: [
                  "Describe the goal, scope and acceptance criteria in plain language",
                  "When asked: `once` allows this time, `always` allows from now on, `reject` denies (you can add feedback)",
                  "`/undo` reverts the last step, `/redo` redoes it; `/diff` shows current changes",
                ],
              },
            ],
          },
          {
            title: "Everyday commands",
            topics: [
              {
                id: "commands",
                title: "Slash commands and custom commands",
                lead: "Built-ins for daily use; template files for your own",
                lines: [
                  "`/init` bootstraps `AGENTS.md`; `/review [commit|branch|pr]` reviews changes (uncommitted by default)",
                  "`/new` new session, `/sessions` switch, `/compact` compact, `/status` status, `/help` help",
                  "Custom: put a body template in `.opencode/commands/<name>.md`; `$1` / `$ARGUMENTS` receive arguments",
                  "A shell command wrapped in exclamation mark + backticks (like `git status`) runs first and its output is inlined into the prompt",
                ],
              },
              {
                id: "agents",
                title: "Agents and subagents",
                lead: "Switch roles, split subtasks, define your own agent",
                lines: [
                  "`/agents` switches the primary agent: `build` executes tasks, `plan` plans read-only",
                  "Subagents research in parallel in an independent context and report back to the parent session",
                  "Custom: `.opencode/agents/<name>.md` — the body is the system prompt, front matter sets `mode` / `model` / `permissions`",
                  "Or override a built-in agent under `agents.<id>` in `opencode.jsonc` (`disabled: true` removes it)",
                ],
              },
              {
                id: "context",
                title: "Context and compaction",
                lead: "Long sessions compact automatically; old history becomes a checkpoint",
                lines: [
                  "`/compact` compacts on demand; `/usage` or `/stats` shows token usage",
                  "Tool output over 2000 lines / 50 KiB is truncated automatically; the full output is saved to disk for 7 days",
                  'Tune thresholds: `compaction.buffer: "20%"`, `compaction.keep.tokens`, `tool_output.max_lines`',
                ],
              },
              {
                id: "prompts",
                title: "Prompts and rules files",
                lead: "Project rules go in AGENTS.md; extra rules via instructions",
                lines: [
                  "`AGENTS.md` in the project root and its ancestors (plus `~/.config/opencode/AGENTS.md`) becomes ambient instructions automatically",
                  'More rules: `"instructions": ["docs/STYLE.md", ".cursor/rules/*.md"]`',
                  "An agent's `system` replaces the default system prompt entirely; to only add constraints use instruction files",
                ],
              },
            ],
          },
          {
            title: "Safety boundaries",
            topics: [
              {
                id: "permissions",
                title: "Permission rules",
                lead: "Ordered rules decide allow / ask / deny",
                lines: [
                  "`permissions` is an array of `{ action, resource, effect }`",
                  "The last matching rule wins: write broad rules first, exceptions after",
                  "Top-level `permissions` are appended after every agent's rules; `always` only turns `ask` into `allow`",
                  'Example: `{ "action": "shell", "resource": "git status*", "effect": "allow" }`',
                ],
              },
              {
                id: "safety",
                source: "permissions",
                title: "Secrets, directories and org policies",
                lead: "Common dangerous reads are blocked by default",
                lines: [
                  "Reading `*.env` / `*.env.*` asks by default; `*.env.example` is allowed",
                  "Directories outside the project ask for `external_directory` first; sensitive folders have extra protection",
                  "`policies` are organization-level allow/deny: `provider.use`, `tool.use`, `mcp.use`, `plugin.use` …",
                  "The `env_secrets` flag (opt-in) stores secrets write-only and scrubs them from tool output",
                ],
              },
              {
                id: "flags",
                title: "Experimental flags",
                lead: "Turn on early features via experimental or env vars",
                lines: [
                  "`experimental.<flag>: true`, or `OPENCODE_FLAGS=full_codemode,todo`",
                  "Must be named explicitly: `todo`, `codemode_wait`, `env_secrets`, `model_speeds`, `idle_compaction`",
                  "`experimental.all_flags: true` turns on the rest; `-flag` turns one off",
                ],
              },
            ],
          },
          {
            title: "Customize and troubleshoot",
            topics: [
              {
                id: "config",
                title: "Config files and hot reload",
                lead: "One project file, one global file — changes apply live",
                lines: [
                  "Project: `.opencode/opencode.jsonc`; global: `~/.config/opencode/opencode.jsonc`",
                  "Supports comments, trailing commas and `{env:VAR}` / `{file:path}`; saving hot-reloads with no restart",
                  "`opencode debug config` lists effective entries; `opencode debug agents` lists every agent",
                  "For every option and recipe see the Configuration Handbook",
                ],
              },
              {
                id: "extend",
                title: "MCP and plugins",
                lead: "External tools via MCP, in-process extensions via plugins",
                lines: [
                  "MCP: `mcp.servers` takes `local` (`command`) or `remote` (`url`); `/mcps` shows status",
                  "Plugins: auto-discovered under `.opencode/plugin/`, or add npm packages / local paths to `plugins`; `-name` removes one",
                  "In a terminal: `opencode mcp list`, `opencode plugin list`",
                ],
              },
              {
                id: "sessions",
                title: "Sessions, undo and worktrees",
                lead: "Fork, revert and isolate changes",
                lines: [
                  "`/new` new session, `/sessions` switch, `/fork` fork from here, `/rename` rename",
                  "`/undo` / `/redo` revert and restore; `/diff` shows changes",
                  "`/worktrees` manages isolated workspaces; `opencode run --worktree` runs in a new worktree",
                  "`opencode session list` / `opencode session export` manage sessions",
                ],
              },
              {
                id: "troubleshoot",
                title: "Troubleshooting order",
                lead: "Check logs and debug commands first, then match the symptom in the Troubleshooting chapter",
                lines: [
                  "Logs live in `<data>/log/` (default `opencode-local.log`); `opencode debug paths` shows every path, `--print-logs` or `OPENCODE_LOG_LEVEL=DEBUG` shows more",
                  "Config / agent not taking effect: run `opencode debug config` / `opencode debug agents`; remember permission rules are last-match-wins",
                  "Service unreachable: `opencode service status`; 401 needs `OPENCODE_PASSWORD` or `opencode service set password`",
                  "Match symptoms to causes and fixes: the Reference Troubleshooting chapter covers startup, config, models, permissions, compaction, sessions, MCP, API and upgrades",
                ],
              },
            ],
          },
        ],
      },
      scenarios: {
        note: (n) => `Click to open the matching chapter in this page · ${n} questions total`,
        more: (n) => `Show all ${n} questions ↓`,
        less: "Collapse questions ↑",
      },
    },
  }


  const EMPTY_LOCALE = { chapters: [], modules: [], continueLinks: {}, title: "", description: "" }
  let docDataAll = { defaultLocale: "zh", locales: {} }
  const dataEl = doc.getElementById("doc-data")
  if (dataEl) {
    try {
      const parsed = JSON.parse(dataEl.textContent || "{}")
      if (parsed && parsed.locales) docDataAll = parsed
      else if (parsed) docDataAll = { defaultLocale: "zh", locales: { zh: parsed } }
    } catch {
      docDataAll = { defaultLocale: "zh", locales: {} }
    }
  }
  const DEFAULT_LANG = docDataAll.locales?.[docDataAll.defaultLocale]
    ? docDataAll.defaultLocale
    : Object.keys(docDataAll.locales || {})[0] || "zh"
  const localeDataOf = (code) => docDataAll.locales?.[code] || docDataAll.locales?.[DEFAULT_LANG] || EMPTY_LOCALE
  const readStoredLang = () => {
    try {
      const saved = localStorage.getItem(LANG_KEY)
      if (saved && I18N[saved]) return saved
    } catch {
      /* ignore */
    }
    return DEFAULT_LANG
  }
  let lang = readStoredLang()
  let docData = localeDataOf(lang)
  let chapterBySlug = new Map()
  let moduleById = new Map()
  const rebuildDataIndex = () => {
    chapterBySlug = new Map((docData.chapters ?? []).map((chapter) => [chapter.slug, chapter]))
    moduleById = new Map((docData.modules ?? []).map((item) => [item.id, item]))
  }
  rebuildDataIndex()

  // ── SPA router state + per-view scroll position memory ───────────────────
  const views = $$(".spa-view")
  const viewBy = (kind, module) =>
    views.find((view) => view.dataset.view === kind && (kind !== "module" || view.dataset.module === module))
  const visibleViews = () => views.filter((view) => !view.hidden)
  const splitBar = doc.getElementById("split-bar")
  const progress = doc.getElementById("reading-progress")
  const backToTop = doc.getElementById("back-to-top")
  const searchInput = doc.getElementById("chapter-search")
  let pageKind = "hub"
  let moduleId = ""
  let activeView = null
  let currentRoute = { view: null, moduleId: "", anchor: "" }
  let lastAppliedHash = null
  let lastSavedScroll = -1
  try {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual"
  } catch {
    /* ignore */
  }
  const scrollKeyOf = (view) => SCROLL_PREFIX + (view?.dataset.scroll || "hub")
  const readScroll = (view) => {
    if (!view) return 0
    try {
      return Number(sessionStorage.getItem(scrollKeyOf(view)) || 0)
    } catch {
      return 0
    }
  }
  const writeScroll = (view, y) => {
    if (!view) return
    try {
      sessionStorage.setItem(scrollKeyOf(view), String(Math.round(y)))
    } catch {
      /* ignore */
    }
  }

  const routeHref = (route) => {
    const anchor = route.anchor ? "/" + route.anchor : ""
    if (route.view === "split") return ROUTE_SPLIT
    if (route.view === "demo") return "#/demo" + anchor
    if (route.view === "cheatsheet") return "#/cheatsheet" + anchor
    if (route.view === "module") return "#/m/" + route.moduleId + anchor
    return "#/hub" + anchor
  }

  const parseRoute = (hash) => {
    let raw = (hash || "").replace(/^#/, "")
    try {
      raw = decodeURIComponent(raw)
    } catch {
      /* ignore */
    }
    raw = raw.replace(/\/+$/, "")
    if (!raw || raw === "hub") return { view: "hub", moduleId: "", anchor: "" }
    if (raw.startsWith("/")) {
      const parts = raw.slice(1).split("/")
      if (parts[0] === "split") return { view: "split", moduleId: "", anchor: "" }
      if (parts[0] === "hub") return { view: "hub", moduleId: "", anchor: parts.slice(1).join("/") || "" }
      if (parts[0] === "demo") return { view: "demo", moduleId: "", anchor: parts.slice(1).join("/") || "" }
      if (parts[0] === "cheatsheet")
        return { view: "cheatsheet", moduleId: "", anchor: parts.slice(1).join("/") || "" }
      if (parts[0] === "m" && parts[1])
        return { view: "module", moduleId: parts[1], anchor: parts.slice(2).join("/") || "" }
      return { view: "hub", moduleId: "", anchor: "" }
    }
    // Legacy plain anchors (#ch-…, #h-…, #widget-…, #modules, #chapters …) map to the view that owns the element.
    if (raw === "top" || raw === "module-top" || raw === "chapters-top") return { view: "hub", moduleId: "", anchor: "" }
    const el = doc.getElementById(raw)
    const owner = el?.closest?.(".spa-view")
    if (owner) {
      if (owner.dataset.view === "module")
        return { view: "module", moduleId: owner.dataset.module || "", anchor: raw }
      return { view: owner.dataset.view, moduleId: "", anchor: raw }
    }
    return { view: "hub", moduleId: "", anchor: "" }
  }

  // ── "继续看" links (many-to-many, resolved by build.mjs) ──────────────────
  const continueHtml = (sourceId) => {
    const entry = docData.continueLinks?.[sourceId]
    if (!entry || !entry.links?.length) return ""
    const t = I18N[lang].continue
    const chips = entry.links
      .map(
        (link) =>
          `<a class="continue-link" href="${esc(link.href)}" title="${esc(t.title(link.chapterNum, link.chapterTitle))}">` +
          `<span class="cl-num">${esc(link.chapterNum)}</span>` +
          `<span class="cl-text">${esc(link.label)}</span>` +
          `<span class="cl-arrow" aria-hidden="true">→</span>` +
          `</a>`,
      )
      .join("")
    return (
      `<div class="continue" data-continue="${esc(sourceId)}">` +
      `<span class="continue-label">${esc(t.label)}</span>` +
      `<div class="continue-links">${chips}</div>` +
      `</div>`
    )
  }

  // ── theme ────────────────────────────────────────────────────────────────
  const storedTheme = (() => {
    try {
      return localStorage.getItem(THEME_KEY)
    } catch {
      return null
    }
  })()
  const initialTheme =
    storedTheme === "dark" || storedTheme === "light"
      ? storedTheme
      : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
  html.setAttribute("data-theme", initialTheme)
  const themeBtn = doc.getElementById("theme-toggle")
  const syncThemeBtn = () => {
    if (!themeBtn) return
    const dark = html.getAttribute("data-theme") === "dark"
    const t = I18N[lang].chrome
    themeBtn.textContent = dark ? "☀" : "◐"
    themeBtn.setAttribute("aria-label", dark ? t["theme.toLight"] : t["theme.toDark"])
    themeBtn.setAttribute("title", t["theme.toggleTitle"])
  }
  syncThemeBtn()
  const toggleTheme = () => {
    const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark"
    html.setAttribute("data-theme", next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      /* ignore */
    }
    syncThemeBtn()
  }
  themeBtn?.addEventListener("click", toggleTheme)
  doc.getElementById("print-btn")?.addEventListener("click", () => window.print())

  // ── copy code buttons ────────────────────────────────────────────────────
  const copyText = async (text) => {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        /* fall through */
      }
    }
    const area = doc.createElement("textarea")
    area.value = text
    area.setAttribute("readonly", "")
    area.style.position = "fixed"
    area.style.top = "-1000px"
    area.style.opacity = "0"
    doc.body.appendChild(area)
    area.select()
    let ok = false
    try {
      ok = doc.execCommand("copy")
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
  doc.addEventListener("click", async (event) => {
    const button = event.target.closest?.("[data-copy]")
    if (!button) return
    const block = button.closest(".code-block")
    const code = block?.querySelector("code")
    if (!code) return
    const original = button.textContent
    const ok = await copyText(code.textContent ?? "")
    button.textContent = ok ? I18N[lang].copy.done : I18N[lang].copy.failed
    button.classList.toggle("copied", ok)
    window.setTimeout(() => {
      button.textContent = original
      button.classList.remove("copied")
    }, 1600)
  })

  // ── copy section deep link buttons ───────────────────────────────────────
  doc.addEventListener("click", async (event) => {
    const button = event.target.closest?.("[data-copy-anchor]")
    if (!button) return
    const href = button.closest(".doc-section-title")?.querySelector("a.anchor")?.getAttribute("href")
    if (!href) return
    const url = window.location.href.split("#")[0] + href
    const original = button.textContent
    const oldTitle = button.getAttribute("title") || ""
    const ok = await copyText(url)
    button.textContent = ok ? "✓" : "✕"
    button.classList.toggle("copied", ok)
    button.setAttribute("title", ok ? I18N[lang].copy.done : I18N[lang].copy.failed)
    window.setTimeout(() => {
      button.textContent = original
      button.classList.remove("copied")
      button.setAttribute("title", oldTitle)
    }, 1600)
  })

  // ── search / filter state (scoped to the active view) ────────────────────
  let levelButtons = $$("[data-level-filter]")
  const topnavLinks = $$(".topnav a[data-nav]")
  let activeLevel = "all"
  let searchQuery = ""
  let searchScrolled = false

  const chapterSearchText = (slug) => {
    const chapter = chapterBySlug.get(slug)
    if (!chapter) return slug
    return [
      chapter.num,
      chapter.moduleTitle,
      chapter.title,
      chapter.summary,
      chapter.level,
      ...(chapter.tags ?? []),
      ...(chapter.questions ?? []),
      ...(chapter.toc ?? []).map((item) => item.text),
    ]
      .join(" ")
      .toLowerCase()
  }
  const moduleSearchText = (id) => moduleById.get(id)?.searchText ?? id

  const applyFilters = () => {
    if (!activeView || pageKind === "split") return 0
    let visible = 0
    const isModule = pageKind === "module"
    const isHub = pageKind === "hub"
    const items = isModule ? $$("[data-chapter-doc]", activeView) : $$("[data-card]", activeView)
    for (const el of items) {
      const key = isModule ? el.dataset.chapterDoc : el.dataset.card
      const levelOk = activeLevel === "all" || !el.dataset.level || el.dataset.level === activeLevel
      const queryOk =
        !searchQuery ||
        (pageKind === "cheatsheet"
          ? (el.dataset.search || "").includes(searchQuery)
          : (isHub ? moduleSearchText(key) : chapterSearchText(key)).includes(searchQuery))
      const show = levelOk && queryOk
      el.classList.toggle("hidden-by-filter", !show)
      if (show) visible++
    }
    const localToc = $$("[data-toc-chapter]", activeView)
    for (const link of localToc) {
      const levelOk = activeLevel === "all" || link.dataset.level === activeLevel
      const queryOk = !searchQuery || chapterSearchText(link.dataset.tocChapter).includes(searchQuery)
      link.classList.toggle("hidden-by-filter", !(levelOk && queryOk))
    }
    const empty = $(".search-empty", activeView)
    if (empty) empty.hidden = visible > 0
    return visible
  }

  const setLevelFilter = (level, view = activeView) => {
    activeLevel = level
    if (!view) return
    for (const button of $$("[data-level-filter]", view)) {
      button.classList.toggle("active", button.dataset.levelFilter === level)
    }
  }
  doc.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-level-filter]")
    if (!button) return
    const view = button.closest(".spa-view")
    if (!view || view !== activeView || pageKind === "split") return
    setLevelFilter(button.dataset.levelFilter || "all", view)
    applyFilters()
  })

  const resetFilters = () => {
    if (searchInput) searchInput.value = ""
    searchQuery = ""
    searchScrolled = false
    activeLevel = "all"
    for (const el of $$(".hidden-by-filter")) el.classList.remove("hidden-by-filter")
    for (const button of levelButtons) button.classList.toggle("active", button.dataset.levelFilter === "all")
    for (const empty of $$(".search-empty")) empty.hidden = true
  }
  const clearFilters = () => {
    resetFilters()
    applyFilters()
  }

  let syncActiveToc = () => {}
  syncActiveToc = () => {
    if (pageKind !== "module" && pageKind !== "split") return
    const view = pageKind === "split" ? viewBy("module", "context") : activeView
    if (!view) return
    const docs = $$("[data-chapter-doc]", view)
    const links = $$("[data-toc-chapter]", view)
    if (docs.length === 0) return
    let current = null
    for (const chapter of docs) {
      if (chapter.classList.contains("hidden-by-filter")) continue
      if (chapter.getBoundingClientRect().top <= 200) current = chapter
      else {
        if (!current) current = chapter
        break
      }
    }
    for (const link of links) {
      link.classList.toggle("active", Boolean(current) && link.dataset.tocChapter === current?.dataset.chapterDoc)
    }
  }

  const revealId = (id, smooth) => {
    if (!id || id === "top" || id.endsWith("-top")) {
      if (pageKind === "split") {
        viewBy("module", "context")?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "instant" })
      } else {
        window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "instant" })
      }
      return true
    }
    const target = doc.getElementById(id)
    if (!target) return false
    if (target.closest?.(".hidden-by-filter")) clearFilters()
    let node = target
    while (node && node !== doc.body) {
      if (node.tagName === "DETAILS") node.open = true
      node = node.parentElement
    }
    window.requestAnimationFrame(() => {
      // Long jumps are instant: smooth scrolling across tens of thousands of pixels is slow and can be interrupted.
      const distance = Math.abs(target.getBoundingClientRect().top)
      const behavior = smooth && distance <= window.innerHeight * 2.5 ? "smooth" : "instant"
      target.scrollIntoView({ behavior, block: "start" })
    })
    return true
  }

  const revealInSplitPane = (scrollKey, anchor, smooth) => {
    const view = views.find((item) => item.dataset.scroll === scrollKey)
    if (!view) return
    if (!anchor) {
      view.scrollTo({ top: 0, behavior: smooth ? "smooth" : "instant" })
      return
    }
    if (view.contains(doc.getElementById(anchor))) revealId(anchor, smooth)
  }

  const updateScrollChrome = () => {
    if (pageKind === "split") {
      if (progress) progress.style.width = "0%"
      backToTop?.classList.remove("visible")
      return
    }
    const scrollTop = window.scrollY || html.scrollTop
    const max = html.scrollHeight - window.innerHeight
    const ratio = max > 0 ? Math.min(1, Math.max(0, scrollTop / max)) : 0
    if (progress) progress.style.width = (ratio * 100).toFixed(2) + "%"
    backToTop?.classList.toggle("visible", scrollTop > 640)
  }

  const saveWindowScroll = () => {
    if (pageKind === "split" || !activeView) return
    const y = Math.round(window.scrollY || html.scrollTop || 0)
    if (y === lastSavedScroll) return
    lastSavedScroll = y
    writeScroll(activeView, y)
  }

  let scrollTicking = false
  const onWindowScroll = () => {
    if (scrollTicking) return
    scrollTicking = true
    window.requestAnimationFrame(() => {
      scrollTicking = false
      updateScrollChrome()
      saveWindowScroll()
      syncActiveToc()
    })
  }
  window.addEventListener("scroll", onWindowScroll, { passive: true })
  doc.addEventListener(
    "scroll",
    (event) => {
      const target = event.target
      if (pageKind !== "split" || !(target instanceof Element) || !target.classList.contains("spa-view")) return
      writeScroll(target, target.scrollTop)
      syncActiveToc()
    },
    true,
  )
  backToTop?.addEventListener("click", () => {
    if (pageKind === "split") viewBy("module", "context")?.scrollTo({ top: 0, behavior: "smooth" })
    else window.scrollTo({ top: 0, behavior: "smooth" })
  })

  const updateViewChrome = () => {
    const navKey =
      pageKind === "hub"
        ? currentRoute.anchor === "modules"
          ? "modules"
          : "hub"
        : pageKind === "cheatsheet"
          ? "cheatsheet"
          : pageKind === "demo" || pageKind === "split"
            ? "demo"
            : "modules"
    for (const link of topnavLinks) {
      const active = link.dataset.nav === navKey
      link.classList.toggle("active", active)
      if (active) link.setAttribute("aria-current", "page")
      else link.removeAttribute("aria-current")
    }
    if (searchInput) {
      const searchText = I18N[lang].search
      searchInput.disabled = pageKind === "split"
      searchInput.placeholder =
        pageKind === "split"
          ? searchText.split
          : pageKind === "hub"
            ? searchText.hub
            : pageKind === "cheatsheet"
              ? searchText.cheatsheet
              : searchText.module
      if (pageKind === "split") searchInput.blur()
    }
    if (splitBar) splitBar.setAttribute("aria-hidden", pageKind === "split" ? "false" : "true")
  }

  const applyRoute = (inputRoute, options = {}) => {
    let route = inputRoute
    const smooth = options.smooth === true
    const historyNav = options.historyNav === true
    const prev = currentRoute
    const same = prev.view === route.view && (route.view !== "module" || prev.moduleId === route.moduleId)
    if (same) {
      currentRoute = route
      updateViewChrome()
      if (route.view === "split") return
      if (route.anchor) {
        revealId(route.anchor, smooth)
      } else if (historyNav) {
        // Restore the scroll position stored on this history entry (browser back/forward within one view).
        if (typeof options.entryScroll === "number")
          window.scrollTo({ top: options.entryScroll, left: 0, behavior: "instant" })
      } else {
        window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "instant" })
      }
      return
    }
    // Persist the outgoing view's scroll position before hiding it.
    if (prev.view === "split") {
      for (const view of visibleViews()) writeScroll(view, view.scrollTop)
    } else if (activeView) {
      writeScroll(activeView, window.scrollY || html.scrollTop || 0)
    }

    pageKind = route.view
    moduleId = route.view === "module" ? route.moduleId : route.view === "split" ? "context" : ""
    let nextViews = []
    if (route.view === "split") {
      nextViews = [viewBy("demo"), viewBy("module", "context")].filter(Boolean)
    } else if (route.view === "module") {
      nextViews = [viewBy("module", route.moduleId)].filter(Boolean)
    } else {
      nextViews = [viewBy(route.view)].filter(Boolean)
    }
    if (nextViews.length === 0) {
      route = { view: "hub", moduleId: "", anchor: "" }
      pageKind = "hub"
      moduleId = ""
      nextViews = [viewBy("hub")].filter(Boolean)
      const fallbackHref = routeHref(route)
      if (window.location.hash && window.location.hash !== fallbackHref) {
        try {
          history.replaceState(null, "", fallbackHref)
        } catch {
          /* ignore */
        }
        lastAppliedHash = fallbackHref
      }
    }
    currentRoute = route
    for (const view of views) view.hidden = !nextViews.includes(view)
    if (route.view === "split") for (const view of nextViews) view.hidden = false
    activeView = nextViews[0] || null
    doc.body.dataset.page = route.view
    if (route.view === "module") doc.body.dataset.module = route.moduleId
    else delete doc.body.dataset.module
    resetFilters()
    updateViewChrome()

    if (route.view === "split") {
      for (const view of nextViews) {
        const y = readScroll(view)
        view.scrollTop = y
        lastSavedScroll = y
      }
      window.requestAnimationFrame(() => {
        for (const view of nextViews) view.scrollTop = readScroll(view)
        syncActiveToc()
      })
      return
    }
    const view = activeView
    const saved = readScroll(view)
    if (route.anchor) {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" })
      window.requestAnimationFrame(() => revealId(route.anchor, false))
    } else {
      window.scrollTo({ top: saved, left: 0, behavior: "instant" })
      lastSavedScroll = saved
      window.requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - saved) > 4) window.scrollTo({ top: saved, left: 0, behavior: "instant" })
        lastSavedScroll = Math.round(window.scrollY || html.scrollTop || 0)
        updateScrollChrome()
        syncActiveToc()
      })
    }
  }

  const navigateHref = (href, options = {}) => {
    const route = parseRoute(href)
    const canonical = routeHref(route)
    lastAppliedHash = canonical
    if (options.push !== false && window.location.hash !== canonical) {
      try {
        if (pageKind !== "split") {
          // Keep the outgoing entry's reading position so Back can return to it.
          const entryState = history.state && typeof history.state === "object" ? history.state : {}
          history.replaceState({ ...entryState, scroll: Math.round(window.scrollY || html.scrollTop || 0) }, "")
        }
        history.pushState(null, "", canonical)
      } catch {
        window.location.hash = canonical
      }
    }
    applyRoute(route, { smooth: options.smooth === true })
  }

  // ── link interception (all in-page, no new documents/windows) ────────────
  doc.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    const anchor = event.target.closest?.('a[href^="#"]')
    if (!anchor) return
    if (anchor.target && anchor.target !== "_self") return
    const href = anchor.getAttribute("href")
    if (!href || href === "#") return
    event.preventDefault()
    if (doc.body.dataset.page === "split") {
      const route = parseRoute(href)
      if (route.view === "split") return
      if (route.view === "demo") {
        revealInSplitPane("demo", route.anchor, false)
        return
      }
      if (route.view === "module" && route.moduleId === "context") {
        revealInSplitPane("module-context", route.anchor, false)
        return
      }
    }
    navigateHref(href, { smooth: true, push: true })
  })
  const syncFromLocation = () => {
    const hash = window.location.hash
    if (hash === lastAppliedHash) return
    lastAppliedHash = hash
    applyRoute(parseRoute(hash), { smooth: false, historyNav: true })
  }
  window.addEventListener("hashchange", syncFromLocation)
  window.addEventListener("popstate", (event) => {
    const hash = window.location.hash
    if (hash === lastAppliedHash) return
    lastAppliedHash = hash
    const state = event.state
    applyRoute(parseRoute(hash), {
      smooth: false,
      historyNav: true,
      entryScroll: state && typeof state.scroll === "number" ? state.scroll : null,
    })
  })

  // ── search UI ────────────────────────────────────────────────────────────
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      if (pageKind === "split") return
      searchQuery = searchInput.value.trim().toLowerCase()
      const visible = applyFilters()
      if (searchQuery && !searchScrolled && activeView) {
        const explorer =
          pageKind === "demo"
            ? $("#chapters", activeView)
            : pageKind === "hub"
              ? $("#modules", activeView)
              : $(".chapters-hero", activeView)
        if (explorer) {
          const top = explorer.getBoundingClientRect().top
          if (top > window.innerHeight * 0.65) {
            explorer.scrollIntoView({ behavior: "smooth", block: "start" })
            searchScrolled = true
          }
        }
      }
      if (!searchQuery) searchScrolled = false
      void visible
    })
    searchInput.addEventListener("keydown", (event) => {
      if (pageKind === "split") return
      if (event.key === "Escape") {
        searchInput.value = ""
        searchQuery = ""
        searchScrolled = false
        applyFilters()
        searchInput.blur()
        return
      }
      if (event.key === "Enter") {
        event.preventDefault()
        if (!activeView) return
        if (pageKind === "module") {
          const first = $$("[data-chapter-doc]", activeView).find((el) => !el.classList.contains("hidden-by-filter"))
          if (first) navigateHref("#/m/" + moduleId + "/" + first.id, { smooth: true, push: true })
        } else {
          const first = $$("[data-card]", activeView).find((card) => !card.classList.contains("hidden-by-filter"))
          if (!first) return
          if (first.tagName === "A") first.click()
          else first.scrollIntoView({ behavior: "smooth", block: "center" })
        }
      }
    })
    searchInput.addEventListener("blur", () => {
      searchScrolled = false
    })
  }
  window.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return
    const tag = doc.activeElement?.tagName?.toLowerCase()
    if (tag === "input" || tag === "textarea" || tag === "select" || doc.activeElement?.isContentEditable) return
    if (searchInput && !searchInput.disabled && searchInput.offsetParent !== null) {
      event.preventDefault()
      searchInput.focus()
      searchInput.select()
    }
  })

  // ── global search (full-text across all chapters, indexed from the live DOM) ─
  const gsOverlay = doc.getElementById("global-search")
  const gsInput = doc.getElementById("gsearch-input")
  const gsResults = doc.getElementById("gsearch-results")
  const gsStatus = doc.getElementById("gsearch-status")
  const gsOpenBtn = doc.getElementById("global-search-open")
  const gsCloseBtn = doc.getElementById("gsearch-close")
  const GS_LIMIT = 40
  let gsIndexCache = new Map()
  let gsItems = []
  let gsActiveIndex = -1
  let gsLastFocus = null
  const gsClean = (value) => String(value ?? "").replace(/\s+/g, " ").trim()
  const gsEscapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const gsCount = (haystack, needle) => {
    if (!needle) return 0
    let count = 0
    let pos = 0
    while ((pos = haystack.indexOf(needle, pos)) !== -1) {
      count++
      pos += needle.length
    }
    return count
  }
  const gsBuildIndex = () => {
    const cached = gsIndexCache.get(lang)
    if (cached) return cached
    const entries = []
    let order = 0
    for (const module of docData.modules ?? []) {
      const view = viewBy("module", module.id)
      if (!view) continue
      for (const chapterEl of $$("[data-chapter-doc]", view)) {
        const slug = chapterEl.dataset.chapterDoc
        const chapter = chapterBySlug.get(slug)
        if (!chapter) continue
        const summary = gsClean($(".chapter-desc", chapterEl)?.textContent)
        const questions = $$(".chapter-questions-box li", chapterEl)
          .map((li) => gsClean(li.textContent))
          .join(" ")
        const tags = $$(".chapter-tags span", chapterEl)
          .map((span) => gsClean(span.textContent))
          .join(" ")
        const chapterTitle = gsClean(chapter.title || chapterEl.querySelector(".chapter-doc-title")?.textContent)
        const chapterText = gsClean([summary, questions, tags].join(" "))
        entries.push({
          kind: "chapter",
          order: order++,
          moduleId: module.id,
          moduleNum: module.num,
          moduleTitle: module.title,
          slug,
          chapterNum: chapter.num,
          chapterTitle,
          anchor: `ch-${slug}`,
          title: chapterTitle,
          href: `#/m/${module.id}/ch-${slug}`,
          text: chapterText,
          lowerTitle: chapterTitle.toLowerCase(),
          lowerText: chapterText.toLowerCase(),
        })
        for (const section of $$(".doc-section", chapterEl)) {
          const id = section.id
          if (!id) continue
          const sectionTitle = gsClean(
            section.querySelector(".doc-section-title .sec-title")?.textContent ||
              section.querySelector(".doc-section-title")?.textContent,
          )
          const bodyText = gsClean(section.querySelector(".section-body")?.textContent)
          entries.push({
            kind: "section",
            order: order++,
            moduleId: module.id,
            moduleNum: module.num,
            moduleTitle: module.title,
            slug,
            chapterNum: chapter.num,
            chapterTitle,
            anchor: id,
            title: sectionTitle,
            href: `#/m/${module.id}/${id}`,
            text: bodyText,
            lowerTitle: sectionTitle.toLowerCase(),
            lowerText: bodyText.toLowerCase(),
          })
        }
      }
    }
    gsIndexCache.set(lang, entries)
    return entries
  }
  const gsHighlight = (text, tokens) => {
    const escaped = esc(text)
    if (!tokens.length) return escaped
    const pattern = tokens
      .slice()
      .sort((a, b) => b.length - a.length)
      .map((token) => gsEscapeRe(esc(token)))
      .filter(Boolean)
      .join("|")
    if (!pattern) return escaped
    try {
      return escaped.replace(new RegExp(`(${pattern})`, "gi"), "<mark>$1</mark>")
    } catch {
      return escaped
    }
  }
  const gsSnippet = (text, tokens) => {
    if (!text) return ""
    const lower = text.toLowerCase()
    let pos = -1
    for (const token of tokens) {
      const hit = lower.indexOf(token)
      if (hit !== -1 && (pos === -1 || hit < pos)) pos = hit
    }
    if (pos === -1) {
      const slice = text.slice(0, 150)
      return gsHighlight(slice, tokens) + (text.length > slice.length ? "…" : "")
    }
    const start = Math.max(0, pos - 48)
    const end = Math.min(text.length, pos + 126)
    const slice = text.slice(start, end)
    return (start > 0 ? "…" : "") + gsHighlight(slice, tokens) + (end < text.length ? "…" : "")
  }
  const gsSearch = (rawQuery) => {
    const query = rawQuery.trim().toLowerCase()
    if (!query) return { results: [], tokens: [] }
    const tokens = query.split(/\s+/).filter(Boolean)
    const scored = []
    for (const entry of gsBuildIndex()) {
      let score = 0
      let matched = true
      for (const token of tokens) {
        const titleHits = gsCount(entry.lowerTitle, token)
        const bodyHits = gsCount(entry.lowerText, token)
        if (titleHits === 0 && bodyHits === 0) {
          matched = false
          break
        }
        score += titleHits * 80 + Math.min(bodyHits, 24) * 4 + Math.min(token.length, 12) * 2
      }
      if (!matched) continue
      if (entry.kind === "chapter") score -= 6
      scored.push({ entry, score })
    }
    scored.sort((a, b) => b.score - a.score || a.entry.order - b.entry.order)
    return { results: scored, tokens }
  }
  const gsSetActive = (index) => {
    if (!gsItems.length) {
      gsActiveIndex = -1
      return
    }
    const next = Math.max(0, Math.min(gsItems.length - 1, index))
    gsActiveIndex = next
    for (const item of $$("[data-gsearch-idx]", gsResults)) {
      const active = Number(item.dataset.gsearchIdx) === next
      item.classList.toggle("active", active)
      item.setAttribute("aria-selected", active ? "true" : "false")
      if (active) {
        item.scrollIntoView({ block: "nearest" })
        gsInput?.setAttribute("aria-activedescendant", item.id)
      }
    }
  }
  const gsRender = () => {
    if (!gsResults || !gsStatus || !gsInput) return
    const T = I18N[lang].gsearch
    const raw = gsInput.value
    const query = raw.trim()
    const entries = gsBuildIndex()
    const sectionCount = entries.reduce((sum, entry) => sum + (entry.kind === "section" ? 1 : 0), 0)
    const chapterCount = (docData.chapters ?? []).length
    if (!query) {
      gsItems = []
      gsActiveIndex = -1
      gsInput.removeAttribute("aria-activedescendant")
      gsStatus.textContent = T.idleTitle
      gsResults.innerHTML =
        `<div class="gsearch-empty">` +
        `<p>${esc(T.idleText(chapterCount, sectionCount))}</p>` +
        `<div class="gsearch-examples">` +
        T.hintExamples.map(
          (example) =>
            `<button type="button" class="gsearch-example" data-gsearch-example="${esc(example)}">${esc(example)}</button>`,
        ).join("") +
        `</div></div>`
      gsInput.setAttribute("aria-expanded", "true")
      return
    }
    const { results, tokens } = gsSearch(query)
    const shown = results.slice(0, GS_LIMIT).map((item) => item.entry)
    gsItems = shown
    gsActiveIndex = shown.length ? 0 : -1
    gsStatus.textContent = results.length
      ? results.length > shown.length
        ? T.countTruncated(shown.length, results.length)
        : T.count(results.length)
      : T.empty
    if (!shown.length) {
      gsInput.removeAttribute("aria-activedescendant")
      gsResults.innerHTML = `<div class="gsearch-empty"><p>${esc(T.empty)}</p></div>`
      return
    }
    gsResults.innerHTML = shown
      .map((entry, index) => {
        const crumb =
          `<span class="gs-mod">${esc(entry.moduleNum)} · ${esc(entry.moduleTitle)}</span>` +
          `<span class="gs-sep" aria-hidden="true">/</span>` +
          `<span class="gs-chapter">${esc(T.chapterLabel(entry.chapterNum, entry.chapterTitle))}</span>`
        const title = entry.kind === "chapter" ? T.overview : entry.title || T.overview
        return (
          `<button type="button" class="gsearch-item${index === 0 ? " active" : ""}" role="option"` +
          ` id="gsearch-item-${index}" data-gsearch-idx="${index}" data-gsearch-href="${esc(entry.href)}"` +
          ` aria-selected="${index === 0 ? "true" : "false"}">` +
          `<span class="gsearch-crumb">${crumb}</span>` +
          `<span class="gsearch-title">${gsHighlight(title, tokens)}</span>` +
          `<span class="gsearch-snippet">${gsSnippet(entry.text, tokens)}</span>` +
          `</button>`
        )
      })
      .join("")
    gsInput.setAttribute("aria-activedescendant", "gsearch-item-0")
    gsInput.setAttribute("aria-expanded", "true")
  }
  const gsOpen = () => {
    if (!gsOverlay) return
    gsLastFocus = doc.activeElement
    gsOverlay.hidden = false
    html.classList.add("gsearch-open")
    gsRender()
    gsInput?.focus()
    gsInput?.select()
  }
  const gsClose = () => {
    if (!gsOverlay || gsOverlay.hidden) return
    gsOverlay.hidden = true
    html.classList.remove("gsearch-open")
    gsInput?.removeAttribute("aria-activedescendant")
    if (gsLastFocus && typeof gsLastFocus.focus === "function") gsLastFocus.focus()
  }
  const gsGo = (href) => {
    if (!href) return
    gsClose()
    navigateHref(href, { smooth: false, push: true })
  }
  if (gsInput) {
    gsInput.setAttribute("role", "combobox")
    gsInput.setAttribute("aria-controls", "gsearch-results")
    gsInput.setAttribute("aria-autocomplete", "list")
    gsInput.setAttribute("aria-expanded", "false")
    gsInput.addEventListener("input", () => {
      gsActiveIndex = -1
      gsRender()
    })
    gsInput.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault()
        gsSetActive(gsActiveIndex < 0 ? 0 : gsActiveIndex + 1)
      } else if (event.key === "ArrowUp") {
        event.preventDefault()
        gsSetActive(gsActiveIndex <= 0 ? 0 : gsActiveIndex - 1)
      } else if (event.key === "Enter") {
        event.preventDefault()
        if (gsItems[gsActiveIndex]) gsGo(gsItems[gsActiveIndex].href)
        else if (gsItems.length) gsGo(gsItems[0].href)
      } else if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        gsClose()
      }
    })
  }
  gsOpenBtn?.addEventListener("click", gsOpen)
  gsCloseBtn?.addEventListener("click", gsClose)
  gsOverlay?.addEventListener("mousedown", (event) => {
    if (event.target === gsOverlay) gsClose()
  })
  gsResults?.addEventListener("click", (event) => {
    const example = event.target.closest?.("[data-gsearch-example]")
    if (example) {
      if (gsInput) {
        gsInput.value = example.dataset.gsearchExample || ""
        gsRender()
        gsInput.focus()
        gsInput.setSelectionRange(gsInput.value.length, gsInput.value.length)
      }
      return
    }
    const item = event.target.closest?.("[data-gsearch-href]")
    if (item) gsGo(item.dataset.gsearchHref)
  })
  window.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && (event.key === "k" || event.key === "K")) {
      event.preventDefault()
      if (gsOverlay && !gsOverlay.hidden) {
        gsInput?.focus()
        gsInput?.select()
      } else {
        gsOpen()
      }
      return
    }
    if (event.key === "Escape" && gsOverlay && !gsOverlay.hidden) {
      event.preventDefault()
      gsClose()
    }
  })

  // ── keyboard shortcut help overlay + global shortcuts ───────────────────
  const shortcutOverlay = doc.getElementById("shortcut-help")
  const shortcutOpenBtn = doc.getElementById("shortcut-help-btn")
  const shortcutCloseBtn = doc.getElementById("shortcut-close")
  let shortcutLastFocus = null
  const openShortcuts = () => {
    if (!shortcutOverlay) return
    shortcutLastFocus = doc.activeElement
    shortcutOverlay.hidden = false
    html.classList.add("shortcut-open")
    shortcutCloseBtn?.focus?.()
  }
  const closeShortcuts = () => {
    if (!shortcutOverlay || shortcutOverlay.hidden) return
    shortcutOverlay.hidden = true
    html.classList.remove("shortcut-open")
    if (shortcutLastFocus && typeof shortcutLastFocus.focus === "function") shortcutLastFocus.focus()
  }
  shortcutOpenBtn?.addEventListener("click", openShortcuts)
  shortcutCloseBtn?.addEventListener("click", closeShortcuts)
  shortcutOverlay?.addEventListener("mousedown", (event) => {
    if (event.target === shortcutOverlay) closeShortcuts()
  })
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && shortcutOverlay && !shortcutOverlay.hidden) {
      event.preventDefault()
      closeShortcuts()
      return
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const tag = doc.activeElement?.tagName?.toLowerCase()
    if (tag === "input" || tag === "textarea" || tag === "select" || doc.activeElement?.isContentEditable) return
    const searchOpen = (() => {
      const overlay = doc.getElementById("global-search")
      return Boolean(overlay && !overlay.hidden)
    })()
    if (event.key === "?") {
      event.preventDefault()
      if (shortcutOverlay && !shortcutOverlay.hidden) closeShortcuts()
      else if (!searchOpen) openShortcuts()
      return
    }
    if ((event.key === "t" || event.key === "T") && !searchOpen && !(shortcutOverlay && !shortcutOverlay.hidden)) {
      event.preventDefault()
      toggleTheme()
    }
  })

  // ── keyboard chapter navigation ([ previous / ] next) ──────────────────
  window.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key !== "[" && event.key !== "]") return
    if (pageKind !== "module" || !activeView) return
    const overlay = doc.getElementById("global-search")
    if (overlay && !overlay.hidden) return
    const tag = doc.activeElement?.tagName?.toLowerCase()
    if (tag === "input" || tag === "textarea" || tag === "select" || doc.activeElement?.isContentEditable) return
    const chapters = $$("[data-chapter-doc]", activeView).filter((el) => !el.classList.contains("hidden-by-filter"))
    if (!chapters.length) return
    let current = null
    try {
      const rawParts = decodeURIComponent((location.hash || "").replace(/^#\/?/, "")).split("/")
      const anchorId = rawParts[0] === "m" ? rawParts.slice(2).join("/") : ""
      const anchorEl = anchorId ? doc.getElementById(anchorId) : null
      const chapterEl = anchorEl?.closest?.("[data-chapter-doc]")
      if (chapterEl && chapterEl.closest(".spa-view") === activeView && !chapterEl.classList.contains("hidden-by-filter"))
        current = chapterEl
    } catch {
      /* ignore malformed hash */
    }
    if (!current) {
      current = chapters[0]
      for (const el of chapters) {
        if (el.getBoundingClientRect().top <= 140) current = el
        else break
      }
    }
    const link = current.querySelector(event.key === "[" ? '[data-chapter-nav="prev"]' : '[data-chapter-nav="next"]')
    const href = link?.getAttribute("href")
    if (!href) return
    event.preventDefault()
    navigateHref(href, { smooth: false, push: true })
  })

  // ── split reading controls (delegated: views are re-rendered on language switch)
  doc.addEventListener("click", (event) => {
    if (event.target.closest?.("#side-by-side-btn, #split-from-context")) {
      navigateHref(ROUTE_SPLIT, { push: true })
      return
    }
    if (event.target.closest?.("#exit-split-btn")) navigateHref("#/demo", { push: true })
  })

  // ── card-first chapters: expand / collapse all detail blocks in a chapter ─
  doc.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-details-toggle]")
    if (!button) return
    const chapter = button.closest("[data-chapter-doc]")
    if (!chapter) return
    const details = $$(".section-detail", chapter)
    if (details.length === 0) return
    const shouldOpen = details.some((item) => !item.open)
    for (const item of details) item.open = shouldOpen
    button.textContent = shouldOpen ? button.dataset.collapseLabel : button.dataset.expandLabel
    button.setAttribute("aria-expanded", String(shouldOpen))
  })

  doc.addEventListener(
    "toggle",
    (event) => {
      const detail = event.target
      if (!(detail instanceof Element) || !detail.classList.contains("section-detail")) return
      const chapter = detail.closest("[data-chapter-doc]")
      const button = chapter?.querySelector("[data-details-toggle]")
      if (!button) return
      const allOpen = $$(".section-detail", chapter).every((item) => item.open)
      button.textContent = allOpen ? button.dataset.collapseLabel : button.dataset.expandLabel
      button.setAttribute("aria-expanded", String(allOpen))
    },
    true
  )

  // ── print: open every <details> first ────────────────────────────────────
  let printState = null
  window.addEventListener("beforeprint", () => {
    const all = $$("details")
    printState = all.map((item) => [item, item.open])
    for (const item of all) item.open = true
  })
  window.addEventListener("afterprint", () => {
    if (!printState) return
    for (const [item, open] of printState) item.open = open
    printState = null
  })

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: pipeline
  // ════════════════════════════════════════════════════════════════════════
  const initPipeline = () => {
    const container = $('[data-widget="pipeline"]')
    if (!container) return
    const T = I18N[lang].pipeline
    const PIPELINE = T.stages
    let active = 0
    const render = () => {
      const stage = PIPELINE[active]
      container.innerHTML =
        `<div class="pipeline-steps" role="tablist" aria-label="${esc(T.aria)}">` +
        PIPELINE.map(
          (item, index) =>
            `<button class="pipe-step${index === active ? " active" : ""}" type="button" role="tab" aria-selected="${index === active}" data-stage="${index}">` +
            `<span class="pipe-num">STEP ${index + 1}</span>` +
            `<span class="pipe-label">${esc(item.label)}</span>` +
            `<span class="pipe-tag">${esc(item.tag)}</span>` +
            `</button>`,
        ).join("") +
        `</div>` +
        `<div class="pipeline-detail" role="tabpanel">` +
        `<div class="pd-kicker">${esc(T.stage(active + 1, PIPELINE.length))}</div>` +
        `<h3 class="pd-title">${esc(stage.title)}</h3>` +
        `<p class="pd-one">${esc(stage.one)}</p>` +
        continueHtml("pipeline." + stage.key) +
        `<details class="pd-more"><summary>${esc(T.details)}</summary><ul class="pd-points">${stage.points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul><div class="pd-source">${esc(stage.sources)}</div></details>` +
        `</div>`
      for (const button of $$("[data-stage]", container)) {
        button.addEventListener("click", () => {
          active = Number(button.dataset.stage)
          render()
        })
      }
    }
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: budget calculator
  // ════════════════════════════════════════════════════════════════════════
  const initBudget = () => {
    const container = $('[data-widget="budget"]')
    if (!container) return
    const T = I18N[lang].budget
    container.innerHTML =
      `<div class="calc-grid">` +
      `<div class="calc-controls">` +
      `<label class="field"><span class="field-row"><span>${esc(T.window)}</span><span class="field-val" id="calc-window-val"></span></span>` +
      `<input id="calc-window" type="range" min="64000" max="1048576" step="8000" value="200000"></label>` +
      `<label class="field"><span class="field-row"><span>${esc(T.buffer)}</span><span class="field-val" id="calc-buffer-val"></span></span>` +
      `<select id="calc-buffer"><option value="10">10%</option><option value="15" selected>15%</option><option value="20">20%</option><option value="25">25%</option><option value="30">30%</option></select></label>` +
      `<label class="field"><span class="field-row"><span>${esc(T.output)}</span><span class="field-val" id="calc-output-val"></span></span>` +
      `<input id="calc-output" type="range" min="8000" max="128000" step="4000" value="32000"></label>` +
      `<label class="field"><span class="field-row"><span>${esc(T.used)}</span><span class="field-val" id="calc-used-val"></span></span>` +
      `<input id="calc-used" type="range" min="0" max="200000" step="2000" value="96000"></label>` +
      `</div>` +
      `<div class="calc-results">` +
      `<div class="bar-wrap">` +
      `<div class="bar-title-row"><span class="bar-title">${esc(T.occupancy)}</span><span class="status-pill safe" id="calc-status">${esc(T.safe)}</span></div>` +
      `<div class="budget-bar" id="calc-bar">` +
      `<div class="budget-fill" id="calc-fill"></div>` +
      `<div class="budget-mark precompute" id="calc-mark-precompute"><span class="mark-label" id="calc-mark-precompute-label"></span></div>` +
      `<div class="budget-mark ceiling" id="calc-mark-ceiling"><span class="mark-label" id="calc-mark-ceiling-label"></span></div>` +
      `</div>` +
      `<div class="bar-axis"><span>0</span><span id="calc-axis-mid"></span><span id="calc-axis-max"></span></div>` +
      `</div>` +
      `<div class="calc-stats">` +
      `<div class="stat"><span class="stat-label">${esc(T.statCeiling)}</span><span class="stat-value" id="calc-ceiling"></span></div>` +
      `<div class="stat"><span class="stat-label">${esc(T.statMaxTokens)}</span><span class="stat-value" id="calc-maxtokens"></span></div>` +
      `<div class="stat"><span class="stat-label">${esc(T.statRemaining)}</span><span class="stat-value" id="calc-remaining"></span></div>` +
      `<div class="stat"><span class="stat-label">${esc(T.statSummaryRoom)}</span><span class="stat-value" id="calc-summaryroom"></span></div>` +
      `</div>` +
      `<div class="calc-explain" id="calc-explain"></div>` +
      continueHtml("budget.main") +
      `<details class="calc-more"><summary>${esc(T.details)}</summary><div id="calc-details"></div>` +
      continueHtml("budget.details") +
      `</details>` +
      `</div>` +
      `</div>`

    const windowInput = $("#calc-window", container)
    const bufferSelect = $("#calc-buffer", container)
    const outputInput = $("#calc-output", container)
    const usedInput = $("#calc-used", container)
    const text = (id) => $("#" + id, container)

    const compute = () => {
      const win = Number(windowInput.value)
      const output = Number(outputInput.value)
      const pct = Number(bufferSelect.value)
      usedInput.max = String(win)
      if (Number(usedInput.value) > win) usedInput.value = String(win)
      const used = Number(usedInput.value)

      const bufferTokens = Math.round((win * pct) / 100)
      const defaultReserve = Math.max(Math.floor(win * 0.15), win >= 32000 ? 16000 : 0)
      const reserve = bufferTokens < win ? bufferTokens : defaultReserve
      const ceiling = win - reserve

      const requested = Math.min(output > 0 ? output : 32000, 256000)
      const room = Math.floor(win * 0.99) - used
      const maxTokens = Math.min(requested, Math.max(1024, room))
      const summaryRoom = Math.max(0, win - Math.min(16000, maxTokens))
      const lead = Math.min(60000, Math.floor(Math.max(0, ceiling) / 2))
      const precomputeLine = Math.max(0, ceiling - lead)

      const pctOf = (value) => Math.max(0, Math.min(100, (value / win) * 100))
      const fill = text("calc-fill")
      fill.style.width = pctOf(used).toFixed(2) + "%"
      const reached = used >= ceiling
      fill.classList.toggle("over", reached)
      text("calc-mark-ceiling").style.left = pctOf(ceiling).toFixed(2) + "%"
      text("calc-mark-ceiling-label").textContent = T.markTrigger + fmtK(ceiling)
      text("calc-mark-precompute").style.left = pctOf(precomputeLine).toFixed(2) + "%"
      text("calc-mark-precompute-label").textContent = T.markPrecompute + fmtK(precomputeLine)

      text("calc-window-val").textContent = fmtK(win)
      text("calc-buffer-val").textContent = T.bufferVal(pct, fmtK(reserve))
      text("calc-output-val").textContent = fmtK(output)
      text("calc-used-val").textContent = T.usedVal(fmtK(used), Math.round((used / win) * 100))
      text("calc-axis-mid").textContent = fmtK(win / 2)
      text("calc-axis-max").textContent = fmtK(win)
      text("calc-ceiling").innerHTML = fmt(ceiling) + " <small>tokens</small>"
      text("calc-maxtokens").innerHTML = fmt(maxTokens) + " <small>tokens</small>"
      text("calc-remaining").innerHTML = (ceiling - used >= 0 ? "+" : "") + fmt(ceiling - used) + " <small>tokens</small>"
      text("calc-summaryroom").innerHTML = "~" + fmt(summaryRoom) + " <small>tokens</small>"

      const status = text("calc-status")
      status.classList.remove("safe", "warn", "danger")
      let advice = ""
      if (used >= ceiling) {
        status.classList.add("danger")
        status.textContent = T.danger
        advice = T.adviceDanger(fmt(ceiling))
      } else if (used >= precomputeLine) {
        status.classList.add("warn")
        status.textContent = T.warn
        advice = T.adviceWarn(fmt(ceiling))
      } else {
        status.classList.add("safe")
        status.textContent = T.safe
        advice = T.adviceSafe(fmt(ceiling - used))
      }
      text("calc-explain").innerHTML = advice

      text("calc-details").innerHTML =
        `<div class="formula-line">${T.formulaCeiling(fmt(win), fmt(reserve), fmt(ceiling))}</div>` +
        `<div class="formula-line">${T.formulaMaxTokens(fmt(maxTokens), fmt(summaryRoom))}</div>` +
        `<div class="formula-line overflow-explain">${T.overflow1}</div>` +
        `<div class="formula-line overflow-explain">${T.overflow2}</div>` +
        `<div class="formula-line">${esc(T.shrinkLabel)}` +
        `<span class="step-pill hit">85% → ${fmtK(Math.min(ceiling, Math.floor(used * 0.85)))}</span> ` +
        `<span class="step-pill">70% → ${fmtK(Math.floor(used * 0.7))}</span> ` +
        `<span class="step-pill">50% → ${fmtK(Math.floor(used * 0.5))}</span> ` +
        `<span class="step-pill">35% → ${fmtK(Math.floor(used * 0.35))}</span></div>` +
        `<div class="formula-line muted">${esc(T.muted)}</div>`
    }

    for (const input of [windowInput, bufferSelect, outputInput, usedInput]) {
      input.addEventListener("input", compute)
      input.addEventListener("change", compute)
    }
    compute()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: compaction simulator
  // ════════════════════════════════════════════════════════════════════════
  const initCompaction = () => {
    const container = $('[data-widget="compaction"]')
    if (!container) return
    const T = I18N[lang].compaction
    const WINDOW = 200000
    const CEILING = 170000 // 15% reserve
    const TURN_COST = 15000

    const makeInitial = () => {
      const history = []
      let tokens = 0
      for (let i = 1; i <= 4; i++) {
        history.push({ type: "turn", label: "E" + i, tokens: 18000 })
        tokens += 18000
      }
      return {
        tokens,
        cycleStart: tokens,
        held: "none",
        timer: null,
        checkpoint: null,
        history,
        totalTurns: 4,
        compactionCount: 0,
        cache: "hot",
        logs: [{ kind: "info", text: T.initLog }],
      }
    }
    let sim = makeInitial()
    const precomputeLead = () => Math.min(60000, Math.floor(Math.max(0, CEILING - sim.cycleStart) / 2))
    const precomputeThreshold = () => CEILING - precomputeLead()

    const log = (text, kind = "info") => {
      sim.logs.push({ kind, text })
      if (sim.logs.length > 24) sim.logs = sim.logs.slice(-24)
    }

    container.innerHTML =
      `<div class="sim-controls">` +
      `<button class="btn btn-primary btn-small" type="button" data-sim="send">${esc(T.send)}</button>` +
      `<button class="btn btn-small" type="button" data-sim="manual">${esc(T.manual)}</button>` +
      `<button class="btn btn-small" type="button" data-sim="overflow">${esc(T.overflow)}</button>` +
      `<button class="btn btn-small btn-ghost" type="button" data-sim="reset">${esc(T.reset)}</button>` +
      `</div>` +
      `<div class="sim-status" id="sim-status"></div>` +
      `<details class="sim-help"><summary>${esc(T.helpSummary)}</summary><div class="sim-help-body">` +
      `<p>${T.helpP1}</p>` +
      `<p>${T.helpP2}</p>` +
      `</div>` + continueHtml("compaction.help") + `</details>` +
      `<div class="sim-bar-wrap">` +
      `<div class="sim-history" id="sim-history"></div>` +
      `<div class="budget-bar" id="sim-bar">` +
      `<div class="budget-fill" id="sim-fill"></div>` +
      `<div class="budget-mark precompute" id="sim-mark-pre"><span class="mark-label" id="sim-mark-pre-label"></span></div>` +
      `<div class="budget-mark ceiling" id="sim-mark-ceil"><span class="mark-label" id="sim-mark-ceil-label"></span></div>` +
      `</div>` +
      `<div class="bar-axis"><span>0</span><span>${esc(T.axis)}</span></div>` +
      `</div>` +
      `<div class="sim-log" id="sim-log" aria-live="polite"></div>` +
      continueHtml("compaction.main")

    const el = (id) => $("#" + id, container)

    const render = () => {
      const heldText =
        sim.held === "none"
          ? `<span class="sim-chip">${esc(T.heldNone)}</span>`
          : sim.held === "writing"
            ? `<span class="sim-chip held">${esc(T.heldWriting)}</span>`
            : `<span class="sim-chip held">${esc(T.heldReady)}</span>`
      const cacheText =
        sim.cache === "hot"
          ? `<span class="sim-chip hot">${esc(T.cacheHot)}</span>`
          : `<span class="sim-chip cold">${esc(T.cacheCold)}</span>`
      el("sim-status").innerHTML =
        `<span class="sim-chip">${T.occupancy(fmt(sim.tokens))}</span>` +
        `<span class="sim-chip">${esc(T.startAt(sim.checkpoint ? `S${sim.compactionCount}` : T.firstMessage))}</span>` +
        heldText +
        cacheText

      const pre = precomputeThreshold()
      const fill = el("sim-fill")
      fill.style.width = Math.max(0, Math.min(100, (sim.tokens / WINDOW) * 100)).toFixed(2) + "%"
      fill.classList.toggle("over", sim.tokens >= CEILING)
      el("sim-mark-ceil").style.left = ((CEILING / WINDOW) * 100).toFixed(2) + "%"
      el("sim-mark-ceil-label").textContent = T.markTrigger + fmtK(CEILING)
      el("sim-mark-pre").style.left = ((pre / WINDOW) * 100).toFixed(2) + "%"
      el("sim-mark-pre-label").textContent = T.markPrecompute + fmtK(pre)

      const chips = []
      for (const item of sim.history) {
        if (item.type === "turn") chips.push(`<span class="hist-item turn">${esc(item.label)} · ${fmtK(item.tokens)}</span>`)
        else chips.push(`<span class="hist-item checkpoint">${esc(item.label)} · ~${fmtK(item.tokens)}</span>`)
      }
      el("sim-history").innerHTML = chips.length > 0 ? chips.join('<span class="hist-arrow">·</span>') : ""

      const logBox = el("sim-log")
      logBox.innerHTML = sim.logs
        .map(
          (item, index) =>
            `<div class="log-line ${item.kind}"><span class="log-idx">${String(index + 1).padStart(2, "0")}</span><span class="log-text">${esc(
              item.text,
            )}</span></div>`,
        )
        .join("")
      logBox.scrollTop = logBox.scrollHeight
    }

    const clearTimer = () => {
      if (sim.timer) {
        clearTimeout(sim.timer)
        sim.timer = null
      }
    }

    const swapCompact = (reason) => {
      clearTimer()
      sim.compactionCount++
      sim.held = "none"
      const nextTokens = 4000 + 5000
      sim.history = [
        { type: "checkpoint", label: T.checkpointLabel(sim.compactionCount), tokens: 4000 },
        { type: "recent", label: "recent", tokens: 5000 },
      ]
      sim.tokens = nextTokens
      sim.cycleStart = nextTokens
      sim.checkpoint = true
      sim.cache = "rewritten"
      log(T.logSwapped(reason, sim.compactionCount, fmt(nextTokens)), "good")
      log(T.logSwappedPrefix, "info")
      render()
    }

    const startBackground = () => {
      sim.held = "writing"
      log(T.logPrecomputeStart(fmt(precomputeThreshold())), "info")
      render()
      sim.timer = setTimeout(() => {
        sim.timer = null
        if (sim.held !== "writing") return
        sim.held = "ready"
        log(T.logPrecomputeReady, "good")
        render()
      }, 1500)
    }

    const autoCompact = () => {
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
        log(T.logAutoWriting, "warn")
      }
      if (sim.held === "ready") {
        log(T.logAutoSwap, "good")
        swapCompact("auto · swap")
      } else {
        log(T.logAutoSummarize, "warn")
        swapCompact("auto · summarize")
      }
    }

    const sendTurn = () => {
      sim.totalTurns++
      sim.tokens += TURN_COST
      sim.history.push({ type: "turn", label: "E" + sim.totalTurns, tokens: TURN_COST })
      if (sim.cache === "rewritten") sim.cache = "hot"
      log(T.logTurn(fmt(sim.tokens)), "info")
      if (sim.tokens >= CEILING) {
        autoCompact()
        return
      }
      if (sim.held === "none" && sim.tokens >= precomputeThreshold()) {
        startBackground()
        return
      }
      render()
    }

    const manualCompact = () => {
      if (sim.tokens <= 10000) {
        log(T.logTooLittle, "warn")
        render()
        return
      }
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
        log(T.logManualWriting, "info")
      }
      if (sim.held === "ready") {
        log(T.logManualSwap, "good")
        swapCompact("manual · swap")
      } else {
        log(T.logManualSummarize, "info")
        swapCompact("manual · summarize")
      }
    }

    const simulateOverflow = () => {
      if (sim.tokens <= 10000) {
        log(T.logOverflowTooLittle, "warn")
        render()
        return
      }
      const rejected = sim.tokens
      log(T.logOverflowReject(fmt(rejected)), "bad")
      log(T.logOverflowTarget(fmt(rejected), fmt(Math.min(CEILING, Math.floor(rejected * 0.85)))), "warn")
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
      }
      swapCompact("overflow · 85%")
    }

    const reset = () => {
      clearTimer()
      sim = makeInitial()
      render()
    }

    container.addEventListener("click", (event) => {
      const button = event.target.closest?.("[data-sim]")
      if (!button) return
      const action = button.dataset.sim
      if (action === "send") sendTurn()
      else if (action === "manual") manualCompact()
      else if (action === "overflow") simulateOverflow()
      else if (action === "reset") reset()
    })
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: scenarios (question → chapter)
  // ════════════════════════════════════════════════════════════════════════
  const initScenarios = () => {
    const container = $('[data-widget="scenarios"]')
    if (!container) return
    const items = []
    for (const chapter of docData.chapters ?? []) {
      if (chapter.module && chapter.module !== "context") continue
      for (const question of chapter.questions ?? []) items.push({ question, chapter })
    }
    if (items.length === 0) {
      container.remove()
      return
    }
    const T = I18N[lang].scenarios
    const visible = 6
    container.innerHTML =
      `<div class="widget-note">${esc(T.note(items.length))}</div>` +
      `<div class="scenario-grid">` +
      items
        .map(
          (item, index) =>
            `<a class="scenario${index >= visible ? " hidden-more" : ""}" href="${esc(item.chapter.route || "#/m/" + (item.chapter.module || "context") + "/ch-" + item.chapter.slug)}">` +
            `<span class="scenario-q">${esc(item.question)}</span>` +
            `<span class="scenario-ch"><span class="card-num">${esc(item.chapter.num)}</span>` +
            `<span class="level-badge lv-${lvClass(item.chapter.level, item.chapter.levelKey)}">${esc(item.chapter.level)}</span>` +
            `<span>${esc(item.chapter.title)}</span></span>` +
            `</a>`,
        )
        .join("") +
      `</div>` +
      (items.length > visible
        ? `<div class="scenario-more"><button class="link-btn" type="button" data-show-scenarios>${esc(T.more(items.length))}</button></div>`
        : "")
    const moreButton = $("[data-show-scenarios]", container)
    moreButton?.addEventListener("click", () => {
      const expanded = container.classList.toggle("scenarios-expanded")
      for (const button of $$(".scenario.hidden-more", container)) {
        button.classList.toggle("hidden-more", !expanded)
      }
      moreButton.textContent = expanded ? T.less : T.more(items.length)
    })
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: prefix mechanism + undo/redo impact
  // ════════════════════════════════════════════════════════════════════════
  const initPrefix = () => {
    const container = $('[data-widget="prefix"]')
    if (!container) return
    const T = I18N[lang].prefix
    let tab = "prefix"
    let moreOpen = false
    let undoMoreOpen = false
    const state = { msgCount: 0, seq: [], compacted: 0, last: "init" }

    const seg = (cls, flex, name, sub) =>
      `<div class="pf-seg ${cls}" style="flex:${flex} 1 0"><span class="pf-name">${esc(name)}</span><span class="pf-sub">${esc(sub)}</span></div>`

    const prefixPanel = () => {
      let bar = ""
      bar += seg("stable", 1.9, T.segSystem[0], T.segSystem[1])
      bar += seg("stable", 0.9, T.segTools[0], T.segTools[1])
      if (state.compacted > 0) {
        const rewritten = T.segRewritten(state.compacted)
        bar += seg("rewritten", 1.8, rewritten[0], rewritten[1])
      } else bar += seg("stable", 1.8, T.segHistory[0], T.segHistory[1])
      for (const item of state.seq) {
        if (item === "msg") {
          const latest = T.segMessages(state.msgCount)
          bar += seg("new", 1.3, latest[0], latest[1])
        } else bar += seg("new", 1.1, T.segInstruction[0], T.segInstruction[1])
      }
      if (state.seq.length === 0 && state.compacted === 0) bar += seg("new", 1.3, T.segMessage[0], T.segMessage[1])
      const status = {
        init: T.statusInit,
        append: T.statusAppend,
        instruction: T.statusInstruction,
        compact: T.statusCompact,
      }[state.last]
      const cacheChip =
        state.last === "compact"
          ? `<span class="sim-chip cold">${esc(T.cacheCold)}</span>`
          : `<span class="sim-chip hot">${esc(T.cacheHot)}</span>`

      return (
        `<div class="prefix-bar" aria-label="${esc(T.aria)}">${bar}</div>` +
        `<div class="prefix-actions">` +
        `<button class="btn btn-small btn-primary" type="button" data-prefix-act="append">${esc(T.actAppend)}</button>` +
        `<button class="btn btn-small" type="button" data-prefix-act="instruction">${esc(T.actInstruction)}</button>` +
        `<button class="btn btn-small" type="button" data-prefix-act="compact">${esc(T.actCompact)}</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-prefix-act="reset">${esc(T.actReset)}</button>` +
        `<span class="pf-cache">${cacheChip}</span>` +
        `</div>` +
        `<div class="prefix-status" id="prefix-status">${status}</div>` +
        `<div class="pf-legend"><span class="lg stable">${esc(T.legendStable)}</span><span class="lg new">${esc(T.legendNew)}</span><span class="lg rewritten">${esc(T.legendRewritten)}</span></div>` +
        continueHtml("prefix.prefix") +
        `<details class="prefix-more"${moreOpen ? " open" : ""}><summary>${esc(T.moreSummary)}</summary>` +
        `<ul>` +
        T.moreItems.map((item) => `<li>${item}</li>`).join("") +
        `</ul><div class="pd-source">${esc(T.moreSource)}</div>` +
        continueHtml("prefix.rewrite") +
        `</details>`
      )
    }

    const undoPanel = () => {
      return (
        `<div class="undo-grid">` +
        `<div class="undo-card"><div class="undo-card-head"><span class="undo-tag">Undo</span><span class="undo-sub">/undo</span></div><ul>` +
        T.undoItems.map((item) => `<li>${item}</li>`).join("") +
        `</ul></div>` +
        `<div class="undo-card"><div class="undo-card-head"><span class="undo-tag redo">Redo</span><span class="undo-sub">/redo</span></div><ul>` +
        T.redoItems.map((item) => `<li>${item}</li>`).join("") +
        `</ul></div>` +
        `</div>` +
        continueHtml("prefix.undo") +
        `<details class="undo-more"${undoMoreOpen ? " open" : ""}><summary>${esc(T.undoMoreSummary)}</summary><ul>` +
        T.undoMoreItems.map((item) => `<li>${item}</li>`).join("") +
        `</ul><div class="pd-source">${esc(T.undoMoreSource)}</div>` +
        continueHtml("prefix.undo-more") +
        `</details>`
      )
    }

    const render = () => {
      container.innerHTML =
        `<div class="pf-tabs" role="tablist" aria-label="${esc(T.aria)}">` +
        `<button class="pf-tab${tab === "prefix" ? " active" : ""}" type="button" role="tab" aria-selected="${tab === "prefix"}" data-prefix-tab="prefix">${esc(T.tabPrefix)}</button>` +
        `<button class="pf-tab${tab === "undo" ? " active" : ""}" type="button" role="tab" aria-selected="${tab === "undo"}" data-prefix-tab="undo">${esc(T.tabUndo)}</button>` +
        `</div>` +
        `<div class="pf-panel"${tab === "prefix" ? "" : " hidden"}>${tab === "prefix" ? prefixPanel() : ""}</div>` +
        `<div class="pf-panel"${tab === "undo" ? "" : " hidden"}>${tab === "undo" ? undoPanel() : ""}</div>`

      for (const button of $$("[data-prefix-tab]", container)) {
        button.addEventListener("click", () => {
          tab = button.dataset.prefixTab
          render()
        })
      }
      for (const button of $$("[data-prefix-act]", container)) {
        button.addEventListener("click", () => {
          const action = button.dataset.prefixAct
          if (action === "append") {
            state.msgCount++
            if (state.seq[state.seq.length - 1] !== "msg") state.seq.push("msg")
            state.last = "append"
          } else if (action === "instruction") {
            if (!state.seq.includes("instr")) state.seq.push("instr")
            state.last = "instruction"
          } else if (action === "compact") {
            state.compacted++
            state.msgCount = 0
            state.seq = []
            state.last = "compact"
          } else if (action === "reset") {
            state.msgCount = 0
            state.seq = []
            state.compacted = 0
            state.last = "init"
          }
          render()
        })
      }
      const more = $(".prefix-more", container)
      more?.addEventListener("toggle", () => {
        moreOpen = more.open
      })
      const undoMore = $(".undo-more", container)
      undoMore?.addEventListener("toggle", () => {
        undoMoreOpen = undoMore.open
      })
    }
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: subagents (isolated context + synthetic reports)
  // ════════════════════════════════════════════════════════════════════════
  const initSubagent = () => {
    const container = $('[data-widget="subagent"]')
    if (!container) return
    const T = I18N[lang].subagent
    let moreOpen = false
    const makeInitial = () => ({
      launched: false,
      childTurns: 0,
      reportedTurns: 0,
      reportCount: 0,
      parentCompacted: false,
      parentTokens: 72000,
      childTokens: 0,
      logs: [{ kind: "info", text: T.initLog }],
    })
    let state = makeInitial()
    const log = (text, kind = "info") => {
      state.logs.push({ kind, text })
      if (state.logs.length > 20) state.logs = state.logs.slice(-20)
    }

    const render = () => {
      const parentChips = [`<span class="hist-item turn">${esc(T.chipParentHistory)}</span>`]
      if (state.launched) parentChips.push(`<span class="hist-item">${esc(T.chipCall)}</span>`)
      if (state.parentCompacted) parentChips.push(`<span class="hist-item checkpoint">${esc(T.chipCheckpoint)}</span>`)
      for (let i = 1; i <= state.reportCount; i++)
        parentChips.push(`<span class="hist-item checkpoint">${esc(T.chipReport(i))}</span>`)

      const childChips = []
      if (!state.launched) childChips.push(`<span class="sub-empty">${esc(T.childEmpty)}</span>`)
      else {
        childChips.push(`<span class="hist-item checkpoint">${esc(T.childParentId)}</span>`)
        childChips.push(`<span class="hist-item turn">${esc(T.childFresh)}</span>`)
        childChips.push(`<span class="hist-item">${esc(T.childIndependent)}</span>`)
        for (let i = 1; i <= state.childTurns; i++)
          childChips.push(`<span class="hist-item turn">${esc(T.childTurn(i))}</span>`)
        if (state.childTurns > state.reportedTurns)
          childChips.push(`<span class="hist-item checkpoint">${esc(T.childIdle)}</span>`)
        else if (state.childTurns > 0) childChips.push(`<span class="hist-item">${esc(T.childReported)}</span>`)
      }

      const disabled = (cond) => (cond ? " disabled" : "")
      container.innerHTML =
        `<div class="sim-controls">` +
        `<button class="btn btn-primary btn-small" type="button" data-sub="launch"${disabled(state.launched)}>${esc(T.spawn)}</button>` +
        `<button class="btn btn-small" type="button" data-sub="turn"${disabled(!state.launched)}>${esc(T.turn)}</button>` +
        `<button class="btn btn-small" type="button" data-sub="report"${disabled(!state.launched || state.childTurns <= state.reportedTurns)}>${esc(T.report)}</button>` +
        `<button class="btn btn-small" type="button" data-sub="compact">${esc(T.compact)}</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-sub="reset">${esc(T.reset)}</button>` +
        `</div>` +
        `<div class="sub-note">${esc(T.note)}</div>` +
        `<div class="sub-split">` +
        `<div class="sub-pane parent"><div class="sub-pane-head"><span class="sub-tag parent">${esc(T.parentTag)}</span><span class="sub-tokens">${esc(T.tokens(fmt(state.parentTokens)))}</span></div><div class="sub-chips">${parentChips.join("")}</div></div>` +
        `<div class="sub-pane child"><div class="sub-pane-head"><span class="sub-tag child">${esc(T.childTag)}</span><span class="sub-tokens">${esc(T.tokens(fmt(state.childTokens)))}</span></div><div class="sub-chips">${childChips.join("")}</div></div>` +
        `</div>` +
        `<div class="sim-log" id="sub-log" aria-live="polite">${state.logs
          .map(
            (item, index) =>
              `<div class="log-line ${item.kind}"><span class="log-idx">${String(index + 1).padStart(2, "0")}</span><span class="log-text">${esc(
                item.text,
              )}</span></div>`,
          )
          .join("")}</div>` +
        continueHtml("subagent.main") +
        `<details class="sub-more"${moreOpen ? " open" : ""}><summary>${esc(T.moreSummary)}</summary><ul>` +
        T.moreItems.map((item) => `<li>${item}</li>`).join("") +
        `</ul>` + continueHtml("subagent.details") +
        `<div class="pd-source">${esc(T.moreSource)}</div></details>`

      for (const button of $$("[data-sub]", container)) {
        button.addEventListener("click", () => {
          const action = button.dataset.sub
          if (action === "launch") {
            if (state.launched) return
            state.launched = true
            state.childTokens = 3000
            state.parentTokens += 900
            log(T.logLaunch, "good")
          } else if (action === "turn") {
            state.childTurns++
            state.childTokens += 15000
            log(T.logTurn(fmt(state.parentTokens)), "info")
          } else if (action === "report") {
            const covered = state.childTurns - state.reportedTurns
            state.reportedTurns = state.childTurns
            state.reportCount++
            state.parentTokens += 700
            log(T.logReport(covered), "good")
          } else if (action === "compact") {
            state.parentCompacted = true
            state.parentTokens = 10000
            log(state.launched ? T.logCompactOn : T.logCompactOff, "warn")
          } else if (action === "reset") {
            state = makeInitial()
          }
          render()
        })
      }
      const more = $(".sub-more", container)
      more?.addEventListener("toggle", () => {
        moreOpen = more.open
      })
    }
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: cheatsheet (standalone view; every card ends with Continue reading links)
  // ════════════════════════════════════════════════════════════════════════
  const cheatFmt = (text) =>
    esc(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")

  const initCheatsheet = () => {
    const container = $('[data-widget="cheatsheet"]')
    if (!container) return
    const T = I18N[lang].cheatsheet
    container.innerHTML =
      `<div class="cheat-groups">` +
      T.groups
        .map(
          (group) =>
            `<section class="cheat-group">` +
            `<h3 class="cheat-group-title">${esc(group.title)}</h3>` +
            `<div class="cheat-grid">` +
            group.topics
              .map((topic) => {
                const search = [topic.title, topic.lead, ...(topic.lines ?? [])].join(" ").toLowerCase()
                return (
                  `<article class="cheat-topic" id="cheat-${esc(topic.id)}" data-card="cheat-${esc(topic.id)}" data-search="${esc(search)}" aria-label="${esc(T.cardAria(topic.title))}">` +
                  `<h4 class="cheat-title">${esc(topic.title)}</h4>` +
                  `<p class="cheat-lead">${cheatFmt(topic.lead)}</p>` +
                  `<ul class="cheat-lines">${(topic.lines ?? []).map((line) => `<li>${cheatFmt(line)}</li>`).join("")}</ul>` +
                  continueHtml("cheatsheet." + (topic.source || topic.id)) +
                  `</article>`
                )
              })
              .join("") +
            `</div>` +
            `</section>`,
        )
        .join("") +
      `</div>` +
      `<p class="search-empty" hidden>${esc(T.empty)}</p>`
  }

  // ── language switching (in-place view re-render + i18n) ──────────────────
  const langBtn = doc.getElementById("lang-toggle")
  const metaDesc = doc.getElementById("meta-description")
  const viewCache = new Map()
  const templateCache = new Map()
  for (const view of views) viewCache.set(view.dataset.scroll || view.dataset.view, view.innerHTML)
  for (const tpl of $$("template[data-lang][data-view-key]")) {
    templateCache.set(tpl.dataset.lang + ":" + tpl.dataset.viewKey, tpl.innerHTML)
  }
  let renderedLang = DEFAULT_LANG

  const initWidgets = () => {
    initPipeline()
    initBudget()
    initCompaction()
    initPrefix()
    initSubagent()
    initScenarios()
    initCheatsheet()
  }
  const refreshViewBindings = () => {
    levelButtons = $$("[data-level-filter]")
  }

  const applyChrome = () => {
    const t = I18N[lang]
    html.lang = t.htmlLang
    html.setAttribute("data-lang", lang)
    if (docData?.title) doc.title = docData.title
    if (metaDesc && docData?.description) metaDesc.setAttribute("content", docData.description)
    for (const el of $$("[data-i18n]")) {
      const value = t.chrome[el.dataset.i18n]
      if (value !== undefined) el.textContent = value
    }
    for (const el of $$("[data-i18n-placeholder]")) {
      const value = t.chrome[el.dataset.i18nPlaceholder]
      if (value !== undefined) el.setAttribute("placeholder", value)
    }
    for (const el of $$("[data-i18n-aria]")) {
      const value = t.chrome[el.dataset.i18nAria]
      if (value !== undefined) el.setAttribute("aria-label", value)
    }
    for (const el of $$("[data-i18n-title]")) {
      const value = t.chrome[el.dataset.i18nTitle]
      if (value !== undefined) el.setAttribute("title", value)
    }
    if (langBtn) {
      langBtn.textContent = t.langButton.label
      langBtn.setAttribute("title", t.langButton.title)
      langBtn.setAttribute("aria-label", t.langButton.title)
    }
    syncThemeBtn()
    updateViewChrome()
  }

  const swapViewsForLanguage = (nextLang) => {
    if (nextLang === renderedLang) return
    gsIndexCache.clear()
    for (const view of views) {
      const key = view.dataset.scroll || view.dataset.view
      const nextHtml =
        nextLang === DEFAULT_LANG
          ? viewCache.get(key)
          : templateCache.get(nextLang + ":" + key) ?? viewCache.get(key)
      if (typeof nextHtml === "string") view.innerHTML = nextHtml
    }
    renderedLang = nextLang
    refreshViewBindings()
    initWidgets()
  }

  const setLanguage = (nextLang) => {
    if (!I18N[nextLang]) nextLang = DEFAULT_LANG
    if (nextLang === lang) return
    const inSplit = pageKind === "split"
    const paneScrolls = inSplit ? visibleViews().map((view) => [view, view.scrollTop]) : null
    const y = inSplit ? 0 : Math.round(window.scrollY || html.scrollTop || 0)
    const anchor = currentRoute.anchor
    lang = nextLang
    docData = localeDataOf(lang)
    rebuildDataIndex()
    try {
      localStorage.setItem(LANG_KEY, lang)
    } catch {
      /* ignore */
    }
    swapViewsForLanguage(lang)
    resetFilters()
    applyChrome()
    if (gsOverlay && !gsOverlay.hidden) gsRender()
    if (inSplit) {
      for (const [view, top] of paneScrolls) view.scrollTop = top
      window.requestAnimationFrame(() => {
        for (const [view, top] of paneScrolls) view.scrollTop = top
        syncActiveToc()
      })
    } else if (anchor) {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" })
      window.requestAnimationFrame(() => revealId(anchor, false))
    } else {
      window.scrollTo({ top: y, left: 0, behavior: "instant" })
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: y, left: 0, behavior: "instant" })
        updateScrollChrome()
        syncActiveToc()
      })
    }
  }

  langBtn?.addEventListener("click", () => {
    setLanguage(lang === "en" ? "zh" : "en")
  })

  // ── boot widgets + initial route ─────────────────────────────────────────
  if (lang !== renderedLang) {
    swapViewsForLanguage(lang)
  } else {
    refreshViewBindings()
    initWidgets()
  }
  applyChrome()
  html.classList.remove("lang-pending")
  const initialRaw = window.location.hash
  const initialRoute = parseRoute(initialRaw)
  const initialCanonical = routeHref(initialRoute)
  if (initialRaw && initialRaw !== initialCanonical) {
    try {
      history.replaceState(null, "", initialCanonical)
    } catch {
      /* ignore */
    }
  }
  lastAppliedHash = initialCanonical
  applyRoute(initialRoute, { smooth: false, initial: true })
})()
