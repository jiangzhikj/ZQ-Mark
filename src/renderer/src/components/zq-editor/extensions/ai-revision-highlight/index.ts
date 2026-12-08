import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { AiRevisionChange } from '../../../../shared/ai/types'

export const aiRevisionPluginKey = new PluginKey<AiRevisionChange[]>('aiRevision')

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    aiRevision: {
      setAiRevisions: (changes: AiRevisionChange[]) => ReturnType
      clearAiRevisions: () => ReturnType
      updateAiRevision: (change: AiRevisionChange) => ReturnType
    }
  }
}

export const AiRevisionHighlight = Extension.create({
  name: 'aiRevisionHighlight',

  addCommands() {
    return {
      setAiRevisions:
        (changes: AiRevisionChange[]) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(aiRevisionPluginKey, changes)
          return true
        },
      clearAiRevisions:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(aiRevisionPluginKey, [])
          return true
        },
      updateAiRevision:
        (change: AiRevisionChange) =>
        ({ tr, dispatch, state }) => {
          const current = aiRevisionPluginKey.getState(state) ?? []
          const next = current.map((c) => (c.id === change.id ? change : c))
          if (dispatch) tr.setMeta(aiRevisionPluginKey, next)
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<AiRevisionChange[]>({
        key: aiRevisionPluginKey,
        state: {
          init: () => [],
          apply(tr, value) {
            const meta = tr.getMeta(aiRevisionPluginKey) as AiRevisionChange[] | undefined
            if (meta) return meta
            return value
          },
        },
        props: {
          decorations(state) {
            const changes = aiRevisionPluginKey.getState(state) ?? []
            const pending = changes.filter((c) => c.status === 'pending')
            if (!pending.length) return DecorationSet.empty

            const decos = pending.flatMap((change) => {
              const { from, to } = change.blockRange
              if (from >= to) return []
              return [
                Decoration.inline(from, to, { class: 'zq-ai-revision-pending' }),
                Decoration.widget(to, () => {
                  const el = document.createElement('span')
                  el.className = 'zq-ai-revision-marker'
                  el.dataset.revisionId = change.id
                  return el
                }),
              ]
            })
            return DecorationSet.create(state.doc, decos)
          },
        },
      }),
    ]
  },
})
