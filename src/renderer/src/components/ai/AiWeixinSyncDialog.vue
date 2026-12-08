<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Circle, CircleX, Loader2 } from '@/components/icons'
import { ZqButton, ZqDialog } from '@/components/ui'
import type { SyncDetailProgress, SyncResult } from '../../../../shared/sync/types'

/**
 * Steps match real sync progress ordering.
 * Main process emits `saving` before `uploading_images` during publish, so we
 * collapse upload+save into one "publish" step to avoid the UI walking backwards.
 */
type StepId = 'prepare' | 'publish' | 'done'
type StepStatus = 'pending' | 'active' | 'done' | 'error'

const props = defineProps<{
  visible: boolean
  syncing: boolean
  progress?: SyncDetailProgress | null
  result?: SyncResult | null
  /** Catch-path / validation error shown when sync never produced a result */
  errorMessage?: string | null
}>()

const emit = defineEmits<{
  close: []
  cancel: []
  openDraft: [url: string]
}>()

const { t } = useI18n()

const stage = computed(() => props.progress?.stage)

const resolvedResult = computed<SyncResult | null>(
  () => props.result || props.progress?.result || null,
)

const finished = computed(() => {
  if (props.syncing) return false
  if (resolvedResult.value) return true
  if (props.errorMessage) return true
  const s = stage.value
  return s === 'completed' || s === 'failed' || s === 'cancelled'
})

const isCancelled = computed(() => {
  if (resolvedResult.value?.error === 'Cancelled') return true
  const err = props.errorMessage
  if (err === 'Cancelled' || err === t('sync.cancelled')) return true
  return stage.value === 'cancelled'
})

const isSuccess = computed(() => {
  const r = resolvedResult.value
  if (r) return !!r.success
  return stage.value === 'completed'
})

const isFailed = computed(
  () => finished.value && !isSuccess.value && !isCancelled.value,
)

const stepStatus = computed<Record<StepId, StepStatus>>(() => {
  const s = stage.value

  if (isCancelled.value && finished.value) {
    // Platform stage present → prep finished; cancel hit publish
    if (s === 'starting' || s === 'uploading_images' || s === 'saving' || s === 'cancelled') {
      return { prepare: 'done', publish: 'error', done: 'pending' }
    }
    // Aborted during local prepare (no stage yet)
    return { prepare: 'error', publish: 'pending', done: 'pending' }
  }

  if (isSuccess.value && finished.value) {
    return { prepare: 'done', publish: 'done', done: 'done' }
  }

  if (isFailed.value) {
    if (s === 'uploading_images' || s === 'saving' || s === 'starting' || s === 'failed') {
      return { prepare: 'done', publish: 'error', done: 'pending' }
    }
    // Failed during local prep / auth / etc.
    return { prepare: 'error', publish: 'pending', done: 'pending' }
  }

  if (s === 'uploading_images' || s === 'saving' || s === 'starting') {
    return { prepare: 'done', publish: 'active', done: 'pending' }
  }
  if (props.syncing) {
    return { prepare: 'active', publish: 'pending', done: 'pending' }
  }
  return { prepare: 'pending', publish: 'pending', done: 'pending' }
})

const publishDetail = computed(() => {
  if (stepStatus.value.publish !== 'active') return ''
  const s = stage.value
  const img = props.progress?.imageProgress
  if (s === 'uploading_images' && img && img.total > 0) {
    return t('sync.uploadingImages', { current: img.current, total: img.total })
  }
  if (s === 'saving') return t('sync.saving')
  if (s === 'starting') return t('sync.starting')
  return t('ai.weixinHtml.syncing')
})

const steps = computed(() => {
  const status = stepStatus.value
  return [
    {
      id: 'prepare' as const,
      label: t('ai.weixinHtml.syncStepPrepare'),
      detail: status.prepare === 'active' ? t('sync.starting') : '',
      status: status.prepare,
    },
    {
      id: 'publish' as const,
      label: t('ai.weixinHtml.syncStepPublish'),
      detail: publishDetail.value,
      status: status.publish,
    },
    {
      id: 'done' as const,
      label: t('ai.weixinHtml.syncStepDone'),
      detail: '',
      status: status.done,
    },
  ]
})

/**
 * Main emits `saving` before `uploading_images`, so "saving" must stay below
 * the upload band — otherwise the bar jumps forward then slides backward.
 * `peakPercent` additionally guarantees the bar never shrinks mid-run.
 */
function computeRawPercent(): number {
  if (isSuccess.value && finished.value) return 100
  const s = stage.value
  const img = props.progress?.imageProgress
  if (s === 'uploading_images' && img && img.total > 0) {
    return Math.min(92, Math.round(36 + (img.current / img.total) * 52))
  }
  if (s === 'uploading_images') return 40
  // Early "saving" emit = publish just started (not nearly done)
  if (s === 'saving') return 34
  if (s === 'starting') return 26
  if (props.syncing) return 10
  if (finished.value && !isSuccess.value) {
    if (img && img.total > 0) {
      return Math.min(92, Math.round(36 + (img.current / img.total) * 52))
    }
    if (s === 'failed' || s === 'saving' || s === 'uploading_images' || s === 'cancelled') {
      return 40
    }
    return 18
  }
  return 0
}

