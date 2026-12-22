#!/usr/bin/env node
/**
 * Zero-dependency static generator for the interactive OpenCode 2.x context docs.
 *
 *   node build.mjs           # write docs/index.html
 *   node build.mjs --check   # fail if docs/index.html is stale
 *
 * The whole site is one HTML document (a hash-routed single-page app). Module
 * chapters live in content/<module>/NN-name.md and are written into
 * docs/index.html as always-expanded `.spa-view` sections; content/00-start.md
 * is the hub landing (`layout: landing`), content/00-demo.md is the
 * context demo view (`layout: demo`) and content/00-lab.md is the runtime lab
 * (`layout: lab`); both demos use `:::widget <name>` placeholders.
 * Markdown subset: headings, paragraphs, lists, tables, blockquotes, fenced
 * code, rules, inline formatting and `open:<slug>|<heading>` links.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CONTENT_DIR = path.join(ROOT, "content")
const LOCALE_DIRS = { zh: CONTENT_DIR, en: path.join(CONTENT_DIR, "en") }
const LOCALES = ["zh", "en"]
const DEFAULT_LOCALE = "zh"
const SOURCE_LOCALE = "zh"
const DOCS_DIR = path.join(ROOT, "docs")
const OUTPUT_FILE = path.join(DOCS_DIR, "index.html")
const CONFIG_FILE = path.join(ROOT, "doc.config.json")
const CONTINUE_FILE = path.join(ROOT, "continue-links.json")
const WIDGETS = new Set(["pipeline", "budget", "compaction", "prefix", "subagent", "scenarios", "cheatsheet", "runtimeflow", "jobflow", "shelllab", "subagentlab", "apiprotocol", "apiroute", "apicompat"])
const LAB_WIDGETS = new Set(["runtimeflow", "jobflow", "shelllab", "subagentlab"])
const routeHub = (anchor = "") => `#/hub${anchor ? `/${anchor}` : ""}`
const routeDemo = (anchor = "") => `#/demo${anchor ? `/${anchor}` : ""}`
const routeCheatsheet = (anchor = "") => `#/cheatsheet${anchor ? `/${anchor}` : ""}`
const routeLab = (anchor = "") => `#/lab${anchor ? `/${anchor}` : ""}`
const routeModule = (moduleId, anchor = "") => `#/m/${moduleId}${anchor ? `/${anchor}` : ""}`
const ROUTE_SPLIT = "#/split"

const LEVELS = [
  { key: "beginner", zh: "入门", en: "Beginner" },
  { key: "advanced", zh: "进阶", en: "Advanced" },
  { key: "deep", zh: "深入", en: "Deep dive" },
]
const levelKeyOf = (value, file = "") => {
  const v = String(value ?? "").trim()
  if (!v || v === "进阶" || /^advanced$/i.test(v)) return "advanced"
  if (v === "入门" || /^beginner$/i.test(v)) return "beginner"
  if (v === "深入" || /^deep(\s+dive)?$/i.test(v)) return "deep"
  throw new BuildError(file || "front matter", 0, `unknown level: ${value} (use 入门/进阶/深入 or beginner/advanced/deep)`)
}
const levelLabel = (key, locale) => LEVELS.find((item) => item.key === key)?.[locale] ?? key

const PARSER_TEXT = {
  zh: {
    copyCode: "复制代码",
    copy: "复制",
    detail: "详细",
    noscript: (name) => `此互动组件需要启用 JavaScript。：${name}`,
  },
  en: {
    copyCode: "Copy code",
    copy: "Copy",
    detail: "Details",
    noscript: (name) => `This interactive widget requires JavaScript: ${name}`,
  },
}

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

function stripJsoncComments(input) {
  let out = ""
  let index = 0
  let inString = false
  let escaped = false
  while (index < input.length) {
    const ch = input[index]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
      index++
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      index++
      continue
    }
    if (ch === "/" && input[index + 1] === "/") {
      while (index < input.length && input[index] !== "\n") index++
      continue
    }
    if (ch === "/" && input[index + 1] === "*") {
      index += 2
      while (index + 1 < input.length && !(input[index] === "*" && input[index + 1] === "/")) index++
      index += 2
      continue
    }
    out += ch
    index++
  }
  return out.replace(/,(\s*[}\]])/g, "$1")
}

function validateJsoncBlocks(file, raw) {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n")
  let inFence = false
  let lang = ""
  let startLine = 0
  let buffer = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!inFence) {
      const match = /^```\s*(jsonc?)(?:\s+.*)?$/i.exec(line.trim())
      if (match) {
        inFence = true
        lang = match[1].toLowerCase()
        startLine = i + 1
        buffer = []
      }
      continue
    }
    if (line.trim() === "```") {
      try {
        JSON.parse(stripJsoncComments(buffer.join("\n")))
      } catch (error) {
        throw new BuildError(file, startLine, `invalid ${lang} block: ${error.message}`)
      }
      inFence = false
      continue
    }
    buffer.push(line)
  }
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
    return keep(
      `<a href="${url}"${cls}${external ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`,
    )
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>")
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
  s = s.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)])
  return s
}

// ─────────────────────────────────────────────────────────── highlight ──

const LANG_ALIASES = {
  ts: "ts",
  tsx: "ts",
  typescript: "ts",
  js: "ts",
  jsx: "ts",
  javascript: "ts",
  mjs: "ts",
  cjs: "ts",
  json: "json",
  jsonc: "json",
  json5: "json",
  yaml: "yaml",
  yml: "yaml",
  bash: "bash",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  sql: "sql",
  md: "markdown",
  markdown: "markdown",
}

const JS_KEYWORDS = new Set(
  "const let var function return if else for while do switch case break continue try catch finally throw new class extends implements interface type enum export import from as default async await yield typeof instanceof in of delete void this super static public private protected readonly declare namespace abstract satisfies keyof infer get set constructor override accessor".split(
    " ",
  ),
)
const JS_LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"])
const JS_TYPES = new Set("string number boolean object bigint symbol any unknown never void".split(" "))
const BASH_KEYWORDS = new Set(
  "if then else elif fi for do done while until case esac function export local return echo in select time coproc source alias unset".split(
    " ",
  ),
)
const SQL_KEYWORDS = new Set(
  "select from where and or not null order by limit offset insert update delete values into on conflict do nothing set as desc asc case when then else end distinct group having join left right inner outer full cross union all is in exists between like ilike returning with recursive create table index view trigger primary key foreign references default constraint unique check alter drop add column rename begin commit rollback transaction".split(
    " ",
  ),
)
const BASH_CMD_HEADS = new Set(["then", "do", "else", "elif", "in", "time"])

const TOKEN_CLASS = {
  comment: "tok-comment",
  string: "tok-string",
  number: "tok-number",
  keyword: "tok-keyword",
  literal: "tok-literal",
  type: "tok-type",
  function: "tok-function",
  property: "tok-property",
  operator: "tok-operator",
  punct: "tok-punct",
  variable: "tok-variable",
  flag: "tok-flag",
  meta: "tok-meta",
}

function tokenizeRegex(code, re, classify) {
  const tokens = []
  let last = 0
  let match
  re.lastIndex = 0
  while ((match = re.exec(code))) {
    if (match[0] === "") {
      re.lastIndex++
      continue
    }
    if (match.index > last) tokens.push({ type: "plain", text: code.slice(last, match.index) })
    tokens.push({ type: classify(match), text: match[0] })
    last = re.lastIndex
  }
  if (last < code.length) tokens.push({ type: "plain", text: code.slice(last) })
  return tokens
}

function tokenizeJs(code) {
  const re =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|(\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|([A-Za-z_$][\w$]*)|(=>|===|!==|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\.\.\.|\*\*|\+\+|--|\+=|-=|\*=|\/=|%=|[+\-*/%&|^~<>!=?@])|([{}()\[\];,.:])/g
  const tokens = tokenizeRegex(code, re, (m) =>
    m[1] ? "comment" : m[2] ? "string" : m[3] ? "number" : m[4] ? "word" : m[5] ? "operator" : "punct",
  )
  const sig = (index, dir) => {
    for (let j = index + dir; j >= 0 && j < tokens.length; j += dir) {
      const token = tokens[j]
      if (token.type === "plain") {
        if (token.text.trim() === "") continue
        return { type: "plain", text: token.text.trim() }
      }
      return token
    }
    return null
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type !== "word") continue
    const word = token.text
    const prev = sig(i, -1)
    const next = sig(i, 1)
    const prevText = prev ? prev.text : ""
    const nextText = next ? next.text : ""
    if (JS_LITERALS.has(word)) token.type = "literal"
    else if (JS_KEYWORDS.has(word)) token.type = "keyword"
    else if (JS_TYPES.has(word)) token.type = "type"
    else if (prevText === "." || prevText === "?.") token.type = nextText === "(" ? "function" : "property"
    else if (nextText === "(") token.type = "function"
    else if (/^[A-Z]/.test(word)) token.type = "type"
    else if (nextText === ":" && (prevText === "{" || prevText === "," || prevText === "[" || prevText === ""))
      token.type = "property"
    else token.type = "plain"
  }
  return tokens
}

function tokenizeJson(code) {
  const re =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*")|(-?\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b(?:true|false|null)\b)|([{}\[\],:])/g
  const tokens = tokenizeRegex(code, re, (m) =>
    m[1] ? "comment" : m[2] ? "string" : m[3] ? "number" : m[4] ? "literal" : "punct",
  )
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "string") continue
    let j = i + 1
    while (j < tokens.length && tokens[j].type === "plain" && tokens[j].text.trim() === "") j++
    if (j < tokens.length && tokens[j].type === "punct" && tokens[j].text === ":") tokens[i].type = "property"
  }
  return tokens
}

function tokenizeYaml(code) {
  const tokens = []
  const push = (type, text) => {
    if (!text) return
    const last = tokens[tokens.length - 1]
    if (last && last.type === type) last.text += text
    else tokens.push({ type, text })
  }
  const inline = /("(?:\\.|[^"\\])*"|'(?:''|[^'])*')|(\b(?:true|false|null|yes|no|on|off)\b)|(-?\b\d+(?:\.\d+)?\b)|([&*][\w-]+)/g
  const lines = code.split("\n")
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    if (li > 0) push("plain", "\n")
    let commentIdx = -1
    let quote = null
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (quote) {
        if (c === quote) quote = null
        continue
      }
      if (c === '"' || c === "'") {
        quote = c
        continue
      }
      if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
        commentIdx = i
        break
      }
    }
    const body = commentIdx >= 0 ? line.slice(0, commentIdx) : line
    const comment = commentIdx >= 0 ? line.slice(commentIdx) : ""
    let rest = body
    const keyMatch = /^(\s*(?:-\s+)?)([A-Za-z_][\w.$/-]*)(\s*:)(?=\s|$)/.exec(rest)
    if (keyMatch) {
      push("plain", keyMatch[1])
      push("property", keyMatch[2])
      push("punct", keyMatch[3])
      rest = rest.slice(keyMatch[0].length)
    }
    let last = 0
    let match
    inline.lastIndex = 0
    while ((match = inline.exec(rest))) {
      push("plain", rest.slice(last, match.index))
      if (match[1]) push("string", match[1])
      else if (match[2]) push("literal", match[2])
      else if (match[3]) push("number", match[3])
      else push("variable", match[4])
      last = inline.lastIndex
    }
    push("plain", rest.slice(last))
    if (comment) push("comment", comment)
  }
  return tokens
}

function tokenizeBash(code) {
  const re =
    /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\$\{[^}\n]*\}|\$[A-Za-z_]\w*|\$[0-9@#?*!$-])|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w-]*)|(\|\||&&|[|><;]|2>&1)/g
  const tokens = tokenizeRegex(code, re, (m) => {
    if (m[1]) return "comment"
    if (m[2]) return "string"
    if (m[3]) return "variable"
    if (m[4]) return "number"
    if (m[5]) return "word"
    return "operator"
  })
  let expectCommand = true
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type === "plain") {
      if (token.text.includes("\n")) expectCommand = true
      continue
    }
    if (token.type === "comment") continue
    if (token.type === "operator") {
      if (/\|\||&&|[|;]/.test(token.text)) expectCommand = true
      continue
    }
    if (token.type !== "word") {
      expectCommand = false
      continue
    }
    const prev = tokens[i - 1]
    if (prev && prev.type === "plain") {
      const dashes = /(-+)$/.exec(prev.text)
      if (dashes && (prev.text.length === dashes[1].length || /\s/.test(prev.text[prev.text.length - dashes[1].length - 1]))) {
        prev.text = prev.text.slice(0, -dashes[1].length)
        token.text = dashes[1] + token.text
        token.type = "flag"
        expectCommand = false
        continue
      }
    }
    if (BASH_KEYWORDS.has(token.text)) {
      token.type = "keyword"
      expectCommand = BASH_CMD_HEADS.has(token.text)
      continue
    }
    token.type = expectCommand ? "function" : "plain"
    expectCommand = false
  }
  return tokens
}

function tokenizeSql(code) {
  const re =
    /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*')|("(?:""|[^"])*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\|\||<=|>=|<>|!=|[=<>+\-*/%])|([(),.;])/g
  const tokens = tokenizeRegex(code, re, (m) => {
    if (m[1]) return "comment"
    if (m[2]) return "string"
    if (m[3]) return "type"
    if (m[4]) return "number"
    if (m[5]) return "word"
    if (m[6]) return "operator"
    return "punct"
  })
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type !== "word") continue
    const word = token.text.toLowerCase()
    let j = i + 1
    while (j < tokens.length && tokens[j].type === "plain" && tokens[j].text.trim() === "") j++
    const isCall = j < tokens.length && tokens[j].type === "punct" && tokens[j].text === "("
    if (SQL_KEYWORDS.has(word)) token.type = "keyword"
    else if (isCall) token.type = "function"
    else token.type = "plain"
  }
  return tokens
}

