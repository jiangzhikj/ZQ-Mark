import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface AiPreviewHighlightState {
  from: number | null
  to: number | null
}

export const aiPreviewHighlightPluginKey = new PluginKey<AiPreviewHighlightState>(
  'aiPreviewHighlight',
)

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    aiPreviewHighlight: {
      setAiPreviewHighlight: (from: number, to: number) => ReturnType
      clearAiPreviewHighlight: () => ReturnType
    }
  }
}

export const AiPreviewHighlight = Extension.create({
  name: 'aiPreviewHighlight',

  addCommands() {
    return {
      setAiPreviewHighlight:
        (from: number, to: number) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(aiPreviewHighlightPluginKey, { from, to })
          }
          return true
        },
      clearAiPreviewHighlight:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(aiPreviewHighlightPluginKey, { from: null, to: null })
          }
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<AiPreviewHighlightState>({
        key: aiPreviewHighlightPluginKey,
        state: {
          init: () => ({ from: null, to: null }),
          apply(tr, value) {
            const meta = tr.getMeta(aiPreviewHighlightPluginKey) as
              | AiPreviewHighlightState
              | undefined
            if (meta) return meta
            if (value.from == null || value.to == null || !tr.docChanged) return value
            const from = tr.mapping.map(value.from)
            const to = tr.mapping.map(value.to)
            if (from >= to) return { from: null, to: null }
            return { from, to }
          },
        },
        props: {
          decorations(state) {
            const pluginState = aiPreviewHighlightPluginKey.getState(state)
            if (pluginState?.from == null || pluginState.to == null) {
              return DecorationSet.empty
            }
            const { from, to } = pluginState
            if (from >= to) return DecorationSet.empty
            return DecorationSet.create(state.doc, [
              Decoration.inline(from, to, { class: 'zq-ai-preview-highlight' }),
            ])
          },
        },
      }),
    ]
  },
})
