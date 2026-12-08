<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Copy, Download, Settings, Share2 } from '@/components/icons'
import { ZqButton, ZqTabs, ZqTab, ZqMessage, ZqSelect } from '@/components/ui'
import StatusBar from '@/components/StatusBar.vue'
import AiSidePanel from './AiSidePanel.vue'
import AiWeixinDevicePreview from './AiWeixinDevicePreview.vue'
import AiWeixinSyncDialog from './AiWeixinSyncDialog.vue'
import { useAi } from '@/composables/useAi'
import { useSync } from '@/composables/useSync'
import type { SyncResult } from '../../../../shared/sync/types'
import {
  buildWeixinHtmlSrcdoc,
  materializeWeixinHtmlAssets,
} from '@/lib/weixin-html-preview'
import {
  WEIXIN_DEVICE_PRESETS,
  loadWeixinDeviceId,
  saveWeixinDeviceId,
} from '@/lib/weixin-device-presets'
import { renderChatMarkdown } from '@/lib/render-chat-markdown'

const props = withDefaults(
  defineProps<{
    hideSettings?: boolean
    childWindow?: boolean
  }>(),
  {
    hideSettings: false,
    childWindow: false,
  },
)

const emit = defineEmits<{
  openSettings: []
}>()

const { t } = useI18n()
const {
  weixinHtmlSession,
  isStreaming,
  updateWeixinHtmlContent,
} = useAi()
const {
  runSyncWithRawHtml,
  syncing,
  progressMap,
  cancelSync,
  openDraftUrl,
  openSyncPanel,
} = useSync()

const isMac = ref(true)
const isWeb = ref(false)
const showWinControls = computed(() => !isMac.value && !isWeb.value)

const tab = ref<'preview' | 'source'>('preview')
const deviceId = ref(loadWeixinDeviceId())
const syncError = ref<string | null>(null)
const syncBusy = ref(false)
const syncDialogVisible = ref(false)
const syncDialogResult = ref<SyncResult | null>(null)
const syncDialogError = ref<string | null>(null)

const weixinSyncProgress = computed(() => progressMap.value.weixin ?? null)
const previewBodyHtml = ref('')
const materializing = ref(false)
const sourceDraft = ref('')
/** Source tab: highlighted markdown view by default; textarea only while editing. */
const sourceEditing = ref(false)
const sourceMdRef = ref<HTMLElement | null>(null)
const downloadBusy = ref(false)
let materializeSeq = 0
let materializeTimer: ReturnType<typeof setTimeout> | null = null

const sourceMarkdownHtml = computed(() => {
  const body = sourceDraft.value.replace(/\s+$/, '')
  if (!body.trim()) return ''
  return renderChatMarkdown(`\`\`\`html\n${body}\n\`\`\``)
})

function syncSourceCodeBlock(): void {
  const root = sourceMdRef.value
  if (!root) return
  root.querySelectorAll<HTMLElement>('.ai-code-block').forEach((block) => {
    block.setAttribute('data-collapsed', 'false')
    const toggle = block.querySelector<HTMLButtonElement>('[data-ai-code-toggle]')
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'true')
      toggle.hidden = true
    }
    const copyBtn = block.querySelector<HTMLButtonElement>('[data-ai-code-copy]')
    if (copyBtn) {
      copyBtn.hidden = false
      copyBtn.textContent = t('ai.panel.copyCode')
      copyBtn.setAttribute('aria-label', t('ai.panel.copyCode'))
      copyBtn.title = t('ai.panel.copyCode')
    }
  })
}

async function onSourceCodeCopy(): Promise<void> {
  // Prefer live draft (includes unsaved edits while viewing); fall back to session
  const text =
    sourceDraft.value.replace(/\s+$/, '') ||
    weixinHtmlSession.value?.html?.trim() ||
    ''
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    ZqMessage.success(t('ai.weixinHtml.copied'))
  } catch {
    ZqMessage.error(t('ai.weixinHtml.copyFailed'))
  }
}

function onSourceMdPointerDown(event: PointerEvent): void {
  const target = event.target as HTMLElement | null
  const copyBtn = target?.closest?.('[data-ai-code-copy]') as HTMLButtonElement | null
  if (!copyBtn) return
  event.preventDefault()
  event.stopPropagation()
  void onSourceCodeCopy()
}

