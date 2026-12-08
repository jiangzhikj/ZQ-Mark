export type AiProviderId = 'openai-compat' | 'ollama'

export type AiProviderPresetId =
  | 'openai'
  | 'deepseek'
  | 'moonshot'
  | 'zhipu'
  | 'qwen'
  | 'siliconflow'
  | 'groq'
  | 'ollama'
  | 'custom'

export type AiActionId =
  | 'polish'
  | 'rewrite'
  | 'translate'
  | 'expand'
  | 'shorten'
  | 'fixGrammar'
  | 'continue'

export type AiChatRole = 'system' | 'user' | 'assistant'

export type AiChatAttachmentKind = 'image' | 'file'

export interface AiChatAttachment {
  id: string
  kind: AiChatAttachmentKind
  name: string
  mimeType: string
  /** data URL for images; empty for text-only file refs */
  dataUrl: string
  size: number
  /** Inline text payload for small text files */
  textContent?: string
}

export interface AiChatMessage {
  role: AiChatRole
  content: string
  attachments?: AiChatAttachment[]
}

export interface AiChatRequest {
  messages: AiChatMessage[]
  temperature?: number
  maxTokens?: number
  model?: string
  provider?: AiProviderId
  providerPreset?: AiProviderPresetId
  providerProfileId?: string
  baseUrl?: string
}

export interface AiStreamChunk {
  requestId: string
  delta: string
  done: boolean
  error?: string
  /** Provider finish reason when known (e.g. `stop`, `length`). */
  finishReason?: string
}

export interface AiConnectionTestResult {
  ok: boolean
  error?: string
}

/** User-configured AI provider endpoint (stored in settings). */
export interface AiProviderProfile {
  id: string
  name: string
  providerPreset: AiProviderPresetId
  baseUrl: string
  description?: string
}

/** User-configured model entry linked to a provider profile. */
export interface AiManagedModel {
  id: string
  providerId: string
  model: string
  label?: string
}

/** Non-secret AI settings stored in AppSettings */
export interface AiSettingsFields {
  aiEnabled: boolean
  aiProviders: AiProviderProfile[]
  aiManagedModels: AiManagedModel[]
  aiDefaultModelId: string
  /** Legacy top-level fields kept for migration / active sync */
  aiProvider: AiProviderId
  aiProviderPreset: AiProviderPresetId
  aiBaseUrl: string
  aiModel: string
  aiTemperature: number
  aiMaxTokens: number
  aiIncludeDocContext: boolean
  aiDocContextMaxChars: number
  aiSendSelectionByDefault: boolean
  aiCoWriteEnabled: boolean
  aiCoWriteDelayMs: number
  aiCoWriteMaxContextChars: number
  aiFullDocMaxChars: number
  aiDoubleCtrlShortcut: boolean
}

export const DEFAULT_AI_SETTINGS: AiSettingsFields = {
  aiEnabled: false,
  aiProviders: [],
  aiManagedModels: [],
  aiDefaultModelId: '',
  aiProvider: 'openai-compat',
  aiProviderPreset: 'openai',
  aiBaseUrl: 'https://api.openai.com/v1',
  aiModel: '',
  aiTemperature: 0.7,
  aiMaxTokens: 4096,
  aiIncludeDocContext: true,
  aiDocContextMaxChars: 8000,
  aiSendSelectionByDefault: true,
  aiCoWriteEnabled: false,
  aiCoWriteDelayMs: 400,
  aiCoWriteMaxContextChars: 800,
  aiFullDocMaxChars: 80000,
  aiDoubleCtrlShortcut: true,
}

export const OLLAMA_DEFAULT_BASE_URL = 'http://127.0.0.1:11434'

export const OLLAMA_DEFAULT_MODEL = 'llama3.2'

export function getDefaultBaseUrlForProvider(provider: AiProviderId): string {
  return provider === 'ollama' ? OLLAMA_DEFAULT_BASE_URL : DEFAULT_AI_SETTINGS.aiBaseUrl
}

export function getDefaultModelForProvider(provider: AiProviderId): string {
  return provider === 'ollama' ? OLLAMA_DEFAULT_MODEL : DEFAULT_AI_SETTINGS.aiModel
}

export function normalizeAiSettings(
  partial?: Partial<AiSettingsFields>,
): AiSettingsFields {
  return { ...DEFAULT_AI_SETTINGS, ...partial }
}

export type AiApplyMode = 'replace' | 'insertBelow' | 'insertAtCursor'

export type AiPolishStyleId = 'formal' | 'casual' | 'academic' | 'concise'

export type AiPanelMode = 'chat' | 'rewrite'

export type AiInlinePreviewMode = 'inline' | 'sidebar-bridge'

export type AiInlinePreviewViewMode = 'diff' | 'split' | 'result'

export interface AiInlinePreviewAnchor {
  from: number
  to: number
  blockFrom: number
  blockTo: number
}

export interface AiInlinePreviewState {
  id: string
  actionId: AiActionId
  styleVariant?: AiPolishStyleId
  anchor: AiInlinePreviewAnchor
  originalText: string
  editorContext: AiEditorContext
  resultText: string
  showOriginal: boolean
  streaming: boolean
  mode: AiInlinePreviewMode
  viewMode: AiInlinePreviewViewMode
}

export type AiRevisionStatus = 'pending' | 'accepted' | 'rejected'

export interface AiRevisionChange {
  id: string
  blockRange: { from: number; to: number }
  original: string
  revised: string
  reason?: string
  status: AiRevisionStatus
}

export interface AiFullDocPolishSession {
  id: string
  changes: AiRevisionChange[]
  progress: number
  total: number
  running: boolean
  error?: string
}

export interface AiWeixinHtmlSession {
  id: string
  title: string
  /** Sanitized body HTML (updated while streaming) */
  html: string
  /** Raw model stream before sanitize (for debugging / regenerate) */
  rawText: string
  /**
   * Markdown snapshot used for generate/regenerate.
   * Required in the standalone child window (no TipTap editor bound).
   */
  sourceMarkdown: string
  streaming: boolean
  error?: string
  fileName: string
  docPath?: string | null
}

export interface AiEditorContext {
  selectedText: string
  selectionFrom: number
  selectionTo: number
  hasSelection: boolean
  documentMarkdown: string
  fileName: string
}

export interface AiActiveConfig {
  provider: AiProviderId
  baseUrl: string
  model: string
  providerPreset: AiProviderPresetId
  providerProfileId: string
  modelEntryId: string
}
