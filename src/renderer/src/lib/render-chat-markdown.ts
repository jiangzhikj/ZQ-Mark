import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { common, createLowlight } from 'lowlight'

const marked = new Marked({
  gfm: true,
  breaks: true,
})

const lowlight = createLowlight(common)

type HastNode = {
  type: string
  tagName?: string
  value?: string
  properties?: { className?: string[] | string }
  children?: HastNode[]
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function classNameAttr(value: string[] | string | undefined): string {
  if (!value) return ''
  const cls = Array.isArray(value) ? value.join(' ') : value
  return cls ? ` class="${escapeAttr(cls)}"` : ''
}

/** Serialize lowlight/hast output to HTML (span.hljs-* tokens). */
function hastToHtml(node: HastNode): string {
  if (node.type === 'text') return escapeHtml(node.value || '')
  if (node.type === 'root') {
    return (node.children || []).map((child) => hastToHtml(child)).join('')
  }
  if (node.type === 'element') {
    const tag = node.tagName || 'span'
    const open = `<${tag}${classNameAttr(node.properties?.className)}>`
    const inner = (node.children || []).map((child) => hastToHtml(child)).join('')
    return `${open}${inner}</${tag}>`
  }
  return ''
}

/** Turn SEARCH/REPLACE markers into +/- lines so lowlight's diff grammar can color them. */
function htmlPatchToDiff(code: string): string {
  const blockRe =
    /<<<<<<<\s*SEARCH\s*\r?\n([\s\S]*?)\r?\n?\s*=======\s*\r?\n([\s\S]*?)\r?\n?\s*>>>>>>>\s*REPLACE/gi
  let out = ''
  let found = false
  let m: RegExpExecArray | null
  while ((m = blockRe.exec(code))) {
    found = true
    const search = m[1] ?? ''
    const replace = m[2] ?? ''
    for (const line of search.split('\n')) out += `- ${line}\n`
    for (const line of replace.split('\n')) out += `+ ${line}\n`
    out += '\n'
  }
  return found ? out.trimEnd() : code
}

function highlightCode(code: string, lang: string): string {
  const normalized = lang.trim().toLowerCase()
  const isPatch =
    normalized === 'html-patch' || normalized === 'html_patch' || normalized === 'patch'
  const source = isPatch ? htmlPatchToDiff(code) : code
  // Cursor-style refine patches: prefer diff coloring when available
  const mapped = isPatch ? (lowlight.registered('diff') ? 'diff' : '') : normalized
  try {
    if (mapped && lowlight.registered(mapped)) {
      return hastToHtml(lowlight.highlight(mapped, source) as HastNode)
    }
    // No / unknown language: keep plain escaped text (avoid slow auto-detect on huge HTML)
    return escapeHtml(source)
  } catch {
    return escapeHtml(source)
  }
}

marked.use({
  renderer: {
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens)
      const safeHref = href ?? ''
      const titleAttr = title ? ` title="${escapeAttr(title)}"` : ''
      return `<a href="${escapeAttr(safeHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`
    },
    code({ text, lang }) {
      const language = (lang || '').trim()
      const body = highlightCode(text, language)
      const langClass = language
        ? ` class="hljs language-${escapeAttr(language)}"`
        : ' class="hljs"'
      const langLabel = escapeAttr(language || 'code')
      // Default expanded — toggle/copy labels filled by host (chat thread / source view).
      return `<div class="ai-code-block" data-collapsed="false">
<div class="ai-code-block__toolbar">
<span class="ai-code-block__lang">${langLabel}</span>
<div class="ai-code-block__actions">
<button type="button" class="ai-code-block__copy" data-ai-code-copy="1"></button>
<button type="button" class="ai-code-block__toggle" data-ai-code-toggle="1" aria-expanded="true"></button>
</div>
</div>
<pre class="ai-code-block__pre"><code${langClass}>${body}</code></pre>
</div>`
    },
  },
})

export function renderChatMarkdown(source: string): string {
  const trimmed = source.trim()
  if (!trimmed) return ''

  const raw = marked.parse(trimmed, { async: false }) as string
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { html: true },
    ADD_ATTR: [
      'target',
      'rel',
      'aria-expanded',
      'type',
      'class',
      'data-collapsed',
      'data-ai-code-toggle',
      'data-ai-code-copy',
    ],
    ADD_TAGS: ['button'],
  })
}
