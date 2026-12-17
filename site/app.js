/* OpenCode 2.x context documentation — progressive-disclosure UI + interactive widgets. No dependencies. */
;(() => {
  const doc = document
  const html = doc.documentElement
  const THEME_KEY = "opencode-context-doc-theme"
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
  const lvClass = (level) => (level === "入门" ? "beginner" : level === "深入" ? "deep" : "advanced")

  let docData = { chapters: [] }
  const dataEl = doc.getElementById("doc-data")
  if (dataEl) {
    try {
      docData = JSON.parse(dataEl.textContent || "{}")
    } catch {
      docData = { chapters: [] }
    }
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
    themeBtn.textContent = dark ? "☀" : "◐"
    themeBtn.setAttribute("aria-label", dark ? "切换为浅色主题" : "切换为深色主题")
  }
  syncThemeBtn()
  themeBtn?.addEventListener("click", () => {
    const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark"
    html.setAttribute("data-theme", next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      /* ignore */
    }
    syncThemeBtn()
  })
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
    button.textContent = ok ? "已复制" : "复制失败"
    button.classList.toggle("copied", ok)
    window.setTimeout(() => {
      button.textContent = original
      button.classList.remove("copied")
    }, 1600)
  })

  // ── scroll progress + back to top ────────────────────────────────────────
  const progress = doc.getElementById("reading-progress")
  const backToTop = doc.getElementById("back-to-top")
  let scrollTicking = false
  const onScroll = () => {
    if (scrollTicking) return
    scrollTicking = true
    window.requestAnimationFrame(() => {
      scrollTicking = false
      const scrollTop = window.scrollY || html.scrollTop
      const max = html.scrollHeight - window.innerHeight
      const ratio = max > 0 ? Math.min(1, Math.max(0, scrollTop / max)) : 0
      if (progress) progress.style.width = (ratio * 100).toFixed(2) + "%"
      backToTop?.classList.toggle("visible", scrollTop > 640)
    })
  }
  window.addEventListener("scroll", onScroll, { passive: true })
  backToTop?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }))
  onScroll()

  // ── chapter explorer state ───────────────────────────────────────────────
  const cards = $$("[data-card]")
  const chapterEls = $$("details.chapter")
  const chapterBySlug = new Map(docData.chapters.map((chapter) => [chapter.slug, chapter]))
  const searchInput = doc.getElementById("chapter-search")
  const searchEmpty = doc.getElementById("search-empty")
  const levelButtons = $$("[data-level-filter]")
  let activeLevel = "all"
  let searchQuery = ""
  let searchScrolled = false

  const chapterSearchText = (slug) => {
    const chapter = chapterBySlug.get(slug)
    if (!chapter) return slug
    return [
      chapter.num,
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

  const applyFilters = () => {
    let visible = 0
    for (const card of cards) {
      const slug = card.dataset.card
      const levelOk = activeLevel === "all" || card.dataset.level === activeLevel
      const queryOk = !searchQuery || chapterSearchText(slug).includes(searchQuery)
      const show = levelOk && queryOk
      card.classList.toggle("hidden-by-filter", !show)
      const chapter = doc.getElementById("ch-" + slug)
      chapter?.classList.toggle("hidden-by-filter", !show)
      if (show) visible++
    }
    if (searchEmpty) searchEmpty.hidden = visible > 0
    return visible
  }

  const setLevelFilter = (level) => {
    activeLevel = level
    for (const button of levelButtons) {
      button.classList.toggle("active", button.dataset.levelFilter === level)
    }
  }
  for (const button of levelButtons) {
    button.addEventListener("click", () => {
      setLevelFilter(button.dataset.levelFilter || "all")
      applyFilters()
    })
  }

  const clearFilters = () => {
    if (searchInput) searchInput.value = ""
    searchQuery = ""
    setLevelFilter("all")
    applyFilters()
  }

  const syncActiveCards = () => {
    for (const card of cards) {
      const chapter = doc.getElementById("ch-" + card.dataset.card)
      card.classList.toggle("active", Boolean(chapter?.open))
    }
  }

  const openChapter = (slug, options = {}) => {
    const el = doc.getElementById("ch-" + slug)
    if (!el) return
    if (el.classList.contains("hidden-by-filter")) clearFilters()
    if (options.closeOthers !== false) {
      for (const chapter of chapterEls) if (chapter !== el) chapter.open = false
    }
    el.open = true
    syncActiveCards()
    if (options.updateHash !== false) history.pushState(null, "", "#ch-" + slug)
    window.requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: options.smooth === false ? "auto" : "smooth", block: "start" })
    })
  }

  for (const card of cards) {
    card.addEventListener("click", () => openChapter(card.dataset.card))
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        openChapter(card.dataset.card)
      }
    })
  }
  for (const chapter of chapterEls) {
    chapter.addEventListener("toggle", syncActiveCards)
  }

  // section controls inside chapters
  doc.addEventListener("click", (event) => {
    const expand = event.target.closest?.("[data-expand-sections]")
    if (expand) {
      const chapter = expand.closest(".chapter")
      $$(".section-block", chapter).forEach((section) => (section.open = true))
      return
    }
    const collapse = event.target.closest?.("[data-collapse-sections]")
    if (collapse) {
      const chapter = collapse.closest(".chapter")
      $$(".section-block", chapter).forEach((section) => (section.open = false))
      return
    }
    const tocChip = event.target.closest?.("[data-open-section]")
    if (tocChip) {
      const id = tocChip.dataset.openSection
      const target = doc.getElementById(id)
      if (!target) return
      const chapter = target.closest(".chapter")
      $$(".section-block", chapter).forEach((section) => {
        if (section !== target) section.open = false
      })
      target.open = true
      history.pushState(null, "", "#" + id)
      window.requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "start" }))
      return
    }
    const openBtn = event.target.closest?.("[data-open-chapter]")
    if (openBtn) {
      openChapter(openBtn.dataset.openChapter)
    }
  })

  doc.getElementById("expand-all")?.addEventListener("click", () => {
    for (const chapter of chapterEls) {
      if (chapter.classList.contains("hidden-by-filter")) continue
      chapter.open = true
      $$(".section-block", chapter).forEach((section) => (section.open = true))
    }
    syncActiveCards()
  })
  doc.getElementById("collapse-all")?.addEventListener("click", () => {
    for (const chapter of chapterEls) {
      chapter.open = false
      $$(".section-block", chapter).forEach((section) => (section.open = false))
    }
    syncActiveCards()
  })

  // ── search ───────────────────────────────────────────────────────────────
  if (searchInput) {
    const explorer = doc.getElementById("chapters")
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value.trim().toLowerCase()
      const visible = applyFilters()
      if (searchQuery && !searchScrolled && explorer) {
        const top = explorer.getBoundingClientRect().top
        if (top > window.innerHeight * 0.65) {
          explorer.scrollIntoView({ behavior: "smooth", block: "start" })
          searchScrolled = true
        }
      }
      if (!searchQuery) searchScrolled = false
      void visible
    })
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        searchInput.value = ""
        searchQuery = ""
        searchScrolled = false
        applyFilters()
        searchInput.blur()
        return
      }
      if (event.key === "Enter") {
        const first = cards.find((card) => !card.classList.contains("hidden-by-filter"))
        if (first) {
          event.preventDefault()
          openChapter(first.dataset.card)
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
    if (searchInput && searchInput.offsetParent !== null) {
      event.preventDefault()
      searchInput.focus()
      searchInput.select()
    }
  })

  // ── hash navigation + jump links ─────────────────────────────────────────
  const revealId = (id, smooth) => {
    if (!id || id === "top") {
      window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" })
      return true
    }
    const target = doc.getElementById(id)
    if (!target) return false
    const hiddenChapter = target.closest?.(".chapter.hidden-by-filter") || target.closest?.(".chapter-card.hidden-by-filter")
    if (hiddenChapter) clearFilters()
    let node = target
    while (node && node !== doc.body) {
      if (node.tagName === "DETAILS") node.open = true
      node = node.parentElement
    }
    const chapter = target.closest?.("details.chapter")
    if (chapter) {
      for (const other of chapterEls) if (other !== chapter) other.open = false
      syncActiveCards()
    }
    window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" })
    })
    return true
  }

  doc.addEventListener("click", (event) => {
    const anchor = event.target.closest?.('a[href^="#"]')
    if (!anchor) return
    const href = anchor.getAttribute("href")
    if (!href || href === "#") return
    const id = decodeURIComponent(href.slice(1))
    if (id === "top" || doc.getElementById(id)) {
      event.preventDefault()
      if (id !== "top") history.pushState(null, "", href)
      else history.pushState(null, "", "#top")
      revealId(id, true)
    }
  })
  window.addEventListener("hashchange", () => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) revealId(id, false)
  })
  if (window.location.hash.length > 1) {
    const id = decodeURIComponent(window.location.hash.slice(1))
    window.setTimeout(() => revealId(id, false), 60)
  }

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
    syncActiveCards()
  })

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: pipeline
  // ════════════════════════════════════════════════════════════════════════
  const PIPELINE = [
    {
      key: "inbox",
      label: "输入与投递",
      tag: "Inbox",
      title: "输入先入队，投递之后才进入模型历史",
      one: "用户消息、/compact 与移动控制项都先写进 session_inbox；只有被投递的那一项才变成模型可见的消息。",
      points: [
        "steer 是默认投递方式：在下一个安全 Step 边界按入队顺序投递；queue 则等到空闲边界再投递。",
        "投递是持久事件投影：session.inbox.delivered 在同一个事务里消费 inbox 行并插入可见消息。",
        "新输入被提升时会把 agent 的 step 配额重置为 1；控制项（压缩、移动）会形成投递边界。",
      ],
      sources: "session/inbox.ts · session/session.ts · specs/v2/session.md",
      links: [
        { slug: "04-step-lifecycle", label: "执行生命周期" },
        { slug: "01-overview", label: "总览" },
      ],
    },
    {
      key: "assemble",
      label: "装配上下文",
      tag: "Select + Load",
      title: "每个 Step 都从数据库重新装配请求",
      one: "系统提示、指令基线、工具快照与活跃历史，都按规则现算；没有常驻内存、越滚越大的消息数组。",
      points: [
        "select 固定 agent、权限、Code Mode 模式、工具快照与指令源；load 解析模型并从最近可重放的压缩边界读历史。",
        "历史边界：completed 的压缩（摘要或原生 checkpoint）成为新的起点；未完成或不可重放的窗口被跳过。",
        "指令变化不修改系统提示前缀，而是渲染成一条 system 更新消息追加到历史末尾。",
      ],
      sources: "session/context.ts · session/history.ts · session/instructions/",
      links: [
        { slug: "02-request-assembly", label: "请求解剖" },
        { slug: "03-message-projection", label: "消息投影" },
        { slug: "05-instructions", label: "指令系统" },
      ],
    },
    {
      key: "measure",
      label: "度量预算",
      tag: "Measure",
      title: "先量出请求有多大，再决定能不能发",
      one: "用最近一次 provider 返回的真实 token 作锚点，加上其后的字符估算，得到当前请求大小并对比窗口天花板。",
      points: [
        "估算前先做与真实请求一致的降级：不支持的媒体换成文字、超预算的旧媒体换成移除说明。",
        "天花板 = 输入窗口 − max(15% 窗口, 16k)（可用 compaction.buffer 覆盖）。",
        "主请求的输出上限还会按剩余空间拟合，确保输入 + maxTokens 不超过窗口的 99%。",
      ],
      sources: "session/compaction.ts（estimatePrompt / calculateCeiling）· session/model-request.ts",
      links: [
        { slug: "07-measurement-window", label: "度量与窗口" },
        { slug: "06-limits-media-tools", label: "媒体预算与截断" },
      ],
    },
    {
      key: "compact",
      label: "压缩决策",
      tag: "Compact?",
      title: "到期就压缩：能用后台摘要就直接换入",
      one: "估计值跨过天花板就触发自动压缩；如果之前已在后台写好摘要并扣住，这一步几乎零等待。",
      points: [
        "距触发点约 60k token 时后台预计算摘要（只覆盖刚被缓存的前缀），生成后先不换入，避免改写缓存前缀。",
        "到期换入：生成 checkpoint（摘要 + recent-context），历史读取从此行开始，同时推进指令纪元。",
        "provider 报 ContextOverflow 时按 85% / 70% / 50% / 35% 逐级缩小目标；原生压缩模型则交给 provider 生成替换窗口。",
      ],
      sources: "session/compaction.ts · session/compaction-subagents.ts · session/history.ts",
      links: [
        { slug: "08-compaction-summary", label: "总结式压缩" },
        { slug: "09-compaction-background-native", label: "后台 / 空闲 / 原生压缩" },
      ],
    },
    {
      key: "call",
      label: "调用与恢复",
      tag: "Stream + Recover",
      title: "一次 llm.stream，配一整套可恢复分支",
      one: "工具调用并发执行、输出统一截断；未产生持久输出前的失败尽量在同一个逻辑 Step 内恢复。",
      points: [
        "每个本地工具结果先经过 ToolOutput.truncate（2000 行 / 50 KiB，完整内容落盘保留 7 天）。",
        "ContextOverflow → 一次 overflow 压缩后重建同一 Step；MediaLimit/PayloadTooLarge → 收紧媒体预算重试。",
        "通用错误按抖动指数退避最多重试 4 次；finish=length 最多自动续写 2 次；溢出压缩每个 Step 只允许一次。",
      ],
      sources: "session/runner/llm.ts · session/runner/step.ts · tool-output.ts · session/media-limit.ts",
      links: [
        { slug: "04-step-lifecycle", label: "执行生命周期" },
        { slug: "06-limits-media-tools", label: "工具截断与媒体" },
        { slug: "10-caching-providers", label: "缓存与 Provider 适配" },
      ],
    },
  ]

  const initPipeline = () => {
    const container = $('[data-widget="pipeline"]')
    if (!container) return
    let active = 0
    const render = () => {
      const stage = PIPELINE[active]
      container.innerHTML =
        `<div class="widget-head"><div class="widget-title">一次请求的五个阶段</div><div class="widget-sub">点击任一阶段查看它做什么、对应哪一章</div></div>` +
        `<div class="pipeline-steps" role="tablist" aria-label="请求流水线阶段">` +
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
        `<div class="pd-kicker">阶段 ${active + 1} / ${PIPELINE.length} · ${esc(stage.tag)}</div>` +
        `<h3 class="pd-title">${esc(stage.title)}</h3>` +
        `<p class="pd-one">${esc(stage.one)}</p>` +
        `<ul class="pd-points">${stage.points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul>` +
        `<div class="pd-foot"><span class="pd-source">${esc(stage.sources)}</span>` +
        `<div class="pd-links">${stage.links
          .map((link) => `<a class="btn btn-small" href="#ch-${link.slug}">${esc(link.label)} →</a>`)
          .join("")}</div></div>` +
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
    container.innerHTML =
      `<div class="widget-head"><div class="widget-title">上下文预算计算器</div><div class="widget-sub">拖动滑块，看窗口、预留、输出上限与触发点如何互相影响（公式简化自 v2.6.0 源码）</div></div>` +
      `<div class="calc-grid">` +
      `<div class="calc-controls">` +
      `<label class="field"><span class="field-row"><span>模型窗口（context）</span><span class="field-val" id="calc-window-val"></span></span>` +
      `<input id="calc-window" type="range" min="64000" max="1048576" step="8000" value="200000"></label>` +
      `<label class="field"><span class="field-row"><span>预留比例（compaction.buffer）</span></span>` +
      `<select id="calc-buffer"><option value="10">10%</option><option value="15" selected>15%（默认）</option><option value="20">20%</option><option value="25">25%</option><option value="30">30%</option></select></label>` +
      `<label class="field"><span class="field-row"><span>模型输出上限（limit.output）</span><span class="field-val" id="calc-output-val"></span></span>` +
      `<input id="calc-output" type="range" min="8000" max="128000" step="4000" value="32000"></label>` +
      `<label class="field"><span class="field-row"><span>当前已用（实测 + 估算）</span><span class="field-val" id="calc-used-val"></span></span>` +
      `<input id="calc-used" type="range" min="0" max="200000" step="2000" value="96000"></label>` +
      `</div>` +
      `<div class="calc-results">` +
      `<div class="bar-wrap">` +
      `<div class="bar-title-row"><span class="bar-title">输入窗口占用示意</span><span class="status-pill safe" id="calc-status">安全区</span></div>` +
      `<div class="budget-bar" id="calc-bar">` +
      `<div class="budget-fill" id="calc-fill"></div>` +
      `<div class="budget-mark precompute" id="calc-mark-precompute"><span class="mark-label" id="calc-mark-precompute-label"></span></div>` +
      `<div class="budget-mark ceiling" id="calc-mark-ceiling"><span class="mark-label" id="calc-mark-ceiling-label"></span></div>` +
      `</div>` +
      `<div class="bar-axis"><span>0</span><span id="calc-axis-mid"></span><span id="calc-axis-max"></span></div>` +
      `</div>` +
      `<div class="calc-stats">` +
      `<div class="stat"><span class="stat-label">自动压缩触发点（ceiling）</span><span class="stat-value" id="calc-ceiling"></span></div>` +
      `<div class="stat"><span class="stat-label">默认预留区</span><span class="stat-value" id="calc-reserve"></span></div>` +
      `<div class="stat"><span class="stat-label">本次回复输出上限 maxTokens</span><span class="stat-value" id="calc-maxtokens"></span></div>` +
      `<div class="stat"><span class="stat-label">距触发点剩余</span><span class="stat-value" id="calc-remaining"></span></div>` +
      `<div class="stat"><span class="stat-label">后台预计算大概从（示意）</span><span class="stat-value" id="calc-precompute"></span></div>` +
      `<div class="stat"><span class="stat-label">摘要请求可用空间 summaryRoom</span><span class="stat-value" id="calc-summaryroom"></span></div>` +
      `</div>` +
      `<div class="calc-explain" id="calc-explain"></div>` +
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

      // 示意：按 cycleStart = 0 估算后台预计算线；实际为 ceiling - min(60000, (ceiling - cycleStart)/2)
      const lead = Math.min(60000, Math.floor(Math.max(0, ceiling) / 2))
      const precomputeLine = Math.max(0, ceiling - lead)

      const pctOf = (value) => Math.max(0, Math.min(100, (value / win) * 100))
      const fill = text("calc-fill")
      fill.style.width = pctOf(used).toFixed(2) + "%"
      const reached = used >= ceiling
      fill.classList.toggle("over", reached)
      text("calc-mark-ceiling").style.left = pctOf(ceiling).toFixed(2) + "%"
      text("calc-mark-ceiling-label").textContent = "触发 " + fmtK(ceiling)
      text("calc-mark-precompute").style.left = pctOf(precomputeLine).toFixed(2) + "%"
      text("calc-mark-precompute-label").textContent = "预计算 ~" + fmtK(precomputeLine)

      text("calc-window-val").textContent = fmtK(win) + " (" + fmt(win) + ")"
      text("calc-output-val").textContent = fmtK(output)
      text("calc-used-val").textContent = fmtK(used) + " · " + Math.round((used / win) * 100) + "%"
      text("calc-axis-mid").textContent = fmtK(win / 2)
      text("calc-axis-max").textContent = fmtK(win)
      text("calc-ceiling").innerHTML = fmt(ceiling) + " <small>tokens</small>"
      text("calc-reserve").innerHTML = fmt(reserve) + " <small>tokens</small>"
      text("calc-maxtokens").innerHTML = fmt(maxTokens) + " <small>tokens</small>"
      text("calc-remaining").innerHTML =
        (ceiling - used >= 0 ? "+" : "") + fmt(ceiling - used) + " <small>tokens</small>"
      text("calc-precompute").innerHTML = "~" + fmt(precomputeLine) + " <small>tokens</small>"
      text("calc-summaryroom").innerHTML = "~" + fmt(summaryRoom) + " <small>tokens</small>"

      const status = text("calc-status")
      status.classList.remove("safe", "warn", "danger")
      if (used >= ceiling) {
        status.classList.add("danger")
        status.textContent = "已到触发点：下一步自动压缩"
      } else if (used >= precomputeLine) {
        status.classList.add("warn")
        status.textContent = "接近上限：后台摘要可能已启动"
      } else {
        status.classList.add("safe")
        status.textContent = "安全区：正常发送，前缀稳定"
      }

      let advice = ""
      if (used >= ceiling) {
        advice = `已越过触发点 <strong>${fmt(ceiling)}</strong>：下一次自动压缩会把上下文压成一份 checkpoint（摘要 + 最近保留段），把占用降回几万 token 量级。`
      } else if (used >= precomputeLine) {
        advice = `已进入后台预计算区间：距离触发点不到 <strong>${fmt(ceiling - precomputeLine)}</strong> token，系统可能已在后台写好摘要并扣住，等到点直接换入，几乎零等待。`
      } else {
        advice = `还在安全区。距触发点还有 <strong>${fmt(ceiling - used)}</strong> token；继续追加消息不会改动已有前缀，prompt cache 保持命中。`
      }

      text("calc-explain").innerHTML =
        `<div><strong>现在：</strong>${advice}</div>` +
        `<div style="margin-top:6px"><strong>本次输出上限：</strong>maxTokens = min(输出上限 ${fmtK(requested)}, max(1,024, floor(窗口 × 99%) − 已用)) = <strong>${fmt(maxTokens)}</strong>。这样输入 + 输出不会超过窗口。</div>` +
        `<div class="overflow-row"><strong>如果此刻被 provider 拒绝（ContextOverflow）：</strong>摘要目标先降到 <span class="step-pill hit">85% → ${fmtK(Math.min(ceiling, Math.floor(used * 0.85)))}</span>，仍被拒则依次尝试 <span class="step-pill">70% → ${fmtK(Math.floor(used * 0.7))}</span> <span class="step-pill">50% → ${fmtK(Math.floor(used * 0.5))}</span> <span class="step-pill">35% → ${fmtK(Math.floor(used * 0.35))}</span></div>` +
        `<div style="margin-top:6px;font-size:12px;color:var(--text-faint)">预计算线按 cycleStart = 0 作示意；源码实际取 ceiling − min(60k, (ceiling − cycleStart) / 2)，cycleStart 是本轮第一条实测 assistant 的 prompt token。summaryRoom 也做了简化（按 16k 摘要预留估算）。</div>`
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
        held: "none", // none | writing | ready
        timer: null,
        checkpoint: null,
        history,
        totalTurns: 4,
        compactionCount: 0,
        cache: "hot", // hot | rewritten
        logs: [
          { kind: "info", text: "演示开始：模型窗口 200k，默认预留 15% → 自动压缩触发点 170k；当前有 4 轮对话共 72k token。" },
          { kind: "info", text: "尝试继续发送消息，观察后台摘要、到达阈值换入、手动压缩与 overflow 压缩。" },
        ],
      }
    }
    let sim = makeInitial()
    const precomputeLead = () =>
      Math.min(60000, Math.floor(Math.max(0, CEILING - sim.cycleStart) / 2))
    const precomputeThreshold = () => CEILING - precomputeLead()

    const log = (text, kind = "info") => {
      sim.logs.push({ kind, text })
      if (sim.logs.length > 30) sim.logs = sim.logs.slice(-30)
    }

    container.innerHTML =
      `<div class="widget-head"><div class="widget-title">压缩模拟器</div><div class="widget-sub">窗口 200k · 触发点 170k · 跟着按钮点，看每一步发生时历史与缓存怎么变</div></div>` +
      `<div class="sim-controls">` +
      `<button class="btn btn-primary btn-small" type="button" data-sim="send">发送一轮对话（+15k）</button>` +
      `<button class="btn btn-small" type="button" data-sim="manual">手动 /compact</button>` +
      `<button class="btn btn-small" type="button" data-sim="overflow">模拟 provider 报 overflow</button>` +
      `<button class="btn btn-small btn-ghost" type="button" data-sim="reset">重置</button>` +
      `</div>` +
      `<div class="sim-status" id="sim-status"></div>` +
      `<div class="sim-bar-wrap">` +
      `<div class="sim-history" id="sim-history"></div>` +
      `<div class="budget-bar" id="sim-bar">` +
      `<div class="budget-fill" id="sim-fill"></div>` +
      `<div class="budget-mark precompute" id="sim-mark-pre"><span class="mark-label" id="sim-mark-pre-label"></span></div>` +
      `<div class="budget-mark ceiling" id="sim-mark-ceil"><span class="mark-label" id="sim-mark-ceil-label"></span></div>` +
      `</div>` +
      `<div class="bar-axis"><span>0</span><span>窗口 200k</span></div>` +
      `</div>` +
      `<div class="sim-log" id="sim-log" aria-live="polite"></div>`

    const el = (id) => $("#" + id, container)

    const render = () => {
      // status chips
      const heldText =
        sim.held === "none"
          ? '<span class="sim-chip">预备摘要：无</span>'
          : sim.held === "writing"
            ? '<span class="sim-chip held">后台摘要：写入中…</span>'
            : '<span class="sim-chip held">预备摘要：已就绪（held，未换入）</span>'
      const cacheText =
        sim.cache === "hot"
          ? '<span class="sim-chip hot">缓存：热（前缀未变）</span>'
          : '<span class="sim-chip cold">缓存：前缀已重写（新 checkpoint）</span>'
      const cpText = sim.checkpoint
        ? `<span class="sim-chip">历史起点：S${sim.compactionCount} checkpoint</span>`
        : '<span class="sim-chip">历史起点：第 1 条消息</span>'
      el("sim-status").innerHTML =
        `<span class="sim-chip">当前占用：<b>${fmt(sim.tokens)}</b> / ${fmt(WINDOW)} tokens</span>` + cpText + heldText + cacheText

      // bar
      const pre = precomputeThreshold()
      const fill = el("sim-fill")
      fill.style.width = Math.max(0, Math.min(100, (sim.tokens / WINDOW) * 100)).toFixed(2) + "%"
      fill.classList.toggle("over", sim.tokens >= CEILING)
      el("sim-mark-ceil").style.left = ((CEILING / WINDOW) * 100).toFixed(2) + "%"
      el("sim-mark-ceil-label").textContent = "触发 " + fmtK(CEILING)
      el("sim-mark-pre").style.left = ((pre / WINDOW) * 100).toFixed(2) + "%"
      el("sim-mark-pre-label").textContent = "预计算 ~" + fmtK(pre)

      // history chips
      const chips = []
      for (const item of sim.history) {
        if (item.type === "checkpoint") chips.push(`<span class="hist-item checkpoint">${esc(item.label)} · ~${fmtK(item.tokens)}</span>`)
        else if (item.type === "recent") chips.push(`<span class="hist-item checkpoint">${esc(item.label)} · ~${fmtK(item.tokens)}</span>`)
        else chips.push(`<span class="hist-item turn">${esc(item.label)} · ${fmtK(item.tokens)}</span>`)
      }
      el("sim-history").innerHTML =
        chips.length > 0 ? chips.join('<span class="hist-arrow">·</span>') : '<span class="hist-arrow">（空历史）</span>'

      // logs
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
      const summaryTokens = 4000
      const recentTokens = 5000
      const nextTokens = summaryTokens + recentTokens
      sim.history = [
        { type: "checkpoint", label: "S" + sim.compactionCount + " 摘要", tokens: summaryTokens },
        { type: "recent", label: "recent-context", tokens: recentTokens },
      ]
      sim.tokens = nextTokens
      sim.cycleStart = nextTokens
      sim.checkpoint = true
      sim.cache = "rewritten"
      log(
        `压缩完成（${reason}）：活跃历史被替换为 S${sim.compactionCount} checkpoint（摘要 ~4k + recent-context ~5k），占用降到 ${fmt(nextTokens)} token。`,
        "good",
      )
      log("前缀被重写：prompt cache 从新 checkpoint 重新开始写入；之后继续追加消息时前缀保持稳定。", "info")
      render()
    }

    const startBackground = () => {
      sim.held = "writing"
      const threshold = precomputeThreshold()
      log(
        `达到后台预计算线（触发点 ${fmt(CEILING)} − min(60k, 可用空间一半) = ${fmt(threshold)}）：后台开始把最新一轮之前的前缀写成摘要…`,
        "info",
      )
      render()
      sim.timer = setTimeout(() => {
        sim.timer = null
        if (sim.held !== "writing") return
        sim.held = "ready"
        log("后台摘要写好了，但先扣住不换入（held）：现在换入会改写前缀、丢弃热缓存。等真正到期再换。", "good")
        render()
      }, 1500)
    }

    const autoCompact = () => {
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
        log("到达触发点，但后台摘要还在写：前台等它完成（通常只差剩余部分）…", "warn")
      }
      if (sim.held === "ready") {
        log("到达自动压缩触发点：直接把已就绪的后台摘要换入（usePrecomputed），不需要重新生成。", "good")
        swapCompact("auto · swap 换入预备摘要")
      } else {
        log("到达自动压缩触发点：没有预备摘要，开始前台摘要压缩（summarize），整段对话原样发送以复用缓存并追加摘要提示。", "warn")
        swapCompact("auto · 前台 summarize")
      }
    }

    const sendTurn = () => {
      sim.totalTurns++
      sim.tokens += TURN_COST
      sim.history.push({ type: "turn", label: "E" + sim.totalTurns, tokens: TURN_COST })
      if (sim.cache === "rewritten") sim.cache = "hot"
      log(`发送一轮新对话（约 +${fmtK(TURN_COST)} token）→ 当前 ${fmt(sim.tokens)} token。追加在末尾，不改变已有前缀。`, "info")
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
        log("手动 /compact：Nothing to compact yet（可压缩内容太少），忽略。", "warn")
        render()
        return
      }
      log("收到手动 /compact 控制项（走 inbox，与普通消息同队列；完成后会写入一条 completed 压缩消息）。", "info")
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
        log("后台摘要尚未完成，先等它写完…", "info")
      }
      if (sim.held === "ready") {
        log("手动压缩：正好有已就绪的预备摘要，直接换入。", "good")
        swapCompact("manual · swap 换入预备摘要")
      } else {
        log("手动压缩：重新生成摘要（如果整段对话仍放得下，会原样发送以复用缓存）。", "info")
        swapCompact("manual · summarize")
      }
    }

    const simulateOverflow = () => {
      if (sim.tokens <= 10000) {
        log("模拟 provider 报 ContextOverflow：内容本来就很少，压缩无意义。", "warn")
        render()
        return
      }
      const rejected = sim.tokens
      log(`provider 拒绝请求：ContextOverflow（请求过长）。被拒时估计值 ≈ ${fmt(rejected)} token。`, "bad")
      log(
        `deliver 收缩：首次目标 = min(触发点, floor(${fmt(rejected)} × 0.85)) = ${fmt(
          Math.min(CEILING, Math.floor(rejected * 0.85)),
        )} token；仍被拒就依次乘 0.70 / 0.50 / 0.35，并把转录逐级退化为纯文本。`,
        "warn",
      )
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
      }
      log("本次在 85% 目标即成功生成摘要（演示只展示第一档收缩）。", "info")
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
    for (const chapter of docData.chapters) {
      for (const question of chapter.questions ?? []) items.push({ question, chapter })
    }
    if (items.length === 0) {
      container.remove()
      return
    }
    const visible = 8
    container.innerHTML =
      `<div class="widget-head"><div class="widget-title">按问题进入</div><div class="widget-sub">点击问题会直接展开对应章节并滚动过去 · 共 ${items.length} 个问题</div></div>` +
      `<div class="scenario-grid">` +
      items
        .map(
          (item, index) =>
            `<button class="scenario${index >= visible ? " hidden-more" : ""}" type="button" data-open-chapter="${item.chapter.slug}">` +
            `<span class="scenario-q">${esc(item.question)}</span>` +
            `<span class="scenario-ch"><span class="card-num">${esc(item.chapter.num)}</span>` +
            `<span class="level-badge lv-${lvClass(item.chapter.level)}">${esc(item.chapter.level)}</span>` +
            `<span>${esc(item.chapter.title)}</span></span>` +
            `</button>`,
        )
        .join("") +
      `</div>` +
      (items.length > visible
        ? `<div class="scenario-more"><button class="link-btn" type="button" data-show-scenarios>查看全部 ${items.length} 个问题 ↓</button></div>`
        : "")
    const moreButton = $("[data-show-scenarios]", container)
    moreButton?.addEventListener("click", () => {
      const expanded = container.classList.toggle("scenarios-expanded")
      for (const button of $$(".scenario.hidden-more", container)) {
        button.classList.toggle("hidden-more", !expanded)
      }
      moreButton.textContent = expanded ? "收起部分问题 ↑" : `查看全部 ${items.length} 个问题 ↓`
    })
  }

  // ── boot widgets ─────────────────────────────────────────────────────────
  initPipeline()
  initBudget()
  initCompaction()
  initScenarios()
})()
