import { ref, computed, shallowRef } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import type { AppSettings } from '../../../preload/index'
import type {
  AiActionId,
  AiApplyMode,
  AiChatAttachment,
  AiChatMessage,
  AiChatRequest,
  AiEditorContext,
  AiFullDocPolishSession,
  AiInlinePreviewState,
  AiInlinePreviewViewMode,
  AiPanelMode,
  AiPolishStyleId,
  AiRevisionChange,
  AiSettingsFields,
  AiWeixinHtmlSession,
} from '../../../shared/ai/types'
import { DEFAULT_AI_SETTINGS } from '../../../shared/ai/types'
import { isVisionCapableModel, sanitizeMessageAttachmentsForModel, cloneChatAttachments } from '../../../shared/ai/attachments'
import {
  ACTION_PROMPTS,
  buildActionUserPrompt,
  buildDocContextBlock,
  buildWeixinHtmlChatUserPrompt,
  buildWeixinHtmlContinueUserPrompt,
  buildWeixinHtmlUserPrompt,
  CHAT_SYSTEM_PROMPT,
  applyHtmlPatches,
  extractHtmlFromChatReply,
  extractHtmlPatches,
  FULL_DOC_POLISH_SYSTEM,
  isWeixinHtmlLikelyTruncated,
  isWeixinHtmlPatchReplyIncomplete,
  mergeWeixinHtmlContinuation,
  sanitizeWeixinHtml,
  WEIXIN_HTML_CHAT_SYSTEM,
  WEIXIN_HTML_CONTINUE_LIMIT,
  WEIXIN_HTML_MIN_MAX_TOKENS,
  WEIXIN_HTML_SYSTEM,
} from '../../../shared/ai/prompts'
import { DEFAULT_AI_ACTION } from '../../../shared/ai/actions'
import { computeInlinePreviewAnchor } from './useAiInlinePreview'
import { collectDocTextBlocks, parseFullDocPolishResponse } from './useAiFullDocPolish'
import { presetRequiresApiKey } from '../../../shared/ai/providers'
import {
  migrateAiCatalog,
  normalizeManagedModels,
  normalizeProviders,
  resolveActiveAiConfig,
  setDefaultManagedModel,
} from '../../../shared/ai/models'

export interface AiChatThreadMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  attachments?: AiChatAttachment[]
  streaming?: boolean
  failed?: boolean
}

const PANEL_OPEN_KEY = 'zq-ai-panel-open'
const PANEL_WIDTH_KEY = 'zq-ai-panel-width'

const aiSettings = ref<AiSettingsFields>({ ...DEFAULT_AI_SETTINGS })
const hasApiKey = ref(false)
const streamingText = ref('')
const isStreaming = ref(false)
const error = ref<string | null>(null)
const panelOpen = ref(localStorage.getItem(PANEL_OPEN_KEY) === '1')
const panelWidth = ref(Number(localStorage.getItem(PANEL_WIDTH_KEY)) || 360)
const chatMessages = ref<AiChatThreadMessage[]>([])
const includeDocContext = ref(DEFAULT_AI_SETTINGS.aiIncludeDocContext)
const inlinePreview = ref<AiInlinePreviewState | null>(null)
const panelMode = ref<AiPanelMode>('chat')
const rewriteSeed = ref<{ selectedText: string; actionId: AiActionId } | null>(null)
const fullDocSession = ref<AiFullDocPolishSession | null>(null)
const weixinHtmlSession = ref<AiWeixinHtmlSession | null>(null)
const weixinHtmlWorkspaceOpen = ref(false)
const weixinHtmlChatMessages = ref<AiChatThreadMessage[]>([])
const coWriteSuggestion = ref<string | null>(null)
const coWriteLoading = ref(false)
let coWriteRequestSeq = 0
/** Prevents double-start before session/streaming flags flip. */
let weixinHtmlStartLock = false

let currentRequestId: string | null = null
let cancelPending = false
/** Last stream finish_reason (`length`, `stop`, …) when the provider reports it. */
let lastStreamFinishReason: string | null = null
let boundEditor = shallowRef<Editor | null>(null)
let getFileNameFn: (() => string) | null = null

function notifyStreamStarted(id: string): void {
  if (streamRequestId === id) return
  streamRequestId = id
  currentRequestId = id
  if (cancelPending && window.electron?.ai) {
    cancelPending = false
    void window.electron.ai.cancelStream(id)
  }
}

let streamRequestId: string | null = null

const isAiReady = computed(() => {
  if (!aiSettings.value.aiEnabled) return false
  const active = resolveActiveAiConfig(migrateAiCatalog(aiSettings.value))
  if (!active?.baseUrl.trim() || !active.model.trim()) return false
  if (active.provider === 'ollama') return true
  return hasApiKey.value
})

const isActiveModelVisionCapable = computed(() => {
  const active = resolveActiveAiConfig(migrateAiCatalog(aiSettings.value))
  return active ? isVisionCapableModel(active.model) : false
})

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function buildChatRequest(overrides?: Partial<AiChatRequest>): AiChatRequest {
  const active = resolveActiveAiConfig(migrateAiCatalog(aiSettings.value))
  if (!active) {
    return {
      temperature: aiSettings.value.aiTemperature,
      maxTokens: aiSettings.value.aiMaxTokens,
      messages: [],
      ...overrides,
    }
  }
  return {
    provider: active.provider,
    providerPreset: active.providerPreset,
    providerProfileId: active.providerProfileId,
    baseUrl: active.baseUrl,
    model: active.model,
    temperature: aiSettings.value.aiTemperature,
    maxTokens: aiSettings.value.aiMaxTokens,
    messages: [],
    ...overrides,
  }
}

/** Use explicit provider/model fields for settings-page probes. */
function buildChatRequestFromDraft(
  draft?: Partial<
    Pick<AiChatRequest, 'provider' | 'providerPreset' | 'providerProfileId' | 'baseUrl' | 'model'>
  >,
): AiChatRequest {
  const s = aiSettings.value
  return {
    provider: draft?.provider ?? s.aiProvider,
    providerPreset: draft?.providerPreset ?? s.aiProviderPreset,
    providerProfileId: draft?.providerProfileId,
    baseUrl: draft?.baseUrl ?? s.aiBaseUrl,
    model: draft?.model ?? s.aiModel,
    temperature: s.aiTemperature,
    maxTokens: s.aiMaxTokens,
    messages: [],
  }
}

export function bindAiEditor(editor: Editor | null, getFileName?: () => string): void {
  boundEditor.value = editor
  if (getFileName) getFileNameFn = getFileName
}

export function buildEditorContext(editor?: Editor | null): AiEditorContext {
  const ed = editor ?? boundEditor.value
  if (!ed) {
    return {
      selectedText: '',
      selectionFrom: 0,
      selectionTo: 0,
      hasSelection: false,
      documentMarkdown: '',
      fileName: getFileNameFn?.() ?? '',
    }
  }

  const { from, to, empty } = ed.state.selection
  const selectedText = empty ? '' : ed.state.doc.textBetween(from, to, '\n')
  const documentMarkdown =
    (ed.storage as any)?.markdown?.getMarkdown?.() ?? ed.getText()

  return {
    selectedText,
    selectionFrom: from,
    selectionTo: to,
    hasSelection: !empty && selectedText.trim().length > 0,
    documentMarkdown,
    fileName: getFileNameFn?.() ?? '',
  }
}

function truncateDoc(markdown: string, maxChars: number): string {
  const trimmed = markdown.trim()
  if (trimmed.length <= maxChars) return trimmed
  return trimmed.slice(0, maxChars)
}

function buildChatMessages(
  userInput: string,
  userAttachments: AiChatAttachment[] | undefined,
  history: AiChatThreadMessage[],
  ctx?: AiEditorContext,
): AiChatMessage[] {
  const active = resolveActiveAiConfig(migrateAiCatalog(aiSettings.value))
  const visionCapable = active ? isVisionCapableModel(active.model) : false
  const messages: AiChatMessage[] = [{ role: 'system', content: CHAT_SYSTEM_PROMPT }]

  if (includeDocContext.value && ctx?.documentMarkdown) {
    const block = buildDocContextBlock(
      truncateDoc(ctx.documentMarkdown, aiSettings.value.aiDocContextMaxChars),
      aiSettings.value.aiDocContextMaxChars,
    )
    if (block) messages.push({ role: 'system', content: block })
  }

  if (ctx?.hasSelection && aiSettings.value.aiSendSelectionByDefault) {
    messages.push({
      role: 'system',
      content: `Current selection:\n\n---\n\n${ctx.selectedText}`,
    })
  }

  const recent = history
    .filter(
      (m) =>
        !m.streaming &&
        !m.failed &&
        (m.content.trim() || (m.attachments?.length ?? 0) > 0),
    )
    .slice(-12)
  for (const msg of recent) {
    messages.push(
      sanitizeMessageAttachmentsForModel(
        {
          role: msg.role,
          content: msg.content,
          attachments: msg.attachments,
        },
        visionCapable,
      ),
    )
  }

  messages.push(
    sanitizeMessageAttachmentsForModel(
      {
        role: 'user',
        content: userInput,
        attachments: userAttachments,
      },
      visionCapable,
    ),
  )
  return messages
}

