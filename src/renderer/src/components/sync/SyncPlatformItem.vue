<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertCircle, Info } from '@/components/icons'
import type {
  SyncDetailProgress,
  SyncPlatformInfo,
  SyncResult,
} from '../../../../shared/sync/types'

const props = defineProps<{
  platform: SyncPlatformInfo
  selected: boolean
  authChecking?: boolean
  progress?: SyncDetailProgress
  result?: SyncResult
  disabled?: boolean
  /** Grid layout in sync window */
  grid?: boolean
}>()

const emit = defineEmits<{
  toggle: []
  login: []
  openDraft: [url: string]
}>()

const { t } = useI18n()
const detailOpen = ref(false)

function onItemClick() {
  if (props.disabled || props.platform.comingSoon) return
  emit('toggle')
}

const SHORT_LEN = 18

function shorten(text: string, max = SHORT_LEN): string {
  const s = text.trim()
  if (s.length <= max) return s
  return `${s.slice(0, max)}…`
}

/** Only show live progress while sync is still running for this platform */
const isActiveProgress = computed(() => {
  const stage = props.progress?.stage
  return stage === 'starting' || stage === 'uploading_images' || stage === 'saving'
})

const progressLabel = computed(() => {
  const p = props.progress
  if (!p || !isActiveProgress.value) return ''
  if (p.stage === 'uploading_images' && p.imageProgress) {
    return t('sync.uploadingImages', p.imageProgress)
  }
  if (p.stage === 'starting') return t('sync.starting')
  if (p.stage === 'saving') return t('sync.saving')
  return ''
})

const resultSummary = computed(() => {
  // Prefer progressive progress.result while sync is still running overall
  const r = props.result || props.progress?.result
  if (!r || isActiveProgress.value) return null
  if (r.success) {
    const detail = r.message || ''
    return {
      ok: true as const,
      text: r.draftOnly ? t('sync.savedDraft') : t('sync.published'),
      detail,
      showDetailIcon: detail.length > 0,
      postUrl: r.postUrl || '',
    }
  }
  if (r.error === 'Cancelled') {
    return {
      ok: false as const,
      text: t('sync.cancelled'),
      detail: '',
      showDetailIcon: false,
      postUrl: '',
    }
  }
  const full = r.error || t('sync.failed')
  return {
    ok: false as const,
    text: shorten(full),
    detail: full,
    showDetailIcon: true,
    postUrl: '',
  }
})

function closeDetail() {
  detailOpen.value = false
  document.removeEventListener('click', onOutsideClick, true)
}

function onOutsideClick() {
  closeDetail()
}

function onDetailClick(e: MouseEvent) {
  e.stopPropagation()
  e.preventDefault()
  if (detailOpen.value) {
    closeDetail()
    return
  }
  detailOpen.value = true
  window.setTimeout(() => {
    document.addEventListener('click', onOutsideClick, true)
  }, 0)
}

onBeforeUnmount(() => {
  document.removeEventListener('click', onOutsideClick, true)
})
</script>

