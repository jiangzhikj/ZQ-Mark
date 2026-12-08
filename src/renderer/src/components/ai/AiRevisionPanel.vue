<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ZqButton } from '@/components/ui'
import { hasTextDiff, renderMarkdownDiffHtml } from '@/lib/render-text-diff'
import { renderChatMarkdown } from '@/lib/render-chat-markdown'
import { useAi } from '@/composables/useAi'

const { t } = useI18n()
const {
  fullDocSession,
  acceptRevisionChange,
  rejectRevisionChange,
} = useAi()

const pendingChanges = computed(
  () => fullDocSession.value?.changes.filter((c) => c.status === 'pending') ?? [],
)

function diffHtml(change: (typeof pendingChanges.value)[number]): string {
  return renderMarkdownDiffHtml(change.original, change.revised)
}

function revisedHtml(change: (typeof pendingChanges.value)[number]): string {
  return renderChatMarkdown(change.revised)
}

function hasDiff(change: (typeof pendingChanges.value)[number]): boolean {
  return hasTextDiff(change.original, change.revised)
}
</script>

<template>
  <div v-if="fullDocSession && pendingChanges.length" class="ai-revision-panel">
    <div class="ai-revision-panel__header">{{ t('ai.fullDoc.revisions') }}</div>
    <div class="ai-revision-panel__list">
      <div v-for="change in pendingChanges" :key="change.id" class="ai-revision-panel__item">
        <div v-if="change.reason" class="ai-revision-panel__reason">{{ change.reason }}</div>
        <div
          v-if="hasDiff(change)"
          class="ai-revision-panel__diff ai-revision-panel__markdown"
          v-html="diffHtml(change)"
        />
        <div v-else class="ai-revision-panel__markdown" v-html="revisedHtml(change)" />
        <div class="ai-revision-panel__actions">
          <ZqButton variant="default" size="small" @click="rejectRevisionChange(change.id)">
            {{ t('ai.fullDoc.reject') }}
          </ZqButton>
          <ZqButton variant="primary" size="small" @click="acceptRevisionChange(change.id)">
            {{ t('ai.fullDoc.accept') }}
          </ZqButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-revision-panel {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 1100;
  width: min(360px, calc(100vw - 32px));
  max-height: min(50vh, 420px);
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-editor);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.12);
}

.ai-revision-panel__header {
  padding: 10px 12px;
  font-size: 12px;
  font-weight: 600;
  border-bottom: 1px solid var(--border-color);
}

.ai-revision-panel__list {
  overflow: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-revision-panel__item {
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-sidebar);
}

.ai-revision-panel__reason {
  font-size: 11px;
  color: var(--text-secondary);
  margin-bottom: 6px;
}

.ai-revision-panel__diff,
.ai-revision-panel__markdown {
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
  margin: 0 0 8px;
}

.ai-revision-panel__diff :deep(.text-diff-add),
.ai-revision-panel__diff :deep(.text-diff-del) {
  display: block;
  padding: 4px 6px;
  border-radius: 4px;
  margin: 2px 0;
}

.ai-revision-panel__diff :deep(.text-diff-del) {
  text-decoration: line-through;
  background: color-mix(in srgb, #ef4444 12%, transparent);
}

.ai-revision-panel__diff :deep(.text-diff-add) {
  background: color-mix(in srgb, #22c55e 14%, transparent);
}

.ai-revision-panel__markdown :deep(h1),
.ai-revision-panel__markdown :deep(h2),
.ai-revision-panel__markdown :deep(h3) {
  margin: 0.5em 0 0.25em;
  font-weight: 600;
  font-size: 1em;
}

.ai-revision-panel__markdown :deep(p) {
  margin: 0.35em 0;
}

.ai-revision-panel__markdown :deep(ul),
.ai-revision-panel__markdown :deep(ol) {
  margin: 0.35em 0;
  padding-left: 1.25em;
}

.ai-revision-panel__actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
</style>
