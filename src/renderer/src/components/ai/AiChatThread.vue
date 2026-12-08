<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bot, Copy, FileText, Sparkles } from '@/components/icons'
import { ZqMessage } from '@/components/ui'
import type { AiChatThreadMessage } from '@/composables/useAi'
import { renderChatMarkdown } from '@/lib/render-chat-markdown'
import { formatAttachmentSize } from '@/lib/ai-attachments'

const props = withDefaults(
  defineProps<{
    messages: AiChatThreadMessage[]
    hasSelection?: boolean
    /** Hide insert/replace/preview actions (e.g. WeChat HTML workspace). */
    hideEditorActions?: boolean
    /** Override the empty-state quick prompts. */
    suggestions?: string[]
    welcomeTitle?: string
    welcomeDesc?: string
  }>(),
  {
    hasSelection: false,
    hideEditorActions: false,
  },
)

const emit = defineEmits<{
  suggest: [text: string]
  insert: [content: string]
  insertBelow: [content: string]
  replace: [content: string]
  preview: [content: string]
}>()

const { t } = useI18n()
const bottomRef = ref<HTMLElement | null>(null)
/** Preserve manual collapse across streaming v-html re-renders: `${msgId}:${index}`. */
const collapsedCodeKeys = ref<Record<string, true>>({})
const markdownEls = new Map<string, HTMLElement>()
/** Preserve code-block scroll across streaming v-html replacements. */
const codeScrollPos = new Map<
  string,
  { top: number; left: number; stickToBottom: boolean }
>()
/** While user scrolls a code block, don't yank the thread to the bottom. */
let suppressThreadScrollUntil = 0

const suggestions = computed(
  () =>
    props.suggestions ?? [
      t('ai.panel.suggestions.summarize'),
      t('ai.panel.suggestions.improve'),
      t('ai.panel.suggestions.continue'),
      t('ai.panel.suggestions.outline'),
    ],
)

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    ZqMessage.success(t('ai.panel.copied'))
  } catch {
    /* ignore */
  }
}

function assistantMessageHtml(msg: AiChatThreadMessage): string {
  if (msg.role !== 'assistant' || msg.failed || !msg.content) return ''
  return renderChatMarkdown(msg.content)
}

function codeBlockKey(msgId: string, index: number): string {
  return `${msgId}:${index}`
}

function recordCodeScroll(pre: HTMLElement, key: string): void {
  const stickToBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 48
  codeScrollPos.set(key, {
    top: pre.scrollTop,
    left: pre.scrollLeft,
    stickToBottom,
  })
}

function restoreCodeScroll(msgId: string, root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('.ai-code-block').forEach((block, index) => {
    const key = codeBlockKey(msgId, index)
    const pre = block.querySelector<HTMLElement>('.ai-code-block__pre')
    if (!pre) return
    const pos = codeScrollPos.get(key)
    if (!pos || pos.stickToBottom) {
      pre.scrollTop = pre.scrollHeight
      pre.scrollLeft = pos?.left ?? 0
    } else {
      pre.scrollTop = pos.top
      pre.scrollLeft = pos.left
    }
    recordCodeScroll(pre, key)
  })
}

function syncCodeBlocks(msgId: string, root: HTMLElement): void {
  const blocks = root.querySelectorAll<HTMLElement>('.ai-code-block')
  blocks.forEach((block, index) => {
    const key = codeBlockKey(msgId, index)
    block.dataset.aiCodeIndex = String(index)
    // Default expanded; only stay collapsed if the user folded this block.
    const expanded = !collapsedCodeKeys.value[key]
    block.setAttribute('data-collapsed', expanded ? 'false' : 'true')
    const copyBtn = block.querySelector<HTMLButtonElement>('[data-ai-code-copy]')
    if (copyBtn) {
      copyBtn.setAttribute('data-ai-code-copy', '1')
      copyBtn.textContent = t('ai.panel.copyCode')
      copyBtn.setAttribute('aria-label', t('ai.panel.copyCode'))
      copyBtn.title = t('ai.panel.copyCode')
    }
    const btn = block.querySelector<HTMLButtonElement>('[data-ai-code-toggle]')
    if (!btn) return
    btn.setAttribute('data-ai-code-toggle', '1')
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false')
    btn.textContent = expanded ? t('ai.panel.collapseCode') : t('ai.panel.expandCode')
  })
  restoreCodeScroll(msgId, root)
}