function tokenizeMarkdown(code) {
  const tokens = []
  const push = (type, text) => {
    if (!text) return
    const last = tokens[tokens.length - 1]
    if (last && last.type === type) last.text += text
    else tokens.push({ type, text })
  }
  const inline = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\])(\([^)\n]+\))/g
  const scanInline = (text) => {
    let last = 0
    let match
    inline.lastIndex = 0
    while ((match = inline.exec(text))) {
      push("plain", text.slice(last, match.index))
      if (match[1]) push("string", match[1])
      else if (match[2]) push("keyword", match[2])
      else {
        push("function", match[3])
        push("variable", match[4])
      }
      last = inline.lastIndex
    }
    push("plain", text.slice(last))
  }
  const lines = code.split("\n")
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    if (li > 0) push("plain", "\n")
    if (/^\s*```/.test(line)) {
      push("meta", line)
      continue
    }
    const heading = /^(#{1,6}\s+)(.*)$/.exec(line)
    if (heading) {
      push("meta", heading[1])
      push("keyword", heading[2])
      continue
    }
    const list = /^(\s*(?:[-*+]|\d+\.)\s)(.*)$/.exec(line)
    if (list) {
      push("meta", list[1])
      scanInline(list[2])
      continue
    }
    const quote = /^(\s*>+\s?)(.*)$/.exec(line)
    if (quote) {
      push("comment", quote[1])
      scanInline(quote[2])
      continue
    }
    scanInline(line)
  }
  return tokens
}

function highlight(code, lang) {
  const key = LANG_ALIASES[(lang || "").toLowerCase()]
  if (!key) return escapeHtml(code)
  const tokens =
    key === "ts"
      ? tokenizeJs(code)
      : key === "json"
        ? tokenizeJson(code)
        : key === "yaml"
          ? tokenizeYaml(code)
          : key === "bash"
            ? tokenizeBash(code)
            : key === "sql"
              ? tokenizeSql(code)
              : tokenizeMarkdown(code)
  let out = ""
  let bufferType = null
  let buffer = ""
  const flush = () => {
    if (!buffer) return
    if (bufferType === "plain" || !TOKEN_CLASS[bufferType]) out += escapeHtml(buffer)
    else out += `<span class="${TOKEN_CLASS[bufferType]}">${escapeHtml(buffer)}</span>`
    buffer = ""
  }
  for (const token of tokens) {
    if (token.type === bufferType) buffer += token.text
    else {
      flush()
      bufferType = token.type
      buffer = token.text
    }
  }
  flush()
  return out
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
const TIMELINE_RE = /^:::timeline\s*$/
const CARD_RE = /^:::card(?:\s+(.+?))?\s*$/
const DETAIL_RE = /^:::detail(?:\s+(.+?))?\s*$/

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
  const demo = options.demo === true
  const cheatsheet = options.cheatsheet === true
  const lab = options.lab === true
  const chapterSlug = options.slug ?? path.basename(file, ".md")
  const locale = options.locale === "en" ? "en" : "zh"
  const idSequence = Array.isArray(options.idSequence) ? options.idSequence : null
  const expectedStructure = Array.isArray(options.expectedStructure) ? options.expectedStructure : null
  const expectedDirectives = Array.isArray(options.expectedDirectives) ? options.expectedDirectives : null
  validateJsoncBlocks(file, raw)
  const { meta, lines } = parseFrontMatter(file, raw)
  const usedIds = new Set()
  const structure = []
  const directives = []
  const containerStack = []
  const pendingCards = []
  let seqIndex = 0
  const toc = []
  let leadHtml = ""
  let currentSection = null
  const sections = []
  const write = (chunk) => {
    const top = containerStack[containerStack.length - 1]
    if (top) top.html += chunk
    else if (currentSection) currentSection.html += chunk
    else leadHtml += chunk
  }
  const flushCards = () => {
    if (pendingCards.length === 0) return
    const grid = `<div class="card-grid">${pendingCards.join("")}</div>\n`
    pendingCards.length = 0
    write(grid)
  }
  const append = (chunk) => {
    // Inside :::card / :::detail every block belongs to that container; pending
    // summary cards stay queued at the parent level until the container ends.
    if (containerStack.length === 0) flushCards()
    write(chunk)
  }
  const appendCard = (html) => {
    pendingCards.push(html)
  }
  const activeContainer = () => containerStack[containerStack.length - 1] ?? null

  let index = 0
  while (index < lines.length && lines[index].trim() === "") index++
  if (index >= lines.length) throw new BuildError(file, 1, "empty chapter")
  const titleMatch = HEADING_RE.exec(lines[index])
  if (!titleMatch || titleMatch[1] !== "#")
    throw new BuildError(file, index + 1, "chapter must start with a level-1 heading (# Title)")
  const title = titleMatch[2].trim()
  index++

  const headingId = (text, rawLevel, isSection) => {
    structure.push(isSection ? "S" : `H${Math.min(Math.max(rawLevel, 2), 4)}`)
    let id
    if (idSequence) {
      id = idSequence[seqIndex]
      if (!id)
        throw new BuildError(file, 0, `heading structure differs from the ${SOURCE_LOCALE} source (extra heading: ${text})`)
    } else {
      const base = "h-" + sha1(`${chapterSlug}\u0000${text}`).slice(0, 8)
      id = base
      let suffix = 2
      while (usedIds.has(id)) id = `${base}-${suffix++}`
    }
    if (usedIds.has(id)) throw new BuildError(file, 0, `duplicate heading anchor ${id}`)
    usedIds.add(id)
    seqIndex++
    return id
  }

  const renderCode = (lang, code) => {
    const language = (lang || "").trim() || "text"
    return (
      `<div class="code-block" data-lang="${escapeHtml(language)}">` +
      `<div class="code-head"><span class="code-lang">${escapeHtml(language)}</span>` +
      `<button class="copy-btn" type="button" data-copy aria-label="${PARSER_TEXT[locale].copyCode}">${PARSER_TEXT[locale].copy}</button></div>` +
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

    // widget directive (demo layout only)
    const widget = WIDGET_RE.exec(line)
    if (widget) {
      flushParagraph()
      if (!demo && !cheatsheet && !lab && !options.module)
        throw new BuildError(
          file,
          lineNumber,
          ":::widget is only supported in module chapters, the demo, lab and cheatsheet layouts",
        )
      if (containerStack.length)
        throw new BuildError(file, lineNumber, ":::widget cannot be nested inside :::card or :::detail")
      const name = widget[1]
      if (!WIDGETS.has(name)) throw new BuildError(file, lineNumber, `unknown widget: ${name}`)
      append(
        `<div class="widget" id="widget-${name}" data-widget="${name}">` +
          `<noscript><p class="noscript-note">${escapeHtml(PARSER_TEXT[locale].noscript(name))}</p></noscript>` +
          `</div>\n`,
      )
      index++
      continue
    }
    // timeline directive (chapter bodies)
    if (TIMELINE_RE.test(line)) {
      flushParagraph()
      if (demo || cheatsheet || landing || lab)
        throw new BuildError(file, lineNumber, ":::timeline is only supported in module chapters")
      if (containerStack.length)
        throw new BuildError(file, lineNumber, ":::timeline cannot be nested inside :::card or :::detail")
      const blockLine = lineNumber
      index++
      const items = []
      let closed = false
      while (index < lines.length) {
        const trimmed = lines[index].trim()
        if (trimmed === ":::") {
          closed = true
          index++
          break
        }
        if (trimmed === "") {
          index++
          continue
        }
        const entry = /^-\s+(.*)$/.exec(trimmed)
        if (!entry)
          throw new BuildError(file, index + 1, "timeline entries must use `- date | era | title | description`")
        const parts = entry[1].split("|").map((part) => part.trim())
        if (parts.length < 3 || parts.length > 4 || !parts[0] || !parts[1] || !parts[2])
          throw new BuildError(file, index + 1, "timeline entries must use `- date | era | title | description`")
        items.push({ date: parts[0], era: parts[1], title: parts[2], desc: parts[3] ?? "" })
        index++
      }
      if (!closed) throw new BuildError(file, blockLine, "unclosed :::timeline block")
      if (items.length === 0) throw new BuildError(file, blockLine, ":::timeline requires at least one entry")
      append(
        `<ol class="milestone-timeline">` +
          items
            .map(
              (item) =>
                `<li class="timeline-item">` +
                `<div class="timeline-date">${inline(item.date)}</div>` +
                `<div class="timeline-card">` +
                `<div class="timeline-head"><span class="timeline-era">${inline(item.era)}</span><span class="timeline-title">${inline(item.title)}</span></div>` +
                (item.desc ? `<p class="timeline-desc">${inline(item.desc)}</p>` : "") +
                `</div>` +
                `</li>`,
            )
            .join("") +
          `</ol>\n`,
      )
      continue
    }
    const trimmedLine = line.trim()
    const cardOpen = CARD_RE.exec(trimmedLine)
    const detailOpen = DETAIL_RE.exec(trimmedLine)
    if (cardOpen || detailOpen) {
      flushParagraph()
      if (demo || cheatsheet || lab)
        throw new BuildError(file, lineNumber, ":::card and :::detail are only supported in module chapters and the hub landing")
      if (containerStack.length)
        throw new BuildError(file, lineNumber, ":::card and :::detail cannot be nested")
      const kind = cardOpen ? "card" : "detail"
      const title = (cardOpen ? cardOpen[1] ?? "" : detailOpen[1] ?? "").trim()
      if (kind === "detail") flushCards()
      directives.push(kind)
      containerStack.push({ kind, title, line: lineNumber, html: "" })
      index++
      continue
    }
    if (trimmedLine === ":::") {
      flushParagraph()
      if (containerStack.length === 0)
        throw new BuildError(file, lineNumber, "unexpected ::: closing marker (paragraphs do not open blocks)")
      const top = containerStack.pop()
      if (!top.html.trim()) throw new BuildError(file, top.line, `:::${top.kind} block must not be empty`)
      if (top.kind === "card") {
        appendCard(
          `<div class="info-card">` +
            (top.title ? `<div class="info-card-title">${inline(top.title)}</div>` : "") +
            `<div class="info-card-body">${top.html.trim()}</div>` +
            `</div>`,
        )
      } else {
        append(
          `<details class="section-detail">` +
            `<summary class="detail-summary">` +
            `<span class="detail-btn">${PARSER_TEXT[locale].detail}</span>` +
            (top.title ? `<span class="detail-title">${inline(top.title)}</span>` : "") +
            `<span class="detail-chevron" aria-hidden="true"></span>` +
            `</summary>` +
            `<div class="detail-body">${top.html}</div>` +
            `</details>\n`,
        )
      }
      index++
      continue
    }
    if (trimmedLine.startsWith(":::"))
      throw new BuildError(file, lineNumber, "unsupported ::: directive (use `:::widget <name>`, `:::timeline`, `:::card` or `:::detail`)")

    // fenced code block
    const fence = FENCE_RE.exec(line)
    if (fence) {
      flushParagraph()
      if (activeContainer()?.kind === "card")
        throw new BuildError(file, lineNumber, "fenced code blocks are not allowed inside :::card (move them into :::detail)")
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
      const container = activeContainer()
      if (container) {
        if (rawLevel <= 2)
          throw new BuildError(file, lineNumber, "level-2 headings are not allowed inside :::card or :::detail")
        if (container.kind === "card")
          throw new BuildError(file, lineNumber, "headings are not allowed inside :::card (cards are summary bullets only)")
      }
      if (rawLevel === 2 && !landing && !demo && !cheatsheet && !lab) {
        flushParagraph()
        flushCards()
        const id = headingId(text, rawLevel, true)
        toc.push({ id, text, level: 2 })
        currentSection = { id, text, preview: "", html: "" }
        sections.push(currentSection)
        index++
        continue
      }
      const level = Math.min(Math.max(rawLevel, 2), 4)
      const id = headingId(text, rawLevel, false)
      toc.push({ id, text, level })
      const anchorHref = options.module
        ? routeModule(options.module, id)
        : options.demo
          ? routeDemo(id)
          : options.cheatsheet
            ? routeCheatsheet(id)
            : options.lab
              ? routeLab(id)
              : options.landing
                ? routeHub(id)
                : `#${id}`
      append(
        `<h${level} id="${id}">${inline(text)}` +
          `<a class="anchor" href="${anchorHref}" aria-hidden="true" tabindex="-1">#</a></h${level}>\n`,
      )
      index++
      continue
    }

    // table
    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph()
      if (activeContainer()?.kind === "card")
        throw new BuildError(file, lineNumber, "tables are not allowed inside :::card (move them into :::detail)")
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
      if (activeContainer()?.kind === "card")
        throw new BuildError(file, lineNumber, "horizontal rules are not allowed inside :::card")
      append(`<hr>\n`)
      index++
      continue
    }

    // blockquote
    if (QUOTE_RE.test(line)) {
      flushParagraph()
      if (activeContainer()?.kind === "card")
        throw new BuildError(file, lineNumber, "blockquotes are not allowed inside :::card")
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
  flushCards()
  if (containerStack.length) {
    const open = containerStack[containerStack.length - 1]
    throw new BuildError(file, open.line, `unclosed :::${open.kind} block`)
  }

  if (expectedDirectives && directives.join(",") !== expectedDirectives.join(","))
    throw new BuildError(
      file,
      0,
      `card/detail directive layout differs from the ${SOURCE_LOCALE} source (expected [${expectedDirectives.join(" ")}], got [${directives.join(" ")}])`,
    )

  if (idSequence && seqIndex !== idSequence.length)
    throw new BuildError(
      file,
      0,
      `heading structure differs from the ${SOURCE_LOCALE} source (${seqIndex} headings, expected ${idSequence.length})`,
    )
  if (expectedStructure && structure.join(",") !== expectedStructure.join(","))
    throw new BuildError(
      file,
      0,
      `heading structure differs from the ${SOURCE_LOCALE} source (expected [${expectedStructure.join(" ")}], got [${structure.join(" ")}])`,
    )

  for (const section of sections) section.preview = previewFromHtml(section.html)

  return {
    file: path.basename(file),
    slug: chapterSlug,
    module: options.module ?? null,
    title,
    meta,
    structure,
    directives,
    toc,
    landing,
    demo,
    lab,
    leadHtml: leadHtml.trim(),
    sections,
    html: landing || demo || cheatsheet || lab ? leadHtml : undefined,
  }
}

