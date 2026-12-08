<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Editor } from '@tiptap/vue-3'
import { Pin, Sparkles } from '@/components/icons'
import { ZqButton } from '@/components/ui'
import { renderChatMarkdown } from '@/lib/render-chat-markdown'
import { hasTextDiff, renderMarkdownDiffHtml } from '@/lib/render-text-diff'
import { actionRequiresSelection } from '../../../../shared/ai/actions'
import type { AiApplyMode, AiInlinePreviewState } from '../../../../shared/ai/types'
import { useInlinePreviewPosition } from '@/composables/useAiInlinePreview'

const props = defineProps<{
  editor: Editor | null
  preview: AiInlinePreviewState | null
  streamingText: string
  isStreaming: boolean
}>()

const emit = defineEmits<{
  discard: []
  regenerate: []
  stop: []
  accept: [mode: AiApplyMode]
  toggleOriginal: []
  setViewMode: [mode: 'diff' | 'split' | 'result']
  deepRewrite: []
}>()

const { t } = useI18n()
const rootRef = ref<HTMLElement | null>(null)
const pinned = ref(false)

function togglePin() {
  pinned.value = !pinned.value
}

function onDocumentMouseDown(e: MouseEvent) {
  if (!props.preview || pinned.value) return
  const target = e.target as Node
  if (rootRef.value?.contains(target)) return
  const bubble = document.querySelector('.zq-editor__bubble')
  if (bubble?.contains(target)) return
  emit('discard')
}

watch(
  () => props.preview?.id,
  () => {
    pinned.value = false
  },
)

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown)
})

onUnmounted(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown)
})

const anchorTo = computed(() => props.preview?.anchor.to ?? null)
const { coords, updatePosition } = useInlinePreviewPosition(
  computed(() => props.editor),
  anchorTo,
)

const displayResult = computed(
  () => props.preview?.resultText || props.streamingText || '',
)

const actionLabel = computed(() => {
  if (!props.preview) return ''
  if (props.preview.mode === 'sidebar-bridge') return t('ai.panel.preview')
  return t(`ai.actions.${props.preview.actionId}`)
})

const showCompare = computed(
  () =>
    !!props.preview &&
    props.preview.editorContext.hasSelection &&
    props.preview.originalText.trim() &&
    actionRequiresSelection(props.preview.actionId),
)

const canShowDiff = computed(
  () =>
    showCompare.value &&
    displayResult.value.trim().length > 0 &&
    hasTextDiff(props.preview!.originalText, displayResult.value),
)

const diffHtml = computed(() => {
  if (!canShowDiff.value || !props.preview) return ''
  return renderMarkdownDiffHtml(props.preview.originalText, displayResult.value)
})

const originalHtml = computed(() => {
  if (!props.preview?.originalText.trim()) return ''
  return renderChatMarkdown(props.preview.originalText)
})

const resultHtml = computed(() => {
  if (!displayResult.value.trim()) return ''
  return renderChatMarkdown(displayResult.value)
})

const isBusy = computed(() => props.preview?.streaming || props.isStreaming)
const canAccept = computed(() => displayResult.value.trim().length > 0 && !isBusy.value)

const cardStyle = computed(() => {
  if (!coords.value) return { display: 'none' }
  return {
    top: `${coords.value.top}px`,
    left: `${coords.value.left}px`,
    width: `${coords.value.width}px`,
  }
})

watch(
  () => [props.preview?.id, props.preview?.anchor.to, displayResult.value] as const,
  () => updatePosition(),
  { immediate: true },
)

