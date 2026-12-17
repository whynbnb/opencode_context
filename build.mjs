#!/usr/bin/env node
/**
 * Zero-dependency static generator for the interactive OpenCode 2.x context docs.
 *
 *   node build.mjs           # write docs/index.html
 *   node build.mjs --check   # fail if docs/index.html is stale
 *
 * Content lives in content/NN-name.md. The first file (00-start.md) is the
 * progressive landing page (front matter `layout: landing`); every other file is
 * a deep-dive chapter rendered as a collapsed card + <details> accordion.
 * Markdown subset: headings, paragraphs, lists, tables, blockquotes, fenced
 * code, rules, inline formatting, plus `:::widget <name>` placeholders.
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
const CONTINUE_FILE = path.join(ROOT, "continue-links.json")
const WIDGETS = new Set(["pipeline", "budget", "compaction", "prefix", "subagent", "scenarios"])

class BuildError extends Error {
  constructor(file, line, message) {
    super(`${file}${line ? `:${line}` : ""}  ${message}`)
    this.name = "BuildError"
  }
}

const escapeHtml = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const sha1 = (value) => createHash("sha1").update(value).digest("hex")

function stripQuotes(value) {
  const t = value.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1)
  return t
}

function parseFrontMatter(file, raw) {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n")
  if (lines[0]?.trim() !== "---") return { meta: {}, lines, offset: 0 }
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      end = i
      break
    }
  }
  if (end === -1) throw new BuildError(file, 1, "unterminated front matter")
  const meta = {}
  let listKey = null
  for (let i = 1; i < end; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item) {
      if (!listKey) throw new BuildError(file, i + 1, "list item without a list key")
      meta[listKey].push(stripQuotes(item[1]))
      continue
    }
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line)
    if (!pair) throw new BuildError(file, i + 1, "invalid front matter line")
    const [, key, rawValue] = pair
    if (rawValue === "") {
      meta[key] = []
      listKey = key
      continue
    }
    listKey = null
    if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
      meta[key] = rawValue
        .slice(1, -1)
        .split(",")
        .map((part) => stripQuotes(part))
        .filter(Boolean)
    } else if (/^\d+$/.test(rawValue)) {
      meta[key] = Number(rawValue)
    } else {
      meta[key] = stripQuotes(rawValue)
    }
  }
  return { meta, lines: lines.slice(end + 1), offset: end + 1 }
}

// ─────────────────────────────────────────────────────────────── inline ──

function inline(text) {
  let s = escapeHtml(text)
  const tokens = []
  const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`

  s = s.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`))
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const external = /^https?:\/\//.test(url)
    const hash = url.startsWith("#")
    const cls = hash ? ' class="jump-link"' : ""
    return keep(`<a href="${url}"${cls}${external ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`)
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

function isTableSeparator(line) {
  const trimmed = line.trim()
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false
  const cells = splitTableRow(trimmed)
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()))
}

// ──────────────────────────────────────────────────────────── markdown ──

const FENCE_RE = /^(\s*)```(.*)$/
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/
const QUOTE_RE = /^\s*>\s?(.*)$/
const WIDGET_RE = /^:::widget\s+([a-z0-9-]+)\s*$/

const inlineToText = (html) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()

function previewFromHtml(html) {
  const stripped = html
    .replace(/<blockquote>[\s\S]*?<\/blockquote>/g, "")
    .replace(/<div class="code-block"[\s\S]*?<\/div>\s*<\/div>/g, "")
  const candidates = [
    /<p>([\s\S]*?)<\/p>/,
    /<li>([\s\S]*?)<\/li>/,
    /<td[^>]*>([\s\S]*?)<\/td>/,
  ]
  for (const pattern of candidates) {
    const match = pattern.exec(stripped)
    if (!match) continue
    const text = inlineToText(match[1])
    if (text) return text.length > 76 ? text.slice(0, 76).trimEnd() + "…" : text
  }
  return ""
}

function parseChapter(file, raw, options = {}) {
  const landing = options.landing === true
  const chapterSlug = path.basename(file, ".md")
  const { meta, lines } = parseFrontMatter(file, raw)
  const usedIds = new Set()
  const toc = []
  let leadHtml = ""
  let currentSection = null
  const sections = []
  const append = (chunk) => {
    if (currentSection) currentSection.html += chunk
    else leadHtml += chunk
  }

  let index = 0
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

  const renderCode = (lang, code) => {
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
    append(`<p>${inline(paragraph.join(" ").trim())}</p>\n`)
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]
    const lineNumber = index + 1

    // widget directive (landing only)
    const widget = WIDGET_RE.exec(line)
    if (widget) {
      flushParagraph()
      if (!landing) throw new BuildError(file, lineNumber, ":::widget is only supported on the landing page")
      const name = widget[1]
      if (!WIDGETS.has(name)) throw new BuildError(file, lineNumber, `unknown widget: ${name}`)
      append(
        `<div class="widget" id="widget-${name}" data-widget="${name}">` +
          `<noscript><p class="noscript-note">此互动组件需要启用 JavaScript。：${name}</p></noscript>` +
          `</div>\n`,
      )
      index++
      continue
    }
    if (line.trim().startsWith(":::"))
      throw new BuildError(file, lineNumber, "unsupported ::: directive (use `:::widget <name>`)")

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
      append(renderCode(lang, codeLines.join("\n")) + "\n")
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
      const rawLevel = heading[1].length
      const text = heading[2].trim()
      if (rawLevel === 2 && !landing) {
        flushParagraph()
        const id = headingId(text)
        toc.push({ id, text, level: 2 })
        currentSection = { id, text, preview: "", html: "" }
        sections.push(currentSection)
        index++
        continue
      }
      const level = Math.min(Math.max(rawLevel, 2), 4)
      const id = headingId(text)
      toc.push({ id, text, level })
      append(
        `<h${level} id="${id}">${inline(text)}` +
          `<a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a></h${level}>\n`,
      )
      index++
      continue
    }

    // table
    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph()
      const headerCells = splitTableRow(line)
      const alignCells = splitTableRow(lines[index + 1]).map((cell) => {
        const t = cell.trim()
        if (t.startsWith(":") && t.endsWith(":")) return "center"
        if (t.endsWith(":")) return "right"
        return "left"
      })
      if (alignCells.length !== headerCells.length)
        throw new BuildError(file, lineNumber + 1, "table separator column count mismatch")
      const align = (col) => (alignCells[col] ? ` style="text-align:${alignCells[col]}"` : "")
      index += 2
      const rows = []
      while (index < lines.length && lines[index].trim() !== "" && lines[index].includes("|")) {
        const cells = splitTableRow(lines[index])
        if (cells.length !== headerCells.length)
          throw new BuildError(file, index + 1, `table row has ${cells.length} columns, expected ${headerCells.length}`)
        rows.push(cells)
        index++
      }
      let table = `<div class="table-wrap"><table><thead><tr>`
      headerCells.forEach((cell, col) => {
        table += `<th${align(col)}>${inline(cell)}</th>`
      })
      table += `</tr></thead><tbody>`
      for (const row of rows) {
        table += `<tr>`
        row.forEach((cell, col) => {
          table += `<td${align(col)}>${inline(cell)}</td>`
        })
        table += `</tr>`
      }
      table += `</tbody></table></div>\n`
      append(table)
      continue
    }

    // horizontal rule
    if (HR_RE.test(line)) {
      flushParagraph()
      append(`<hr>\n`)
      index++
      continue
    }

    // blockquote
    if (QUOTE_RE.test(line)) {
      flushParagraph()
      const quoteLines = []
      while (index < lines.length && QUOTE_RE.test(lines[index])) {
        quoteLines.push(QUOTE_RE.exec(lines[index])[1].replace(/\s+$/, ""))
        index++
      }
      const blocks = []
      let current = []
      let kind = "p"
      const pushBlock = () => {
        if (current.length === 0) return
        blocks.push({ kind, lines: current })
        current = []
        kind = "p"
      }
      for (const qline of quoteLines) {
        if (qline.trim() === "") {
          pushBlock()
          continue
        }
        if (LIST_RE.test(qline)) {
          if (kind !== "list") pushBlock()
          kind = "list"
          current.push(qline.trim())
          continue
        }
        if (kind === "list") pushBlock()
        current.push(qline.trim())
      }
      pushBlock()
      let out = `<blockquote>`
      for (const block of blocks) {
        if (block.kind === "list") {
          out += `<ul>${block.lines.map((item) => `<li>${inline(LIST_RE.exec(item)[3])}</li>`).join("")}</ul>`
        } else {
          out += `<p>${inline(block.lines.join(" "))}</p>`
        }
      }
      out += `</blockquote>\n`
      append(out)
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
          items.push({ indent, ordered, text: itemMatch[3].trim() })
          index++
          continue
        }
        if (
          items.length > 0 &&
          /^\s{2,}\S/.test(currentLine) &&
          !FENCE_RE.test(currentLine) &&
          !HEADING_RE.test(currentLine)
        ) {
          items[items.length - 1].text += " " + currentLine.trim()
          index++
          continue
        }
        break
      }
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
      append(renderNodes(root.children) + "\n")
      continue
    }

    // paragraph
    paragraph.push(line.trim())
    index++
  }
  flushParagraph()

  for (const section of sections) section.preview = previewFromHtml(section.html)

  return {
    file: path.basename(file),
    slug: chapterSlug,
    title,
    meta,
    toc,
    landing,
    leadHtml: leadHtml.trim(),
    sections,
    html: landing ? leadHtml : undefined,
  }
}

// ───────────────────────────────────────────────────────── open: links ──

function resolveOpenLinks(file, text, chapters) {
  return text.replace(/\]\(open:([a-z0-9-]+)(?:\|([^)]+))?\)/g, (match, slug, heading, offset) => {
    const chapter = chapters.find((item) => item.slug === slug)
    if (!chapter) throw new BuildError(file, 0, `open link targets unknown chapter: ${slug}`)
    if (!heading) return `](#ch-${chapter.slug})`
    const target = heading.trim()
    const hit = chapter.toc.find((item) => inlineToText(item.text).includes(target))
    if (!hit) throw new BuildError(file, 0, `open link heading not found in ${slug}: ${target}`)
    return `](#${hit.id})`
  })
}

// ─────────────────────────────────────────────────────── continue links ──

/**
 * continue-links.json is a many-to-many registry between homepage demos and
 * deep-dive sections. Each source id is `<widget>.<name>`; each source lists
 * one or more targets (chapter optionally narrowed to a section substring).
 * Targets may be referenced by any number of sources.
 */
