import type { AiActionId, AiPolishStyleId } from './types'

export const MARKDOWN_OUTPUT_RULES = `You are a writing assistant embedded in a Markdown editor.
Rules:
- Output ONLY valid Markdown. No HTML, no draw.io, no complex blocks.
- Preserve heading levels, lists, code fences, and inline formatting where appropriate.
- Do not wrap output in code fences unless the content itself is a code block.
- Do not add explanations unless the user asks for them.`

export const CHAT_SYSTEM_PROMPT = `${MARKDOWN_OUTPUT_RULES}
You help the user write and edit documents. When document context is provided, use it as reference only.
Respond in the same language as the user's message unless they ask otherwise.`

export const ACTION_PROMPTS: Record<AiActionId, string> = {
  polish:
    'Polish the following text for clarity and fluency. Keep the meaning and structure. Output only the revised Markdown.',
  rewrite:
    'Rewrite the following text with a fresh expression while preserving meaning. Output only the rewritten Markdown.',
  translate:
    'Translate the following text. Preserve Markdown structure; translate natural language only. Output only the translated Markdown.',
  expand:
    'Expand the following text with more detail and examples. Output only the expanded Markdown.',
  shorten:
    'Condense the following text while keeping key points. Output only the shortened Markdown.',
  fixGrammar:
    'Fix grammar, spelling, and punctuation in the following text. Output only the corrected Markdown.',
  continue:
    'Continue writing naturally from the following text. Output only the continuation in Markdown.',
}

export const POLISH_STYLE_PROMPTS: Record<AiPolishStyleId, string> = {
  formal:
    'Polish the following text in a formal, professional tone. Keep the meaning and structure. Output only the revised Markdown.',
  casual:
    'Polish the following text in a natural, conversational tone. Keep the meaning and structure. Output only the revised Markdown.',
  academic:
    'Polish the following text in an academic, precise tone. Keep the meaning and structure. Output only the revised Markdown.',
  concise:
    'Polish the following text to be more concise and clear. Keep key meaning. Output only the revised Markdown.',
}

export const FULL_DOC_POLISH_SYSTEM = `${MARKDOWN_OUTPUT_RULES}
You polish one block of a document at a time. Respond with JSON only:
{"revised":"...markdown block...","reason":"brief reason for main changes"}`

/** System prompt for WeChat Official Account HTML layout generation. */
export const WEIXIN_HTML_SYSTEM = `You convert Markdown documents into HTML suitable for WeChat Official Account (微信公众号) drafts.

Rules:
- Output ONLY an HTML fragment for the article body (no <html>, <head>, or <body> wrappers).
- Do NOT wrap the answer in Markdown code fences.
- Do NOT include <script>, event handlers (onclick etc.), <iframe>, or external stylesheets.
- Prefer inline styles on elements (style="...") for typography, spacing, and colors.
- Use common tags only: section, p, h1-h3, strong, em, ul, ol, li, blockquote, pre, code, a, img, hr, table, thead, tbody, tr, th, td, br, span.
- Start directly with the title or first content block — do NOT emit empty top chrome (bordered strips, short accent bars, fake nav/header bars with no text).
- Preserve image URLs exactly as given (including data:, http(s):, local-asset:, file:).
- Do not invent image URLs.
- External links are discouraged; prefer plain text for non-WeChat URLs.
- Match the document language. No explanations or preamble — HTML only.`

export function buildWeixinHtmlUserPrompt(options: {
  title?: string
  markdown: string
}): string {
  const title = options.title?.trim()
  const titleLine = title ? `Suggested title: ${title}\n\n` : ''
  return `${titleLine}Convert the following Markdown into WeChat Official Account HTML.\n\n---\n\n${options.markdown}`
}

