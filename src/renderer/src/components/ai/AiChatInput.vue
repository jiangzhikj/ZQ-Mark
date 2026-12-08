<script setup lang="ts">
import { ref, watch, nextTick, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AiChatAttachment } from '../../../../shared/ai/types'
import { AI_ATTACHMENT_LIMITS, isImageFile } from '../../../../shared/ai/attachments'
import { FileText, Paperclip, Scissors, Send, Square, X } from '@/components/icons'
import { ZqMessage } from '@/components/ui'
import {
  AiAttachmentError,
  attachmentAcceptAttribute,
  createAttachmentsFromFileList,
  formatAttachmentSize,
} from '@/lib/ai-attachments'

const props = withDefaults(
  defineProps<{
    disabled?: boolean
    streaming?: boolean
    includeDocContext?: boolean
    hasSelection?: boolean
    placeholder?: string
    /** Minimum visible rows for the textarea (WeChat layout uses 2). */
    rows?: number
    showContext?: boolean
    showHint?: boolean
    showAttach?: boolean
    visionEnabled?: boolean
  }>(),
  {
    rows: 1,
    showContext: true,
    showHint: false,
    showAttach: true,
    visionEnabled: true,
  },
)

const emit = defineEmits<{
  send: [text: string, attachments: AiChatAttachment[], done: (success: boolean) => void]
  stop: []
  'toggle-context': []
}>()

const { t } = useI18n()
const input = ref('')
const attachments = ref<AiChatAttachment[]>([])
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const acceptAttr = attachmentAcceptAttribute()
const dragOver = ref(false)

const rowCount = computed(() => Math.max(1, Math.floor(props.rows || 1)))

function resizeTextarea() {
  const el = textareaRef.value
  if (!el) return
  const style = getComputedStyle(el)
  const lineHeight = parseFloat(style.lineHeight) || 20
  const padY =
    (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
  const minHeight = lineHeight * rowCount.value + padY
  el.style.height = 'auto'
  el.style.height = `${Math.min(Math.max(el.scrollHeight, minHeight), 140)}px`
}

watch(input, () => nextTick(resizeTextarea))
watch(rowCount, () => nextTick(resizeTextarea))
onMounted(() => nextTick(resizeTextarea))

function mapAttachmentError(code: string): string {
  if (code === 'tooMany') return t('ai.errors.tooManyAttachments')
  if (code === 'tooLarge') return t('ai.errors.attachmentTooLarge')
  if (code === 'unsupported') return t('ai.errors.attachmentUnsupported')
  if (code === 'readFailed') return t('ai.errors.attachmentReadFailed')
  return t('ai.errors.generic')
}

async function addFiles(files: FileList | File[] | null | undefined) {
  if (!files?.length || props.disabled || props.streaming || !canAttachMore.value) return

  const list = Array.from(files)
  const imageFiles = list.filter((file) =>
    isImageFile(file.name || 'pasted-image.png', file.type || ''),
  )
  if (imageFiles.length && !props.visionEnabled) {
    ZqMessage.warning(t('ai.errors.visionRequired'))
    if (imageFiles.length === list.length) return
  }

  try {
    const filtered = props.visionEnabled
      ? list
      : list.filter((file) => !isImageFile(file.name || 'pasted-image.png', file.type || ''))
    const next = await createAttachmentsFromFileList(filtered, attachments.value.length)
    attachments.value = [...attachments.value, ...next]
  } catch (error) {
    if (error instanceof AiAttachmentError) {
      ZqMessage.warning(mapAttachmentError(error.code))
      return
    }
    ZqMessage.error(t('ai.errors.generic'))
  }
}

function removeAttachment(id: string) {
  attachments.value = attachments.value.filter((item) => item.id !== id)
}

function openFilePicker() {
  if (props.disabled || props.streaming || !canAttachMore.value) return
  fileInputRef.value?.click()
}

async function onFileInputChange(event: Event) {
  const target = event.target as HTMLInputElement
  await addFiles(target.files)
  target.value = ''
}

async function onPaste(event: ClipboardEvent) {
  if (props.disabled || props.streaming || !props.showAttach) return
  const items = event.clipboardData?.items
  if (!items?.length) return

  const imageFiles: File[] = []
  for (const item of items) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (!file) continue
    const mimeType = file.type || item.type || ''
    if (isImageFile(file.name || 'pasted-image.png', mimeType)) {
      imageFiles.push(file)
    }
  }

  if (!imageFiles.length) return

  const plainText = event.clipboardData?.getData('text/plain')?.trim()
  event.preventDefault()
  if (plainText) {
    input.value = input.value.trim() ? `${input.value.trim()}\n${plainText}` : plainText
    nextTick(resizeTextarea)
  }
  await addFiles(imageFiles)
}