function loadContinueLinks(chapters) {
  const bySource = {}
  const refsByAnchor = new Map()
  if (!fs.existsSync(CONTINUE_FILE)) return { bySource, refsByAnchor }
  let registry
  try {
    registry = JSON.parse(fs.readFileSync(CONTINUE_FILE, "utf8"))
  } catch (error) {
    throw new BuildError("continue-links.json", 0, `invalid JSON: ${error.message}`)
  }
  const sources = registry?.sources
  if (!sources || typeof sources !== "object" || Array.isArray(sources))
    throw new BuildError("continue-links.json", 0, 'expected { "sources": { ... } }')

  for (const [sourceId, entry] of Object.entries(sources)) {
    const widget = sourceId.split(".")[0]
    if (!/^[a-z0-9-]+\.[a-z0-9-]+$/.test(sourceId))
      throw new BuildError("continue-links.json", 0, `invalid source id: ${sourceId}`)
    if (!WIDGETS.has(widget))
      throw new BuildError("continue-links.json", 0, `source ${sourceId} must start with a known widget name`)
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.targets) || entry.targets.length === 0)
      throw new BuildError("continue-links.json", 0, `${sourceId}: expected a non-empty targets array`)
    const label = typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : sourceId
    const links = []
    const seenAnchors = new Set()
    for (const target of entry.targets) {
      if (!target || typeof target.chapter !== "string")
        throw new BuildError("continue-links.json", 0, `${sourceId}: target needs a chapter slug`)
      const chapterIndex = chapters.findIndex((item) => item.slug === target.chapter)
      if (chapterIndex === -1)
        throw new BuildError("continue-links.json", 0, `${sourceId}: unknown chapter ${target.chapter}`)
      const chapter = chapters[chapterIndex]
      let hit = null
      if (target.section !== undefined) {
        const needle = String(target.section).trim()
        if (!needle) throw new BuildError("continue-links.json", 0, `${sourceId}: empty section fragment`)
        hit = chapter.toc.find((item) => inlineToText(item.text).includes(needle))
        if (!hit)
          throw new BuildError("continue-links.json", 0, `${sourceId}: section not found in ${target.chapter}: ${needle}`)
      }
      const anchor = hit ? hit.id : `ch-${chapter.slug}`
      if (seenAnchors.has(anchor))
        throw new BuildError("continue-links.json", 0, `${sourceId}: duplicate target #${anchor}`)
      seenAnchors.add(anchor)
      const sectionText = hit ? inlineToText(inline(hit.text)) : ""
      const link = {
        href: `#${anchor}`,
        anchor,
        label:
          typeof target.label === "string" && target.label.trim()
            ? target.label.trim()
            : sectionText || chapter.title,
        chapter: chapter.slug,
        chapterNum: String(chapterIndex + 1).padStart(2, "0"),
        chapterTitle: chapter.title,
        chapterLevel: chapter.meta.level ?? "进阶",
        section: sectionText,
      }
      links.push(link)
      const refs = refsByAnchor.get(anchor) ?? []
      if (!refs.some((ref) => ref.sourceId === sourceId)) {
        refs.push({ sourceId, label, widget, href: `#widget-${widget}` })
        refsByAnchor.set(anchor, refs)
      }
    }
    bySource[sourceId] = { label, widget, links }
  }
  return { bySource, refsByAnchor }
}

