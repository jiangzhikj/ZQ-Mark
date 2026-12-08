<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTheme } from '@/composables/useTheme'
import { Minus, Square, SquareStack, X } from '@/components/icons'
import { ZqButton, ZqMessage } from '@/components/ui'
import AiWeixinHtmlWorkspace from './AiWeixinHtmlWorkspace.vue'
import { useAi } from '@/composables/useAi'

const { t } = useI18n()
const { setThemeMode } = useTheme()
const {
  isAiReady,
  refreshAiState,
  syncAiSettingsFromApp,
  prepareWeixinHtmlSession,
  cancelWeixinHtmlSession,
  setWeixinHtmlWorkspaceOpen,
} = useAi()

const parentWindowId = Number(new URLSearchParams(window.location.search).get('parentWindowId')) || 0

const isMac = ref(true)
const isWeb = ref(false)
const isMaximized = ref(false)
const bootError = ref('')
const booting = ref(false)
const ready = ref(false)
let cleanupMaximize: (() => void) | null = null
let cleanupSettings: (() => void) | null = null

async function syncAiFromSettings(): Promise<void> {
  const settings = await window.electron.getSettings()
  syncAiSettingsFromApp(settings)
  if (
    settings.uiThemeMode === 'system' ||
    settings.uiThemeMode === 'light' ||
    settings.uiThemeMode === 'dark'
  ) {
    setThemeMode(settings.uiThemeMode)
  }
  await refreshAiState()
}

async function openAiSettings() {
  const ok = await window.electron?.ai?.weixinHtml?.openAiSettings?.()
  if (!ok) ZqMessage.warning(t('ai.panel.notConfigured'))
}

function mapAiErrorMessage(message: string): string {
  if (message === 'AI not configured' || message === 'API key not configured') {
    return t('ai.errors.notConfigured')
  }
  if (message === 'Busy') return t('ai.errors.busy')
  if (message === 'Document too long') return t('ai.errors.docTooLong')
  if (message === 'No content') return t('ai.errors.noContent')
  if (message === 'PARENT_CLOSED' || message === 'EDITOR_NOT_READY') {
    return t('sync.editorNotReady')
  }
  return message || t('ai.errors.generic')
}

function onMinimize() {
  window.electron.windowMinimize()
}

function onMaximizeToggle() {
  window.electron.windowMaximizeToggle()
}

function onClose() {
  cancelWeixinHtmlSession()
  window.electron.windowClose()
}

async function bootFromParent() {
  bootError.value = ''
  ready.value = false
  booting.value = true
  cancelWeixinHtmlSession()
  try {
    await syncAiFromSettings()

    if (!isAiReady.value) {
      bootError.value = t('ai.errors.notConfigured')
      return
    }

    if (!parentWindowId) {
      bootError.value = t('sync.editorNotReady')
      return
    }

    const alive = await window.electron.ai.weixinHtml.isParentAlive(parentWindowId)
    if (!alive) {
      bootError.value = t('sync.editorNotReady')
      return
    }

    const ctx = await window.electron.ai.weixinHtml.requestContext(parentWindowId)
    if (!ctx?.markdown?.trim()) {
      bootError.value = t('ai.errors.noContent')
      return
    }

    prepareWeixinHtmlSession({
      markdown: ctx.markdown,
      fileName: ctx.fileName || 'untitled',
      docPath: ctx.docPath ?? null,
    })
    ready.value = true
  } catch (e: any) {
    cancelWeixinHtmlSession()
    bootError.value = mapAiErrorMessage(e?.message || '')
    ZqMessage.error(bootError.value)
  } finally {
    booting.value = false
  }
}