// ───────────────────────────────────────────────────────── open: links ──

function resolveOpenLinks(file, text, chapters) {
  return text.replace(/\]\(open:([a-z0-9-]+)(?:\|([^)]+))?\)/g, (match, slug, heading) => {
    const chapter = chapters.find((item) => item.slug === slug)
    if (!chapter) throw new BuildError(file, 0, `open link targets unknown chapter: ${slug}`)
    let anchor = `ch-${chapter.slug}`
    if (heading) {
      const target = heading.trim()
      const hit = chapter.toc.find((item) => inlineToText(item.text).includes(target))
      if (!hit) throw new BuildError(file, 0, `open link heading not found in ${slug}: ${target}`)
      anchor = hit.id
    }
    return `](${routeModule(chapter.module, anchor)})`
  })
}

// ─────────────────────────────────────────────────────── continue links ──

/**
 * continue-links.json is a many-to-many registry between homepage demos and
 * deep-dive sections. Each source id is `<widget>.<name>`; each source lists
 * one or more targets (chapter optionally narrowed to a section substring).
 * Targets may be referenced by any number of sources.
 */
function loadContinueLinks(chapters, locale = "zh") {
  const isEn = locale === "en"
  const locName = isEn ? "English" : "Chinese"
  const localized = (obj, zhKey, enKey) => (isEn ? obj?.[enKey] : obj?.[zhKey])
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
    const rawSourceLabel = localized(entry, "label", "labelEn")
    if (isEn && entry.label !== undefined && !(typeof entry.labelEn === "string" && entry.labelEn.trim()))
      throw new BuildError("continue-links.json", 0, `${sourceId}: missing \`labelEn\` for the ${locName} locale`)
    const label = typeof rawSourceLabel === "string" && rawSourceLabel.trim() ? rawSourceLabel.trim() : sourceId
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
        const rawSection = localized(target, "section", "sectionEn")
        if (isEn && !(typeof rawSection === "string" && rawSection.trim()))
          throw new BuildError(
            "continue-links.json",
            0,
            `${sourceId}: target for ${target.chapter} is missing \`sectionEn\` for the ${locName} locale`,
          )
        const needle = String(rawSection ?? "").trim()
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
      const rawTargetLabel = localized(target, "label", "labelEn")
      if (
        isEn &&
        typeof target.label === "string" &&
        target.label.trim() &&
        !(typeof target.labelEn === "string" && target.labelEn.trim())
      )
        throw new BuildError("continue-links.json", 0, `${sourceId}: target label for ${target.chapter} is missing \`labelEn\``)
      const link = {
        href: routeModule(chapter.module, anchor),
        anchor,
        label:
          typeof rawTargetLabel === "string" && rawTargetLabel.trim()
            ? rawTargetLabel.trim()
            : sectionText || chapter.title,
        chapter: chapter.slug,
        module: chapter.module,
        chapterNum: String(chapters.filter((item) => item.module === chapter.module).indexOf(chapter) + 1).padStart(2, "0"),
        chapterTitle: chapter.title,
        chapterLevel: chapter.level ?? levelLabel(levelKeyOf(chapter.meta.level), locale),
        section: sectionText,
      }
      links.push(link)
      const refs = refsByAnchor.get(anchor) ?? []
      if (!refs.some((ref) => ref.sourceId === sourceId)) {
        refs.push({
          sourceId,
          label,
          widget,
          href:
            widget === "cheatsheet"
              ? routeCheatsheet(`cheat-${sourceId.slice("cheatsheet.".length)}`)
              : LAB_WIDGETS.has(widget)
                ? routeLab(`widget-${widget}`)
                : routeDemo(`widget-${widget}`),
        })
        refsByAnchor.set(anchor, refs)
      }
    }
    bySource[sourceId] = { label, widget, links }
  }
  return { bySource, refsByAnchor }
}

