<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  buildManagedModelLabel,
  resolveActiveAiConfig,
} from '../../../../shared/ai/models'
import { RotateCcw, Settings, Sparkles, ArrowLeft, Minus, Square, SquareStack, X } from '@/components/icons'
import { ZqButton, ZqMessage, ZqScrollbar } from '@/components/ui'
import AiChatThread from './AiChatThread.vue'
import AiChatInput from './AiChatInput.vue'
import { useAi } from '@/composables/useAi'
import type { AiChatAttachment } from '../../../../shared/ai/types'

const props = withDefaults(
  defineProps<{
    /** `sidebar` = editor dock panel; `embedded` = reuse inside another window/panel */
    variant?: 'sidebar' | 'embedded'
    /** Chat backend: document assistant, or WeChat HTML style refinement. */
    mode?: 'editor' | 'weixin-html'
    /** Fill parent height and drop the floating card look */
    fill?: boolean
    /** Editor-only entry points (full doc polish / WeChat layout) */
    hideEditorTools?: boolean
    hideSettings?: boolean
    /** Disable editor insert/replace actions (no editor in this context) */
    editorActionsDisabled?: boolean
    /**
     * Win/Linux: host frameless window controls at the top-right of this dock
     * (when the left titlebar no longer spans the full window).
     */
    showWindowControls?: boolean
  }>(),
  {
    variant: 'sidebar',
    mode: 'editor',
    fill: false,
    hideEditorTools: false,
    hideSettings: false,
    editorActionsDisabled: false,
    showWindowControls: false,
  },
)

const emit = defineEmits<{
  openSettings: []
  fullDocPolish: []
}>()

const isMaximized = ref(false)
let cleanupMaximize: (() => void) | null = null

function onMinimize() {
  window.electron.windowMinimize()
}

function onMaximizeToggle() {
  window.electron.windowMaximizeToggle()
}

function onCloseWindow() {
  window.electron.windowClose()
}

const isEmbedded = computed(() => props.variant === 'embedded' || props.fill)
const isWeixinMode = computed(() => props.mode === 'weixin-html')

/** Unified view of whichever chat backend this panel is driving. */
const visibleMessages = computed(() =>
  isWeixinMode.value ? weixinHtmlChatMessages.value : chatMessages.value,
)

const canAttach = computed(() => !isWeixinMode.value && !props.editorActionsDisabled)

const weixinStyleSuggestions = computed(() => [
  t('ai.weixinHtml.suggestions.formal'),
  t('ai.weixinHtml.suggestions.spacing'),
  t('ai.weixinHtml.suggestions.accent'),
  t('ai.weixinHtml.suggestions.mobile'),
])

/** Placeholder for the WeChat mode; undefined lets AiChatInput fall back. */
const composerPlaceholder = computed(() =>
  isWeixinMode.value ? t('ai.weixinHtml.chatPlaceholder') : undefined,
)

function sendMessage(
  text: string,
  attachments: AiChatAttachment[],
  done: (ok: boolean) => void,
) {
  if (isWeixinMode.value) {
    void sendWeixinHtmlChatMessage(text).then((ok) => {
      if (!ok && error.value) {
        const code = error.value
        error.value = null
        if (code === 'Busy') ZqMessage.warning(t('ai.errors.busy'))
        else if (code === 'Document too long') ZqMessage.warning(t('ai.errors.docTooLong'))
        else if (code === 'No content') ZqMessage.warning(t('ai.errors.noContent'))
        else if (code === 'AI not configured') ZqMessage.warning(t('ai.errors.notConfigured'))
        else ZqMessage.warning(code || t('ai.errors.generic'))
      } else if (ok && weixinHtmlSession.value?.error === 'Truncated') {
        ZqMessage.warning(t('ai.weixinHtml.truncatedWarning'))
      } else if (ok && weixinHtmlSession.value?.error === 'Patch failed') {
        ZqMessage.warning(t('ai.weixinHtml.patchFailed'))
      } else if (ok && weixinHtmlSession.value?.error === 'Patch partial') {
        ZqMessage.warning(t('ai.weixinHtml.patchPartial'))
      }
      done(ok)
    })
    return
  }
  void onSendChat(text, attachments, done)
}

