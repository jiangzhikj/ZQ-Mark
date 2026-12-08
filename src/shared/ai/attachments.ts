import type { AiChatMessage, AiChatAttachment, AiProviderId } from './types'

export type { AiChatAttachment, AiChatAttachmentKind } from './types'

export const AI_ATTACHMENT_LIMITS = {
  maxCount: 4,
  maxImageBytes: 5 * 1024 * 1024,
  maxTextFileBytes: 256 * 1024,
  imageMimeTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
} as const

const VISION_MODEL_PATTERNS: RegExp[] = [
  /gpt-4o/i,
  /gpt-4-vision/i,
  /gpt-4\.1/i,
  /gpt-4\.5/i,
  /gpt-5/i,
  /chatgpt-4o/i,
  /\bo1[-:]/i,
  /\bo3[-:]/i,
  /\bo4[-:]/i,
  /claude-3/i,
  /claude-4/i,
  /claude-opus-4/i,
  /claude-sonnet-4/i,
  /gemini-.*-pro/i,
  /gemini-.*-flash/i,
  /gemini-1\.5/i,
  /gemini-2/i,
  /gemini-3/i,
  /qwen.*vl/i,
  /qwen2-vl/i,
  /qwen3-vl/i,
  /qwen-vl/i,
  /glm-4v/i,
  /glm4v/i,
  /glm-4\.5v/i,
  /deepseek-vl/i,
  /\bkimi[-_]/i,
  /moonshot.*vision/i,
  /llava/i,
  /minicpm-v/i,
  /pixtral/i,
  /moondream/i,
  /internvl/i,
  /step-.*-vision/i,
  /gpt-4-turbo(?!.*preview)/i,
]

const TEXT_FILE_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.xml',
  '.html',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.yaml',
  '.yml',
  '.log',
  '.ini',
  '.toml',
]

export function isVisionCapableModel(model: string): boolean {
  const name = model.trim()
  if (!name) return false
  return VISION_MODEL_PATTERNS.some((pattern) => pattern.test(name))
}

export function isImageMimeType(mimeType: string): boolean {
  return (AI_ATTACHMENT_LIMITS.imageMimeTypes as readonly string[]).includes(mimeType)
}

export function inferImageMimeType(name: string, mimeType = ''): string | null {
  if (mimeType && isImageMimeType(mimeType)) return mimeType
  const lower = name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.webp')) return 'image/webp'
  return null
}

export function isImageFile(name: string, mimeType = ''): boolean {
  return inferImageMimeType(name, mimeType) !== null
}

export function isTextLikeFile(name: string, mimeType: string): boolean {
  if (mimeType.startsWith('text/')) return true
  if (mimeType === 'application/json' || mimeType === 'application/xml') return true
  const lower = name.toLowerCase()
  return TEXT_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export function extractBase64FromDataUrl(dataUrl: string): string {
  const match = dataUrl.match(/^data:[^;]+;base64,(.+)$/)
  return match?.[1] ?? ''
}

function buildAttachmentTextSuffix(attachments: AiChatAttachment[]): string {
  const lines: string[] = []
  for (const att of attachments) {
    if (att.kind === 'image') continue
    if (att.textContent) {
      lines.push(`--- ${att.name} ---\n${att.textContent}`)
    } else {
      lines.push(`[Attachment: ${att.name}]`)
    }
  }
  return lines.join('\n\n')
}

function buildUserTextContent(message: AiChatMessage): string {
  const base = message.content.trim()
  const suffix = message.attachments?.length
    ? buildAttachmentTextSuffix(message.attachments)
    : ''
  if (base && suffix) return `${base}\n\n${suffix}`
  return base || suffix
}

function serializeOpenAiMessage(message: AiChatMessage): Record<string, unknown> {
  const images =
    message.attachments?.filter((att) => att.kind === 'image' && att.dataUrl) ?? []
  const text = buildUserTextContent(message)

  if (!images.length) {
    return { role: message.role, content: text || message.content }
  }

  const parts: Record<string, unknown>[] = []
  if (text) {
    parts.push({ type: 'text', text })
  } else if (images.length) {
    // Some OpenAI-compatible gateways reject image-only multipart payloads.
    parts.push({ type: 'text', text: ' ' })
  }

  for (const image of images) {
    parts.push({
      type: 'image_url',
      image_url: { url: image.dataUrl, detail: 'auto' },
    })
  }

  return { role: message.role, content: parts }
}

function serializeOllamaMessage(message: AiChatMessage): Record<string, unknown> {
  const images =
    message.attachments
      ?.filter((att) => att.kind === 'image' && att.dataUrl)
      .map((att) => extractBase64FromDataUrl(att.dataUrl))
      .filter(Boolean) ?? []

  const text = buildUserTextContent(message) || message.content

  const payload: Record<string, unknown> = {
    role: message.role,
    content: text || (images.length ? ' ' : ''),
  }

  if (images.length) {
    payload.images = images
  }

  return payload
}

export function serializeMessageForProvider(
  provider: AiProviderId,
  message: AiChatMessage,
): Record<string, unknown> {
  if (message.role === 'assistant' || !message.attachments?.length) {
    return { role: message.role, content: message.content }
  }

  return provider === 'ollama'
    ? serializeOllamaMessage(message)
    : serializeOpenAiMessage(message)
}

export function serializeMessagesForProvider(
  provider: AiProviderId,
  messages: AiChatMessage[],
): Record<string, unknown>[] {
  return messages.map((message) => serializeMessageForProvider(provider, message))
}

export function sanitizeMessageAttachmentsForModel(
  message: AiChatMessage,
  visionCapable: boolean,
): AiChatMessage {
  if (message.role === 'assistant' || !message.attachments?.length) {
    return message
  }

  const validAttachments = message.attachments.filter(
    (att) => att.kind !== 'image' || !!att.dataUrl,
  )
  const invalidImages = message.attachments.filter(
    (att) => att.kind === 'image' && !att.dataUrl,
  )
  const invalidImageNotes = invalidImages.map((att) => `[Image: ${att.name}]`)

  if (!visionCapable) {
    const fileAttachments = validAttachments.filter((att) => att.kind !== 'image')
    const imageNotes = message.attachments
      .filter((att) => att.kind === 'image')
      .map((att) => `[Image: ${att.name}]`)

    const content = [message.content.trim(), ...imageNotes].filter(Boolean).join('\n\n')

    return {
      role: message.role,
      content,
      attachments: fileAttachments.length ? fileAttachments : undefined,
    }
  }

  const content = [message.content.trim(), ...invalidImageNotes].filter(Boolean).join('\n\n')

  return {
    role: message.role,
    content,
    attachments: validAttachments.length ? validAttachments : undefined,
  }
}

export function cloneChatAttachments(attachments: AiChatAttachment[]): AiChatAttachment[] {
  return attachments.map((att) => ({ ...att }))
}
