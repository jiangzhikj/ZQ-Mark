import type {
  AiChatMessage,
  AiChatRequest,
  AiConnectionTestResult,
  AiStreamChunk,
} from '../../../shared/ai/types'
import { serializeMessagesForProvider } from '../../../shared/ai/attachments'
import {
  formatListModelsHttpError,
  getStaticModelList,
  parseOllamaModelList,
  parseOpenAiCompatibleModelList,
  shouldUseStaticModelList,
} from '../../../shared/ai/list-models'

const WEB_AI_KEY_STORAGE = 'zq-mark-ai-api-key'
const WEB_PROVIDER_KEYS_STORAGE = 'zq-mark-ai-provider-keys'
const webAbortControllers = new Map<string, AbortController>()

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export function getWebApiKey(): string | null {
  try {
    return localStorage.getItem(WEB_AI_KEY_STORAGE)
  } catch {
    return null
  }
}

export function setWebApiKey(key: string): void {
  const trimmed = key.trim()
  if (!trimmed) {
    localStorage.removeItem(WEB_AI_KEY_STORAGE)
  } else {
    localStorage.setItem(WEB_AI_KEY_STORAGE, trimmed)
  }
}

export function clearWebApiKey(): void {
  localStorage.removeItem(WEB_AI_KEY_STORAGE)
}