function onNewChatForMode() {
  if (isWeixinMode.value) {
    clearWeixinHtmlChat()
    return
  }
  onNewChat()
}

function onSuggestForMode(text: string) {
  if (isWeixinMode.value) {
    void sendWeixinHtmlChatMessage(text)
    return
  }
  onSuggest(text)
}

const { t } = useI18n()
const {
  aiSettings,
  isAiReady,
  isActiveModelVisionCapable,
  isStreaming,
  error,
  chatMessages,
  includeDocContext,
  panelWidth,
  panelMode,
  rewriteSeed,
  setPanelWidth,
  setPanelMode,
  clearRewriteSeed,
  sendChatMessage,
  cancelAiStream,
  clearChat,
  applyToEditor,
  buildEditorContext,
  refreshAiState,
  switchActiveModel,
  showInlinePreviewResult,
  isAiSessionBusy,
  isFullDocPolishActive,
  inlinePreview,
  weixinHtmlChatMessages,
  weixinHtmlSession,
  sendWeixinHtmlChatMessage,
  clearWeixinHtmlChat,
} = useAi()

const hasEditorSelection = computed(() => buildEditorContext().hasSelection)

const rewriteSelectionText = computed(
  () =>
    rewriteSeed.value?.selectedText?.trim() ||
    buildEditorContext().selectedText?.trim() ||
    '',
)

const rewriteSuggestions = computed(() => [
  t('ai.rewrite.suggestions.formal'),
  t('ai.rewrite.suggestions.concise'),
  t('ai.rewrite.suggestions.casual'),
  t('ai.rewrite.suggestions.fixGrammar'),
])

const managedModels = computed(() => aiSettings.value.aiManagedModels ?? [])

const activeConfig = computed(() => resolveActiveAiConfig(aiSettings.value))

const modelLabel = computed(() => {
  const entry = managedModels.value.find((m) => m.id === aiSettings.value.aiDefaultModelId)
  if (entry) {
    const provider = aiSettings.value.aiProviders?.find((p) => p.id === entry.providerId)
    return buildManagedModelLabel(
      entry,
      provider,
      provider ? t(`settings.aiPresets.${provider.providerPreset}`) : undefined,
    )
  }
  return activeConfig.value?.model || '—'
})

const providerLabel = computed(() => {
  const config = activeConfig.value
  if (!config) return '—'
  const provider = aiSettings.value.aiProviders?.find((p) => p.id === config.providerProfileId)
  return provider?.name ?? t(`settings.aiPresets.${config.providerPreset}`)
})

const showModelSwitcher = computed(() => managedModels.value.length > 1)
/** WeChat HTML mode has no editor selection rewrite flow. */
const activePanelMode = computed(() => (isWeixinMode.value ? 'chat' : panelMode.value))
/** Embedded weixin layout may hide the switcher when the host chrome already shows it. */
const showHeaderModelSwitcher = computed(
  () => showModelSwitcher.value && !(isWeixinMode.value && isEmbedded.value),
)
const showHeaderModelMeta = computed(
  () => isAiReady.value && !showHeaderModelSwitcher.value && !(isWeixinMode.value && isEmbedded.value),
)

const errorMessage = computed(() => {
  if (!error.value) return ''
  // User-initiated stop is not an error state for the panel banner.
  if (error.value === 'Cancelled') return ''
  if (error.value === 'Busy') return t('ai.errors.busy')
  if (error.value === 'AI not configured') return t('ai.errors.notConfigured')
  return error.value
})

const resizing = ref(false)

function ensureCanApplyFromChat(): boolean {
  if (props.editorActionsDisabled) {
    ZqMessage.warning(t('ai.errors.busy'))
    return false
  }
  if (isFullDocPolishActive()) {
    ZqMessage.warning(t('ai.errors.busy'))
    return false
  }
  if (inlinePreview.value && inlinePreview.value.mode !== 'sidebar-bridge') {
    ZqMessage.warning(t('ai.errors.busy'))
    return false
  }
  return true
}

