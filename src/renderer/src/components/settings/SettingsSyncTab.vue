<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ZqButton, ZqMessage } from '@/components/ui'
import { useSync } from '@/composables/useSync'
import type { SyncHistoryItem } from '../../../../shared/sync/types'

const { t } = useI18n()
const {
  isDesktopSyncAvailable,
  history,
  loadHistory,
  clearHistory,
  clearAuth,
  openDraftUrl,
  openSyncPanel,
} = useSync()

const loading = ref(false)

async function ensureHistory() {
  if (isDesktopSyncAvailable.value) {
    await loadHistory()
  }
}

onMounted(() => {
  void ensureHistory()
})

watch(isDesktopSyncAvailable, (ok) => {
  if (ok) void loadHistory()
})

async function onClearAuth() {
  loading.value = true
  try {
    await clearAuth()
    ZqMessage.success(t('sync.clearAuthDone'))
  } finally {
    loading.value = false
  }
}

async function onClearHistory() {
  loading.value = true
  try {
    await clearHistory()
    ZqMessage.success(t('sync.clearHistoryDone'))
  } finally {
    loading.value = false
  }
}

function formatTime(ts: number) {
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return String(ts)
  }
}

function statusLabel(item: SyncHistoryItem) {
  const ok = item.results.filter((r) => r.success).length
  return `${ok}/${item.platforms.length}`
}
</script>

<template>
  <div class="settings-sync">
    <h3 class="section-title">{{ t('sync.settingsTitle') }}</h3>
    <p class="hint">{{ t('sync.attribution') }}</p>

    <div v-if="!isDesktopSyncAvailable" class="desktop-only">
      {{ t('sync.desktopOnly') }}
    </div>

    <template v-else>
      <div class="actions">
        <ZqButton size="small" variant="primary" @click="openSyncPanel">{{ t('sync.title') }}</ZqButton>
        <ZqButton size="small" :disabled="loading" @click="onClearAuth">
          {{ t('sync.clearAuth') }}
        </ZqButton>
        <ZqButton size="small" :disabled="loading" @click="onClearHistory">
          {{ t('sync.clearHistory') }}
        </ZqButton>
      </div>

      <h4 class="sub-title">{{ t('sync.historyTitle') }}</h4>
      <div v-if="!history.length" class="empty">{{ t('sync.historyEmpty') }}</div>
      <ul v-else class="history">
        <li v-for="item in history.slice(0, 10)" :key="item.id">
          <div class="h-main">
            <span class="h-title">{{ item.title }}</span>
            <span class="h-stat">{{ statusLabel(item) }}</span>
          </div>
          <div class="h-sub">{{ formatTime(item.startTime) }}</div>
          <div class="h-results">
            <button
              v-for="r in item.results.filter((x) => x.success && x.postUrl)"
              :key="r.platform"
              type="button"
              class="link"
              @click="openDraftUrl(r.postUrl!)"
            >
              {{ r.platformName || r.platform }}
            </button>
          </div>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.settings-sync {
  max-width: 560px;
}
.section-title {
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 0.5rem;
}
.hint {
  font-size: 0.8rem;
  color: var(--zq-muted, #8e8e93);
  margin: 0 0 1rem;
  line-height: 1.5;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 1.25rem;
}
.sub-title {
  font-size: 0.875rem;
  margin: 0 0 0.5rem;
}
.empty {
  font-size: 0.8rem;
  color: var(--zq-muted, #8e8e93);
}
.history {
  list-style: none;
  padding: 0;
  margin: 0;
}
.history li {
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--zq-border, #e5e5ea);
}
.h-main {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.875rem;
}
.h-title {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.h-stat {
  color: var(--zq-muted, #8e8e93);
  flex-shrink: 0;
}
.h-sub {
  font-size: 0.75rem;
  color: var(--zq-muted, #8e8e93);
  margin-top: 0.15rem;
}
.h-results {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.35rem;
}
.link {
  border: none;
  background: none;
  color: var(--zq-accent, #007aff);
  cursor: pointer;
  font-size: 0.75rem;
  padding: 0;
}
.desktop-only {
  font-size: 0.875rem;
  color: var(--zq-muted, #8e8e93);
}
</style>