watch(
  () => [tab.value, sourceEditing.value, sourceMarkdownHtml.value] as const,
  async ([nextTab, editing]) => {
    if (nextTab !== 'source') {
      sourceEditing.value = false
      return
    }
    if (editing) return
    await nextTick()
    syncSourceCodeBlock()
  },
)

const deviceOptions = computed(() =>
  WEIXIN_DEVICE_PRESETS.map((d) => ({
    value: d.id,
    label: t(`ai.weixinHtml.devices.${d.labelKey}`),
  })),
)

function onDeviceChange(id: string) {
  deviceId.value = id
  saveWeixinDeviceId(id)
}

const srcdoc = computed(() => buildWeixinHtmlSrcdoc(previewBodyHtml.value))

const statusStats = computed(() => {
  const html = weixinHtmlSession.value?.html || ''
  const lines = html ? html.split(/\r\n|\r|\n/).length : 0
  const characters = html.length
  const words = html.trim() ? html.trim().split(/\s+/).length : 0
  return { characters, lines, words }
})

const sessionErrorText = computed(() => {
  const err = weixinHtmlSession.value?.error
  if (!err) return ''
  if (err === 'Empty result') return t('ai.weixinHtml.emptyResult')
  if (err === 'Truncated') return t('ai.weixinHtml.truncatedWarning')
  if (err === 'Patch failed') return t('ai.weixinHtml.patchFailed')
  if (err === 'Patch partial') return t('ai.weixinHtml.patchPartial')
  if (err === 'Cancelled') return t('ai.errors.cancelled')
  if (err === 'AI not configured' || err === 'API key not configured') {
    return t('ai.errors.notConfigured')
  }
  if (err === 'Busy') return t('ai.errors.busy')
  if (err === 'Document too long') return t('ai.errors.docTooLong')
  if (err === 'No content') return t('ai.errors.noContent')
  if (err.startsWith('HTTP') || err.includes('fetch')) return t('ai.errors.network')
  return err
})

const showGenerating = computed(() => {
  const session = weixinHtmlSession.value
  // Keep phone preview visible while assets rematerialize
  if (previewBodyHtml.value.trim()) return false
  if (materializing.value) return true
  // Initial chat-driven generate: show placeholder while waiting for first HTML
  return !!session?.streaming && !session.html.trim()
})

const showEmptyPreview = computed(
  () =>
    !!weixinHtmlSession.value &&
    !showGenerating.value &&
    !sessionErrorText.value &&
    !previewBodyHtml.value,
)

const showDevicePreview = computed(
  () =>
    tab.value === 'preview' &&
    !showGenerating.value &&
    !showEmptyPreview.value &&
    !(sessionErrorText.value && !previewBodyHtml.value),
)

const canSync = computed(() => {
  const s = weixinHtmlSession.value
  return (
    !!s &&
    !s.streaming &&
    !materializing.value &&
    !!s.html.trim() &&
    !syncBusy.value &&
    !syncing.value
  )
})

async function openSyncPanelFromContext(): Promise<void> {
  if (props.childWindow) {
    const ok = await window.electron?.ai?.weixinHtml?.openSyncWindow?.()
    if (!ok) ZqMessage.warning(t('sync.editorNotReady'))
    return
  }
  void openSyncPanel()
}

watch(
  () =>
    [
      weixinHtmlSession.value?.id,
      weixinHtmlSession.value?.streaming,
      weixinHtmlSession.value?.html,
    ] as const,
  async ([id, streaming, html]) => {
    if (!id) {
      previewBodyHtml.value = ''
      sourceDraft.value = ''
      return
    }

    const body = (html || '').trim()
    // Always mirror session HTML into the source editor (no manual "apply" for AI output)
    sourceDraft.value = body
    if (!body) {
      previewBodyHtml.value = ''
      return
    }

    // Show HTML immediately; materialize local-asset/file → data: in the background.
    // Sandboxed srcdoc cannot load custom protocols; DOMPurify may also strip them.
    previewBodyHtml.value = body

    if (materializeTimer) {
      clearTimeout(materializeTimer)
      materializeTimer = null
    }

    // Bump immediately so any in-flight materialize is discarded.
    const seq = ++materializeSeq
    const docPath = weixinHtmlSession.value?.docPath ?? null
    const sourceMarkdown = weixinHtmlSession.value?.sourceMarkdown ?? null

    const runMaterialize = async () => {
      if (!streaming) materializing.value = true
      try {
        const matured = await materializeWeixinHtmlAssets(
          body,
          docPath,
          undefined,
          sourceMarkdown,
        )
        if (seq !== materializeSeq) return
        previewBodyHtml.value = matured
      } catch {
        if (seq !== materializeSeq) return
        if (!streaming) previewBodyHtml.value = body
      } finally {
        if (seq === materializeSeq && !streaming) materializing.value = false
      }
    }

    // Debounce while streaming to avoid resolving assets on every token; settle immediately when done.
    if (streaming) {
      materializeTimer = setTimeout(() => {
        materializeTimer = null
        void runMaterialize()
      }, 320)
      return
    }
    void runMaterialize()
  },
  { immediate: true },
)