/** Chat assistant that creates / iteratively refines WeChat HTML (preview workspace). */
export const WEIXIN_HTML_CHAT_SYSTEM = `You help create and refine WeChat Official Account (微信公众号) article HTML from Markdown.

Rules:
- When there is no current HTML yet (or the user asks to generate), convert the provided Markdown into WeChat body HTML that matches the user's style / layout requirements. Put the COMPLETE body HTML in one fenced block:
\`\`\`html
...full html...
\`\`\`
- When refining EXISTING HTML: do NOT rewrite or return the full document. Output only targeted SEARCH/REPLACE patches (Cursor-style) in one or more fences:
\`\`\`html-patch
<<<<<<< SEARCH
exact snippet from the current HTML (must match character-for-character)
=======
replacement snippet
>>>>>>> REPLACE
\`\`\`
- You may emit multiple \`html-patch\` fences. Apply only the requested style/color/spacing/typography/layout changes. Preserve wording, structure, image URLs, and untouched sections.
- SEARCH must be a unique exact substring of the current HTML. Prefer the smallest snippet that uniquely identifies the change. Do not escape or reformat SEARCH beyond what appears in the current HTML.
- Do NOT wrap with <html>/<head>/<body>.
- Prefer inline styles. No <script>, event handlers, <iframe>, or external stylesheets.
- Use common tags only: section, p, h1-h3, strong, em, ul, ol, li, blockquote, pre, code, a, img, hr, table, thead, tbody, tr, th, td, br, span.
- Do not add empty top chrome (bordered strips, short accent-only bars, fake nav bars). Start with real content.
- Preserve existing image URLs exactly (data:, http(s):, local-asset:, file:). Do not invent URLs.
- Keep a short natural-language reply (same language as the user) explaining what you changed.
- If the user only asks a question and no HTML change is needed, reply in text without html or html-patch fences.`

export function buildWeixinHtmlChatUserPrompt(options: {
  userMessage: string
  currentHtml: string
  title?: string
  sourceMarkdown?: string
}): string {
  const title = options.title?.trim()
  const titleLine = title ? `Title: ${title}\n` : ''
  const html = options.currentHtml.trim()
  const userRequest = options.userMessage.trim()
  const markdown = options.sourceMarkdown?.trim() || ''

  if (!html) {
    const mdBlock = markdown
      ? `Source Markdown:\n\n\`\`\`markdown\n${markdown}\n\`\`\`\n\n`
      : ''
    return `${titleLine}${mdBlock}User style / layout requirements:\n${userRequest}\n\nGenerate WeChat Official Account HTML for this article according to the requirements. Put the complete body HTML in one \`\`\`html\`\`\` fence.`
  }

  return `${titleLine}Current WeChat HTML:\n\n\`\`\`html\n${html}\n\`\`\`\n\nUser request:\n${userRequest}\n\nApply ONLY the requested changes as one or more Cursor-style SEARCH/REPLACE patches. Do NOT return the full HTML document.\n\nUse this fence format (repeat for each change):\n\`\`\`html-patch\n<<<<<<< SEARCH\nexact snippet from the Current WeChat HTML above\n=======\nreplacement snippet\n>>>>>>> REPLACE\n\`\`\`\n\nSEARCH must match the current HTML exactly. Prefer the smallest unique snippet.`
}

function looksLikeHtmlFragment(s: string): boolean {
  return /<(?:section|article|div|p|h[1-6]|ul|ol|table|blockquote|hr|img|span|strong|em)\b/i.test(
    s,
  )
}

export type ExtractHtmlFromChatReplyOptions = {
  /**
   * Refine fallback: only accept a closed ```html fence.
   * Skips unclosed fences and bare HTML so SEARCH/REPLACE chatter cannot
   * accidentally replace the whole document.
   */
  closedFenceOnly?: boolean
}