watch(
  () => props.editor,
  (ed, _, onCleanup) => {
    if (!ed) return
    const scrollEl = ed.view.dom.closest('.zq-scrollbar__wrap') ?? window
    const onScroll = () => updatePosition()
    scrollEl.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    onCleanup(() => {
      scrollEl.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    })
  },
  { immediate: true },
)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="preview && coords"
      ref="rootRef"
      class="ai-inline-preview"
      :style="cardStyle"
    >
      <div class="ai-inline-preview__header">
        <div class="ai-inline-preview__header-main">
          <div class="ai-inline-preview__title">
            <Sparkles class="h-3.5 w-3.5" />
            <span>{{ actionLabel }}</span>
          </div>
          <div v-if="showCompare && !isBusy" class="ai-inline-preview__tabs">
            <button
              type="button"
              class="ai-inline-preview__tab"
              :class="{ 'is-active': preview.viewMode === 'diff' }"
              :disabled="!canShowDiff"
              @click="emit('setViewMode', 'diff')"
            >
              {{ t('ai.preview.viewDiff') }}
            </button>
            <button
              type="button"
              class="ai-inline-preview__tab"
              :class="{ 'is-active': preview.viewMode === 'split' }"
              @click="emit('setViewMode', 'split')"
            >
              {{ t('ai.preview.viewSplit') }}
            </button>
            <button
              v-if="showCompare"
              type="button"
              class="ai-inline-preview__toggle"
              @click="emit('toggleOriginal')"
            >
              {{ preview.showOriginal ? t('ai.preview.hideOriginal') : t('ai.preview.showOriginal') }}
            </button>
          </div>
        </div>
        <button
          type="button"
          class="ai-inline-preview__pin"
          :class="{ 'is-pinned': pinned }"
          :title="pinned ? t('ai.preview.unpin') : t('ai.preview.pin')"
          @click="togglePin"
        >
          <Pin class="h-3.5 w-3.5" />
        </button>
      </div>

      <div class="ai-inline-preview__body">
        <div
          v-if="showCompare && preview.showOriginal && preview.viewMode !== 'diff'"
          class="ai-inline-preview__original"
        >
          <div class="ai-inline-preview__label">{{ t('ai.preview.original') }}</div>
          <div v-if="originalHtml" class="ai-inline-preview__markdown" v-html="originalHtml" />
        </div>

        <div
          v-if="showCompare && preview.viewMode === 'diff' && canShowDiff"
          class="ai-inline-preview__diff ai-inline-preview__markdown"
          v-html="diffHtml"
        />

        <div v-else-if="preview.viewMode === 'split' && showCompare" class="ai-inline-preview__split">
          <div class="ai-inline-preview__split-col">
            <div class="ai-inline-preview__label">{{ t('ai.preview.original') }}</div>
            <div v-if="originalHtml" class="ai-inline-preview__markdown" v-html="originalHtml" />
          </div>
          <div class="ai-inline-preview__split-col">
            <div class="ai-inline-preview__label">
              {{ t('ai.preview.result') }}
              <span v-if="isBusy" class="ai-inline-preview__status">{{ t('ai.preview.generating') }}</span>
            </div>
            <div v-if="resultHtml" class="ai-inline-preview__markdown" v-html="resultHtml" />
            <div v-else-if="isBusy" class="ai-inline-preview__typing"><span /><span /><span /></div>
          </div>
        </div>

        <div v-else class="ai-inline-preview__result">
          <div class="ai-inline-preview__label">
            {{ t('ai.preview.result') }}
            <span v-if="isBusy" class="ai-inline-preview__status">{{ t('ai.preview.generating') }}</span>
          </div>
          <div v-if="resultHtml" class="ai-inline-preview__markdown" v-html="resultHtml" />
          <div v-else-if="isBusy" class="ai-inline-preview__typing"><span /><span /><span /></div>
        </div>
      </div>

      <div class="ai-inline-preview__footer">
        <ZqButton v-if="isBusy" variant="default" size="small" @click="emit('stop')">
          {{ t('ai.preview.stop') }}
        </ZqButton>
        <ZqButton variant="default" size="small" @click="emit('discard')">
          {{ t('ai.preview.discard') }}
        </ZqButton>
        <ZqButton variant="default" size="small" :disabled="isBusy" @click="emit('regenerate')">
          {{ t('ai.preview.regenerate') }}
        </ZqButton>
        <ZqButton
          variant="default"
          size="small"
          :disabled="isBusy"
          @click="emit('deepRewrite')"
        >
          {{ t('ai.preview.deepRewrite') }}
        </ZqButton>
        <ZqButton
          v-if="showCompare && preview.actionId !== 'continue'"
          variant="default"
          size="small"
          :disabled="!canAccept"
          @click="emit('accept', 'insertBelow')"
        >
          {{ t('ai.preview.insert') }}
        </ZqButton>
        <ZqButton
          variant="primary"
          size="small"
          :disabled="!canAccept"
          @click="emit('accept', preview.actionId === 'continue' ? 'insertAtCursor' : 'replace')"
        >
          {{ preview.actionId === 'continue' ? t('ai.preview.insert') : t('ai.preview.accept') }}
        </ZqButton>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ai-inline-preview {
  position: fixed;
  z-index: 1200;
  width: 400px;
  max-width: calc(100vw - 32px);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-editor);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.15);
  display: flex;
  flex-direction: column;
  max-height: min(420px, 60vh);
}

.ai-inline-preview__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--border-color);
}

.ai-inline-preview__header-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-inline-preview__pin {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ai-inline-preview__pin:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.ai-inline-preview__pin.is-pinned {
  color: var(--accent-color);
  background: color-mix(in srgb, var(--accent-color) 12%, transparent);
}

.ai-inline-preview__title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-color);
}