function managedModelOptionLabel(entry: (typeof managedModels.value)[number]): string {
  const provider = aiSettings.value.aiProviders?.find((p) => p.id === entry.providerId)
  return buildManagedModelLabel(
    entry,
    provider,
    provider ? t(`settings.aiPresets.${provider.providerPreset}`) : undefined,
  )
}

async function onSwitchModel(id: string) {
  if (!id || id === aiSettings.value.aiDefaultModelId) return
  await switchActiveModel(id)
}

const RESIZE_ROOT_CLASS = 'is-ai-panel-resizing'

function onResizeStart(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
  resizing.value = true
  const startX = e.clientX
  const startWidth = panelWidth.value

  // Prevent iframe / Electron drag-region from eating mousemove during resize.
  document.documentElement.classList.add(RESIZE_ROOT_CLASS)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'

  function onMove(ev: MouseEvent) {
    ev.preventDefault()
    const delta = startX - ev.clientX
    setPanelWidth(startWidth + delta)
  }

  function onUp() {
    resizing.value = false
    document.documentElement.classList.remove(RESIZE_ROOT_CLASS)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    window.removeEventListener('blur', onUp)
  }

  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
  window.addEventListener('blur', onUp)
}

function handleInsert(content: string) {
  if (!ensureCanApplyFromChat()) return
  applyToEditor(content, 'insertAtCursor')
}

function handleInsertBelow(content: string) {
  if (!ensureCanApplyFromChat()) return
  const ctx = buildEditorContext()
  applyToEditor(content, ctx.hasSelection ? 'insertBelow' : 'insertAtCursor', ctx)
}

function handleReplace(content: string) {
  if (!ensureCanApplyFromChat()) return
  const ctx = buildEditorContext()
  applyToEditor(content, ctx.hasSelection ? 'replace' : 'insertAtCursor', ctx)
}

function handlePreview(content: string) {
  if (!ensureCanApplyFromChat()) return
  const ctx = buildEditorContext()
  if (!ctx.hasSelection) {
    handleInsert(content)
    return
  }
  showInlinePreviewResult('rewrite', ctx.selectedText, content)
}

async function onSendChat(
  text: string,
  attachments: AiChatAttachment[] = [],
  done: (success: boolean) => void = () => {},
) {
  const ok = await sendChatMessage(text, attachments)
  if (!ok && error.value) {
    const code = error.value
    error.value = null
    if (code === 'Busy') ZqMessage.warning(t('ai.errors.busy'))
    else if (code === 'AI not configured') ZqMessage.warning(t('ai.errors.notConfigured'))
    else if (code === 'Vision model required') ZqMessage.warning(t('ai.errors.visionRequired'))
    else if (code === 'Invalid attachment') ZqMessage.warning(t('ai.errors.attachmentReadFailed'))
    else ZqMessage.error(code)
  }
  done(ok)
}

async function onRewriteSend(
  text: string,
  _attachments: AiChatAttachment[] = [],
  done: (success: boolean) => void = () => {},
) {
  const seed = rewriteSeed.value?.selectedText ?? buildEditorContext().selectedText
  const prompt = seed.trim()
    ? `${t('ai.rewrite.instruction')}\n\n${t('ai.rewrite.selection')}:\n---\n${seed}\n---\n\n${t('ai.rewrite.userNote')}:\n${text}`
    : text
  panelMode.value = 'chat'
  clearRewriteSeed()
  await onSendChat(prompt, [], done)
}

function onIncludeContextToggle() {
  const next = !includeDocContext.value
  includeDocContext.value = next
  if (window.electron?.setSettings) {
    void window.electron.setSettings({ aiIncludeDocContext: next })
  }
}

function onNewChat() {
  if (isStreaming.value) cancelAiStream()
  clearChat()
}

function onSuggest(text: string) {
  void onSendChat(text)
}

