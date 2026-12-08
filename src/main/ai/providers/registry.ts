import type { AiProviderId } from '../../shared/ai/types'
import type { AiProvider } from './base'
import { openAiCompatProvider } from './openai-compat'
import { ollamaProvider } from './ollama'

const providers: Record<AiProviderId, AiProvider> = {
  'openai-compat': openAiCompatProvider,
  ollama: ollamaProvider,
}

export function getAiProvider(id: AiProviderId): AiProvider {
  const provider = providers[id]
  if (!provider) throw new Error(`Unknown AI provider: ${id}`)
  return provider
}