function weixinHtmlMaxTokens(): number {
  return Math.max(aiSettings.value.aiMaxTokens || 0, WEIXIN_HTML_MIN_MAX_TOKENS)
}

function isAiStreamCancelled(): boolean {
  return error.value === 'Cancelled' || cancelPending
}

function markAiStreamCancelled(): void {
  cancelPending = true
  error.value = 'Cancelled'
}

async function runStream(
  messages: AiChatMessage[],
  onUpdate?: (text: string) => void,
  options?: {
    maxTokens?: number
    /** Nested WeChat auto-continue round: keep outer isStreaming=true. */
    continueSession?: boolean
  },
): Promise<string> {
  if (!window.electron?.ai) {
    throw new Error('AI not available')
  }
  if (isStreaming.value && !options?.continueSession) {
    throw new Error('Busy')
  }
  // Nested continue must not start a new provider request after stop.
  if (options?.continueSession && isAiStreamCancelled()) {
    markAiStreamCancelled()
    return ''
  }

  const owning = !options?.continueSession
  if (owning) {
    streamingText.value = ''
    isStreaming.value = true
    error.value = null
    cancelPending = false
  }
  lastStreamFinishReason = null

  let result = ''
  streamRequestId = null
  const req = buildChatRequest(
    options?.maxTokens != null ? { maxTokens: options.maxTokens } : undefined,
  )

  try {
    await window.electron.ai.chatStream(
      messages,
      req,
      (chunk) => {
        if (!streamRequestId) {
          notifyStreamStarted(chunk.requestId)
        } else if (chunk.requestId !== streamRequestId) {
          return
        }

        if (chunk.finishReason) {
          lastStreamFinishReason = chunk.finishReason
        }

        if (chunk.delta) {
          result += chunk.delta
          streamingText.value = result
          onUpdate?.(result)
        }

        // Preload resolves (does not reject) on Cancelled — record it here so
        // callers can skip auto-continue / Truncated handling after stop.
        if (chunk.done && chunk.error === 'Cancelled') {
          markAiStreamCancelled()
        }
      },
      notifyStreamStarted,
    )

    // Don't trim continue rounds — leading/trailing spaces may be mid-token HTML
    return options?.continueSession ? result : result.trim()
  } catch (e: any) {
    error.value = e?.message || String(e)
    if (error.value === 'Cancelled') {
      cancelPending = true
      return options?.continueSession ? result : result.trim()
    }
    throw e
  } finally {
    currentRequestId = null
    streamRequestId = null
    if (owning) {
      isStreaming.value = false
      // Keep cancelPending when Cancelled so a follow-up continue check still sees it
      // until the owning weixin/chat flow finishes; clear only on clean completion.
      if (error.value !== 'Cancelled') {
        cancelPending = false
      }
    }
  }
}

/**
 * Auto-continue truncated WeChat HTML the mainstream way:
 * keep prior assistant text intact and APPEND only the continuation tokens.
 */
async function continueWeixinHtmlUntilComplete(
  partialHtml: string,
  onHtml: (html: string) => void,
  options?: { rawPrefix?: string; onRaw?: (raw: string) => void },
): Promise<{ html: string; rawText: string; truncated: boolean; cancelled: boolean }> {
  let html = sanitizeWeixinHtml(partialHtml)
  // Raw stream text we append to — never rewrite / replace earlier tokens
  let rawAccum = (options?.rawPrefix ?? partialHtml).trimEnd()
  let finishReason = lastStreamFinishReason
  let round = 0
  let liveHtml = html
  let liveRaw = rawAccum

  if (isAiStreamCancelled()) {
    markAiStreamCancelled()
    return { html, rawText: rawAccum, truncated: false, cancelled: true }
  }
  if (!isWeixinHtmlLikelyTruncated(html || rawAccum, finishReason)) {
    return { html, rawText: rawAccum, truncated: false, cancelled: false }
  }

  isStreaming.value = true
  if (weixinHtmlSession.value) {
    weixinHtmlSession.value = {
      ...weixinHtmlSession.value,
      html,
      rawText: html,
      streaming: true,
      error: undefined,
    }
  }

  try {
    while (
      round < WEIXIN_HTML_CONTINUE_LIMIT &&
      isWeixinHtmlLikelyTruncated(html || rawAccum, finishReason) &&
      !isAiStreamCancelled()
    ) {
      round += 1
      const prefixRaw = rawAccum
      const prefixHtml = html
      // Cap assistant context while continuing from the real cut-off (append still uses full prefixRaw)
      const clipped = prefixRaw.length > 12000
      const assistantContext = clipped ? prefixRaw.slice(-12000) : prefixRaw

      const messages: AiChatMessage[] = [
        { role: 'system', content: WEIXIN_HTML_SYSTEM },
        { role: 'assistant', content: assistantContext },
        {
          role: 'user',
          content: buildWeixinHtmlContinueUserPrompt({ contextClipped: clipped }),
        },
      ]

      const contRaw = await runStream(
        messages,
        (partial) => {
          // Live preview: append continuation onto frozen prefix (not a full rewrite)
          liveRaw = prefixRaw + partial
          liveHtml = mergeWeixinHtmlContinuation(prefixHtml, partial)
          onHtml(liveHtml)
          options?.onRaw?.(liveRaw)
        },
        { maxTokens: weixinHtmlMaxTokens(), continueSession: true },
      )
      // Always take the continue round's finish_reason (even on no-progress / empty)
      finishReason = lastStreamFinishReason
      if (isAiStreamCancelled()) {
        markAiStreamCancelled()
        return { html: liveHtml, rawText: liveRaw, truncated: false, cancelled: true }
      }

      if (!contRaw.trim()) break

      // Append-only: prior tokens stay untouched
      rawAccum = prefixRaw + contRaw
      liveRaw = rawAccum
      const merged = mergeWeixinHtmlContinuation(prefixHtml, contRaw)
      const extracted = extractHtmlFromChatReply(rawAccum) || ''
      // Prefer re-extract only when it is a strict prefix extension (avoid wholesale replace)
      const probeLen = Math.min(80, prefixHtml.length)
      const probe = probeLen > 0 ? prefixHtml.slice(0, probeLen) : ''
      const extractExtendsPrior =
        extracted.length > merged.length &&
        extracted.length > prefixHtml.length &&
        (!probe || extracted.startsWith(probe))
      const nextHtml = extractExtendsPrior ? extracted : merged

      if (!nextHtml || nextHtml === prefixHtml || nextHtml.length <= prefixHtml.length) break

      html = nextHtml
      liveHtml = html
      onHtml(html)
    }
  } finally {
    isStreaming.value = false
    currentRequestId = null
    streamRequestId = null
    // Preserve Cancelled for callers; clear the latch only when not cancelled
    if (!isAiStreamCancelled()) {
      cancelPending = false
    } else {
      markAiStreamCancelled()
    }
  }

  const cancelled = isAiStreamCancelled()
  if (cancelled) markAiStreamCancelled()
  return {
    html: cancelled ? liveHtml : html,
    rawText: cancelled ? liveRaw : rawAccum,
    truncated: !cancelled && isWeixinHtmlLikelyTruncated(html || rawAccum, finishReason),
    cancelled,
  }
}

/**
 * Auto-continue truncated html-patch refine replies (append-only), then re-parse patches.
 * Unlike full-HTML continue, we do not merge HTML fragments — only extend the raw reply.
 */
