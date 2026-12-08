import type { AiChatMessage } from '../../../shared/ai/types'
import { serializeMessagesForProvider } from '../../../shared/ai/attachments'
import {
  formatListModelsHttpError,
  parseOpenAiCompatibleModelList,
} from '../../../shared/ai/list-models'
import type { AiProvider, ProviderConfig } from './base'
import { normalizeBaseUrl } from './base'

function parseSseLines(buffer: string, onData: (json: string) => void): string {
  const lines = buffer.split('\n')
  const rest = lines.pop() ?? ''
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) continue
    const data = trimmed.slice(5).trim()
    if (data === '[DONE]') continue
    if (data) onData(data)
  }
  return rest
}

export const openAiCompatProvider: AiProvider = {
  id: 'openai-compat',

  async chatStream(config, messages, signal, onDelta) {
    const baseUrl = normalizeBaseUrl(config.baseUrl)
    const url = `${baseUrl}/chat/completions`
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (config.apiKey) {
      headers.Authorization = `Bearer ${config.apiKey}`
    }

    const res = await fetch(url, {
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
      throw new Error(formatHttpError(res.status, text))
    }

    if (!res.body) {
      throw new Error('No response body')
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      buffer = parseSseLines(buffer, (json) => {
        try {
          const parsed = JSON.parse(json)
          const choice = parsed.choices?.[0]
          const delta = choice?.delta?.content
          const finishReason =
            typeof choice?.finish_reason === 'string' ? choice.finish_reason : null
          if (typeof delta === 'string' && delta) {
            onDelta(delta, finishReason ? { finishReason } : undefined)
          } else if (finishReason) {
            onDelta('', { finishReason })
          }
        } catch {
          /* ignore malformed chunk */
        }
      })
    }
  },

  async listModels(config, signal) {
    if (!config.apiKey) {
      throw new Error('API key not configured')
    }

    const baseUrl = normalizeBaseUrl(config.baseUrl)
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`,
    }

    const res = await fetch(`${baseUrl}/models`, { headers, signal })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(formatListModelsHttpError(res.status, text))
    }

    const data = await res.json()
    const ids = parseOpenAiCompatibleModelList(data)
    if (!ids.length) {
      throw new Error('Provider returned an empty model list')
    }
    return ids
  },

  async testConnection(config, signal) {
    try {
      const baseUrl = normalizeBaseUrl(config.baseUrl)
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      }
      if (config.apiKey) {
        headers.Authorization = `Bearer ${config.apiKey}`
      }

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 5,
          stream: false,
        }),
      })

      if (res.ok) return { ok: true }
      const text = await res.text().catch(() => '')
      return { ok: false, error: formatHttpError(res.status, text) }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  },
}

function formatHttpError(status: number, body: string): string {
  let detail = body.slice(0, 200)
  try {
    const parsed = JSON.parse(body)
    detail = parsed.error?.message || parsed.message || detail
  } catch {
    /* use raw */
  }
  return `HTTP ${status}: ${detail}`
}

export async function openAiChatComplete(
  config: ProviderConfig,
  messages: AiChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: config.model,
      messages: serializeMessagesForProvider('openai-compat', messages),
      temperature: config.temperature ?? 0.7,
      max_tokens: config.maxTokens ?? 4096,
      stream: false,
    }),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(formatHttpError(res.status, text))
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
  return data.choices?.[0]?.message?.content?.trim() ?? ''
}
