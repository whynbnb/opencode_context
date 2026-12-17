#!/usr/bin/env node
/**
 * Zero-dependency static generator for the OpenCode 2.x context documentation.
 *
 *   node build.mjs           # write docs/index.html
 *   node build.mjs --check   # fail if docs/index.html is stale
 *
 * Content lives in content/*.md (sorted by filename). Only the Markdown subset
 * documented in content/12-maintenance.md is supported; raw HTML is escaped.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CONTENT_DIR = path.join(ROOT, "content")
const OUTPUT_FILE = path.join(ROOT, "docs", "index.html")
const CONFIG_FILE = path.join(ROOT, "doc.config.json")

class BuildError extends Error {
  constructor(file, line, message) {
    super(`${file}${line ? `:${line}` : ""}  ${message}`)
    this.name = "BuildError"
  }
}

const escapeHtml = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const sha1 = (value) => createHash("sha1").update(value).digest("hex")

// ─────────────────────────────────────────────────────────────── inline ──

function inline(text) {
  let s = escapeHtml(text)
  const tokens = []
  const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`

  s = s.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`))
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const external = /^https?:\/\//.test(url)
    return keep(`<a href="${url}"${external ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`)
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>")
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
  s = s.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)])
  return s
}

// ─────────────────────────────────────────────────────────── highlight ──

const KEYWORDS = {
  ts: "const let var function return if else for while switch case break continue true false null undefined new class interface type export import from as await async yield typeof instanceof in of default throw try catch finally extends implements readonly enum void do delete this super static public private protected declare namespace abstract satisfies keyof infer never unknown any string number boolean",
  js: "const let var function return if else for while switch case break continue true false null undefined new class export import from as await async yield typeof instanceof in of default throw try catch finally extends void do delete this super static",
  json: "true false null",
  sql: "select from where and or not null order by limit insert update delete values into on conflict do nothing set as desc asc case when then else end distinct group having join left right inner outer union all is in exists between like count max min sum json_extract coalesce",
  bash: "if then else fi for do done while case esac function export local return echo cd node npm git bun",
  sh: "if then else fi for do done while case esac function export local return echo cd node npm git bun",
}

function highlight(code, lang) {
  const l = (lang || "").toLowerCase()
  const keywords = KEYWORDS[l]
  if (!keywords) return escapeHtml(code)

  const BT = String.fromCharCode(96)
  const comment =
    l === "sql"
      ? String.raw`--[^\n]*|\/\*[\s\S]*?\*\/`
      : l === "bash" || l === "sh"
        ? String.raw`#[^\n]*`
        : String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`
  const stringPattern = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'` + `|${BT}(?:\\\\.|[^${BT}\\\\])*${BT}`
  const re = new RegExp(
    `(${comment})|(${stringPattern})|\\b(\\d[\\d_]*(?:\\.\\d+)?)\\b|\\b(${keywords.replace(/ /g, "|")})\\b`,
    "gi",
  )
  const parts = []
  let last = 0
  let match
  while ((match = re.exec(code))) {
    if (match.index > last) parts.push(escapeHtml(code.slice(last, match.index)))
    if (match[1]) parts.push(`<span class="tok-comment">${escapeHtml(match[1])}</span>`)
    else if (match[2]) parts.push(`<span class="tok-string">${escapeHtml(match[2])}</span>`)
    else if (match[3]) parts.push(`<span class="tok-number">${escapeHtml(match[3])}</span>`)
    else if (match[4]) parts.push(`<span class="tok-keyword">${escapeHtml(match[4])}</span>`)
    last = re.lastIndex
  }
  parts.push(escapeHtml(code.slice(last)))
  return parts.join("")
}

// ────────────────────────────────────────────────────────────── tables ──

function isTableSeparator(line) {
  const trimmed = line.trim()
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false
  const cells = splitTableRow(trimmed)
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()))
}

/** Splits a table row on unescaped pipes outside inline code spans. */
function splitTableRow(line) {
  let trimmed = line.trim()
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1)
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1)
  const cells = []
  let current = ""
  let inCode = false
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i]
    if (char === "\\" && trimmed[i + 1] === "|") {
      current += "|"
      i++
      continue
    }
    if (char === "`") {
      inCode = !inCode
      current += char
      continue
    }
    if (char === "|" && !inCode) {
      cells.push(current.trim())
      current = ""
      continue
    }
    current += char
  }
  cells.push(current.trim())
  return cells
}