onMounted(async () => {
  const platform = await window.electron.getPlatform()
  isMac.value = platform === 'darwin'
  isWeb.value = platform === 'web'

  if (!isMac.value && !isWeb.value) {
    isMaximized.value = await window.electron.windowIsMaximized()
    cleanupMaximize = window.electron.onMaximizeChange((val) => {
      isMaximized.value = val
    })
  }

  cleanupSettings = window.electron.onSettingsChanged(() => {
    void syncAiFromSettings()
  })
  window.addEventListener('focus', onWindowFocus)
  await bootFromParent()
})

function onWindowFocus() {
  void syncAiFromSettings()
}

onUnmounted(() => {
  cleanupMaximize?.()
  cleanupSettings?.()
  window.removeEventListener('focus', onWindowFocus)
  cancelWeixinHtmlSession()
  setWeixinHtmlWorkspaceOpen(false)
})
</script>

<template>
  <div class="weixin-html-window">
    <!-- Empty titlebar chrome while booting / on error (workspace owns the filled titlebar) -->
    <header
      v-if="!ready"
      class="weixin-titlebar"
      :class="{ 'weixin-titlebar--win': !isMac }"
    >
      <div v-if="isMac" class="weixin-titlebar__mac-space" />
      <div class="weixin-titlebar__spacer" />
      <div v-if="!isMac && !isWeb" class="window-controls">
        <button class="win-btn win-btn--minimize" :title="t('titlebar.minimize')" @click="onMinimize">
          <Minus :size="10" :stroke-width="1.2" />
        </button>
        <button class="win-btn win-btn--maximize" :title="t('titlebar.maximize')" @click="onMaximizeToggle">
          <Square v-if="!isMaximized" :size="10" :stroke-width="1.2" />
          <SquareStack v-else :size="10" :stroke-width="1.1" />
        </button>
        <button class="win-btn win-btn--close" :title="t('titlebar.close')" @click="onClose">
          <X :size="10" :stroke-width="1.2" />
        </button>
      </div>
    </header>

    <div v-if="bootError" class="weixin-html-window__boot-error">
      <p>{{ bootError }}</p>
      <ZqButton
        v-if="bootError === t('ai.errors.notConfigured')"
        size="small"
        variant="primary"
        @click="openAiSettings"
      >
        {{ t('ai.panel.openSettings') }}
      </ZqButton>
      <ZqButton v-else size="small" @click="bootFromParent">
        {{ t('ai.weixinHtml.regenerate') }}
      </ZqButton>
    </div>
    <div v-else-if="!ready" class="weixin-html-window__boot-error">
      <p>{{ booting ? t('ai.weixinHtml.preparing') : t('ai.errors.generic') }}</p>
    </div>
    <AiWeixinHtmlWorkspace
      v-else
      class="weixin-html-window__workspace"
      child-window
      @open-settings="openAiSettings"
    />
  </div>
</template>

<style scoped>
.weixin-html-window {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-editor);
  color: var(--text-primary);
}

.weixin-titlebar {
  height: var(--titlebar-height);
  display: flex;
  align-items: center;
  padding: 0 12px;
  -webkit-app-region: drag;
  user-select: none;
  backdrop-filter: blur(20px);
  flex-shrink: 0;
}

.weixin-titlebar--win {
  padding: 0 0 0 4px;
}

.weixin-titlebar__mac-space {
  width: 68px;
  flex-shrink: 0;
}

.weixin-titlebar__spacer {
  flex: 1;
}

/* Only size the host — Workspace root owns row layout (preview | AI).
   Do NOT set flex-direction here; it would override .ai-weixin-ws and
   crush the preview column (AI height:100% in a column flex). */
.weixin-html-window__workspace {
  flex: 1;
  min-height: 0;
  min-width: 0;
}

.weixin-html-window__boot-error {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 13px;
  padding: 24px;
  text-align: center;
  background: var(--bg-editor);
}

.window-controls {
  display: flex;
  align-items: stretch;
  height: 100%;
  -webkit-app-region: no-drag;
}

.win-btn {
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

.win-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.win-btn--close:hover {
  background: #e81123;
  color: #ffffff;
}
</style>