/** Append a compact "demonstrated in" back-link footer to sections that demos link to. */
function applyContinueBacklinks(chapters, refsByAnchor) {
  if (refsByAnchor.size === 0) return
  for (const chapter of chapters) {
    for (const section of chapter.sections) {
      const matched = new Map()
      for (const [anchor, refs] of refsByAnchor) {
        if (section.id !== anchor && !section.html.includes(`id="${anchor}"`)) continue
        for (const ref of refs) matched.set(ref.sourceId, ref)
      }
      if (matched.size === 0) continue
      const links = Array.from(matched.values())
        .map(
          (ref) =>
            `<a href="${ref.href}" title="回到首页演示：${escapeHtml(ref.label)}">${escapeHtml(ref.label)}</a>`,
        )
        .join("")
      section.html += `<div class="continue-from"><span class="continue-from-label">演示里提到</span>${links}</div>\n`
    }
  }
}

// ─────────────────────────────────────────────────────────────── render ──

function levelClass(level) {
  if (level === "入门") return "beginner"
  if (level === "深入") return "deep"
  return "advanced"
}

function buildPage() {
  if (!fs.existsSync(CONFIG_FILE)) throw new BuildError("doc.config.json", 0, "missing config")
  const config = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"))
  const files = fs
    .readdirSync(CONTENT_DIR)
    .filter((name) => name.endsWith(".md"))
    .sort()
  if (files.length === 0) throw new BuildError("content", 0, "no markdown chapters found")

  files.forEach((name, position) => {
    const match = /^(\d{2})-[a-z0-9-]+\.md$/.exec(name)
    if (!match) throw new BuildError(`content/${name}`, 0, "chapter file must match NN-name.md")
    if (Number(match[1]) !== position)
      throw new BuildError(`content/${name}`, 0, `chapter number must be ${String(position).padStart(2, "0")}`)
  })

  const rawFiles = files.map((name) => ({ name, raw: fs.readFileSync(path.join(CONTENT_DIR, name), "utf8") }))

  // First pass: parse deep chapters to build the heading index for `open:` links.
  const draftChapters = rawFiles
    .map(({ name, raw }) => ({ name, raw, meta: parseFrontMatter(name, raw).meta }))
    .filter((item) => item.meta.layout !== "landing")
    .map(({ name, raw }) => parseChapter(name, raw))

  const landings = rawFiles
    .map(({ name, raw }) => ({ name, raw, meta: parseFrontMatter(name, raw).meta }))
    .filter((item) => item.meta.layout === "landing")
  if (landings.length !== 1) throw new BuildError("content", 0, "exactly one chapter must declare `layout: landing`")
  if (!landings[0].name.startsWith("00-")) throw new BuildError(`content/${landings[0].name}`, 0, "landing must be 00-*.md")

  const landingRaw = resolveOpenLinks(landings[0].name, landings[0].raw, draftChapters)
  const landing = parseChapter(landings[0].name, landingRaw, { landing: true })

  const chapters = rawFiles
    .filter(({ name }) => name !== landings[0].name)
    .map(({ name, raw }) => parseChapter(name, resolveOpenLinks(name, raw, draftChapters)))

  const continueRegistry = loadContinueLinks(chapters)
  applyContinueBacklinks(chapters, continueRegistry.refsByAnchor)

  // ── chapter cards + details ──
  const levelCounts = new Map()
  for (const chapter of chapters) {
    const level = chapter.meta.level ?? "进阶"
    levelCounts.set(level, (levelCounts.get(level) ?? 0) + 1)
  }

  const cardsHtml = chapters
    .map((chapter, position) => {
      const num = String(position + 1).padStart(2, "0")
      const level = chapter.meta.level ?? "进阶"
      const minutes = chapter.meta.minutes ?? 5
      const tags = chapter.meta.tags ?? []
      return (
        `<article class="chapter-card" role="button" tabindex="0" data-card="${chapter.slug}" data-level="${escapeHtml(level)}" aria-label="展开章节：${escapeHtml(chapter.title)}">` +
        `<div class="card-top"><span class="card-num">${num}</span><span class="level-badge lv-${levelClass(level)}">${escapeHtml(level)}</span><span class="card-time">约 ${escapeHtml(minutes)} 分钟</span></div>` +
        `<h3 class="card-title">${escapeHtml(chapter.title)}</h3>` +
        `<p class="card-summary">${escapeHtml(chapter.meta.summary ?? "")}</p>` +
        `<div class="card-foot"><span class="card-tags">${tags.slice(0, 3).map((tag) => `<span>#${escapeHtml(tag)}</span>`).join("")}</span><span class="card-open">展开 <span aria-hidden="true">→</span></span></div>` +
        `</article>`
      )
    })
    .join("\n")

  const chaptersHtml = chapters
    .map((chapter, position) => {
      const num = String(position + 1).padStart(2, "0")
      const level = chapter.meta.level ?? "进阶"
      const minutes = chapter.meta.minutes ?? 5
      const tags = chapter.meta.tags ?? []
      const questions = chapter.meta.questions ?? []

      const sectionsHtml = chapter.sections
        .map((section, index) => {
          return (
            `<details class="section-block" id="${section.id}">` +
            `<summary class="section-summary">` +
            `<span class="sec-index">${String(index + 1).padStart(2, "0")}</span>` +
            `<span class="sec-title">${inline(section.text)}</span>` +
            `<span class="sec-preview">${escapeHtml(section.preview)}</span>` +
            `<span class="sec-chevron" aria-hidden="true"></span>` +
            `</summary>` +
            `<div class="section-body">${section.html}</div>` +
            `</details>`
          )
        })
        .join("\n")

      return (
        `<details class="chapter" id="ch-${chapter.slug}" data-chapter="${chapter.slug}" data-level="${escapeHtml(level)}">` +
        `<summary class="chapter-head">` +
        `<span class="chapter-head-main">` +
        `<span class="chapter-kicker"><span class="card-num">${num}</span><span class="level-badge lv-${levelClass(level)}">${escapeHtml(level)}</span><span class="chapter-time">约 ${escapeHtml(minutes)} 分钟</span></span>` +
        `<span class="chapter-title">${escapeHtml(chapter.title)}</span>` +
        `<span class="chapter-desc">${escapeHtml(chapter.meta.summary ?? "")}</span>` +
        `</span>` +
        `<span class="chapter-toggle" aria-hidden="true"></span>` +
        `</summary>` +
        `<div class="chapter-body">` +
        `<div class="chapter-meta">` +
        `<div class="chapter-tags">${tags.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join("")}</div>` +
        `<div class="chapter-actions">` +
        `<button class="ghost-btn" type="button" data-expand-sections>展开本章全部小节</button>` +
        `<button class="ghost-btn" type="button" data-collapse-sections>折叠小节</button>` +
        `</div>` +
        `</div>` +
        (questions.length
          ? `<details class="chapter-questions-box"><summary><span class="cq-label">本章回答</span>${questions.length} 个问题</summary><ul>${questions
              .map((q) => `<li>${escapeHtml(q)}</li>`)
              .join("")}</ul></details>`
          : "") +
        (chapter.leadHtml
          ? `<details class="chapter-intro"><summary>导语与源码对照</summary><div class="chapter-lead">${chapter.leadHtml}</div></details>`
          : "") +
        sectionsHtml +
        `</div>` +
        `</details>`
      )
    })
    .join("\n")

  const filterChips = [
    ["all", "全部", chapters.length],
    ...Array.from(levelCounts.entries()).map(([level, count]) => [level, level, count]),
  ]
    .map(
      ([value, label, count], index) =>
        `<button class="filter-chip${index === 0 ? " active" : ""}" type="button" data-level-filter="${escapeHtml(value)}">${escapeHtml(label)} <span>${count}</span></button>`,
    )
    .join("")

  const explorerHtml =
    `<section class="explorer" id="chapters">\n` +
    `<div class="explorer-head">\n` +
    `<div><div class="eyebrow">Deep dives</div><h2 class="explorer-title">深入章节</h2>` +
    `<p class="explorer-desc">共 ${chapters.length} 章 · 点卡片展开 · 章内小节默认折叠</p></div>\n` +
    `<div class="explorer-tools"><div class="level-filter" role="group" aria-label="按难度筛选">${filterChips}</div>` +
    `<button class="ghost-btn" type="button" id="expand-all">全部展开</button>` +
    `<button class="ghost-btn" type="button" id="collapse-all">全部折叠</button></div>\n` +
    `</div>\n` +
    `<div class="chapter-grid" id="chapter-grid">\n${cardsHtml}\n</div>\n` +
    `<p class="search-empty" id="search-empty" hidden>没有匹配的章节，换个关键词试试。</p>\n` +
    `<div class="chapter-details-list" id="chapter-details-list">\n${chaptersHtml}\n</div>\n` +
    `</section>`

  const docData = {
    chapters: chapters.map((chapter, position) => ({
      num: String(position + 1).padStart(2, "0"),
      slug: chapter.slug,
      id: `ch-${chapter.slug}`,
      title: chapter.title,
      level: chapter.meta.level ?? "进阶",
      minutes: chapter.meta.minutes ?? 5,
      tags: chapter.meta.tags ?? [],
      summary: chapter.meta.summary ?? "",
      questions: chapter.meta.questions ?? [],
      toc: chapter.toc.map((item) => ({ id: item.id, text: inlineToText(item.text), level: item.level })),
    })),
    continueLinks: continueRegistry.bySource,
  }

  const source = config.source ?? {}
  const title = escapeHtml(config.title)
  const description = escapeHtml(config.description ?? "")
  const landingMeta = landing.meta ?? {}
  const tagline = escapeHtml(landingMeta.tagline ?? config.description ?? "")
  const totalMinutes = chapters.reduce((sum, chapter) => sum + (Number(chapter.meta.minutes) || 0), 0)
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
  <a class="brand" href="#top">
    <span class="brand-mark" aria-hidden="true">OC</span>
    <span class="brand-text">${escapeHtml(config.shortTitle ?? config.title)}</span>
  </a>
  <nav class="topnav" aria-label="页面导航">
    <a href="#top">概览</a>
    <a href="#widget-pipeline">流水线</a>
    <a href="#widget-budget">演示</a>
    <a href="#chapters">深入章节</a>
  </nav>
  <div class="topbar-actions">
    <div class="search-box">
      <input id="chapter-search" type="search" placeholder="搜索章节 / 问题…" autocomplete="off" aria-label="搜索章节">
      <kbd>/</kbd>
    </div>
    <button class="icon-btn" id="theme-toggle" type="button" aria-label="切换主题" title="切换浅色/深色主题">◐</button>
    <button class="icon-btn" id="print-btn" type="button" aria-label="打印" title="打印 / 另存为 PDF">⎙</button>
  </div>
</header>
<main class="page" id="content">
  <div id="top"></div>
  <header class="hero">
    <div class="hero-kicker">OpenCode 2.x · Context Engineering · 交互式文档</div>
    <h1>${escapeHtml(landing.title)}</h1>
    <p class="hero-desc">${tagline}</p>
    <div class="hero-actions">
      <a class="btn btn-primary" href="#widget-pipeline">五步看懂一次请求</a>
      <a class="btn" href="#widget-budget">动手玩演示</a>
      <a class="btn btn-ghost" href="#chapters">直接按需查章节 ↓</a>
    </div>
    <div class="hero-meta">
      <span class="badge badge-doc" title="文档版本">文档 v${escapeHtml(config.docVersion ?? "2.0.0")}</span>
      <span class="badge badge-src" title="对照源码版本与提交">OpenCode v${escapeHtml(source.version ?? "")} · ${escapeHtml(String(source.commit ?? "").slice(0, 10))}</span>
      <span class="badge" title="章节与预计阅读时间">${chapters.length} 章 · 约 ${totalMinutes} 分钟 · 更新于 ${escapeHtml(config.updated ?? "")}</span>
    </div>
  </header>
  <section class="landing" id="landing">
${landing.html}
  </section>
${explorerHtml}
  <footer class="page-footer">
    <div class="footer-rule"></div>
    <p>${generatedNote}</p>
    <p>这份文档按「概览 → 互动演示 → 按需展开章节」组织：内容源在 <code>content/</code>，运行 <code>node build.mjs</code> 重新生成；维护流程见第 13 章「文档维护指南」。</p>
    <p class="footer-muted">文档版本 v${escapeHtml(config.docVersion ?? "2.0.0")} · 最后更新 ${escapeHtml(config.updated ?? "")}</p>
  </footer>
</main>
<button class="back-to-top" id="back-to-top" type="button" aria-label="回到顶部" title="回到顶部">↑</button>
<script id="doc-data" type="application/json">${JSON.stringify(docData).replace(/</g, "\\u003c")}</script>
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
