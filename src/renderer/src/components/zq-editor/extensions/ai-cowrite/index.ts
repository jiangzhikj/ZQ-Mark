import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface AiCoWriteBridge {
  isEnabled: () => boolean
  isBusy: () => boolean
  getDelayMs: () => number
  getMaxContextChars: () => number
  requestSuggestion: (prefix: string) => Promise<string | null>
  onSuggestion: (text: string | null) => void
  onAccept: (text: string) => void
}

let bridge: AiCoWriteBridge | null = null

export function bindAiCoWriteBridge(next: AiCoWriteBridge | null): void {
  bridge = next
}

export function getAiCoWriteBridge(): AiCoWriteBridge | null {
  return bridge
}

export const aiCoWritePluginKey = new PluginKey<string | null>('aiCoWrite')

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    aiCoWrite: {
      setCoWriteGhost: (text: string | null) => ReturnType
    }
  }
}

export const AiCoWrite = Extension.create({
  name: 'aiCoWrite',

  addCommands() {
    return {
      setCoWriteGhost:
        (text: string | null) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(aiCoWritePluginKey, text)
          return true
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const b = bridge
        if (!b?.isEnabled() || b.isBusy()) return false
        const ghost = aiCoWritePluginKey.getState(this.editor.state)
        if (!ghost) return false
        b.onAccept(ghost)
        this.editor.chain().setCoWriteGhost(null).run()
        b.onSuggestion(null)
        return true
      },
      Escape: () => {
        const ghost = aiCoWritePluginKey.getState(this.editor.state)
        if (!ghost) return false
        this.editor.chain().setCoWriteGhost(null).run()
        bridge?.onSuggestion(null)
        return true
      },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<string | null>({
        key: aiCoWritePluginKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(aiCoWritePluginKey) as string | null | undefined
            if (meta !== undefined) return meta
            return value
          },
        },
        props: {
          decorations(state) {
            const ghost = aiCoWritePluginKey.getState(state)
            if (!ghost?.trim()) return DecorationSet.empty
            const { from, empty } = state.selection
            if (!empty) return DecorationSet.empty
            return DecorationSet.create(state.doc, [
              Decoration.widget(from, () => {
                const span = document.createElement('span')
                span.className = 'zq-ai-cowrite-ghost'
                span.textContent = ghost
                span.contentEditable = 'false'
                return span
              }),
            ])
          },
        },
      }),
    ]
  },

  onUpdate() {
    const b = bridge
    if (!b?.isEnabled() || b.isBusy()) {
      if (aiCoWritePluginKey.getState(this.editor.state)) {
        this.editor.chain().setCoWriteGhost(null).run()
        b?.onSuggestion(null)
      }
      return
    }

    const storage = this.storage as {
      timer: ReturnType<typeof setTimeout> | null
      requestGen: number
    }
    if (storage.timer) clearTimeout(storage.timer)
    storage.requestGen += 1

    storage.timer = setTimeout(() => {
      const { state } = this.editor
      const { from, empty } = state.selection
      if (!empty) return

      const $pos = state.doc.resolve(from)
      const blockStart = $pos.start($pos.depth)
      const prefix = state.doc.textBetween(blockStart, from, '\n')
      if (!prefix.trim() || prefix.endsWith('/')) return

      const gen = ++storage.requestGen
      void b.requestSuggestion(prefix.slice(-b.getMaxContextChars())).then((text) => {
        if (gen !== storage.requestGen) return
        if (!text?.trim()) {
          this.editor.chain().setCoWriteGhost(null).run()
          b.onSuggestion(null)
          return
        }
        this.editor.chain().setCoWriteGhost(text).run()
        b.onSuggestion(text)
      })
    }, b.getDelayMs())
  },

  addStorage() {
    return {
      timer: null as ReturnType<typeof setTimeout> | null,
      requestGen: 0,
    }
  },
})
