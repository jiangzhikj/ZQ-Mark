import type { AiProviderId, AiProviderPresetId } from './types'
import { getProviderPreset, presetSupportsRemoteModelList } from './providers'

export interface ListModelsProbe {
  provider?: AiProviderId
  providerPreset?: AiProviderPresetId
  baseUrl?: string
}

export function resolveListModelsPreset(probe: ListModelsProbe): AiProviderPresetId {
  if (probe.providerPreset) return probe.providerPreset
  if (probe.provider === 'ollama') return 'ollama'
  return 'custom'
}

/** Parse OpenAI-compatible GET /models responses (and minor variants). */
export function parseOpenAiCompatibleModelList(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const obj = payload as Record<string, unknown>

  if (Array.isArray(obj.data)) {
    return obj.data
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && 'id' in item) {
          return String((item as { id: unknown }).id)
        }
        return ''
      })
      .filter(Boolean)
  }

  if (Array.isArray(obj.models)) {
    return obj.models
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && 'id' in item) {
          return String((item as { id: unknown }).id)
        }
        return ''
      })
      .filter(Boolean)
  }

  return []
}

export function parseOllamaModelList(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const models = (payload as { models?: Array<{ name?: string }> }).models ?? []
  return models.map((m) => m.name).filter((name): name is string => !!name)
}

export function shouldUseStaticModelList(probe: ListModelsProbe): boolean {
  const presetId = resolveListModelsPreset(probe)
  return !presetSupportsRemoteModelList(presetId)
}

export function getStaticModelList(probe: ListModelsProbe): string[] {
  const presetId = resolveListModelsPreset(probe)
  return getProviderPreset(presetId).suggestedModels
}

export function formatListModelsHttpError(status: number, body: string): string {
  let detail = body.slice(0, 200)
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string }
      message?: string
    }
    detail = parsed.error?.message || parsed.message || detail
  } catch {
    /* use raw */
  }
  return `HTTP ${status}: ${detail}`
}