onMounted(async () => {
  if (isWeixinMode.value) {
    setPanelMode('chat')
    clearRewriteSeed()
  }
  if (props.showWindowControls) {
    isMaximized.value = await window.electron.windowIsMaximized()
    cleanupMaximize = window.electron.onMaximizeChange((val) => {
      isMaximized.value = val
    })
  }
  void refreshAiState()
})

onUnmounted(() => {
  cleanupMaximize?.()
  document.documentElement.classList.remove(RESIZE_ROOT_CLASS)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
})
</script>

<template>
  <aside
    class="ai-side-panel"
    :class="{
      'ai-side-panel--embedded': isEmbedded,
      'ai-side-panel--with-win-controls': showWindowControls,
    }"
    :style="isEmbedded ? undefined : { width: `${panelWidth}px` }"
  >
    <div
      v-if="!isEmbedded"
      class="ai-side-panel__resize"
      :class="{ active: resizing }"
      @mousedown="onResizeStart"
    />
    <!-- Full-window shield so iframe / titlebar drag-region cannot steal the drag -->
    <Teleport to="body">
      <div v-if="resizing" class="ai-side-panel__resize-overlay" />
    </Teleport>

    <!-- Win/Linux: keep [_ □ X] at the absolute top-right of the window -->
    <div v-if="showWindowControls" class="ai-side-panel__win-chrome">
      <div class="window-controls">
        <button class="win-btn win-btn--minimize" type="button" :title="t('titlebar.minimize')" @click="onMinimize">
          <Minus :size="10" :stroke-width="1.2" />
        </button>
        <button class="win-btn win-btn--maximize" type="button" :title="t('titlebar.maximize')" @click="onMaximizeToggle">
          <Square v-if="!isMaximized" :size="10" :stroke-width="1.2" />
          <SquareStack v-else :size="10" :stroke-width="1.1" />
        </button>
        <button class="win-btn win-btn--close" type="button" :title="t('titlebar.close')" @click="onCloseWindow">
          <X :size="10" :stroke-width="1.2" />
        </button>
      </div>
    </div>

    <header class="ai-side-panel__header">
      <div class="ai-side-panel__brand">
        <div class="ai-side-panel__brand-icon">
          <Sparkles :size="15" />
        </div>
        <div class="ai-side-panel__brand-text">
          <span class="ai-side-panel__title">
            {{
              activePanelMode === 'rewrite'
                ? t('ai.rewrite.title')
                : isWeixinMode
                  ? t('ai.weixinHtml.title')
                  : t('ai.panel.title')
            }}
          </span>
          <select
            v-if="isAiReady && showHeaderModelSwitcher"
            class="ai-side-panel__model-select"
            :value="aiSettings.aiDefaultModelId"
            :title="t('ai.panel.switchModel')"
            @change="onSwitchModel(($event.target as HTMLSelectElement).value)"
          >
            <option
              v-for="entry in managedModels"
              :key="entry.id"
              :value="entry.id"
            >
              {{ managedModelOptionLabel(entry) }}
            </option>
          </select>
          <span v-else-if="showHeaderModelMeta" class="ai-side-panel__meta">
            {{ providerLabel }} · {{ modelLabel }}
          </span>
        </div>
      </div>

      <div class="ai-side-panel__header-actions">
        <button
          v-if="isAiReady && activePanelMode !== 'rewrite'"
          type="button"
          class="ai-side-panel__icon-btn"
          :title="t('ai.panel.newChat')"
          :disabled="visibleMessages.length === 0 && !isStreaming"
          @click="onNewChatForMode"
        >
          <RotateCcw :size="15" />
        </button>
        <button
          v-if="!hideEditorTools && isAiReady && activePanelMode !== 'rewrite'"
          type="button"
          class="ai-side-panel__icon-btn"
          :title="t('ai.fullDoc.title')"
          :disabled="isAiSessionBusy()"
          @click="emit('fullDocPolish')"
        >
          <span class="ai-side-panel__full-doc-label">{{ t('ai.fullDoc.short') }}</span>
        </button>
        <button
          v-if="isAiReady && activePanelMode === 'rewrite'"
          type="button"
          class="ai-side-panel__icon-btn"
          :title="t('ai.rewrite.backToChat')"
          @click="setPanelMode('chat'); clearRewriteSeed()"
        >
          <ArrowLeft :size="15" />
        </button>
        <button
          v-if="!hideSettings"
          type="button"
          class="ai-side-panel__icon-btn"
          :title="t('settings.aiTab')"
          @click="emit('openSettings')"
        >
          <Settings :size="15" />
        </button>
      </div>
    </header>

    <div v-if="!isAiReady" class="ai-side-panel__notice">
      <div class="ai-side-panel__notice-icon">
        <Sparkles :size="20" />
      </div>
      <p>{{ t('ai.panel.notConfigured') }}</p>
      <ZqButton size="small" @click="emit('openSettings')">
        {{ t('ai.panel.openSettings') }}
      </ZqButton>
    </div>

    <template v-else>
      <div v-if="activePanelMode === 'rewrite'" class="ai-side-panel__rewrite">
        <div class="ai-side-panel__rewrite-scroll">
          <section class="ai-side-panel__rewrite-section">
            <p class="ai-side-panel__rewrite-label">{{ t('ai.rewrite.selection') }}</p>
            <div
              class="ai-side-panel__rewrite-quote"
              :class="{ 'is-empty': !rewriteSelectionText }"
            >
              {{ rewriteSelectionText || t('ai.rewrite.noSelection') }}
            </div>
          </section>
          <section class="ai-side-panel__rewrite-section">
            <p class="ai-side-panel__rewrite-label">{{ t('ai.rewrite.quickActions') }}</p>
            <div class="ai-side-panel__rewrite-suggestions">
              <button
                v-for="item in rewriteSuggestions"
                :key="item"
                type="button"
                class="ai-side-panel__rewrite-suggestion"
                :disabled="!isAiReady || isStreaming"
                @click="onRewriteSend(item)"
              >
                {{ item }}
              </button>
            </div>
          </section>
        </div>
        <AiChatInput
          class="ai-side-panel__rewrite-composer"
          :disabled="!isAiReady"
          :streaming="isStreaming"
          :include-doc-context="includeDocContext"
          :has-selection="false"
          :show-context="false"
          :show-attach="false"
          @send="onRewriteSend"
          @stop="cancelAiStream"
          @toggle-context="onIncludeContextToggle"
        />
      </div>

      <template v-else>
      <div v-if="errorMessage" class="ai-side-panel__error">{{ errorMessage }}</div>

      <ZqScrollbar class="ai-side-panel__thread-wrap">
        <AiChatThread
          :messages="visibleMessages"
          :has-selection="hasEditorSelection && !editorActionsDisabled"
          :hide-editor-actions="editorActionsDisabled || isWeixinMode"
          :suggestions="isWeixinMode ? weixinStyleSuggestions : undefined"
          :welcome-title="isWeixinMode ? t('ai.weixinHtml.chatWelcome') : undefined"
          :welcome-desc="isWeixinMode ? t('ai.weixinHtml.chatWelcomeDesc') : undefined"
          @suggest="onSuggestForMode"
          @insert="handleInsert"
          @insert-below="handleInsertBelow"
          @replace="handleReplace"
          @preview="handlePreview"
        />
      </ZqScrollbar>

      <AiChatInput
        :disabled="!isAiReady || (isWeixinMode && !weixinHtmlSession)"
        :streaming="isStreaming || (isWeixinMode && !!weixinHtmlSession?.streaming)"
        :include-doc-context="includeDocContext"
        :has-selection="hasEditorSelection && !isWeixinMode"
        :show-context="!isWeixinMode"
        :show-attach="canAttach"
        :vision-enabled="isActiveModelVisionCapable"
        :placeholder="composerPlaceholder"
        :rows="isWeixinMode ? 2 : 1"
        @send="sendMessage"
        @stop="cancelAiStream"
        @toggle-context="onIncludeContextToggle"
      />
      </template>
    </template>
  </aside>
