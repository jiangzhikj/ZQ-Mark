<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ZqDialog, ZqButton } from '@/components/ui'
import { useAi } from '@/composables/useAi'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()
const { fullDocSession, cancelFullDocPolish, applyFullDocAcceptedRevisions } = useAi()

const progressPercent = computed(() => {
  const s = fullDocSession.value
  if (!s?.total) return 0
  return Math.round((s.progress / s.total) * 100)
})

const pendingCount = computed(
  () => fullDocSession.value?.changes.filter((c) => c.status === 'pending').length ?? 0,
)

const acceptedCount = computed(
  () => fullDocSession.value?.changes.filter((c) => c.status === 'accepted').length ?? 0,
)

function onFinish() {
  applyFullDocAcceptedRevisions()
  emit('close')
}

function onDialogClose() {
  const session = fullDocSession.value
  if (session?.running) {
    cancelFullDocPolish()
  } else if (session) {
    const hasReviewable = session.changes.some(
      (c) => c.status === 'pending' || c.status === 'accepted',
    )
    if (!hasReviewable) {
      cancelFullDocPolish()
    }
  }
  emit('close')
}

function onDiscard() {
  cancelFullDocPolish()
  emit('close')
}
</script>

<template>
  <ZqDialog
    :visible="visible"
    :title="t('ai.fullDoc.title')"
    width="480px"
    @close="onDialogClose"
  >
    <div v-if="fullDocSession" class="ai-full-doc">
      <p v-if="fullDocSession.running" class="ai-full-doc__status">
        {{ t('ai.fullDoc.progress', { current: fullDocSession.progress, total: fullDocSession.total }) }}
      </p>
      <div v-if="fullDocSession.running" class="ai-full-doc__bar">
        <div class="ai-full-doc__bar-fill" :style="{ width: `${progressPercent}%` }" />
      </div>
      <p v-if="fullDocSession.error" class="ai-full-doc__error">{{ fullDocSession.error }}</p>
      <template v-if="!fullDocSession.running">
        <p class="ai-full-doc__summary">
          {{ t('ai.fullDoc.summary', { count: fullDocSession.changes.length }) }}
        </p>
        <p class="ai-full-doc__hint">{{ t('ai.fullDoc.hint') }}</p>
        <p class="ai-full-doc__counts">
          {{ t('ai.fullDoc.pending', { count: pendingCount }) }} ·
          {{ t('ai.fullDoc.accepted', { count: acceptedCount }) }}
        </p>
      </template>
    </div>

    <template #footer>
      <ZqButton variant="default" size="small" @click="onDiscard">
        {{ t('ai.fullDoc.cancel') }}
      </ZqButton>
      <ZqButton
        variant="primary"
        size="small"
        :disabled="!fullDocSession || fullDocSession.running || acceptedCount === 0"
        @click="onFinish"
      >
        {{ t('ai.fullDoc.applyAccepted') }}
      </ZqButton>
    </template>
  </ZqDialog>
</template>

<style scoped>
.ai-full-doc {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-full-doc__status,
.ai-full-doc__summary,
.ai-full-doc__hint,
.ai-full-doc__counts {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.ai-full-doc__error {
  margin: 0;
  color: #ef4444;
  font-size: 13px;
}

.ai-full-doc__bar {
  height: 6px;
  border-radius: 999px;
  background: var(--bg-sidebar);
  overflow: hidden;
}

.ai-full-doc__bar-fill {
  height: 100%;
  background: var(--accent-color);
  transition: width 0.2s ease;
}
</style>
