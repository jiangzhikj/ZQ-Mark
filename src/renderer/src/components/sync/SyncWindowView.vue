<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useTheme } from '@/composables/useTheme'
import { useI18n } from 'vue-i18n'
import { Minus, Square, SquareStack, X } from '@/components/icons'
import { ZqButton, ZqMessage } from '@/components/ui'
import SyncPlatformItem from './SyncPlatformItem.vue'
import { useSync } from '@/composables/useSync'

const { t } = useI18n()
const { setThemeMode } = useTheme()
const {
  platforms,
  selectedIds,
  syncing,
  progressMap,
  lastResults,
  authLoading,
  authCheckingIds,
  isDesktopSyncAvailable,
  refreshPlatforms,
  togglePlatform,
  selectAllAuthenticated,
  areAllAuthenticatedSelected,
  loginPlatform,
  runSync,
  cancelSync,
  openDraftUrl,
  retryFailed,
  initSyncWindow,
} = useSync()

const isMac = ref(true)
const isWeb = ref(false)
const isMaximized = ref(false)
let cleanupMaximize: (() => void) | null = null

const availableCount = computed(
  () => platforms.value.filter((p) => !p.comingSoon).length,
)
const selectedCount = computed(() => selectedIds.value.length)
const failedCount = computed(
  () => lastResults.value.filter((r) => !r.success && r.error !== 'Cancelled').length,
)
const authenticatedSelectedCount = computed(
  () =>
    selectedIds.value.filter((id) => {
      const p = platforms.value.find((x) => x.id === id)
      return p && !p.comingSoon && p.isAuthenticated
    }).length,
)

const resultByPlatform = computed(() => {
  const map: Record<string, (typeof lastResults.value)[number]> = {}
  for (const r of lastResults.value) {
    map[r.platform] = r
  }
  return map
})

const allAuthenticatedSelected = computed(() => areAllAuthenticatedSelected())

function showSyncResultMessage(results: typeof lastResults.value) {
  if (results.length === 0) {
    ZqMessage.info(t('sync.cancelled'))
    return
  }
  const ok = results.filter((r) => r.success).length
  const total = results.length
  if (ok === total && total > 0) {
    ZqMessage.success(t('sync.syncSuccessAll', { count: ok }))
  } else if (ok > 0) {
    ZqMessage.info(t('sync.syncPartial', { ok, total }))
  } else if (results.every((r) => r.error === 'Cancelled')) {
    ZqMessage.info(t('sync.cancelled'))
  } else {
    ZqMessage.error(t('sync.syncFailedAll'))
  }
}

function handleSyncError(e: unknown) {
  const msg = (e as Error).message
  if (msg === 'EDITOR_NOT_READY' || msg === 'PARENT_CLOSED') {
    ZqMessage.error(t('sync.editorNotReady'))
  } else if (msg === 'NO_PLATFORMS') {
    ZqMessage.error(t('sync.noPlatforms'))
  } else if (msg === 'NO_AUTH_PLATFORMS') {
    ZqMessage.error(t('sync.noAuthPlatforms'))
  } else {
    ZqMessage.error(msg || t('sync.syncFailedAll'))
  }
}

async function handleSync() {
  try {
    const results = await runSync()
    showSyncResultMessage(results)
  } catch (e) {
    handleSyncError(e)
  }
}

async function handleRetryFailed() {
  try {
    const results = await retryFailed()
    showSyncResultMessage(results)
  } catch (e) {
    handleSyncError(e)
  }
}

async function handleCancel() {
  await cancelSync()
}

function onMinimize() {
  window.electron.windowMinimize()
}

function onMaximizeToggle() {
  window.electron.windowMaximizeToggle()
}

function onClose() {
  window.electron.windowClose()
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

  try {
    const settings = await window.electron.getSettings()
    if (settings.theme) {
      setThemeMode(settings.theme)
    }
  } catch {
    /* ignore */
  }

  await initSyncWindow()
})

onUnmounted(() => {
  cleanupMaximize?.()
})
</script>

<template>
  <div class="sync-window">
    <header class="sync-window-header" :class="{ 'sync-window-header--mac': isMac }">
      <span class="sync-window-title">{{ t('sync.title') }}</span>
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

    <div v-if="isDesktopSyncAvailable" class="toolbar">
      <div class="toolbar-actions">
        <button
          type="button"
          class="link-btn"
          :disabled="authLoading || syncing"
          @click="selectAllAuthenticated"
        >
          {{ allAuthenticatedSelected ? t('sync.deselectAll') : t('sync.selectLoggedIn') }}
        </button>
        <button
          type="button"
          class="link-btn"
          :disabled="authLoading || syncing"
          @click="refreshPlatforms(true)"
        >
          {{ authLoading ? t('sync.refreshing') : t('sync.refreshAuth') }}
        </button>
      </div>
      <span class="hint">
        {{ t('sync.selectedCount', { selected: selectedCount, total: availableCount }) }}
      </span>
    </div>

    <div v-if="!isDesktopSyncAvailable" class="sync-window-body desktop-only">
      <p>{{ t('sync.desktopOnly') }}</p>
    </div>

    <template v-else>
      <div class="sync-window-body">
        <div class="platform-grid">
          <SyncPlatformItem
            v-for="p in platforms"
            :key="p.id"
            :platform="p"
            :selected="selectedIds.includes(p.id)"
            :auth-checking="authCheckingIds.has(p.id)"
            :progress="progressMap[p.id]"
            :result="resultByPlatform[p.id]"
            :disabled="syncing"
            grid
            @toggle="togglePlatform(p.id)"
            @login="loginPlatform(p.id)"
            @open-draft="openDraftUrl"
          />
        </div>
      </div>

      <footer class="sync-window-footer">
        <ZqButton v-if="syncing" size="small" @click="handleCancel">
          {{ t('sync.cancelSync') }}
        </ZqButton>
        <ZqButton
          v-if="!syncing && failedCount > 0"
          size="small"
          @click="handleRetryFailed"
        >
          {{ t('sync.retryFailed') }}
        </ZqButton>
        <ZqButton
          size="small"
          variant="primary"
          :disabled="syncing || authenticatedSelectedCount === 0"
          @click="handleSync"
        >
          {{ syncing ? t('sync.syncing') : t('sync.startSync') }}
        </ZqButton>
      </footer>
    </template>
  </div>
</template>

<style scoped>
.sync-window {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--bg-primary);
  color: var(--text-primary);
  overflow: hidden;
}

.sync-window-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  padding: 8px 12px;
  -webkit-app-region: drag;
}

.sync-window-header--mac {
  padding-left: 78px;
}

.sync-window-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  pointer-events: none;
}

.window-controls {
  display: flex;
  align-items: stretch;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.win-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.win-btn:hover {
  background: color-mix(in srgb, var(--text-primary) 8%, transparent);
}

.win-btn--close:hover {
  background: #e81123;
  color: #fff;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 10px 16px;
  flex-shrink: 0;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
  min-width: 0;
}

.hint {
  flex-shrink: 0;
  font-size: 0.75rem;
  color: var(--text-tertiary);
  white-space: nowrap;
}

.sync-window-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.platform-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  padding: 12px 16px;
}

.link-btn {
  border: none;
  background: none;
  color: var(--accent-color);
  cursor: pointer;
  font-size: 0.8125rem;
  padding: 0;
}

.link-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sync-window-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  padding: 0.75rem 16px;
  border-top: 1px solid var(--border-color);
  flex-shrink: 0;
}

.desktop-only {
  padding: 2rem 1rem;
  text-align: center;
  font-size: 0.875rem;
  color: var(--text-secondary);
}
</style>