</template>

<style scoped>
.ai-side-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  align-self: stretch;
  /* Prefer stretch over height:100% so a mistaken column parent cannot crush siblings */
  height: auto;
  min-height: 0;
  margin: 0;
  border-radius: 0;
  border: none;
  background: var(--bg-sidebar);
  overflow: hidden;
}

.ai-side-panel--embedded {
  width: 100%;
}

.ai-side-panel__win-chrome {
  height: var(--titlebar-height);
  display: flex;
  align-items: stretch;
  justify-content: flex-end;
  flex-shrink: 0;
  -webkit-app-region: drag;
  user-select: none;
}

.ai-side-panel__win-chrome .window-controls {
  display: flex;
  align-items: stretch;
  height: 100%;
  -webkit-app-region: no-drag;
}

.ai-side-panel__win-chrome .win-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.ai-side-panel__win-chrome .win-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.ai-side-panel__win-chrome .win-btn--close:hover {
  background: #e81123;
  color: #ffffff;
}

.ai-side-panel__resize {
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: col-resize;
  z-index: 5;
  -webkit-app-region: no-drag;
}

.ai-side-panel__resize:hover,
.ai-side-panel__resize.active {
  background: var(--accent-color);
  opacity: 0.35;
}

.ai-side-panel__resize-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  cursor: col-resize;
  -webkit-app-region: no-drag;
  user-select: none;
}

