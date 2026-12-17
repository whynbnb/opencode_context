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

  const lvClass = (level) => (level === "入门" ? "beginner" : level === "深入" ? "deep" : "advanced")

  let docData = { chapters: [], modules: [], continueLinks: {} }
  const dataEl = doc.getElementById("doc-data")
  if (dataEl) {
    try {
      docData = JSON.parse(dataEl.textContent || "{}")
    } catch {
      docData = { chapters: [], modules: [], continueLinks: {} }
    }
  }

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
    const chips = entry.links
      .map(
        (link) =>
          `<a class="continue-link" href="${esc(link.href)}" title="第 ${esc(link.chapterNum)} 章 · ${esc(link.chapterTitle)}">` +
          `<span class="cl-num">${esc(link.chapterNum)}</span>` +
          `<span class="cl-text">${esc(link.label)}</span>` +
          `<span class="cl-arrow" aria-hidden="true">→</span>` +
          `</a>`,
      )
      .join("")
    return (
      `<div class="continue" data-continue="${esc(sourceId)}">` +
      `<span class="continue-label">继续看</span>` +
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

  // ── search / filter state (scoped to the active view) ────────────────────
  const chapterBySlug = new Map((docData.chapters ?? []).map((chapter) => [chapter.slug, chapter]))
  const moduleById = new Map((docData.modules ?? []).map((item) => [item.id, item]))
  const levelButtons = $$("[data-level-filter]")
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
        !searchQuery || (isHub ? moduleSearchText(key) : chapterSearchText(key)).includes(searchQuery)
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
  for (const button of levelButtons) {
    button.addEventListener("click", () => {
      const view = button.closest(".spa-view")
      if (!view || view !== activeView || pageKind === "split") return
      setLevelFilter(button.dataset.levelFilter || "all", view)
      applyFilters()
    })
  }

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
        : pageKind === "demo" || pageKind === "split"
          ? "demo"
          : moduleId === "meta"
            ? "meta"
            : "modules"
    for (const link of topnavLinks) {
      const active = link.dataset.nav === navKey
      link.classList.toggle("active", active)
      if (active) link.setAttribute("aria-current", "page")
      else link.removeAttribute("aria-current")
    }
    if (searchInput) {
      searchInput.disabled = pageKind === "split"
      searchInput.placeholder =
        pageKind === "split" ? "并排阅读中…" : pageKind === "hub" ? "搜索模块 / 章节…" : "搜索章节 / 问题…"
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
          if (first) first.click()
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

  // ── split reading controls ───────────────────────────────────────────────
  doc.getElementById("side-by-side-btn")?.addEventListener("click", () => {
    navigateHref(ROUTE_SPLIT, { push: true })
  })
  doc.getElementById("exit-split-btn")?.addEventListener("click", () => {
    navigateHref("#/demo", { push: true })
  })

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
  const PIPELINE = [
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
  ]

  const initPipeline = () => {
    const container = $('[data-widget="pipeline"]')
    if (!container) return
    let active = 0
    const render = () => {
      const stage = PIPELINE[active]
      container.innerHTML =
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
        `<div class="pd-kicker">阶段 ${active + 1} / ${PIPELINE.length}</div>` +
        `<h3 class="pd-title">${esc(stage.title)}</h3>` +
        `<p class="pd-one">${esc(stage.one)}</p>` +
        continueHtml("pipeline." + stage.key) +
        `<details class="pd-more"><summary>细节与源码</summary><ul class="pd-points">${stage.points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul><div class="pd-source">${esc(stage.sources)}</div></details>` +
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
      `<div class="calc-grid">` +
      `<div class="calc-controls">` +
      `<label class="field"><span class="field-row"><span>模型窗口</span><span class="field-val" id="calc-window-val"></span></span>` +
      `<input id="calc-window" type="range" min="64000" max="1048576" step="8000" value="200000"></label>` +
      `<label class="field"><span class="field-row"><span>预留比例</span><span class="field-val" id="calc-buffer-val"></span></span>` +
      `<select id="calc-buffer"><option value="10">10%</option><option value="15" selected>15%</option><option value="20">20%</option><option value="25">25%</option><option value="30">30%</option></select></label>` +
      `<label class="field"><span class="field-row"><span>输出上限</span><span class="field-val" id="calc-output-val"></span></span>` +
      `<input id="calc-output" type="range" min="8000" max="128000" step="4000" value="32000"></label>` +
      `<label class="field"><span class="field-row"><span>当前已用</span><span class="field-val" id="calc-used-val"></span></span>` +
      `<input id="calc-used" type="range" min="0" max="200000" step="2000" value="96000"></label>` +
      `</div>` +
      `<div class="calc-results">` +
      `<div class="bar-wrap">` +
      `<div class="bar-title-row"><span class="bar-title">窗口占用</span><span class="status-pill safe" id="calc-status">安全区</span></div>` +
      `<div class="budget-bar" id="calc-bar">` +
      `<div class="budget-fill" id="calc-fill"></div>` +
      `<div class="budget-mark precompute" id="calc-mark-precompute"><span class="mark-label" id="calc-mark-precompute-label"></span></div>` +
      `<div class="budget-mark ceiling" id="calc-mark-ceiling"><span class="mark-label" id="calc-mark-ceiling-label"></span></div>` +
      `</div>` +
      `<div class="bar-axis"><span>0</span><span id="calc-axis-mid"></span><span id="calc-axis-max"></span></div>` +
      `</div>` +
      `<div class="calc-stats">` +
      `<div class="stat"><span class="stat-label">触发点 ceiling</span><span class="stat-value" id="calc-ceiling"></span></div>` +
      `<div class="stat"><span class="stat-label">本次输出上限</span><span class="stat-value" id="calc-maxtokens"></span></div>` +
      `<div class="stat"><span class="stat-label">距触发剩余</span><span class="stat-value" id="calc-remaining"></span></div>` +
      `<div class="stat"><span class="stat-label">摘要空间（估）</span><span class="stat-value" id="calc-summaryroom"></span></div>` +
      `</div>` +
      `<div class="calc-explain" id="calc-explain"></div>` +
      continueHtml("budget.main") +
      `<details class="calc-more"><summary>公式与 overflow 收缩</summary><div id="calc-details"></div>` +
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
      text("calc-mark-ceiling-label").textContent = "触发 " + fmtK(ceiling)
      text("calc-mark-precompute").style.left = pctOf(precomputeLine).toFixed(2) + "%"
      text("calc-mark-precompute-label").textContent = "预计算 ~" + fmtK(precomputeLine)

      text("calc-window-val").textContent = fmtK(win)
      text("calc-buffer-val").textContent = pct + "% · 留 " + fmtK(reserve)
      text("calc-output-val").textContent = fmtK(output)
      text("calc-used-val").textContent = fmtK(used) + " (" + Math.round((used / win) * 100) + "%)"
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
        status.textContent = "该压缩了"
        advice = `已越过触发点 <strong>${fmt(ceiling)}</strong>，下一步会压成 checkpoint。`
      } else if (used >= precomputeLine) {
        status.classList.add("warn")
        status.textContent = "接近上限"
        advice = `后台摘要可能已启动，到 <strong>${fmt(ceiling)}</strong> 时直接换入。`
      } else {
        status.classList.add("safe")
        status.textContent = "安全区"
        advice = `距触发还有 <strong>${fmt(ceiling - used)}</strong> token，前缀缓存稳定。`
      }
      text("calc-explain").innerHTML = advice

      text("calc-details").innerHTML =
        `<div class="formula-line">触发点 = 窗口 − max(floor(窗口 × 15%), 窗口 ≥ 32k ? 16k : 0)，可用 buffer 覆盖：当前 = ${fmt(win)} − ${fmt(reserve)} = <strong>${fmt(ceiling)}</strong>。</div>` +
        `<div class="formula-line">maxTokens = min(输出上限, max(1024, floor(窗口 × 99%) − 已用)) = <strong>${fmt(maxTokens)}</strong>；摘要空间 ≈ 窗口 − min(16k, maxTokens) = <strong>${fmt(summaryRoom)}</strong>。</div>` +
        `<div class="formula-line overflow-explain"><strong>什么是「被 provider 拒绝 overflow」？</strong>本地估算（实测锚点 + 字符估算）认为这次请求放得下，但 provider 的真实 token 计数或窗口上限更严格：请求刚发出、还没产生任何回答或工具调用，就被直接以「上下文过长」拒绝（错误类型 <code>ContextOverflow</code>，有时是 <code>PayloadTooLarge</code>）。</div>` +
        `<div class="formula-line overflow-explain">OpenCode 收到这种拒绝后，会在同一个 Step 内立即触发一次 <strong>overflow 压缩</strong>（每个 Step 最多一次），并以这次被拒请求的估计大小为基准，把摘要目标先降到它的 85%；若仍被拒，就按 70% / 50% / 35% 继续缩小，同时逐级把旧对话转录成更短的纯文本：</div>` +
        `<div class="formula-line">摘要目标按当前估计逐级收缩：` +
        `<span class="step-pill hit">85% → ${fmtK(Math.min(ceiling, Math.floor(used * 0.85)))}</span> ` +
        `<span class="step-pill">70% → ${fmtK(Math.floor(used * 0.7))}</span> ` +
        `<span class="step-pill">50% → ${fmtK(Math.floor(used * 0.5))}</span> ` +
        `<span class="step-pill">35% → ${fmtK(Math.floor(used * 0.35))}</span></div>` +
        `<div class="formula-line muted">教学简化：预计算线按 cycleStart = 0 估算（源码为 ceiling − min(60k, (ceiling − cycleStart) / 2)）；summaryRoom 按 16k 预留估算。</div>`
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
        held: "none",
        timer: null,
        checkpoint: null,
        history,
        totalTurns: 4,
        compactionCount: 0,
        cache: "hot",
        logs: [{ kind: "info", text: "初始：4 轮对话共 72k；窗口 200k，触发点 170k。" }],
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
      `<button class="btn btn-primary btn-small" type="button" data-sim="send">发送 +1 轮（+15k）</button>` +
      `<button class="btn btn-small" type="button" data-sim="manual">手动 /compact</button>` +
      `<button class="btn btn-small" type="button" data-sim="overflow">模拟 overflow</button>` +
      `<button class="btn btn-small btn-ghost" type="button" data-sim="reset">重置</button>` +
      `</div>` +
      `<div class="sim-status" id="sim-status"></div>` +
      `<details class="sim-help"><summary>什么是「预备摘要」？</summary><div class="sim-help-body">` +
      `<p><strong>预备摘要（held summary）</strong>是提前在后台写好、但先扣住不换入历史的压缩摘要。当估算值距离自动压缩触发点约 60k token 时，后台会先把当前对话的前缀（截止到最近一次响应之前）总结好——这段前缀刚被 provider 处理过，写摘要可以直接复用 prompt cache。</p>` +
      `<p>摘要写好后<strong>不会立刻替换历史</strong>：现在换入会改写已发送的前缀，让之后每一步的缓存全部失效。它会作为 held 状态暂存，等估计值真正越过触发点（或手动 /compact、缓存已冷的恢复时刻）再一次性换入，生成 checkpoint，几乎零等待；若期间历史变了、尾部太长（超过 40%）或连续失败，就会被丢弃并改走前台摘要。即使最终没用上，后台生成它的 token 也已经计费。</p>` +
      `</div>` + continueHtml("compaction.help") + `</details>` +
      `<div class="sim-bar-wrap">` +
      `<div class="sim-history" id="sim-history"></div>` +
      `<div class="budget-bar" id="sim-bar">` +
      `<div class="budget-fill" id="sim-fill"></div>` +
      `<div class="budget-mark precompute" id="sim-mark-pre"><span class="mark-label" id="sim-mark-pre-label"></span></div>` +
      `<div class="budget-mark ceiling" id="sim-mark-ceil"><span class="mark-label" id="sim-mark-ceil-label"></span></div>` +
      `</div>` +
      `<div class="bar-axis"><span>0</span><span>窗口 200k</span></div>` +
      `</div>` +
      `<div class="sim-log" id="sim-log" aria-live="polite"></div>` +
      continueHtml("compaction.main")

    const el = (id) => $("#" + id, container)

    const render = () => {
      const heldText =
        sim.held === "none"
          ? '<span class="sim-chip">预备摘要：无</span>'
          : sim.held === "writing"
            ? '<span class="sim-chip held">后台摘要：写入中…</span>'
            : '<span class="sim-chip held">预备摘要：已就绪（held）</span>'
      const cacheText =
        sim.cache === "hot"
          ? '<span class="sim-chip hot">缓存：热</span>'
          : '<span class="sim-chip cold">缓存：前缀已重写</span>'
      el("sim-status").innerHTML =
        `<span class="sim-chip">占用 <b>${fmt(sim.tokens)}</b> / 200k</span>` +
        `<span class="sim-chip">起点：${sim.checkpoint ? `S${sim.compactionCount}` : "第 1 条"}</span>` +
        heldText +
        cacheText

      const pre = precomputeThreshold()
      const fill = el("sim-fill")
      fill.style.width = Math.max(0, Math.min(100, (sim.tokens / WINDOW) * 100)).toFixed(2) + "%"
      fill.classList.toggle("over", sim.tokens >= CEILING)
      el("sim-mark-ceil").style.left = ((CEILING / WINDOW) * 100).toFixed(2) + "%"
      el("sim-mark-ceil-label").textContent = "触发 " + fmtK(CEILING)
      el("sim-mark-pre").style.left = ((pre / WINDOW) * 100).toFixed(2) + "%"
      el("sim-mark-pre-label").textContent = "预计算 ~" + fmtK(pre)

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
        { type: "checkpoint", label: "S" + sim.compactionCount + " 摘要", tokens: 4000 },
        { type: "recent", label: "recent", tokens: 5000 },
      ]
      sim.tokens = nextTokens
      sim.cycleStart = nextTokens
      sim.checkpoint = true
      sim.cache = "rewritten"
      log(`压缩完成（${reason}）→ S${sim.compactionCount} + recent，占用降到 ${fmt(nextTokens)}。`, "good")
      log("前缀被重写，缓存重新开始；之后追加消息前缀保持稳定。", "info")
      render()
    }

    const startBackground = () => {
      sim.held = "writing"
      log(`到达预计算线 ${fmt(precomputeThreshold())}：后台开始写摘要…`, "info")
      render()
      sim.timer = setTimeout(() => {
        sim.timer = null
        if (sim.held !== "writing") return
        sim.held = "ready"
        log("摘要就绪（held）：先不换入，避免改写前缀、丢掉热缓存。", "good")
        render()
      }, 1500)
    }

    const autoCompact = () => {
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
        log("到达触发点时后台还在写：等它写完…", "warn")
      }
      if (sim.held === "ready") {
        log("到达触发点：直接换入后台摘要（swap）。", "good")
        swapCompact("auto · swap")
      } else {
        log("到达触发点：没有预备摘要，前台生成摘要（summarize）。", "warn")
        swapCompact("auto · summarize")
      }
    }

    const sendTurn = () => {
      sim.totalTurns++
      sim.tokens += TURN_COST
      sim.history.push({ type: "turn", label: "E" + sim.totalTurns, tokens: TURN_COST })
      if (sim.cache === "rewritten") sim.cache = "hot"
      log(`+1 轮对话 → ${fmt(sim.tokens)} token。`, "info")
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
        log("内容太少，Nothing to compact yet。", "warn")
        render()
        return
      }
      if (sim.held === "writing") {
        clearTimer()
        sim.held = "ready"
        log("手动 /compact：等后台摘要写完…", "info")
      }
      if (sim.held === "ready") {
        log("手动 /compact：直接换入预备摘要。", "good")
        swapCompact("manual · swap")
      } else {
        log("手动 /compact：前台生成摘要。", "info")
        swapCompact("manual · summarize")
      }
    }

    const simulateOverflow = () => {
      if (sim.tokens <= 10000) {
        log("内容太少，压缩无意义。", "warn")
        render()
        return
      }
      const rejected = sim.tokens
      log(`provider 拒绝：ContextOverflow（≈ ${fmt(rejected)}）。`, "bad")
      log(
        `目标 = min(170k, floor(${fmt(rejected)} × 85%)) = ${fmt(Math.min(CEILING, Math.floor(rejected * 0.85)))}；仍被拒再降 70% / 50% / 35%。`,
        "warn",
      )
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
    const visible = 6
    container.innerHTML =
      `<div class="widget-note">点击在当前页面打开对应章节 · 共 ${items.length} 个问题</div>` +
      `<div class="scenario-grid">` +
      items
        .map(
          (item, index) =>
            `<a class="scenario${index >= visible ? " hidden-more" : ""}" href="${esc(item.chapter.route || "#/m/" + (item.chapter.module || "context") + "/ch-" + item.chapter.slug)}">` +
            `<span class="scenario-q">${esc(item.question)}</span>` +
            `<span class="scenario-ch"><span class="card-num">${esc(item.chapter.num)}</span>` +
            `<span class="level-badge lv-${lvClass(item.chapter.level)}">${esc(item.chapter.level)}</span>` +
            `<span>${esc(item.chapter.title)}</span></span>` +
            `</a>`,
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

  // ════════════════════════════════════════════════════════════════════════
  //  Widget: prefix mechanism + undo/redo impact
  // ════════════════════════════════════════════════════════════════════════
  const initPrefix = () => {
    const container = $('[data-widget="prefix"]')
    if (!container) return
    let tab = "prefix"
    let moreOpen = false
    let undoMoreOpen = false
    const state = { msgCount: 0, seq: [], compacted: 0, last: "init" }

    const seg = (cls, flex, name, sub) =>
      `<div class="pf-seg ${cls}" style="flex:${flex} 1 0"><span class="pf-name">${esc(name)}</span><span class="pf-sub">${esc(sub)}</span></div>`

    const prefixPanel = () => {
      let bar = ""
      bar += seg("stable", 1.9, "system + 指令基线", "稳定")
      bar += seg("stable", 0.9, "tools", "稳定")
      if (state.compacted > 0) bar += seg("rewritten", 1.8, `S${state.compacted} checkpoint`, "历史前缀被重写")
      else bar += seg("stable", 1.8, "历史前缀", "缓存复用")
      for (const item of state.seq) {
        if (item === "msg") bar += seg("new", 1.3, `最新消息 +${state.msgCount}`, "追加在末尾")
        else bar += seg("new", 1.1, "指令更新", "追加在末尾")
      }
      if (state.seq.length === 0 && state.compacted === 0) bar += seg("new", 1.3, "最新消息", "末尾增长")
      const status = {
        init: "Provider 会缓存你已发送请求的<strong>开头一段完全相同的字节</strong>。前面绿色部分不变，缓存持续命中；变化只发生在末尾。",
        append: "追加消息只增长末尾的蓝色部分，前面所有字节不变 → <strong>前缀缓存继续命中</strong>，只有新内容需要重新计算。",
        instruction: "改 AGENTS.md 不改 system 基线，而是追加一条「指令更新」消息 → <strong>前缀仍不变</strong>，下一个请求继续吃缓存。",
        compact: "压缩落地：system + tools 仍可复用；从历史开始被新 checkpoint 重写（橙色），<strong>这一段缓存需要重新写入</strong>。",
      }[state.last]
      const cacheChip =
        state.last === "compact"
          ? '<span class="sim-chip cold">缓存：历史前缀失效</span>'
          : '<span class="sim-chip hot">缓存：前缀命中</span>'

      return (
        `<div class="prefix-bar" aria-label="请求前缀示意">${bar}</div>` +
        `<div class="prefix-actions">` +
        `<button class="btn btn-small btn-primary" type="button" data-prefix-act="append">追加一条消息</button>` +
        `<button class="btn btn-small" type="button" data-prefix-act="instruction">改 AGENTS.md</button>` +
        `<button class="btn btn-small" type="button" data-prefix-act="compact">压缩落地</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-prefix-act="reset">重置</button>` +
        `<span class="pf-cache">${cacheChip}</span>` +
        `</div>` +
        `<div class="prefix-status" id="prefix-status">${status}</div>` +
        `<div class="pf-legend"><span class="lg stable">可复用</span><span class="lg new">新增内容</span><span class="lg rewritten">前缀被重写</span></div>` +
        continueHtml("prefix.prefix") +
        `<details class="prefix-more"${moreOpen ? " open" : ""}><summary>什么会重写前缀？</summary>` +
        `<ul>` +
        `<li><strong>不会重写</strong>：新消息与工具结果、指令更新（追加为 system 消息）、输出续写、通用重试。</li>` +
        `<li><strong>会重写</strong>：压缩落地（新 checkpoint）、媒体预算裁剪点移动、切换模型或凭据（原生状态不再重放）、revert commit 删到压缩 checkpoint 或指令纪元起点。</li>` +
        `<li><strong>减少重写的手段</strong>：指令按共享度固定排序；后台摘要先扣住、到期才换入；媒体预算用 trigger/target 滞回；空闲摘要只在缓存已冷时换入。</li>` +
        `</ul><div class="pd-source">session/context.ts · session/compaction.ts · session/model-request.ts · session/history.ts</div>` +
        continueHtml("prefix.rewrite") +
        `</details>`
      )
    }

    const undoPanel = () => {
      return (
        `<div class="undo-grid">` +
        `<div class="undo-card"><div class="undo-card-head"><span class="undo-tag">Undo</span><span class="undo-sub">/undo</span></div><ul>` +
        `<li><strong>还没投递的输入</strong>：只从 inbox 取消并把文本放回输入框，历史不变。</li>` +
        `<li><strong>已进历史的输入</strong>：中断并等待空闲 → 把助手改过的文件恢复到各步开始前 → 记录 staged 回退标记；<strong>消息暂不删除</strong>，界面隐藏之后的消息并把提示词放回输入框。</li>` +
        `<li>staged 期间<strong>历史和缓存前缀都没变</strong>，可以随时 Redo。</li>` +
        `</ul></div>` +
        `<div class="undo-card"><div class="undo-card-head"><span class="undo-tag redo">Redo</span><span class="undo-sub">/redo</span></div><ul>` +
        `<li>只在 Undo 仍处于 staged 状态时可用：恢复文件、收回输入框里被还原的提示词、清掉标记。</li>` +
        `<li>没有任何消息被删过，<strong>上下文与 prompt cache 都不受影响</strong>。</li>` +
        `<li>一旦发送新消息或执行 <code>/compact</code>，staged undo 会先被 commit，之后不能再 Redo。</li>` +
        `</ul></div>` +
        `</div>` +
        continueHtml("prefix.undo") +
        `<details class="undo-more"${undoMoreOpen ? " open" : ""}><summary>继续发送后：commit 对上下文做了什么？</summary><ul>` +
        `<li>从回退消息起（含这条用户消息）之后的全部消息行被删除——包括其间的助手/工具消息和 <strong>compaction checkpoint</strong>；对应的 inbox 行一并删除。</li>` +
        `<li>释放仅被删消息引用的 blob 与 Code Mode REPL 绑定；<code>InstructionState.rewind</code> 回滚指令状态：能保留纪元基线则前缀只是变短、缓存仍可复用；若删掉纪元起点则清空并在下一步重建基线（前缀改变）。</li>` +
        `<li>若删掉了压缩 checkpoint，历史会退回到更早的 checkpoint 或原始 transcript，<strong>上下文可能重新变大</strong>；随后才把新输入入队并唤醒执行。</li>` +
        `<li>Undo 要求会话不活跃（忙碌时返回 BusyError）；TUI 会先中断并等待空闲。</li>` +
        `</ul><div class="pd-source">session/revert.ts · session/projector.ts（RevertEvent.Committed）· session/instruction-state.ts（rewind）· tui/src/routes/session/index.tsx</div>` +
        continueHtml("prefix.undo-more") +
        `</details>`
      )
    }

    const render = () => {
      container.innerHTML =
        `<div class="pf-tabs" role="tablist" aria-label="前缀与撤销">` +
        `<button class="pf-tab${tab === "prefix" ? " active" : ""}" type="button" role="tab" aria-selected="${tab === "prefix"}" data-prefix-tab="prefix">前缀机制</button>` +
        `<button class="pf-tab${tab === "undo" ? " active" : ""}" type="button" role="tab" aria-selected="${tab === "undo"}" data-prefix-tab="undo">Undo / Redo 的影响</button>` +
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
    let moreOpen = false
    const makeInitial = () => ({
      launched: false,
      childTurns: 0,
      reportedTurns: 0,
      reportCount: 0,
      parentCompacted: false,
      parentTokens: 72000,
      childTokens: 0,
      logs: [{ kind: "info", text: "还没有子代理。点「派生子代理」，看父子两个会话如何各自维护上下文。" }],
    })
    let state = makeInitial()
    const log = (text, kind = "info") => {
      state.logs.push({ kind, text })
      if (state.logs.length > 20) state.logs = state.logs.slice(-20)
    }

    const render = () => {
      const parentChips = ['<span class="hist-item turn">主对话历史</span>']
      if (state.launched) parentChips.push('<span class="hist-item">subagent 调用 → sessionID</span>')
      if (state.parentCompacted) parentChips.push('<span class="hist-item checkpoint">S1 checkpoint + &lt;subagents&gt; 列表</span>')
      for (let i = 1; i <= state.reportCount; i++) parentChips.push(`<span class="hist-item checkpoint">子代理报告 #${i}</span>`)

      const childChips = []
      if (!state.launched) childChips.push('<span class="sub-empty">尚未创建</span>')
      else {
        childChips.push('<span class="hist-item checkpoint">parentID = 父会话</span>')
        childChips.push('<span class="hist-item turn">全新历史（不继承父历史）</span>')
        childChips.push('<span class="hist-item">独立工具 / 指令 / 压缩</span>')
        for (let i = 1; i <= state.childTurns; i++) childChips.push(`<span class="hist-item turn">E${i} · Step</span>`)
        if (state.childTurns > state.reportedTurns) childChips.push('<span class="hist-item checkpoint">空闲，待回报</span>')
        else if (state.childTurns > 0) childChips.push('<span class="hist-item">已回报</span>')
      }

      const disabled = (cond) => (cond ? " disabled" : "")
      container.innerHTML =
        `<div class="sim-controls">` +
        `<button class="btn btn-primary btn-small" type="button" data-sub="launch"${disabled(state.launched)}>派生子代理</button>` +
        `<button class="btn btn-small" type="button" data-sub="turn"${disabled(!state.launched)}>子代理做一轮工作</button>` +
        `<button class="btn btn-small" type="button" data-sub="report"${disabled(!state.launched || state.childTurns <= state.reportedTurns)}>子代理空闲回报</button>` +
        `<button class="btn btn-small" type="button" data-sub="compact">父会话压缩</button>` +
        `<button class="btn btn-small btn-ghost" type="button" data-sub="reset">重置</button>` +
        `</div>` +
        `<div class="sub-note">父 → 子：一次工具调用；子 → 父：一条合成报告（只含结果文本）。</div>` +
        `<div class="sub-split">` +
        `<div class="sub-pane parent"><div class="sub-pane-head"><span class="sub-tag parent">父会话</span><span class="sub-tokens">~${fmt(state.parentTokens)} tokens（示意）</span></div><div class="sub-chips">${parentChips.join("")}</div></div>` +
        `<div class="sub-pane child"><div class="sub-pane-head"><span class="sub-tag child">子会话</span><span class="sub-tokens">~${fmt(state.childTokens)} tokens（示意）</span></div><div class="sub-chips">${childChips.join("")}</div></div>` +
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
        `<details class="sub-more"${moreOpen ? " open" : ""}><summary>细节：权限、模型、深度、缓存与压缩列表</summary><ul>` +
        `<li><strong>不是 fork</strong>：子会话不复制父消息，只继承 Location / 权限 / metadata；系统提示、工具、指令都按子代理 agent 独立装配。模型优先级：显式 <code>model</code> &gt; agent 配置 &gt; 父会话模型（OpenAI 的 <code>persistent</code> 推理变体会降级为普通变体）。</li>` +
        `<li><strong>可选 agent</strong>：不能是 primary，且需父会话策略允许；工具描述末尾自动附上 <code>Available subagents</code> 清单。</li>` +
        `<li><strong>深度</strong>：<code>experimental.subagent_depth</code> 默认 2（最多两代）；到上限后父会话工具列表直接隐藏 <code>subagent</code>，强行调用也会报错。</li>` +
        `<li><strong>缓存亲和</strong>：<code>SessionAffinity = parentID</code>，子会话请求与父会话走同一缓存路由；但两者前缀内容各自独立。子会话不做空闲压缩（<code>idleAnchor</code> 跳过带 <code>parentID</code> 的会话），自己的压缩与指令纪元照常运行。</li>` +
        `<li><strong>多次回报</strong>：子代理还有未完成后台工作（shell / codemode / 孙代理等）时报告带 <code>state="running"</code> 和等待列表，真正空闲后再报一次；<code>subagent_join</code> flag 可关闭这一行为。报告合成消息的 <code>metadata.source = "subagent"</code>，在上下文用量里归入 <code>agents</code> 桶。</li>` +
        `<li><strong>父会话压缩列表</strong>：<code>compaction_jobs</code> flag 开启时，checkpoint 附加 <code>&lt;subagents&gt;</code> 块——运行中的直接子会话全部列出，再加最多 10 个最近空闲，总计最多 20 个，格式 <code>- &lt;sessionID&gt; (&lt;agent&gt;, running|idle): &lt;title&gt;</code>；排除 automation 与 Code Mode <code>agent()</code> 子会话（除非正被 <code>subagent</code> 追踪）。</li>` +
        `</ul>` + continueHtml("subagent.details") +
        `<div class="pd-source">tool/plugin/subagent.ts · session/subagent-job.ts · session/subagent-completion.ts · session/subagent-depth.ts · session/compaction-subagents.ts · session/affinity.ts</div></details>`

      for (const button of $$("[data-sub]", container)) {
        button.addEventListener("click", () => {
          const action = button.dataset.sub
          if (action === "launch") {
            if (state.launched) return
            state.launched = true
            state.childTokens = 3000
            state.parentTokens += 900
            log("父调用 subagent：立即返回 sessionID。子会话继承 Location / 权限，但历史从零开始。", "good")
          } else if (action === "turn") {
            state.childTurns++
            state.childTokens += 15000
            log(`子会话独立跑完一轮 Step（+15k）→ 父会话上下文不变（仍 ~${fmt(state.parentTokens)}）。`, "info")
          } else if (action === "report") {
            const covered = state.childTurns - state.reportedTurns
            state.reportedTurns = state.childTurns
            state.reportCount++
            state.parentTokens += 700
            log(
              `子代理空闲：父会话收到 synthetic <background-result kind="subagent">（累计 ${covered} 轮，仅结果文本，约 +0.7k）。`,
              "good",
            )
          } else if (action === "compact") {
            state.parentCompacted = true
            state.parentTokens = 10000
            log(
              state.launched
                ? "父会话压缩落地：历史重写为 checkpoint，但 <subagents> 块保留子代理 ID 与状态，之后仍可续聊。"
                : "父会话压缩落地：没有子代理时 checkpoint 不会包含 <subagents> 块。",
              "warn",
            )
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

  // ── boot widgets + initial route ─────────────────────────────────────────
  initPipeline()
  initBudget()
  initCompaction()
  initPrefix()
  initSubagent()
  initScenarios()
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