function setMarkdownEl(msgId: string, el: Element | null): void {
  // Inline :ref callbacks fire null on every re-render — ignore null so streaming
  // updates don't drop the element map and break toggle handlers.
  if (el instanceof HTMLElement) {
    markdownEls.set(msgId, el)
    syncCodeBlocks(msgId, el)
  }
}

async function copyCodeBlock(block: HTMLElement): Promise<void> {
  const code = block.querySelector('code')
  const text = code?.textContent ?? ''
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    ZqMessage.success(t('ai.panel.copied'))
  } catch {
    /* ignore */
  }
}

function onCodeToolbarPointerDown(event: PointerEvent, msgId: string): void {
  const target = event.target as HTMLElement | null
  const copyBtn = target?.closest?.('[data-ai-code-copy]') as HTMLButtonElement | null
  const toggleBtn = target?.closest?.('[data-ai-code-toggle]') as HTMLButtonElement | null
  if (!copyBtn && !toggleBtn) return
  // pointerdown survives streaming v-html replacements better than click
  // (click can be lost when the button node is destroyed mid-gesture).
  event.preventDefault()
  event.stopPropagation()

  const block = (copyBtn || toggleBtn)!.closest('.ai-code-block') as HTMLElement | null
  if (!block) return

  if (copyBtn) {
    void copyCodeBlock(block)
    return
  }

  const root =
    (block.closest('.ai-chat-thread__markdown') as HTMLElement | null) ||
    markdownEls.get(msgId) ||
    null
  if (!root) return

  let index = Number(block.dataset.aiCodeIndex)
  if (!Number.isFinite(index) || index < 0) {
    index = [...root.querySelectorAll('.ai-code-block')].indexOf(block)
  }
  if (index < 0) return

  const key = codeBlockKey(msgId, index)
  const currentlyExpanded = block.getAttribute('data-collapsed') !== 'true'
  const next = { ...collapsedCodeKeys.value }
  if (currentlyExpanded) next[key] = true
  else delete next[key]
  collapsedCodeKeys.value = next
  // Keep map fresh even if a null ref fired earlier
  markdownEls.set(msgId, root)
  syncCodeBlocks(msgId, root)
}

function onMarkdownScroll(event: Event, msgId: string): void {
  const pre = event.target
  if (!(pre instanceof HTMLElement) || !pre.classList.contains('ai-code-block__pre')) return
  const block = pre.closest('.ai-code-block') as HTMLElement | null
  const index = Number(block?.dataset.aiCodeIndex ?? -1)
  if (!block || index < 0) return
  recordCodeScroll(pre, codeBlockKey(msgId, index))
  suppressThreadScrollUntil = Date.now() + 2500
}

function onMarkdownWheel(event: WheelEvent, msgId: string): void {
  const target = event.target as HTMLElement | null
  const pre = target?.closest?.('.ai-code-block__pre') as HTMLElement | null
  if (!pre) return

  const maxTop = Math.max(0, pre.scrollHeight - pre.clientHeight)
  const maxLeft = Math.max(0, pre.scrollWidth - pre.clientWidth)
  if (maxTop <= 0 && maxLeft <= 0) return

  // Normalize wheel deltas (pixel / line / page) and apply ourselves so we can
  // snapshot scrollTop before the next streaming v-html wipes the node.
  let dy = event.deltaY
  let dx = event.deltaX
  if (event.deltaMode === 1) {
    dy *= 16
    dx *= 16
  } else if (event.deltaMode === 2) {
    dy *= pre.clientHeight
    dx *= pre.clientWidth
  }

  const nextTop = Math.max(0, Math.min(maxTop, pre.scrollTop + dy))
  const nextLeft = Math.max(0, Math.min(maxLeft, pre.scrollLeft + dx))
  if (nextTop === pre.scrollTop && nextLeft === pre.scrollLeft) return

  event.preventDefault()
  event.stopPropagation()
  pre.scrollTop = nextTop
  pre.scrollLeft = nextLeft

  const block = pre.closest('.ai-code-block') as HTMLElement | null
  const index = Number(block?.dataset.aiCodeIndex ?? -1)
  if (block && index >= 0) {
    recordCodeScroll(pre, codeBlockKey(msgId, index))
  }
  suppressThreadScrollUntil = Date.now() + 2500
}

function scrollThreadToBottom(): void {
  if (Date.now() < suppressThreadScrollUntil) return
  bottomRef.value?.scrollIntoView({ behavior: 'smooth', block: 'end' })
}