// ──────────────────────────────────────────────────────────── markdown ──

const FENCE_RE = /^(\s*)```(.*)$/
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/
const QUOTE_RE = /^\s*>\s?(.*)$/

function parseChapter(file, raw) {
  const chapterSlug = path.basename(file, ".md")
  const lines = raw.replace(/\r\n?/g, "\n").split("\n")
  const usedIds = new Set()
  const toc = []
  let html = ""

  let index = 0
  // Skip leading blank lines and require a title.
  while (index < lines.length && lines[index].trim() === "") index++
  if (index >= lines.length) throw new BuildError(file, 1, "empty chapter")
  const titleMatch = HEADING_RE.exec(lines[index])
  if (!titleMatch || titleMatch[1] !== "#")
    throw new BuildError(file, index + 1, "chapter must start with a level-1 heading (# Title)")
  const title = titleMatch[2].trim()
  index++

  const headingId = (text) => {
    const base = "h-" + sha1(`${chapterSlug}\u0000${text}`).slice(0, 8)
    let id = base
    let suffix = 2
    while (usedIds.has(id)) id = `${base}-${suffix++}`
    usedIds.add(id)
    return id
  }

  const renderCode = (lang, code, line) => {
    const language = (lang || "").trim() || "text"
    return (
      `<div class="code-block" data-lang="${escapeHtml(language)}">` +
      `<div class="code-head"><span class="code-lang">${escapeHtml(language)}</span>` +
      `<button class="copy-btn" type="button" data-copy aria-label="复制代码">复制</button></div>` +
      `<pre><code class="language-${escapeHtml(language)}">${highlight(code, language)}</code></pre>` +
      `</div>`
    )
  }

  let paragraph = []
  const flushParagraph = () => {
    if (paragraph.length === 0) return
    html += `<p>${inline(paragraph.join(" ").trim())}</p>\n`
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]
    const lineNumber = index + 1

    // fenced code block
    const fence = FENCE_RE.exec(line)
    if (fence) {
      flushParagraph()
      const marker = fence[1] + "```"
      const lang = fence[2].trim()
      const codeLines = []
      index++
      let closed = false
      while (index < lines.length) {
        if (lines[index].trim() === marker.trim()) {
          closed = true
          index++
          break
        }
        codeLines.push(lines[index])
        index++
      }
      if (!closed) throw new BuildError(file, lineNumber, "unclosed fenced code block")
      html += renderCode(lang, codeLines.join("\n"), lineNumber) + "\n"
      continue
    }

    // blank line
    if (line.trim() === "") {
      flushParagraph()
      index++
      continue
    }

    // heading
    const heading = HEADING_RE.exec(line)
    if (heading) {
      flushParagraph()
      const level = Math.min(Math.max(heading[1].length, 2), 4)
      const text = heading[2].trim()
      const id = headingId(text)
      toc.push({ id, text, level })
      html +=
        `<h${level} id="${id}">${inline(text)}` +
        `<a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a></h${level}>\n`
      index++
      continue
    }

    // table
    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph()
      const headerCells = splitTableRow(line)
      const alignCelles = splitTableRow(lines[index + 1]).map((cell) => {
        const t = cell.trim()
        if (t.startsWith(":") && t.endsWith(":")) return "center"
        if (t.endsWith(":")) return "right"
        return "left"
      })
      const align = (col) => (alignCelles[col] ? ` style="text-align:${alignCelles[col]}"` : "")
      index += 2
      const rows = []
      while (index < lines.length && lines[index].trim() !== "" && lines[index].includes("|")) {
        const cells = splitTableRow(lines[index])
        if (cells.length !== headerCells.length)
          throw new BuildError(
            file,
            index + 1,
            `table row has ${cells.length} columns, expected ${headerCells.length}`,
          )
        rows.push(cells)
        index++
      }
      if (alignCelles.length !== headerCells.length)
        throw new BuildError(file, index - rows.length - 1, "table separator column count mismatch")
      html += `<div class="table-wrap"><table><thead><tr>`
      headerCells.forEach((cell, col) => {
        html += `<th${align(col)}>${inline(cell)}</th>`
      })
      html += `</tr></thead><tbody>`
      for (const row of rows) {
        html += `<tr>`
        row.forEach((cell, col) => {
          html += `<td${align(col)}>${inline(cell)}</td>`
        })
        html += `</tr>`
      }
      html += `</tbody></table></div>\n`
      continue
    }

    // horizontal rule (checked after tables so `| --- |` never reaches here)
    if (HR_RE.test(line)) {
      flushParagraph()
      html += `<hr>\n`
      index++
      continue
    }

    // blockquote
    if (QUOTE_RE.test(line)) {
      flushParagraph()
      const quoteLines = []
      while (index < lines.length && QUOTE_RE.test(lines[index])) {
        const match = QUOTE_RE.exec(lines[index])
        quoteLines.push(match[1].replace(/\s+$/, ""))
        index++
      }
      // Split on blank quote lines into paragraphs; support simple `- ` lists inside quotes.
      const blocks = []
      let current = []
      let currentKind = "p"
      const pushBlock = () => {
        if (current.length === 0) return
        blocks.push({ kind: currentKind, lines: current })
        current = []
        currentKind = "p"
      }
      for (const qline of quoteLines) {
        if (qline.trim() === "") {
          pushBlock()
          continue
        }
        const listMatch = LIST_RE.exec(qline)
        if (listMatch) {
          if (currentKind !== "list") pushBlock()
          currentKind = "list"
          current.push(qline.trim())
          continue
        }
        if (currentKind === "list") pushBlock()
        current.push(qline.trim())
      }
      pushBlock()
      html += `<blockquote>`
      for (const block of blocks) {
        if (block.kind === "list") {
          html += `<ul>${block.lines
            .map((item) => `<li>${inline(LIST_RE.exec(item)[3])}</li>`)
            .join("")}</ul>`
        } else {
          html += `<p>${inline(block.lines.join(" "))}</p>`
        }
      }
      html += `</blockquote>\n`
      continue
    }

    // list
    const listMatch = LIST_RE.exec(line)
    if (listMatch) {
      flushParagraph()
      const items = []
      while (index < lines.length) {
        const currentLine = lines[index]
        if (currentLine.trim() === "") {
          // A blank line ends the list unless the next line is still a list item at any indent.
          const next = lines[index + 1]
          if (next !== undefined && (LIST_RE.test(next) || /^\s{2,}\S/.test(next))) {
            index++
            continue
          }
          break
        }
        const itemMatch = LIST_RE.exec(currentLine)
        if (itemMatch) {
          const indent = itemMatch[1].replace(/\t/g, "  ").length
          const ordered = /\d/.test(itemMatch[2])
          items.push({ indent, ordered, text: itemMatch[3].trim(), line: index + 1 })
          index++
          continue
        }
        // Continuation line for the last item (indented text that is not another block).
        if (items.length > 0 && /^\s{2,}\S/.test(currentLine) && !FENCE_RE.test(currentLine) && !HEADING_RE.test(currentLine)) {
          items[items.length - 1].text += " " + currentLine.trim()
          index++
          continue
        }
        break
      }
      // Build a tree by indentation.
      const root = { children: [] }
      const stack = [{ indent: -1, node: root }]
      for (const item of items) {
        while (stack.length > 1 && item.indent <= stack[stack.length - 1].indent) stack.pop()
        const node = { text: item.text, ordered: item.ordered, indent: item.indent, children: [] }
        stack[stack.length - 1].node.children.push(node)
        stack.push({ indent: item.indent, node })
      }
      const renderNodes = (nodes) => {
        let out = ""
        let cursor = 0
        while (cursor < nodes.length) {
          const ordered = nodes[cursor].ordered
          let inner = ""
          while (cursor < nodes.length && nodes[cursor].ordered === ordered) {
            const node = nodes[cursor]
            inner += `<li>${inline(node.text)}${node.children.length ? renderNodes(node.children) : ""}</li>`
            cursor++
          }
          out += ordered ? `<ol>${inner}</ol>` : `<ul>${inner}</ul>`
        }
        return out
      }
      html += renderNodes(root.children) + "\n"
      continue
    }

    // paragraph text
    paragraph.push(line.trim())
    index++
  }
  flushParagraph()

  return { file: path.basename(file), slug: chapterSlug, title, toc, html }
}