.ai-inline-preview__tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ai-inline-preview__tab,
.ai-inline-preview__toggle {
  padding: 3px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.ai-inline-preview__tab.is-active {
  background: color-mix(in srgb, var(--accent-color) 12%, transparent);
  color: var(--text-primary);
}

.ai-inline-preview__tab:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-inline-preview__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-inline-preview__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 4px;
}

.ai-inline-preview__status {
  margin-left: 6px;
  font-weight: 500;
  color: var(--accent-color);
}

.ai-inline-preview__text {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border-color);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-inline-preview__diff {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border-color);
}

.ai-inline-preview__diff :deep(.text-diff-add),
.ai-inline-preview__diff :deep(.text-diff-del) {
  display: block;
  padding: 6px 8px;
  border-radius: 6px;
  margin: 4px 0;
}

.ai-inline-preview__diff :deep(.text-diff-del) {
  text-decoration: line-through;
  color: color-mix(in srgb, #ef4444 75%, var(--text-primary));
  background: color-mix(in srgb, #ef4444 12%, transparent);
}

.ai-inline-preview__diff :deep(.text-diff-add) {
  color: color-mix(in srgb, #16a34a 80%, var(--text-primary));
  background: color-mix(in srgb, #22c55e 14%, transparent);
}

.ai-inline-preview__split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.ai-inline-preview__markdown {
  font-size: 12px;
  line-height: 1.65;
  word-break: break-word;
}

.ai-inline-preview__markdown :deep(> *:first-child) {
  margin-top: 0;
}

.ai-inline-preview__markdown :deep(> *:last-child) {
  margin-bottom: 0;
}

.ai-inline-preview__markdown :deep(p) {
  margin: 0.4em 0;
}

.ai-inline-preview__markdown :deep(h1),
.ai-inline-preview__markdown :deep(h2),
.ai-inline-preview__markdown :deep(h3),
.ai-inline-preview__markdown :deep(h4) {
  margin: 0.75em 0 0.35em;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-primary);
}

.ai-inline-preview__markdown :deep(h1) {
  font-size: 1.15em;
}

.ai-inline-preview__markdown :deep(h2) {
  font-size: 1.05em;
}

.ai-inline-preview__markdown :deep(h3),
.ai-inline-preview__markdown :deep(h4) {
  font-size: 1em;
}

.ai-inline-preview__markdown :deep(ul),
.ai-inline-preview__markdown :deep(ol) {
  margin: 0.4em 0;
  padding-left: 1.35em;
}

.ai-inline-preview__markdown :deep(li) {
  margin: 0.2em 0;
}

.ai-inline-preview__markdown :deep(li > p) {
  margin: 0;
}

.ai-inline-preview__markdown :deep(blockquote) {
  margin: 0.45em 0;
  padding: 0.15em 0 0.15em 0.75em;
  border-left: 3px solid color-mix(in srgb, var(--accent-color) 35%, var(--border-color));
  color: var(--text-secondary);
}

.ai-inline-preview__markdown :deep(code) {
  padding: 0.15em 0.35em;
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.92em;
  background: color-mix(in srgb, var(--text-primary) 6%, transparent);
}

.ai-inline-preview__markdown :deep(pre) {
  margin: 0.5em 0;
  padding: 8px 10px;
  border-radius: 8px;
  overflow-x: auto;
  background: color-mix(in srgb, var(--text-primary) 6%, var(--bg-editor));
  border: 1px solid var(--border-color);
}

.ai-inline-preview__markdown :deep(pre code) {
  padding: 0;
  background: transparent;
}

.ai-inline-preview__markdown :deep(a) {
  color: var(--accent-color);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.ai-inline-preview__markdown :deep(strong) {
  font-weight: 600;
}

.ai-inline-preview__markdown :deep(hr) {
  margin: 0.65em 0;
  border: none;
  border-top: 1px solid var(--border-color);
}

.ai-inline-preview__footer {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  justify-content: space-between;
  gap: 4px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--border-color);
}

.ai-inline-preview__footer :deep(.zq-button) {
  flex: 1 1 0;
  min-width: 0;
  padding: 0 6px;
  white-space: nowrap;
}

.ai-inline-preview__typing {
  display: inline-flex;
  gap: 4px;
  padding: 4px 0;
}

.ai-inline-preview__typing span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-secondary);
  animation: ai-inline-bounce 1.2s infinite ease-in-out;
}

.ai-inline-preview__typing span:nth-child(2) {
  animation-delay: 0.15s;
}

.ai-inline-preview__typing span:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes ai-inline-bounce {
  0%,
  80%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  40% {
    transform: translateY(-4px);
    opacity: 1;
  }
}

@media (max-width: 640px) {
  .ai-inline-preview__split {
    grid-template-columns: 1fr;
  }
}
</style>