function readProviderKeys(): Record<string, string> {
  try {
    const raw = localStorage.getItem(WEB_PROVIDER_KEYS_STORAGE)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, string>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeProviderKeys(keys: Record<string, string>): void {
  if (Object.keys(keys).length === 0) {
    localStorage.removeItem(WEB_PROVIDER_KEYS_STORAGE)
    return
  }
  localStorage.setItem(WEB_PROVIDER_KEYS_STORAGE, JSON.stringify(keys))
}

export function getWebProviderApiKey(providerId: string): string | null {
  const key = readProviderKeys()[providerId]
  return key?.trim() || null
}

export function setWebProviderApiKey(providerId: string, key: string): void {
  const trimmed = key.trim()
  const keys = readProviderKeys()
  if (!trimmed) {
    delete keys[providerId]
  } else {
    keys[providerId] = trimmed
  }
  writeProviderKeys(keys)
}

export function clearWebProviderApiKey(providerId: string): void {
  setWebProviderApiKey(providerId, '')
}

export async function webAiHasProviderApiKey(providerId: string): Promise<boolean> {
  return !!getWebProviderApiKey(providerId)
}

export async function webAiHasApiKey(): Promise<boolean> {
  return !!getWebApiKey()
}

function resolveConfig(req: AiChatRequest) {
  const provider = req.provider ?? 'openai-compat'
  const baseUrl = normalizeBaseUrl(req.baseUrl ?? 'https://api.openai.com/v1')
  const model = req.model ?? 'gpt-4o-mini'
  let apiKey: string | null = null
  if (provider !== 'ollama') {
    if (req.providerProfileId) {
      apiKey = getWebProviderApiKey(req.providerProfileId) ?? getWebApiKey()
    } else {
      apiKey = getWebApiKey()
    }
  }
  return { provider, baseUrl, model, apiKey, temperature: req.temperature, maxTokens: req.maxTokens }
}

async function streamOpenAiCompat(
  config: ReturnType<typeof resolveConfig>,
  messages: AiChatMessage[],
  signal: AbortSignal,
  onChunk: (chunk: AiStreamChunk) => void,
  requestId: string,
): Promise<string | undefined> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: config.model,
      messages: serializeMessagesForProvider('openai-compat', messages),
      temperature: config.temperature ?? 0.7,
      max_tokens: config.maxTokens ?? 4096,
      stream: true,
    }),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`)
  }

  if (!res.body) throw new Error('No response body')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  let finishReason: string | undefined
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const data = trimmed.slice(5).trim()
      if (!data || data === '[DONE]') continue
      try {
        const parsed = JSON.parse(data)
        const choice = parsed.choices?.[0]
        const delta = choice?.delta?.content
        if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
          finishReason = choice.finish_reason
        }
        if (typeof delta === 'string' && delta) {
          onChunk({ requestId, delta, done: false })
        }
      } catch {
        /* ignore */
      }
    }
  }
  return finishReason
}

async function streamOllama(
  config: ReturnType<typeof resolveConfig>,
  messages: AiChatMessage[],
  signal: AbortSignal,
  onChunk: (chunk: AiStreamChunk) => void,
  requestId: string,
): Promise<string | undefined> {
  const res = await fetch(`${config.baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: config.model,
      messages: serializeMessagesForProvider('ollama', messages),
      stream: true,
      options: {
        temperature: config.temperature ?? 0.7,
        num_predict: config.maxTokens ?? 4096,
      },
    }),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`)
  }

  if (!res.body) throw new Error('No response body')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  let finishReason: string | undefined
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed)
        const delta = parsed.message?.content
        if (parsed.done === true) {
          finishReason =
            typeof parsed.done_reason === 'string' ? parsed.done_reason : 'stop'
        }
        if (typeof delta === 'string' && delta) {
          onChunk({ requestId, delta, done: false })
        }
      } catch {
        /* ignore */
      }
    }
  }
  return finishReason
}

export async function webAiTestConnection(req: AiChatRequest): Promise<AiConnectionTestResult> {
  const config = resolveConfig(req)
  if (config.provider !== 'ollama' && !config.apiKey) {
    return { ok: false, error: 'API key not configured' }
  }

  try {
    if (config.provider === 'ollama') {
      const res = await fetch(`${config.baseUrl}/api/tags`)
      return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` }
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'Hi' }],
        max_tokens: 5,
      }),
    })

    return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` }
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) }
  }
}

export async function webAiListModels(req: AiChatRequest): Promise<string[]> {
  if (shouldUseStaticModelList(req)) {
    return getStaticModelList(req)
  }

  const config = resolveConfig(req)
  if (config.provider !== 'ollama' && !config.apiKey) {
    throw new Error('API key not configured')
  }

  try {
    if (config.provider === 'ollama') {
      const res = await fetch(`${config.baseUrl}/api/tags`)
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: failed to fetch Ollama models`)
      }
      const data = await res.json()
      const models = parseOllamaModelList(data)
      if (!models.length) {
        throw new Error('Ollama returned no local models — run `ollama pull <model>` first')
      }
      return models
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`,
    }
    const res = await fetch(`${config.baseUrl}/models`, { headers })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(formatListModelsHttpError(res.status, text))
    }
    const data = await res.json()
    const models = parseOpenAiCompatibleModelList(data)
    if (!models.length) {
      throw new Error('Provider returned an empty model list')
    }
    return models
  } catch (e: any) {
    throw new Error(e?.message || String(e))
  }
}

export async function webAiChatStream(
  messages: AiChatMessage[],
  req: AiChatRequest,
  onChunk: (chunk: AiStreamChunk) => void,
  onStart?: (requestId: string) => void,
): Promise<{ requestId: string }> {
  const config = resolveConfig(req)
  const requestId = crypto.randomUUID()
  onStart?.(requestId)

  if (config.provider !== 'ollama' && !config.apiKey) {
    onChunk({ requestId, delta: '', done: true, error: 'API key not configured' })
    throw new Error('API key not configured')
  }

  const controller = new AbortController()
  webAbortControllers.set(requestId, controller)

  try {
    const finishReason =
      config.provider === 'ollama'
        ? await streamOllama(config, messages, controller.signal, onChunk, requestId)
        : await streamOpenAiCompat(config, messages, controller.signal, onChunk, requestId)
    onChunk({
      requestId,
      delta: '',
      done: true,
      ...(finishReason ? { finishReason } : {}),
    })
    return { requestId }
  } catch (e: any) {
    const error = controller.signal.aborted ? 'Cancelled' : e?.message || String(e)
    onChunk({ requestId, delta: '', done: true, error })
    if (error !== 'Cancelled') {
      throw new Error(error)
    }
    return { requestId }
  } finally {
    webAbortControllers.delete(requestId)
  }
}

export function webAiCancelStream(requestId: string): boolean {
  const controller = webAbortControllers.get(requestId)
  if (!controller) return false
  controller.abort()
  webAbortControllers.delete(requestId)
  return true
}

export function webAiCancelAll(): void {
  for (const controller of webAbortControllers.values()) {
    controller.abort()
  }
  webAbortControllers.clear()
}

export const webAiApi = {
  setApiKey: async (key: string) => setWebApiKey(key),
  clearApiKey: async () => clearWebApiKey(),
  hasApiKey: webAiHasApiKey,
  setProviderApiKey: async (providerId: string, key: string) =>
    setWebProviderApiKey(providerId, key),
  clearProviderApiKey: async (providerId: string) => clearWebProviderApiKey(providerId),
  hasProviderApiKey: webAiHasProviderApiKey,
  testConnection: webAiTestConnection,
  listModels: webAiListModels,
  chat: async (messages: AiChatMessage[], req: AiChatRequest) => {
    let result = ''
    await webAiChatStream(messages, req, (chunk) => {
      if (chunk.error && chunk.error !== 'Cancelled') {
        throw new Error(chunk.error)
      }
      if (chunk.delta) result += chunk.delta
    })
    return result.trim()
  },
  chatStream: (
    messages: AiChatMessage[],
    req: AiChatRequest,
    onChunk: (chunk: AiStreamChunk) => void,
    onStart?: (requestId: string) => void,
  ) => webAiChatStream(messages, req, onChunk, onStart),
  cancelStream: async (requestId: string) => webAiCancelStream(requestId),
  cancelAll: () => webAiCancelAll(),
  weixinHtml: {
    openWindow: async () => false,
    requestContext: async () => null,
    replyContext: () => {},
    onCollectContext: () => () => {},
    isParentAlive: async () => false,
    openAiSettings: async () => false,
    openSyncWindow: async () => false,
    closeWindow: async () => false,
  },
}