async function continueWeixinHtmlPatchReplyUntilComplete(
  rawPrefix: string,
  onRaw: (raw: string) => void,
): Promise<{ rawText: string; truncated: boolean; cancelled: boolean }> {
  let rawAccum = rawPrefix.trimEnd()
  let round = 0
  let liveRaw = rawAccum

  if (isAiStreamCancelled()) {
    markAiStreamCancelled()
    return { rawText: rawAccum, truncated: false, cancelled: true }
  }
  if (!isWeixinHtmlPatchReplyIncomplete(rawAccum)) {
    return { rawText: rawAccum, truncated: false, cancelled: false }
  }

  isStreaming.value = true
  try {
    while (
      round < WEIXIN_HTML_CONTINUE_LIMIT &&
      isWeixinHtmlPatchReplyIncomplete(rawAccum) &&
      !isAiStreamCancelled()
    ) {
      round += 1
      const prefixRaw = rawAccum
      const clipped = prefixRaw.length > 12000
      const assistantContext = clipped ? prefixRaw.slice(-12000) : prefixRaw

      const messages: AiChatMessage[] = [
        { role: 'system', content: WEIXIN_HTML_CHAT_SYSTEM },
        { role: 'assistant', content: assistantContext },
        {
          role: 'user',
          content: buildWeixinHtmlContinueUserPrompt({
            contextClipped: clipped,
            patchMode: true,
          }),
        },
      ]

      const contRaw = await runStream(
        messages,
        (partial) => {
          liveRaw = prefixRaw + partial
          onRaw(liveRaw)
        },
        { maxTokens: weixinHtmlMaxTokens(), continueSession: true },
      )
      if (isAiStreamCancelled()) {
        markAiStreamCancelled()
        return { rawText: liveRaw, truncated: false, cancelled: true }
      }
      if (!contRaw.trim()) break

      rawAccum = prefixRaw + contRaw
      liveRaw = rawAccum
      onRaw(rawAccum)

      // No progress toward closing patches — stop to avoid loops
      if (rawAccum.length <= prefixRaw.length) break
    }
  } finally {
    isStreaming.value = false
    currentRequestId = null
    streamRequestId = null
    if (!isAiStreamCancelled()) {
      cancelPending = false
    } else {
      markAiStreamCancelled()
    }
  }

  const cancelled = isAiStreamCancelled()
  if (cancelled) markAiStreamCancelled()
  const finalRaw = cancelled ? liveRaw : rawAccum
  return {
    rawText: finalRaw,
    // Only flag Truncated when patches/fences are still incomplete — a clean
    // stop after max_tokens with closed fences is fine.
    truncated: !cancelled && isWeixinHtmlPatchReplyIncomplete(finalRaw),
    cancelled,
  }
}

function buildAiFieldsFromApp(settings: AppSettings): AiSettingsFields {
  return {
    aiEnabled: settings.aiEnabled ?? DEFAULT_AI_SETTINGS.aiEnabled,
    aiProviders: normalizeProviders(settings.aiProviders),
    aiProvider: settings.aiProvider ?? DEFAULT_AI_SETTINGS.aiProvider,
    aiProviderPreset:
      (settings.aiProviderPreset as AiSettingsFields['aiProviderPreset']) ??
      DEFAULT_AI_SETTINGS.aiProviderPreset,
    aiBaseUrl: settings.aiBaseUrl ?? DEFAULT_AI_SETTINGS.aiBaseUrl,
    aiModel: settings.aiModel ?? '',
    aiManagedModels: normalizeManagedModels(settings.aiManagedModels),
    aiDefaultModelId: settings.aiDefaultModelId ?? DEFAULT_AI_SETTINGS.aiDefaultModelId,
    aiTemperature: settings.aiTemperature ?? DEFAULT_AI_SETTINGS.aiTemperature,
    aiMaxTokens: settings.aiMaxTokens ?? DEFAULT_AI_SETTINGS.aiMaxTokens,
    aiIncludeDocContext:
      settings.aiIncludeDocContext ?? DEFAULT_AI_SETTINGS.aiIncludeDocContext,
    aiDocContextMaxChars:
      settings.aiDocContextMaxChars ?? DEFAULT_AI_SETTINGS.aiDocContextMaxChars,
    aiSendSelectionByDefault:
      settings.aiSendSelectionByDefault ?? DEFAULT_AI_SETTINGS.aiSendSelectionByDefault,
    aiCoWriteEnabled: settings.aiCoWriteEnabled ?? DEFAULT_AI_SETTINGS.aiCoWriteEnabled,
    aiCoWriteDelayMs: settings.aiCoWriteDelayMs ?? DEFAULT_AI_SETTINGS.aiCoWriteDelayMs,
    aiCoWriteMaxContextChars:
      settings.aiCoWriteMaxContextChars ?? DEFAULT_AI_SETTINGS.aiCoWriteMaxContextChars,
    aiFullDocMaxChars: settings.aiFullDocMaxChars ?? DEFAULT_AI_SETTINGS.aiFullDocMaxChars,
    aiDoubleCtrlShortcut:
      settings.aiDoubleCtrlShortcut ?? DEFAULT_AI_SETTINGS.aiDoubleCtrlShortcut,
  }
}

function aiCatalogNeedsPersist(before: AiSettingsFields, migrated: AiSettingsFields): boolean {
  return (
    JSON.stringify(before.aiProviders) !== JSON.stringify(migrated.aiProviders) ||
    JSON.stringify(before.aiManagedModels) !== JSON.stringify(migrated.aiManagedModels) ||
    before.aiDefaultModelId !== migrated.aiDefaultModelId ||
    before.aiProvider !== migrated.aiProvider ||
    before.aiProviderPreset !== migrated.aiProviderPreset ||
    before.aiBaseUrl !== migrated.aiBaseUrl ||
    before.aiModel !== migrated.aiModel
  )
}

async function refreshActiveApiKeyStatus(): Promise<void> {
  if (!window.electron?.ai) return
  const active = resolveActiveAiConfig(aiSettings.value)
  if (!active || active.provider === 'ollama') {
    hasApiKey.value = true
    return
  }
  if (active.providerProfileId && window.electron.ai.hasProviderApiKey) {
    const providerKey = await window.electron.ai.hasProviderApiKey(active.providerProfileId)
    hasApiKey.value = providerKey || (await window.electron.ai.hasApiKey())
    return
  }
  hasApiKey.value = await window.electron.ai.hasApiKey()
}

export async function refreshAiState(): Promise<void> {
  if (!window.electron) return
  try {
    const settings = await window.electron.getSettings()
    const before = buildAiFieldsFromApp(settings)
    const migrated = migrateAiCatalog(before)

    if (aiCatalogNeedsPersist(before, migrated) && window.electron.setSettings) {
      const updated = await window.electron.setSettings({
        aiProviders: migrated.aiProviders,
        aiManagedModels: migrated.aiManagedModels,
        aiDefaultModelId: migrated.aiDefaultModelId,
        aiProvider: migrated.aiProvider,
        aiProviderPreset: migrated.aiProviderPreset,
        aiBaseUrl: migrated.aiBaseUrl,
        aiModel: migrated.aiModel,
      })
      syncAiSettingsFromApp(updated)
    } else {
      syncAiSettingsFromApp(settings)
    }

    await refreshActiveApiKeyStatus()
  } catch {
    /* ignore */
  }
}

export async function isProviderKeyReady(providerId: string): Promise<boolean> {
  if (!window.electron?.ai) return false
  const provider = aiSettings.value.aiProviders.find((p) => p.id === providerId)
  if (provider && !presetRequiresApiKey(provider.providerPreset)) return true
  if (window.electron.ai.hasProviderApiKey && (await window.electron.ai.hasProviderApiKey(providerId))) {
    return true
  }
  const active = resolveActiveAiConfig(aiSettings.value)
  if (active?.providerProfileId === providerId) {
    return window.electron.ai.hasApiKey()
  }
  return false
}

export function syncAiSettingsFromApp(settings: AppSettings): void {
  aiSettings.value = migrateAiCatalog(buildAiFieldsFromApp(settings))
  includeDocContext.value = aiSettings.value.aiIncludeDocContext
}

export function setPanelOpen(open: boolean): void {
  panelOpen.value = open
  localStorage.setItem(PANEL_OPEN_KEY, open ? '1' : '0')
}

export function togglePanel(): void {
  setPanelOpen(!panelOpen.value)
}

export function setPanelWidth(width: number): void {
  panelWidth.value = Math.max(280, Math.min(560, width))
  localStorage.setItem(PANEL_WIDTH_KEY, String(panelWidth.value))
}

export function clearChat(): void {
  chatMessages.value = []
}

export async function sendChatMessage(
  input: string,
  attachments: AiChatAttachment[] = [],
): Promise<boolean> {
  const trimmed = input.trim()
  if ((!trimmed && attachments.length === 0) || isStreaming.value) return false
  if (isAiSessionBusy()) {
    error.value = 'Busy'
    return false
  }
  if (!isAiReady.value) {
    error.value = 'AI not configured'
    return false
  }

  const active = resolveActiveAiConfig(migrateAiCatalog(aiSettings.value))
  const hasImages = attachments.some((item) => item.kind === 'image')
  if (hasImages) {
    if (active && !isVisionCapableModel(active.model)) {
      error.value = 'Vision model required'
      return false
    }
    if (attachments.some((item) => item.kind === 'image' && !item.dataUrl)) {
      error.value = 'Invalid attachment'
      return false
    }
  }

  const ctx = buildEditorContext()
  const storedAttachments = attachments.length ? cloneChatAttachments(attachments) : undefined
  const userMsg: AiChatThreadMessage = {
    id: newId(),
    role: 'user',
    content: trimmed,
    attachments: storedAttachments,
  }
  const priorHistory = chatMessages.value.slice()

  chatMessages.value.push(userMsg)

  const assistantId = newId()
  chatMessages.value.push({
    id: assistantId,
    role: 'assistant',
    content: '',
    streaming: true,
  })

  const messages = buildChatMessages(trimmed, storedAttachments, priorHistory, ctx)

  try {
    const result = await runStream(messages, (text) => {
      const idx = chatMessages.value.findIndex((m) => m.id === assistantId)
      if (idx >= 0) {
        chatMessages.value[idx] = {
          id: assistantId,
          role: 'assistant',
          content: text,
          streaming: true,
        }
      }
    })
    const idx = chatMessages.value.findIndex((m) => m.id === assistantId)
    if (idx >= 0) {
      if (!result.trim()) {
        chatMessages.value = chatMessages.value.filter((m) => m.id !== assistantId)
      } else {
        chatMessages.value[idx] = {
          id: assistantId,
          role: 'assistant',
          content: result,
        }
      }
    }
  } catch (e: any) {
    const message = e?.message || String(e)
    const idx = chatMessages.value.findIndex((m) => m.id === assistantId)
    if (message === 'Cancelled') {
      if (idx >= 0) {
        chatMessages.value = chatMessages.value.filter((m) => m.id !== assistantId)
      }
      return true
    }
    if (idx >= 0) {
      chatMessages.value[idx] = {
        id: assistantId,
        role: 'assistant',
        content: message,
        failed: true,
      }
    }
  }

  return true
}