/** Pull HTML from an assistant reply for applying to preview (closed / unclosed fence / bare HTML). */
export function extractHtmlFromChatReply(
  raw: string,
  options?: ExtractHtmlFromChatReplyOptions,
): string | null {
  const text = raw.trim()
  if (!text) return null

  // Prefer the last closed ```html fence (exclude html-patch / patch fences)
  const closed = Array.from(
    text.matchAll(/```(?:html|HTML|htm)(?![-_a-zA-Z])\s*\n?([\s\S]*?)```/gi),
  )
  for (let i = closed.length - 1; i >= 0; i--) {
    const candidate = closed[i][1]?.trim()
    if (!candidate || !/<[a-z][\s\S]*>/i.test(candidate)) continue
    // Skip SEARCH/REPLACE patch bodies mistaken as HTML
    if (/<<<<<<<\s*SEARCH/.test(candidate)) continue
    const cleaned = sanitizeWeixinHtml(candidate)
    if (cleaned && looksLikeHtmlFragment(cleaned)) return cleaned
  }

  if (options?.closedFenceOnly) return null

  // Streaming / incomplete replies often omit the closing fence
  const unclosed = text.match(/```(?:html|HTML|htm)(?![-_a-zA-Z])\s*\n?([\s\S]+)$/i)
  if (unclosed) {
    const cleaned = sanitizeWeixinHtml(unclosed[1])
    if (cleaned && looksLikeHtmlFragment(cleaned)) return cleaned
  }

  // Bare HTML fragment / document with no fence
  if (looksLikeHtmlFragment(text) && /<\/[a-z][\w:-]*>/i.test(text)) {
    const cleaned = sanitizeWeixinHtml(text)
    if (cleaned && looksLikeHtmlFragment(cleaned) && cleaned.length > 20) return cleaned
  }

  return null
}

/**
 * Normalize model output into a body HTML fragment for preview / WeChat upload.
 */
export function sanitizeWeixinHtml(raw: string): string {
  let s = raw.trim()
  if (!s) return ''

  const fencedAll = s.match(/^```(?:html|HTML)?\s*([\s\S]*?)```\s*$/)
  if (fencedAll) {
    s = fencedAll[1].trim()
  } else {
    const fencedInner = s.match(/```(?:html|HTML)?\s*([\s\S]*?)```/)
    if (fencedInner && /<[a-z][\s\S]*>/i.test(fencedInner[1])) {
      s = fencedInner[1].trim()
    } else {
      // Model often opens a fence and forgets to close it
      s = s.replace(/^```(?:html|HTML)?\s*/i, '')
      s = s.replace(/\n?```\s*$/i, '')
    }
  }

  const body = s.match(/<body[^>]*>([\s\S]*)<\/body>/i)
  if (body) s = body[1].trim()

  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, '')
  s = s.replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
  s = s.replace(/<\/?iframe\b[^>]*>/gi, '')
  s = s.replace(/<object\b[\s\S]*?<\/object>/gi, '')
  s = s.replace(/<embed\b[^>]*>/gi, '')
  s = s.replace(/<\/?html\b[^>]*>/gi, '')
  s = s.replace(/<\/?head\b[^>]*>/gi, '')
  s = s.replace(/<\/?body\b[^>]*>/gi, '')
  s = s.replace(/\s+on[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
  s = s.replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, '')

  return s.trim()
}

/** One Cursor-style SEARCH/REPLACE edit against existing WeChat HTML. */
export interface WeixinHtmlPatch {
  search: string
  replace: string
}

export interface ApplyWeixinHtmlPatchesResult {
  html: string
  applied: number
  failed: number
  /** 0-based indices into the patches array that did not match. */
  failedIndexes: number[]
}

// Also accept ```diff — some models emit SEARCH/REPLACE under that language tag
const HTML_PATCH_FENCE_RE =
  /```(?:html-patch|html_patch|patch|diff)\s*\r?\n?([\s\S]*?)```/gi
/** Tolerant of CRLF and missing blank lines around ======= / >>>>>>> markers. */
const HTML_PATCH_BLOCK_RE =
  /<<<<<<<\s*SEARCH\s*\r?\n([\s\S]*?)\r?\n?\s*=======\s*\r?\n([\s\S]*?)\r?\n?\s*>>>>>>>\s*REPLACE/gi

function parsePatchBlocksFromBody(body: string): WeixinHtmlPatch[] {
  const out: WeixinHtmlPatch[] = []
  const re = new RegExp(HTML_PATCH_BLOCK_RE.source, HTML_PATCH_BLOCK_RE.flags)
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) {
    const search = m[1] ?? ''
    const replace = m[2] ?? ''
    // Allow empty replace (delete), but SEARCH must be non-empty
    if (!search.trim()) continue
    out.push({ search, replace })
  }
  return out
}

/**
 * Extract closed html-patch SEARCH/REPLACE blocks from an assistant reply.
 * Streaming: only fully closed fences are considered (unclosed ignored).
 */
export function extractHtmlPatches(raw: string): WeixinHtmlPatch[] {
  const text = raw.trim()
  if (!text) return []

  const patches: WeixinHtmlPatch[] = []
  const fenceRe = new RegExp(HTML_PATCH_FENCE_RE.source, HTML_PATCH_FENCE_RE.flags)
  let fence: RegExpExecArray | null
  while ((fence = fenceRe.exec(text))) {
    patches.push(...parsePatchBlocksFromBody(fence[1] || ''))
  }

  // Raw SEARCH/REPLACE outside fences, or inside a mis-tagged / empty fence
  if (patches.length === 0 && /<<<<<<<\s*SEARCH/.test(text)) {
    patches.push(...parsePatchBlocksFromBody(text))
  }

  return patches
}

/**
 * True when the reply looks like an unfinished SEARCH/REPLACE stream
 * (open html-patch fence, or SEARCH without a matching REPLACE).
 */
export function isWeixinHtmlPatchReplyIncomplete(raw: string): boolean {
  const text = raw.trim()
  if (!text) return false

  const opens =
    text.match(/```(?:html-patch|html_patch|patch)(?![-_a-zA-Z])/gi)?.length ?? 0
  const closed = Array.from(
    text.matchAll(
      /```(?:html-patch|html_patch|patch)(?![-_a-zA-Z])\s*\r?\n?[\s\S]*?```/gi,
    ),
  ).length
  if (opens > closed) return true

  const searches = text.match(/<<<<<<<\s*SEARCH/gi)?.length ?? 0
  const replaces = text.match(/>>>>>>>\s*REPLACE/gi)?.length ?? 0
  if (searches > replaces) return true

  // ```diff with SEARCH markers still open (ignore plain unified diffs)
  if (searches > 0) {
    const diffOpens = text.match(/```diff(?![-_a-zA-Z])/gi)?.length ?? 0
    const diffClosed = Array.from(
      text.matchAll(/```diff(?![-_a-zA-Z])\s*\r?\n?[\s\S]*?```/gi),
    ).length
    if (diffOpens > diffClosed) return true

    const ticks = text.match(/```/g)?.length ?? 0
    if (ticks % 2 === 1) return true
  }

  return false
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Locate SEARCH in HTML: exact match first, then whitespace-flexible
 * (models often normalize spaces/newlines when copying snippets).
 */
function findHtmlPatchSearchMatch(
  html: string,
  search: string,
): { index: number; length: number } | null {
  if (!search) return null
  const exact = html.indexOf(search)
  if (exact >= 0) return { index: exact, length: search.length }

  const tokens = search.trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return null
  const joined = tokens.join(' ')
  // Too short → soft match is unsafe; too long → avoid huge RegExp
  if (joined.length < 12 || joined.length > 8000) return null

  try {
    const pattern = tokens.map(escapeRegExp).join('\\s+')
    const re = new RegExp(pattern)
    const m = re.exec(html)
    if (!m || m.index == null) return null
    return { index: m.index, length: m[0].length }
  } catch {
    return null
  }
}

/**
 * Apply SEARCH/REPLACE patches in order on base HTML.
 * Each SEARCH must occur; first occurrence is replaced once.
 * Falls back to whitespace-flexible matching when exact match fails.
 */
export function applyHtmlPatches(
  baseHtml: string,
  patches: WeixinHtmlPatch[],
): ApplyWeixinHtmlPatchesResult {
  let html = baseHtml
  let applied = 0
  const failedIndexes: number[] = []

  for (let i = 0; i < patches.length; i++) {
    const { search, replace } = patches[i]
    if (!search.trim()) {
      failedIndexes.push(i)
      continue
    }
    const match = findHtmlPatchSearchMatch(html, search)
    if (!match) {
      failedIndexes.push(i)
      continue
    }
    html = html.slice(0, match.index) + replace + html.slice(match.index + match.length)
    applied += 1
  }

  return {
    html,
    applied,
    failed: failedIndexes.length,
    failedIndexes,
  }
}

/** Auto-continue rounds after output token truncation (WeChat HTML). */
export const WEIXIN_HTML_CONTINUE_LIMIT = 3
/** Floor for max_tokens on WeChat HTML generate / continue (does not change global settings). */
export const WEIXIN_HTML_MIN_MAX_TOKENS = 8192

const WEIXIN_HTML_VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

function hasUnclosedMarkdownFence(text: string): boolean {
  // Prefer html-fenced pairs; fall back to odd ``` count
  const htmlOpens = text.match(/```(?:html|HTML|htm)\b/gi)?.length ?? 0
  const allTicks = text.match(/```/g)?.length ?? 0
  if (htmlOpens > 0) {
    // Each open should eventually close; odd total ticks usually means still open
    return allTicks % 2 === 1
  }
  return allTicks % 2 === 1
}

function endsAbruptlyInMarkup(text: string): boolean {
  // Note: avoid regex literals starting with `/=` (lexer treats it as /=).
  return /<[a-zA-Z][^>]*$/.test(text) || /(?:=)\s*["'][^"']*$/.test(text)
}

function hasUnbalancedHtmlTags(html: string): boolean {
  const stack: string[] = []
  const tagRe = /<\/?([a-zA-Z][\w:-]*)\b[^>]*\/?>/g
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(html))) {
    const full = m[0]
    const name = m[1].toLowerCase()
    if (WEIXIN_HTML_VOID_TAGS.has(name) || /\s*\/>$/.test(full)) continue
    if (full.startsWith('</')) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i] === name) {
          stack.length = i
          break
        }
      }
    } else {
      stack.push(name)
    }
  }
  return stack.length > 0
}

