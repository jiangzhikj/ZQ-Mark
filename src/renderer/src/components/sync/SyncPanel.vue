<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ZqButton, ZqMessage } from '@/components/ui'
import SyncPlatformItem from './SyncPlatformItem.vue'
import { useSync } from '@/composables/useSync'

const props = defineProps<{
  visible: boolean
}>()

const { t } = useI18n()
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
} = useSync()

const panelWidth = ref(300)
const isResizing = ref(false)
const MIN_WIDTH = 240
const MAX_WIDTH = 480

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

function startResize(e: MouseEvent) {
  e.preventDefault()
  isResizing.value = true
  const startX = e.clientX
  const startWidth = panelWidth.value

  function onMouseMove(ev: MouseEvent) {
    const delta = startX - ev.clientX
    panelWidth.value = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + delta))
  }

  function onMouseUp() {
    isResizing.value = false
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }

  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

async function handleSync() {
  try {
    const results = await runSync()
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
  } catch (e) {
    const msg = (e as Error).message
    if (msg === 'EDITOR_NOT_READY') {
      ZqMessage.error(t('sync.editorNotReady'))
    } else if (msg === 'NO_PLATFORMS') {
      ZqMessage.error(t('sync.noPlatforms'))
    } else if (msg === 'NO_AUTH_PLATFORMS') {
      ZqMessage.error(t('sync.noAuthPlatforms'))
    } else {
      ZqMessage.error(msg || t('sync.syncFailedAll'))
    }
  }
}

async function handleRetryFailed() {
  try {
    const results = await retryFailed()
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
  } catch (e) {
    const msg = (e as Error).message
    if (msg === 'EDITOR_NOT_READY') {
      ZqMessage.error(t('sync.editorNotReady'))
    } else if (msg === 'NO_PLATFORMS') {
      ZqMessage.error(t('sync.noPlatforms'))
    } else if (msg === 'NO_AUTH_PLATFORMS') {
      ZqMessage.error(t('sync.noAuthPlatforms'))
    } else {
      ZqMessage.error(msg || t('sync.syncFailedAll'))
    }
  }
}

async function handleCancel() {
  await cancelSync()
}
</script>

<template>
  <aside
    v-show="visible"
    class="sync-panel"
    :style="{ width: panelWidth + 'px' }"
  >
    <div
      class="resize-handle"
      :class="{ active: isResizing }"
      @mousedown="startResize"
    />

    <div class="sync-panel-top">
      <div class="sync-panel-header">
        <span class="sync-panel-title">{{ t('sync.title') }}</span>
      </div>

      <div v-if="isDesktopSyncAvailable" class="toolbar">
        <div class="toolbar-actions">
          <button
            type="button"
            class="link-btn"
            :disabled="authLoading || syncing"
            @click="selectAllAuthenticated"
          >
            {{
              allAuthenticatedSelected ? t('sync.deselectAll') : t('sync.selectLoggedIn')
            }}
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
    </div>

    <div v-if="!isDesktopSyncAvailable" class="sync-panel-body desktop-only">
      <p>{{ t('sync.desktopOnly') }}</p>
    </div>

    <template v-else>
      <div class="sync-panel-body">
        <div class="platform-list">
          <SyncPlatformItem
            v-for="p in platforms"
            :key="p.id"
            :platform="p"
            :selected="selectedIds.includes(p.id)"
            :auth-checking="authCheckingIds.has(p.id)"
            :progress="progressMap[p.id]"
            :result="resultByPlatform[p.id]"
            :disabled="syncing"
            @toggle="togglePlatform(p.id)"
            @login="loginPlatform(p.id)"
            @open-draft="openDraftUrl"
          />
        </div>
      </div>

      <footer class="sync-panel-footer">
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
  </aside>
</template>

<style scoped>
.sync-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-sidebar);
  overflow: hidden;
  position: relative;
  border-left: 1px solid var(--border-color);
}

.resize-handle {
  position: absolute;
  top: 0;
  left: -3px;
  width: 6px;
  height: 100%;
  cursor: col-resize;
  z-index: 20;
}

.resize-handle:hover,
.resize-handle.active {
  background: var(--accent-color);
  opacity: 0.3;
}

.sync-panel-top {
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-color);
  -webkit-app-region: drag;
}

.sync-panel-header {
  display: flex;
  align-items: center;
  padding: 8px 12px 2px;
  flex-shrink: 0;
}

.sync-panel-title {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-tertiary);
  pointer-events: none;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 4px 12px 8px;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
}

.hint {
  flex-shrink: 0;
  font-size: 0.75rem;
  color: var(--text-tertiary);
  white-space: nowrap;
}

.sync-panel-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.platform-list {
  overflow: auto;
  padding: 0.4rem;
  flex: 1;
  min-height: 120px;
}

.link-btn {
  border: none;
  background: none;
  color: var(--accent-color);
  cursor: pointer;
  font-size: 0.75rem;
  padding: 0;
}

.link-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sync-panel-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  padding: 0.65rem 0.75rem;
  border-top: 1px solid var(--border-color);
  flex-shrink: 0;
}

.desktop-only {
  padding: 1.5rem 0.75rem;
  text-align: center;
  font-size: 0.875rem;
  color: var(--text-secondary);
}
</style>