export async function runAiAction(
  actionId: AiActionId,
  selectedText?: string,
  options?: {
    translateTargetLanguage?: string
    polishStyle?: AiPolishStyleId
  },
): Promise<string> {
  if (!isAiReady.value) {
    throw new Error('AI not configured')
  }

  const ctx = buildEditorContext()
  const text = selectedText ?? ctx.selectedText
  if (!text.trim() && actionId !== 'continue') {
    throw new Error('No selection')
  }

  const userContent =
    actionId === 'continue' && !text.trim()
      ? (() => {
          const docSnippet = truncateDoc(ctx.documentMarkdown, 2000)
          return docSnippet
            ? `${ACTION_PROMPTS.continue}\n\n---\n\n${docSnippet}`
            : ACTION_PROMPTS.continue
        })()
      : buildActionUserPrompt(actionId, text, options)

  const messages: AiChatMessage[] = [
    { role: 'system', content: CHAT_SYSTEM_PROMPT },
    { role: 'user', content: userContent },
  ]

  return runStream(messages)
}

export async function runDefaultSelectionAction(): Promise<string> {
  return runAiAction(DEFAULT_AI_ACTION)
}

export function cancelAiStream(): void {
  // Latch while any logical stream is active — including the brief gap after an
  // owning runStream settles and before weixin auto-continue starts (session.streaming
  // may still be true while currentRequestId / isStreaming are already cleared).
  const weixinStreaming = !!weixinHtmlSession.value?.streaming
  if (currentRequestId || isStreaming.value || weixinStreaming) {
    cancelPending = true
  }
  if (currentRequestId && window.electron?.ai) {
    void window.electron.ai.cancelStream(currentRequestId)
  }
}

function clearInlinePreviewHighlight(): void {
  boundEditor.value?.chain().clearAiPreviewHighlight().run()
}

export function clearInlinePreview(): void {
  clearInlinePreviewHighlight()
  inlinePreview.value = null
  boundEditor.value?.chain().setCoWriteGhost(null).run()
  setCoWriteSuggestion(null)
}

export function setInlinePreviewViewMode(mode: AiInlinePreviewViewMode): void {
  if (inlinePreview.value) inlinePreview.value.viewMode = mode
}

export function toggleInlinePreviewShowOriginal(): void {
  if (inlinePreview.value) {
    inlinePreview.value.showOriginal = !inlinePreview.value.showOriginal
  }
}

export function setPanelMode(mode: AiPanelMode): void {
  panelMode.value = mode
}

export function openRewritePanel(selectedText: string, actionId: AiActionId = 'rewrite'): void {
  if (isFullDocPolishActive()) throw new Error('Busy')
  if (inlinePreview.value) {
    discardInlinePreview()
  } else if (isStreaming.value) {
    cancelAiStream()
  }
  rewriteSeed.value = { selectedText, actionId }
  panelMode.value = 'rewrite'
  setPanelOpen(true)
}

export function clearRewriteSeed(): void {
  rewriteSeed.value = null
}

export async function startInlinePreview(
  actionId: AiActionId,
  selectedText: string,
  options?: {
    translateTargetLanguage?: string
    polishStyle?: AiPolishStyleId
    editor?: Editor | null
  },
): Promise<void> {
  if (!isAiReady.value) throw new Error('AI not configured')

  const ed = options?.editor ?? boundEditor.value
  if (!ed) throw new Error('No editor')

  if (inlinePreview.value) {
    clearInlinePreview()
  }
  if (fullDocSession.value) {
    throw new Error('Busy')
  }

  ed.chain().setCoWriteGhost(null).run()
  setCoWriteSuggestion(null)

  const { from, to } = ed.state.selection
  const ctx = buildEditorContext(ed)
  const anchor = computeInlinePreviewAnchor(ed, from, to)
  const previewId = newId()

  inlinePreview.value = {
    id: previewId,
    actionId,
    styleVariant: options?.polishStyle,
    anchor,
    originalText: selectedText,
    editorContext: {
      ...ctx,
      selectedText,
      selectionFrom: from,
      selectionTo: to,
      hasSelection: !!selectedText.trim(),
    },
    resultText: '',
    showOriginal: true,
    streaming: true,
    mode: 'inline',
    viewMode: selectedText.trim() && actionId !== 'continue' ? 'diff' : 'result',
  }

  if (selectedText.trim()) {
    ed.chain().setAiPreviewHighlight(from, to).run()
  }

  try {
    const result = await runAiAction(actionId, selectedText, options)
    if (inlinePreview.value?.id !== previewId) return
    inlinePreview.value.resultText = result || streamingText.value
    inlinePreview.value.streaming = false
    if (!inlinePreview.value.resultText.trim()) {
      clearInlinePreview()
    }
  } catch (e: any) {
    if (inlinePreview.value?.id !== previewId) return
    inlinePreview.value.streaming = false
    const partial = (inlinePreview.value.resultText || streamingText.value).trim()
    if ((e?.message || '') === 'Cancelled') {
      if (!partial) {
        clearInlinePreview()
      } else {
        inlinePreview.value.resultText = partial
      }
      return
    }
    clearInlinePreview()
    throw e
  }
}

export async function regenerateInlinePreview(
  options?: { translateTargetLanguage?: string },
): Promise<void> {
  const preview = inlinePreview.value
  if (!preview || preview.streaming) return
  preview.resultText = ''
  preview.streaming = true
  const previewId = preview.id
  try {
    const result = await runAiAction(preview.actionId, preview.originalText, {
      translateTargetLanguage: options?.translateTargetLanguage,
      polishStyle: preview.styleVariant,
    })
    if (inlinePreview.value?.id !== previewId) return
    inlinePreview.value.resultText = result || streamingText.value
    inlinePreview.value.streaming = false
    if (!inlinePreview.value.resultText.trim()) clearInlinePreview()
  } catch (e: any) {
    if (inlinePreview.value?.id !== previewId) return
    inlinePreview.value.streaming = false
    const partial = (inlinePreview.value.resultText || streamingText.value).trim()
    if ((e?.message || '') === 'Cancelled') {
      if (partial) inlinePreview.value.resultText = partial
      else clearInlinePreview()
      return
    }
    throw e
  }
}

export function acceptInlinePreview(mode: AiApplyMode): boolean {
  const preview = inlinePreview.value
  if (!preview || preview.streaming || isStreaming.value) return false
  const content = (preview.resultText || streamingText.value).trim()
  if (!content) return false
  const ok = applyToEditor(content, mode, preview.editorContext)
  if (ok) clearInlinePreview()
  return ok
}

export function discardInlinePreview(): void {
  if (isStreaming.value) cancelAiStream()
  clearInlinePreview()
}

export function resetAllAiEditorSessions(): void {
  cancelAiStream()
  window.electron?.ai?.cancelAll?.()
  coWriteRequestSeq += 1
  boundEditor.value?.chain().clearAiRevisions().run()
  boundEditor.value?.chain().setCoWriteGhost(null).run()
  clearInlinePreview()
  fullDocSession.value = null
  weixinHtmlSession.value = null
  weixinHtmlWorkspaceOpen.value = false
  weixinHtmlChatMessages.value = []
  weixinHtmlStartLock = false
  coWriteSuggestion.value = null
  coWriteLoading.value = false
  panelMode.value = 'chat'
  rewriteSeed.value = null
}

export function setCoWriteSuggestion(text: string | null): void {
  coWriteSuggestion.value = text
}

export function setCoWriteLoading(loading: boolean): void {
  coWriteLoading.value = loading
}

export function isAiSessionBusy(): boolean {
  return (
    isStreaming.value ||
    coWriteLoading.value ||
    !!inlinePreview.value ||
    isFullDocPolishActive() ||
    weixinHtmlWorkspaceOpen.value ||
    weixinHtmlStartLock ||
    !!weixinHtmlSession.value?.streaming
  )
}

export function isFullDocPolishActive(): boolean {
  return !!fullDocSession.value
}

export function isWeixinHtmlActive(): boolean {
  return weixinHtmlWorkspaceOpen.value || !!weixinHtmlSession.value
}