function currentHtmlForExport(): string {
  // Source tab / editing: prefer visible draft (includes in-progress edits before Apply)
  if (tab.value === 'source' || sourceEditing.value) {
    return sourceDraft.value.trim() || weixinHtmlSession.value?.html?.trim() || ''
  }
  return weixinHtmlSession.value?.html?.trim() || sourceDraft.value.trim() || ''
}

function suggestedHtmlFileName(title?: string): string {
  const raw = (title || 'weixin-article').trim() || 'weixin-article'
  let base = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/\.+$/g, '')
    .slice(0, 80)
  // Windows reserved device names (CON, PRN, …) cannot be bare file names
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(base)) {
    base = `weixin-${base}`
  }
  const safe = base || 'weixin-article'
  return /\.html?$/i.test(safe) ? safe : `${safe}.html`
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Wrap body fragment so the downloaded file opens cleanly in a browser. */
function buildStandaloneHtmlDocument(bodyHtml: string, title?: string): string {
  const trimmed = bodyHtml.trim()
  if (/^\s*(?:<!DOCTYPE\s+html|<html[\s>])/i.test(trimmed)) return trimmed
  const fallbackTitle = t('editor.untitled')
  const docTitle = escapeHtmlText((title || fallbackTitle).trim() || fallbackTitle)
  const htmlLang = escapeHtmlText(
    (document.documentElement.lang || 'zh-CN').trim() || 'zh-CN',
  )
  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${docTitle}</title>
</head>
<body>
${trimmed}
</body>
</html>
`
}

function triggerBlobDownload(buffer: ArrayBuffer, fileName: string): void {
  const blob = new Blob([buffer], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Delay revoke so the browser can start the download
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

async function onCopy() {
  const html = currentHtmlForExport()
  if (!html) return
  try {
    await navigator.clipboard.writeText(html)
    ZqMessage.success(t('ai.weixinHtml.copied'))
  } catch {
    ZqMessage.error(t('ai.weixinHtml.copyFailed'))
  }
}

async function onDownloadHtml() {
  const body = currentHtmlForExport()
  if (
    !body ||
    downloadBusy.value ||
    isStreaming.value ||
    weixinHtmlSession.value?.streaming
  ) {
    return
  }

  downloadBusy.value = true
  try {
    const session = weixinHtmlSession.value
    const title = session?.title
    const fileName = suggestedHtmlFileName(title)

    // Inline local-asset / relative images so the file is portable offline
    let exportBody = body
    try {
      exportBody = await materializeWeixinHtmlAssets(
        body,
        session?.docPath ?? null,
        undefined,
        session?.sourceMarkdown ?? null,
      )
    } catch {
      /* keep raw body if asset resolve fails */
    }

    // Bail if a new stream started while assets were resolving
    if (isStreaming.value || weixinHtmlSession.value?.streaming) return

    const content = buildStandaloneHtmlDocument(exportBody || body, title)
    const bytes = new TextEncoder().encode(content)
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer

    if (typeof window.electron?.saveArrayBufferAs === 'function') {
      const saved = await window.electron.saveArrayBufferAs(buffer, fileName)
      if (saved) {
        ZqMessage.success(t('ai.weixinHtml.downloaded'))
      }
      // null → user cancelled the save dialog; no error toast
      return
    }

    triggerBlobDownload(buffer, fileName)
    ZqMessage.success(t('ai.weixinHtml.downloaded'))
  } catch {
    ZqMessage.error(t('ai.weixinHtml.downloadFailed'))
  } finally {
    downloadBusy.value = false
  }
}

function onEditSource() {
  sourceEditing.value = true
}

function onCancelEditSource() {
  sourceDraft.value = weixinHtmlSession.value?.html?.trim() || sourceDraft.value
  sourceEditing.value = false
}

function onApplySource() {
  updateWeixinHtmlContent(sourceDraft.value)
  sourceEditing.value = false
  tab.value = 'preview'
  ZqMessage.success(t('ai.weixinHtml.sourceApplied'))
}

function closeSyncDialog() {
  if (syncBusy.value || syncing.value) return
  syncDialogVisible.value = false
  syncDialogResult.value = null
  syncDialogError.value = null
}

async function onCancelSync() {
  if (!syncBusy.value && !syncing.value) return
  await cancelSync()
}

async function onSync() {
  const session = weixinHtmlSession.value
  if (!session || session.streaming || materializing.value || syncBusy.value || syncing.value) {
    return
  }

  // Prefer visible source draft (same as copy/download) so unsaved edits sync too
  const html = currentHtmlForExport()
  if (!html) return

  if (html !== (session.html?.trim() || '')) {
    updateWeixinHtmlContent(html)
    sourceEditing.value = false
  }

  syncError.value = null
  syncDialogError.value = null
  syncDialogResult.value = null
  syncBusy.value = true
  syncDialogVisible.value = true
  try {
    const results = await runSyncWithRawHtml({
      html,
      title: session.title,
      fileName: session.fileName,
      docPath: session.docPath ?? null,
      platformIds: ['weixin'],
    })
    const weixin = results.find((r) => r.platform === 'weixin') || null
    syncDialogResult.value = weixin
    if (weixin?.success) {
      // Keep dialog open for progress summary; draft can be opened from footer
    } else if (!weixin || weixin.error === 'Cancelled' || results.length === 0) {
      syncDialogError.value = t('sync.cancelled')
    } else {
      const err = weixin.error || t('ai.weixinHtml.syncFailed')
      syncError.value = err === 'Cancelled' ? t('sync.cancelled') : err
      syncDialogError.value = syncError.value
    }
  } catch (e: any) {
    const msg = e?.message || String(e)
    if (msg === 'DESKTOP_ONLY') {
      syncError.value = t('ai.weixinHtml.syncDesktopOnly')
      syncDialogError.value = syncError.value
      // No point keeping an empty progress dialog for an unavailable feature
      syncDialogVisible.value = false
      ZqMessage.warning(syncError.value)
    } else if (msg === 'SYNC_BUSY') {
      syncError.value = t('ai.errors.busy')
      syncDialogError.value = syncError.value
      syncDialogVisible.value = false
      ZqMessage.warning(syncError.value)
    } else if (msg === 'NO_AUTH_PLATFORMS' || msg === 'NO_PLATFORMS') {
      syncError.value = t('ai.weixinHtml.needLogin')
      syncDialogError.value = syncError.value
      syncDialogVisible.value = false
      ZqMessage.warning(syncError.value)
      void openSyncPanelFromContext()
    } else if (msg === 'EDITOR_NOT_READY') {
      syncError.value = t('sync.editorNotReady')
      syncDialogError.value = syncError.value
    } else if (msg === 'EMPTY_HTML') {
      syncError.value = t('ai.weixinHtml.emptyResult')
      syncDialogError.value = syncError.value
    } else if ((e as Error)?.name === 'AbortError' || msg === 'Cancelled') {
      syncDialogError.value = t('sync.cancelled')
    } else {
      syncError.value = msg
      syncDialogError.value = msg
    }
  } finally {
    syncBusy.value = false
  }
}

onMounted(async () => {
  const platform = await window.electron.getPlatform()
  isMac.value = platform === 'darwin'
  isWeb.value = platform === 'web'
})

defineExpose({
  resetPreview() {
    if (materializeTimer) {
      clearTimeout(materializeTimer)
      materializeTimer = null
    }
    materializeSeq += 1
    materializing.value = false
    previewBodyHtml.value = ''
    sourceDraft.value = ''
    syncError.value = null
    syncDialogVisible.value = false
    syncDialogResult.value = null
    syncDialogError.value = null
    tab.value = 'preview'
  },
})
</script>

<template>
  <!-- Row layout: left column (titlebar + preview + status) | full-height AI dock -->
  <div class="ai-weixin-ws">
    <div class="ai-weixin-ws__main">
      <header class="weixin-titlebar" :class="{ 'weixin-titlebar--win': !isMac }">
        <div v-if="isMac" class="weixin-titlebar__mac-space" />

        <div class="weixin-titlebar__content">
          <ZqTabs v-model="tab" size="small" class="weixin-titlebar__tabs">
            <ZqTab value="preview" :label="t('ai.weixinHtml.tabPreview')" />
            <ZqTab value="source" :label="t('ai.weixinHtml.tabSource')" />
          </ZqTabs>

          <div
            v-if="tab === 'preview'"
            class="weixin-titlebar__device"
            :title="t('ai.weixinHtml.deviceLabel')"
          >
            <ZqSelect
              :model-value="deviceId"
              :options="deviceOptions"
              :allow-custom="false"
              :placeholder="t('ai.weixinHtml.deviceLabel')"
              @update:model-value="onDeviceChange"
            />
          </div>

          <div class="weixin-titlebar__drag" />

          <div class="weixin-titlebar__actions">
            <template v-if="tab === 'source'">
              <ZqButton
                v-if="!sourceEditing"
                variant="default"
                size="small"
                :disabled="!sourceDraft.trim() || isStreaming || !!weixinHtmlSession?.streaming"
                @click="onEditSource"
              >
                {{ t('ai.weixinHtml.editSource') }}
              </ZqButton>
              <template v-else>
                <ZqButton
                  variant="default"
                  size="small"
                  :disabled="isStreaming || !!weixinHtmlSession?.streaming"
                  @click="onCancelEditSource"
                >
                  {{ t('dialog.cancel') }}
                </ZqButton>
                <ZqButton
                  variant="default"
                  size="small"
                  :disabled="!sourceDraft.trim() || isStreaming || !!weixinHtmlSession?.streaming"
                  @click="onApplySource"
                >
                  {{ t('ai.weixinHtml.applySource') }}
                </ZqButton>
              </template>
            </template>
            <button
              type="button"
              class="weixin-titlebar__icon-btn"
              :title="t('ai.weixinHtml.copy')"
              :disabled="
                !(sourceDraft.trim() || weixinHtmlSession?.html?.trim()) ||
                isStreaming ||
                !!weixinHtmlSession?.streaming
              "
              @click="onCopy"
            >
              <Copy :size="16" :stroke-width="1.4" />
            </button>
            <button
              type="button"
              class="weixin-titlebar__icon-btn"
              :title="t('ai.weixinHtml.download')"
              :disabled="
                downloadBusy ||
                !(sourceDraft.trim() || weixinHtmlSession?.html?.trim()) ||
                isStreaming ||
                !!weixinHtmlSession?.streaming
              "
              @click="onDownloadHtml"
            >
              <Download :size="16" :stroke-width="1.4" />
            </button>
            <button
              type="button"
              class="weixin-titlebar__icon-btn weixin-titlebar__icon-btn--accent"
              :title="syncBusy || syncing ? t('ai.weixinHtml.syncing') : t('ai.weixinHtml.sync')"
              :disabled="!canSync"
              @click="onSync"
            >
              <Share2 :size="16" :stroke-width="1.4" />
            </button>
            <button
              v-if="!hideSettings"
              type="button"
              class="weixin-titlebar__icon-btn"
              :title="t('settings.aiTab')"
              @click="emit('openSettings')"
            >
              <Settings :size="16" :stroke-width="1.4" />
            </button>
          </div>
        </div>
      </header>

      <div class="ai-weixin-ws__stage">
        <div v-if="showGenerating && tab === 'preview'" class="ai-weixin-ws__placeholder">
          {{
            materializing && !weixinHtmlSession?.streaming
              ? t('ai.weixinHtml.preparing')
              : t('ai.weixinHtml.generating')
          }}
        </div>
        <div
          v-else-if="sessionErrorText && tab === 'preview' && !previewBodyHtml"
          class="ai-weixin-ws__placeholder"
        >
          {{ sessionErrorText }}
        </div>
        <div v-else-if="showEmptyPreview && tab === 'preview'" class="ai-weixin-ws__placeholder">
          {{ t('ai.weixinHtml.emptyPreview') }}
        </div>
        <AiWeixinDevicePreview
          v-show="showDevicePreview"
          :active="showDevicePreview"
          :device-id="deviceId"
          :srcdoc="srcdoc"
        />
        <div
          v-show="tab === 'source' && !sourceEditing"
          ref="sourceMdRef"
          class="ai-weixin-ws__source-md"
          v-html="sourceMarkdownHtml"
          @pointerdown="onSourceMdPointerDown"
        />
        <textarea
          v-show="tab === 'source' && sourceEditing"
          v-model="sourceDraft"
          class="ai-weixin-ws__source"
          spellcheck="false"
          :disabled="!!weixinHtmlSession?.streaming"
        />
      </div>
      <p v-if="syncError" class="ai-weixin-ws__error">{{ syncError }}</p>

      <StatusBar
        :characters="statusStats.characters"
        :lines="statusStats.lines"
        :words="statusStats.words"
        :is-modified="false"
      />
    </div>

    <div class="ai-weixin-ws__ai">
      <AiSidePanel
        mode="weixin-html"
        hide-editor-tools
        editor-actions-disabled
        :show-window-controls="showWinControls"
        @open-settings="emit('openSettings')"
      />
    </div>

    <AiWeixinSyncDialog
      :visible="syncDialogVisible"
      :syncing="syncBusy || syncing"
      :progress="weixinSyncProgress"
      :result="syncDialogResult"
      :error-message="syncDialogError"
      @close="closeSyncDialog"
      @cancel="onCancelSync"
      @open-draft="openDraftUrl"
    />
  </div>
</template>

<style scoped>
.ai-weixin-ws {
  flex: 1;
  min-height: 0;
  min-width: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: row;
  align-items: stretch;
  overflow: hidden;
}

.ai-weixin-ws__main {
  flex: 1 1 0;
  min-width: 280px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-editor);
}

.ai-weixin-ws__ai {
  flex: 0 0 auto;
  align-self: stretch;
  min-width: 0;
  min-height: 0;
  display: flex;
}

.weixin-titlebar {
  height: var(--titlebar-height);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  -webkit-app-region: drag;
  user-select: none;
  backdrop-filter: blur(20px);
  flex-shrink: 0;
  position: relative;
  z-index: 6; /* above preview stage so device ZqSelect dropdown is clickable */
}

.weixin-titlebar--win {
  /* No [_□X] here on Win — they live on the AI dock far-right */
  padding: 0 12px 0 8px;
}

.weixin-titlebar__mac-space {
  width: 68px;
  flex-shrink: 0;
}

.weixin-titlebar__content {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.weixin-titlebar__tabs {
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.weixin-titlebar__device {
  width: 168px;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.weixin-titlebar__device :deep(.zq-select__control) {
  height: 28px;
  border-radius: 7px;
  background: var(--bg-hover);
}

.weixin-titlebar__device :deep(.zq-select__input) {
  padding-left: 8px;
  font-size: 12px;
}

.weixin-titlebar__device :deep(.zq-select__trigger) {
  width: 28px;
}

.weixin-titlebar__device :deep(.zq-select__dropdown) {
  z-index: 40;
}

.weixin-titlebar__drag {
  flex: 1;
  min-width: 24px;
  align-self: stretch;
}

.weixin-titlebar__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.weixin-titlebar__icon-btn {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.12s, color 0.12s, opacity 0.12s;
}

.weixin-titlebar__icon-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.weixin-titlebar__icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.weixin-titlebar__icon-btn--accent {
  color: var(--accent-color);
}

.weixin-titlebar__icon-btn--accent:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent-color) 12%, transparent);
  color: var(--accent-color);
}

.ai-weixin-ws__stage {
  flex: 1;
  min-height: 0;
  position: relative;
  background: color-mix(in srgb, var(--bg-sidebar) 70%, var(--bg-editor));
}

.ai-weixin-ws__placeholder {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 13px;
  background: color-mix(in srgb, var(--bg-sidebar) 70%, var(--bg-editor));
}

.ai-weixin-ws__source-md {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: auto;
  padding: 16px 20px 24px;
  background: var(--bg-editor);
  -webkit-app-region: no-drag;
}

.ai-weixin-ws__source-md :deep(.ai-code-block) {
  --ai-code-font-size: 13px;
  --ai-code-line-height: 1.65;
  margin: 0;
  min-height: 100%;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--text-primary) 4%, var(--bg-editor));
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__toolbar) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--text-primary) 4%, transparent);
  position: sticky;
  top: 0;
  z-index: 2;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__lang) {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: lowercase;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__actions) {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__toggle) {
  display: none !important;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__copy) {
  margin: 0;
  padding: 2px 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-sidebar);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.4;
  cursor: pointer;
  user-select: none;
  -webkit-app-region: no-drag;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__copy:hover) {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent-color) 40%, var(--border-color));
}

.ai-weixin-ws__source-md :deep(.ai-code-block__pre) {
  margin: 0;
  padding: 14px 16px 20px;
  max-height: none !important;
  flex: 1;
  overflow: auto;
  white-space: pre;
  word-break: normal;
  overflow-wrap: normal;
  background: transparent;
}

.ai-weixin-ws__source-md :deep(.ai-code-block__pre code) {
  font-family: 'SF Mono', 'Fira Code', 'JetBrains Mono', 'Menlo', 'Consolas', monospace;
  font-size: var(--ai-code-font-size);
  line-height: var(--ai-code-line-height);
  color: var(--text-primary);
  background: transparent;
}

.ai-weixin-ws__source-md :deep(.hljs-comment),
.ai-weixin-ws__source-md :deep(.hljs-quote) {
  color: color-mix(in srgb, var(--text-secondary) 85%, #8c8c8c);
  font-style: italic;
}

.ai-weixin-ws__source-md :deep(.hljs-keyword),
.ai-weixin-ws__source-md :deep(.hljs-selector-tag),
.ai-weixin-ws__source-md :deep(.hljs-type) {
  color: #0033b3;
}

.ai-weixin-ws__source-md :deep(.hljs-string),
.ai-weixin-ws__source-md :deep(.hljs-template-variable),
.ai-weixin-ws__source-md :deep(.hljs-addition) {
  color: #067d17;
}

.ai-weixin-ws__source-md :deep(.hljs-number),
.ai-weixin-ws__source-md :deep(.hljs-literal),
.ai-weixin-ws__source-md :deep(.hljs-variable),
.ai-weixin-ws__source-md :deep(.hljs-attr),
.ai-weixin-ws__source-md :deep(.hljs-attribute) {
  color: #1750eb;
}

.ai-weixin-ws__source-md :deep(.hljs-title),
.ai-weixin-ws__source-md :deep(.hljs-section),
.ai-weixin-ws__source-md :deep(.hljs-name),
.ai-weixin-ws__source-md :deep(.hljs-selector-id),
.ai-weixin-ws__source-md :deep(.hljs-selector-class),
.ai-weixin-ws__source-md :deep(.hljs-built_in) {
  color: #00627a;
}

.ai-weixin-ws__source-md :deep(.hljs-tag) {
  color: color-mix(in srgb, var(--text-primary) 70%, #00627a);
}

:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-keyword),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-selector-tag),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-type) {
  color: #cc7832;
}

:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-string),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-template-variable) {
  color: #6a8759;
}

:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-number),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-literal),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-attr),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-attribute) {
  color: #6897bb;
}

:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-name),
:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-built_in) {
  color: #bbb529;
}

:global(html[data-theme='dark']) .ai-weixin-ws__source-md :deep(.hljs-tag) {
  color: #e8bf6a;
}

.ai-weixin-ws__source {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  border: none;
  resize: none;
  padding: 24px 48px;
  background: var(--bg-editor);
  color: var(--text-primary);
  font-family: 'SF Mono', 'Fira Code', 'JetBrains Mono', 'Menlo', 'Consolas', monospace;
  font-size: 14px;
  line-height: 1.7;
  outline: none;
}

.ai-weixin-ws__error {
  margin: 0;
  padding: 8px 12px;
  font-size: 12px;
  color: #b91c1c;
  background: color-mix(in srgb, #ef4444 8%, transparent);
  border-top: 1px solid color-mix(in srgb, #ef4444 25%, var(--border-color));
  flex-shrink: 0;
}

@media (max-width: 900px) {
  .ai-weixin-ws {
    flex-direction: column;
  }
}
</style>