/** Append a compact "demonstrated in" back-link footer to sections that demos link to. */
function applyContinueBacklinks(chapters, refsByAnchor, locale = "zh") {
  if (refsByAnchor.size === 0) return
  const kinds = {
    demo: {
      label: locale === "en" ? "Demonstrated in" : "演示里提到",
      title: (label) => (locale === "en" ? `Back to the demo: ${label}` : `回到演示页：${label}`),
    },
    lab: {
      label: locale === "en" ? "In the runtime lab" : "运行时演示里",
      title: (label) => (locale === "en" ? `Back to the runtime lab: ${label}` : `回到运行时演示：${label}`),
    },
    cheatsheet: {
      label: locale === "en" ? "In the cheatsheet" : "速查卡提到",
      title: (label) => (locale === "en" ? `Back to the cheatsheet: ${label}` : `回到速查卡：${label}`),
    },
  }
  for (const chapter of chapters) {
    for (const section of chapter.sections) {
      const matched = new Map()
      for (const [anchor, refs] of refsByAnchor) {
        if (section.id !== anchor && !section.html.includes(`id="${anchor}"`)) continue
        for (const ref of refs) matched.set(ref.sourceId, ref)
      }
      if (matched.size === 0) continue
      const refs = Array.from(matched.values())
      for (const kind of ["demo", "lab", "cheatsheet"]) {
        const group = refs.filter((ref) =>
          kind === "cheatsheet"
            ? ref.widget === "cheatsheet"
            : kind === "lab"
              ? LAB_WIDGETS.has(ref.widget)
              : ref.widget !== "cheatsheet" && !LAB_WIDGETS.has(ref.widget),
        )
        if (group.length === 0) continue
        const links = group
          .map(
            (ref) =>
              `<a href="${ref.href}" title="${escapeHtml(kinds[kind].title(ref.label))}">${escapeHtml(ref.label)}</a>`,
          )
          .join("")
        section.html += `<div class="continue-from" data-kind="${kind}"><span class="continue-from-label">${kinds[kind].label}</span>${links}</div>\n`
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────── render ──

const UI = {
  zh: {
    hubKicker: "Architecture Overview · 交互式文档",
    browseModules: "浏览模块",
    openDemo: "打开上下文演示",
    openLab: "运行时演示",
    labCalloutTitle: "动手看后台任务、子代理与 Shell",
    labCalloutText:
      "三个经常一起出现的运行时机制，放在一个独立的可视化演示视图里：既能单步控制任务生命周期，也能看它们如何互相唤醒。",
    openLabBtn: "打开运行时演示",
    labCalloutChapter: "看后台任务章节",
    labCalloutList: [
      ["联动剧本", "父会话 → 子代理 → 子会话后台 Shell → 两次回报"],
      ["Job 生命周期", "block / background / 通知 / doorbell / 重启恢复 / wait 竞争"],
      ["Shell 沙盘", "解析 → 权限 → 非交互执行 → 截断落盘或转后台"],
      ["子代理编排台", "独立上下文、outstanding 等待列表、压缩后的 <subagents> 列表"],
    ],
    labKicker: "后台任务 · 子代理 · Shell · 运行时演示",
    labFallbackTitle: "运行时实验台：后台任务、子代理与 Shell",
    labBtnFlow: "从联动剧本开始",
    labBtnJob: "打开 Job 生命周期",
    labBtnShell: "打开 Shell 沙盘",
    labBadgeText: (updated) => `4 个可视化沙盘 · 独立于章节 · 更新于 ${updated}`,
    labFooter: (hubHref) =>
      `这是独立的运行时演示视图；返回 <a href="${hubHref}">模块首页</a>。后台任务、子代理与 Shell 的细化章节分别在会话与存储、代理与技能、工具与权限模块；所有视图都在同一个 HTML 内按需切换。`,
    badgeDocTitle: "文档版本",
    docBadge: (version) => `文档 v${version}`,
    badgeSrcTitle: "对照源码版本与提交",
    badgeHubTitle: "模块与预计阅读时间",
    badgeHubText: (mods, chapters, minutes, updated) =>
      `${mods} 个模块 · ${chapters} 章 · 约 ${minutes} 分钟 · 更新于 ${updated}`,
    modulesEyebrow: "Modules",
    modulesTitle: "模块",
    modulesDesc: (count) => `${count} 个技术模块各自成视图、章节默认卡片摘要 · 点击卡片在当前页面内切换`,
    searchEmptyModules: "没有匹配的模块，换个关键词试试。",
    relationsEyebrow: "Connections",
    relationsTitle: "模块之间怎么联系",
    relationsDesc: "模块各自独立，只在交叉处互相链接；每条关系都标出两个模块在哪里衔接",
    moreChapters: (count) => `还有 ${count} 章…`,
    enterModuleAria: (title) => `进入模块：${title}`,
    enterModule: "进入模块",
    chapterCountMinutes: (chapters, minutes) => `${chapters} 章 · 约 ${minutes} 分钟`,
    demoCalloutTitle: "动手看上下文机制",
    demoCalloutText: (title) =>
      `「${title}」模块有一个单页内的互动演示视图：6 个可动手的组件，可与模块章节并排阅读。演示不堆在首页，按需进入即可。`,
    openInteractiveDemo: "打开互动演示",
    goContextModule: "直接看上下文模块",
    demoList: [
      ["五步流水线", "输入 → 装配 → 度量 → 压缩 → 调用恢复"],
      ["窗口预算", "触发点、maxTokens、overflow 收缩"],
      ["压缩模拟器", "后台预备摘要与 checkpoint 换入"],
      ["前缀与撤销", "缓存复用与 Undo / Redo 影响"],
      ["子代理", "父子上下文隔离与合成回报"],
      ["按问题找答案", "从问题直达上下文章节"],
    ],
    hubFooter: () =>
      `这份文档是单页面应用：首页、模块视图、上下文演示与运行时演示都在这一个 HTML 里按需切换，不打开新文档；内容源在 <code>content/</code>，运行 <code>node build.mjs</code> 重新生成。`,
    generatedNote: (version, commit) => `基于 OpenCode ${version} (${commit}) 源码整理 · 仅覆盖 2.0+ 架构`,
    footerVersion: (version, updated) => `文档版本 v${version} · 最后更新 ${updated}`,
    approxMinutes: (minutes) => `约 ${minutes} 分钟`,
    chapterAnswers: "本章回答",
    questionCount: (count) => `${count} 个问题`,
    chapterOutline: "本节目录",
    chapterOutlineCount: (count) => `${count} 节`,
    readBadge: "已读",
    markRead: "标记已读",
    openChapterAria: (title) => `打开章节：${title}`,
    open: "打开",
    all: "全部",
    cheatsheetKicker: "上手速查卡 · Cheatsheet",
    cheatsheetFallbackTitle: "OpenCode 速查卡",
    cheatsheetBtnTopics: "看主题速查",
    cheatsheetBtnModules: "模块地图",
    cheatsheetBtnConfig: "配置手册 →",
    badgeCheatsheetTitle: "速查卡与定位",
    badgeCheatsheetText: (updated) => `速查卡 · 每个主题直达详细章节 · 更新于 ${updated}`,
    cheatsheetFooter: (hubHref, configHref) =>
      `这是独立的速查卡视图，不混入模块章节；返回 <a href="${hubHref}">模块首页</a> 或打开 <a href="${configHref}">配置手册</a>。所有视图都在同一个 HTML 内按需切换。`,
    demoKicker: "上下文机制 · 互动演示",
    demoFallbackTitle: "上下文机制 · 互动演示",
    demoBtnPipeline: "五步看懂一次请求",
    demoBtnTry: "动手玩演示",
    contextModuleArrow: "上下文模块 →",
    badgeChaptersTitle: "章节与预计时间",
    badgeDemoText: (chapters, minutes, updated) =>
      `上下文机制 · ${chapters} 章 · 约 ${minutes} 分钟 · 更新于 ${updated}`,
    deepDivesEyebrow: (title) => `Deep dives · ${title}`,
    deepDivesTitle: "深入章节",
    deepDivesDesc: (chapters, minutes) =>
      `共 ${chapters} 章 · 约 ${minutes} 分钟 · 每章默认卡片摘要，源码级细节收在「详细」里`,
    filterAria: "按难度筛选",
    openDeepDives: "打开深入章节",
    openChaptersTitle: "在本页切换为左右并排阅读",
    sideBySide: "并排阅读",
    demoExplorerNote:
      "点击卡片或演示里的「继续看」会在当前页面内切到上下文模块的对应章节 / 小节；也可以点「并排阅读」把演示与章节左右并排，两边各自记住滚动位置。",
    demoFooter: (hubHref, moduleHref) =>
      `这是「上下文机制」的互动演示视图；返回 <a href="${hubHref}">模块首页</a> 或打开 <a href="${moduleHref}">上下文机制</a>章节视图。所有视图都在同一个 HTML 内按需切换。`,
    tocBack: "← 模块首页",
    tocAria: "章节目录",
    tocEyebrowSuffix: "卡片摘要",
    tocFoot: (chapters, minutes) => `共 ${chapters} 章 · 约 ${minutes} 分钟`,
    relatedModules: "相关模块",
    relatedHint: "跨模块链接直接在当前页面内切换视图",
    chaptersToolsHint: "章节默认展示卡片摘要，点「详细」展开源码级说明；搜索与难度筛选作用于本模块",
    badgeModuleTitle: "章节与预计阅读时间",
    badgeModuleText: (chapters, minutes, updated) => `${chapters} 章 · 约 ${minutes} 分钟 · 更新于 ${updated}`,
    openDemoBtn: "打开互动演示",
    splitWithDemo: "并排阅读（演示 + 章节）",
    moduleFooter: (title, hubHref, moduleId) =>
      `这是「${title}」模块视图；返回 <a href="${hubHref}">模块首页</a>。内容源在 <code>content/${moduleId}/</code>，运行 <code>node build.mjs</code> 重新生成。`,
    searchEmptyChapters: "没有匹配的章节，换个关键词试试。",
    prevChapter: "上一章",
    nextChapter: "下一章",
    prevChapterTitle: "上一章（快捷键 [）",
    nextChapterTitle: "下一章（快捷键 ]）",
    chapterNavAria: "章节翻页",
    questionsEyebrow: "Questions",
    questionsTitle: "按问题找答案（全站）",
    questionsDesc: (count) =>
      `收录全部 ${count} 个章节问题，按模块分组，点击直达对应章节；也可以用全站搜索（Ctrl/⌘+K）直接搜正文关键词。`,
    questionsSummary: (count) => `展开全部 ${count} 个问题`,
    questionsCount: (count) => `${count} 个问题`,
    chapterSourceTitle: "本章对照的 OpenCode 版本与提交",
    expandAllDetails: "展开全部详细",
    collapseAllDetails: "收起全部详细",
    copySectionAria: "复制本节链接",
    copySectionTitle: "复制本节深链 (Ctrl/⌘+C 到剪贴板)",
    shortcutsOpenAria: "键盘快捷键",
    shortcutsOpenTitle: "键盘快捷键 (?)",
    shortcuts: {
      title: "键盘快捷键",
      close: "Esc",
      closeTitle: "关闭",
      searchView: "聚焦当前视图过滤框（模块 / 章节 / 速查卡）",
      searchAll: "打开全站搜索浮层",
      chapter: "上一章 / 下一章（模块视图）",
      theme: "切换浅色 / 深色主题",
      help: "打开 / 关闭本快捷键面板",
      escape: "关闭搜索 / 帮助面板，或清空当前过滤",
    },
  },
  en: {
    hubKicker: "Architecture Overview · Interactive docs",
    browseModules: "Browse modules",
    openDemo: "Open context demo",
    openLab: "Runtime lab",
    labCalloutTitle: "Try background jobs, subagents and shell hands-on",
    labCalloutText:
      "Three runtime mechanisms that frequently interact, in a dedicated visual lab view: step through one job's lifecycle or watch them wake each other up.",
    openLabBtn: "Open runtime lab",
    labCalloutChapter: "Read the Job chapter",
    labCalloutList: [
      ["Linked scenario", "Parent → subagent → child background shell → two reports"],
      ["Job lifecycle", "block / background / notification / doorbell / restart recovery / wait race"],
      ["Shell lab", "Parse → permission → non-interactive run → truncate/save or background"],
      ["Subagent bench", "Fresh context, outstanding wait list, post-compaction <subagents> list"],
    ],
    labKicker: "Background jobs · Subagents · Shell · Runtime lab",
    labFallbackTitle: "Runtime Lab: Background Jobs, Subagents and Shell",
    labBtnFlow: "Start with the linked scenario",
    labBtnJob: "Open the Job lifecycle",
    labBtnShell: "Open the shell lab",
    labBadgeText: (updated) => `4 visual labs · independent of chapters · Updated ${updated}`,
    labFooter: (hubHref) =>
      `This is the standalone runtime lab view; back to <a href="${hubHref}">Modules home</a>. Deep-dive chapters for background jobs, subagents and shell live under Sessions & Storage, Agents & Skills and Tools & Permissions respectively; every view switches on demand inside the same HTML file.`,
    badgeDocTitle: "Docs version",
    docBadge: (version) => `Docs v${version}`,
    badgeSrcTitle: "Source version and commit",
    badgeHubTitle: "Modules and estimated reading time",
    badgeHubText: (mods, chapters, minutes, updated) =>
      `${mods} modules · ${chapters} chapters · ~${minutes} min · Updated ${updated}`,
    modulesEyebrow: "Modules",
    modulesTitle: "Modules",
    modulesDesc: (count) =>
      `${count} technical modules, each its own view with card summaries by default · click a card to switch inside this page`,
    searchEmptyModules: "No matching modules. Try another keyword.",
    relationsEyebrow: "Connections",
    relationsTitle: "How the modules connect",
    relationsDesc:
      "Modules stay independent and link only where they meet; every relation notes where the two modules join",
    moreChapters: (count) => `+${count} more chapters…`,
    enterModuleAria: (title) => `Open module: ${title}`,
    enterModule: "Open module",
    chapterCountMinutes: (chapters, minutes) => `${chapters} chapters · ~${minutes} min`,
    demoCalloutTitle: "Try context management hands-on",
    demoCalloutText: (title) =>
      `The “${title}” module has an interactive demo view inside this page: 6 hands-on widgets that can be read side by side with the module chapters. The demo does not crowd the hub — open it when you need it.`,
    openInteractiveDemo: "Open interactive demo",
    goContextModule: "Go straight to the Context Management module",
    demoList: [
      ["Five-step pipeline", "Input → Assemble → Measure → Compact → Call & recover"],
      ["Window budget", "Trigger point, maxTokens, overflow shrink"],
      ["Compaction simulator", "Background held summary and checkpoint swap-in"],
      ["Prefix & undo", "Cache reuse and Undo / Redo impact"],
      ["Subagents", "Parent/child context isolation and synthetic reports"],
      ["Find answers by question", "Jump from a question straight to a context chapter"],
    ],
    hubFooter: () =>
      `These docs are a single-page app: the hub, module views, context demo and runtime lab all switch on demand inside this one HTML file without opening new documents; content sources are in <code>content/</code> (English in <code>content/en/</code>), rebuild with <code>node build.mjs</code>.`,
    generatedNote: (version, commit) => `Based on the OpenCode ${version} (${commit}) source · covers the 2.0+ architecture only`,
    footerVersion: (version, updated) => `Docs version v${version} · Last updated ${updated}`,
    approxMinutes: (minutes) => `~${minutes} min`,
    chapterAnswers: "This chapter answers",
    questionCount: (count) => `${count} questions`,
    chapterOutline: "Chapter outline",
    chapterOutlineCount: (count) => `${count} sections`,
    readBadge: "Read",
    markRead: "Mark read",
    openChapterAria: (title) => `Open chapter: ${title}`,
    open: "Open",
    all: "All",
    cheatsheetKicker: "Quick-start cheatsheet",
    cheatsheetFallbackTitle: "OpenCode Cheatsheet",
    cheatsheetBtnTopics: "Browse cheat topics",
    cheatsheetBtnModules: "Module map",
    cheatsheetBtnConfig: "Configuration Handbook →",
    badgeCheatsheetTitle: "Cheatsheet and scope",
    badgeCheatsheetText: (updated) => `Cheatsheet · every topic links straight to detailed chapters · Updated ${updated}`,
    cheatsheetFooter: (hubHref, configHref) =>
      `This is the standalone cheatsheet view, kept out of the module chapters; back to <a href="${hubHref}">Modules home</a> or open the <a href="${configHref}">Configuration Handbook</a>. Every view switches on demand inside the same HTML file.`,
    demoKicker: "Context Management · Interactive demo",
    demoFallbackTitle: "Context Management · Interactive demo",
    demoBtnPipeline: "One request in five steps",
    demoBtnTry: "Try the demos",
    contextModuleArrow: "Context module →",
    badgeChaptersTitle: "Chapters and estimated time",
    badgeDemoText: (chapters, minutes, updated) =>
      `Context Management · ${chapters} chapters · ~${minutes} min · Updated ${updated}`,
    deepDivesEyebrow: (title) => `Deep dives · ${title}`,
    deepDivesTitle: "Deep-dive chapters",
    deepDivesDesc: (chapters, minutes) =>
      `${chapters} chapters · ~${minutes} min · card summaries by default, source-level details behind "Details"`,
    filterAria: "Filter by difficulty",
    openDeepDives: "Open deep-dive chapters",
    openChaptersTitle: "Switch to side-by-side reading inside this page",
    sideBySide: "Side-by-side",
    demoExplorerNote:
      "Clicking a card or “Continue reading” in a demo switches, inside this page, to the matching chapter / section of the Context Management module; you can also click “Side-by-side” to put the demo and chapters left and right, with each side remembering its own scroll position.",
    demoFooter: (hubHref, moduleHref) =>
      `This is the interactive demo view for “Context Management”; go back to <a href="${hubHref}">Modules home</a> or open the <a href="${moduleHref}">Context Management</a> chapter view. Every view switches on demand inside the same HTML file.`,
    tocBack: "← Modules home",
    tocAria: "Chapter contents",
    tocEyebrowSuffix: "Card summary",
    tocFoot: (chapters, minutes) => `${chapters} chapters · ~${minutes} min`,
    relatedModules: "Related modules",
    relatedHint: "Cross-module links switch views right inside this page",
    chaptersToolsHint: "Chapters show card summaries by default; click \"Details\" to expand source-level notes; search and difficulty filters apply to this module",
    badgeModuleTitle: "Chapters and estimated reading time",
    badgeModuleText: (chapters, minutes, updated) => `${chapters} chapters · ~${minutes} min · Updated ${updated}`,
    openDemoBtn: "Open interactive demo",
    splitWithDemo: "Side-by-side (demo + chapters)",
    moduleFooter: (title, hubHref, moduleId) =>
      `This is the “${title}” module view; back to <a href="${hubHref}">Modules home</a>. Content sources live in <code>content/en/${moduleId}/</code> (Chinese in <code>content/${moduleId}/</code>); rebuild with <code>node build.mjs</code>.`,
    searchEmptyChapters: "No matching chapters. Try another keyword.",
    prevChapter: "Previous chapter",
    nextChapter: "Next chapter",
    prevChapterTitle: "Previous chapter (shortcut [)",
    nextChapterTitle: "Next chapter (shortcut ])",
    chapterNavAria: "Chapter navigation",
    questionsEyebrow: "Questions",
    questionsTitle: "Find answers by question (site-wide)",
    questionsDesc: (count) =>
      `All ${count} chapter questions grouped by module, each linking straight to its chapter; you can also use global search (Ctrl/⌘+K) to search body keywords directly.`,
    questionsSummary: (count) => `Expand all ${count} questions`,
    questionsCount: (count) => `${count} questions`,
    chapterSourceTitle: "OpenCode version and commit this chapter was checked against",
    expandAllDetails: "Expand all details",
    collapseAllDetails: "Collapse all details",
    copySectionAria: "Copy section link",
    copySectionTitle: "Copy a deep link to this section",
    shortcutsOpenAria: "Keyboard shortcuts",
    shortcutsOpenTitle: "Keyboard shortcuts (?)",
    shortcuts: {
      title: "Keyboard shortcuts",
      close: "Esc",
      closeTitle: "Close",
      searchView: "Focus the current view filter (modules / chapters / cheatsheet)",
      searchAll: "Open the global search overlay",
      chapter: "Previous / next chapter (module view)",
      theme: "Toggle light / dark theme",
      help: "Open / close this shortcut panel",
      escape: "Close search / help overlay, or clear the current filter",
    },
  },
}

function buildPages() {
  if (!fs.existsSync(CONFIG_FILE)) throw new BuildError("doc.config.json", 0, "missing config")
  const config = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"))
  const sourceMeta = config.source ?? {}
  const expectedSourceVersion = String(sourceMeta.version ?? "")
  const expectedSourceCommit = String(sourceMeta.commit ?? "").slice(0, 10)
  const rawModules = config.modules
  if (!Array.isArray(rawModules) || rawModules.length === 0)
    throw new BuildError("doc.config.json", 0, "expected a non-empty `modules` array")

  const seenModuleIds = new Set()
  const moduleIds = new Set()
  for (const [index, item] of rawModules.entries()) {
    if (!item || typeof item.id !== "string" || !/^[a-z0-9-]+$/.test(item.id))
      throw new BuildError("doc.config.json", 0, `modules[${index}] needs a lowercase id`)
    if (seenModuleIds.has(item.id)) throw new BuildError("doc.config.json", 0, `duplicate module id: ${item.id}`)
    if (typeof item.title !== "string" || !item.title.trim())
      throw new BuildError("doc.config.json", 0, `module ${item.id} needs a title`)
    seenModuleIds.add(item.id)
    moduleIds.add(item.id)
  }
  for (const item of rawModules) {
    if (item.demo !== undefined && typeof item.demo !== "boolean")
      throw new BuildError("doc.config.json", 0, `module ${item.id} \`demo\` must be true or false`)
    for (const rel of item.relations ?? []) {
      if (!moduleIds.has(rel.module))
        throw new BuildError("doc.config.json", 0, `module ${item.id} relates to unknown module: ${rel.module}`)
      if (rel.module === item.id)
        throw new BuildError("doc.config.json", 0, `module ${item.id} cannot relate to itself`)
    }
  }
  const demoModules = rawModules.filter((item) => item.demo)
  if (demoModules.length > 1) throw new BuildError("doc.config.json", 0, "at most one module may declare `demo`")

  // English overrides live under config.en { title, description, modules: { <id>: {...} } }.
  const enCfg = config.en
  if (!enCfg || typeof enCfg !== "object" || Array.isArray(enCfg))
    throw new BuildError("doc.config.json", 0, "missing `en` locale overrides (title, description, modules)")
  for (const key of ["title", "description"]) {
    if (typeof enCfg[key] !== "string" || !enCfg[key].trim())
      throw new BuildError("doc.config.json", 0, `en.${key} must be a non-empty string`)
  }
  if (!enCfg.modules || typeof enCfg.modules !== "object" || Array.isArray(enCfg.modules))
    throw new BuildError("doc.config.json", 0, "en.modules must be an object keyed by module id")
  for (const item of rawModules) {
    const tr = enCfg.modules[item.id]
    if (!tr || typeof tr !== "object" || Array.isArray(tr))
      throw new BuildError("doc.config.json", 0, `en.modules.${item.id} is missing`)
    for (const key of ["title", "tagline", "description"]) {
      if (typeof tr[key] !== "string" || !tr[key].trim())
        throw new BuildError("doc.config.json", 0, `en.modules.${item.id}.${key} must be a non-empty string`)
    }
    if (!Array.isArray(tr.tags) || tr.tags.length === 0 || tr.tags.some((tag) => typeof tag !== "string" || !tag.trim()))
      throw new BuildError("doc.config.json", 0, `en.modules.${item.id}.tags must be a non-empty string array`)
    for (const rel of item.relations ?? []) {
      const note = tr.relations?.[rel.module]
      if (typeof note !== "string" || !note.trim())
        throw new BuildError("doc.config.json", 0, `en.modules.${item.id}.relations.${rel.module} is missing`)
    }
  }
  for (const id of Object.keys(enCfg.modules)) {
    if (!moduleIds.has(id)) throw new BuildError("doc.config.json", 0, `en.modules.${id} is not a declared module`)
  }

  const localizedModules = (locale) => {
    if (locale === "zh") {
      return rawModules.map((item) => ({
        ...item,
        relations: (item.relations ?? []).map((rel) => ({ module: rel.module, note: rel.note ?? "" })),
      }))
    }
    return rawModules.map((item) => {
      const tr = enCfg.modules[item.id]
      return {
        ...item,
        title: tr.title.trim(),
        eyebrow: typeof tr.eyebrow === "string" && tr.eyebrow.trim() ? tr.eyebrow.trim() : item.eyebrow,
        tagline: tr.tagline.trim(),
        description: tr.description.trim(),
        tags: tr.tags,
        relations: (item.relations ?? []).map((rel) => ({ module: rel.module, note: tr.relations[rel.module] })),
      }
    })
  }

  const listModuleFiles = (moduleId, localeDir, label) => {
    const dir = path.join(localeDir, moduleId)
    const entries = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort()
    if (files.length === 0)
      throw new BuildError(`${label}/${moduleId}`, 0, "module needs at least one NN-name.md chapter")
    files.forEach((name, position) => {
      const match = /^(\d{2})-[a-z0-9-]+\.md$/.exec(name)
      if (!match) throw new BuildError(`${label}/${moduleId}/${name}`, 0, "chapter file must match NN-name.md")
      if (Number(match[1]) !== position + 1)
        throw new BuildError(
          `${label}/${moduleId}/${name}`,
          0,
          `chapter number must be ${String(position + 1).padStart(2, "0")}`,
        )
    })
    return files
  }

  // Root markdown (Chinese source): a hub landing (00-start.md), a context demo (00-demo.md), a runtime lab (00-lab.md) and a cheatsheet (00-cheatsheet.md).
  const zhRootEntries = fs.readdirSync(CONTENT_DIR, { withFileTypes: true })
  const zhRootMarkdown = zhRootEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort()
  for (const name of zhRootMarkdown) {
    if (name !== "00-start.md" && name !== "00-demo.md" && name !== "00-lab.md" && name !== "00-cheatsheet.md")
      throw new BuildError(
        `content/${name}`,
        0,
        "root markdown is limited to 00-start.md, 00-demo.md, 00-lab.md and 00-cheatsheet.md; move chapters into a module folder",
      )
  }
  for (const entry of zhRootEntries) {
    if (entry.isDirectory() && entry.name !== "en" && !moduleIds.has(entry.name))
      throw new BuildError(`content/${entry.name}`, 0, "directory is not declared in doc.config.json `modules`")
  }
  if (!zhRootMarkdown.includes("00-start.md")) throw new BuildError("content/00-start.md", 0, "missing hub landing")
  if (!zhRootMarkdown.includes("00-demo.md")) throw new BuildError("content/00-demo.md", 0, "missing demo landing")
  if (!zhRootMarkdown.includes("00-lab.md")) throw new BuildError("content/00-lab.md", 0, "missing runtime lab page")
  if (!zhRootMarkdown.includes("00-cheatsheet.md"))
    throw new BuildError("content/00-cheatsheet.md", 0, "missing cheatsheet page")

  const zhModuleFiles = new Map()
  for (const item of rawModules) zhModuleFiles.set(item.id, listModuleFiles(item.id, CONTENT_DIR, "content"))

  // English content lives in content/en/ with mirrored chapter filenames.
  const enRootDir = LOCALE_DIRS.en
  if (!fs.existsSync(enRootDir)) throw new BuildError("content/en", 0, "missing English content directory")
  const enRootEntries = fs.readdirSync(enRootDir, { withFileTypes: true })
  for (const entry of enRootEntries) {
    if (entry.isDirectory() && !moduleIds.has(entry.name))
      throw new BuildError(`content/en/${entry.name}`, 0, "directory is not declared in doc.config.json `modules`")
    if (
      entry.isFile() &&
      entry.name.endsWith(".md") &&
      entry.name !== "00-start.md" &&
      entry.name !== "00-demo.md" &&
      entry.name !== "00-lab.md" &&
      entry.name !== "00-cheatsheet.md"
    )
      throw new BuildError(
        `content/en/${entry.name}`,
        0,
        "English root markdown is limited to 00-start.md, 00-demo.md, 00-lab.md and 00-cheatsheet.md",
      )
  }
  for (const name of ["00-start.md", "00-demo.md", "00-lab.md", "00-cheatsheet.md"]) {
    if (!fs.existsSync(path.join(enRootDir, name)))
      throw new BuildError(`content/en/${name}`, 0, "missing English translation")
  }
  const enModuleFiles = new Map()
  for (const item of rawModules) {
    const files = listModuleFiles(item.id, enRootDir, "content/en")
    const expected = zhModuleFiles.get(item.id)
    if (files.join(",") !== expected.join(","))
      throw new BuildError(
        `content/en/${item.id}`,
        0,
        `English chapter files must mirror content/${item.id}: [${expected.join(", ")}]`,
      )
    enModuleFiles.set(item.id, files)
  }

  const slugOf = (moduleId, fileName) => {
    const base = fileName.replace(/\.md$/, "")
    return moduleId === "context" ? base : `${moduleId}-${base}`
  }
  const baseStructures = new Map()
  const structOptions = (key, isEn) => {
    if (!isEn) return {}
    const base = baseStructures.get(key)
    if (!base) throw new BuildError(`content/en/${key}`, 0, `no ${SOURCE_LOCALE} source structure to mirror`)
    return {
      idSequence: [...base.ids],
      expectedStructure: [...base.structure],
      expectedDirectives: [...base.directives],
    }
  }
  const recordStructure = (key, chapter, isEn) => {
    if (!isEn)
      baseStructures.set(key, {
        ids: chapter.toc.map((item) => item.id),
        structure: chapter.structure,
        directives: chapter.directives,
      })
  }

  const parseLocale = (locale) => {
    const isEn = locale === "en"
    const dir = LOCALE_DIRS[locale]
    const modules = localizedModules(locale).map((item, index) => {
      const files = (isEn ? enModuleFiles : zhModuleFiles).get(item.id)
      return {
        ...item,
        kind: item.kind === "meta" ? "meta" : "tech",
        order: index,
        dir: path.join(dir, item.id),
        files,
        chapters: [],
        minutes: 0,
        num: "",
      }
    })
    const relFile = (moduleId, name) => `${isEn ? "en/" : ""}${moduleId}/${name}`

    // First pass: parse every chapter to build the heading index for `open:` links.
    const draftChapters = []
    for (const module of modules) {
      for (const name of module.files) {
        const file = relFile(module.id, name)
        const raw = fs.readFileSync(path.join(module.dir, name), "utf8")
        const meta = parseFrontMatter(file, raw).meta
        if (meta.layout) throw new BuildError(`content/${file}`, 0, "module chapters must not declare `layout`")
        if (module.kind !== "meta") {
          const chapterSource = typeof meta.source === "string" ? meta.source.trim() : ""
          if (!chapterSource)
            throw new BuildError(`content/${file}`, 0, "chapters must declare `source:` (e.g. OpenCode v2.6.4 (a448ad5c1c))")
          if (
            (expectedSourceVersion && !chapterSource.includes(expectedSourceVersion)) ||
            (expectedSourceCommit && !chapterSource.includes(expectedSourceCommit))
          )
            throw new BuildError(
              `content/${file}`,
              0,
              `chapter source must match doc.config.json (${expectedSourceVersion} / ${expectedSourceCommit})`,
            )
        }
        const slug = slugOf(module.id, name)
        const chapter = parseChapter(file, raw, { slug, module: module.id, locale, ...structOptions(slug, isEn) })
        if (
          module.kind !== "meta" &&
          !chapter.toc.some((item) => /源码索引|source index/i.test(inlineToText(item.text)))
        )
          throw new BuildError(`content/${file}`, 0, "chapters must include a Source Index / 源码索引 H2 section")
        recordStructure(slug, chapter, isEn)
        draftChapters.push(chapter)
      }
    }

    const readRoot = (name, key, options, layout) => {
      const file = isEn ? `en/${name}` : name
      const raw = fs.readFileSync(path.join(dir, name), "utf8")
      const meta = parseFrontMatter(file, raw).meta
      if (meta.layout !== layout) throw new BuildError(`content/${file}`, 0, `must declare \`layout: ${layout}\``)
      const chapter = parseChapter(file, resolveOpenLinks(file, raw, draftChapters), {
        ...options,
        locale,
        ...structOptions(key, isEn),
      })
      recordStructure(key, chapter, isEn)
      return { chapter, meta }
    }
    const landingParsed = readRoot("00-start.md", "__landing__", { landing: true }, "landing")
    const demoParsed = readRoot("00-demo.md", "__demo__", { demo: true }, "demo")
    const labParsed = readRoot("00-lab.md", "__lab__", { lab: true }, "lab")
    const cheatsheetParsed = readRoot("00-cheatsheet.md", "__cheatsheet__", { cheatsheet: true }, "cheatsheet")

    // Final pass: parse chapters again with module-aware `open:` links resolved.
    for (const module of modules) {
      module.chapters = module.files.map((name) => {
        const file = relFile(module.id, name)
        const raw = fs.readFileSync(path.join(module.dir, name), "utf8")
        const slug = slugOf(module.id, name)
        const chapter = parseChapter(file, resolveOpenLinks(file, raw, draftChapters), {
          slug,
          module: module.id,
          locale,
          ...structOptions(slug, isEn),
        })
        chapter.levelKey = levelKeyOf(chapter.meta.level, `content/${file}`)
        chapter.level = levelLabel(chapter.levelKey, locale)
        return chapter
      })
      module.minutes = module.chapters.reduce((sum, chapter) => sum + (Number(chapter.meta.minutes) || 0), 0)
    }
    let techIndex = 0
    for (const module of modules) {
      if (module.kind === "meta") module.num = "M"
      else {
        techIndex++
        module.num = String(techIndex).padStart(2, "0")
      }
    }
    const allChapters = modules.flatMap((module) => module.chapters)
    const continueRegistry = loadContinueLinks(allChapters, locale)
    applyContinueBacklinks(allChapters, continueRegistry.refsByAnchor, locale)
    return {
      locale,
      modules,
      landing: landingParsed.chapter,
      landingMeta: landingParsed.meta,
      demo: demoParsed.chapter,
      demoMeta: demoParsed.meta,
      lab: labParsed.chapter,
      labMeta: labParsed.meta,
      cheatsheet: cheatsheetParsed.chapter,
      cheatsheetMeta: cheatsheetParsed.meta,
      allChapters,
      continueRegistry,
    }
  }

  const localeContent = {}
  for (const locale of LOCALES) localeContent[locale] = parseLocale(locale)

  const source = config.source ?? {}
  const docVersion = config.docVersion ?? "5.0.0"
  const updated = config.updated ?? ""
  const commitShort = String(source.commit ?? "").slice(0, 10)
  const sourceVersion = String(source.version ?? "")

  const renderLocale = (content, locale, meta) => {
    const L = UI[locale]
    const { landing, landingMeta, demo, demoMeta, lab, labMeta, cheatsheet, cheatsheetMeta, continueRegistry } = content
    // The `meta` module (maintenance guide) is validated in the build but kept
    // out of the published docs: no nav tab, hub card, view, route or search entry.
    const modules = content.modules.filter((module) => module.kind !== "meta")
    const moduleById = new Map(modules.map((module) => [module.id, module]))
    const demoModule = modules.find((module) => module.demo) ?? null
    const techModules = modules.filter((module) => module.kind === "tech")
    const allChapters = modules.flatMap((module) => module.chapters)
    const chapterOrderIndex = new Map(allChapters.map((chapter, index) => [chapter.slug, index]))

    const moduleDto = (module) => ({
      id: module.id,
      num: module.num,
      kind: module.kind,
      title: module.title,
      eyebrow: module.eyebrow ?? "",
      tagline: module.tagline ?? "",
      description: module.description ?? "",
      tags: module.tags ?? [],
      route: routeModule(module.id),
      demo: module.demo ? routeDemo() : null,
      chapterCount: module.chapters.length,
      minutes: module.minutes,
      chapterSlugs: module.chapters.map((chapter) => chapter.slug),
      relations: (module.relations ?? []).map((rel) => ({
        module: rel.module,
        title: moduleById.get(rel.module)?.title ?? rel.module,
        note: rel.note ?? "",
      })),
      searchText: [
        module.num,
        module.title,
        module.tagline ?? "",
        module.description ?? "",
        ...(module.tags ?? []),
        ...module.chapters.flatMap((chapter) => [
          chapter.title,
          chapter.meta.summary ?? "",
          ...(chapter.meta.tags ?? []),
          ...(chapter.meta.questions ?? []),
          ...chapter.toc.map((item) => inlineToText(item.text)),
        ]),
      ]
        .join(" ")
        .toLowerCase(),
    })
    const chapterDto = (chapter, position, module) => ({
      num: String(position + 1).padStart(2, "0"),
      slug: chapter.slug,
      id: `ch-${chapter.slug}`,
      module: module.id,
      moduleTitle: module.title,
      moduleNum: module.num,
      route: routeModule(module.id, `ch-${chapter.slug}`),
      title: chapter.title,
      level: chapter.level,
      levelKey: chapter.levelKey,
      minutes: chapter.meta.minutes ?? 5,
      tags: chapter.meta.tags ?? [],
      summary: chapter.meta.summary ?? "",
      questions: chapter.meta.questions ?? [],
      source: chapter.meta.source ?? "",
      toc: chapter.toc.map((item) => ({ id: item.id, text: inlineToText(item.text), level: item.level })),
    })
    const modulesData = modules.map(moduleDto)
    const chaptersData = modules.flatMap((module) =>
      module.chapters.map((chapter, position) => chapterDto(chapter, position, module)),
    )
    const moduleDataById = new Map(modulesData.map((item) => [item.id, item]))

    const chapterNavHtml = (chapter) => {
      const index = chapterOrderIndex.get(chapter.slug)
      const prev = index > 0 ? allChapters[index - 1] : null
      const next = index >= 0 && index < allChapters.length - 1 ? allChapters[index + 1] : null
      const linkHtml = (target, direction) => {
        if (!target) return `<span class="chapter-nav-spacer" aria-hidden="true"></span>`
        const targetModule = moduleById.get(target.module)
        const position = targetModule ? targetModule.chapters.findIndex((item) => item.slug === target.slug) + 1 : 0
        const num = String(position).padStart(2, "0")
        const label = direction === "prev" ? L.prevChapter : L.nextChapter
        const title = direction === "prev" ? L.prevChapterTitle : L.nextChapterTitle
        return (
          `<a class="chapter-nav-link chapter-nav-${direction}" href="${routeModule(target.module, `ch-${target.slug}`)}" data-chapter-nav="${direction}" title="${escapeHtml(title)}">` +
          `<span class="chapter-nav-label">${direction === "prev" ? "← " : ""}${escapeHtml(label)}${direction === "next" ? " →" : ""}</span>` +
          `<span class="chapter-nav-title">${escapeHtml(target.title)}</span>` +
          `<span class="chapter-nav-meta">${escapeHtml(targetModule?.num ?? "")} ${escapeHtml(targetModule?.title ?? "")} · ${num}</span>` +
          `</a>`
        )
      }
      return (
        `<nav class="chapter-nav" aria-label="${escapeHtml(L.chapterNavAria)}">` +
        linkHtml(prev, "prev") +
        linkHtml(next, "next") +
        `</nav>`
      )
    }

    const questionGroups = techModules
      .map((module) => ({
        module,
        items: module.chapters.flatMap((chapter, position) =>
          (chapter.meta.questions ?? []).map((question) => ({
            question,
            href: routeModule(module.id, `ch-${chapter.slug}`),
            chapterTitle: chapter.title,
            num: String(position + 1).padStart(2, "0"),
          })),
        ),
      }))
      .filter((group) => group.items.length > 0)
    const totalQuestions = questionGroups.reduce((sum, group) => sum + group.items.length, 0)
    const questionsHtml = questionGroups
      .map(
        (group) =>
          `<div class="hq-group"><div class="hq-group-title"><span class="card-num">${escapeHtml(group.module.num)}</span>${escapeHtml(group.module.title)}<span class="hq-group-count">${escapeHtml(L.questionsCount(group.items.length))}</span></div>` +
          `<ul class="hq-list">${group.items
            .map(
              (item) =>
                `<li><a href="${item.href}"><span class="hq-num">${item.num}</span>${escapeHtml(item.question)}</a></li>`,
            )
            .join("")}</ul></div>`,
      )
      .join("\n")

    const filterChipsHtml = (chapters) => {
      const counts = new Map()
      for (const chapter of chapters) counts.set(chapter.levelKey, (counts.get(chapter.levelKey) ?? 0) + 1)
      return [
        ["all", L.all, chapters.length],
        ...LEVELS.filter((level) => counts.has(level.key)).map((level) => [level.key, level[locale], counts.get(level.key)]),
      ]
        .map(
          ([value, label, count], index) =>
            `<button class="filter-chip${index === 0 ? " active" : ""}" type="button" data-level-filter="${escapeHtml(value)}">${escapeHtml(label)} <span>${count}</span></button>`,
        )
        .join("")
    }

    const renderChapterDoc = (chapter, position, module) => {
      const num = String(position + 1).padStart(2, "0")
      const level = chapter.level
      const tags = chapter.meta.tags ?? []
      const questions = chapter.meta.questions ?? []
      const sectionsHtml = chapter.sections
        .map((section, index) => {
          return (
            `<section class="doc-section" id="${section.id}">` +
            `<h3 class="doc-section-title">` +
            `<span class="sec-index">${String(index + 1).padStart(2, "0")}</span>` +
            `<span class="sec-title">${inline(section.text)}</span>` +
            `<a class="anchor" href="${routeModule(module.id, section.id)}" aria-hidden="true" tabindex="-1">#</a>` +
            `<button class="anchor-copy" type="button" data-copy-anchor="${escapeHtml(section.id)}" aria-label="${escapeHtml(L.copySectionAria)}" title="${escapeHtml(L.copySectionTitle)}">⧉</button>` +
            `</h3>` +
            `<div class="section-body">${section.html}</div>` +
            `</section>`
          )
        })
        .join("\n")
      return (
        `<article class="chapter-doc" id="ch-${chapter.slug}" data-chapter-doc="${chapter.slug}" data-level="${escapeHtml(chapter.levelKey)}">` +
        `<header class="chapter-doc-head">` +
        `<div class="chapter-kicker"><span class="card-num">${num}</span><span class="level-badge lv-${chapter.levelKey}">${escapeHtml(level)}</span><span class="chapter-time">${escapeHtml(L.approxMinutes(chapter.meta.minutes ?? 5))}</span>` +
        (chapter.meta.source
          ? `<span class="chapter-source" title="${escapeHtml(L.chapterSourceTitle)}">${escapeHtml(chapter.meta.source)}</span>`
          : "") +
        `<button class="read-toggle" type="button" data-read-toggle="${escapeHtml(chapter.slug)}" aria-pressed="false">${escapeHtml(L.markRead)}</button>` +
        `<button class="detail-toggle-all" type="button" data-details-toggle data-expand-label="${escapeHtml(L.expandAllDetails)}" data-collapse-label="${escapeHtml(L.collapseAllDetails)}" aria-expanded="false">${escapeHtml(L.expandAllDetails)}</button>` +
        `</div>` +
        `<h2 class="chapter-doc-title">${escapeHtml(chapter.title)}</h2>` +
        `<p class="chapter-desc">${escapeHtml(chapter.meta.summary ?? "")}</p>` +
        `<div class="chapter-tags">${tags.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join("")}</div>` +
        `</header>` +
        (chapter.leadHtml ? `<div class="chapter-lead chapter-lead-open">${chapter.leadHtml}</div>` : "") +
        (questions.length
          ? `<div class="chapter-questions-box chapter-questions-open"><div class="cq-head"><span class="cq-label">${escapeHtml(L.chapterAnswers)}</span> ${escapeHtml(L.questionCount(questions.length))}</div><ul>${questions
              .map((q) => `<li>${escapeHtml(q)}</li>`)
              .join("")}</ul></div>`
          : "") +
        (chapter.sections.length
          ? `<details class="chapter-outline"><summary><span class="co-label">${escapeHtml(L.chapterOutline)}</span> <span class="co-count">${escapeHtml(L.chapterOutlineCount(chapter.sections.length))}</span></summary><ol>${chapter.sections
              .map(
                (section, index) =>
                  `<li><a href="${routeModule(module.id, section.id)}"><span class="co-num">${String(index + 1).padStart(2, "0")}</span><span class="co-text">${inline(section.text)}</span></a></li>`,
              )
              .join("")}</ol></details>`
          : "") +
        `<div class="doc-sections">${sectionsHtml}</div>` +
        chapterNavHtml(chapter) +
        `</article>`
      )
    }

    const renderChapterCards = (chapters, module) =>
      chapters
        .map((chapter, position) => {
          const num = String(position + 1).padStart(2, "0")
          const tags = chapter.meta.tags ?? []
          return (
            `<a class="chapter-card" href="${routeModule(module.id, `ch-${chapter.slug}`)}" data-card="${chapter.slug}" data-level="${escapeHtml(chapter.levelKey)}" aria-label="${escapeHtml(L.openChapterAria(chapter.title))}">` +
            `<div class="card-top"><span class="card-num">${num}</span><span class="level-badge lv-${chapter.levelKey}">${escapeHtml(chapter.level)}</span><span class="card-time">${escapeHtml(L.approxMinutes(chapter.meta.minutes ?? 5))}</span><span class="card-read" hidden>${escapeHtml(L.readBadge)}</span></div>` +
            `<h3 class="card-title">${escapeHtml(chapter.title)}</h3>` +
            `<p class="card-summary">${escapeHtml(chapter.meta.summary ?? "")}</p>` +
            `<div class="card-foot"><span class="card-tags">${tags
              .slice(0, 3)
              .map((tag) => `<span>#${escapeHtml(tag)}</span>`)
              .join("")}</span><span class="card-open">${escapeHtml(L.open)} <span aria-hidden="true">→</span></span></div>` +
            `</a>`
          )
        })
        .join("\n")

    const footerHtml = (bodyLine) =>
      `  <footer class="page-footer">\n` +
      `    <div class="footer-rule"></div>\n` +
      `    <p>${escapeHtml(L.generatedNote(sourceVersion, commitShort))}</p>\n` +
      `    <p>${bodyLine}</p>\n` +
      `    <p class="footer-muted">${escapeHtml(L.footerVersion(docVersion, updated))}</p>\n` +
      `  </footer>\n`

    const totalMinutesAll = modules.reduce((sum, module) => sum + module.minutes, 0)
    const totalChaptersAll = allChapters.length

    // ── hub view ──────────────────────────────────────────────────────────
    const renderModuleCard = (module) => {
      const dto = moduleDataById.get(module.id)
      const shown = module.chapters.slice(0, 4)
      const rest = module.chapters.length - shown.length
      const chapterItems = shown
        .map(
          (chapter, index) =>
            `<li><span class="mc-num">${String(index + 1).padStart(2, "0")}</span><span class="mc-title">${escapeHtml(chapter.title)}</span></li>`,
        )
        .join("")
      const more = rest > 0 ? `<li class="mc-more">${escapeHtml(L.moreChapters(rest))}</li>` : ""
      return (
        `<a class="module-card" href="${routeModule(module.id)}" data-card="${module.id}" data-kind="${module.kind}" aria-label="${escapeHtml(L.enterModuleAria(module.title))}">` +
        `<div class="module-card-top"><span class="module-num">${escapeHtml(module.num)}</span><span class="module-meta">${escapeHtml(L.chapterCountMinutes(module.chapters.length, module.minutes))}</span></div>` +
        `<h3 class="module-title">${escapeHtml(module.title)}</h3>` +
        `<p class="module-tagline">${escapeHtml(module.tagline ?? "")}</p>` +
        `<div class="module-progress" data-progress-module="${escapeHtml(module.id)}" hidden>` +
        `<div class="mp-head"><span class="mp-label"></span><span class="mp-count"></span></div>` +
        `<div class="mp-bar" aria-hidden="true"><span class="mp-fill"></span></div>` +
        `</div>` +
        `<ul class="module-chapter-list">${chapterItems}${more}</ul>` +
        `<div class="card-foot"><span class="card-tags">${(dto.tags ?? [])
          .slice(0, 4)
          .map((tag) => `<span>#${escapeHtml(tag)}</span>`)
          .join("")}</span><span class="card-open">${escapeHtml(L.enterModule)} <span aria-hidden="true">→</span></span></div>` +
        `</a>`
      )
    }
    const moduleGridHtml = techModules.map(renderModuleCard).join("\n")
    const relationsHtml = modules
      .filter((module) => (module.relations ?? []).length > 0)
      .map((module) => {
        const items = module.relations
          .map((rel) => {
            const target = moduleById.get(rel.module)
            return (
              `<li><a class="relation-target" href="${routeModule(rel.module)}">${escapeHtml(target.title)}</a>` +
              `<span class="relation-note">${escapeHtml(rel.note ?? "")}</span></li>`
            )
          })
          .join("")
        return (
          `<div class="relation-card">` +
          `<a class="relation-source" href="${routeModule(module.id)}"><span class="card-num">${escapeHtml(module.num)}</span><span>${escapeHtml(module.title)}</span></a>` +
          `<ul>${items}</ul>` +
          `</div>`
        )
      })
      .join("\n")
    const demoCalloutHtml = demoModule
      ? `<section class="hub-demo" id="demo">\n` +
        `<div class="hub-demo-copy"><div class="eyebrow">Interactive demo</div><h2>${escapeHtml(L.demoCalloutTitle)}</h2>` +
        `<p>${escapeHtml(L.demoCalloutText(demoModule.title))}</p>` +
        `<div class="hero-actions"><a class="btn btn-primary" href="${routeDemo()}" id="open-demo-btn">${escapeHtml(L.openInteractiveDemo)} <span aria-hidden="true">→</span></a>` +
        `<a class="btn btn-ghost" href="${routeModule(demoModule.id)}">${escapeHtml(L.goContextModule)}</a></div></div>\n` +
        `<ul class="hub-demo-list">` +
        L.demoList.map(([title, note]) => `<li><strong>${escapeHtml(title)}</strong><span>${escapeHtml(note)}</span></li>`).join("") +
        `</ul>\n</section>`
      : ""
    const labCalloutHtml =
      `<section class="hub-demo hub-lab" id="runtime-lab">\n` +
      `<div class="hub-demo-copy"><div class="eyebrow">Runtime lab</div><h2>${escapeHtml(L.labCalloutTitle)}</h2>` +
      `<p>${escapeHtml(L.labCalloutText)}</p>` +
      `<div class="hero-actions"><a class="btn btn-primary" href="${routeLab()}" id="open-lab-btn">${escapeHtml(L.openLabBtn)} <span aria-hidden="true">→</span></a>` +
      `<a class="btn btn-ghost" href="${routeModule("session", "ch-session-03-background-jobs")}">${escapeHtml(L.labCalloutChapter)}</a></div></div>\n` +
      `<ul class="hub-demo-list">` +
      L.labCalloutList.map(([title, note]) => `<li><strong>${escapeHtml(title)}</strong><span>${escapeHtml(note)}</span></li>`).join("") +
      `</ul>\n</section>`

    const hubInner =
      `<div class="page hub-page" id="view-hub">\n` +
      `  <header class="hero hero-hub">\n` +
      `    <div class="hero-kicker">OpenCode ${escapeHtml(sourceVersion)} · ${escapeHtml(L.hubKicker)}</div>\n` +
      `    <h1>${escapeHtml(landing.title)}</h1>\n` +
      `    <p class="hero-desc">${escapeHtml(landingMeta.tagline ?? meta.description ?? "")}</p>\n` +
      `    <div class="hero-actions">\n` +
      `      <a class="btn btn-primary" href="${routeHub("modules")}">${escapeHtml(L.browseModules)}</a>\n` +
      `      <a class="btn resume-btn" href="${routeHub()}" id="resume-link" hidden></a>\n` +
      (demoModule ? `      <a class="btn" href="${routeDemo()}">${escapeHtml(L.openDemo)}</a>\n` : "") +
      `      <a class="btn" href="${routeLab()}">${escapeHtml(L.openLab)}</a>\n` +
      `    </div>\n` +
      `    <div class="hero-meta">\n` +
      `      <span class="badge badge-doc" title="${escapeHtml(L.badgeDocTitle)}">${escapeHtml(L.docBadge(docVersion))}</span>\n` +
      `      <span class="badge badge-src" title="${escapeHtml(L.badgeSrcTitle)}">OpenCode v${escapeHtml(sourceVersion)} · ${escapeHtml(commitShort)}</span>\n` +
      `      <span class="badge" title="${escapeHtml(L.badgeHubTitle)}">${escapeHtml(L.badgeHubText(techModules.length, totalChaptersAll, totalMinutesAll, updated))}</span>\n` +
      `      <span class="badge progress-badge" id="hub-progress-badge" hidden></span>\n` +
      `    </div>\n` +
      `  </header>\n` +
      `  <section class="landing hub-landing" id="hub-landing">\n${landing.html}\n  </section>\n` +
      `  <section class="hub-modules" id="modules">\n` +
      `    <div class="section-head"><div><div class="eyebrow">${escapeHtml(L.modulesEyebrow)}</div><h2 class="explorer-title">${escapeHtml(L.modulesTitle)}</h2>` +
      `<p class="explorer-desc">${escapeHtml(L.modulesDesc(techModules.length))}</p></div></div>\n` +
      `    <div class="module-grid" id="module-grid">\n${moduleGridHtml}\n    </div>\n` +
      `    <p class="search-empty" hidden>${escapeHtml(L.searchEmptyModules)}</p>\n` +
      `  </section>\n` +
      `  <section class="hub-relations" id="relations">\n` +
      `    <div class="section-head"><div><div class="eyebrow">${escapeHtml(L.relationsEyebrow)}</div><h2 class="explorer-title">${escapeHtml(L.relationsTitle)}</h2>` +
      `<p class="explorer-desc">${escapeHtml(L.relationsDesc)}</p></div></div>\n` +
      `    <div class="relation-grid">\n${relationsHtml}\n    </div>\n` +
      `  </section>\n` +
      `  <section class="hub-questions" id="questions">\n` +
      `    <div class="section-head"><div><div class="eyebrow">${escapeHtml(L.questionsEyebrow)}</div><h2 class="explorer-title">${escapeHtml(L.questionsTitle)}</h2>` +
      `<p class="explorer-desc">${escapeHtml(L.questionsDesc(totalQuestions))}</p></div></div>\n` +
      `    <details class="hq-details">\n` +
      `      <summary>${escapeHtml(L.questionsSummary(totalQuestions))}</summary>\n` +
      `      <div class="hq-grid">\n${questionsHtml}\n      </div>\n` +
      `    </details>\n` +
      `  </section>\n` +
      `  ${demoCalloutHtml}\n` +
      `  ${labCalloutHtml}\n` +
      footerHtml(L.hubFooter()) +
      `</div>\n`

    // ── demo view ─────────────────────────────────────────────────────────
    const demoTitle = escapeHtml(demo.title || demoMeta.title || L.demoFallbackTitle)
    const demoTagline = escapeHtml(demoMeta.tagline ?? "")
    const demoChapters = demoModule ? demoModule.chapters : []
    const demoMinutes = demoModule ? demoModule.minutes : 0
    const demoExplorerHtml = demoModule
      ? `<section class="explorer" id="chapters">\n` +
        `<div class="explorer-head">\n` +
        `<div><div class="eyebrow">${escapeHtml(L.deepDivesEyebrow(demoModule.title))}</div><h2 class="explorer-title">${escapeHtml(L.deepDivesTitle)}</h2>` +
        `<p class="explorer-desc">${escapeHtml(L.deepDivesDesc(demoChapters.length, demoMinutes))}</p></div>\n` +
        `<div class="explorer-tools"><div class="level-filter" role="group" aria-label="${escapeHtml(L.filterAria)}">${filterChipsHtml(demoChapters)}</div>` +
        `<a class="btn btn-primary btn-small" href="${routeModule(demoModule.id)}" id="open-chapters-btn">${escapeHtml(L.openDeepDives)} <span aria-hidden="true">→</span></a>` +
        `<button class="ghost-btn" type="button" id="side-by-side-btn" title="${escapeHtml(L.openChaptersTitle)}">${escapeHtml(L.sideBySide)}</button></div>\n` +
        `</div>\n` +
        `<div class="chapter-grid" id="chapter-grid">\n${renderChapterCards(demoChapters, demoModule)}\n</div>\n` +
        `<p class="search-empty" hidden>${escapeHtml(L.searchEmptyChapters)}</p>\n` +
        `<p class="explorer-note">${escapeHtml(L.demoExplorerNote)}</p>\n` +
        `</section>`
      : ""
    const demoInner =
      `<div class="page" id="view-demo">\n` +
      `  <header class="hero">\n` +
      `    <div class="hero-kicker">OpenCode ${escapeHtml(sourceVersion)} · ${escapeHtml(L.demoKicker)}</div>\n` +
      `    <h1>${demoTitle}</h1>\n` +
      `    <p class="hero-desc">${demoTagline}</p>\n` +
      `    <div class="hero-actions">\n` +
      `      <a class="btn btn-primary" href="${routeDemo("widget-pipeline")}">${escapeHtml(L.demoBtnPipeline)}</a>\n` +
      `      <a class="btn" href="${routeDemo("widget-budget")}">${escapeHtml(L.demoBtnTry)}</a>\n` +
      (demoModule ? `      <a class="btn btn-ghost" href="${routeModule(demoModule.id)}">${escapeHtml(L.contextModuleArrow)}</a>\n` : "") +
      `    </div>\n` +
      `    <div class="hero-meta">\n` +
      `      <span class="badge badge-doc" title="${escapeHtml(L.badgeDocTitle)}">${escapeHtml(L.docBadge(docVersion))}</span>\n` +
      `      <span class="badge badge-src" title="${escapeHtml(L.badgeSrcTitle)}">OpenCode v${escapeHtml(sourceVersion)} · ${escapeHtml(commitShort)}</span>\n` +
      `      <span class="badge" title="${escapeHtml(L.badgeChaptersTitle)}">${escapeHtml(L.badgeDemoText(demoChapters.length, demoMinutes, updated))}</span>\n` +
      `    </div>\n` +
      `  </header>\n` +
      `  <section class="landing" id="landing">\n${demo.html}\n  </section>\n` +
      `${demoExplorerHtml}\n` +
      footerHtml(L.demoFooter(routeHub(), demoModule ? routeModule(demoModule.id) : routeHub())) +
      `</div>\n`

    // ── runtime lab view ──────────────────────────────────────────────────
    const labTitle = escapeHtml(lab.title || labMeta.title || L.labFallbackTitle)
    const labTagline = escapeHtml(labMeta.tagline ?? "")
    const labInner =
      `<div class="page lab-page" id="view-lab">\n` +
      `  <header class="hero">\n` +
      `    <div class="hero-kicker">OpenCode ${escapeHtml(sourceVersion)} · ${escapeHtml(L.labKicker)}</div>\n` +
      `    <h1>${labTitle}</h1>\n` +
      `    <p class="hero-desc">${labTagline}</p>\n` +
      `    <div class="hero-actions">\n` +
      `      <a class="btn btn-primary" href="${routeLab("widget-runtimeflow")}">${escapeHtml(L.labBtnFlow)}</a>\n` +
      `      <a class="btn" href="${routeLab("widget-jobflow")}">${escapeHtml(L.labBtnJob)}</a>\n` +
      `      <a class="btn" href="${routeLab("widget-shelllab")}">${escapeHtml(L.labBtnShell)}</a>\n` +
      `      <a class="btn btn-ghost" href="${routeHub("modules")}">${escapeHtml(L.cheatsheetBtnModules)}</a>\n` +
      `    </div>\n` +
      `    <div class="hero-meta">\n` +
      `      <span class="badge badge-doc" title="${escapeHtml(L.badgeDocTitle)}">${escapeHtml(L.docBadge(docVersion))}</span>\n` +
      `      <span class="badge badge-src" title="${escapeHtml(L.badgeSrcTitle)}">OpenCode v${escapeHtml(sourceVersion)} · ${escapeHtml(commitShort)}</span>\n` +
      `      <span class="badge" title="${escapeHtml(L.badgeChaptersTitle)}">${escapeHtml(L.labBadgeText(updated))}</span>\n` +
      `    </div>\n` +
      `  </header>\n` +
      `  <section class="landing lab-landing" id="lab-landing">\n${lab.html}\n  </section>\n` +
      footerHtml(L.labFooter(routeHub())) +
      `</div>\n`

    // ── cheatsheet view ───────────────────────────────────────────────────
    const cheatsheetTitle = escapeHtml(cheatsheet.title || cheatsheetMeta.title || L.cheatsheetFallbackTitle)
    const cheatsheetTagline = escapeHtml(cheatsheetMeta.tagline ?? "")
    const cheatsheetInner =
      `<div class="page cheatsheet-page" id="view-cheatsheet">\n` +
      `  <header class="hero">\n` +
      `    <div class="hero-kicker">OpenCode ${escapeHtml(sourceVersion)} · ${escapeHtml(L.cheatsheetKicker)}</div>\n` +
      `    <h1>${cheatsheetTitle}</h1>\n` +
      `    <p class="hero-desc">${cheatsheetTagline}</p>\n` +
      `    <div class="hero-actions">\n` +
      `      <a class="btn btn-primary" href="${routeCheatsheet("widget-cheatsheet")}">${escapeHtml(L.cheatsheetBtnTopics)}</a>\n` +
      `      <a class="btn" href="${routeHub("modules")}">${escapeHtml(L.cheatsheetBtnModules)}</a>\n` +
      `      <a class="btn btn-ghost" href="${routeModule("config")}">${escapeHtml(L.cheatsheetBtnConfig)}</a>\n` +
      `    </div>\n` +
      `    <div class="hero-meta">\n` +
      `      <span class="badge badge-doc" title="${escapeHtml(L.badgeDocTitle)}">${escapeHtml(L.docBadge(docVersion))}</span>\n` +
      `      <span class="badge badge-src" title="${escapeHtml(L.badgeSrcTitle)}">OpenCode v${escapeHtml(sourceVersion)} · ${escapeHtml(commitShort)}</span>\n` +
      `      <span class="badge" title="${escapeHtml(L.badgeCheatsheetTitle)}">${escapeHtml(L.badgeCheatsheetText(updated))}</span>\n` +
      `    </div>\n` +
      `  </header>\n` +
      `  <section class="landing" id="landing">\n${cheatsheet.html}\n  </section>\n` +
      footerHtml(L.cheatsheetFooter(routeHub(), routeModule("config"))) +
      `</div>\n`

    // ── module views ──────────────────────────────────────────────────────
    const renderModuleView = (module) => {
      const chapters = module.chapters
      const levelChips = filterChipsHtml(chapters)
      const tocHtml = chapters
        .map((chapter, position) => {
          const num = String(position + 1).padStart(2, "0")
          return (
            `<a class="toc-chapter" href="${routeModule(module.id, `ch-${chapter.slug}`)}" data-toc-chapter="${chapter.slug}" data-level="${escapeHtml(chapter.levelKey)}">` +
            `<span class="toc-num">${num}</span>` +
            `<span class="toc-label">${escapeHtml(chapter.title)}</span>` +
            `<span class="toc-read" aria-hidden="true">✓</span>` +
            `</a>`
          )
        })
        .join("\n")
      const chaptersHtml = chapters.map((chapter, position) => renderChapterDoc(chapter, position, module)).join("\n")
      const relationsAside = (module.relations ?? []).length
        ? `<div class="toc-related"><div class="toc-related-title">${escapeHtml(L.relatedModules)}</div>${module.relations
            .map((rel) => {
              const target = moduleById.get(rel.module)
              return `<a class="toc-related-link" href="${routeModule(rel.module)}"><span class="card-num">${escapeHtml(target.num)}</span><span>${escapeHtml(target.title)}</span></a>`
            })
            .join("")}</div>`
        : ""
      const relationsBlock = (module.relations ?? []).length
        ? `<div class="module-relations"><div class="mr-head"><span class="mr-label">${escapeHtml(L.relatedModules)}</span><span class="mr-hint">${escapeHtml(L.relatedHint)}</span></div><ul>${module.relations
            .map((rel) => {
              const target = moduleById.get(rel.module)
              return `<li><a href="${routeModule(rel.module)}"><span class="card-num">${escapeHtml(target.num)}</span>${escapeHtml(target.title)}</a><span class="mr-note">${escapeHtml(rel.note ?? "")}</span></li>`
            })
            .join("")}</ul></div>`
        : ""
      const demoActions = module.demo
        ? `      <a class="btn btn-primary btn-small" href="${routeDemo()}">${escapeHtml(L.openDemoBtn)} <span aria-hidden="true">→</span></a>\n` +
          `      <a class="btn btn-ghost btn-small" href="${ROUTE_SPLIT}" id="split-from-context">${escapeHtml(L.splitWithDemo)}</a>\n`
        : ""
      const footerLine = L.moduleFooter(
        escapeHtml(module.title),
        routeHub("modules"),
        module.id,
      )
      return (
        `<div class="page chapters-page module-page" id="view-${module.id}">\n` +
        `  <div class="chapters-layout">\n` +
        `    <aside class="chapters-toc" aria-label="${escapeHtml(L.tocAria)}">\n` +
        `      <a class="toc-back" href="${routeHub("modules")}">${escapeHtml(L.tocBack)}</a>\n` +
        `      <div class="toc-eyebrow">${escapeHtml(module.eyebrow ?? "")}</div>\n` +
        `      <div class="toc-title">${escapeHtml(module.title)}</div>\n` +
        `      <nav class="toc-list">${tocHtml}</nav>\n` +
        `      <div class="toc-foot">${escapeHtml(L.tocFoot(chapters.length, module.minutes))}</div>\n` +
        `      ${relationsAside}\n` +
        `    </aside>\n` +
        `    <div class="chapters-content">\n` +
        `      <header class="chapters-hero">\n` +
        `        <div class="hero-kicker">${escapeHtml(module.eyebrow ?? "")} · ${escapeHtml(L.tocEyebrowSuffix)}</div>\n` +
        `        <h1>${escapeHtml(module.title)}</h1>\n` +
        `        <p class="hero-desc">${escapeHtml(module.description ?? module.tagline ?? "")}</p>\n` +
        (module.demo ? `        <div class="hero-actions module-hero-actions">\n${demoActions}        </div>\n` : "") +
        `        <div class="chapters-tools"><div class="level-filter" role="group" aria-label="${escapeHtml(L.filterAria)}">${levelChips}</div>` +
        `<span class="chapters-hint">${escapeHtml(L.chaptersToolsHint)}</span></div>\n` +
        relationsBlock +
        `        <div class="hero-meta">\n` +
        `          <span class="badge badge-doc" title="${escapeHtml(L.badgeDocTitle)}">${escapeHtml(L.docBadge(docVersion))}</span>\n` +
        `          <span class="badge badge-src" title="${escapeHtml(L.badgeSrcTitle)}">OpenCode v${escapeHtml(sourceVersion)} · ${escapeHtml(commitShort)}</span>\n` +
        `          <span class="badge" title="${escapeHtml(L.badgeModuleTitle)}">${escapeHtml(L.badgeModuleText(chapters.length, module.minutes, updated))}</span>\n` +
        `          <span class="badge progress-badge" data-module-progress-summary hidden></span>\n` +
        `        </div>\n` +
        `      </header>\n` +
        `      <p class="search-empty" hidden>${escapeHtml(L.searchEmptyChapters)}</p>\n` +
        `      <div class="chapters-list" id="chapters-list-${module.id}">\n${chaptersHtml}\n</div>\n` +
        `    </div>\n` +
        `  </div>\n` +
        footerHtml(footerLine) +
        `</div>\n`
      )
    }

    const views = { hub: hubInner, demo: demoInner, lab: labInner, cheatsheet: cheatsheetInner }
    for (const module of modules) views[`module-${module.id}`] = renderModuleView(module)

    return {
      docData: {
        title: meta.title,
        description: meta.description ?? "",
        chapters: chaptersData,
        modules: modulesData,
        continueLinks: continueRegistry.bySource,
      },
      views,
      moduleOrder: modules.map((module) => ({ id: module.id, hidden: true })),
    }
  }

  const localeOutputs = {}
  for (const locale of LOCALES) {
    const meta =
      locale === "zh"
        ? { title: config.title, description: config.description ?? "" }
        : { title: enCfg.title, description: enCfg.description }
    localeOutputs[locale] = renderLocale(localeContent[locale], locale, meta)
  }
  const defaultLocale = DEFAULT_LOCALE
  const primary = localeOutputs[defaultLocale]

  const htmlLang = { zh: "zh-CN", en: "en" }
  const description = escapeHtml(config.description ?? "")
  const title = escapeHtml(config.title)

  const moduleIdsInOrder = rawModules.filter((item) => item.kind !== "meta").map((item) => item.id)
  const renderViewSection = (key, id) => {
    if (key === "hub")
      return `<section class="spa-view" data-view="hub" data-scroll="hub">\n${primary.views.hub}</section>\n`
    if (key === "demo")
      return `<section class="spa-view" data-view="demo" data-scroll="demo" hidden>\n${primary.views.demo}</section>\n`
    if (key === "lab")
      return `<section class="spa-view" data-view="lab" data-scroll="lab" hidden>\n${primary.views.lab}</section>\n`
    if (key === "cheatsheet")
      return `<section class="spa-view" data-view="cheatsheet" data-scroll="cheatsheet" hidden>\n${primary.views.cheatsheet}</section>\n`
    const moduleId = key.slice("module-".length)
    return `<section class="spa-view" data-view="module" data-module="${moduleId}" data-scroll="module-${moduleId}" hidden>\n${primary.views[key]}</section>\n`
  }
  const viewKeys = ["hub", "cheatsheet", "demo", "lab", ...moduleIdsInOrder.map((id) => `module-${id}`)]
  const mainSections = viewKeys.map((key) => renderViewSection(key)).join("\n")

  const templateHtml = LOCALES.filter((locale) => locale !== defaultLocale)
    .map((locale) =>
      viewKeys
        .map(
          (key) =>
            `<template data-lang="${locale}" data-view-key="${key}">${localeOutputs[locale].views[key]}</template>`,
        )
        .join("\n"),
    )
    .join("\n")

  const topbarActions =
    `<div class="topbar-actions">` +
    `<button class="icon-btn gsearch-btn" id="global-search-open" type="button" data-i18n-aria="gsearch.aria" data-i18n-title="gsearch.title" aria-label="全站搜索" title="全站搜索 (Ctrl/⌘ K)">` +
    `<span class="gsearch-glyph" aria-hidden="true">⌕</span><span class="gsearch-label" data-i18n="gsearch.trigger">全站搜索</span><kbd>⌘K</kbd>` +
    `</button>` +
    `<div class="search-box">` +
    `<input id="chapter-search" type="search" placeholder="搜索章节 / 问题…" data-i18n-placeholder="search.placeholder" data-i18n-aria="search.aria" autocomplete="off" aria-label="搜索">` +
    `<kbd>/</kbd>` +
    `</div>` +
    `<button class="icon-btn lang-btn" id="lang-toggle" type="button" aria-label="Switch to English" title="Switch to English">EN</button>` +
    `<button class="icon-btn" id="theme-toggle" type="button" aria-label="切换主题" title="切换浅色/深色主题">◐</button>` +
    `<button class="icon-btn shortcut-btn" id="shortcut-help-btn" type="button" data-i18n-aria="shortcutsOpenAria" data-i18n-title="shortcutsOpenTitle" aria-label="键盘快捷键" title="键盘快捷键 (?)">?</button>` +
    `<button class="icon-btn" id="print-btn" type="button" data-i18n-aria="print.label" data-i18n-title="print.title" aria-label="打印" title="打印 / 另存为 PDF">⎙</button>` +
    `</div>`
  const sharedTopnav = [
    `<a href="${routeHub()}" data-nav="hub" data-i18n="nav.hub">首页</a>`,
    `<a href="${routeHub("modules")}" data-nav="modules" data-i18n="nav.modules">模块</a>`,
    `<a href="${routeModule("api")}" data-nav="api" data-i18n="nav.api">API 兼容</a>`,
    `<a href="${routeCheatsheet()}" data-nav="cheatsheet" data-i18n="nav.cheatsheet">速查卡</a>`,
    demoModules.length ? `<a href="${routeDemo()}" data-nav="demo" data-i18n="nav.demo">上下文演示</a>` : "",
    `<a href="${routeLab()}" data-nav="lab" data-i18n="nav.lab">运行时演示</a>`,
  ]
    .filter(Boolean)
    .join("\n    ")

  const docData = {
    defaultLocale,
    locales: Object.fromEntries(LOCALES.map((locale) => [locale, localeOutputs[locale].docData])),
  }
  const docDataScript = `<script id="doc-data" type="application/json">${JSON.stringify(docData).replace(/</g, "\\u003c")}</script>`

  const langBootScript =
    `<script>(function(){try{var l=localStorage.getItem("opencode-context-doc-lang");if(l&&l!=="zh"){var h=document.documentElement;h.lang=l==="en"?"en":h.lang;h.setAttribute("data-lang",l);h.classList.add("lang-pending");setTimeout(function(){h.classList.remove("lang-pending")},1500)}}catch(e){}})();</script>\n`

  const html =
    `<!doctype html>\n<html lang="${htmlLang[defaultLocale]}" data-lang="${defaultLocale}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta name="description" id="meta-description" content="${description}">\n<title>${title}</title>\n` +
    `<link rel="stylesheet" href="../site/style.css">\n` +
    langBootScript +
    `<script defer src="../site/app.js"></script>\n</head>\n` +
    `<body data-page="hub">\n` +
    `<div class="reading-progress" id="reading-progress"></div>\n` +
    `<header class="topbar">\n` +
    `  <a class="brand" href="${routeHub()}">\n` +
    `    <span class="brand-mark" aria-hidden="true">OC</span>\n` +
    `    <span class="brand-text">${escapeHtml(config.shortTitle ?? config.title)}</span>\n` +
    `  </a>\n` +
    `  <nav class="topnav" aria-label="页面导航" data-i18n-aria="nav.label">\n    ${sharedTopnav}\n  </nav>\n` +
    `  ${topbarActions}\n` +
    `</header>\n` +
    `<main class="spa-main" id="content">\n` +
    mainSections +
    `</main>\n` +
    `<div class="split-bar" id="split-bar">\n` +
    `  <span class="split-bar-text" data-i18n="split.text">并排阅读 · 左：上下文演示 / 右：上下文机制</span>\n` +
    `  <button class="ghost-btn" type="button" id="exit-split-btn" data-i18n="split.exit">退出并排</button>\n` +
    `</div>\n` +
    `<button class="back-to-top" id="back-to-top" type="button" data-i18n-aria="top.label" data-i18n-title="top.label" aria-label="回到顶部" title="回到顶部">↑</button>\n` +
    `<div class="gsearch-overlay" id="global-search" hidden>\n` +
    `  <div class="gsearch-panel" role="dialog" aria-modal="true" aria-labelledby="gsearch-title">\n` +
    `    <h2 class="sr-only" id="gsearch-title" data-i18n="gsearch.heading">全站搜索</h2>\n` +
    `    <div class="gsearch-head">\n` +
    `      <span class="gsearch-glyph" aria-hidden="true">⌕</span>\n` +
    `      <input id="gsearch-input" type="search" autocomplete="off" spellcheck="false" aria-label="搜索全部章节正文" data-i18n-aria="gsearch.inputAria" data-i18n-placeholder="gsearch.placeholder" placeholder="搜索全部章节正文、术语、配置键…" />\n` +
    `      <button type="button" class="gsearch-close" id="gsearch-close" data-i18n="gsearch.close" data-i18n-title="gsearch.closeTitle" title="关闭搜索">Esc</button>\n` +
    `    </div>\n` +
    `    <div class="gsearch-status" id="gsearch-status" aria-live="polite"></div>\n` +
    `    <div class="gsearch-results" id="gsearch-results" role="listbox" aria-label="搜索结果"></div>\n` +
    `    <div class="gsearch-foot"><span data-i18n="gsearch.hintKeys">↑↓ 选择 · Enter 打开 · Esc 关闭</span><span data-i18n="gsearch.scope">索引全部章节正文与标题 · 中英文各自索引</span></div>\n` +
    `  </div>\n` +
    `</div>\n` +
    `<div class="shortcut-overlay" id="shortcut-help" hidden>\n` +
    `  <div class="shortcut-panel" role="dialog" aria-modal="true" aria-labelledby="shortcut-title">\n` +
    `    <div class="shortcut-head"><h2 id="shortcut-title" data-i18n="shortcuts.title">键盘快捷键</h2><button type="button" class="shortcut-close" id="shortcut-close" data-i18n="shortcuts.close" data-i18n-title="shortcuts.closeTitle" title="关闭">Esc</button></div>\n` +
    `    <dl class="shortcut-list">\n` +
    `      <div><dt><kbd>/</kbd></dt><dd data-i18n="shortcuts.searchView">聚焦当前视图过滤框</dd></div>\n` +
    `      <div><dt><kbd>Ctrl/⌘ K</kbd></dt><dd data-i18n="shortcuts.searchAll">打开全站搜索浮层</dd></div>\n` +
    `      <div><dt><kbd>[</kbd> <kbd>]</kbd></dt><dd data-i18n="shortcuts.chapter">上一章 / 下一章（模块视图）</dd></div>\n` +
    `      <div><dt><kbd>t</kbd></dt><dd data-i18n="shortcuts.theme">切换浅色 / 深色主题</dd></div>\n` +
    `      <div><dt><kbd>?</kbd></dt><dd data-i18n="shortcuts.help">打开 / 关闭本快捷键面板</dd></div>\n` +
    `      <div><dt><kbd>Esc</kbd></dt><dd data-i18n="shortcuts.escape">关闭搜索 / 帮助面板，或清空当前过滤</dd></div>\n` +
    `    </dl>\n` +
    `  </div>\n` +
    `</div>\n` +
    templateHtml +
    `\n` +
    docDataScript +
    `\n</body>\n</html>\n`

  return { html }
}

// ──────────────────────────────────────────────────────────────── main ──

try {
  const check = process.argv.includes("--check")
  const page = buildPages()
  const formatted = page.html.endsWith("\n") ? page.html : page.html + "\n"
  if (check) {
    const existing = fs.existsSync(OUTPUT_FILE) ? fs.readFileSync(OUTPUT_FILE, "utf8") : ""
    if (existing !== formatted) {
      console.error("docs/index.html is out of date. Run: node build.mjs")
      process.exit(1)
    }
    console.log("docs/index.html (single-page app) is up to date.")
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
