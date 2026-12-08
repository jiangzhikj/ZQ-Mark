import { ref, type Ref } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { AiInlinePreviewAnchor } from '../../../shared/ai/types'

export interface InlinePreviewCoords {
  top: number
  left: number
  width: number
}

export function computeInlinePreviewAnchor(
  editor: Editor,
  from: number,
  to: number,
): AiInlinePreviewAnchor {
  const $pos = editor.state.doc.resolve(Math.min(from, editor.state.doc.content.size - 1))
  let depth = $pos.depth
  while (depth > 0 && !$pos.node(depth).isTextblock) {
    depth -= 1
  }
  const blockFrom = depth > 0 ? $pos.start(depth) : 0
  const blockTo = depth > 0 ? $pos.end(depth) : editor.state.doc.content.size
  return { from, to, blockFrom, blockTo }
}

export function getInlinePreviewCoords(
  editor: Editor,
  anchorTo: number,
): InlinePreviewCoords | null {
  try {
    const safeTo = Math.min(Math.max(1, anchorTo), editor.state.doc.content.size - 1)
    const end = editor.view.coordsAtPos(safeTo)
    const start = editor.view.coordsAtPos(Math.max(1, safeTo - 1))
    const left = Math.min(start.left, end.left)
    const width = Math.min(400, window.innerWidth - 32)
    const clampedLeft = Math.max(16, Math.min(left, window.innerWidth - width - 16))
    return {
      top: end.bottom + 8,
      left: clampedLeft,
      width,
    }
  } catch {
    return null
  }
}

export function useInlinePreviewPosition(
  editor: Ref<Editor | null | undefined>,
  anchorTo: Ref<number | null>,
) {
  const coords = ref<InlinePreviewCoords | null>(null)

  function updatePosition() {
    const ed = editor.value
    const to = anchorTo.value
    if (!ed || to == null) {
      coords.value = null
      return
    }
    coords.value = getInlinePreviewCoords(ed, to)
  }

  return { coords, updatePosition }
}