export function setWeixinHtmlWorkspaceOpen(open: boolean): void {
  weixinHtmlWorkspaceOpen.value = open
}

export function showInlinePreviewResult(
  actionId: AiActionId,
  originalText: string,
  resultText: string,
  editor?: Editor | null,
): void {
  const ed = editor ?? boundEditor.value
  if (!ed || !resultText.trim()) return
  if (isFullDocPolishActive()) return
  clearInlinePreview()

  const { from, to } = ed.state.selection
  const ctx = buildEditorContext(ed)
  inlinePreview.value = {
    id: newId(),
    actionId,
    anchor: computeInlinePreviewAnchor(ed, from, to),
    originalText,
    editorContext: {
      ...ctx,
      selectedText: originalText,
      selectionFrom: from,
      selectionTo: to,
      hasSelection: !!originalText.trim(),
    },
    resultText,
    showOriginal: true,
    streaming: false,
    mode: 'sidebar-bridge',
    viewMode: originalText.trim() && actionId !== 'continue' ? 'diff' : 'result',
  }

  if (originalText.trim()) {
    ed.chain().setAiPreviewHighlight(from, to).run()
  }
}

export async function startFullDocPolish(): Promise<void> {
  const ed = boundEditor.value
  if (!ed || !isAiReady.value) throw new Error('AI not configured')
  if (isAiSessionBusy()) throw new Error('Busy')
  clearInlinePreview()

  const blocks = collectDocTextBlocks(ed)
  if (!blocks.length) throw new Error('No content')

  const totalChars = blocks.reduce((sum, b) => sum + b.text.length, 0)
  if (totalChars > aiSettings.value.aiFullDocMaxChars) {
    throw new Error('Document too long')
  }

  const sessionId = newId()
  fullDocSession.value = {
    id: sessionId,
    changes: [],
    progress: 0,
    total: blocks.length,
    running: true,
  }

  const changes: AiRevisionChange[] = []

  for (let i = 0; i < blocks.length; i++) {
    if (fullDocSession.value?.id !== sessionId) return
    const block = blocks[i]

    try {
      const messages: AiChatMessage[] = [
        { role: 'system', content: FULL_DOC_POLISH_SYSTEM },
        { role: 'user', content: block.text },
      ]
      const raw = await runStream(messages)
      const parsed = parseFullDocPolishResponse(raw)
      if (parsed && parsed.revised.trim() && parsed.revised.trim() !== block.text.trim()) {
        changes.push({
          id: newId(),
          blockRange: { from: block.from, to: block.to },
          original: block.text,
          revised: parsed.revised,
          reason: parsed.reason,
          status: 'pending',
        })
      }
    } catch (e: any) {
      if (fullDocSession.value?.id !== sessionId) return
      if ((e?.message || '') === 'Cancelled') return
      fullDocSession.value = {
        ...fullDocSession.value,
        running: false,
        error: e?.message || String(e),
      }
      return
    }

    fullDocSession.value = {
      id: sessionId,
      changes: [...changes],
      progress: i + 1,
      total: blocks.length,
      running: true,
    }
    ed.chain().setAiRevisions([...changes]).run()
  }

  fullDocSession.value = {
    id: sessionId,
    changes,
    progress: blocks.length,
    total: blocks.length,
    running: false,
  }
  ed.chain().setAiRevisions(changes).run()
}

export function setRevisionStatus(id: string, status: AiRevisionChange['status']): void {
  const session = fullDocSession.value
  const ed = boundEditor.value
  if (!session || !ed) return
  const change = session.changes.find((c) => c.id === id)
  if (!change) return
  change.status = status
  ed.chain().updateAiRevision({ ...change }).run()
  fullDocSession.value = { ...session, changes: [...session.changes] }
}

export function acceptRevisionChange(id: string): void {
  setRevisionStatus(id, 'accepted')
}

export function rejectRevisionChange(id: string): void {
  setRevisionStatus(id, 'rejected')
}

export function applyFullDocAcceptedRevisions(): void {
  const session = fullDocSession.value
  const ed = boundEditor.value
  if (!session || !ed) return

  const accepted = session.changes
    .filter((c) => c.status === 'accepted')
    .sort((a, b) => b.blockRange.from - a.blockRange.from)

  for (const change of accepted) {
    ed.chain()
      .focus()
      .deleteRange({ from: change.blockRange.from, to: change.blockRange.to })
      .insertContentAt(change.blockRange.from, markdownToInsertContent(ed, change.revised))
      .run()
  }
  cancelFullDocPolish()
}

export function cancelFullDocPolish(): void {
  cancelAiStream()
  window.electron?.ai?.cancelAll?.()
  boundEditor.value?.chain().clearAiRevisions().run()
  fullDocSession.value = null
}

function extractTitleFromMarkdown(markdown: string, fileName: string): string {
  const h1 = markdown.match(/^#\s+(.+)$/m)
  if (h1?.[1]?.trim()) return h1[1].trim()
  const fromFile = fileName.replace(/\.[^.]+$/, '').trim()
  if (fromFile && fromFile !== 'untitled' && !/^未命名/.test(fromFile) && !/^untitled$/i.test(fromFile)) {
    return fromFile
  }
  return 'untitled'
}

/**
 * Open the WeChat HTML workspace with article context, without calling the model.
 * Generation starts when the user chats with requirements.
 */
export function prepareWeixinHtmlSession(options?: {
  docPath?: string | null
  /** Standalone child window has no editor: pass the snapshot from the parent. */
  markdown?: string
  fileName?: string
}): void {
  if (!isAiReady.value) throw new Error('AI not configured')
  if (
    weixinHtmlStartLock ||
    isStreaming.value ||
    coWriteLoading.value ||
    !!inlinePreview.value ||
    isFullDocPolishActive() ||
    !!weixinHtmlSession.value?.streaming
  ) {
    throw new Error('Busy')
  }

  const ctx = options?.markdown
    ? { documentMarkdown: options.markdown, fileName: options.fileName ?? 'untitled' }
    : buildEditorContext()
  const markdown = ctx.documentMarkdown.trim()
  if (!markdown) throw new Error('No content')

  const maxChars = aiSettings.value.aiFullDocMaxChars
  if (markdown.length > maxChars) throw new Error('Document too long')

  const fileName = ctx.fileName || 'untitled'
  const title = extractTitleFromMarkdown(markdown, fileName)
  weixinHtmlWorkspaceOpen.value = true
  weixinHtmlChatMessages.value = []
  weixinHtmlSession.value = {
    id: newId(),
    title,
    html: '',
    rawText: '',
    sourceMarkdown: markdown,
    streaming: false,
    fileName,
    docPath: options?.docPath ?? null,
  }
}

/** Explicit regenerate from Markdown (toolbar). Prefer chat-driven generate via sendWeixinHtmlChatMessage. */
export async function startWeixinHtmlGenerate(options?: {
  docPath?: string | null
  /** Standalone child window has no editor: pass the snapshot from the parent. */
  markdown?: string
  fileName?: string
}): Promise<void> {
  if (!isAiReady.value) throw new Error('AI not configured')
  // Workspace may already be open; only block on real in-flight AI work.
  if (
    weixinHtmlStartLock ||
    isStreaming.value ||
    coWriteLoading.value ||
    !!inlinePreview.value ||
    isFullDocPolishActive() ||
    !!weixinHtmlSession.value?.streaming
  ) {
    throw new Error('Busy')
  }

  weixinHtmlStartLock = true
  let sessionId = ''
  try {
    const ctx = options?.markdown
      ? { documentMarkdown: options.markdown, fileName: options.fileName ?? 'untitled' }
      : buildEditorContext()
    const markdown = ctx.documentMarkdown.trim()
    if (!markdown) throw new Error('No content')

    const maxChars = aiSettings.value.aiFullDocMaxChars
    if (markdown.length > maxChars) throw new Error('Document too long')

    const fileName = ctx.fileName || 'untitled'
    const title = extractTitleFromMarkdown(markdown, fileName)
    sessionId = weixinHtmlSession.value?.id || newId()
    weixinHtmlWorkspaceOpen.value = true
    // Fresh HTML generation invalidates prior style-refinement chat
    weixinHtmlChatMessages.value = []

    weixinHtmlSession.value = {
      id: sessionId,
      title,
      html: '',
      rawText: '',
      sourceMarkdown: markdown,
      streaming: true,
      fileName,
      docPath: options?.docPath ?? weixinHtmlSession.value?.docPath ?? null,
    }

    const messages: AiChatMessage[] = [
      { role: 'system', content: WEIXIN_HTML_SYSTEM },
      {
        role: 'user',
        content: buildWeixinHtmlUserPrompt({ title, markdown }),
      },
    ]
    const raw = await runStream(
      messages,
      (text) => {
        if (weixinHtmlSession.value?.id !== sessionId) return
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          rawText: text,
          html: sanitizeWeixinHtml(text),
          streaming: true,
        }
      },
      { maxTokens: weixinHtmlMaxTokens() },
    )
    if (weixinHtmlSession.value?.id !== sessionId) return
    const rawText = raw || streamingText.value
    let html = sanitizeWeixinHtml(rawText)
    if (isAiStreamCancelled()) {
      markAiStreamCancelled()
      weixinHtmlSession.value = {
        ...weixinHtmlSession.value,
        rawText: html,
        html,
        streaming: false,
        error: html ? undefined : 'Cancelled',
      }
      return
    }
    const continued = await continueWeixinHtmlUntilComplete(
      html,
      (next) => {
        if (weixinHtmlSession.value?.id !== sessionId) return
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          html: next,
          rawText: next,
          streaming: true,
        }
      },
      { rawPrefix: rawText },
    )
    if (weixinHtmlSession.value?.id !== sessionId) return
    html = continued.html
    weixinHtmlSession.value = {
      ...weixinHtmlSession.value,
      rawText: html,
      html,
      streaming: false,
      error: !html
        ? continued.cancelled
          ? 'Cancelled'
          : 'Empty result'
        : continued.cancelled
          ? undefined
          : continued.truncated
            ? 'Truncated'
            : undefined,
    }
  } catch (e: any) {
    if (sessionId && weixinHtmlSession.value?.id === sessionId) {
      if ((e?.message || '') === 'Cancelled') {
        const partial = sanitizeWeixinHtml(
          weixinHtmlSession.value.rawText || streamingText.value,
        )
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          html: partial,
          streaming: false,
          error: partial ? undefined : 'Cancelled',
        }
      } else {
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          streaming: false,
          error: e?.message || String(e),
        }
      }
      return
    }
    // Validation failed before session existed — surface to caller
    throw e
  } finally {
    weixinHtmlStartLock = false
  }
}