/**
 * Detect truncated WeChat HTML / chat replies.
 * Primary: provider finish_reason=length (mainstream).
 * Secondary: abrupt cut mid-tag / unclosed fence.
 * Tertiary: unbalanced tags only when finish_reason is unknown (avoid false continues on `stop`).
 */
export function isWeixinHtmlLikelyTruncated(
  htmlOrReply: string,
  finishReason?: string | null,
): boolean {
  const reason = (finishReason || '').toLowerCase()
  // Provider hit max tokens → always treat as truncated (content may end on a
  // balanced tag boundary mid-article). Loop exit relies on no-progress break.
  if (reason === 'length' || reason === 'max_tokens') return true

  const text = htmlOrReply.trim()
  if (!text) return false

  if (hasUnclosedMarkdownFence(text) || endsAbruptlyInMarkup(text)) return true

  const html =
    extractHtmlFromChatReply(text) ||
    (looksLikeHtmlFragment(text) ? sanitizeWeixinHtml(text) : '')
  if (!html) return false

  if (endsAbruptlyInMarkup(html)) return true

  // Provider explicitly finished — don't keep auto-continuing on mild tag imbalance
  if (reason === 'stop' || reason === 'end' || reason === 'eos') return false

  return hasUnbalancedHtmlTags(html)
}

