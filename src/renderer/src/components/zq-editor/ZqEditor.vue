<script setup lang="ts">
import type { JSONContent } from '@tiptap/vue-3';

import type { FileUploadOptions } from './types';

import { nextTick, onBeforeUnmount, onMounted, ref, computed, provide } from 'vue';

import { isTextSelection } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { EditorContent } from '@tiptap/vue-3';
import { BubbleMenu } from '@tiptap/vue-3/menus';

import { ZqMessage } from '@/components/ui';
import { $t } from './utils/i18n';

import { useZqEditor } from './composables/use-editor';
import { useFileUpload } from './composables/use-file-upload';
import { normalizeMdAssetSettings, mdAssetStoredSrc } from '../../../../shared/markdown-assets';
import BubbleToolbar from './menus/BubbleToolbar.vue';
import DragHandleMenu from './menus/DragHandleMenu.vue';
import EmojiPicker from './menus/EmojiPicker.vue';
import ImageInsertDialog from './menus/ImageInsertDialog.vue';
import SearchReplacePanel from './menus/SearchReplacePanel.vue';
import TableContextMenu from './menus/TableContextMenu.vue';
import TableFloatingToolbar from './menus/TableFloatingToolbar.vue';
import TableHandles from './menus/TableHandles.vue';
import AiInlinePreviewCard from '@/components/ai/AiInlinePreviewCard.vue';
import { useAi } from '@/composables/useAi';
import { useI18n } from 'vue-i18n';
import { translateTargetForLocale } from '../../../../shared/ai/prompts';

import 'katex/dist/katex.min.css';
import './styles/editor.scss';
import './styles/code-themes.scss';

interface Props {
  modelValue?: JSONContent | string;
  mode?: 'compact' | 'full';
  placeholder?: string;
  disabled?: boolean;
  readonly?: boolean;
  minHeight?: number | string;
  maxHeight?: number | string;
  uploadOptions?: FileUploadOptions;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: undefined,
  mode: 'compact',
  placeholder: '',
  disabled: false,
  readonly: false,
  minHeight: 200,
  maxHeight: 600,
  uploadOptions: undefined,
});

const emit = defineEmits<{
  change: [value: JSONContent];
  'update:modelValue': [value: JSONContent];
  ready: [editor: any];
  focus: [event: FocusEvent];
  blur: [event: FocusEvent];
  aiAction: [
    actionId: import('../../../../shared/ai/types').AiActionId,
    selectedText: string,
    options?: { polishStyle?: import('../../../../shared/ai/types').AiPolishStyleId },
  ];
  deepRewrite: [selectedText: string];
  openAiPanel: [];
  runAiDefault: [];
  needAiSetup: [];
}>();

const { locale, t } = useI18n();
const {
  inlinePreview,
  streamingText,
  isStreaming,
  regenerateInlinePreview,
  acceptInlinePreview,
  discardInlinePreview,
  cancelAiStream,
  setInlinePreviewViewMode,
  toggleInlinePreviewShowOriginal,
  openRewritePanel,
} = useAi();

const editorContainerRef = ref<HTMLElement>();

const {
  editor,
  editorStyle,
  getJSON,
  getHTML,
  getText,
  getMarkdown,
  setContent,
  clear,
  focus,
  isEmpty,
} = useZqEditor({ props, emit });

const mdDocPath = computed(() => props.uploadOptions?.getDocPath?.() ?? null);
const isMdDocument = computed(() => props.uploadOptions?.isMdDocument?.() ?? true);

provide('mdDocPath', mdDocPath);
provide('isMdDocument', isMdDocument);

const { handleFile, handleDrop, handlePaste } = useFileUpload(
  () => editor.value,
  props.uploadOptions,
);

function isPosInCodeBlock(state: { doc: any }, pos: number): boolean {
  const $pos = state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === 'codeBlock') return true;
  }
  return false;
}