.ai-side-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--titlebar-height);
  padding: 12px 12px 14px 14px;
  box-sizing: border-box;
  background: transparent;
}

.ai-side-panel__brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ai-side-panel__brand-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--accent-color) 12%, transparent);
  color: var(--accent-color);
  flex-shrink: 0;
}

.ai-side-panel__brand-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ai-side-panel__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.2;
}

.ai-side-panel__meta {
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-side-panel__model-select {
  margin-top: 2px;
  max-width: 100%;
  width: 100%;
  padding: 2px 4px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
  outline: none;
}

.ai-side-panel__model-select:hover,
.ai-side-panel__model-select:focus {
  border-color: var(--border-color);
  background: var(--bg-hover);
  color: var(--text-primary);
}

.ai-side-panel__header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.ai-side-panel__icon-btn {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.ai-side-panel__icon-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.ai-side-panel__icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ai-side-panel__full-doc-label {
  font-size: 10px;
  padding: 0 2px;
}

.ai-side-panel__rewrite {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.ai-side-panel__rewrite-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px 12px 4px;
}

.ai-side-panel__rewrite-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-side-panel__rewrite-section + .ai-side-panel__rewrite-section {
  margin-top: 14px;
}

.ai-side-panel__rewrite-label {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
}

.ai-side-panel__rewrite-quote {
  margin: 0;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--bg-editor);
  box-shadow: 0 1px 8px color-mix(in srgb, var(--text-primary) 6%, transparent);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
  max-height: min(240px, 40vh);
  overflow: auto;
}

.ai-side-panel__rewrite-quote.is-empty {
  color: var(--text-secondary);
  font-style: italic;
}

.ai-side-panel__rewrite-suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ai-side-panel__rewrite-suggestion {
  padding: 7px 12px;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-primary) 5%, var(--bg-editor));
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.3;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.ai-side-panel__rewrite-suggestion:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent-color) 12%, var(--bg-editor));
  color: var(--accent-color);
}

.ai-side-panel__rewrite-suggestion:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-side-panel__rewrite-composer {
  flex-shrink: 0;
  margin-top: auto;
}

.ai-side-panel__notice {
  flex: 1;
  padding: 32px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
}

.ai-side-panel__notice-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--accent-color) 10%, transparent);
  color: var(--accent-color);
}

.ai-side-panel__error {
  margin: 8px 12px 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, #ef4444 35%, var(--border-color));
  background: color-mix(in srgb, #ef4444 8%, transparent);
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.5;
}

.ai-side-panel__thread-wrap {
  flex: 1;
  min-height: 0;
}
</style>