export async function regenerateWeixinHtml(): Promise<void> {
  const session = weixinHtmlSession.value
  if (!session || session.streaming) return
  if (!isAiReady.value) throw new Error('AI not configured')
  if (
    weixinHtmlStartLock ||
    isStreaming.value ||
    coWriteLoading.value ||
    !!inlinePreview.value ||
    isFullDocPolishActive()
  ) {
    throw new Error('Busy')
  }

  // Prefer the snapshot captured at generate time — child windows have no editor.
  const markdown = (session.sourceMarkdown || buildEditorContext().documentMarkdown).trim()
  if (!markdown) throw new Error('No content')
  if (markdown.length > aiSettings.value.aiFullDocMaxChars) {
    throw new Error('Document too long')
  }

  const title = extractTitleFromMarkdown(markdown, session.fileName)
  const sessionId = session.id
  weixinHtmlStartLock = true
  weixinHtmlChatMessages.value = []
  weixinHtmlSession.value = {
    ...session,
    title,
    html: '',
    rawText: '',
    sourceMarkdown: markdown,
    streaming: true,
    error: undefined,
  }

  try {
    const messages: AiChatMessage[] = [
      { role: 'system', content: WEIXIN_HTML_SYSTEM },
      {
        role: 'user',
        content: buildWeixinHtmlUserPrompt({ title, markdown }),
      },
    ]
    const raw = await runStream(
      messages,
      (text) => {
        if (weixinHtmlSession.value?.id !== sessionId) return
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          rawText: text,
          html: sanitizeWeixinHtml(text),
          streaming: true,
        }
      },
      { maxTokens: weixinHtmlMaxTokens() },
    )
    if (weixinHtmlSession.value?.id !== sessionId) return
    const rawText = raw || streamingText.value
    let html = sanitizeWeixinHtml(rawText)
    if (isAiStreamCancelled()) {
      markAiStreamCancelled()
      weixinHtmlSession.value = {
        ...weixinHtmlSession.value,
        rawText: html,
        html,
        streaming: false,
        error: html ? undefined : 'Cancelled',
      }
      return
    }
    const continued = await continueWeixinHtmlUntilComplete(
      html,
      (next) => {
        if (weixinHtmlSession.value?.id !== sessionId) return
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          html: next,
          rawText: next,
          streaming: true,
        }
      },
      { rawPrefix: rawText },
    )
    if (weixinHtmlSession.value?.id !== sessionId) return
    html = continued.html
    weixinHtmlSession.value = {
      ...weixinHtmlSession.value,
      rawText: html,
      html,
      streaming: false,
      error: !html
        ? continued.cancelled
          ? 'Cancelled'
          : 'Empty result'
        : continued.cancelled
          ? undefined
          : continued.truncated
            ? 'Truncated'
            : undefined,
    }
  } catch (e: any) {
    if (weixinHtmlSession.value?.id !== sessionId) return
    if ((e?.message || '') === 'Cancelled') {
      const partial = sanitizeWeixinHtml(
        weixinHtmlSession.value.rawText || streamingText.value,
      )
      weixinHtmlSession.value = {
        ...weixinHtmlSession.value,
        html: partial,
        streaming: false,
        error: partial ? undefined : 'Cancelled',
      }
      return
    }
    weixinHtmlSession.value = {
      ...weixinHtmlSession.value,
      streaming: false,
      error: e?.message || String(e),
    }
  } finally {
    weixinHtmlStartLock = false
  }
}

export function cancelWeixinHtmlSession(): void {
  weixinHtmlStartLock = false
  cancelAiStream()
  window.electron?.ai?.cancelAll?.()
  weixinHtmlSession.value = null
  weixinHtmlChatMessages.value = []
  weixinHtmlWorkspaceOpen.value = false
}

export function clearWeixinHtmlChat(): void {
  weixinHtmlChatMessages.value = []
}

export function updateWeixinHtmlContent(html: string): void {
  const session = weixinHtmlSession.value
  if (!session || session.streaming) return
  const cleaned = sanitizeWeixinHtml(html)
  weixinHtmlSession.value = {
    ...session,
    html: cleaned,
    rawText: cleaned,
    error: cleaned ? undefined : session.error,
  }
}

/**
 * Chat inside the WeChat HTML workspace: first message generates HTML from Markdown
 * + user requirements; later turns refine styles. Parses ```html``` into the preview.
 */