const peakPercent = ref(0)

watch(
  () => props.visible,
  (visible) => {
    if (!visible) peakPercent.value = 0
  },
)

// New sync run always starts with syncing rising edge
watch(
  () => props.syncing,
  (now, prev) => {
    if (now && !prev) peakPercent.value = 0
  },
)

watch(
  () => (props.visible ? computeRawPercent() : 0),
  (raw) => {
    if (!props.visible) return
    if (raw > peakPercent.value) peakPercent.value = raw
  },
  { immediate: true },
)

const percent = computed(() => {
  if (isSuccess.value && finished.value) return 100
  return peakPercent.value
})

const statusText = computed(() => {
  if (props.syncing) {
    const active = steps.value.find((x) => x.status === 'active')
    return active?.detail || active?.label || t('ai.weixinHtml.syncing')
  }
  if (isCancelled.value) return t('sync.cancelled')
  if (isSuccess.value) return t('ai.weixinHtml.syncSuccess')
  const raw =
    props.errorMessage ||
    resolvedResult.value?.error ||
    props.progress?.error ||
    t('ai.weixinHtml.syncFailed')
  // Never surface the internal Cancelled token
  if (raw === 'Cancelled') return t('sync.cancelled')
  return raw
})

const draftUrl = computed(() => resolvedResult.value?.postUrl || '')

function onDialogClose() {
  if (props.syncing) return
  emit('close')
}
</script>

<template>
  <ZqDialog
    :visible="visible"
    :title="t('ai.weixinHtml.syncDialogTitle')"
    width="440px"
    @close="onDialogClose"
  >
    <div class="wx-sync">
      <p
        class="wx-sync__status"
        :class="{
          'wx-sync__status--ok': finished && isSuccess,
          'wx-sync__status--err': finished && isFailed,
          'wx-sync__status--cancel': finished && isCancelled,
        }"
      >
        {{ statusText }}
      </p>

      <div
        class="wx-sync__bar"
        role="progressbar"
        :aria-label="statusText"
        :aria-valuenow="percent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          class="wx-sync__bar-fill"
          :class="{
            'wx-sync__bar-fill--err': finished && isFailed,
            'wx-sync__bar-fill--cancel': finished && isCancelled,
          }"
          :style="{ width: `${percent}%` }"
        />
      </div>

      <ol class="wx-sync__steps">
        <li
          v-for="step in steps"
          :key="step.id"
          class="wx-sync__step"
          :class="`wx-sync__step--${step.status}`"
        >
          <span class="wx-sync__icon" aria-hidden="true">
            <Loader2 v-if="step.status === 'active'" :size="16" class="wx-sync__spin" />
            <Check v-else-if="step.status === 'done'" :size="16" />
            <CircleX v-else-if="step.status === 'error'" :size="16" />
            <Circle v-else :size="14" />
          </span>
          <div class="wx-sync__step-body">
            <span class="wx-sync__step-label">{{ step.label }}</span>
            <span v-if="step.detail" class="wx-sync__step-detail">{{ step.detail }}</span>
          </div>
        </li>
      </ol>
    </div>

    <template #footer>
      <ZqButton v-if="syncing" variant="default" size="small" @click="emit('cancel')">
        {{ t('sync.cancelSync') }}
      </ZqButton>
      <template v-else>
        <ZqButton
          v-if="draftUrl"
          variant="default"
          size="small"
          @click="emit('openDraft', draftUrl)"
        >
          {{ t('sync.openDraft') }}
        </ZqButton>
        <ZqButton variant="primary" size="small" @click="emit('close')">
          {{ t('ai.weixinHtml.syncClose') }}
        </ZqButton>
      </template>
    </template>
  </ZqDialog>
</template>

<style scoped>
.wx-sync {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.wx-sync__status {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.wx-sync__status--ok {
  color: #16a34a;
}

.wx-sync__status--err {
  color: #dc2626;
}

.wx-sync__status--cancel {
  color: var(--text-secondary);
}

.wx-sync__bar {
  height: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  overflow: hidden;
}

.wx-sync__bar-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--accent-color, #2563eb);
  transition: width 0.25s ease;
}

.wx-sync__bar-fill--err {
  background: #dc2626;
}

.wx-sync__bar-fill--cancel {
  background: color-mix(in srgb, var(--text-secondary) 65%, transparent);
}

.wx-sync__steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wx-sync__step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-height: 28px;
}

.wx-sync__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--text-secondary);
}

.wx-sync__step--active .wx-sync__icon {
  color: var(--accent-color, #2563eb);
}

.wx-sync__step--done .wx-sync__icon {
  color: #16a34a;
}

.wx-sync__step--error .wx-sync__icon {
  color: #dc2626;
}

.wx-sync__step-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.wx-sync__step-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.wx-sync__step--pending .wx-sync__step-label {
  color: var(--text-secondary);
}

.wx-sync__step-detail {
  font-size: 12px;
  color: var(--text-secondary);
}

.wx-sync__spin {
  animation: wx-sync-spin 0.9s linear infinite;
}

@keyframes wx-sync-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
