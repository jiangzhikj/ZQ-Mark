import * as Diff from 'diff'
import { renderChatMarkdown } from './render-chat-markdown'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function wrapMarkdownDiff(html: string, tag: 'ins' | 'del' | null): string {
  if (!html.trim()) return ''
  if (!tag) return html
  const cls = tag === 'ins' ? 'text-diff-add' : 'text-diff-del'
  return `<${tag} class="${cls}">${html}</${tag}>`
}

/** Line-level markdown diff: render each changed block as HTML with add/delete highlights. */
export function renderMarkdownDiffHtml(before: string, after: string): string {
  const oldText = before.trimEnd()
  const newText = after.trimEnd()
  if (!oldText) return wrapMarkdownDiff(renderChatMarkdown(newText), 'ins')
  if (!newText) return wrapMarkdownDiff(renderChatMarkdown(oldText), 'del')

  const parts = Diff.diffLines(oldText, newText)
  return parts
    .map((part) => {
      const content = part.value.replace(/\n$/, '')
      if (!content.trim()) return ''
      const html = renderChatMarkdown(content)
      if (part.added) return wrapMarkdownDiff(html, 'ins')
      if (part.removed) return wrapMarkdownDiff(html, 'del')
      return html
    })
    .join('')
}

/** Word-level track-changes HTML (red delete, green insert), like WPS / Notion suggested edits. */
export function renderTextDiffHtml(before: string, after: string): string {
  const oldText = before.trim()
  const newText = after.trim()
  if (!oldText) return escapeHtml(newText)
  if (!newText) return `<del class="text-diff-del">${escapeHtml(oldText)}</del>`

  const parts = Diff.diffWordsWithSpace(oldText, newText)
  return parts
    .map((part) => {
      const escaped = escapeHtml(part.value)
      if (part.added) return `<ins class="text-diff-add">${escaped}</ins>`
      if (part.removed) return `<del class="text-diff-del">${escaped}</del>`
      return escaped
    })
    .join('')
}

export function hasTextDiff(before: string, after: string): boolean {
  return before.trim() !== after.trim()
}