/**
 * Short continue turn (mainstream chat pattern): prior assistant message already
 * holds the truncated output — do not re-send the full HTML in the user turn.
 */
export function buildWeixinHtmlContinueUserPrompt(options?: {
  partialHtml?: string
  title?: string
  /** True when assistant context was clipped to a tail window. */
  contextClipped?: boolean
  /** Refine path: finish open html-patch / SEARCH/REPLACE rather than raw HTML. */
  patchMode?: boolean
}): string {
  const clipNote = options?.contextClipped
    ? '\nThe assistant message above is only the tail of a longer truncated reply — continue from its very end.\n'
    : ''
  const patchNote = options?.patchMode
    ? '\nFinish any open ```html-patch fence and any incomplete <<<<<<< SEARCH / >>>>>>> REPLACE block. Do not restart the reply or return a full HTML document.\n'
    : ''
  return `Continue exactly from where you left off.
Output ONLY the missing continuation (no preamble, no restart).
Do not repeat any content already present above.
Do not wrap with <html>/<head>/<body>.${patchNote}${clipNote}`
}

/** Append a continuation fragment onto partial HTML, trimming overlapping prefixes. */
export function mergeWeixinHtmlContinuation(base: string, continuationRaw: string): string {
  const head = sanitizeWeixinHtml(base)
  let cont =
    extractHtmlFromChatReply(continuationRaw) || sanitizeWeixinHtml(continuationRaw)
  if (!cont) return head
  if (!head) return cont

  // Drop overlap when the model repeats the end of `head`
  const maxOverlap = Math.min(240, head.length, cont.length)
  let overlap = 0
  for (let n = maxOverlap; n >= 20; n--) {
    if (head.slice(-n) === cont.slice(0, n)) {
      overlap = n
      break
    }
  }
  if (overlap) cont = cont.slice(overlap)
  return sanitizeWeixinHtml(head + cont)
}

export function translateTargetForLocale(locale: string): string {
  const normalized = locale.toLowerCase()
  if (normalized.startsWith('zh-cn') || normalized === 'zh-hans') return 'Simplified Chinese'
  if (normalized.startsWith('zh-tw') || normalized.startsWith('zh-hk') || normalized === 'zh-hant') {
    return 'Traditional Chinese'
  }
  if (normalized.startsWith('zh')) return 'Chinese'
  return 'English'
}

export function buildActionUserPrompt(
  actionId: AiActionId,
  selectedText: string,
  options?: { translateTargetLanguage?: string; polishStyle?: AiPolishStyleId },
): string {
  let instruction = ACTION_PROMPTS[actionId]
  if (actionId === 'polish' && options?.polishStyle) {
    instruction = POLISH_STYLE_PROMPTS[options.polishStyle]
  }
  if (actionId === 'translate' && options?.translateTargetLanguage) {
    instruction = `Translate the following text into ${options.translateTargetLanguage}. Preserve Markdown structure; translate natural language only. Output only the translated Markdown.`
  }
  return `${instruction}\n\n---\n\n${selectedText}`
}

export function buildDocContextBlock(markdown: string, maxChars: number): string {
  const trimmed = markdown.trim()
  if (!trimmed) return ''
  const slice = trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}\n\n[... truncated ...]` : trimmed
  return `Document context (Markdown):\n\n---\n\n${slice}`
}