function onDragOver(event: DragEvent) {
  if (props.disabled || props.streaming || !props.showAttach) return
  event.preventDefault()
  dragOver.value = true
}

function onDragLeave() {
  dragOver.value = false
}

async function onDrop(event: DragEvent) {
  if (props.disabled || props.streaming || !props.showAttach) return
  event.preventDefault()
  dragOver.value = false
  await addFiles(event.dataTransfer?.files)
}

function onSend() {
  const text = input.value.trim()
  const payload = attachments.value.slice()
  if ((!text && payload.length === 0) || props.disabled || props.streaming) return
  // Clear immediately so the composer is empty while the reply streams.
  // Restore only if the send was rejected before/without accepting the message.
  input.value = ''
  attachments.value = []
  nextTick(resizeTextarea)
  emit('send', text, payload, (success) => {
    if (success) return
    if (input.value.trim() || attachments.value.length) return
    input.value = text
    attachments.value = payload
    nextTick(resizeTextarea)
  })
}

function onComposerClick() {
  if (props.streaming) {
    emit('stop')
    return
  }
  onSend()
}

function onKeydown(e: KeyboardEvent) {
  // IME (e.g. Chinese Pinyin): Enter confirms the candidate, must not send.
  // keyCode 229 is the legacy "composition" signal some engines still emit.
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    if (props.streaming) {
      emit('stop')
    } else {
      onSend()
    }
  }
}

const canSubmit = computed(
  () =>
    !props.disabled &&
    (props.streaming || !!input.value.trim() || attachments.value.length > 0),
)

const canAttachMore = computed(
  () => attachments.value.length < AI_ATTACHMENT_LIMITS.maxCount,
)
</script>

<template>
  <div class="ai-composer">
    <div
      class="ai-composer__shell"
      :class="{
        'is-streaming': streaming,
        'is-disabled': disabled,
        'is-drag-over': dragOver,
      }"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <div v-if="attachments.length" class="ai-composer__attachments">
        <div
          v-for="item in attachments"
          :key="item.id"
          class="ai-composer__attachment"
          :class="{ 'is-image': item.kind === 'image' }"
        >
          <img
            v-if="item.kind === 'image' && item.dataUrl"
            :src="item.dataUrl"
            :alt="item.name"
            class="ai-composer__attachment-image"
          />
          <div v-else class="ai-composer__attachment-file">
            <FileText :size="14" />
            <div class="ai-composer__attachment-meta">
              <span class="ai-composer__attachment-name">{{ item.name }}</span>
              <span class="ai-composer__attachment-size">{{ formatAttachmentSize(item.size) }}</span>
            </div>
          </div>
          <button
            type="button"
            class="ai-composer__attachment-remove"
            :title="t('ai.panel.removeAttachment')"
            @click="removeAttachment(item.id)"
          >
            <X :size="12" />
          </button>
        </div>
      </div>

      <div v-if="showContext" class="ai-composer__meta">
        <button
          type="button"
          class="context-chip"
          :class="{ active: includeDocContext }"
          :disabled="disabled"
          @click="emit('toggle-context')"
        >
          <FileText :size="12" />
          {{ t('ai.panel.contextDoc') }}
        </button>
        <span v-if="hasSelection" class="context-chip context-chip--info">
          <Scissors :size="12" />
          {{ t('ai.panel.contextSelection') }}
        </span>
      </div>

      <div class="ai-composer__main">
        <button
          v-if="showAttach"
          type="button"
          class="ai-composer__attach"
          :disabled="disabled || streaming || !canAttachMore"
          :title="canAttachMore ? t('ai.panel.attach') : t('ai.errors.tooManyAttachments')"
          @click="openFilePicker"
        >
          <Paperclip :size="16" />
        </button>
        <input
          ref="fileInputRef"
          type="file"
          class="ai-composer__file-input"
          multiple
          :accept="acceptAttr"
          @change="onFileInputChange"
        />
        <textarea
          ref="textareaRef"
          v-model="input"
          class="ai-composer__field"
          :class="{ 'ai-composer__field--tall': rowCount > 1 }"
          :placeholder="placeholder ?? ''"
          :disabled="disabled"
          :rows="rowCount"
          @keydown="onKeydown"
          @input="resizeTextarea"
          @paste="onPaste"
        />
        <button
          type="button"
          class="ai-composer__action"
          :class="{ 'is-stop': streaming, 'is-ready': canSubmit }"
          :disabled="!canSubmit"
          :title="streaming ? t('ai.panel.stop') : t('ai.panel.send')"
          @click="onComposerClick"
        >
          <Square v-if="streaming" :size="13" fill="currentColor" />
          <Send v-else :size="15" />
        </button>
      </div>
    </div>

    <p v-if="showHint" class="ai-composer__hint">
      {{ t('ai.panel.inputHint') }} · {{ t('ai.panel.attachHint') }}
    </p>
  </div>
