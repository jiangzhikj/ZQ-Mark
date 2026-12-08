import type { Editor } from '@tiptap/vue-3'
import type { Node as PmNode } from '@tiptap/pm/model'

export interface DocTextBlock {
  from: number
  to: number
  text: string
}

/** Collect top-level text blocks for full-document polish. */
export function collectDocTextBlocks(editor: Editor): DocTextBlock[] {
  const blocks: DocTextBlock[] = []
  const { doc } = editor.state

  doc.descendants((node: PmNode, pos: number) => {
    if (node.type.name === 'codeBlock') return false
    if (!node.isTextblock || !node.textContent.trim()) return
    const from = pos + 1
    const to = pos + node.nodeSize - 1
    blocks.push({ from, to, text: node.textContent })
    return false
  })

  return blocks
}

export function parseFullDocPolishResponse(raw: string): { revised: string; reason?: string } | null {
  const trimmed = raw.trim()
  try {
    const parsed = JSON.parse(trimmed) as { revised?: string; reason?: string }
    if (typeof parsed.revised === 'string') {
      return { revised: parsed.revised.trim(), reason: parsed.reason?.trim() }
    }
  } catch {
    /* fall through */
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) {
    try {
      const parsed = JSON.parse(fence[1]) as { revised?: string; reason?: string }
      if (typeof parsed.revised === 'string') {
        return { revised: parsed.revised.trim(), reason: parsed.reason?.trim() }
      }
    } catch {
      return null
    }
  }
  return null
}