watch(
  () => props.messages.length,
  async () => {
    await nextTick()
    scrollThreadToBottom()
  },
)

watch(
  () => props.messages.map((m) => `${m.id}:${m.content.length}:${m.streaming ? 1 : 0}`).join('|'),
  async () => {
    await nextTick()
    // Drop stale ids (e.g. cleared chat)
    const live = new Set(props.messages.map((m) => m.id))
    for (const id of [...markdownEls.keys()]) {
      if (!live.has(id)) {
        markdownEls.delete(id)
        for (const key of [...codeScrollPos.keys()]) {
          if (key.startsWith(`${id}:`)) codeScrollPos.delete(key)
        }
      }
    }
    for (const [id, el] of markdownEls) syncCodeBlocks(id, el)
    const last = props.messages[props.messages.length - 1]
    // While streaming, keep pinning thread to bottom — unless user is scrolling code.
    if (last?.streaming) scrollThreadToBottom()
  },
)
</script>

<template>
  <div class="ai-chat-thread">
    <div v-if="messages.length === 0" class="ai-chat-thread__welcome">
      <div class="ai-chat-thread__welcome-icon">
        <Sparkles :size="22" />
      </div>
      <h3 class="ai-chat-thread__welcome-title">
        {{ welcomeTitle ?? t('ai.panel.welcome') }}
      </h3>
      <p class="ai-chat-thread__welcome-desc">
        {{ welcomeDesc ?? t('ai.panel.welcomeDesc') }}
      </p>
      <div class="ai-chat-thread__suggestions">
        <button
          v-for="item in suggestions"
          :key="item"
          type="button"
          class="ai-chat-thread__suggestion"
          @click="emit('suggest', item)"
        >
          {{ item }}
        </button>
      </div>
    </div>

    <template v-else>
      <div
        v-for="msg in messages"
        :key="msg.id"
        class="ai-chat-thread__row"
        :class="`ai-chat-thread__row--${msg.role}`"
      >
        <div v-if="msg.role === 'assistant'" class="ai-chat-thread__avatar">
          <Bot :size="14" />
        </div>

        <div class="ai-chat-thread__content">
          <div
            class="ai-chat-thread__bubble"
            :class="{
              'is-streaming': msg.streaming,
              'is-error': msg.failed,
            }"
          >
            <div
              v-if="msg.role === 'user' && msg.attachments?.length"
              class="ai-chat-thread__attachments"
            >
              <div
                v-for="item in msg.attachments"
                :key="item.id"
                class="ai-chat-thread__attachment"
                :class="{ 'is-image': item.kind === 'image' }"
              >
                <img
                  v-if="item.kind === 'image' && item.dataUrl"
                  :src="item.dataUrl"
                  :alt="item.name"
                  class="ai-chat-thread__attachment-image"
                />
                <div v-else class="ai-chat-thread__attachment-file">
                  <FileText :size="13" />
                  <div class="ai-chat-thread__attachment-meta">
                    <span class="ai-chat-thread__attachment-name">{{ item.name }}</span>
                    <span class="ai-chat-thread__attachment-size">
                      {{ formatAttachmentSize(item.size) }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
            <div
              v-if="msg.role === 'assistant' && !msg.failed && msg.content"
              :ref="(el) => setMarkdownEl(msg.id, el as Element | null)"
              class="ai-chat-thread__markdown"
              @pointerdown="onCodeToolbarPointerDown($event, msg.id)"
              @scroll.capture="onMarkdownScroll($event, msg.id)"
              @wheel.capture="onMarkdownWheel($event, msg.id)"
              v-html="assistantMessageHtml(msg)"
            />
            <pre
              v-else-if="(msg.role === 'user' && msg.content) || msg.failed || (!msg.content && msg.streaming)"
              class="ai-chat-thread__text"
            >{{ msg.content }}</pre>
            <span v-if="msg.streaming && !msg.content" class="ai-chat-thread__typing">
              <span /><span /><span />
            </span>
          </div>

          <div
            v-if="msg.role === 'assistant' && msg.content && !msg.streaming && !msg.failed"
            class="ai-chat-thread__toolbar"
          >
            <button type="button" class="ai-chat-thread__tool" :title="t('ai.panel.copy')" @click="copyText(msg.content)">
              <Copy :size="13" />
            </button>
            <button
              v-if="!hideEditorActions"
              type="button"
              class="ai-chat-thread__tool"
              :title="t('ai.panel.insert')"
              @click="emit('insert', msg.content)"
            >
              <FileText :size="13" />
              <span>{{ t('ai.panel.insert') }}</span>
            </button>
            <button
              v-if="!hideEditorActions && hasSelection"
              type="button"
              class="ai-chat-thread__tool"
              :title="t('ai.panel.preview')"
              @click="emit('preview', msg.content)"
            >
              <span>{{ t('ai.panel.preview') }}</span>
            </button>
            <button
              v-if="!hideEditorActions && hasSelection"
              type="button"
              class="ai-chat-thread__tool"
              :title="t('ai.panel.insertBelow')"
              @click="emit('insertBelow', msg.content)"
            >
              <span>{{ t('ai.panel.insertBelow') }}</span>
            </button>
            <button
              v-if="!hideEditorActions && hasSelection"
              type="button"
              class="ai-chat-thread__tool"
              :title="t('ai.panel.replace')"
              @click="emit('replace', msg.content)"
            >
              <span>{{ t('ai.panel.replace') }}</span>
            </button>
          </div>
        </div>
      </div>
    </template>

    <div ref="bottomRef" class="ai-chat-thread__anchor" />
  </div>
</template>

<style scoped>
.ai-chat-thread {
  flex: 1;
  min-height: 0;
  padding: 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ai-chat-thread__welcome {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px 12px;
  gap: 10px;
}

.ai-chat-thread__welcome-icon {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--accent-color) 12%, transparent);
  color: var(--accent-color);
}

