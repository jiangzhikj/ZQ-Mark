import type { AiChatMessage, AiConnectionTestResult, AiProviderId } from '../../shared/ai/types'

export interface ProviderConfig {
  provider: AiProviderId
  baseUrl: string
  model: string
  apiKey?: string | null
  temperature?: number
  maxTokens?: number
}

export interface ProviderStreamMeta {
  finishReason?: string | null
}

export type ProviderStreamOnDelta = (delta: string, meta?: ProviderStreamMeta) => void

export interface AiProvider {
  id: AiProviderId
  chatStream(
    config: ProviderConfig,
    messages: AiChatMessage[],
    signal: AbortSignal,
    onDelta: ProviderStreamOnDelta,
  ): Promise<void>
  listModels(config: ProviderConfig, signal?: AbortSignal): Promise<string[]>
  testConnection(config: ProviderConfig, signal?: AbortSignal): Promise<AiConnectionTestResult>
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}