<template>
  <div
    class="sync-platform-item"
    :class="{
      selected,
      'coming-soon': platform.comingSoon,
      authenticated: platform.isAuthenticated,
      disabled: disabled || platform.comingSoon,
      'detail-open': detailOpen,
      'sync-platform-item--grid': grid,
    }"
    @click="onItemClick"
  >
    <div class="meta">
      <div class="name-row">
        <img
          v-if="platform.icon"
          class="icon"
          :src="platform.icon"
          :alt="platform.name"
          @error="($event.target as HTMLImageElement).style.display = 'none'"
        />
        <span class="name-wrap">
          <span class="name">{{ platform.name }}</span>
          <span
            class="dot"
            :class="
              platform.comingSoon
                ? 'soon'
                : authChecking
                  ? 'pending'
                  : platform.isAuthenticated
                    ? 'ok'
                    : 'off'
            "
          />
        </span>
        <button
          v-if="!platform.comingSoon"
          type="button"
          class="login-btn"
          :disabled="disabled"
          @click.stop.prevent="emit('login')"
        >
          {{ platform.isAuthenticated ? $t('sync.relogin') : $t('sync.login') }}
        </button>
      </div>
      <div class="sub">
        <template v-if="platform.comingSoon">{{ $t('sync.comingSoon') }}</template>
        <template v-else-if="authChecking">{{ $t('sync.checkingAuth') }}</template>
        <template v-else-if="platform.isAuthenticated && platform.username">
          {{ platform.username }}
        </template>
        <template v-else-if="platform.isAuthenticated">
          {{ $t('sync.loggedIn') }}
        </template>
        <template v-else>{{ $t('sync.notLoggedIn') }}</template>
      </div>

      <div v-if="progressLabel" class="status-row progress">
        <span class="status-text">{{ progressLabel }}</span>
      </div>

      <div
        v-else-if="resultSummary"
        class="status-row"
        :class="resultSummary.ok ? 'ok' : 'fail'"
      >
        <span class="status-text" :title="resultSummary.detail || undefined">
          {{ resultSummary.text }}
        </span>
        <button
          v-if="resultSummary.showDetailIcon"
          type="button"
          class="detail-icon"
          :aria-label="$t('sync.errorDetail')"
          @click="onDetailClick"
        >
          <component :is="resultSummary.ok ? Info : AlertCircle" :size="13" />
          <div
            v-if="detailOpen"
            class="detail-pop"
            role="tooltip"
            @click.stop
          >
            {{ resultSummary.detail }}
          </div>
        </button>
        <button
          v-if="resultSummary.postUrl"
          type="button"
          class="open-btn"
          @click.stop.prevent="emit('openDraft', resultSummary.postUrl)"
        >
          {{ $t('sync.openDraft') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sync-platform-item {
  padding: 0.5rem 0.65rem;
  margin-bottom: 8px;
  border-radius: 8px;
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
}

.sync-platform-item--grid {
  margin-bottom: 0;
  height: 100%;
  border-color: var(--border-color);
  background: var(--bg-sidebar, var(--bg-primary));
}

.sync-platform-item:last-child {
  margin-bottom: 0;
}

.sync-platform-item.disabled {
  cursor: default;
}

.sync-platform-item.selected {
  background: color-mix(in srgb, var(--zq-accent, #007aff) 10%, transparent);
  border-color: color-mix(in srgb, var(--zq-accent, #007aff) 35%, transparent);
}

.sync-platform-item.coming-soon {
  opacity: 0.55;
}

.sync-platform-item.detail-open {
  position: relative;
  z-index: 10;
}

.meta {
  min-width: 0;
}

.name-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}

.icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 3px;
  object-fit: contain;
}

.name-wrap {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex: 1;
  min-width: 0;
}

.name {
  font-size: 0.875rem;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: #c7c7cc;
}

.dot.ok {
  background: #34c759;
}

.dot.off {
  background: #ff3b30;
}

.dot.pending {
  background: #ff9500;
  animation: dot-pulse 1.2s ease-in-out infinite;
}

@keyframes dot-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.4;
  }
}

.dot.soon {
  background: #ff9500;
}

.sub,
.status-row {
  font-size: 0.75rem;
  color: var(--zq-muted, #8e8e93);
  margin-top: 0.15rem;
  padding-left: calc(18px + 0.4rem);
  min-width: 0;
}

.status-row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.status-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}

.status-row.progress {
  color: var(--zq-accent, #007aff);
}

.status-row.ok .status-text {
  color: #34c759;
}

.status-row.fail .status-text {
  color: #ff3b30;
}

.detail-icon {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 2px;
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.9;
  cursor: pointer;
  line-height: 0;
  border-radius: 4px;
}

.detail-icon:hover {
  background: color-mix(in srgb, var(--zq-fg, #000) 8%, transparent);
}

.status-row.fail .detail-icon {
  color: #ff3b30;
}

.status-row.ok .detail-icon {
  color: var(--zq-muted, #8e8e93);
}

.detail-pop {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 1000;
  min-width: 160px;
  max-width: 240px;
  padding: 0.5rem 0.65rem;
  border-radius: 8px;
  border: 1px solid var(--border-color, #d1d1d6);
  background: var(--bg-primary, #fff);
  color: var(--text-primary, #1d1d1f);
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  text-align: left;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
  cursor: text;
  -webkit-user-select: text;
  user-select: text;
}

.open-btn {
  flex-shrink: 0;
  margin-left: auto;
  border: none;
  background: none;
  color: var(--accent-color, #007aff);
  cursor: pointer;
  font-size: 0.75rem;
  padding: 0;
}

.open-btn:hover {
  text-decoration: underline;
}

.login-btn {
  flex-shrink: 0;
  font-size: 0.6875rem;
  line-height: 1.2;
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  border: 1px solid var(--zq-border, #d1d1d6);
  background: transparent;
  color: var(--zq-fg, #1d1d1f);
  cursor: pointer;
}

.login-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--zq-fg, #000) 5%, transparent);
}

.login-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
