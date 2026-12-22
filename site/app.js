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
        "nav.api": "API 兼容",
        "nav.demo": "上下文演示",
        "nav.lab": "运行时演示",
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
      search: {
        split: "并排阅读中…",
        hub: "搜索模块 / 章节…",
        module: "搜索章节 / 问题…",
        cheatsheet: "搜索速查主题…",
        lab: "运行时演示中…",
      },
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
      progress: {
        markRead: "标记已读",
        readMark: "已读 ✓",
        markTitle: "标记本章为已读",
        unreadTitle: "点击取消已读",
        moduleLabel: "阅读进度",
        moduleCount: (done, total) => `已读 ${done} / ${total}`,
        summary: (done, total, remaining) => `已读 ${done} / ${total} 章 · 约剩 ${remaining} 分钟`,
        overall: (done, total) => `已读 ${done} / ${total} 章`,
        resumePrefix: "继续上次阅读：",
        resumeAria: (title) => `继续阅读：${title}`,
      },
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
      lab: {
        runtimeflow: {
          kicker: "全景联动剧本",
          note: "一个父会话派生子代理，子代理又在后台跑 Shell：看两次报告和两次唤醒如何串起来。点击步骤或“上一步 / 下一步”逐帧查看。",
          parentTag: "父会话",
          childTag: "子会话 · 子代理",
          jobsTag: "后台任务与 Shell",
          parentHistory: "主对话历史",
          jobTableShort: "job 表",
          parentContext: (n) => `上下文 ~${n}`,
          childContext: (n) => `上下文 ~${n}`,
          inboxLabel: "收件箱 / 合成消息",
          emptyInbox: "（空）",
          doorbellQuiet: "doorbell：静默",
          doorbellRing: "doorbell：响铃 → 唤醒",
          childId: "parentID = ses_parent",
          childFresh: "全新历史",
          statusRunning: "运行中",
          statusIdleHeld: "空闲但被持有（held）",
          statusWaking: "被 Shell 完成通知唤醒",
          statusReported: "已回报父会话",
          statusDone: "最终回报完成",
          parentStatus: [
            "Step 中：调用 subagent",
            "Step 结束，空闲",
            "收到 running 报告，被唤醒",
            "等待子会话最终结果",
            "空闲",
            "收到最终报告，被唤醒",
          ],
          parentCall: "subagent 调用 → ses_child",
          report1: 'report #1 · state="running"',
          report2: 'report #2 · state="completed"',
          reportWait: "- shell (sh_3f9a2c): npm test -- --runInBand",
          childShellNotice: "合成消息：shell 完成（wake: true）",
          childShellDone: "已读取 Shell 结果，继续收尾",
          jobsSubagentLabel: "subagent Job",
          jobsShellLabel: "shell Job",
          jobSubagentId: "id = ses_child",
          jobShellId: "shellID = sh_3f9a2c",
          statusJobRunning: "running",
          statusJobHeld: "running · held",
          statusJobCompleted: "completed",
          jobRowWaiting: "尚未结算",
          jobRowSettled: "通知已消费 / 行已删除",
          shellOutput: "输出文件：<data>/shell/<projectID>/sh_3f9a2c….out（流式写入）",
          shellCommand: "命令：npm test -- --runInBand",
          rail: ["派生子代理", "启动后台 Shell", "首轮回报 running", "Shell 完成", "子会话收尾", "最终报告 completed"],
          steps: [
            {
              title: "父会话调用 subagent",
              body: "工具立即返回 sessionID；子会话是全新上下文，只继承 Location / 权限 / metadata。SubagentJob 以 childSessionID 为 id 写入 job 表并开始运行。",
            },
            {
              title: "子会话启动后台 Shell",
              body: "子会话的 Shell 工具以 background: true 启动非交互命令：返回 shellID 与输出文件路径，同时写入一个 shell Job（notification_id 指向完成通知）。子会话的 Step 可以继续。",
            },
            {
              title: "首轮结束，但还有 outstanding",
              body: "子代理这一轮结束了，但子会话还有未完成的后台 Shell。SubagentReport 看到 SessionBackground.outstanding 非空，于是发出 state=\"running\" 的合成报告并附上等待列表；父会话 doorbell 响铃，SubagentJob 保持 held。",
            },
            {
              title: "后台 Shell 完成",
              body: "Shell 退出后 shell Job 结算为 completed；合成通知以 wake: true 入队子会话，并在提交事务内响铃子会话的 doorbell。父会话此时不受打扰。",
            },
            {
              title: "子会话被唤醒收尾",
              body: "子会话在下一步读到 Shell 完成通知与结果，继续自己的 Step；它仍用自己的上下文、工具与指令。父会话只看到上一轮的 running 报告。",
            },
            {
              title: "最终回报 completed",
              body: "子会话再次空闲，检查已没有 outstanding 工作，于是发送 state=\"completed\" 的最终合成报告；父会话被唤醒并消费通知，SubagentJob 结算，job 行在通知确认后删除。",
            },
          ],
          stepOf: (i, n) => `步骤 ${i} / ${n}`,
          prev: "上一步",
          next: "下一步",
          reset: "回到开头",
          sourceNote: "shell.ts · session/subagent-completion.ts · session/execution/subagent-report.ts · job.ts",
        },
        jobflow: {
          kicker: "Job 生命周期显微镜",
          note: "教学模拟，不执行真实命令：看一个 background: true 的 Shell 命令如何从 jobs.start() 走到通知或 wait 结果，以及服务重启时哪些状态靠 job 表恢复。",
          parentTag: "父会话",
          jobTableTag: "job 表 / 后台任务",
          flowLabel: "Job 状态流",
          jobId: "sh_7c4e91a2b3d4",
          notificationId: "msg_9f2a01",
          sessionId: "ses_parent",
          shellId: "sh_7c4e91a2b3d4",
          command: "npm run build -- --watch",
          flowNodes: ["start()", "job 表", "运行", "结算", "通知 / wait", "父会话"],
          phaseLabels: {
            idle: "等待启动",
            running: "后台运行中",
            notified: "通知已入队，等父会话消费",
            done: "已唤醒并消费",
            waitDelivered: "wait 已取走结果",
          },
          parentStatus: {
            idle: "空闲：还没有启动后台任务",
            running: "工具立即返回 background 通知；当前 Step 可以结束或继续别的工作",
            notified: "收到合成消息（wake: true），doorbell 响铃 → 下一步读取命令结果",
            done: "通知已消费：completeBackground() 删除通知行，任务结算完成",
            waitDelivered: "wait() 直接拿到结果并把结果内联返回；不再发合成通知，也不响铃",
          },
          doorbellQuiet: "doorbell：静默",
          doorbellRing: "doorbell：响铃",
          inboxLabel: "收件箱 synthetic",
          inboxEmpty: "（空）",
          syntheticLabel: "synthetic · source=shell",
          syntheticBody: "命令 npm run build -- --watch 已完成（exit 0），结果文本随通知一起入队。",
          waitArmed: "wait() 已登记：结果将由调用方取走，跳过通知",
          waitDeliveredChip: "wait() 已取走结果",
          waitNone: "未登记 wait()",
          inlineResult: "内联结果：exit 0 · build finished in 4.2s",
          jobEmpty: "job 表为空：没有待结算的后台任务。",
          jobFields: {
            notification: "notification_id（主键）",
            id: "id / shellID",
            kind: "kind",
            status: "status",
            recovery: "recovery（JSON）",
            durable: "persistence",
          },
          jobRecovery: '{"kind":"shell","sessionID":"ses_parent","shellID":"sh_7c4e91a2b3d4","command":"npm run build -- --watch"}',
          jobDurable: "background 时先写入 job 表，再 fork 运行",
          jobRowWaiting: "运行中，durable 行保留",
          jobRowCompleted: "已结算；通知尚未确认",
          jobRowRemoved: "通知确认后，job 行被删除",
          jobRowWait: "wait 取走结果；通知行被清理",
          restartedTag: "已重启 · reattached / rehydrate",
          restartNote: "重启恢复：内存里的 Agent / Deferred 丢失；job 表的 running 行仍在。Shell 守护进程命令由新服务经 reattach 重新挂到 Job（守护进程 handoff）；subagent Job 以 held 状态 rehydrate，并沿用原 notificationID。",
          buttons: {
            start: "启动后台命令（background: true）",
            complete: "让命令完成",
            ack: "父会话消费通知",
            armWait: "父会话调用 wait()",
            waitArmed: "wait() 已登记",
            restart: "模拟服务重启",
            reset: "重置",
          },
          logs: {
            init: "尚未启动后台任务。",
            start: "jobs.start()：先写入 job 表（notification_id = msg_9f2a01），再 fork 运行；shell 工具立即返回 shellID 与输出文件路径，并提示不要轮询。",
            wait: "父会话调用 jobs.wait({ id })，登记为 result 收集者；命令完成时结果会内联返回，通知会被跳过。",
            restart: "模拟服务重启：内存注册表清空；新服务读取 job 表，rehydrate / reattach 后任务继续运行，notificationID 不变。",
            completeNotify: "命令完成：job 结算为 completed；notify() 用 notificationID 写入合成消息并以 wake: true 入队，在同一提交事务响铃父会话 doorbell。",
            completeWait: "命令完成：wait() 声明并返回结果（delivered = true）；不发送合成通知，任务条目从注册表移除，job 行在确认时清理。",
            ack: "父会话被唤醒后在下一步读到合成消息；completeBackground(notificationID) 删除 job 行并释放持有的工作。",
            reset: "已重置演示。",
          },
          sourceNote: "job.ts · session/execution/subagent-report.ts · tool/plugin/shell.ts（notify / startJob）· session/background.ts",
        },
        shelllab: {
          kicker: "Shell 执行沙盘",
          note: "教学模拟，不执行真实命令：从命令解析到权限求值、非交互执行、截断落盘或超时转后台，逐段看 Shell 工具经过什么。",
          presetsLabel: "选一条命令",
          stages: ["解析", "权限", "执行", "输出"],
          presets: {
            git: {
              title: "只读检查",
              summary: "两条子命令各自生成 shell 请求：一条命中已保存规则，一条按默认 ask 交给你决定。",
            },
            build: {
              title: "多子命令 + 逐个审批",
              summary: "rm -rf dist 与 npm run build 分别求值；逐个 ask，可保存前缀只在 always 时写入。",
            },
            server: {
              title: "长命令转后台",
              summary: "前台默认等待 2 分钟，超时后 jobs.background() 转入后台；background: true 则立即返回。",
            },
            external: {
              title: "项目外目录",
              summary: "参数解析出项目外目录：先请求 external_directory，再请求 shell。",
            },
            opaque: {
              title: "无法解析的命令",
              summary: "命令替换无法静态验证：若无 deny 规则，生成 external_directory: * 与整条命令请求，且永远不可保存。",
            },
            verbose: {
              title: "大量输出",
              summary: "预览按 tool_output 上限保留首尾各约一半，中间截断并给出完整输出文件路径。",
            },
          },
          commandLabel: "命令",
          parsedTitle: "① 解析：子命令与权限请求",
          parsedLead: "ShellPermissions.requests() 把命令拆成子命令与目录请求；解析失败时走 Opaque 分支。",
          requestsTitle: "生成的请求",
          requestAction: "action",
          requestResource: "resource",
          requestEffect: "effect",
          requestSave: "save",
          saveNone: "不可保存",
          resolvedAuto: "规则已放行",
          resolvedOnce: "本次放行（once）",
          resolvedAlways: "始终允许（always）",
          resolvedReject: "已拒绝",
          permissionTitle: "② 权限求值：逐个 Permission.assert",
          permissionLead: "按顺序处理请求；allow 直接通过，ask 挂起等待你的决定，reject 立即终止工具调用。",
          currentAsk: "当前待确认请求",
          alreadyResolved: "已处理",
          once: "仅本次放行",
          always: "始终允许",
          reject: "拒绝",
          alwaysUnavailable: "此请求没有可保存模式（save = undefined），不能 Allow always。",
          permissionRejectedTitle: "权限拒绝",
          permissionRejectedBody: "返回拒绝错误，命令不会启动；模型会在下一步看到拒绝结果。",
          checkPermission: "检查权限 →",
          reset: "重置",
          executeTitle: "③ 执行：非交互 pipe 子进程",
          executeLead: "通过权限检查后启动命令；Shell 工具不是 PTY，stdout/stderr 合并写入输出捕获文件。",
          executeBtn: "执行命令",
          modeLabel: "长命令模式",
          modeForeground: "前台等待（2 分钟后转后台）",
          modeBackground: "background: true（立即返回）",
          shellLabel: "Shell 选择",
          shellValue: "compatible shell（fish / nu 在兼容模式下被过滤）",
          cwdLabel: "工作目录",
          cwdValue: "/work/app（项目内）",
          envTitle: "非交互环境变量（NON_INTERACTIVE_ENV）",
          envValue: "TERM=dumb · NO_COLOR=1 · PAGER=cat · GIT_TERMINAL_PROMPT=0 · …",
          envNote: "避免分页器、交互提示、ANSI 颜色与进度条挂起或污染捕获输出。",
          outputTitle: "④ 结果：捕获、截断或转后台",
          outputLead: "退出码与捕获结果回到工具调用；超长输出只保留首尾，完整内容在输出文件里。",
          exitLabel: "exit code",
          outputPreview: "模型看到的预览",
          fullOutputLabel: "完整输出文件",
          retentionLabel: "保留",
          retentionValue: "7 天（Shell 输出捕获）",
          truncatedNote: "预览超过 2,000 行 / 50 KiB：保留首尾各约一半，中间插入 cut note；完整输出在 sh_*.out。",
          cutNote: (lines, totalLines, size) => `[lines ${lines} of ${totalLines} cut (${size}); full output saved to sh_5d1c0a9e7b22.out]`,
          backgroundTitle: "已转入后台任务",
          backgroundBodyFg: "前台等待达到默认超时 120 秒：工具调用 jobs.background() 把任务转入后台，当前 Step 不再阻塞。",
          backgroundBodyBg: "background: true：工具立即返回 shellID 与输出文件路径，当前 Step 可以继续。",
          backgroundJob: "Job id = shellID = sh_3f9a2c7d1e04",
          backgroundNotice: "命令完成时，合成通知以 wake: true 入队并响铃父会话；用 jobflow 沙盘看后续。",
          backgroundOutput: "输出仍在流式写入：<data>/shell/<projectID>/sh_3f9a2c7d1e04.out",
          viewJobflow: "在 Job 生命周期里继续 →",
          sideTitle: "执行面常量",
          sideRules: "本次新保存的规则",
          noSavedRules: "还没有新保存的规则",
          sideFile: "输出捕获文件",
          sideFileValue: "<data>/shell/<projectID>/sh_<id>.out（0600）",
          sideRetention: "内存保留最近退出 25 个（EXITED_LIMIT），文件按 7 天清理；持久终端不是这个通道。",
          reasons: {
            savedRule: "命中已保存规则（如 shell git status* → allow）",
            defaultAsk: "没有匹配规则，默认 ask",
            external: "路径落在项目外，先请求外部目录",
            opaqueExternal: "无法分析命令可访问的目录，只能请求所有外部目录",
            opaqueShell: "整条原始命令作为请求；save = undefined",
          },
          outputs: {
            git: [" M packages/core/src/shell.ts", "?? notes.md", " 1 file changed, 4 insertions(+)"],
            build: ["removed dist/", "> build", "> vite build", "✓ 42 modules transformed", "dist/index.html  1.2 kB"],
            external: ['{ "owner": "platform", "timeout": 30 }'],
            opaque: ["（教学模拟不执行命令；真实结果取决于 .env 内容）"],
            verboseHead: ["src/a.ts:12: ERROR missing semicolon", "src/a.ts:41: ERROR unexpected token", "src/b.ts:8: ERROR cannot find name 'x'", "…"],
            verboseTail: ["src/z.ts:302: ERROR type mismatch", "src/z.ts:319: ERROR unused variable", "src/z.ts:340: ERROR expected ';'"],
          },
          sourceNote: "tool/plugin/shell.ts · core/shell.ts · shell/{permissions,capture,result}.ts · tool-output.ts",
        },
        subagentlab: {
          kicker: "子代理编排台",
          note: "教学模拟，不执行真实命令：派生子会话、在子会话里启动后台 Shell、切换 subagent_join、续聊与父会话压缩。",
          parentTag: "父会话",
          childTag: "子会话 · 子代理",
          childId: "parentID = ses_parent · agent = explore",
          parentContext: (n) => `上下文 ~${n}`,
          childContext: (n) => `上下文 ~${n}`,
          freshHistory: "全新历史（不继承父历史）",
          independent: "独立工具 / 指令 / 压缩",
          childEmpty: "尚未派生子代理",
          parentHistory: "主对话历史",
          callChip: "subagent 调用 → ses_child",
          checkpointChip: "checkpoint + <subagents> 列表",
          reportChip: (i, state) => `报告 #${i} · ${state}`,
          followUpChip: "续聊：同一 sessionID",
          parentTokensLabel: (n) => `~${n} tokens（示意）`,
          status: {
            none: "未创建",
            running: "运行中",
            reported: "已回报",
            held: "空闲但被持有（held）",
            waking: "被 Shell 完成通知唤醒",
            reportedRunning: "已发 running 报告，等待后台工作",
          },
          subagentJob: "SubagentJob",
          shellJob: "子会话 shell Job",
          jobNone: "无",
          jobRunning: "running",
          jobHeld: "running · held",
          jobCompleted: "completed",
          shellNone: "未启动",
          shellRunning: "running（npm test -- --runInBand）",
          shellCompleted: "completed",
          shellOutput: "sh_7c4e91a2.out · 后台输出",
          reportsTitle: "父会话收到的合成消息",
          reportsEmpty: "还没有回报。派生子代理后，在子会话空闲时触发合成报告。",
          reportRunningTitle: 'report #1 · state="running"',
          reportDoneTitle: (n) => `report #${n} · state="completed"`,
          reportBodyRunning: "已定位到失败的测试文件，正在等待测试命令输出。\nBackground work still running:\n- shell (sh_7c4e91a2): npm test -- --runInBand",
          reportBodyDone: "测试失败集中在 tokenizer.test.ts 的两个边界用例，已给出修复建议。",
          reportNote: "只含结果文本与仍在运行的后台项，不含子会话历史、工具调用或推理。",
          parentCompactionTitle: "<subagents> 块（compaction_jobs 开启）",
          compactionNone: "父会话尚未压缩；当前没有 <subagents> 块。",
          compactionLine: (status) => `- ses_child (explore, ${status}): inspect repo`,
          compactionNote: "运行中的直接子会话全列，再补最多 10 个最近空闲，总计最多 20 个。",
          jobShelfTitle: "子会话持有的后台工作",
          buttons: {
            spawn: "派生子代理",
            childShell: "子会话启动后台 Shell",
            finishTurn: "子会话结束这一轮",
            completeShell: "完成子会话的 Shell",
            finalize: "子会话读结果并最终回报",
            followup: "同 sessionID 续聊",
            compact: "父会话压缩",
            joinOn: "subagent_join：开",
            joinOff: "subagent_join：关",
            reset: "重置",
          },
          logs: {
            init: "还没有子代理。点“派生子代理”开始，注意父子各自维护自己的上下文。",
            spawn: "父会话调用 subagent：立即返回 sessionID。子会话继承 Location / 权限 / metadata，但历史从零开始。",
            childShell: "子会话调用 shell({ background: true })：返回 shellID 并启动 shell Job，子会话可以继续自己的 Step。",
            reportRunning: "子会话这一轮结束，但仍有 outstanding 的 shell Job：发送 state=\"running\" 的合成报告与等待列表，父会话被唤醒，SubagentJob 保持 held。",
            joinHeld: "subagent_join 开启：子会话还有后台工作，先不回报父会话；SubagentJob 保持 held，等阻塞项清空。",
            reportDone: (covered) => `子会话真正空闲：发送 state="completed" 的最终合成报告（覆盖 ${covered} 轮），父会话被唤醒。`,
            completeShell: "子会话的 shell Job 完成：合成通知以 wake: true 入队并响铃子会话 doorbell；子会话被唤醒，父会话仍不被打扰。",
            finalizeJoin: "子会话读取 Shell 结果并收尾；subagent_join 开启，所以只发这一条最终报告（不含等待列表）。",
            finalize: "子会话读取 Shell 结果并收尾；现在没有阻塞项，发送 state=\"completed\" 的最终报告。",
            followup: "父会话用同一个 sessionID 续聊：子会话开启新一轮（历史延续、上下文仍独立），父会话只增加一次调用开销。",
            compactOn: (running) => `父会话压缩落地：历史重写为 checkpoint；<subagents> 块保留子代理 ID 与状态（当前 ${running ? "running" : "idle"}），之后仍可续聊。`,
            compactOff: "父会话压缩落地：还没有子代理，checkpoint 不包含 <subagents> 块。",
            joinToggle: (on) => on
              ? "subagent_join 已开启：子代理会等自己的非持久后台工作结束后再回报，报告里不再有 state=\"running\" 与等待列表。"
              : "subagent_join 已关闭：子代理空闲就回报，若仍有后台工作则带 state=\"running\" 与等待列表，之后真正空闲再报一次。",
            reset: "已重置编排台。",
          },
          sourceNote: "tool/plugin/subagent.ts · session/subagent-job.ts · session/execution/subagent-report.ts · session/subagent-completion.ts · session/background.ts · session/compaction-subagents.ts",
        },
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
      apitour: {
        title: "先玩三个小演示",
        sub: "一次只展开一个视角，不想读长文也能先看懂差别。",
        badge: "3 个演示",
        tabAria: "选择演示",
        tabs: [
          { id: "apiprotocol", label: "协议形态", hint: "同一段对话在 5 种协议里长什么样；流式事件与关键差异默认收起。" },
          { id: "apiroute", label: "模型选路", hint: "点选示例模型，看它为什么选中某个协议、最终发到哪个地址。" },
          { id: "apicompat", label: "兼容开关", hint: "以 OpenAI-compatible 宿主为例，拨动开关看请求体实时变化。" },
        ],
        foldLabel: "展开：流式事件与关键差异",
      },
      apiprotocol: {
        publicLabel: "公共 LLMRequest",
        wireLabel: "编码后的请求",
        streamLabel: "流式响应回来时",
        diffLabel: "记住这几条差别",
        tabAria: "选择协议",
        publicRows: [
          { tag: "system", text: "你是 OpenCode，可以调用工具。" },
          { tag: "user", text: "修复失败的测试" },
          { tag: "assistant", text: "先推理 → 调用 run_shell({ command: \"bun test\" })" },
          { tag: "tool", text: "run_shell 返回：2 failed" },
        ],
        protocols: [
          {
            id: "chat",
            label: "Chat Completions",
            badge: "chat-completions",
            wire: [
              { field: "messages[0]", shape: '{ role: "system", content: "…" }' },
              { field: "messages[1]", shape: '{ role: "user", content: "…" }' },
              { field: "messages[2]", shape: '{ role: "assistant", tool_calls: [...], reasoning_content: "…" }' },
              { field: "messages[3]", shape: '{ role: "tool", tool_call_id: "call_1", content: "…" }' },
            ],
            stream: ["data: { choices[0].delta }", "tool_calls 参数分片", "finish_reason", "[DONE]"],
            notes: [
              "扁平 messages 数组；system 也在 messages 里",
              "工具结果是 role: \"tool\" + tool_call_id",
              "SSE data: chunk，最后以 [DONE] 结束",
              "兼容开关最多：maxTokensField、reasoningField 等",
            ],
          },
          {
            id: "responses",
            label: "Responses",
            badge: "responses",
            wire: [
              { field: "input[0]", shape: '{ type: "message", role: "developer", content: "…" }' },
              { field: "input[1]", shape: '{ type: "message", role: "user", content: [input_text] }' },
              { field: "input[2..3]", shape: 'reasoning item + { type: "function_call", call_id, name, arguments }' },
              { field: "input[4]", shape: '{ type: "function_call_output", call_id, output: "…" }' },
            ],
            stream: ["response.output_item.added", "response.function_call_arguments.delta", "response.output_item.done", "response.completed"],
            notes: [
              "typed input items，事件带名字",
              "system 变成 input 第一条 developer message",
              "默认 store: false，回放 encrypted reasoning",
              "支持 /responses/compact、WebSocket 与 async tools",
            ],
          },
          {
            id: "messages",
            label: "Anthropic Messages",
            badge: "messages",
            wire: [
              { field: "system", shape: '[{ type: "text", text: "…", cache_control? }]' },
              { field: "messages[0]", shape: '{ role: "user", content: [{ type: "text", text: "…" }] }' },
              { field: "messages[1]", shape: '{ role: "assistant", content: [thinking, tool_use] }' },
              { field: "messages[2]", shape: '{ role: "user", content: [{ type: "tool_result", tool_use_id, content }] }' },
            ],
            stream: ["message_start", "content_block_start(tool_use)", "content_block_delta(input_json_delta)", "content_block_stop → message_stop"],
            notes: [
              "system 是顶层字段，不在 messages 里",
              "内容都是 block：text / image / thinking / tool_use",
              "流式是具名 SSE 事件",
              "显式 cache_control，最多 4 个断点",
            ],
          },
          {
            id: "gemini",
            label: "Gemini",
            badge: "generate-content",
            wire: [
              { field: "systemInstruction", shape: '{ parts: [{ text: "…" }] }' },
              { field: "contents[0]", shape: '{ role: "user", parts: [{ text: "…" }] }' },
              { field: "contents[1]", shape: '{ role: "model", parts: [thought, functionCall] }' },
              { field: "contents[2]", shape: '{ role: "user", parts: [{ functionResponse: { … } }] }' },
            ],
            stream: ["candidates[0].content.parts", "text / functionCall 增量", "finishReason", "usageMetadata (+ continuationToken)"],
            notes: [
              "模型名在 URL 路径里",
              "role 是 user / model，内容是 parts",
              "functionCall / functionResponse 配对",
              "输出被截断时用 continuationToken 续传",
            ],
          },
          {
            id: "converse",
            label: "Bedrock Converse",
            badge: "converse",
            wire: [
              { field: "system", shape: '[{ text: "…" }]' },
              { field: "messages[0]", shape: '{ role: "user", content: [{ text: "…" }] }' },
              { field: "messages[1]", shape: '{ role: "assistant", content: [reasoningContent, toolUse] }' },
              { field: "messages[2]", shape: '{ role: "user", content: [{ toolResult: { … } }] }' },
            ],
            stream: ["messageStart", "contentBlockDelta(toolUse.input)", "contentBlockStop", "messageStop → metadata"],
            notes: [
              "响应是 AWS 二进制 event-stream",
              "system / toolConfig / inferenceConfig 分字段",
              "toolUse / toolResult 内容块",
              "SigV4 或 bearer 签名，区域写进 host",
            ],
          },
        ],
      },
      apiroute: {
        layersLabel: "请求经过的四层",
        layers: [
          { num: "1", title: "Model.Ref", sub: "provider/model + variant" },
          { num: "2", title: "选 API", sub: "catalog 分组 / recommended_api" },
          { num: "3", title: "Protocol", sub: "LLMRequest ⇄ 原生 body" },
          { num: "4", title: "Api 部署", sub: "path + auth + transport" },
        ],
        presetAria: "选择示例模型",
        whyLabel: "为什么选中它",
        targetLabel: "最终请求落点",
        protocolLabel: "协议",
        packageLabel: "Provider 包",
        authLabel: "鉴权 / 元数据",
        ruleLabel: "选择依据",
        presets: [
          {
            id: "openai-responses",
            label: "openai/gpt-5",
            protocol: "Responses",
            api: "responses",
            pkg: "@opencode/ai/providers/openai",
            endpoint: "POST https://api.openai.com/v1/responses",
            auth: "Authorization: Bearer OPENAI_API_KEY",
            rule: "catalog 分组",
            why: "内置目录把 gpt-5 放在 responses 分组；未收录的 ID 也默认走第一个语言 API Responses。",
          },
          {
            id: "openai-chat",
            label: "openai/gpt-audio",
            protocol: "Chat Completions",
            api: "chat-completions",
            pkg: "@opencode/ai/providers/openai",
            endpoint: "POST https://api.openai.com/v1/chat/completions",
            auth: "Authorization: Bearer OPENAI_API_KEY",
            rule: "catalog 分组",
            why: "目录把这 4 个音频/搜索模型列在 chat-completions 分组，状态仍走 OpenAI 官方端点。",
          },
          {
            id: "anthropic-messages",
            label: "anthropic/claude-fable-5",
            protocol: "Anthropic Messages",
            api: "messages",
            pkg: "@opencode/ai/providers/anthropic",
            endpoint: "POST https://api.anthropic.com/v1/messages?beta=true",
            auth: "x-api-key: ANTHROPIC_API_KEY",
            rule: "唯一 API",
            why: "该 Provider 只提供 messages；目录 recommended_api 也是 messages，官方宿主路径带 ?beta=true。",
          },
          {
            id: "google-gemini",
            label: "google/gemini-2.5-pro",
            protocol: "Gemini generateContent",
            api: "generate-content",
            pkg: "@opencode/ai/providers/google",
            endpoint: "POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
            auth: "x-goog-api-key: GEMINI_API_KEY",
            rule: "recommended_api",
            why: "目录把 gemini-2.5-pro 的 recommended_api 标为 generate-content；模型名直接嵌进 URL 路径。",
          },
          {
            id: "google-interactions",
            label: "google/gemini-3.7-flash",
            protocol: "Google Interactions",
            api: "interactions",
            pkg: "@opencode/ai/providers/google",
            endpoint: "POST https://generativelanguage.googleapis.com/v1beta/interactions",
            auth: "x-goog-api-key: GEMINI_API_KEY",
            rule: "recommended_api",
            why: "较新的 Gemini 模型在目录中推荐 interactions；同一个 Google Provider 同时挂载 Gemini 与 Interactions。",
          },
          {
            id: "opencode-gateway",
            label: "opencode/claude-fable-5",
            protocol: "Anthropic Messages",
            api: "messages",
            pkg: "@opencode/ai/providers/opencode",
            endpoint: "POST https://opencode.ai/inference/anthropic/v1/messages",
            auth: "x-api-key: OPENCODE_API_KEY · metadataKey: anthropic",
            rule: "catalog 分组",
            why: "OpenCode 网关的内置目录把 Claude 放在 messages 分组；按协议使用 /inference/anthropic/v1 与对应的鉴权头。",
          },
          {
            id: "compatible-chat",
            label: "corp-gateway/gw-coder",
            protocol: "Chat Completions",
            api: "chat-completions",
            pkg: "@opencode/ai/providers/openai-compatible",
            endpoint: "POST https://llm.corp.example/v1/chat/completions",
            auth: "Authorization: Bearer CORP_GATEWAY_API_KEY",
            rule: "首个语言 API",
            why: "通用包语言列表第一项是 Chat Completions；未收录的自定义模型默认使用第一个 API。",
          },
          {
            id: "compatible-responses",
            label: "corp-gateway/gw-responses-model",
            protocol: "Responses",
            api: "responses",
            pkg: "@opencode/ai/providers/openai-compatible/responses",
            endpoint: "POST https://llm.corp.example/v1/responses",
            auth: "Authorization: Bearer CORP_GATEWAY_API_KEY",
            rule: "包入口强制",
            why: "package 指向 /responses 子路径，Provider.entrypoint 强制选中 Responses，无需额外配置。",
          },
        ],
      },
      apicompat: {
        reset: "重置",
        previewLabel: "请求预览（简化）",
        note: "真实实现中，这些字段写在 providers.<id>.compatibility 或模型级 compatibility；预览只保留关键字段，省略其余消息与参数。",
        settings: {
          maxTokensField: {
            label: "输出上限字段",
            hint: "宿主只认 max_tokens 时切过去",
            options: { max_completion_tokens: "max_completion_tokens", max_tokens: "max_tokens" },
          },
          reasoningField: {
            label: "推理回放字段",
            hint: "历史助手消息带哪个推理字段",
            options: { none: "不发", reasoning_content: "reasoning_content", reasoning: "reasoning" },
          },
          streamUsage: {
            label: "流式用量",
            hint: "关掉 stream_options.include_usage",
            options: { off: "关", on: "开" },
          },
          requireAssistantAfterTool: {
            label: "工具后补 assistant",
            hint: "工具结果后插入一条 assistant 消息",
            options: { off: "关", on: "开" },
          },
          cacheFormat: {
            label: "显式缓存标记",
            hint: "cache_control 放哪些位置",
            options: { none: "不放", anthropic: "anthropic：tools+system+messages", alibaba: "alibaba：system+messages" },
          },
        },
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
        "nav.api": "API Compatibility",
        "nav.demo": "Context demo",
        "nav.lab": "Runtime lab",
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
        lab: "Runtime lab…",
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
      progress: {
        markRead: "Mark read",
        readMark: "Read ✓",
        markTitle: "Mark this chapter as read",
        unreadTitle: "Click to mark unread",
        moduleLabel: "Reading progress",
        moduleCount: (done, total) => `${done} / ${total} read`,
        summary: (done, total, remaining) => `${done} / ${total} chapters read · ~${remaining} min left`,
        overall: (done, total) => `${done} / ${total} chapters read`,
        resumePrefix: "Continue reading: ",
        resumeAria: (title) => `Continue reading: ${title}`,
      },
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
      lab: {
        runtimeflow: {
          kicker: "Linked scenario",
          note: "A parent spawns a subagent, and the subagent runs a shell command in the background: watch two reports and two wake-ups connect. Click a step or use Previous / Next to move frame by frame.",
          parentTag: "Parent session",
          childTag: "Child session · subagent",
          jobsTag: "Background jobs & Shell",
          parentHistory: "Main conversation history",
          jobTableShort: "job table",
          parentContext: (n) => `context ~${n}`,
          childContext: (n) => `context ~${n}`,
          inboxLabel: "Inbox / synthetic messages",
          emptyInbox: "(empty)",
          doorbellQuiet: "doorbell: quiet",
          doorbellRing: "doorbell: ring → wake",
          childId: "parentID = ses_parent",
          childFresh: "fresh history",
          statusRunning: "Running",
          statusIdleHeld: "Idle but held",
          statusWaking: "Woken by shell completion notice",
          statusReported: "Reported to parent",
          statusDone: "Final report complete",
          parentStatus: [
            "In a Step: calling subagent",
            "Step ended, idle",
            "Received running report, woken",
            "Waiting for the child's final result",
            "Idle",
            "Received final report, woken",
          ],
          parentCall: "subagent call → ses_child",
          report1: 'report #1 · state="running"',
          report2: 'report #2 · state="completed"',
          reportWait: "- shell (sh_3f9a2c): npm test -- --runInBand",
          childShellNotice: "Synthetic message: shell completed (wake: true)",
          childShellDone: "Read the shell result, continuing",
          jobsSubagentLabel: "subagent Job",
          jobsShellLabel: "shell Job",
          jobSubagentId: "id = ses_child",
          jobShellId: "shellID = sh_3f9a2c",
          statusJobRunning: "running",
          statusJobHeld: "running · held",
          statusJobCompleted: "completed",
          jobRowWaiting: "Not settled yet",
          jobRowSettled: "Notice consumed / row deleted",
          shellOutput: "Output file: <data>/shell/<projectID>/sh_3f9a2c….out (streaming)",
          shellCommand: "Command: npm test -- --runInBand",
          rail: ["Spawn subagent", "Start background shell", "First report: running", "Shell completes", "Child wraps up", "Final report: completed"],
          steps: [
            {
              title: "Parent session calls subagent",
              body: "The tool returns a sessionID immediately; the child session starts with fresh context and inherits only Location / permissions / metadata. SubagentJob is written to the job table keyed by childSessionID and starts running.",
            },
            {
              title: "Child session starts a background shell",
              body: "The child's shell tool starts a non-interactive command with background: true: it returns a shellID and output file path, and writes a shell Job whose notification_id points at the completion notice. The child's Step can continue.",
            },
            {
              title: "First turn ends with work still outstanding",
              body: "The subagent's turn ended, but the child still has an unfinished background shell. SubagentReport sees a non-empty SessionBackground.outstanding, sends a state=\"running\" synthetic report with a wait list, and the parent's doorbell rings while the SubagentJob stays held.",
            },
            {
              title: "Background shell completes",
              body: "When the shell exits, the shell Job settles as completed; a synthetic notice is admitted to the child with wake: true and rings the child's doorbell inside the commit transaction. The parent is not disturbed at this point.",
            },
            {
              title: "Child wakes up and wraps up",
              body: "On its next Step the child reads the shell completion notice and its result, then continues with its own context, tools and instructions. The parent only has the earlier running report.",
            },
            {
              title: "Final report: completed",
              body: "The child becomes idle again, finds no outstanding work, and sends the final state=\"completed\" synthetic report. The parent wakes and consumes the notice; the SubagentJob settles, and the job row is deleted once the notification is acknowledged.",
            },
          ],
          stepOf: (i, n) => `Step ${i} / ${n}`,
          prev: "Previous",
          next: "Next",
          reset: "Back to start",
          sourceNote: "shell.ts · session/subagent-completion.ts · session/execution/subagent-report.ts · job.ts",
        },
        jobflow: {
          kicker: "Job lifecycle microscope",
          note: "Teaching simulation; no real commands run. Watch a background: true shell command go from jobs.start() to a notification or wait result, and which state the job table restores after a server restart.",
          parentTag: "Parent session",
          jobTableTag: "job table / background work",
          flowLabel: "Job state flow",
          jobId: "sh_7c4e91a2b3d4",
          notificationId: "msg_9f2a01",
          sessionId: "ses_parent",
          shellId: "sh_7c4e91a2b3d4",
          command: "npm run build -- --watch",
          flowNodes: ["start()", "job table", "run", "settle", "notice / wait", "parent"],
          phaseLabels: {
            idle: "Waiting to start",
            running: "Running in background",
            notified: "Notice admitted; waiting for parent to consume",
            done: "Woken and consumed",
            waitDelivered: "Result taken by wait",
          },
          parentStatus: {
            idle: "Idle: no background task started yet",
            running: "The tool immediately returns a background notice; the current Step can finish or do other work",
            notified: "Synthetic message received (wake: true), doorbell rings → next Step reads the command result",
            done: "Notice consumed: completeBackground() deletes the notification row and the job is settled",
            waitDelivered: "wait() receives the result directly and returns it inline; no synthetic notice and no doorbell",
          },
          doorbellQuiet: "doorbell: quiet",
          doorbellRing: "doorbell: ring",
          inboxLabel: "Inbox synthetic",
          inboxEmpty: "(empty)",
          syntheticLabel: "synthetic · source=shell",
          syntheticBody: "Command npm run build -- --watch completed (exit 0); the result text is admitted with the notice.",
          waitArmed: "wait() registered: the caller takes the result and notification is skipped",
          waitDeliveredChip: "wait() took the result",
          waitNone: "wait() not registered",
          inlineResult: "Inline result: exit 0 · build finished in 4.2s",
          jobEmpty: "The job table is empty: no background work waiting to settle.",
          jobFields: {
            notification: "notification_id (primary key)",
            id: "id / shellID",
            kind: "kind",
            status: "status",
            recovery: "recovery (JSON)",
            durable: "persistence",
          },
          jobRecovery: '{"kind":"shell","sessionID":"ses_parent","shellID":"sh_7c4e91a2b3d4","command":"npm run build -- --watch"}',
          jobDurable: "When backgrounded, the row is persisted before the run is forked",
          jobRowWaiting: "Running; durable row retained",
          jobRowCompleted: "Settled; notification not yet acknowledged",
          jobRowRemoved: "After acknowledgement, the job row is deleted",
          jobRowWait: "Result taken by wait; notification row cleaned up",
          restartedTag: "Restarted · reattached / rehydrate",
          restartNote: "Restart recovery: in-memory Agents / Deferreds are gone, while the running row in the job table survives. Daemon-backed shell commands are reattached to a Job by the new server (daemon handoff); a subagent Job is rehydrated as held under its original notificationID.",
          buttons: {
            start: "Start background command (background: true)",
            complete: "Let the command finish",
            ack: "Parent consumes the notice",
            armWait: "Parent calls wait()",
            waitArmed: "wait() registered",
            restart: "Simulate server restart",
            reset: "Reset",
          },
          logs: {
            init: "No background task started yet.",
            start: "jobs.start(): persist the job row (notification_id = msg_9f2a01) first, then fork the run; the shell tool returns shellID and output path immediately and tells the model not to poll.",
            wait: "The parent calls jobs.wait({ id }) and registers as a result collector; when the command finishes the result is returned inline and the notice is skipped.",
            restart: "Simulated server restart: the in-memory registry is cleared; the new server reads the job table, rehydrates / reattaches, and the task keeps running under the same notificationID.",
            completeNotify: "Command finished: job settles as completed; notify() writes a synthetic message under notificationID with wake: true, ringing the parent doorbell in the same commit transaction.",
            completeWait: "Command finished: wait() claims and returns the result (delivered = true); no synthetic notice is sent, the entry is removed, and the job row is cleaned up on acknowledgement.",
            ack: "On its next Step the woken parent reads the synthetic message; completeBackground(notificationID) deletes the job row and releases held work.",
            reset: "Demo reset.",
          },
          sourceNote: "job.ts · session/execution/subagent-report.ts · tool/plugin/shell.ts (notify / startJob) · session/background.ts",
        },
        shelllab: {
          kicker: "Shell execution lab",
          note: "Teaching simulation; no real commands run: walk from command parsing to permission evaluation, non-interactive execution, truncation to disk, or timeout-to-background.",
          presetsLabel: "Pick a command",
          stages: ["Parse", "Permission", "Execute", "Output"],
          presets: {
            git: {
              title: "Read-only check",
              summary: "Two subcommands each produce a shell request: one hits a saved rule, the other asks by default for you to decide.",
            },
            build: {
              title: "Multiple subcommands + approvals",
              summary: "rm -rf dist and npm run build are evaluated separately; each asks, and save prefixes are written only on always.",
            },
            server: {
              title: "Long command to background",
              summary: "Foreground waits 2 minutes by default, then jobs.background() moves it to the background; background: true returns immediately.",
            },
            external: {
              title: "Directory outside project",
              summary: "Arguments resolve to a directory outside the project: external_directory is requested first, then shell.",
            },
            opaque: {
              title: "Unparseable command",
              summary: "Command substitution cannot be verified statically: with no deny rule, requests are external_directory: * plus the raw command, never saveable.",
            },
            verbose: {
              title: "Large output",
              summary: "The preview keeps roughly the head and tail halves within tool_output limits, cuts the middle, and points to the full output file.",
            },
          },
          commandLabel: "Command",
          parsedTitle: "① Parse: subcommands and permission requests",
          parsedLead: "ShellPermissions.requests() splits the command into subcommands and directory requests; parse failure takes the opaque branch.",
          requestsTitle: "Generated requests",
          requestAction: "action",
          requestResource: "resource",
          requestEffect: "effect",
          requestSave: "save",
          saveNone: "not saveable",
          resolvedAuto: "Allowed by rule",
          resolvedOnce: "Allowed once",
          resolvedAlways: "Allowed always",
          resolvedReject: "Rejected",
          permissionTitle: "② Permission evaluation: Permission.assert per request",
          permissionLead: "Requests are handled in order; allow passes, ask suspends for your decision, reject stops the tool call immediately.",
          currentAsk: "Current pending request",
          alreadyResolved: "Handled",
          once: "Allow once",
          always: "Allow always",
          reject: "Reject",
          alwaysUnavailable: "This request has no saveable pattern (save = undefined), so it cannot be allowed always.",
          permissionRejectedTitle: "Permission denied",
          permissionRejectedBody: "A denial error is returned and the command never starts; the model sees the rejection on the next Step.",
          checkPermission: "Check permissions →",
          reset: "Reset",
          executeTitle: "③ Execute: non-interactive pipe subprocess",
          executeLead: "After permissions pass the command starts; the shell tool is not a PTY, and stdout/stderr are merged into a capture file.",
          executeBtn: "Run command",
          modeLabel: "Long-command mode",
          modeForeground: "Foreground wait (moves to background after 2 min)",
          modeBackground: "background: true (returns immediately)",
          shellLabel: "Shell selection",
          shellValue: "compatible shell (fish / nu filtered in compat mode)",
          cwdLabel: "Working directory",
          cwdValue: "/work/app (inside the project)",
          envTitle: "Non-interactive environment (NON_INTERACTIVE_ENV)",
          envValue: "TERM=dumb · NO_COLOR=1 · PAGER=cat · GIT_TERMINAL_PROMPT=0 · …",
          envNote: "Prevents pagers, interactive prompts, ANSI colours and progress bars from hanging or polluting captured output.",
          outputTitle: "④ Output: capture, truncation, or backgrounding",
          outputLead: "Exit code and captured output return to the tool call; oversized output keeps the head and tail, while the full content stays in the output file.",
          exitLabel: "exit code",
          outputPreview: "Preview the model sees",
          fullOutputLabel: "Full output file",
          retentionLabel: "Retention",
          retentionValue: "7 days (shell output capture)",
          truncatedNote: "Preview exceeds 2,000 lines / 50 KiB: about half the head and half the tail are kept with a cut note in the middle; the full output is in sh_*.out.",
          cutNote: (lines, totalLines, size) => `[lines ${lines} of ${totalLines} cut (${size}); full output saved to sh_5d1c0a9e7b22.out]`,
          backgroundTitle: "Moved to a background job",
          backgroundBodyFg: "Foreground wait hit the default 120-second timeout: the tool calls jobs.background() and moves the task to the background so the current Step no longer blocks.",
          backgroundBodyBg: "background: true: the tool returns shellID and the output file path immediately, and the current Step can continue.",
          backgroundJob: "Job id = shellID = sh_3f9a2c7d1e04",
          backgroundNotice: "When the command finishes, a synthetic notice is admitted with wake: true and rings the parent doorbell; continue in the jobflow lab.",
          backgroundOutput: "Output still streaming to: <data>/shell/<projectID>/sh_3f9a2c7d1e04.out",
          viewJobflow: "Continue in Job lifecycle →",
          sideTitle: "Execution plane constants",
          sideRules: "Newly saved rules this session",
          noSavedRules: "No newly saved rules yet",
          sideFile: "Output capture file",
          sideFileValue: "<data>/shell/<projectID>/sh_<id>.out (0600)",
          sideRetention: "Memory keeps the 25 most recent exited processes (EXITED_LIMIT); files are cleaned after 7 days. Persistent terminals are a different channel.",
          reasons: {
            savedRule: "Hit a saved rule (e.g. shell git status* → allow)",
            defaultAsk: "No matching rule; ask by default",
            external: "Path lies outside the project; external directory is checked first",
            opaqueExternal: "Cannot analyze which directories the command may reach; ask for all external directories",
            opaqueShell: "The raw command is requested as-is; save = undefined",
          },
          outputs: {
            git: [" M packages/core/src/shell.ts", "?? notes.md", " 1 file changed, 4 insertions(+)"],
            build: ["removed dist/", "> build", "> vite build", "✓ 42 modules transformed", "dist/index.html  1.2 kB"],
            external: ['{ "owner": "platform", "timeout": 30 }'],
            opaque: ["(teaching simulation runs no command; real output depends on .env)"],
            verboseHead: ["src/a.ts:12: ERROR missing semicolon", "src/a.ts:41: ERROR unexpected token", "src/b.ts:8: ERROR cannot find name 'x'", "…"],
            verboseTail: ["src/z.ts:302: ERROR type mismatch", "src/z.ts:319: ERROR unused variable", "src/z.ts:340: ERROR expected ';'"],
          },
          sourceNote: "tool/plugin/shell.ts · core/shell.ts · shell/{permissions,capture,result}.ts · tool-output.ts",
        },
        subagentlab: {
          kicker: "Subagent orchestration bench",
          note: "Teaching simulation; no real commands run: spawn a child session, start a background shell inside it, toggle subagent_join, continue the conversation and compact the parent.",
          parentTag: "Parent session",
          childTag: "Child session · subagent",
          childId: "parentID = ses_parent · agent = explore",
          parentContext: (n) => `context ~${n}`,
          childContext: (n) => `context ~${n}`,
          freshHistory: "Fresh history (does not inherit parent history)",
          independent: "Independent tools / instructions / compaction",
          childEmpty: "No subagent spawned yet",
          parentHistory: "Main conversation history",
          callChip: "subagent call → ses_child",
          checkpointChip: "checkpoint + <subagents> list",
          reportChip: (i, state) => `report #${i} · ${state}`,
          followUpChip: "Follow-up: same sessionID",
          parentTokensLabel: (n) => `~${n} tokens (illustrative)`,
          status: {
            none: "Not created",
            running: "Running",
            reported: "Reported",
            held: "Idle but held",
            waking: "Woken by shell completion notice",
            reportedRunning: "Sent running report; waiting on background work",
          },
          subagentJob: "SubagentJob",
          shellJob: "Child shell Job",
          jobNone: "none",
          jobRunning: "running",
          jobHeld: "running · held",
          jobCompleted: "completed",
          shellNone: "Not started",
          shellRunning: "running (npm test -- --runInBand)",
          shellCompleted: "completed",
          shellOutput: "sh_7c4e91a2.out · background output",
          reportsTitle: "Synthetic messages received by the parent",
          reportsEmpty: "No reports yet. After spawning a subagent, a synthetic report fires whenever the child goes idle.",
          reportRunningTitle: 'report #1 · state="running"',
          reportDoneTitle: (n) => `report #${n} · state="completed"`,
          reportBodyRunning: "Located the failing test file and waiting for the test command output.\nBackground work still running:\n- shell (sh_7c4e91a2): npm test -- --runInBand",
          reportBodyDone: "Test failures are two boundary cases in tokenizer.test.ts; fix suggestions are included.",
          reportNote: "Contains only the result text and still-running background items — no child history, tool calls or reasoning.",
          parentCompactionTitle: "<subagents> block (compaction_jobs on)",
          compactionNone: "Parent not compacted yet; there is no <subagents> block.",
          compactionLine: (status) => `- ses_child (explore, ${status}): inspect repo`,
          compactionNote: "All running direct children are listed, plus up to 10 recently idle ones, capped at 20 total.",
          jobShelfTitle: "Background work held by the child",
          buttons: {
            spawn: "Spawn subagent",
            childShell: "Child starts a background shell",
            finishTurn: "Child ends this turn",
            completeShell: "Complete the child's shell",
            finalize: "Child reads result and sends final report",
            followup: "Follow up with same sessionID",
            compact: "Compact parent session",
            joinOn: "subagent_join: on",
            joinOff: "subagent_join: off",
            reset: "Reset",
          },
          logs: {
            init: "No subagent yet. Click “Spawn subagent” and notice the parent and child each maintain their own context.",
            spawn: "Parent calls subagent: receives a sessionID immediately. The child inherits Location / permissions / metadata, but its history starts from zero.",
            childShell: "Child calls shell({ background: true }): returns a shellID and starts a shell Job; the child can keep going in its Step.",
            reportRunning: "Child's turn ended with an outstanding shell Job: sends a state=\"running\" synthetic report with a wait list, the parent wakes, and the SubagentJob stays held.",
            joinHeld: "subagent_join is on: the child still has background work, so it holds the report. SubagentJob stays held until blockers clear.",
            reportDone: (covered) => `Child is truly idle: sends the final state="completed" synthetic report (covering ${covered} turns), and the parent wakes.`,
            completeShell: "Child's shell Job completes: a synthetic notice is admitted with wake: true and rings the child doorbell; the child wakes while the parent stays undisturbed.",
            finalizeJoin: "Child reads the shell result and wraps up; with subagent_join on it sends only this final report (no wait list).",
            finalize: "Child reads the shell result and wraps up; with no blockers left it sends the final state=\"completed\" report.",
            followup: "Parent follows up with the same sessionID: the child starts another round (history continues, context stays isolated); the parent only pays one call overhead.",
            compactOn: (running) => `Parent compaction lands: history rewrites to a checkpoint; the <subagents> block keeps the child ID and state (currently ${running ? "running" : "idle"}), so follow-ups still work.`,
            compactOff: "Parent compaction lands: no subagent yet, so the checkpoint has no <subagents> block.",
            joinToggle: (on) => on
              ? "subagent_join enabled: the subagent waits for its own non-durable background work before reporting, and reports no longer carry state=\"running\" or a wait list."
              : "subagent_join disabled: the subagent reports as soon as it is idle; if background work remains the report carries state=\"running\" and a wait list, followed by another report when truly idle.",
            reset: "Bench reset.",
          },
          sourceNote: "tool/plugin/subagent.ts · session/subagent-job.ts · session/execution/subagent-report.ts · session/subagent-completion.ts · session/background.ts · session/compaction-subagents.ts",
        },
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
      apitour: {
        title: "Three small demos first",
        sub: "One view at a time — understand the differences before reading the long text.",
        badge: "3 demos",
        tabAria: "Choose a demo",
        tabs: [
          { id: "apiprotocol", label: "Protocol shapes", hint: "One conversation across five protocols; stream events and key differences are folded away." },
          { id: "apiroute", label: "Model routing", hint: "Pick an example model to see why it selects a protocol and where the request lands." },
          { id: "apicompat", label: "Compatibility switches", hint: "Flip switches for an OpenAI-compatible host and watch the request body change." },
        ],
        foldLabel: "Show: stream events and key differences",
      },
      apiprotocol: {
        publicLabel: "Common LLMRequest",
        wireLabel: "Encoded request",
        streamLabel: "Streaming response",
        diffLabel: "Key differences to remember",
        tabAria: "Choose protocol",
        publicRows: [
          { tag: "system", text: "You are OpenCode. You can call tools." },
          { tag: "user", text: "Fix the failing test" },
          { tag: "assistant", text: "Reason first → call run_shell({ command: \"bun test\" })" },
          { tag: "tool", text: "run_shell returns: 2 failed" },
        ],
        protocols: [
          {
            id: "chat",
            label: "Chat Completions",
            badge: "chat-completions",
            wire: [
              { field: "messages[0]", shape: '{ role: "system", content: "…" }' },
              { field: "messages[1]", shape: '{ role: "user", content: "…" }' },
              { field: "messages[2]", shape: '{ role: "assistant", tool_calls: [...], reasoning_content: "…" }' },
              { field: "messages[3]", shape: '{ role: "tool", tool_call_id: "call_1", content: "…" }' },
            ],
            stream: ["data: { choices[0].delta }", "tool_calls argument fragments", "finish_reason", "[DONE]"],
            notes: [
              "Flat messages array; system lives in messages too",
              "Tool result is role: \"tool\" + tool_call_id",
              "SSE data: chunks terminated by [DONE]",
              "Most compatibility switches: maxTokensField, reasoningField…",
            ],
          },
          {
            id: "responses",
            label: "Responses",
            badge: "responses",
            wire: [
              { field: "input[0]", shape: '{ type: "message", role: "developer", content: "…" }' },
              { field: "input[1]", shape: '{ type: "message", role: "user", content: [input_text] }' },
              { field: "input[2..3]", shape: 'reasoning item + { type: "function_call", call_id, name, arguments }' },
              { field: "input[4]", shape: '{ type: "function_call_output", call_id, output: "…" }' },
            ],
            stream: ["response.output_item.added", "response.function_call_arguments.delta", "response.output_item.done", "response.completed"],
            notes: [
              "Typed input items with named events",
              "System becomes the first developer message in input",
              "Default store: false; replay encrypted reasoning",
              "Supports /responses/compact, WebSocket and async tools",
            ],
          },
          {
            id: "messages",
            label: "Anthropic Messages",
            badge: "messages",
            wire: [
              { field: "system", shape: '[{ type: "text", text: "…", cache_control? }]' },
              { field: "messages[0]", shape: '{ role: "user", content: [{ type: "text", text: "…" }] }' },
              { field: "messages[1]", shape: '{ role: "assistant", content: [thinking, tool_use] }' },
              { field: "messages[2]", shape: '{ role: "user", content: [{ type: "tool_result", tool_use_id, content }] }' },
            ],
            stream: ["message_start", "content_block_start(tool_use)", "content_block_delta(input_json_delta)", "content_block_stop → message_stop"],
            notes: [
              "System is a top-level field, not in messages",
              "Everything is a block: text / image / thinking / tool_use",
              "Streaming uses named SSE events",
              "Explicit cache_control, at most 4 breakpoints",
            ],
          },
          {
            id: "gemini",
            label: "Gemini",
            badge: "generate-content",
            wire: [
              { field: "systemInstruction", shape: '{ parts: [{ text: "…" }] }' },
              { field: "contents[0]", shape: '{ role: "user", parts: [{ text: "…" }] }' },
              { field: "contents[1]", shape: '{ role: "model", parts: [thought, functionCall] }' },
              { field: "contents[2]", shape: '{ role: "user", parts: [{ functionResponse: { … } }] }' },
            ],
            stream: ["candidates[0].content.parts", "text / functionCall deltas", "finishReason", "usageMetadata (+ continuationToken)"],
            notes: [
              "Model name lives in the URL path",
              "Roles are user / model and content is parts",
              "functionCall / functionResponse pair up",
              "Truncated output resumes with continuationToken",
            ],
          },
          {
            id: "converse",
            label: "Bedrock Converse",
            badge: "converse",
            wire: [
              { field: "system", shape: '[{ text: "…" }]' },
              { field: "messages[0]", shape: '{ role: "user", content: [{ text: "…" }] }' },
              { field: "messages[1]", shape: '{ role: "assistant", content: [reasoningContent, toolUse] }' },
              { field: "messages[2]", shape: '{ role: "user", content: [{ toolResult: { … } }] }' },
            ],
            stream: ["messageStart", "contentBlockDelta(toolUse.input)", "contentBlockStop", "messageStop → metadata"],
            notes: [
              "Responses use AWS binary event-stream framing",
              "system / toolConfig / inferenceConfig are separate fields",
              "toolUse / toolResult content blocks",
              "SigV4 or bearer signing; region lives in the host",
            ],
          },
        ],
      },
      apiroute: {
        layersLabel: "Four layers a request passes through",
        layers: [
          { num: "1", title: "Model.Ref", sub: "provider/model + variant" },
          { num: "2", title: "Pick API", sub: "catalog group / recommended_api" },
          { num: "3", title: "Protocol", sub: "LLMRequest ⇄ native body" },
          { num: "4", title: "Api binding", sub: "path + auth + transport" },
        ],
        presetAria: "Choose example model",
        whyLabel: "Why this one",
        targetLabel: "Final request target",
        protocolLabel: "Protocol",
        packageLabel: "Provider package",
        authLabel: "Auth / metadata",
        ruleLabel: "Selection rule",
        presets: [
          {
            id: "openai-responses",
            label: "openai/gpt-5",
            protocol: "Responses",
            api: "responses",
            pkg: "@opencode/ai/providers/openai",
            endpoint: "POST https://api.openai.com/v1/responses",
            auth: "Authorization: Bearer OPENAI_API_KEY",
            rule: "Catalog group",
            why: "The bundled catalog puts gpt-5 in the responses group; unknown IDs also default to the first language API, Responses.",
          },
          {
            id: "openai-chat",
            label: "openai/gpt-audio",
            protocol: "Chat Completions",
            api: "chat-completions",
            pkg: "@opencode/ai/providers/openai",
            endpoint: "POST https://api.openai.com/v1/chat/completions",
            auth: "Authorization: Bearer OPENAI_API_KEY",
            rule: "Catalog group",
            why: "The catalog lists these 4 audio/search models under chat-completions while still using OpenAI's official endpoint.",
          },
          {
            id: "anthropic-messages",
            label: "anthropic/claude-fable-5",
            protocol: "Anthropic Messages",
            api: "messages",
            pkg: "@opencode/ai/providers/anthropic",
            endpoint: "POST https://api.anthropic.com/v1/messages?beta=true",
            auth: "x-api-key: ANTHROPIC_API_KEY",
            rule: "Only API",
            why: "This Provider serves only messages; the catalog recommends messages too, and the official host path carries ?beta=true.",
          },
          {
            id: "google-gemini",
            label: "google/gemini-2.5-pro",
            protocol: "Gemini generateContent",
            api: "generate-content",
            pkg: "@opencode/ai/providers/google",
            endpoint: "POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
            auth: "x-goog-api-key: GEMINI_API_KEY",
            rule: "recommended_api",
            why: "The catalog marks gemini-2.5-pro's recommended_api as generate-content; the model name is embedded in the URL path.",
          },
          {
            id: "google-interactions",
            label: "google/gemini-3.7-flash",
            protocol: "Google Interactions",
            api: "interactions",
            pkg: "@opencode/ai/providers/google",
            endpoint: "POST https://generativelanguage.googleapis.com/v1beta/interactions",
            auth: "x-goog-api-key: GEMINI_API_KEY",
            rule: "recommended_api",
            why: "Newer Gemini models recommend interactions in the catalog; the same Google Provider mounts both Gemini and Interactions.",
          },
          {
            id: "opencode-gateway",
            label: "opencode/claude-fable-5",
            protocol: "Anthropic Messages",
            api: "messages",
            pkg: "@opencode/ai/providers/opencode",
            endpoint: "POST https://opencode.ai/inference/anthropic/v1/messages",
            auth: "x-api-key: OPENCODE_API_KEY · metadataKey: anthropic",
            rule: "Catalog group",
            why: "The OpenCode gateway's bundled catalog groups Claude under messages; it uses /inference/anthropic/v1 and the matching auth header.",
          },
          {
            id: "compatible-chat",
            label: "corp-gateway/gw-coder",
            protocol: "Chat Completions",
            api: "chat-completions",
            pkg: "@opencode/ai/providers/openai-compatible",
            endpoint: "POST https://llm.corp.example/v1/chat/completions",
            auth: "Authorization: Bearer CORP_GATEWAY_API_KEY",
            rule: "First language API",
            why: "The generic package lists Chat Completions first; custom models missing from a catalog fall back to the first API.",
          },
          {
            id: "compatible-responses",
            label: "corp-gateway/gw-responses-model",
            protocol: "Responses",
            api: "responses",
            pkg: "@opencode/ai/providers/openai-compatible/responses",
            endpoint: "POST https://llm.corp.example/v1/responses",
            auth: "Authorization: Bearer CORP_GATEWAY_API_KEY",
            rule: "Package entrypoint forces it",
            why: "package points to the /responses subpath; Provider.entrypoint forces Responses without extra configuration.",
          },
        ],
      },
      apicompat: {
        reset: "Reset",
        previewLabel: "Request preview (simplified)",
        note: "In the real implementation these fields live under providers.<id>.compatibility or model-level compatibility; the preview keeps only key fields and omits other messages and parameters.",
        settings: {
          maxTokensField: {
            label: "Output limit field",
            hint: "Switch when the host only accepts max_tokens",
            options: { max_completion_tokens: "max_completion_tokens", max_tokens: "max_tokens" },
          },
          reasoningField: {
            label: "Reasoning replay field",
            hint: "Which reasoning field historical assistant messages carry",
            options: { none: "Omit", reasoning_content: "reasoning_content", reasoning: "reasoning" },
          },
          streamUsage: {
            label: "Stream usage",
            hint: "Turns off stream_options.include_usage",
            options: { off: "Off", on: "On" },
          },
          requireAssistantAfterTool: {
            label: "Assistant after tool",
            hint: "Inserts an assistant message after tool results",
            options: { off: "Off", on: "On" },
          },
          cacheFormat: {
            label: "Explicit cache markers",
            hint: "Where cache_control markers go",
            options: { none: "None", anthropic: "anthropic: tools+system+messages", alibaba: "alibaba: system+messages" },
          },
        },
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
    if (route.view === "lab") return "#/lab" + anchor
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
      if (parts[0] === "lab") return { view: "lab", moduleId: "", anchor: parts.slice(1).join("/") || "" }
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

  let revealBeforeHook = null
  const revealId = (id, smooth) => {
    if (!id || id === "top" || id.endsWith("-top")) {
      if (pageKind === "split") {
        viewBy("module", "context")?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "instant" })
      } else {
        window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "instant" })
      }
      return true
    }
    if (revealBeforeHook) revealBeforeHook(id)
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
      trackReadingProgress()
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
            : pageKind === "lab"
              ? "lab"
              : pageKind === "module" && moduleId === "api"
                ? "api"
                : "modules"
    for (const link of topnavLinks) {
      const active = link.dataset.nav === navKey
      link.classList.toggle("active", active)
      if (active) link.setAttribute("aria-current", "page")
      else link.removeAttribute("aria-current")
    }
    if (searchInput) {
      const searchText = I18N[lang].search
      searchInput.disabled = pageKind === "split" || pageKind === "lab"
      searchInput.placeholder =
        pageKind === "split"
          ? searchText.split
          : pageKind === "lab"
            ? searchText.lab
            : pageKind === "hub"
              ? searchText.hub
              : pageKind === "cheatsheet"
                ? searchText.cheatsheet
                : searchText.module
      if (pageKind === "split" || pageKind === "lab") searchInput.blur()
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
      recordRouteReading(route)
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
    recordRouteReading(route)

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
        trackReadingProgress()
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

  // ── reading progress, resume & read-state UI ─────────────────────────────
  const PROGRESS_KEY = "opencode-context-doc-progress"
  const loadProgress = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "null")
      if (raw && typeof raw === "object") {
        const read = raw.read && typeof raw.read === "object" ? raw.read : {}
        const last =
          raw.last && typeof raw.last === "object" && typeof raw.last.slug === "string" ? raw.last : null
        return { read: { ...read }, last }
      }
    } catch {
      /* ignore */
    }
    return { read: {}, last: null }
  }
  let progressState = loadProgress()
  const saveProgress = () => {
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(progressState))
    } catch {
      /* ignore */
    }
  }
  const isChapterRead = (slug) => Boolean(slug && progressState.read[slug])
  const publishedModules = () => (docData.modules ?? []).filter((item) => item.kind !== "meta")
  const chapterMinutesOf = (slug) => Number(chapterBySlug.get(slug)?.minutes) || 0
  const moduleProgressOf = (module) => {
    const slugs = module?.chapterSlugs ?? []
    let done = 0
    let remaining = 0
    for (const slug of slugs) {
      if (isChapterRead(slug)) done++
      else remaining += chapterMinutesOf(slug)
    }
    return { done, total: slugs.length, remaining }
  }
  const setLastReading = (module, slug, href) => {
    if (!slug || !chapterBySlug.has(slug)) return
    const prev = progressState.last
    const nextHref = href || `#/m/${module}/ch-${slug}`
    if (prev && prev.slug === slug && prev.module === module && prev.href === nextHref) return
    progressState.last = { module, slug, href: nextHref, ts: Date.now() }
    saveProgress()
    applyResumeUI()
  }
  const chapterSlugFromAnchor = (anchor) => {
    if (!anchor) return ""
    if (anchor.startsWith("ch-")) return anchor.slice(3)
    const el = doc.getElementById(anchor)
    return el?.closest?.("[data-chapter-doc]")?.dataset.chapterDoc || ""
  }
  let activeChapterSlug = ""
  let activeModuleId = ""
  const recordRouteReading = (route) => {
    if (route.view !== "module" || !route.moduleId) {
      activeChapterSlug = ""
      activeModuleId = ""
      return
    }
    activeModuleId = route.moduleId
    if (!route.anchor) {
      activeChapterSlug = ""
      return
    }
    const slug = chapterSlugFromAnchor(route.anchor)
    activeChapterSlug = slug || ""
    if (slug && chapterBySlug.get(slug)?.module === route.moduleId) {
      setLastReading(route.moduleId, slug, routeHref(route))
    }
  }
  const applyReadUI = () => {
    const t = I18N[lang].progress
    for (const docEl of $$("[data-chapter-doc]")) {
      docEl.classList.toggle("is-read", isChapterRead(docEl.dataset.chapterDoc))
    }
    for (const button of $$("[data-read-toggle]")) {
      const read = isChapterRead(button.dataset.readToggle)
      button.classList.toggle("is-read", read)
      button.setAttribute("aria-pressed", read ? "true" : "false")
      button.textContent = read ? t.readMark : t.markRead
      button.title = read ? t.unreadTitle : t.markTitle
    }
    for (const link of $$("[data-toc-chapter]")) {
      link.classList.toggle("is-read", isChapterRead(link.dataset.tocChapter))
    }
    for (const card of $$(".chapter-card[data-card]")) {
      const read = isChapterRead(card.dataset.card)
      card.classList.toggle("is-read", read)
      const badge = $(".card-read", card)
      if (badge) badge.hidden = !read
    }
  }
  const applyModuleCardsProgress = () => {
    const t = I18N[lang].progress
    for (const el of $$("[data-progress-module]")) {
      const module = moduleById.get(el.dataset.progressModule)
      if (!module || !module.chapterSlugs?.length) {
        el.hidden = true
        continue
      }
      const p = moduleProgressOf(module)
      const label = $(".mp-label", el)
      const count = $(".mp-count", el)
      const fill = $(".mp-fill", el)
      if (label) label.textContent = t.moduleLabel
      if (count) count.textContent = t.moduleCount(p.done, p.total)
      if (fill) fill.style.width = p.total ? `${(p.done / p.total) * 100}%` : "0%"
      el.hidden = false
    }
  }
  const applyModuleSummary = () => {
    const t = I18N[lang].progress
    for (const el of $$("[data-module-progress-summary]")) {
      const id = el.closest(".spa-view")?.dataset.module
      const module = moduleById.get(id)
      if (!module || !module.chapterSlugs?.length) {
        el.hidden = true
        continue
      }
      const p = moduleProgressOf(module)
      el.textContent = t.summary(p.done, p.total, Math.round(p.remaining))
      el.hidden = false
    }
  }
  const applyHubProgress = () => {
    const badge = doc.getElementById("hub-progress-badge")
    if (!badge) return
    let done = 0
    let total = 0
    for (const module of publishedModules()) {
      const p = moduleProgressOf(module)
      done += p.done
      total += p.total
    }
    if (!total || done === 0) {
      badge.hidden = true
      return
    }
    badge.textContent = I18N[lang].progress.overall(done, total)
    badge.hidden = false
  }
  const applyResumeUI = () => {
    const link = doc.getElementById("resume-link")
    if (!link) return
    const last = progressState.last
    const chapter = last ? chapterBySlug.get(last.slug) : null
    if (!last || !chapter) {
      link.hidden = true
      link.textContent = ""
      link.removeAttribute("href")
      return
    }
    const t = I18N[lang].progress
    link.hidden = false
    link.href = last.href && last.href.startsWith("#/m/") ? last.href : `#/m/${last.module}/ch-${last.slug}`
    link.textContent = `${t.resumePrefix}${chapter.moduleTitle} · ${chapter.title}`
    link.title = t.resumeAria(chapter.title)
  }
  const refreshProgressUI = () => {
    applyReadUI()
    applyModuleCardsProgress()
    applyModuleSummary()
    applyHubProgress()
    applyResumeUI()
  }
  const trackReadingProgress = () => {
    if (pageKind !== "module" || !activeView) return
    const docs = $$("[data-chapter-doc]", activeView).filter((el) => !el.classList.contains("hidden-by-filter"))
    if (!docs.length) return
    if (activeModuleId !== moduleId) {
      activeModuleId = moduleId
      activeChapterSlug = ""
    }
    const vh = window.innerHeight || 800
    const atBottom = window.scrollY + vh >= doc.documentElement.scrollHeight - 6
    let current = null
    for (const el of docs) {
      if (el.getBoundingClientRect().top <= 200) current = el
      else break
    }
    if (!current) current = docs[0]
    if (atBottom) {
      const lastDoc = docs[docs.length - 1]
      if (lastDoc.getBoundingClientRect().top < vh * 0.85) current = lastDoc
    }
    let changed = false
    const slug = current.dataset.chapterDoc
    if (activeChapterSlug && activeChapterSlug !== slug) {
      const prevIndex = docs.findIndex((el) => el.dataset.chapterDoc === activeChapterSlug)
      const curIndex = docs.indexOf(current)
      if (prevIndex >= 0 && prevIndex < curIndex && !isChapterRead(activeChapterSlug)) {
        progressState.read[activeChapterSlug] = Date.now()
        changed = true
      }
    }
    const r = current.getBoundingClientRect()
    const reached =
      (window.scrollY > 0 && r.bottom <= vh * 0.72 && r.top < vh * 0.25) ||
      (atBottom && docs.indexOf(current) === docs.length - 1 && r.bottom <= vh + 8)
    if (reached && !isChapterRead(slug)) {
      progressState.read[slug] = Date.now()
      changed = true
    }
    activeChapterSlug = slug
    if (changed) {
      saveProgress()
      refreshProgressUI()
    }
    const anchoredSlug = chapterSlugFromAnchor(currentRoute.anchor)
    const href =
      currentRoute.view === "module" &&
      currentRoute.moduleId === moduleId &&
      anchoredSlug === slug &&
      currentRoute.anchor
        ? routeHref(currentRoute)
        : `#/m/${moduleId}/ch-${slug}`
    setLastReading(moduleId, slug, href)
  }
  doc.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-read-toggle]")
    if (!button) return
    const slug = button.dataset.readToggle
    if (!slug) return
    if (isChapterRead(slug)) delete progressState.read[slug]
    else progressState.read[slug] = Date.now()
    saveProgress()
    refreshProgressUI()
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
  //  Widget: runtimeflow (the linked parent → subagent → shell scenario)
  // ════════════════════════════════════════════════════════════════════════
  const initRuntimeFlow = () => {
    const container = $('[data-widget="runtimeflow"]')
    if (!container) return
    const T = I18N[lang].lab.runtimeflow
    let step = 0
    const total = T.steps.length
    const render = () => {
      const s = step
      const parentActive = [true, false, true, false, false, true][s]
      const childActive = [false, true, true, true, true, true][s]
      const jobsActive = [true, true, true, true, false, false][s]
      const ring = s === 2 || s === 5
      const parentTokens = [72000, 72900, 73600, 73600, 73600, 74300][s]
      const childTokens = [3000, 3000, 18000, 18000, 18000, 27000][s]
      const childStatus = [T.statusRunning, T.statusRunning, T.statusIdleHeld, T.statusWaking, T.statusRunning, T.statusDone][s]
      const parentChips = [`<span class="hist-item turn">${esc(T.parentHistory || "")}</span>`]
      const parentInbox = []
      if (s >= 2) parentInbox.push(`<div class="rf-msg${s === 2 ? " active" : " consumed"}">${esc(T.report1)}</div>`)
      if (s === 2) parentInbox.push(`<div class="rf-msg-line">${esc(T.reportWait)}</div>`)
      if (s === 5) {
        parentInbox[0] = `<div class="rf-msg consumed">${esc(T.report1)}</div>`
        parentInbox.push(`<div class="rf-msg active">${esc(T.report2)}</div>`)
      }
      const childChips = [`<span class="hist-item checkpoint">${esc(T.childId)}</span>`, `<span class="hist-item turn">${esc(T.childFresh)}</span>`]
      if (s >= 4) childChips.push(`<span class="hist-item">${esc(T.childShellDone)}</span>`)
      const childInbox = []
      if (s === 3) childInbox.push(`<div class="rf-msg active">${esc(T.childShellNotice)}</div>`)
      if (s === 4) {
        childInbox.push(`<div class="rf-msg consumed">${esc(T.childShellNotice)}</div>`)
        childInbox.push(`<div class="rf-msg active">${esc(T.childShellDone)}</div>`)
      }
      const subagentStatus = s < 5 ? (s === 2 ? T.statusJobHeld : T.statusJobRunning) : T.statusJobCompleted
      const subagentClass = s < 5 ? (s === 2 ? "held" : "running") : "completed"
      const shellExists = s >= 1
      const shellStatus = s <= 2 ? T.statusJobRunning : T.statusJobCompleted
      const shellClass = s <= 2 ? "running" : "completed"
      const parentStatus = T.parentStatus[s]
      const parentJobSettled = s >= 5 ? T.jobRowSettled : T.jobRowWaiting

      container.innerHTML =
        `<div class="rf-head">` +
        `<div><div class="rf-kicker">${esc(T.kicker)}</div><p class="rf-note">${esc(T.note)}</p></div>` +
        `<span class="rf-badge ${ring ? "ring" : ""}">${esc(ring ? T.doorbellRing : T.doorbellQuiet)}</span>` +
        `</div>` +
        `<div class="rf-map">` +
        `<div class="rf-lane parent${parentActive ? " active" : ""}">` +
        `<div class="rf-lane-head"><span class="sub-tag parent">${esc(T.parentTag)}</span><span class="rf-tokens">${esc(T.parentContext(fmt(parentTokens)))}</span></div>` +
        `<div class="rf-status">${esc(parentStatus)}</div>` +
        `<div class="rf-chips">${parentChips.join("")}<span class="hist-item">${esc(s >= 0 ? T.parentCall : "")}</span></div>` +
        `<div class="rf-inbox"><span class="rf-inbox-label">${esc(T.inboxLabel)}</span>${parentInbox.length ? parentInbox.join("") : `<span class="rf-empty">${esc(T.emptyInbox)}</span>`}</div>` +
        `</div>` +
        `<div class="rf-lane child${childActive ? " active" : ""}">` +
        `<div class="rf-lane-head"><span class="sub-tag child">${esc(T.childTag)}</span><span class="rf-tokens">${esc(T.childContext(fmt(childTokens)))}</span></div>` +
        `<div class="rf-status"><span class="rf-pill ${s === 2 ? "held" : s === 5 ? "completed" : "running"}">${esc(childStatus)}</span></div>` +
        `<div class="rf-chips">${childChips.join("")}</div>` +
        `<div class="rf-inbox"><span class="rf-inbox-label">${esc(T.inboxLabel)}</span>${childInbox.length ? childInbox.join("") : `<span class="rf-empty">${esc(T.emptyInbox)}</span>`}</div>` +
        `</div>` +
        `<div class="rf-lane jobs${jobsActive ? " active" : ""}">` +
        `<div class="rf-lane-head"><span class="rf-jobtag">${esc(T.jobsTag)}</span><span class="rf-tokens">${esc(T.jobTableShort)}</span></div>` +
        `<div class="rf-job">` +
        `<div class="rf-job-row"><span class="rf-job-name">${esc(T.jobsSubagentLabel)}</span><span class="rf-pill ${subagentClass}">${esc(subagentStatus)}</span></div>` +
        `<div class="rf-job-meta">${esc(T.jobSubagentId)} · ${esc(parentJobSettled)}</div>` +
        `</div>` +
        (shellExists
          ? `<div class="rf-job">` +
            `<div class="rf-job-row"><span class="rf-job-name">${esc(T.jobsShellLabel)}</span><span class="rf-pill ${shellClass}">${esc(shellStatus)}</span></div>` +
            `<div class="rf-job-meta">${esc(T.jobShellId)} · ${esc(shellClass === "running" ? T.jobRowWaiting : T.jobRowSettled)}</div>` +
            `<div class="rf-job-meta">${esc(T.shellCommand)}</div>` +
            `<div class="rf-job-file">${esc(T.shellOutput)}</div>` +
            `</div>`
          : `<div class="rf-job empty">${esc(T.jobRowWaiting)}</div>`) +
        `</div>` +
        `</div>` +
        `<div class="rf-rail" role="tablist" aria-label="${esc(T.kicker)}">` +
        T.rail
          .map(
            (label, index) =>
              `<button class="rf-step${index === step ? " active" : ""}" type="button" role="tab" aria-selected="${index === step}" data-rf-step="${index}">` +
              `<span class="rf-step-num">${index + 1}</span><span class="rf-step-label">${esc(label)}</span></button>`,
          )
          .join("") +
        `</div>` +
        `<div class="rf-detail">` +
        `<div class="pd-kicker">${esc(T.stepOf(step + 1, total))}</div>` +
        `<h3 class="pd-title">${esc(T.steps[step].title)}</h3>` +
        `<p class="pd-one">${esc(T.steps[step].body)}</p>` +
        `<div class="pd-source">${esc(T.sourceNote)}</div>` +
        `</div>` +
        `<div class="sim-controls rf-controls">` +
        `<button class="btn btn-small" type="button" data-rf-nav="prev"${step === 0 ? " disabled" : ""}>${esc(T.prev)}</button>` +
        `<button class="btn btn-primary btn-small" type="button" data-rf-nav="next"${step === total - 1 ? " disabled" : ""}>${esc(T.next)}</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-rf-nav="reset">${esc(T.reset)}</button>` +
        `</div>` +
        continueHtml("runtimeflow.scenario")

      for (const button of $$("[data-rf-step]", container)) {
        button.addEventListener("click", () => {
          step = Number(button.dataset.rfStep)
          render()
        })
      }
      for (const button of $$("[data-rf-nav]", container)) {
        button.addEventListener("click", () => {
          const nav = button.dataset.rfNav
          if (nav === "prev") step = Math.max(0, step - 1)
          else if (nav === "next") step = Math.min(total - 1, step + 1)
          else step = 0
          render()
        })
      }
    }
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: jobflow (background job lifecycle, notification/wait, restart)
  // ════════════════════════════════════════════════════════════════════════
  const initJobFlow = () => {
    const container = $('[data-widget="jobflow"]')
    if (!container) return
    const T = I18N[lang].lab.jobflow
    const makeInitial = () => ({
      phase: "idle",
      waitArmed: false,
      restarted: false,
      logs: [{ kind: "info", text: T.logs.init }],
    })
    let state = makeInitial()
    const pushLog = (text, kind = "info") => {
      state.logs.push({ kind, text })
      if (state.logs.length > 20) state.logs = state.logs.slice(-20)
    }
    const nodeStates = () => {
      if (state.phase === "idle") return ["pending", "pending", "pending", "pending", "pending", "pending"]
      if (state.phase === "running") return ["done", "done", "active", "pending", "pending", "pending"]
      if (state.phase === "notified") return ["done", "done", "done", "done", "active", "pending"]
      return ["done", "done", "done", "done", "done", "done"]
    }
    const render = () => {
      const phase = state.phase
      const running = phase === "running"
      const notified = phase === "notified"
      const done = phase === "done"
      const waitDelivered = phase === "waitDelivered"
      const showRow = running || notified
      const rowStatus = running ? "running" : "completed"
      const rowNote = running ? T.jobRowWaiting : T.jobRowCompleted
      const parentInbox = notified
        ? `<div class="rf-msg active"><div class="rf-msg-title">${esc(T.syntheticLabel)}</div><div>${esc(T.syntheticBody)}</div></div>`
        : `<span class="rf-empty">${esc(T.inboxEmpty)}</span>`
      const nodes = nodeStates()
        .map(
          (cls, i) =>
            `<span class="jf-node ${cls}"><span class="jf-node-num">${i + 1}</span><span>${esc(T.flowNodes[i])}</span></span>`,
        )
        .join("")

      const actionButton =
        phase === "idle"
          ? `<button class="btn btn-primary btn-small" type="button" data-jf="start">${esc(T.buttons.start)}</button>`
          : phase === "running"
            ? `<button class="btn btn-primary btn-small" type="button" data-jf="complete">${esc(T.buttons.complete)}</button>`
            : phase === "notified"
              ? `<button class="btn btn-primary btn-small" type="button" data-jf="ack">${esc(T.buttons.ack)}</button>`
              : `<button class="btn btn-primary btn-small" type="button" disabled>${esc(T.phaseLabels[phase])}</button>`

      container.innerHTML =
        `<div class="rf-head">` +
        `<div><div class="rf-kicker">${esc(T.kicker)}</div><p class="rf-note">${esc(T.note)}</p></div>` +
        `<span class="sim-chip ${running ? "held" : notified ? "cold" : done || waitDelivered ? "hot" : ""}">${esc(T.phaseLabels[phase])}</span>` +
        `</div>` +
        `<div class="jf-flow" aria-label="${esc(T.flowLabel)}">${nodes}</div>` +
        `<div class="sim-controls">` +
        actionButton +
        `<button class="btn btn-small" type="button" data-jf="wait"${running && !state.waitArmed ? "" : " disabled"}>${esc(
          state.waitArmed ? T.buttons.waitArmed : T.buttons.armWait,
        )}</button>` +
        `<button class="btn btn-small" type="button" data-jf="restart"${running ? "" : " disabled"}>${esc(T.buttons.restart)}</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-jf="reset">${esc(T.buttons.reset)}</button>` +
        `</div>` +
        `<div class="jf-grid">` +
        `<div class="jf-card parent${parentInbox.includes("active") ? " active" : ""}">` +
        `<div class="rf-lane-head"><span class="sub-tag parent">${esc(T.parentTag)}</span>` +
        `<span class="rf-badge ${notified ? "ring" : ""}">${esc(notified ? T.doorbellRing : T.doorbellQuiet)}</span></div>` +
        `<div class="jf-status">${esc(T.parentStatus[phase])}</div>` +
        `<div class="rf-chips">${state.waitArmed && running ? `<span class="sim-chip held">${esc(T.waitArmed)}</span>` : waitDelivered ? `<span class="sim-chip hot">${esc(T.waitDeliveredChip)}</span>` : `<span class="sim-chip">${esc(T.waitNone)}</span>`}</div>` +
        (waitDelivered ? `<div class="jf-inline">${esc(T.inlineResult)}</div>` : "") +
        `<div class="rf-inbox"><span class="rf-inbox-label">${esc(T.inboxLabel)}</span>${parentInbox}</div>` +
        `</div>` +
        `<div class="jf-card job${showRow ? " active" : ""}">` +
        `<div class="rf-lane-head"><span class="rf-jobtag">${esc(T.jobTableTag)}</span>${state.restarted ? `<span class="rf-pill held">${esc(T.restartedTag)}</span>` : ""}</div>` +
        (showRow
          ? `<div class="jf-fields">` +
            `<div class="jf-field"><span>${esc(T.jobFields.notification)}</span><code>${esc(T.notificationId)}</code></div>` +
            `<div class="jf-field"><span>${esc(T.jobFields.id)}</span><code>${esc(T.jobId)}</code></div>` +
            `<div class="jf-field"><span>${esc(T.jobFields.kind)}</span><code>shell</code></div>` +
            `<div class="jf-field"><span>${esc(T.jobFields.status)}</span><span class="rf-pill ${running ? "running" : "completed"}">${esc(rowStatus)}</span></div>` +
            `<div class="jf-field wide"><span>${esc(T.jobFields.recovery)}</span><code>${esc(T.jobRecovery)}</code></div>` +
            `<div class="jf-field wide"><span>${esc(T.jobFields.durable)}</span><span>${esc(rowNote)}</span></div>` +
            `</div>`
          : `<div class="jf-empty">${esc(done ? T.jobRowRemoved : waitDelivered ? T.jobRowWait : T.jobEmpty)}</div>`) +
        `</div>` +
        `</div>` +
        (state.restarted ? `<div class="jf-restart-note"><strong>${esc(T.restartedTag)}</strong><span>${esc(T.restartNote)}</span></div>` : "") +
        `<div class="sim-log" aria-live="polite">${state.logs
          .map(
            (item, index) =>
              `<div class="log-line ${item.kind}"><span class="log-idx">${String(index + 1).padStart(2, "0")}</span><span class="log-text">${esc(
                item.text,
              )}</span></div>`,
          )
          .join("")}</div>` +
        continueHtml("jobflow.lifecycle")

      for (const button of $$("[data-jf]", container)) {
        button.addEventListener("click", () => {
          const act = button.dataset.jf
          if (act === "start" && state.phase === "idle") {
            state.phase = "running"
            pushLog(T.logs.start, "good")
          } else if (act === "wait" && state.phase === "running" && !state.waitArmed) {
            state.waitArmed = true
            pushLog(T.logs.wait, "warn")
          } else if (act === "restart" && state.phase === "running") {
            state.restarted = true
            pushLog(T.logs.restart, "warn")
          } else if (act === "complete" && state.phase === "running") {
            if (state.waitArmed) {
              state.phase = "waitDelivered"
              pushLog(T.logs.completeWait, "good")
            } else {
              state.phase = "notified"
              pushLog(T.logs.completeNotify, "good")
            }
          } else if (act === "ack" && state.phase === "notified") {
            state.phase = "done"
            pushLog(T.logs.ack, "good")
          } else if (act === "reset") {
            state = makeInitial()
            state.logs = [{ kind: "info", text: T.logs.reset }]
          }
          render()
        })
      }
    }
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: shelllab (parse → permissions → non-interactive run → output)
  // ════════════════════════════════════════════════════════════════════════
  const initShellLab = () => {
    const container = $('[data-widget="shelllab"]')
    if (!container) return
    const T = I18N[lang].lab.shelllab
    const PRESETS = [
      {
        id: "git",
        command: "git status --short && git diff --stat",
        output: "git",
        requests: [
          { action: "shell", resource: "git status --short", effect: "allow", reason: "savedRule", save: "git status*" },
          { action: "shell", resource: "git diff --stat", effect: "ask", reason: "defaultAsk", save: "git diff*" },
        ],
      },
      {
        id: "build",
        command: "rm -rf dist && npm run build",
        output: "build",
        requests: [
          { action: "shell", resource: "rm -rf dist", effect: "ask", reason: "defaultAsk", save: "rm -rf dist*" },
          { action: "shell", resource: "npm run build", effect: "ask", reason: "defaultAsk", save: "npm run build*" },
        ],
      },
      {
        id: "server",
        command: "npm run dev -- --host 127.0.0.1",
        output: "server",
        requests: [
          { action: "shell", resource: "npm run dev -- --host 127.0.0.1", effect: "allow", reason: "savedRule", save: "npm run dev*" },
        ],
      },
      {
        id: "external",
        command: "cat ../../shared/config.json",
        output: "external",
        requests: [
          { action: "external_directory", resource: "/work/shared", effect: "ask", reason: "external", save: "/work/shared/*" },
          { action: "shell", resource: "cat ../../shared/config.json", effect: "ask", reason: "defaultAsk", save: "cat ../../shared/config.json" },
        ],
      },
      {
        id: "opaque",
        command: "echo $(cat .env)",
        output: "opaque",
        opaque: true,
        requests: [
          { action: "external_directory", resource: "*", effect: "ask", reason: "opaqueExternal" },
          { action: "shell", resource: "echo $(cat .env)", effect: "ask", reason: "opaqueShell" },
        ],
      },
      {
        id: "verbose",
        command: 'grep -R -n "ERROR" .',
        output: "verbose",
        requests: [
          { action: "shell", resource: 'grep -R -n "ERROR" .', effect: "allow", reason: "savedRule", save: "grep *" },
        ],
      },
    ]
    const current = () => PRESETS.find((item) => item.id === state.presetId) ?? PRESETS[0]
    const makeState = (presetId = "git") => {
      const preset = PRESETS.find((item) => item.id === presetId) ?? PRESETS[0]
      return {
        presetId: preset.id,
        stage: "parsed",
        decisions: preset.requests.map(() => null),
        askIndex: -1,
        saved: [],
        mode: "foreground",
        logs: [],
      }
    }
    let state = makeState()
    const decisionLabel = (index, request) => {
      const d = state.decisions[index]
      if (d === "auto" || (request.effect === "allow" && state.stage !== "parsed")) return T.resolvedAuto
      if (d === "once") return T.resolvedOnce
      if (d === "always") return T.resolvedAlways
      if (d === "reject") return T.resolvedReject
      return ""
    }
    const advancePermission = (from = 0) => {
      const preset = current()
      let idx = from
      while (idx < preset.requests.length) {
        const request = preset.requests[idx]
        if (request.effect === "allow" && state.decisions[idx] === null) {
          state.decisions[idx] = "auto"
          idx++
          continue
        }
        if (state.decisions[idx] !== null) {
          idx++
          continue
        }
        state.stage = "permission"
        state.askIndex = idx
        return
      }
      state.stage = "execute"
      state.askIndex = -1
    }
    const renderRequest = (request, index, showResolved) => {
      const currentAsk = state.stage === "permission" && state.askIndex === index
      const resolved = showResolved ? decisionLabel(index, request) : ""
      const cls = [`sl-req`, request.effect, currentAsk ? "current" : "", resolved ? "resolved" : ""].filter(Boolean).join(" ")
      const reasonKey = T.reasons[request.reason] ?? request.reason ?? ""
      const save = request.save ? request.save : T.saveNone
      return (
        `<div class="${cls}">` +
        `<div class="sl-req-head"><span class="sl-req-idx">#${index + 1}</span>` +
        `<span class="sl-pill ${request.effect}">${esc(request.effect)}</span>` +
        (resolved ? `<span class="sl-resolved ${state.decisions[index] === "reject" ? "bad" : "good"}">${esc(resolved)}</span>` : "") +
        `</div>` +
        `<div class="sl-req-grid">` +
        `<span class="sl-kv"><em>${esc(T.requestAction)}</em><code>${esc(request.action)}</code></span>` +
        `<span class="sl-kv"><em>${esc(T.requestResource)}</em><code>${esc(request.resource)}</code></span>` +
        `<span class="sl-kv"><em>${esc(T.requestEffect)}</em><code>${esc(request.effect)}</code></span>` +
        `<span class="sl-kv"><em>${esc(T.requestSave)}</em><code>${esc(save)}</code></span>` +
        `</div>` +
        (reasonKey ? `<div class="sl-req-reason">${esc(reasonKey)}</div>` : "") +
        `</div>`
      )
    }
    const render = () => {
      const preset = current()
      const stageIdx = state.stage === "parsed" ? 0 : state.stage === "permission" || state.stage === "rejected" ? 1 : state.stage === "execute" ? 2 : 3
      const stageCls = (i) => (state.stage === "rejected" && i === 1 ? "rejected" : i < stageIdx ? "done" : i === stageIdx ? "active" : "pending")
      let panel = ""
      if (state.stage === "parsed") {
        panel =
          `<div class="sl-panel-head"><h3 class="pd-title">${esc(T.parsedTitle)}</h3><p class="pd-one">${esc(T.parsedLead)}</p></div>` +
          `<div class="sl-req-list">${preset.requests.map((r, i) => renderRequest(r, i, false)).join("")}</div>` +
          `<div class="sim-controls"><button class="btn btn-primary btn-small" type="button" data-sl="permission">${esc(T.checkPermission || "→")}</button></div>`
      } else if (state.stage === "permission") {
        const request = preset.requests[state.askIndex]
        const saveable = Boolean(request.save)
        panel =
          `<div class="sl-panel-head"><h3 class="pd-title">${esc(T.permissionTitle)}</h3><p class="pd-one">${esc(T.permissionLead)}</p></div>` +
          `<div class="sl-ask">` +
          `<div class="sl-ask-label">${esc(T.currentAsk)}</div>` +
          renderRequest(request, state.askIndex, false) +
          `</div>` +
          `<div class="sim-controls">` +
          `<button class="btn btn-primary btn-small" type="button" data-sl-decision="once">${esc(T.once)}</button>` +
          (saveable ? `<button class="btn btn-small" type="button" data-sl-decision="always">${esc(T.always)}</button>` : "") +
          `<button class="btn btn-small" type="button" data-sl-decision="reject">${esc(T.reject)}</button>` +
          `</div>` +
          (saveable ? "" : `<div class="sl-warn">${esc(T.alwaysUnavailable)}</div>`) +
          (preset.requests.some((r, i) => state.decisions[i] !== null)
            ? `<div class="sl-resolved-list"><div class="sl-subhead">${esc(T.alreadyResolved)}</div>${preset.requests
                .map((r, i) => (state.decisions[i] !== null ? renderRequest(r, i, true) : ""))
                .join("")}</div>`
            : "")
      } else if (state.stage === "rejected") {
        panel =
          `<div class="sl-panel-head"><h3 class="pd-title">${esc(T.permissionRejectedTitle)}</h3><p class="pd-one">${esc(T.permissionRejectedBody)}</p></div>` +
          `<div class="sl-req-list">${preset.requests.map((r, i) => renderRequest(r, i, true)).join("")}</div>` +
          `<div class="sim-controls"><button class="btn btn-small" type="button" data-sl="reset">${esc(T.reset || "Reset")}</button></div>`
      } else if (state.stage === "execute") {
        const isServer = preset.output === "server"
        panel =
          `<div class="sl-panel-head"><h3 class="pd-title">${esc(T.executeTitle)}</h3><p class="pd-one">${esc(T.executeLead)}</p></div>` +
          `<div class="sl-exec-grid">` +
          `<div class="sl-exec-row"><span>${esc(T.commandLabel)}</span><code>${esc(preset.command)}</code></div>` +
          `<div class="sl-exec-row"><span>${esc(T.shellLabel)}</span><span>${esc(T.shellValue)}</span></div>` +
          `<div class="sl-exec-row"><span>${esc(T.cwdLabel)}</span><span>${esc(T.cwdValue)}</span></div>` +
          `</div>` +
          (isServer
            ? `<div class="sl-mode"><div class="sl-subhead">${esc(T.modeLabel)}</div><div class="sl-mode-btns">` +
              `<button class="sl-mode-btn${state.mode === "foreground" ? " active" : ""}" type="button" data-sl-mode="foreground">${esc(T.modeForeground)}</button>` +
              `<button class="sl-mode-btn${state.mode === "background" ? " active" : ""}" type="button" data-sl-mode="background">${esc(T.modeBackground)}</button>` +
              `</div></div>`
            : "") +
          `<div class="sim-controls"><button class="btn btn-primary btn-small" type="button" data-sl="execute">${esc(T.executeBtn)}</button>` +
          `<button class="btn btn-small btn-ghost" type="button" data-sl="reset">${esc(T.reset || "Reset")}</button></div>`
      } else {
        const isServer = preset.output === "server"
        if (isServer) {
          const fg = state.mode === "foreground"
          panel =
            `<div class="sl-panel-head"><h3 class="pd-title">${esc(T.backgroundTitle)}</h3>` +
            `<p class="pd-one">${esc(fg ? T.backgroundBodyFg : T.backgroundBodyBg)}</p></div>` +
            `<div class="sl-result-box running">` +
            `<div class="sl-result-line"><span class="rf-pill running">running</span><code>${esc(T.backgroundJob)}</code></div>` +
            `<div class="sl-result-line">${esc(T.backgroundOutput)}</div>` +
            `<div class="sl-result-line">${esc(T.backgroundNotice)}</div>` +
            `<div class="sl-result-line">${esc(T.retentionLabel)}: ${esc(T.retentionValue)}</div>` +
            `</div>` +
            `<div class="sim-controls"><a class="btn btn-primary btn-small" href="#/lab/widget-jobflow">${esc(T.viewJobflow)}</a>` +
            `<button class="btn btn-small btn-ghost" type="button" data-sl="reset">${esc(T.reset || "Reset")}</button></div>`
        } else {
          const verbose = preset.output === "verbose"
          const lines = verbose ? T.outputs.verboseHead : T.outputs[preset.output] ?? []
          const preview = verbose
            ? lines.join("\n") + "\n\n" + T.cutNote("1001-2000", "2640", "68 KB") + "\n\n" + T.outputs.verboseTail.join("\n")
            : lines.join("\n")
          panel =
            `<div class="sl-panel-head"><h3 class="pd-title">${esc(T.outputTitle)}</h3><p class="pd-one">${esc(T.outputLead)}</p></div>` +
            `<div class="sl-result-meta"><span class="sl-pill allow">${esc(T.exitLabel)}: 0</span>` +
            `<span class="sl-kv"><em>${esc(T.fullOutputLabel)}</em><code>&lt;data&gt;/shell/&lt;projectID&gt;/sh_${preset.output === "verbose" ? "5d1c0a9e7b22" : "3f9a2c7d1e04"}.out</code></span></div>` +
            `<div class="sl-preview-label">${esc(T.outputPreview)}</div>` +
            `<pre class="sl-preview">${esc(preview)}</pre>` +
            (verbose ? `<div class="sl-warn">${esc(T.truncatedNote)}</div>` : "") +
            `<div class="sl-result-line muted">${esc(T.retentionLabel)}: ${esc(T.retentionValue)}</div>` +
            `<div class="sim-controls"><button class="btn btn-small btn-ghost" type="button" data-sl="reset">${esc(T.reset || "Reset")}</button></div>`
        }
      }

      const savedRules = state.saved.length
        ? state.saved.map((rule) => `<code class="sl-saved-rule">${esc(rule)} → allow</code>`).join("")
        : `<span class="sl-muted">${esc(T.noSavedRules)}</span>`
      container.innerHTML =
        `<div class="rf-head">` +
        `<div><div class="rf-kicker">${esc(T.kicker)}</div><p class="rf-note">${esc(T.note)}</p></div>` +
        `</div>` +
        `<div class="sl-presets-label">${esc(T.presetsLabel)}</div>` +
        `<div class="sl-presets" role="tablist" aria-label="${esc(T.presetsLabel)}">` +
        PRESETS.map(
          (item) =>
            `<button class="sl-preset${item.id === state.presetId ? " active" : ""}" type="button" role="tab" aria-selected="${item.id === state.presetId}" data-sl-preset="${item.id}">` +
            `<strong>${esc(T.presets[item.id].title)}</strong><span>${esc(T.presets[item.id].summary)}</span></button>`,
        ).join("") +
        `</div>` +
        `<div class="sl-command"><span class="sl-command-label">${esc(T.commandLabel)}</span><code>${esc(preset.command)}</code></div>` +
        `<div class="sl-stages" aria-hidden="true">` +
        T.stages
          .map(
            (name, i) =>
              `<div class="sl-stage ${stageCls(i)}"><span class="sl-stage-num">${i + 1}</span><span>${esc(name)}</span></div>`,
          )
          .join("") +
        `</div>` +
        `<div class="sl-layout">` +
        `<div class="sl-panel">${panel}</div>` +
        `<aside class="sl-side">` +
        `<div class="sl-side-title">${esc(T.sideTitle)}</div>` +
        `<div class="sl-side-block"><div class="sl-subhead">${esc(T.sideRules)}</div><div class="sl-rules">${savedRules}</div></div>` +
        `<div class="sl-side-block"><div class="sl-subhead">${esc(T.envTitle)}</div><code class="sl-env">${esc(T.envValue)}</code><p>${esc(T.envNote)}</p></div>` +
        `<div class="sl-side-block"><div class="sl-subhead">${esc(T.sideFile)}</div><code class="sl-env">${esc(T.sideFileValue)}</code><p>${esc(T.sideRetention)}</p></div>` +
        `<div class="sl-side-block"><div class="sl-subhead">${esc(T.retentionLabel)}</div><p>${esc(T.retentionValue)}</p></div>` +
        `</aside>` +
        `</div>` +
        continueHtml("shelllab.flow")

      for (const button of $$("[data-sl-preset]", container)) {
        button.addEventListener("click", () => {
          if (button.dataset.slPreset === state.presetId) return
          state = makeState(button.dataset.slPreset)
          render()
        })
      }
      for (const button of $$("[data-sl-mode]", container)) {
        button.addEventListener("click", () => {
          state.mode = button.dataset.slMode
          render()
        })
      }
      for (const button of $$("[data-sl]", container)) {
        button.addEventListener("click", () => {
          const act = button.dataset.sl
          if (act === "permission") advancePermission(0)
          else if (act === "execute") state.stage = "output"
          else if (act === "reset") state = makeState(state.presetId)
          render()
        })
      }
      for (const button of $$("[data-sl-decision]", container)) {
        button.addEventListener("click", () => {
          const decision = button.dataset.slDecision
          const preset = current()
          const request = preset.requests[state.askIndex]
          state.decisions[state.askIndex] = decision
          if (decision === "always" && request.save) state.saved.push(request.save)
          if (decision === "reject") state.stage = "rejected"
          else advancePermission(state.askIndex + 1)
          render()
        })
      }
    }
    render()
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: subagentlab (subagent reports, outstanding shell, compaction list)
  // ════════════════════════════════════════════════════════════════════════
  const initSubagentLab = () => {
    const container = $('[data-widget="subagentlab"]')
    if (!container) return
    const T = I18N[lang].lab.subagentlab
    const makeInitial = () => ({
      spawned: false,
      parentTokens: 72000,
      childTokens: 0,
      childStatus: "none",
      childShell: "none",
      subagentJob: "none",
      reports: [],
      parentCompacted: false,
      join: false,
      childTurns: 0,
      reportedTurns: 0,
      reportCount: 0,
      followUps: 0,
      logs: [{ kind: "info", text: T.logs.init }],
    })
    let state = makeInitial()
    const pushLog = (text, kind = "info") => {
      state.logs.push({ kind, text })
      if (state.logs.length > 22) state.logs = state.logs.slice(-22)
    }
    const addReport = (reportState) => {
      state.reports.push({ state: reportState })
      state.reportCount++
    }
    const jobLabel = (value) =>
      value === "none" ? T.jobNone : value === "running" ? T.jobRunning : value === "held" ? T.jobHeld : value === "completed" ? T.jobCompleted : value
    const shellLabel = (value) =>
      value === "none" ? T.shellNone : value === "running" ? T.shellRunning : T.shellCompleted
    const render = () => {
      const spawned = state.spawned
      const parentChips = [`<span class="hist-item turn">${esc(T.parentHistory)}</span>`]
      if (spawned) parentChips.push(`<span class="hist-item">${esc(T.callChip)}</span>`)
      if (state.parentCompacted) parentChips.push(`<span class="hist-item checkpoint">${esc(T.checkpointChip)}</span>`)
      for (let i = 1; i <= state.reports.length; i++)
        parentChips.push(`<span class="hist-item checkpoint">${esc(T.reportChip(i, state.reports[i - 1].state))}</span>`)
      if (state.followUps > 0) parentChips.push(`<span class="hist-item">${esc(T.followUpChip)}</span>`)

      const childChips = []
      if (!spawned) childChips.push(`<span class="sub-empty">${esc(T.childEmpty)}</span>`)
      else {
        childChips.push(`<span class="hist-item checkpoint">${esc(T.childId)}</span>`)
        childChips.push(`<span class="hist-item turn">${esc(T.freshHistory)}</span>`)
        childChips.push(`<span class="hist-item">${esc(T.independent)}</span>`)
      }
      const runningNow =
        state.childStatus === "running" ||
        state.childStatus === "waking" ||
        state.childStatus === "reportedRunning" ||
        state.childStatus === "held" ||
        state.childShell === "running"
      const compactionStatus = runningNow ? "running" : "idle"
      const compactBlock = state.parentCompacted
        ? spawned
          ? `<div class="sa-compact"><div class="sa-compact-title">${esc(T.parentCompactionTitle)}</div>` +
            `<pre>&lt;subagents&gt;\n${esc(T.compactionLine(compactionStatus))}\n&lt;/subagents&gt;</pre>` +
            `<p>${esc(T.compactionNote)}</p></div>`
          : `<div class="sa-compact placeholder">${esc(T.compactionNone)}</div>`
        : `<div class="sa-compact placeholder">${esc(T.compactionNone)}</div>`

      const reportsHtml = state.reports.length
        ? state.reports
            .map((report, index) => {
              const title = report.state === "running" ? T.reportRunningTitle : T.reportDoneTitle(index + 1)
              const body = report.state === "running" ? T.reportBodyRunning : T.reportBodyDone
              const xml = `<background-result kind="subagent" sessionID="ses_child" state="${report.state}" description="inspect repo">\n${body}\n</background-result>`
              return (
                `<div class="sa-report ${report.state}">` +
                `<div class="sa-report-head"><span class="rf-pill ${report.state === "running" ? "held" : "completed"}">${esc(report.state)}</span><span>${esc(title)}</span></div>` +
                `<pre>${esc(xml)}</pre></div>`
              )
            })
            .join("")
        : `<div class="sa-reports-empty">${esc(T.reportsEmpty)}</div>`

      const subagentPill = state.subagentJob === "held" ? "held" : state.subagentJob === "completed" ? "completed" : "running"
      const shellPill = state.childShell === "completed" ? "completed" : "running"

      container.innerHTML =
        `<div class="rf-head">` +
        `<div><div class="rf-kicker">${esc(T.kicker)}</div><p class="rf-note">${esc(T.note)}</p></div>` +
        `<span class="sim-chip ${state.join ? "held" : ""}">${esc(state.join ? T.buttons.joinOn : T.buttons.joinOff)}</span>` +
        `</div>` +
        `<div class="sim-controls">` +
        `<button class="btn btn-primary btn-small" type="button" data-sa="spawn"${spawned ? " disabled" : ""}>${esc(T.buttons.spawn)}</button>` +
        `<button class="btn btn-small" type="button" data-sa="childShell"${spawned && state.childShell === "none" && state.childStatus === "running" ? "" : " disabled"}>${esc(T.buttons.childShell)}</button>` +
        `<button class="btn btn-small" type="button" data-sa="finishTurn"${spawned && state.childStatus === "running" ? "" : " disabled"}>${esc(T.buttons.finishTurn)}</button>` +
        `<button class="btn btn-small" type="button" data-sa="completeShell"${state.childShell === "running" && (state.childStatus === "reportedRunning" || state.childStatus === "held") ? "" : " disabled"}>${esc(T.buttons.completeShell)}</button>` +
        `<button class="btn btn-small" type="button" data-sa="finalize"${state.childStatus === "waking" ? "" : " disabled"}>${esc(T.buttons.finalize)}</button>` +
        `<button class="btn btn-small" type="button" data-sa="followup"${state.childStatus === "reported" && state.childShell !== "running" ? "" : " disabled"}>${esc(T.buttons.followup)}</button>` +
        `<button class="btn btn-small" type="button" data-sa="compact">${esc(T.buttons.compact)}</button>` +
        `<button class="btn btn-small${state.join ? " btn-primary" : ""}" type="button" data-sa="join" aria-pressed="${state.join}">${esc(state.join ? T.buttons.joinOn : T.buttons.joinOff)}</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-sa="reset">${esc(T.buttons.reset)}</button>` +
        `</div>` +
        `<div class="sa-grid">` +
        `<div class="sa-pane parent">` +
        `<div class="sub-pane-head"><span class="sub-tag parent">${esc(T.parentTag)}</span><span class="sub-tokens">${esc(T.parentTokensLabel(fmt(state.parentTokens)))}</span></div>` +
        `<div class="sub-chips">${parentChips.join("")}</div>` +
        compactBlock +
        `</div>` +
        `<div class="sa-pane child">` +
        `<div class="sub-pane-head"><span class="sub-tag child">${esc(T.childTag)}</span><span class="sub-tokens">${esc(T.childContext(fmt(state.childTokens)))}</span></div>` +
        `<div class="sa-status"><span class="rf-pill ${state.childStatus === "reported" ? "completed" : state.childStatus === "held" || state.childStatus === "reportedRunning" ? "held" : "running"}">${esc(T.status[state.childStatus] || T.status.none)}</span>` +
        (state.childShell === "completed" ? `<span class="hist-item">${esc(T.shellCompleted)}</span>` : "") +
        `</div>` +
        `<div class="sub-chips">${childChips.join("")}</div>` +
        `<div class="sa-shelf">` +
        `<div class="sa-shelf-title">${esc(T.jobShelfTitle)}</div>` +
        `<div class="sa-job-row"><span>${esc(T.subagentJob)}</span><span class="rf-pill ${subagentPill}">${esc(jobLabel(state.subagentJob))}</span></div>` +
        `<div class="sa-job-row"><span>${esc(T.shellJob)}</span><span class="rf-pill ${shellPill}">${esc(shellLabel(state.childShell))}</span></div>` +
        (state.childShell !== "none" ? `<div class="sa-shell-note">${esc(T.shellOutput)}</div>` : "") +
        `</div>` +
        `</div>` +
        `</div>` +
        `<div class="sa-reports-section"><div class="sa-reports-title">${esc(T.reportsTitle)}<span>${esc(T.reportNote)}</span></div><div class="sa-reports">${reportsHtml}</div></div>` +
        `<div class="sim-log" aria-live="polite">${state.logs
          .map(
            (item, index) =>
              `<div class="log-line ${item.kind}"><span class="log-idx">${String(index + 1).padStart(2, "0")}</span><span class="log-text">${esc(
                item.text,
              )}</span></div>`,
          )
          .join("")}</div>` +
        continueHtml("subagentlab.reports")

      for (const button of $$("[data-sa]", container)) {
        button.addEventListener("click", () => {
          const act = button.dataset.sa
          if (act === "spawn" && !spawned) {
            state.spawned = true
            state.childStatus = "running"
            state.subagentJob = "running"
            state.childTokens = 3000
            state.parentTokens += 900
            state.childTurns = 1
            pushLog(T.logs.spawn, "good")
          } else if (act === "childShell" && spawned && state.childShell === "none" && state.childStatus === "running") {
            state.childShell = "running"
            state.childTokens += 2000
            pushLog(T.logs.childShell, "info")
          } else if (act === "finishTurn" && spawned && state.childStatus === "running") {
            if (state.childShell === "running" && !state.join) {
              state.childStatus = "reportedRunning"
              state.subagentJob = "held"
              addReport("running")
              state.parentTokens += 700
              state.reportedTurns = state.childTurns
              pushLog(T.logs.reportRunning, "warn")
            } else if (state.childShell === "running" && state.join) {
              state.childStatus = "held"
              state.subagentJob = "held"
              pushLog(T.logs.joinHeld, "warn")
            } else {
              const covered = state.childTurns - state.reportedTurns
              state.childStatus = "reported"
              state.subagentJob = "completed"
              addReport("completed")
              state.parentTokens += 700
              state.reportedTurns = state.childTurns
              pushLog(T.logs.reportDone(covered), "good")
            }
          } else if (
            act === "completeShell" &&
            state.childShell === "running" &&
            (state.childStatus === "reportedRunning" || state.childStatus === "held")
          ) {
            state.childShell = "completed"
            state.childTokens += 3000
            if (state.subagentJob === "running") state.subagentJob = "held"
            state.childStatus = "waking"
            pushLog(T.logs.completeShell, "info")
          } else if (act === "finalize" && state.childStatus === "waking") {
            const covered = state.childTurns - state.reportedTurns
            state.childStatus = "reported"
            state.subagentJob = "completed"
            addReport("completed")
            state.parentTokens += 700
            state.reportedTurns = state.childTurns
            pushLog(state.join ? T.logs.finalizeJoin : T.logs.finalize, "good")
          } else if (act === "followup" && state.childStatus === "reported" && state.childShell !== "running") {
            state.followUps++
            state.childTurns++
            state.childStatus = "running"
            state.subagentJob = "running"
            state.parentTokens += 900
            state.childTokens += 8000
            pushLog(T.logs.followup, "info")
          } else if (act === "compact") {
            state.parentCompacted = true
            state.parentTokens = 10000
            pushLog(spawned ? T.logs.compactOn(runningNow) : T.logs.compactOff, "warn")
          } else if (act === "join") {
            state.join = !state.join
            pushLog(T.logs.joinToggle(state.join), "info")
          } else if (act === "reset") {
            state = makeInitial()
            state.logs = [{ kind: "info", text: T.logs.reset }]
          }
          render()
        })
      }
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

  const apiwHead = (title, sub, badge) =>
    `<div class="apiw-head"><div><div class="apiw-title">${esc(title)}</div><div class="apiw-sub">${esc(sub)}</div></div>` +
    (badge ? `<span class="apiw-badge">${esc(badge)}</span>` : "") +
    `</div>`

  const API_TOUR_TABS = ["apiprotocol", "apiroute", "apicompat"]
  const API_TOUR_IDS = { apiprotocol: "widget-apiprotocol", apiroute: "widget-apiroute", apicompat: "widget-apicompat" }
  const API_COMPAT_DEFAULTS = {
    maxTokensField: "max_completion_tokens",
    reasoningField: "none",
    streamUsage: true,
    requireAssistantAfterTool: false,
    cacheFormat: "none",
  }
  const API_COMPAT_KEYS = ["maxTokensField", "reasoningField", "streamUsage", "requireAssistantAfterTool", "cacheFormat"]
  let apiTourTab = "apiprotocol"
  let apiProtoActive = 0
  let apiRouteActive = 0
  let apiCompatState = { ...API_COMPAT_DEFAULTS }

  const apiProtocolPane = (T, tourT) => {
    const active = Math.min(Math.max(apiProtoActive, 0), T.protocols.length - 1)
    const proto = T.protocols[active]
    return (
      `<div class="apiw-toolbar">` +
      `<div class="apiw-tabs" role="tablist" aria-label="${esc(T.tabAria)}">` +
      T.protocols
        .map(
          (p, i) =>
            `<button class="apiw-tab${i === active ? " active" : ""}" type="button" role="tab" aria-selected="${i === active}" data-api-proto="${i}">` +
            `<span class="apiw-tab-dot" aria-hidden="true"></span>${esc(p.label)}</button>`,
        )
        .join("") +
      `</div>` +
      `<span class="apiw-badge small">${esc(proto.badge)}</span>` +
      `</div>` +
      `<div class="apiw-proto-grid">` +
      `<div class="apiw-panel">` +
      `<div class="apiw-col-label">${esc(T.publicLabel)}</div>` +
      T.publicRows
        .map(
          (r) =>
            `<div class="apiw-pub-row"><span class="apiw-tag">${esc(r.tag)}</span><span class="apiw-row-text">${esc(r.text)}</span></div>`,
        )
        .join("") +
      `</div>` +
      `<div class="apiw-arrow" aria-hidden="true">→</div>` +
      `<div class="apiw-panel wire">` +
      `<div class="apiw-col-label">${esc(T.wireLabel)}</div>` +
      proto.wire
        .map(
          (w) =>
            `<div class="apiw-wire-row"><code class="apiw-field">${esc(w.field)}</code><code class="apiw-shape">${esc(w.shape)}</code></div>`,
        )
        .join("") +
      `</div>` +
      `</div>` +
      `<details class="apiw-fold"><summary>${esc(tourT.foldLabel)}</summary><div class="apiw-fold-body">` +
      `<div class="apiw-stream-row">` +
      `<div class="apiw-col-label">${esc(T.streamLabel)}</div>` +
      `<div class="apiw-stream-track">` +
      proto.stream
        .map(
          (s, i) =>
            (i ? `<span class="apiw-stream-arrow" aria-hidden="true">→</span>` : "") +
            `<code class="apiw-frame">${esc(s)}</code>`,
        )
        .join("") +
      `</div>` +
      `</div>` +
      `<div class="apiw-notes-wrap"><div class="apiw-col-label">${esc(T.diffLabel)}</div><ul class="apiw-notes">` +
      proto.notes.map((n) => `<li>${esc(n)}</li>`).join("") +
      `</ul></div>` +
      `</div></details>`
    )
  }

  const apiRoutePane = (T) => {
    const active = Math.min(Math.max(apiRouteActive, 0), T.presets.length - 1)
    const p = T.presets[active]
    const endpoint = p.endpoint.replace(/^POST\s+/, "")
    return (
      `<div class="apiw-flow" aria-label="${esc(T.layersLabel)}">` +
      T.layers
        .map(
          (l, i) =>
            (i ? `<span class="apiw-flow-arrow" aria-hidden="true">→</span>` : "") +
            `<span class="apiw-flow-step"><span class="apiw-flow-num">${esc(l.num)}</span><b>${esc(l.title)}</b><em>${esc(l.sub)}</em></span>`,
        )
        .join("") +
      `</div>` +
      `<div class="apiw-presets" role="tablist" aria-label="${esc(T.presetAria)}">` +
      T.presets
        .map(
          (pr, i) =>
            `<button class="apiw-preset${i === active ? " active" : ""}" type="button" role="tab" aria-selected="${i === active}" data-api-route="${i}">${esc(pr.label)}</button>`,
        )
        .join("") +
      `</div>` +
      `<div class="apiw-route-grid">` +
      `<div class="apiw-card">` +
      `<div class="apiw-card-head"><span class="apiw-card-title">${esc(T.whyLabel)}</span><span class="apiw-rule">${esc(p.rule)}</span></div>` +
      `<p class="apiw-why">${esc(p.why)}</p>` +
      `<div class="apiw-kv"><span>${esc(T.protocolLabel)}</span><span class="apiw-chip">${esc(p.protocol)}</span></div>` +
      `<div class="apiw-kv"><span>API id</span><code>${esc(p.api)}</code></div>` +
      `</div>` +
      `<div class="apiw-card target">` +
      `<div class="apiw-card-head"><span class="apiw-card-title">${esc(T.targetLabel)}</span></div>` +
      `<div class="apiw-request"><span class="apiw-method">POST</span><code>${esc(endpoint)}</code></div>` +
      `<div class="apiw-kv"><span>${esc(T.packageLabel)}</span><code>${esc(p.pkg)}</code></div>` +
      `<div class="apiw-kv"><span>${esc(T.authLabel)}</span><code>${esc(p.auth)}</code></div>` +
      `</div>` +
      `</div>`
    )
  }

  const apiCompatPane = (T) => {
    const state = apiCompatState
    const prop = (name, value, hl = false) => {
      const inner = `<span class="apiw-k">${esc(JSON.stringify(name))}</span>: ${value}`
      return hl ? `<span class="apiw-hl">${inner}</span>` : inner
    }
    const str = (value) => `<span class="apiw-s">${esc(JSON.stringify(value))}</span>`
    const bool = (value) => `<span class="apiw-b">${value}</span>`
    const num = (value) => `<span class="apiw-n">${esc(String(value))}</span>`

    const previewHtml = () => {
      const cache = state.cacheFormat
      const cacheMark = `<span class="apiw-hl"><span class="apiw-k">"cache_control"</span>: { <span class="apiw-k">"type"</span>: <span class="apiw-s">"ephemeral"</span> }</span>`
      const lines = []
      lines.push(`{`)
      lines.push(`  ${prop("model", str("gw-coder"))},`)
      lines.push(`  ${prop("stream", bool("true"))},`)
      if (state.streamUsage)
        lines.push(
          `  <span class="apiw-hl"><span class="apiw-k">"stream_options"</span>: { <span class="apiw-k">"include_usage"</span>: <span class="apiw-b">true</span> }</span>,`,
        )
      lines.push(`  ${prop(state.maxTokensField, num(8192), true)},`)
      lines.push(`  <span class="apiw-k">"messages"</span>: [`)
      lines.push(
        `    { <span class="apiw-k">"role"</span>: <span class="apiw-s">"system"</span>, <span class="apiw-k">"content"</span>: <span class="apiw-s">"…"</span>${cache === "anthropic" || cache === "alibaba" ? `, ${cacheMark}` : ""} },`,
      )
      lines.push(
        `    { <span class="apiw-k">"role"</span>: <span class="apiw-s">"user"</span>, <span class="apiw-k">"content"</span>: <span class="apiw-s">"修复失败的测试"</span> },`,
      )
      lines.push(
        `    { <span class="apiw-k">"role"</span>: <span class="apiw-s">"assistant"</span>, <span class="apiw-k">"content"</span>: <span class="apiw-b">null</span>, <span class="apiw-k">"tool_calls"</span>: [ … ]${state.reasoningField !== "none" ? `, ${prop(state.reasoningField, str("…"), true)}` : ""} },`,
      )
      lines.push(
        `    { <span class="apiw-k">"role"</span>: <span class="apiw-s">"tool"</span>, <span class="apiw-k">"tool_call_id"</span>: <span class="apiw-s">"call_1"</span>, <span class="apiw-k">"content"</span>: <span class="apiw-s">"2 failed"</span> },`,
      )
      if (state.requireAssistantAfterTool)
        lines.push(
          `    <span class="apiw-hl">{ <span class="apiw-k">"role"</span>: <span class="apiw-s">"assistant"</span>, <span class="apiw-k">"content"</span>: <span class="apiw-s">"Done."</span> }</span>,`,
        )
      lines.push(
        `    { <span class="apiw-k">"role"</span>: <span class="apiw-s">"user"</span>, <span class="apiw-k">"content"</span>: <span class="apiw-s">"继续"</span>${cache === "anthropic" ? `, ${cacheMark}` : ""} },`,
      )
      lines.push(`  ],`)
      const toolsLine =
        cache === "anthropic"
          ? `  <span class="apiw-k">"tools"</span>: [ { <span class="apiw-k">"type"</span>: <span class="apiw-s">"function"</span>, <span class="apiw-k">"function"</span>: { … }, ${cacheMark} } ]`
          : `  <span class="apiw-k">"tools"</span>: [ { <span class="apiw-k">"type"</span>: <span class="apiw-s">"function"</span>, <span class="apiw-k">"function"</span>: { … } } ]`
      lines.push(toolsLine)
      lines.push(`}`)
      return lines.join("\n")
    }

    const controls = API_COMPAT_KEYS.map((key) => {
      const field = T.settings[key]
      const boolean = key === "streamUsage" || key === "requireAssistantAfterTool"
      const entries = Object.entries(field.options)
      return (
        `<div class="apiw-control">` +
        `<div class="apiw-control-head"><span class="apiw-control-label">${esc(field.label)}</span><code>${esc(key)}</code></div>` +
        `<div class="apiw-seg" role="group" aria-label="${esc(field.label)}">` +
        entries
          .map(([value, label]) => {
            const active = boolean ? (value === "on") === state[key] : value === state[key]
            return `<button class="apiw-seg-btn${active ? " active" : ""}" type="button" aria-pressed="${active}" data-api-compat="${esc(key)}" data-value="${esc(value)}">${esc(label)}</button>`
          })
          .join("") +
        `</div>` +
        `<div class="apiw-hint">${esc(field.hint)}</div>` +
        `</div>`
      )
    }).join("")

    return (
      `<div class="apiw-compat-grid">` +
      `<div class="apiw-controls">` +
      `<div class="apiw-controls-head"><button class="apiw-reset" type="button" data-api-compat-reset>${esc(T.reset)}</button></div>` +
      controls +
      `</div>` +
      `<div class="apiw-preview-wrap">` +
      `<div class="apiw-preview-head"><span class="apiw-card-title">${esc(T.previewLabel)}</span></div>` +
      `<pre class="apiw-preview" aria-live="polite">${previewHtml()}</pre>` +
      `</div>` +
      `</div>` +
      `<p class="apiw-note">${esc(T.note)}</p>`
    )
  }

  const initApiTour = () => {
    const container = $('[data-widget="apitour"]')
    if (!container) return
    const render = () => {
      const tourT = I18N[lang].apitour
      const activeTab = API_TOUR_TABS.includes(apiTourTab) ? apiTourTab : "apiprotocol"
      const activeInfo = tourT.tabs.find((tab) => tab.id === activeTab) ?? tourT.tabs[0]
      const panes = {
        apiprotocol: apiProtocolPane(I18N[lang].apiprotocol, tourT),
        apiroute: apiRoutePane(I18N[lang].apiroute),
        apicompat: apiCompatPane(I18N[lang].apicompat),
      }
      container.innerHTML =
        `<div class="apiw apiw-tour">` +
        apiwHead(tourT.title, tourT.sub, tourT.badge) +
        `<div class="apiw-tourbar" role="tablist" aria-label="${esc(tourT.tabAria)}">` +
        tourT.tabs
          .map(
            (tab, i) =>
              `<button class="apiw-tour-tab${tab.id === activeTab ? " active" : ""}" type="button" role="tab" aria-selected="${tab.id === activeTab}" data-api-tour="${esc(tab.id)}">` +
              `<span class="apiw-tour-num">${i + 1}</span>${esc(tab.label)}</button>`,
          )
          .join("") +
        `</div>` +
        `<p class="apiw-pane-hint">${esc(activeInfo.hint)}</p>` +
        `<div class="apiw-panes">` +
        API_TOUR_TABS.map(
          (id) =>
            `<div class="apiw-pane" id="${API_TOUR_IDS[id]}" role="tabpanel"${id === activeTab ? "" : " hidden"}>${panes[id]}</div>`,
        ).join("") +
        `</div>` +
        `</div>`
      for (const btn of $$("[data-api-tour]", container)) {
        btn.addEventListener("click", () => {
          apiTourTab = btn.dataset.apiTour
          render()
        })
      }
      for (const btn of $$("[data-api-proto]", container)) {
        btn.addEventListener("click", () => {
          apiProtoActive = Number(btn.dataset.apiProto)
          render()
        })
      }
      for (const btn of $$("[data-api-route]", container)) {
        btn.addEventListener("click", () => {
          apiRouteActive = Number(btn.dataset.apiRoute)
          render()
        })
      }
      for (const btn of $$("[data-api-compat]", container)) {
        btn.addEventListener("click", () => {
          const key = btn.dataset.apiCompat
          const value = btn.dataset.value
          if (key === "streamUsage" || key === "requireAssistantAfterTool") apiCompatState[key] = value === "on"
          else apiCompatState[key] = value
          render()
        })
      }
      for (const btn of $$("[data-api-compat-reset]", container)) {
        btn.addEventListener("click", () => {
          apiCompatState = { ...API_COMPAT_DEFAULTS }
          render()
        })
      }
    }
    revealBeforeHook = (id) => {
      const tab = API_TOUR_TABS.find((key) => API_TOUR_IDS[key] === id)
      if (tab && apiTourTab !== tab) {
        apiTourTab = tab
        render()
      }
    }
    render()
  }

  const initWidgets = () => {
    initPipeline()
    initBudget()
    initCompaction()
    initPrefix()
    initSubagent()
    initScenarios()
    initRuntimeFlow()
    initJobFlow()
    initShellLab()
    initSubagentLab()
    initCheatsheet()
    initApiTour()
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
    refreshProgressUI()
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
        trackReadingProgress()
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
