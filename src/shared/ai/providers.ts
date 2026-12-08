import type { AiProviderId, AiProviderPresetId, AiSettingsFields } from './types'
import { DEFAULT_AI_SETTINGS, OLLAMA_DEFAULT_BASE_URL, OLLAMA_DEFAULT_MODEL } from './types'

export interface AiProviderPreset {
  id: AiProviderPresetId
  protocol: AiProviderId
  baseUrl: string
  defaultModel: string
  suggestedModels: string[]
  requiresApiKey: boolean
  /** Whether GET /models (or Ollama /api/tags) is supported for this preset */
  supportsRemoteModelList: boolean
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'openai',
    protocol: 'openai-compat',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo', 'o1-mini'],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
  {
    id: 'deepseek',
    protocol: 'openai-compat',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
  {
    id: 'moonshot',
    protocol: 'openai-compat',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    suggestedModels: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
  {
    id: 'zhipu',
    protocol: 'openai-compat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    suggestedModels: [
      'glm-4-flash',
      'glm-4-air',
      'glm-4-airx',
      'glm-4-plus',
      'glm-4.6',
      'glm-4-long',
    ],
    requiresApiKey: true,
    supportsRemoteModelList: false,
  },
  {
    id: 'qwen',
    protocol: 'openai-compat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    suggestedModels: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-long'],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
  {
    id: 'siliconflow',
    protocol: 'openai-compat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    suggestedModels: [
      'deepseek-ai/DeepSeek-V3',
      'Qwen/Qwen2.5-72B-Instruct',
      'Pro/deepseek-ai/DeepSeek-R1',
    ],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
  {
    id: 'groq',
    protocol: 'openai-compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768'],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
  {
    id: 'ollama',
    protocol: 'ollama',
    baseUrl: OLLAMA_DEFAULT_BASE_URL,
    defaultModel: OLLAMA_DEFAULT_MODEL,
    suggestedModels: [OLLAMA_DEFAULT_MODEL, 'qwen2.5', 'deepseek-r1'],
    requiresApiKey: false,
    supportsRemoteModelList: true,
  },
  {
    id: 'custom',
    protocol: 'openai-compat',
    baseUrl: '',
    defaultModel: DEFAULT_AI_SETTINGS.aiModel,
    suggestedModels: ['gpt-4o-mini'],
    requiresApiKey: true,
    supportsRemoteModelList: true,
  },
]

const PRESET_BY_ID = new Map(AI_PROVIDER_PRESETS.map((p) => [p.id, p]))

export function getProviderPreset(id: AiProviderPresetId): AiProviderPreset {
  return PRESET_BY_ID.get(id) ?? PRESET_BY_ID.get('custom')!
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase()
}

/** Infer preset from saved settings (for migration / manual URL edits). */
export function resolveProviderPreset(
  settings: Pick<AiSettingsFields, 'aiProviderPreset' | 'aiBaseUrl' | 'aiProvider'>,
): AiProviderPresetId {
  if (settings.aiProviderPreset) {
    const preset = PRESET_BY_ID.get(settings.aiProviderPreset)
    if (preset) {
      if (settings.aiProviderPreset === 'custom') return 'custom'
      if (normalizeUrl(settings.aiBaseUrl) === normalizeUrl(preset.baseUrl)) {
        return settings.aiProviderPreset
      }
    }
  }

  if (settings.aiProvider === 'ollama') return 'ollama'

  const normalized = normalizeUrl(settings.aiBaseUrl)
  for (const preset of AI_PROVIDER_PRESETS) {
    if (preset.id === 'custom' || preset.id === 'ollama') continue
    if (normalizeUrl(preset.baseUrl) === normalized) return preset.id
  }

  return 'custom'
}

export function applyProviderPreset(presetId: AiProviderPresetId): Partial<AiSettingsFields> {
  const preset = getProviderPreset(presetId)
  return {
    aiProviderPreset: presetId,
    aiProvider: preset.protocol,
    aiBaseUrl: preset.id === 'custom' ? DEFAULT_AI_SETTINGS.aiBaseUrl : preset.baseUrl,
  }
}

export function presetRequiresApiKey(presetId: AiProviderPresetId): boolean {
  return getProviderPreset(presetId).requiresApiKey
}

export function getSuggestedModelsForPreset(presetId: AiProviderPresetId): string[] {
  return getProviderPreset(presetId).suggestedModels
}

export function presetSupportsRemoteModelList(presetId: AiProviderPresetId): boolean {
  return getProviderPreset(presetId).supportsRemoteModelList
}