.ai-chat-thread__welcome-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.ai-chat-thread__welcome-desc {
  margin: 0;
  max-width: 260px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.ai-chat-thread__suggestions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 280px;
  margin-top: 8px;
}

.ai-chat-thread__suggestion {
  padding: 9px 12px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-sidebar);
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.ai-chat-thread__suggestion:hover {
  border-color: color-mix(in srgb, var(--accent-color) 45%, var(--border-color));
  background: color-mix(in srgb, var(--accent-color) 6%, var(--bg-sidebar));
}

.ai-chat-thread__row {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}

.ai-chat-thread__row--assistant {
  flex-direction: column;
  gap: 6px;
}

.ai-chat-thread__row--user {
  flex-direction: row-reverse;
}

.ai-chat-thread__avatar {
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--accent-color) 12%, var(--bg-sidebar));
  color: var(--accent-color);
}

.ai-chat-thread__content {
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-chat-thread__row--user .ai-chat-thread__content {
  align-items: flex-end;
  max-width: 88%;
}

.ai-chat-thread__bubble {
  padding: 9px 11px;
  border-radius: 12px;
  border: 1px solid var(--border-color);
  background: var(--bg-sidebar);
}

.ai-chat-thread__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.ai-chat-thread__attachment {
  border-radius: 10px;
  overflow: hidden;
  background: color-mix(in srgb, var(--text-primary) 6%, transparent);
}

.ai-chat-thread__attachment.is-image {
  width: 120px;
  max-width: 100%;
}

.ai-chat-thread__attachment-image {
  display: block;
  width: 100%;
  height: auto;
  max-height: 160px;
  object-fit: cover;
}

.ai-chat-thread__attachment-file {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  min-width: 120px;
  max-width: 220px;
}

.ai-chat-thread__attachment-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-chat-thread__attachment-name {
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-chat-thread__attachment-size {
  font-size: 10px;
  opacity: 0.75;
}

.ai-chat-thread__row--user .ai-chat-thread__attachments {
  justify-content: flex-end;
}

.ai-chat-thread__row--user .ai-chat-thread__attachment {
  background: color-mix(in srgb, #fff 18%, transparent);
}

.ai-chat-thread__row--user .ai-chat-thread__attachment-file {
  color: #fff;
}

.ai-chat-thread__row--user .ai-chat-thread__attachment-size {
  color: color-mix(in srgb, #fff 78%, transparent);
}

.ai-chat-thread__row--user .ai-chat-thread__bubble {
  background: color-mix(in srgb, var(--accent-color) 88%, #000);
  color: #fff;
  border-color: transparent;
}

.ai-chat-thread__bubble.is-error {
  border-color: color-mix(in srgb, #ef4444 35%, var(--border-color));
  background: color-mix(in srgb, #ef4444 8%, transparent);
  color: var(--text-primary);
}

.ai-chat-thread__row--user .ai-chat-thread__bubble.is-error {
  background: color-mix(in srgb, #ef4444 15%, var(--bg-sidebar));
  color: var(--text-primary);
}

.ai-chat-thread__text {
  margin: 0;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-chat-thread__markdown {
  font-size: 13px;
  line-height: 1.65;
  color: inherit;
  word-break: break-word;
}

.ai-chat-thread__markdown :deep(> *:first-child) {
  margin-top: 0;
}

.ai-chat-thread__markdown :deep(> *:last-child) {
  margin-bottom: 0;
}

.ai-chat-thread__markdown :deep(p) {
  margin: 0.45em 0;
}

.ai-chat-thread__markdown :deep(h1),
.ai-chat-thread__markdown :deep(h2),
.ai-chat-thread__markdown :deep(h3),
.ai-chat-thread__markdown :deep(h4) {
  margin: 0.85em 0 0.4em;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-primary);
}

.ai-chat-thread__markdown :deep(h1) {
  font-size: 1.15em;
}

.ai-chat-thread__markdown :deep(h2) {
  font-size: 1.05em;
}

.ai-chat-thread__markdown :deep(h3),
.ai-chat-thread__markdown :deep(h4) {
  font-size: 1em;
}

.ai-chat-thread__markdown :deep(ul),
.ai-chat-thread__markdown :deep(ol) {
  margin: 0.45em 0;
  padding-left: 1.35em;
}

.ai-chat-thread__markdown :deep(li) {
  margin: 0.2em 0;
}

.ai-chat-thread__markdown :deep(li > p) {
  margin: 0;
}

.ai-chat-thread__markdown :deep(blockquote) {
  margin: 0.5em 0;
  padding: 0.2em 0 0.2em 0.75em;
  border-left: 3px solid color-mix(in srgb, var(--accent-color) 35%, var(--border-color));
  color: var(--text-secondary);
}

.ai-chat-thread__markdown :deep(code) {
  padding: 0.15em 0.35em;
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.92em;
  background: color-mix(in srgb, var(--text-primary) 6%, transparent);
}

.ai-chat-thread__markdown :deep(.ai-code-block) {
  --ai-code-font-size: 12px;
  --ai-code-line-height: 1.55;
  margin: 0.55em 0;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--text-primary) 6%, var(--bg-editor));
  overflow: hidden;
  -webkit-app-region: no-drag;
}

.ai-chat-thread__markdown :deep(.ai-code-block__toolbar) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px 4px 10px;
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--text-primary) 4%, transparent);
  -webkit-app-region: no-drag;
}

.ai-chat-thread__markdown :deep(.ai-code-block__lang) {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: lowercase;
}

.ai-chat-thread__markdown :deep(.ai-code-block__actions) {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ai-chat-thread__markdown :deep(.ai-code-block__copy),
.ai-chat-thread__markdown :deep(.ai-code-block__toggle) {
  flex-shrink: 0;
  margin: 0;
  padding: 2px 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-sidebar);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.4;
  cursor: pointer;
  pointer-events: auto;
  user-select: none;
  -webkit-app-region: no-drag;
  position: relative;
  z-index: 2;
}

.ai-chat-thread__markdown :deep(.ai-code-block__copy:hover),
.ai-chat-thread__markdown :deep(.ai-code-block__toggle:hover) {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent-color) 40%, var(--border-color));
}

.ai-chat-thread__markdown :deep(.ai-code-block__pre) {
  margin: 0;
  padding: 8px 10px;
  /* Default expanded: roomy viewport, scroll when content is still longer. */
  max-height: min(60vh, 520px);
  overflow: auto;
  overscroll-behavior: contain;
  white-space: pre;
  word-break: normal;
  overflow-wrap: normal;
  -webkit-app-region: no-drag;
  pointer-events: auto;
  touch-action: pan-x pan-y;
  scrollbar-gutter: stable;
}

.ai-chat-thread__markdown :deep(.ai-code-block[data-collapsed='true'] .ai-code-block__pre) {
  max-height: calc(16px + 4 * 12px * 1.55);
}

.ai-chat-thread__markdown :deep(.ai-code-block__pre code),
.ai-chat-thread__markdown :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: var(--ai-code-font-size, 12px);
  line-height: var(--ai-code-line-height, 1.55);
  color: var(--text-primary);
}

