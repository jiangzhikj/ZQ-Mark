import { parseOllamaModelList } from '../../../shared/ai/list-models'
import { serializeMessagesForProvider } from '../../../shared/ai/attachments'
import type { AiProvider } from './base'
import { normalizeBaseUrl } from './base'

export const ollamaProvider: AiProvider = {
  id: 'ollama',

  async chatStream(config, messages, signal, onDelta) {
    const baseUrl = normalizeBaseUrl(config.baseUrl)
    const url = `${baseUrl}/api/chat`

    const res = await fetch(url, {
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

      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = JSON.parse(trimmed)
          const delta = parsed.message?.content
          const finishReason =
            parsed.done === true
              ? typeof parsed.done_reason === 'string'
                ? parsed.done_reason
                : 'stop'
              : null
          if (typeof delta === 'string' && delta) {
            onDelta(delta, finishReason ? { finishReason } : undefined)
          } else if (finishReason) {
            onDelta('', { finishReason })
          }
        } catch {
          /* ignore */
        }
      }
    }
  },

  async listModels(config, signal) {
    const baseUrl = normalizeBaseUrl(config.baseUrl)
    const res = await fetch(`${baseUrl}/api/tags`, { signal })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: failed to fetch Ollama models`)
    }
    const data = await res.json()
    const models = parseOllamaModelList(data)
    if (!models.length) {
      throw new Error('Ollama returned no local models — run `ollama pull <model>` first')
    }
    return models
  },

  async testConnection(config, signal) {
    try {
      const baseUrl = normalizeBaseUrl(config.baseUrl)
      const res = await fetch(`${baseUrl}/api/tags`, { signal })
      if (!res.ok) {
        return { ok: false, error: `HTTP ${res.status}` }
      }
      return { ok: true }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  },
}
