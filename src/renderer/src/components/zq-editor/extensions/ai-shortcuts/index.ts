import { Extension } from '@tiptap/core'

export const AiShortcuts = Extension.create({
  name: 'aiShortcuts',

  addKeyboardShortcuts() {
    return {
      'Mod-j': () => {
        this.editor.view.dom.dispatchEvent(
          new CustomEvent('zq-editor:open-ai-panel', { bubbles: true, detail: { mode: 'toggle' } }),
        )
        return true
      },
      'Mod-Shift-j': () => {
        this.editor.view.dom.dispatchEvent(
          new CustomEvent('zq-editor:run-ai-default', { bubbles: true }),
        )
        return true
      },
    }
  },
})