export async function sendWeixinHtmlChatMessage(input: string): Promise<boolean> {
  const trimmed = input.trim()
  if (!trimmed || isStreaming.value) return false
  if (!isAiReady.value) {
    error.value = 'AI not configured'
    return false
  }
  if (
    coWriteLoading.value ||
    !!inlinePreview.value ||
    isFullDocPolishActive() ||
    weixinHtmlSession.value?.streaming ||
    weixinHtmlStartLock
  ) {
    error.value = 'Busy'
    return false
  }

  const session = weixinHtmlSession.value
  if (!session) {
    error.value = 'No content'
    return false
  }

  const currentHtml = session.html?.trim() || ''
  const isInitialGenerate = !currentHtml
  let sourceMarkdown = (session.sourceMarkdown || '').trim()
  if (isInitialGenerate && !sourceMarkdown) {
    sourceMarkdown = buildEditorContext().documentMarkdown.trim()
  }
  if (isInitialGenerate && !sourceMarkdown) {
    error.value = 'No content'
    return false
  }
  // Never silently truncate the source article — keep full Markdown for generation.
  if (isInitialGenerate && sourceMarkdown.length > aiSettings.value.aiFullDocMaxChars) {
    error.value = 'Document too long'
    return false
  }

  const prior = weixinHtmlChatMessages.value
    .filter((m) => !m.streaming && !m.failed && m.content.trim())
    .slice(-8)

  const userMsg: AiChatThreadMessage = {
    id: newId(),
    role: 'user',
    content: trimmed,
  }
  const assistantId = newId()
  weixinHtmlChatMessages.value = [
    ...weixinHtmlChatMessages.value,
    userMsg,
    { id: assistantId, role: 'assistant', content: '', streaming: true },
  ]

  if (isInitialGenerate) {
    weixinHtmlSession.value = {
      ...session,
      streaming: true,
      error: undefined,
      sourceMarkdown: sourceMarkdown || session.sourceMarkdown,
    }
  }

  // Keep API history compact: drop bulky html / html-patch fences only
  // (do not strip unrelated code fences from prior assistant turns).
  const compactPrior = prior.map((m) => ({
    role: m.role as 'user' | 'assistant',
    content:
      m.role === 'assistant'
        ? m.content
            .replace(
              /```(?:html-patch|html_patch|patch|diff|html|HTML|htm)(?![-_a-zA-Z0-9])\s*[\s\S]*?```/gi,
              '[HTML updated]',
            )
            .trim() || '[HTML updated]'
        : m.content,
  }))

  // Prefer head+tail so SEARCH snippets near the end still appear in the prompt
  const htmlForPrompt =
    currentHtml.length > 60000
      ? `${currentHtml.slice(0, 42000)}\n\n<!-- … middle truncated (${currentHtml.length} chars total) … -->\n\n${currentHtml.slice(-16000)}`
      : currentHtml

  const messages: AiChatMessage[] = [
    { role: 'system', content: WEIXIN_HTML_CHAT_SYSTEM },
    ...compactPrior,
    {
      role: 'user',
      content: buildWeixinHtmlChatUserPrompt({
        userMessage: trimmed,
        currentHtml: htmlForPrompt,
        title: session.title,
        sourceMarkdown: isInitialGenerate ? sourceMarkdown : undefined,
      }),
    },
  ]

  const clearInitialStreaming = (patch?: Partial<AiWeixinHtmlSession>) => {
    if (!isInitialGenerate || !weixinHtmlSession.value) return
    weixinHtmlSession.value = {
      ...weixinHtmlSession.value,
      streaming: false,
      ...patch,
    }
  }

  const applyHtmlToSession = (html: string, streaming: boolean, err?: string) => {
    if (!weixinHtmlSession.value) return
    weixinHtmlSession.value = {
      ...weixinHtmlSession.value,
      html,
      rawText: html,
      streaming,
      error: err,
    }
  }

  /** Initial generate: stream full HTML into the preview. */
  const applyExtractedHtml = (text: string, streaming: boolean): boolean => {
    const extracted = extractHtmlFromChatReply(text)
    if (!extracted || !weixinHtmlSession.value) return false
    applyHtmlToSession(extracted, streaming, undefined)
    return true
  }

  /**
   * Refine path: apply newly completed SEARCH/REPLACE patches onto a working copy
   * of the existing HTML (Cursor-style), never wholesale rewrite while streaming.
   */
  let refineWorkingHtml = currentHtml
  let refineAppliedPatchCount = 0

  const applyRefinePatchesFromReply = (
    text: string,
    streaming: boolean,
  ): { applied: number; failed: number } => {
    const patches = extractHtmlPatches(text)
    if (!patches.length) return { applied: 0, failed: 0 }

    // Replay from the original baseline so partial/streamed state stays consistent
    const result = applyHtmlPatches(currentHtml, patches)
    refineWorkingHtml = result.html
    refineAppliedPatchCount = result.applied
    if (result.applied > 0) {
      applyHtmlToSession(refineWorkingHtml, streaming, undefined)
    }
    return { applied: result.applied, failed: result.failed }
  }

  const setAssistantContent = (content: string, streaming: boolean, failed = false) => {
    const idx = weixinHtmlChatMessages.value.findIndex((m) => m.id === assistantId)
    if (idx < 0) return
    const next = [...weixinHtmlChatMessages.value]
    next[idx] = { ...next[idx], content, streaming, failed }
    weixinHtmlChatMessages.value = next
  }

  try {
    if (!isInitialGenerate && weixinHtmlSession.value) {
      weixinHtmlSession.value = {
        ...weixinHtmlSession.value,
        streaming: true,
        error: undefined,
      }
    }

    const raw = await runStream(
      messages,
      (text) => {
        setAssistantContent(text, true)
        if (isInitialGenerate) {
          applyExtractedHtml(text, true)
        } else {
          applyRefinePatchesFromReply(text, true)
        }
      },
      { maxTokens: weixinHtmlMaxTokens() },
    )

    let finalText = raw || streamingText.value
    setAssistantContent(finalText, true, !finalText.trim())

    if (isAiStreamCancelled()) {
      markAiStreamCancelled()
      if (isInitialGenerate) {
        const partial =
          extractHtmlFromChatReply(finalText) || weixinHtmlSession.value?.html?.trim() || ''
        if (partial) applyHtmlToSession(partial, false, undefined)
        else clearInitialStreaming({ error: undefined })
      } else if (refineAppliedPatchCount > 0) {
        applyHtmlToSession(refineWorkingHtml, false, undefined)
      } else if (weixinHtmlSession.value) {
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          streaming: false,
          html: currentHtml,
          rawText: currentHtml,
          error: undefined,
        }
      }
      setAssistantContent(finalText, false, !finalText.trim())
      return true
    }

    let stillTruncated = false

    if (isInitialGenerate) {
      let html =
        extractHtmlFromChatReply(finalText) || weixinHtmlSession.value?.html?.trim() || ''

      if (html && isWeixinHtmlLikelyTruncated(html, lastStreamFinishReason)) {
        const continued = await continueWeixinHtmlUntilComplete(
          html,
          (next) => {
            applyHtmlToSession(next, true, undefined)
          },
          {
            rawPrefix: finalText,
            onRaw: (rawText) => setAssistantContent(rawText, true),
          },
        )
        html = continued.html
        if (continued.rawText) finalText = continued.rawText
        stillTruncated = !continued.cancelled && continued.truncated
        if (html) {
          applyHtmlToSession(
            html,
            false,
            stillTruncated ? 'Truncated' : undefined,
          )
        } else if (continued.cancelled) {
          clearInitialStreaming({ error: undefined })
        }
      } else if (html) {
        applyHtmlToSession(html, false, undefined)
      } else {
        clearInitialStreaming({
          error: 'Empty result',
        })
      }
    } else {
      // Cursor-style refine: prefer SEARCH/REPLACE patches; full HTML only as fallback
      if (isWeixinHtmlPatchReplyIncomplete(finalText)) {
        const continued = await continueWeixinHtmlPatchReplyUntilComplete(
          finalText,
          (rawText) => {
            setAssistantContent(rawText, true)
            applyRefinePatchesFromReply(rawText, true)
          },
        )
        finalText = continued.rawText
        stillTruncated = !continued.cancelled && continued.truncated
        // Stop was pressed during patch-continue — keep any applied patches, never
        // fall through into Patch failed / full-HTML fallback.
        if (continued.cancelled) {
          if (refineAppliedPatchCount > 0) {
            applyHtmlToSession(refineWorkingHtml, false, undefined)
          } else if (weixinHtmlSession.value) {
            weixinHtmlSession.value = {
              ...weixinHtmlSession.value,
              html: currentHtml,
              rawText: currentHtml,
              streaming: false,
              error: undefined,
            }
          }
          setAssistantContent(finalText, false, !finalText.trim())
          return true
        }
      }

      const patches = extractHtmlPatches(finalText)
      if (patches.length > 0) {
        const result = applyHtmlPatches(currentHtml, patches)
        refineWorkingHtml = result.html
        refineAppliedPatchCount = result.applied
        if (result.applied > 0) {
          const err = stillTruncated
            ? 'Truncated'
            : result.failed > 0
              ? 'Patch partial'
              : undefined
          applyHtmlToSession(refineWorkingHtml, false, err)
        } else if (weixinHtmlSession.value) {
          weixinHtmlSession.value = {
            ...weixinHtmlSession.value,
            html: currentHtml,
            rawText: currentHtml,
            streaming: false,
            error: stillTruncated ? 'Truncated' : 'Patch failed',
          }
        }
      } else if (/<<<<<<<\s*SEARCH/.test(finalText) || isWeixinHtmlPatchReplyIncomplete(finalText)) {
        // Model attempted patches but none parsed — do not scrape bare HTML scraps
        if (weixinHtmlSession.value) {
          weixinHtmlSession.value = {
            ...weixinHtmlSession.value,
            html: currentHtml,
            rawText: currentHtml,
            streaming: false,
            error: stillTruncated ? 'Truncated' : 'Patch failed',
          }
        }
      } else {
        // Compatibility: model returned a full ```html fence instead of patches
        let html =
          extractHtmlFromChatReply(finalText, { closedFenceOnly: true }) || ''
        if (html && isWeixinHtmlLikelyTruncated(html, lastStreamFinishReason)) {
          const continued = await continueWeixinHtmlUntilComplete(
            html,
            (next) => {
              applyHtmlToSession(next, true, undefined)
            },
            {
              rawPrefix: finalText,
              onRaw: (rawText) => setAssistantContent(rawText, true),
            },
          )
          if (continued.cancelled) {
            // Refine fallback rewrite was aborted — restore pre-refine HTML
            if (weixinHtmlSession.value) {
              weixinHtmlSession.value = {
                ...weixinHtmlSession.value,
                html: currentHtml,
                rawText: currentHtml,
                streaming: false,
                error: undefined,
              }
            }
            if (continued.rawText) finalText = continued.rawText
            setAssistantContent(finalText, false, !finalText.trim())
            return true
          }
          html = continued.html
          if (continued.rawText) finalText = continued.rawText
          stillTruncated = continued.truncated
        }
        if (html) {
          applyHtmlToSession(
            html,
            false,
            stillTruncated ? 'Truncated' : undefined,
          )
        } else if (weixinHtmlSession.value) {
          weixinHtmlSession.value = {
            ...weixinHtmlSession.value,
            html: currentHtml,
            rawText: currentHtml,
            streaming: false,
            error: stillTruncated ? 'Truncated' : undefined,
          }
        }
      }
    }

    setAssistantContent(finalText, false, !finalText.trim())
    if (stillTruncated && weixinHtmlSession.value) {
      weixinHtmlSession.value = {
        ...weixinHtmlSession.value,
        error: 'Truncated',
        streaming: false,
      }
    }
    return true
  } catch (e: any) {
    const idx = weixinHtmlChatMessages.value.findIndex((m) => m.id === assistantId)
    if (idx >= 0) {
      const next = [...weixinHtmlChatMessages.value]
      const partial = next[idx].content || streamingText.value
      const cancelled = (e?.message || '') === 'Cancelled'
      next[idx] = {
        ...next[idx],
        content: partial,
        streaming: false,
        failed: !partial.trim() && !cancelled,
      }
      weixinHtmlChatMessages.value = next
      if (partial.trim()) {
        if (isInitialGenerate) {
          // Keep any HTML already streamed into the session even if final extract fails
          if (!applyExtractedHtml(partial, false) && weixinHtmlSession.value) {
            const kept = weixinHtmlSession.value.html?.trim()
            weixinHtmlSession.value = {
              ...weixinHtmlSession.value,
              streaming: false,
              error: kept ? undefined : cancelled ? 'Cancelled' : e?.message || String(e),
            }
          }
        } else {
          const { applied } = applyRefinePatchesFromReply(partial, false)
          if (!applied && weixinHtmlSession.value) {
            weixinHtmlSession.value = {
              ...weixinHtmlSession.value,
              html: currentHtml,
              rawText: currentHtml,
              streaming: false,
              error: undefined,
            }
          }
        }
      } else if (weixinHtmlSession.value?.html?.trim()) {
        weixinHtmlSession.value = {
          ...weixinHtmlSession.value,
          streaming: false,
          error: undefined,
        }
      } else {
        clearInitialStreaming({
          error: cancelled ? 'Cancelled' : e?.message || String(e),
        })
      }
    } else {
      clearInitialStreaming({ error: e?.message || String(e) })
    }
    if ((e?.message || '') !== 'Cancelled') {
      error.value = e?.message || String(e)
    }
    return false
  }
}