// ─────────────────────────────────────────────────────────────── render ──

function buildPage() {
  if (!fs.existsSync(CONFIG_FILE)) throw new BuildError("doc.config.json", 0, "missing config")
  const config = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"))
  const files = fs
    .readdirSync(CONTENT_DIR)
    .filter((name) => name.endsWith(".md"))
    .sort()
  if (files.length === 0) throw new BuildError("content", 0, "no markdown chapters found")

  // Chapter file names must be NN-name.md and consecutive from 00.
  files.forEach((name, position) => {
    const match = /^(\d{2})-[a-z0-9-]+\.md$/.exec(name)
    if (!match) throw new BuildError(`content/${name}`, 0, "chapter file must match NN-name.md")
    if (Number(match[1]) !== position)
      throw new BuildError(`content/${name}`, 0, `chapter number must be ${String(position).padStart(2, "0")}`)
  })

  const chapters = files.map((name) => parseChapter(name, fs.readFileSync(path.join(CONTENT_DIR, name), "utf8")))

  const navHtml = chapters
    .map((chapter, position) => {
      const number = String(position).padStart(2, "0")
      const chapterLink = `<a class="nav-chapter" href="#ch-${chapter.slug}" data-nav-link>`
      const sections = chapter.toc
        .filter((item) => item.level === 2)
        .map((item) => `<a class="nav-section" href="#${item.id}" data-nav-link>${inline(item.text)}</a>`)
        .join("")
      return (
        `<div class="nav-group" data-nav-group>` +
        `<div class="nav-chapter-row"><span class="nav-num">${number}</span>${chapterLink}${inline(chapter.title)}</a></div>` +
        (sections ? `<div class="nav-sections">${sections}</div>` : "") +
        `</div>`
      )
    })
    .join("\n")

  const contentHtml = chapters
    .map(
      (chapter, position) =>
        `<section class="chapter" id="ch-${chapter.slug}" data-chapter="${chapter.slug}">\n` +
        `<div class="chapter-kicker">Chapter ${String(position).padStart(2, "0")}</div>\n` +
        chapter.html +
        `</section>`,
    )
    .join("\n")

  const source = config.source ?? {}
  const title = escapeHtml(config.title)
  const description = escapeHtml(config.description ?? "")
  const generatedNote = `基于 OpenCode ${escapeHtml(source.version ?? "")} (${escapeHtml(String(source.commit ?? "").slice(0, 10))}) 源码整理 · 仅覆盖 2.0+ 架构`

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${description}">
<title>${title}</title>
<link rel="stylesheet" href="../site/style.css">
<script defer src="../site/app.js"></script>
</head>
<body>
<div class="reading-progress" id="reading-progress"></div>
<header class="topbar">
  <button class="icon-btn menu-btn" id="menu-toggle" type="button" aria-label="切换目录" aria-expanded="false">☰</button>
  <a class="brand" href="#top">
    <span class="brand-mark" aria-hidden="true">OC</span>
    <span class="brand-text">${title}</span>
  </a>
  <div class="topbar-meta">
    <span class="badge badge-doc" title="文档版本">v${escapeHtml(config.docVersion ?? "1.0.0")}</span>
    <span class="badge badge-src" title="对照源码版本与提交">OpenCode v${escapeHtml(source.version ?? "")} · ${escapeHtml(String(source.commit ?? "").slice(0, 10))}</span>
    <span class="badge badge-date" title="最后更新">${escapeHtml(config.updated ?? "")}</span>
  </div>
  <div class="topbar-actions">
    <div class="search-box">
      <input id="nav-search" type="search" placeholder="搜索目录…" autocomplete="off" aria-label="搜索目录">
      <kbd>/</kbd>
    </div>
    <button class="icon-btn" id="theme-toggle" type="button" aria-label="切换主题" title="切换浅色/深色主题">◐</button>
    <button class="icon-btn" id="print-btn" type="button" aria-label="打印" title="打印 / 另存为 PDF">⎙</button>
  </div>
</header>
<div class="layout">
  <aside class="sidebar" id="sidebar">
    <nav class="sidebar-nav" aria-label="章节目录">
      <div class="sidebar-title">目录</div>
      <a class="nav-home" href="#top" data-nav-link>总览与目录</a>
      ${navHtml}
    </nav>
    <div class="sidebar-foot">
      <div>${generatedNote}</div>
      <div>文档版本 v${escapeHtml(config.docVersion ?? "1.0.0")} · 更新于 ${escapeHtml(config.updated ?? "")}</div>
    </div>
  </aside>
  <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
  <main class="content" id="content">
    <div id="top"></div>
    <div class="hero">
      <div class="hero-kicker">OpenCode 2.x · Context Engineering</div>
      <h1>${title}</h1>
      <p class="hero-desc">${description}</p>
      <div class="hero-chips">
        <span class="chip">请求装配</span>
        <span class="chip">历史边界</span>
        <span class="chip">指令增量与纪元</span>
        <span class="chip">度量与预算</span>
        <span class="chip">总结 / 后台 / 空闲 / 原生压缩</span>
        <span class="chip">媒体与工具截断</span>
        <span class="chip">Prompt Cache 亲和</span>
        <span class="chip">配置与可观测性</span>
      </div>
    </div>
    ${contentHtml}
    <footer class="page-footer">
      <div class="footer-rule"></div>
      <p>${generatedNote}</p>
      <p>本文档为长期迭代项目：内容源在 <code>content/</code>，运行 <code>node build.mjs</code> 重新生成页面；维护流程见「文档维护指南」。</p>
      <p class="footer-muted">文档版本 v${escapeHtml(config.docVersion ?? "1.0.0")} · 最后更新 ${escapeHtml(config.updated ?? "")}</p>
    </footer>
  </main>
</div>
<button class="back-to-top" id="back-to-top" type="button" aria-label="回到顶部" title="回到顶部">↑</button>
</body>
</html>
`
}

// ──────────────────────────────────────────────────────────────── main ──

try {
  const check = process.argv.includes("--check")
  const body = buildPage()
  const formatted = body.endsWith("\n") ? body : body + "\n"
  if (check) {
    const existing = fs.existsSync(OUTPUT_FILE) ? fs.readFileSync(OUTPUT_FILE, "utf8") : ""
    if (existing !== formatted) {
      console.error("docs/index.html is out of date. Run: node build.mjs")
      process.exit(1)
    }
    console.log("docs/index.html is up to date.")
  } else {
    fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true })
    fs.writeFileSync(OUTPUT_FILE, formatted)
    console.log(`Built ${path.relative(ROOT, OUTPUT_FILE)} (${(Buffer.byteLength(formatted) / 1024).toFixed(1)} KiB)`)
  }
} catch (error) {
  if (error instanceof BuildError) {
    console.error(`Build failed: ${error.message}`)
    process.exit(1)
  }
  throw error
}
