/* OpenCode 2.x context documentation — progressive enhancements, no dependencies. */
;(() => {
  const html = document.documentElement
  const THEME_KEY = "opencode-context-doc-theme"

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

  const themeBtn = document.getElementById("theme-toggle")
  themeBtn?.addEventListener("click", () => {
    const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark"
    html.setAttribute("data-theme", next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      /* file:// or private mode */
    }
    themeBtn.textContent = next === "dark" ? "☀" : "◐"
    themeBtn.setAttribute("aria-label", next === "dark" ? "切换为浅色主题" : "切换为深色主题")
  })
  if (themeBtn) {
    themeBtn.textContent = initialTheme === "dark" ? "☀" : "◐"
    themeBtn.setAttribute("aria-label", initialTheme === "dark" ? "切换为浅色主题" : "切换为深色主题")
  }

  // ── mobile sidebar ───────────────────────────────────────────────────────
  const menuBtn = document.getElementById("menu-toggle")
  const backdrop = document.getElementById("sidebar-backdrop")
  const setSidebar = (open) => {
    document.body.classList.toggle("sidebar-open", open)
    menuBtn?.setAttribute("aria-expanded", String(open))
  }
  menuBtn?.addEventListener("click", () => setSidebar(!document.body.classList.contains("sidebar-open")))
  backdrop?.addEventListener("click", () => setSidebar(false))
  document.querySelectorAll(".sidebar a").forEach((link) => {
    link.addEventListener("click", () => {
      if (window.matchMedia("(max-width: 980px)").matches) setSidebar(false)
    })
  })

  // ── directory search ─────────────────────────────────────────────────────
  const searchInput = document.getElementById("nav-search")
  const navGroups = Array.from(document.querySelectorAll(".nav-group"))
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      const query = searchInput.value.trim().toLowerCase()
      for (const group of navGroups) {
        if (!query) {
          group.classList.remove("hidden-by-search")
          continue
        }
        const chapterText = (group.querySelector(".nav-chapter")?.textContent ?? "").toLowerCase()
        const sectionMatch = Array.from(group.querySelectorAll(".nav-section")).some((section) =>
          section.textContent.toLowerCase().includes(query),
        )
        group.classList.toggle("hidden-by-search", !(chapterText.includes(query) || sectionMatch))
      }
    })
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        searchInput.value = ""
        searchInput.dispatchEvent(new Event("input"))
        searchInput.blur()
      }
      if (event.key === "Enter") {
        const firstVisible = navGroups.find((group) => !group.classList.contains("hidden-by-search"))
        const link = firstVisible?.querySelector("a[href^='#']") ?? firstVisible?.querySelector("a")
        if (link) {
          event.preventDefault()
          window.location.hash = link.getAttribute("href")
          const target = document.querySelector(link.getAttribute("href"))
          target?.scrollIntoView({ behavior: "smooth", block: "start" })
          if (window.matchMedia("(max-width: 980px)").matches) setSidebar(false)
        }
      }
    })
  }
  window.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return
    const tag = document.activeElement?.tagName?.toLowerCase()
    if (tag === "input" || tag === "textarea" || document.activeElement?.isContentEditable) return
    if (searchInput && searchInput.offsetParent !== null) {
      event.preventDefault()
      searchInput.focus()
      searchInput.select()
    }
  })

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
    const area = document.createElement("textarea")
    area.value = text
    area.setAttribute("readonly", "")
    area.style.position = "fixed"
    area.style.top = "-1000px"
    area.style.opacity = "0"
    document.body.appendChild(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand("copy")
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
  document.addEventListener("click", async (event) => {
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

  // ── print & back to top ──────────────────────────────────────────────────
  document.getElementById("print-btn")?.addEventListener("click", () => window.print())
  const backToTop = document.getElementById("back-to-top")
  backToTop?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }))

  // ── scrollspy + reading progress ─────────────────────────────────────────
  const progress = document.getElementById("reading-progress")
  const navLinks = Array.from(document.querySelectorAll("[data-nav-link]"))
  const headings = Array.from(document.querySelectorAll(".chapter h2[id], .chapter h1[id]"))
  const linkById = new Map()
  for (const link of navLinks) {
    const href = link.getAttribute("href") ?? ""
    if (!href.startsWith("#")) continue
    const id = href.slice(1)
    const list = linkById.get(id) ?? []
    list.push(link)
    linkById.set(id, list)
  }
  // Chapter links live inside .nav-chapter-row; their ids are on <section class="chapter">.
  const chapterSections = Array.from(document.querySelectorAll("section.chapter[id]"))
  const sectionById = new Map(chapterSections.map((section) => [section.id, section]))

  let ticking = false
  const updateOnScroll = () => {
    ticking = false
    const scrollTop = window.scrollY || document.documentElement.scrollTop
    const docHeight = document.documentElement.scrollHeight - window.innerHeight
    const ratio = docHeight > 0 ? Math.min(1, Math.max(0, scrollTop / docHeight)) : 0
    if (progress) progress.style.width = `${(ratio * 100).toFixed(2)}%`
    backToTop?.classList.toggle("visible", scrollTop > 600)

    // Determine the active heading: the last heading whose top is above the reading line.
    const line = (window.innerWidth <= 980 ? 66 : 58) + 96
    let activeId = null
    for (const heading of headings) {
      const rect = heading.getBoundingClientRect()
      if (rect.top <= line) activeId = heading.id
      else break
    }
    // Near the bottom, prefer the last heading.
    if (docHeight > 0 && scrollTop >= docHeight - 4 && headings.length > 0) activeId = headings[headings.length - 1].id

    // Find the active chapter for highlighting the chapter link.
    let activeChapterId = null
    for (const section of chapterSections) {
      if (section.getBoundingClientRect().top <= line) activeChapterId = section.id
      else break
    }

    for (const link of navLinks) link.classList.remove("active")
    if (activeId) {
      for (const link of linkById.get(activeId) ?? []) {
        if (!link.classList.contains("nav-chapter")) link.classList.add("active")
      }
    }
    if (activeChapterId) {
      const section = sectionById.get(activeChapterId)
      const group = section ? document.querySelector(`.nav-group a[href="#${CSS.escape(section.id)}"]`) : null
      group?.classList.add("active")
      // Keep the active nav item visible inside the sidebar without jumping the page.
      const sidebar = document.getElementById("sidebar")
      if (group && sidebar && window.innerWidth > 980) {
        const groupRect = group.getBoundingClientRect()
        const sidebarRect = sidebar.getBoundingClientRect()
        if (groupRect.top < sidebarRect.top + 40) sidebar.scrollTop -= sidebarRect.top + 60 - groupRect.top
        else if (groupRect.bottom > sidebarRect.bottom - 60) sidebar.scrollTop += groupRect.bottom - sidebarRect.bottom + 80
      }
    }
  }
  const onScroll = () => {
    if (ticking) return
    ticking = true
    window.requestAnimationFrame(updateOnScroll)
  }
  window.addEventListener("scroll", onScroll, { passive: true })
  window.addEventListener("resize", onScroll)
  updateOnScroll()
})()