function shouldShowBubble({ state, from, to }: { state: any; from: number; to: number }) {
  const { selection } = state;
  if (selection.empty || !isTextSelection(selection)) return false;
  if (isPosInCodeBlock(state, from) || isPosInCodeBlock(state, to)) return false;
  const text = state.doc.textBetween(from, to, ' ');
  return text.trim().length > 0;
}

function bubbleMenuAppendTo(): HTMLElement {
  return document.body;
}

const bubbleMenuOptions = {
  strategy: 'fixed' as const,
  placement: 'top' as const,
  offset: 8,
  flip: true,
  shift: { padding: 8 },
};

function onCustomUpload(e: Event) {
  const detail = (e as CustomEvent).detail;
  if (detail?.file) {
    handleFile(detail.file);
  }
}

const showImageInsertDialog = ref(false);

function onOpenImageSelector() {
  if (!editor.value) return;
  showImageInsertDialog.value = true;
}

function closeImageInsertDialog() {
  showImageInsertDialog.value = false;
}

async function onOpenFileSelector(e: Event) {
  if (!editor.value) return;
  const detail = (e as CustomEvent).detail;
  const mode: 'file' | 'video' | 'audio' = detail?.mode || 'file';

  try {
    const filters =
      mode === 'video'
        ? [{ name: 'Videos', extensions: ['mp4', 'webm', 'ogg', 'mov'] }]
        : mode === 'audio'
          ? [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a', 'webm', 'opus'] }]
          : [];
    const docPath = mdDocPath.value;
    let result = null;

    if (docPath && isMdDocument.value) {
      const settings = await window.electron.getSettings();
      const assetSettings = normalizeMdAssetSettings(settings);
      if (assetSettings.mdAssetMode === 'relative' && window.electron.openLocalFileForDoc) {
        result = await window.electron.openLocalFileForDoc({
          docPath,
          settings: assetSettings,
          filters,
        });
      }
    }

    if (!result) {
      result = await window.electron.openLocalFile({ filters });
    }
    if (!result) return;

    const src = mdAssetStoredSrc(result);
    if (mode === 'video') {
      editor.value.chain().focus().setVideoBlock({ src, id: result.id }).run();
    } else if (mode === 'audio') {
      editor.value.chain().focus().setAudioBlock({ src, id: result.id }).run();
    } else {
      editor.value.chain().focus().setAttachmentBlock({
        id: result.id,
        name: result.name,
        size: result.size || 0,
        type: '',
        url: src,
      }).run();
    }
  } catch {
    ZqMessage.error($t('zq-editor.upload.uploadFailed'));
  }
}

// --- Search & Replace ---
const showSearchPanel = ref(false);
const searchPanelRef = ref<InstanceType<typeof SearchReplacePanel>>();

function onOpenSearch(e: Event) {
  const detail = (e as CustomEvent).detail;
  showSearchPanel.value = true;
  nextTick(() => {
    searchPanelRef.value?.open({
      showReplace: detail?.showReplace ?? false,
    });
  });
}

function onCloseSearch() {
  showSearchPanel.value = false;
}

// --- Emoji Picker (from slash command) ---
const showSlashEmojiPicker = ref(false);

function onOpenEmojiPicker() {
  showSlashEmojiPicker.value = true;
}

function onCloseEmojiPicker() {
  showSlashEmojiPicker.value = false;
}

// --- Table Context Menu ---
const showTableContextMenu = ref(false);
const tableContextMenuPosition = ref({ x: 0, y: 0 });
const tableContextMenuCell = ref<HTMLElement | null>(null);

function onTableRightMouseDown(e: MouseEvent) {
  if (e.button !== 2 || !editor.value) return;

  const target = e.target as HTMLElement;
  if (!target.closest('td, th')) return;

  const { state } = editor.value.view;
  if (state.selection instanceof CellSelection) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}

function onTableContextMenu(e: MouseEvent) {
  if (!editor.value || props.disabled || props.readonly) return;

  const target = e.target as HTMLElement;
  const cell = target.closest('td, th') as HTMLElement | null;
  const table = target.closest('table') as HTMLElement | null;

  if (!cell || !table) return;

  e.preventDefault();
  e.stopPropagation();

  const { state } = editor.value.view;
  if (!(state.selection instanceof CellSelection)) {
    const pos = editor.value.view.posAtDOM(cell, 0);
    if (pos >= 0) {
      editor.value.chain().focus().setTextSelection(pos).run();
    }
  }

  tableContextMenuPosition.value = { x: e.clientX, y: e.clientY };
  tableContextMenuCell.value = cell;
  showTableContextMenu.value = true;
}

function closeTableContextMenu() {
  showTableContextMenu.value = false;
  tableContextMenuCell.value = null;
}

function onOpenAiPanel() {
  emit('openAiPanel');
}

function onRunAiDefault() {
  emit('runAiDefault');
}

function onAiAction(
  actionId: import('../../../../shared/ai/types').AiActionId,
  selectedText: string,
  options?: { polishStyle?: import('../../../../shared/ai/types').AiPolishStyleId },
) {
  emit('aiAction', actionId, selectedText, options);
}

function onDeepRewrite(selectedText: string) {
  emit('deepRewrite', selectedText);
}

function onNeedAiSetup() {
  emit('needAiSetup');
}

async function onInlineRegenerate() {
  try {
    await regenerateInlinePreview({
      translateTargetLanguage:
        inlinePreview.value?.actionId === 'translate'
          ? translateTargetForLocale(locale.value)
          : undefined,
    });
  } catch (e: any) {
    const msg = e?.message || '';
    if (msg === 'Busy') ZqMessage.warning(t('ai.errors.busy'));
    else if (msg === 'AI not configured' || msg === 'API key not configured') {
      ZqMessage.warning(t('ai.errors.notConfigured'));
    } else if (msg === 'Cancelled') return;
    else ZqMessage.error(msg || t('ai.errors.generic'));
  }
}

function onInlineDeepRewrite() {
  const preview = inlinePreview.value;
  if (!preview) return
  try {
    openRewritePanel(preview.originalText, 'rewrite')
  } catch (e: any) {
    if (e?.message === 'Busy') ZqMessage.warning(t('ai.errors.busy'));
  }
}

onMounted(() => {
  const el = editorContainerRef.value;
  if (el) {
    el.addEventListener('zq-editor:upload-file', onCustomUpload);
    el.addEventListener('zq-editor:open-image-selector', onOpenImageSelector as EventListener);
    el.addEventListener('zq-editor:open-file-selector', onOpenFileSelector as EventListener);
    el.addEventListener('zq-editor:open-emoji-picker', onOpenEmojiPicker as EventListener);
    el.addEventListener('zq-editor:open-search', onOpenSearch as EventListener);
    el.addEventListener('zq-editor:open-ai-panel', onOpenAiPanel as EventListener);
    el.addEventListener('zq-editor:run-ai-default', onRunAiDefault as EventListener);
    el.addEventListener('mousedown', onTableRightMouseDown as EventListener, true);
    el.addEventListener('contextmenu', onTableContextMenu as EventListener);
  }
});

onBeforeUnmount(() => {
  const el = editorContainerRef.value;
  if (el) {
    el.removeEventListener('zq-editor:upload-file', onCustomUpload);
    el.removeEventListener('zq-editor:open-image-selector', onOpenImageSelector as EventListener);
    el.removeEventListener('zq-editor:open-file-selector', onOpenFileSelector as EventListener);
    el.removeEventListener('zq-editor:open-emoji-picker', onOpenEmojiPicker as EventListener);
    el.removeEventListener('zq-editor:open-search', onOpenSearch as EventListener);
    el.removeEventListener('zq-editor:open-ai-panel', onOpenAiPanel as EventListener);
    el.removeEventListener('zq-editor:run-ai-default', onRunAiDefault as EventListener);
    el.removeEventListener('mousedown', onTableRightMouseDown as EventListener, true);
    el.removeEventListener('contextmenu', onTableContextMenu as EventListener);
  }
});

defineExpose({
  getEditor: () => editor.value,
  getJSON,
  getHTML,
  getText,
  getMarkdown,
  setContent,
  clear,
  focus,
  isEmpty,
});
</script>

<template>
  <div
    ref="editorContainerRef"
    class="zq-editor"
    :class="{
      'zq-editor--full': mode === 'full',
      'zq-editor--compact': mode === 'compact',
    }"
    @drop.prevent="handleDrop"
    @dragover.prevent
    @paste="handlePaste"
  >
    <!-- Bubble menu -->
    <BubbleMenu
      v-if="editor && !disabled && !readonly"
      :editor="editor"
      :append-to="bubbleMenuAppendTo"
      :options="bubbleMenuOptions"
      :should-show="shouldShowBubble"
      class="zq-editor__bubble"
    >
      <BubbleToolbar
        :editor="editor"
        @ai-action="onAiAction"
        @deep-rewrite="onDeepRewrite"
        @need-ai-setup="onNeedAiSetup"
      />
    </BubbleMenu>

    <AiInlinePreviewCard
      v-if="editor"
      :editor="editor"
      :preview="inlinePreview"
      :streaming-text="streamingText"
      :is-streaming="isStreaming"
      @discard="discardInlinePreview"
      @regenerate="onInlineRegenerate"
      @stop="cancelAiStream"
      @accept="acceptInlinePreview"
      @toggle-original="toggleInlinePreviewShowOriginal"
      @set-view-mode="setInlinePreviewViewMode"
      @deep-rewrite="onInlineDeepRewrite"
    />

    <!-- Search & Replace panel -->
    <Teleport to="body">
      <SearchReplacePanel
        v-if="showSearchPanel && editor"
        ref="searchPanelRef"
        :editor="editor"
        @close="onCloseSearch"
      />
    </Teleport>

    <!-- Editor content -->
    <div class="zq-editor__content">
      <EditorContent
        :editor="editor"
        :style="editorStyle"
        class="zq-editor__wrapper"
      />
    </div>

    <!-- Drag handle menu -->
    <DragHandleMenu v-if="editor" :editor="editor" />

    <!-- Table handles -->
    <TableHandles v-if="editor" :editor="editor" />

    <!-- Table floating toolbar -->
    <TableFloatingToolbar
      v-if="editor && !disabled && !readonly"
      :editor="editor"
    />

    <!-- Table context menu (right-click) -->
    <Teleport to="body">
      <TableContextMenu
        v-if="showTableContextMenu && editor && tableContextMenuCell"
        :editor="editor"
        :position="tableContextMenuPosition"
        :cell-element="tableContextMenuCell"
        @close="closeTableContextMenu"
      />
    </Teleport>

    <!-- Emoji picker (from slash command) -->
    <Teleport to="body">
      <div
        v-if="showSlashEmojiPicker && editor"
        class="zq-editor__emoji-overlay"
        @click.self="onCloseEmojiPicker"
      >
        <div class="zq-editor__emoji-panel">
          <EmojiPicker :editor="editor" @close="onCloseEmojiPicker" />
        </div>
      </div>
    </Teleport>

    <!-- Insert image: local file or image URL -->
    <Teleport to="body">
      <div
        v-if="showImageInsertDialog && editor"
        class="zq-editor__image-insert-overlay"
        @click.self="closeImageInsertDialog"
      >
        <ImageInsertDialog
          :editor="editor"
          :doc-path="mdDocPath"
          :is-md-document="isMdDocument"
          @close="closeImageInsertDialog"
        />
      </div>
    </Teleport>
  </div>
</template>

<style>
/* BubbleMenu is teleported to document.body — needs global z-index above AI side panel */
.zq-editor__bubble {
  z-index: 1400;
}
.zq-editor__emoji-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.1);
}

.zq-editor__emoji-panel {
  background: var(--bg-editor);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
}

.zq-editor__image-insert-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.1);
}
</style>