</template>

<style scoped>
.ai-composer {
  padding: 8px 12px 10px;
  background: transparent;
}

.ai-composer__shell {
  border-radius: 16px;
  background: var(--bg-editor);
  box-shadow: 0 2px 14px color-mix(in srgb, var(--text-primary) 7%, transparent);
  transition: box-shadow 0.18s ease, background 0.18s ease;
}

.ai-composer__shell.is-drag-over {
  background: color-mix(in srgb, var(--accent-color) 6%, var(--bg-editor));
  box-shadow: 0 4px 20px color-mix(in srgb, var(--accent-color) 16%, transparent);
}

.ai-composer__shell:focus-within {
  box-shadow: 0 4px 20px color-mix(in srgb, var(--accent-color) 14%, transparent);
}

.ai-composer__shell.is-streaming {
  box-shadow: 0 2px 16px color-mix(in srgb, var(--accent-color) 10%, transparent);
}

.ai-composer__shell.is-disabled {
  opacity: 0.65;
}

.ai-composer__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px 0;
}

.ai-composer__attachment {
  position: relative;
  border-radius: 10px;
  overflow: hidden;
  background: color-mix(in srgb, var(--text-primary) 5%, var(--bg-sidebar));
}

.ai-composer__attachment.is-image {
  width: 72px;
  height: 72px;
}

.ai-composer__attachment-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ai-composer__attachment-file {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 140px;
  max-width: 220px;
  padding: 8px 28px 8px 10px;
  color: var(--text-primary);
}

.ai-composer__attachment-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-composer__attachment-name {
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-composer__attachment-size {
  font-size: 10px;
  color: var(--text-secondary);
}

.ai-composer__attachment-remove {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--text-primary) 70%, #000);
  color: #fff;
  cursor: pointer;
  opacity: 0.88;
}

.ai-composer__attachment-remove:hover {
  opacity: 1;
}

.ai-composer__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 10px 12px 0;
}

.context-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-primary) 5%, var(--bg-sidebar));
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.context-chip:hover:not(:disabled) {
  background: color-mix(in srgb, var(--text-primary) 8%, var(--bg-sidebar));
  color: var(--text-primary);
}

.context-chip.active {
  background: color-mix(in srgb, var(--accent-color) 14%, var(--bg-sidebar));
  color: var(--accent-color);
}

.context-chip:disabled {
  cursor: not-allowed;
}

.context-chip--info {
  cursor: default;
  color: var(--text-primary);
}

.ai-composer__main {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 8px 10px 10px 12px;
}

.ai-composer__attach {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.ai-composer__attach:hover:not(:disabled) {
  background: color-mix(in srgb, var(--text-primary) 8%, var(--bg-sidebar));
  color: var(--text-primary);
}

.ai-composer__attach:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.ai-composer__file-input {
  display: none;
}

.ai-composer__field {
  flex: 1;
  min-width: 0;
  min-height: 22px;
  max-height: 140px;
  padding: 4px 0;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.55;
  font-family: inherit;
  resize: none;
  outline: none;
}

.ai-composer__field--tall {
  min-height: calc(1.55em * 2 + 8px);
}

.ai-composer__field::placeholder {
  color: var(--text-secondary);
  opacity: 0.75;
}

.ai-composer__field:disabled {
  cursor: not-allowed;
}

.ai-composer__action {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--text-primary) 8%, var(--bg-sidebar));
  color: var(--text-secondary);
  cursor: not-allowed;
  transition:
    background 0.15s,
    color 0.15s,
    transform 0.12s;
}

.ai-composer__action.is-ready {
  background: var(--accent-color);
  color: #fff;
  cursor: pointer;
}

.ai-composer__action.is-ready:hover {
  opacity: 0.92;
  transform: scale(1.04);
}

.ai-composer__action.is-stop {
  background: color-mix(in srgb, var(--text-primary) 10%, var(--bg-sidebar));
  color: var(--text-primary);
  cursor: pointer;
}

.ai-composer__action.is-stop:hover {
  background: color-mix(in srgb, #ef4444 12%, var(--bg-sidebar));
  color: #ef4444;
}

.ai-composer__hint {
  margin: 6px 4px 0;
  font-size: 10px;
  color: var(--text-secondary);
  opacity: 0.7;
  text-align: center;
}
</style>
