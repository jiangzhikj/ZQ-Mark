<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Editor } from '@tiptap/vue-3'
import { Sparkles } from '@/components/icons'
import {
  AI_POLISH_STYLES,
  actionRequiresSelection,
} from '../../../../shared/ai/actions'
import type { AiActionId, AiPolishStyleId } from '../../../../shared/ai/types'
import { useAi } from '@/composables/useAi'

const props = defineProps<{
  editor: Editor
}>()

const emit = defineEmits<{
  action: [actionId: AiActionId, original: string, options?: { polishStyle?: AiPolishStyleId }]
  deepRewrite: [selectedText: string]
  needSetup: []
}>()

const { t } = useI18n()
const { isAiReady, isAiSessionBusy } = useAi()
const open = ref(false)
const polishOpen = ref(false)
const rootRef = ref<HTMLElement | null>(null)

function onDocumentClick(e: MouseEvent) {
  if (!open.value) return
  const target = e.target as Node
  if (rootRef.value && !rootRef.value.contains(target)) {
    open.value = false
    polishOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentClick)
})

onUnmounted(() => {
  document.removeEventListener('mousedown', onDocumentClick)
})

function isActionDisabled(actionId: AiActionId): boolean {
  if (!actionRequiresSelection(actionId)) return false
  const { empty } = props.editor.state.selection
  return empty
}

function getSelectedText(): string {
  const { from, to, empty } = props.editor.state.selection
  return empty ? '' : props.editor.state.doc.textBetween(from, to, '\n')
}

function runAction(actionId: AiActionId, options?: { polishStyle?: AiPolishStyleId }) {
  if (isActionDisabled(actionId)) return
  emit('action', actionId, getSelectedText(), options)
  open.value = false
  polishOpen.value = false
}

function runPolish(style: AiPolishStyleId) {
  runAction('polish', { polishStyle: style })
}

function runDeepRewrite() {
  const text = getSelectedText()
  if (!text.trim()) return
  emit('deepRewrite', text)
  open.value = false
  polishOpen.value = false
}

function toggleMenu() {
  if (!isAiReady.value) {
    emit('needSetup')
    return
  }
  if (isAiSessionBusy()) return
  open.value = !open.value
  if (!open.value) polishOpen.value = false
}
</script>

<template>
  <div ref="rootRef" class="ai-action-menu">
    <button
      type="button"
      class="zq-bubble-toolbar__btn"
      :class="{ 'is-active': open, 'is-disabled': !isAiReady || isAiSessionBusy() }"
      :title="t('ai.actions.menu')"
      @click="toggleMenu"
    >
      <Sparkles class="h-4 w-4" />
    </button>

    <div v-if="open" class="ai-action-menu__dropdown">
      <div class="ai-action-menu__group">
        <div class="ai-action-menu__submenu">
          <button
            type="button"
            class="ai-action-menu__item ai-action-menu__item--sub"
            :class="{ 'is-disabled': isActionDisabled('polish') }"
            :disabled="isActionDisabled('polish')"
            @click="polishOpen = !polishOpen"
          >
            {{ t('ai.actions.polish') }}
            <span class="ai-action-menu__arrow">{{ polishOpen ? '▾' : '▸' }}</span>
          </button>
          <div v-if="polishOpen" class="ai-action-menu__sublist">
            <button
              v-for="style in AI_POLISH_STYLES"
              :key="style"
              type="button"
              class="ai-action-menu__item ai-action-menu__item--nested"
              @click="runPolish(style)"
            >
              {{ t(`ai.polishStyles.${style}`) }}
            </button>
          </div>
        </div>

        <button
          type="button"
          class="ai-action-menu__item"
          :class="{ 'is-disabled': isActionDisabled('rewrite') }"
          :disabled="isActionDisabled('rewrite')"
          @click="runAction('rewrite')"
        >
          {{ t('ai.actions.rewrite') }}
        </button>
        <button
          type="button"
          class="ai-action-menu__item"
          :disabled="isActionDisabled('rewrite')"
          @click="runDeepRewrite"
        >
          {{ t('ai.actions.deepRewrite') }}
        </button>
        <button
          type="button"
          class="ai-action-menu__item"
          :class="{ 'is-disabled': isActionDisabled('translate') }"
          :disabled="isActionDisabled('translate')"
          @click="runAction('translate')"
        >
          {{ t('ai.actions.translate') }}
        </button>
        <button
          type="button"
          class="ai-action-menu__item"
          :class="{ 'is-disabled': isActionDisabled('fixGrammar') }"
          :disabled="isActionDisabled('fixGrammar')"
          @click="runAction('fixGrammar')"
        >
          {{ t('ai.actions.fixGrammar') }}
        </button>
      </div>

      <div class="ai-action-menu__divider" />

      <div class="ai-action-menu__group">
        <button
          type="button"
          class="ai-action-menu__item"
          :class="{ 'is-disabled': isActionDisabled('expand') }"
          :disabled="isActionDisabled('expand')"
          @click="runAction('expand')"
        >
          {{ t('ai.actions.expand') }}
        </button>
        <button
          type="button"
          class="ai-action-menu__item"
          :class="{ 'is-disabled': isActionDisabled('shorten') }"
          :disabled="isActionDisabled('shorten')"
          @click="runAction('shorten')"
        >
          {{ t('ai.actions.shorten') }}
        </button>
        <button
          type="button"
          class="ai-action-menu__item"
          :class="{ 'is-disabled': isActionDisabled('continue') }"
          :disabled="isActionDisabled('continue')"
          @click="runAction('continue')"
        >
          {{ t('ai.actions.continue') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-action-menu {
  position: relative;
}

.ai-action-menu__dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 1301;
  width: max-content;
  min-width: 0;
  max-width: 132px;
  padding: 3px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-editor);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}

.ai-action-menu__group {
  display: flex;
  flex-direction: column;
}

.ai-action-menu__divider {
  height: 1px;
  margin: 4px 0;
  background: var(--border-color);
}

.ai-action-menu__submenu {
  display: flex;
  flex-direction: column;
}

.ai-action-menu__sublist {
  padding-left: 6px;
}

.ai-action-menu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.3;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.ai-action-menu__item--nested {
  font-size: 11px;
  color: var(--text-secondary);
  padding-left: 10px;
}

.ai-action-menu__item:hover:not(:disabled) {
  background: var(--bg-hover);
}

.ai-action-menu__item.is-disabled,
.ai-action-menu__item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-action-menu__arrow {
  font-size: 10px;
  opacity: 0.6;
}
</style>