/* Compact hljs token colors (aligned with editor github/intellij feel). */
.ai-chat-thread__markdown :deep(.hljs-comment),
.ai-chat-thread__markdown :deep(.hljs-quote) {
  color: color-mix(in srgb, var(--text-secondary) 85%, #8c8c8c);
  font-style: italic;
}

.ai-chat-thread__markdown :deep(.hljs-keyword),
.ai-chat-thread__markdown :deep(.hljs-selector-tag),
.ai-chat-thread__markdown :deep(.hljs-type) {
  color: #0033b3;
}

.ai-chat-thread__markdown :deep(.hljs-string),
.ai-chat-thread__markdown :deep(.hljs-template-variable),
.ai-chat-thread__markdown :deep(.hljs-addition) {
  color: #067d17;
}

.ai-chat-thread__markdown :deep(.hljs-number),
.ai-chat-thread__markdown :deep(.hljs-literal),
.ai-chat-thread__markdown :deep(.hljs-variable),
.ai-chat-thread__markdown :deep(.hljs-attr),
.ai-chat-thread__markdown :deep(.hljs-attribute) {
  color: #1750eb;
}

.ai-chat-thread__markdown :deep(.hljs-title),
.ai-chat-thread__markdown :deep(.hljs-section),
.ai-chat-thread__markdown :deep(.hljs-name),
.ai-chat-thread__markdown :deep(.hljs-selector-id),
.ai-chat-thread__markdown :deep(.hljs-selector-class),
.ai-chat-thread__markdown :deep(.hljs-built_in) {
  color: #00627a;
}

.ai-chat-thread__markdown :deep(.hljs-tag) {
  color: color-mix(in srgb, var(--text-primary) 70%, #00627a);
}

.ai-chat-thread__markdown :deep(.hljs-meta),
.ai-chat-thread__markdown :deep(.hljs-doctag) {
  color: #9a6e3a;
}

.ai-chat-thread__markdown :deep(.hljs-deletion) {
  color: #db5860;
}

:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-keyword),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-selector-tag),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-type) {
  color: #cc7832;
}

:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-string),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-template-variable),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-addition) {
  color: #6a8759;
}

:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-number),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-literal),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-variable),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-attr),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-attribute) {
  color: #6897bb;
}

:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-title),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-section),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-name),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-selector-id),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-selector-class),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-built_in) {
  color: #bbb529;
}

:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-tag) {
  color: #e8bf6a;
}

:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-comment),
:global(html[data-theme='dark']) .ai-chat-thread__markdown :deep(.hljs-quote) {
  color: #808080;
}

/* Fallback for non-wrapped <pre> (legacy / unfenced). */
.ai-chat-thread__markdown :deep(pre:not(.ai-code-block__pre)) {
  margin: 0.55em 0;
  padding: 10px 12px;
  border-radius: 8px;
  max-height: min(60vh, 520px);
  overflow: auto;
  overscroll-behavior: contain;
  background: color-mix(in srgb, var(--text-primary) 6%, var(--bg-editor));
  border: 1px solid var(--border-color);
  -webkit-app-region: no-drag;
}

.ai-chat-thread__markdown :deep(a) {
  color: var(--accent-color);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.ai-chat-thread__markdown :deep(table) {
  width: 100%;
  margin: 0.55em 0;
  border-collapse: collapse;
  font-size: 12px;
}

.ai-chat-thread__markdown :deep(th),
.ai-chat-thread__markdown :deep(td) {
  padding: 6px 8px;
  border: 1px solid var(--border-color);
}

.ai-chat-thread__markdown :deep(th) {
  background: var(--bg-sidebar);
  font-weight: 600;
}

.ai-chat-thread__markdown :deep(hr) {
  margin: 0.75em 0;
  border: none;
  border-top: 1px solid var(--border-color);
}

.ai-chat-thread__typing {
  display: inline-flex;
  gap: 4px;
  padding: 2px 0;
}

.ai-chat-thread__typing span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-secondary);
  opacity: 0.45;
  animation: ai-typing 1.2s infinite ease-in-out;
}

.ai-chat-thread__typing span:nth-child(2) {
  animation-delay: 0.15s;
}

.ai-chat-thread__typing span:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes ai-typing {
  0%,
  80%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }
  40% {
    opacity: 1;
    transform: translateY(-2px);
  }
}

.ai-chat-thread__toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  opacity: 0;
  transition: opacity 0.15s;
}

.ai-chat-thread__row:hover .ai-chat-thread__toolbar {
  opacity: 1;
}

.ai-chat-thread__tool {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.ai-chat-thread__tool:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.ai-chat-thread__anchor {
  height: 1px;
  flex-shrink: 0;
}
</style>