export async function requestCoWriteSuggestion(prefix: string): Promise<string | null> {
  if (!isAiReady.value || isAiSessionBusy() || !aiSettings.value.aiCoWriteEnabled) return null
  const seq = ++coWriteRequestSeq
  coWriteLoading.value = true
  try {
    const result = await runAiAction('continue', prefix.trim())
    if (seq !== coWriteRequestSeq) return null
    return result.trim() || null
  } catch {
    return null
  } finally {
    if (seq === coWriteRequestSeq) coWriteLoading.value = false
  }
}

/** Parse AI markdown as block content and insert as ProseMirror JSON (avoids inline-only re-parse). */
function markdownToInsertContent(editor: Editor, markdown: string): string | Record<string, unknown>[] {
  const parser = (editor.storage as { markdown?: { parser?: { parse: (c: string, o?: { inline?: boolean }) => string } } })
    .markdown?.parser
  if (!parser) return markdown

  const html = parser.parse(markdown, { inline: false })
  const wrap = document.createElement('div')
  wrap.innerHTML = html
  const slice = PMDOMParser.fromSchema(editor.schema).parseSlice(wrap, { preserveWhitespace: 'full' })
  return slice.content.toJSON() as Record<string, unknown>[]
}

function insertMarkdown(editor: Editor, pos: number, markdown: string): void {
  editor.chain().focus().insertContentAt(pos, markdownToInsertContent(editor, markdown)).run()
}

export function applyToEditor(
  content: string,
  mode: AiApplyMode,
  ctx?: AiEditorContext,
): boolean {
  const editor = boundEditor.value
  if (!editor || !content.trim()) return false

  const context = ctx ?? buildEditorContext(editor)

  if (mode === 'replace' && context.hasSelection) {
    editor
      .chain()
      .focus()
      .deleteRange({ from: context.selectionFrom, to: context.selectionTo })
      .insertContentAt(context.selectionFrom, markdownToInsertContent(editor, content))
      .run()
    return true
  }

  if (mode === 'insertBelow' && context.hasSelection) {
    insertMarkdown(editor, context.selectionTo, '\n\n' + content)
    return true
  }

  const insertPos = ctx?.selectionFrom ?? editor.state.selection.from
  insertMarkdown(editor, insertPos, content)
  return true
}

export async function testAiConnection(
  draft?: Partial<
    Pick<AiChatRequest, 'provider' | 'providerPreset' | 'providerProfileId' | 'baseUrl' | 'model'>
  >,
): Promise<{ ok: boolean; error?: string }> {
  if (!window.electron?.ai) return { ok: false, error: 'Not available' }
  return window.electron.ai.testConnection(buildChatRequestFromDraft(draft))
}

export async function listAiModels(
  draft?: Partial<
    Pick<AiChatRequest, 'provider' | 'providerPreset' | 'providerProfileId' | 'baseUrl' | 'model'>
  >,
): Promise<string[]> {
  if (!window.electron?.ai) return []
  return window.electron.ai.listModels(buildChatRequestFromDraft(draft))
}

export async function setAiApiKey(key: string): Promise<void> {
  if (!window.electron?.ai) return
  await window.electron.ai.setApiKey(key)
  hasApiKey.value = await window.electron.ai.hasApiKey()
}

export async function clearAiApiKey(): Promise<void> {
  if (!window.electron?.ai) return
  await window.electron.ai.clearApiKey()
  hasApiKey.value = false
}

export async function setProviderApiKey(providerId: string, key: string): Promise<void> {
  if (!window.electron?.ai?.setProviderApiKey) return
  await window.electron.ai.setProviderApiKey(providerId, key)
  const active = resolveActiveAiConfig(aiSettings.value)
  if (active?.providerProfileId === providerId) {
    await refreshActiveApiKeyStatus()
  }
}

export async function clearProviderApiKey(providerId: string): Promise<void> {
  if (!window.electron?.ai?.clearProviderApiKey) return
  await window.electron.ai.clearProviderApiKey(providerId)
  const active = resolveActiveAiConfig(aiSettings.value)
  if (active?.providerProfileId === providerId) {
    await refreshActiveApiKeyStatus()
  }
}

export async function hasProviderApiKey(providerId: string): Promise<boolean> {
  if (!window.electron?.ai?.hasProviderApiKey) return false
  return window.electron.ai.hasProviderApiKey(providerId)
}

export async function switchActiveModel(id: string): Promise<void> {
  if (!window.electron?.setSettings) return
  const next = setDefaultManagedModel(migrateAiCatalog(aiSettings.value), id)
  const updated = await window.electron.setSettings({
    aiDefaultModelId: next.aiDefaultModelId,
    aiProvider: next.aiProvider,
    aiProviderPreset: next.aiProviderPreset,
    aiBaseUrl: next.aiBaseUrl,
    aiModel: next.aiModel,
    aiManagedModels: next.aiManagedModels,
    aiProviders: next.aiProviders,
  })
  syncAiSettingsFromApp(updated)
  await refreshAiState()
}

export function useAi() {
  return {
    aiSettings,
    hasApiKey,
    isAiReady,
    isActiveModelVisionCapable,
    streamingText,
    isStreaming,
    error,
    panelOpen,
    panelWidth,
    panelMode,
    rewriteSeed,
    chatMessages,
    includeDocContext,
    inlinePreview,
    fullDocSession,
    weixinHtmlSession,
    weixinHtmlWorkspaceOpen,
    weixinHtmlChatMessages,
    coWriteSuggestion,
    coWriteLoading,
    bindAiEditor,
    buildEditorContext,
    refreshAiState,
    syncAiSettingsFromApp,
    setPanelOpen,
    togglePanel,
    setPanelWidth,
    setPanelMode,
    openRewritePanel,
    clearRewriteSeed,
    clearChat,
    sendChatMessage,
    runAiAction,
    runDefaultSelectionAction,
    cancelAiStream,
    startInlinePreview,
    showInlinePreviewResult,
    regenerateInlinePreview,
    acceptInlinePreview,
    discardInlinePreview,
    clearInlinePreview,
    setInlinePreviewViewMode,
    toggleInlinePreviewShowOriginal,
    resetAllAiEditorSessions,
    isAiSessionBusy,
    isFullDocPolishActive,
    isWeixinHtmlActive,
    setWeixinHtmlWorkspaceOpen,
    setCoWriteSuggestion,
    setCoWriteLoading,
    requestCoWriteSuggestion,
    startFullDocPolish,
    acceptRevisionChange,
    rejectRevisionChange,
    applyFullDocAcceptedRevisions,
    cancelFullDocPolish,
    prepareWeixinHtmlSession,
    startWeixinHtmlGenerate,
    regenerateWeixinHtml,
    cancelWeixinHtmlSession,
    clearWeixinHtmlChat,
    updateWeixinHtmlContent,
    sendWeixinHtmlChatMessage,
    applyToEditor,
    testAiConnection,
    listAiModels,
    setAiApiKey,
    clearAiApiKey,
    setProviderApiKey,
    clearProviderApiKey,
    hasProviderApiKey,
    isProviderKeyReady,
    switchActiveModel,
    buildChatRequest,
  }
}
