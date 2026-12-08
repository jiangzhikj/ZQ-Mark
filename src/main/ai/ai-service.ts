import { randomUUID } from 'crypto'
import type { WebContents } from 'electron'
import type {
  AiChatMessage,
  AiChatRequest,
  AiConnectionTestResult,
  AiProviderId,
  AiStreamChunk,
} from '../../shared/ai/types'
import { getStaticModelList, shouldUseStaticModelList } from '../../shared/ai/list-models'
import { getApiKey, getProviderApiKey, hasApiKey, hasProviderApiKey, setApiKey, clearApiKey, setProviderApiKey, clearProviderApiKey } from './ai-secret-store'
import { getAiProvider } from './providers/registry'
import type { ProviderConfig } from './providers/base'

interface ActiveStream {
  controller: AbortController
  webContents: WebContents
}

const activeStreams = new Map<string, ActiveStream>()

function resolveProviderConfig(req: AiChatRequest): ProviderConfig {
  return {
    provider: req.provider ?? 'openai-compat',
    baseUrl: req.baseUrl ?? 'https://api.openai.com/v1',
    model: req.model ?? 'gpt-4o-mini',
    temperature: req.temperature,
    maxTokens: req.maxTokens,
    apiKey: null,
  }
}

async function withApiKey(
  config: ProviderConfig,
  providerProfileId?: string,
): Promise<ProviderConfig> {
  if (config.provider === 'ollama') {
    return config
  }
  let apiKey = providerProfileId ? await getProviderApiKey(providerProfileId) : null
  if (!apiKey) {
    apiKey = await getApiKey()
  }
  return { ...config, apiKey }
}

function sendChunk(webContents: WebContents, chunk: AiStreamChunk): void {
  if (webContents.isDestroyed()) return
  webContents.send('ai:streamChunk', chunk)
}

export async function aiSetApiKey(key: string): Promise<void> {
  await setApiKey(key)
}

export async function aiClearApiKey(): Promise<void> {
  await clearApiKey()
}

export async function aiHasApiKey(): Promise<boolean> {
  return hasApiKey()
}

export async function aiSetProviderApiKey(providerId: string, key: string): Promise<void> {
  await setProviderApiKey(providerId, key)
}

export async function aiClearProviderApiKey(providerId: string): Promise<void> {
  await clearProviderApiKey(providerId)
}

export async function aiHasProviderApiKey(providerId: string): Promise<boolean> {
  return hasProviderApiKey(providerId)
}

export async function aiTestConnection(req: AiChatRequest): Promise<AiConnectionTestResult> {
  const config = await withApiKey(resolveProviderConfig(req), req.providerProfileId)
  if (config.provider !== 'ollama' && !config.apiKey) {
    return { ok: false, error: 'API key not configured' }
  }
  const provider = getAiProvider(config.provider)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30_000)
  try {
    return await provider.testConnection(config, controller.signal)
  } finally {
    clearTimeout(timeout)
  }
}

export async function aiListModels(req: AiChatRequest): Promise<string[]> {
  if (shouldUseStaticModelList(req)) {
    return getStaticModelList(req)
  }

  const config = await withApiKey(resolveProviderConfig(req), req.providerProfileId)
  if (config.provider !== 'ollama' && !config.apiKey) {
    throw new Error('API key not configured')
  }

  const provider = getAiProvider(config.provider)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    return await provider.listModels(config, controller.signal)
  } finally {
    clearTimeout(timeout)
  }
}

export async function aiChatComplete(messages: AiChatMessage[], req: AiChatRequest): Promise<string> {
  const config = await withApiKey(resolveProviderConfig(req), req.providerProfileId)
  if (config.provider !== 'ollama' && !config.apiKey) {
    throw new Error('API key not configured')
  }
  const provider = getAiProvider(config.provider)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 120_000)
  let result = ''

  try {
    await provider.chatStream(config, messages, controller.signal, (delta) => {
      result += delta
    })
    return result.trim()
  } finally {
    clearTimeout(timeout)
  }
}

export function aiChatStreamStart(
  webContents: WebContents,
  messages: AiChatMessage[],
  req: AiChatRequest,
): string {
  const requestId = randomUUID()
  const controller = new AbortController()
  activeStreams.set(requestId, { controller, webContents })

  void (async () => {
    try {
      const config = await withApiKey(resolveProviderConfig(req), req.providerProfileId)
      const provider = getAiProvider(config.provider)

    if (config.provider !== 'ollama' && !config.apiKey) {
        sendChunk(webContents, {
          requestId,
          delta: '',
          done: true,
          error: 'API key not configured',
        })
        return
      }

      let finishReason: string | undefined
      await provider.chatStream(config, messages, controller.signal, (delta, meta) => {
        if (meta?.finishReason) finishReason = meta.finishReason
        if (delta) {
          sendChunk(webContents, { requestId, delta, done: false })
        }
      })

      sendChunk(webContents, {
        requestId,
        delta: '',
        done: true,
        ...(finishReason ? { finishReason } : {}),
      })
    } catch (e: any) {
      if (controller.signal.aborted) {
        sendChunk(webContents, { requestId, delta: '', done: true, error: 'Cancelled' })
      } else {
        sendChunk(webContents, {
          requestId,
          delta: '',
          done: true,
          error: e?.message || String(e),
        })
      }
    } finally {
      activeStreams.delete(requestId)
    }
  })()

  return requestId
}

export function aiChatStreamCancel(requestId: string): boolean {
  const active = activeStreams.get(requestId)
  if (!active) return false
  active.controller.abort()
  activeStreams.delete(requestId)
  return true
}

export function aiCancelAllForWebContents(webContents: WebContents): void {
  for (const [id, active] of activeStreams.entries()) {
    if (active.webContents === webContents) {
      active.controller.abort()
      activeStreams.delete(id)
    }
  }
}

export type { AiProviderId }
