import type { AiChatAttachment } from '../../../shared/ai/types'
import {
  AI_ATTACHMENT_LIMITS,
  inferImageMimeType,
  isImageMimeType,
  isTextLikeFile,
} from '../../../shared/ai/attachments'

export type AiAttachmentErrorCode =
  | 'tooMany'
  | 'tooLarge'
  | 'unsupported'
  | 'readFailed'

export class AiAttachmentError extends Error {
  code: AiAttachmentErrorCode

  constructor(code: AiAttachmentErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

function newAttachmentId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('readFailed'))
    reader.readAsDataURL(file)
  })
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('readFailed'))
    reader.readAsText(file)
  })
}

export function normalizeImageUploadFile(file: File): File {
  const mime = inferImageMimeType(file.name, file.type)
  if (!mime) return file

  const hasUsableName = file.name && file.name !== 'blob' && file.name.includes('.')
  if (hasUsableName) return file

  const ext = mime.split('/')[1] || 'png'
  return new File([file], `pasted-image.${ext}`, { type: mime })
}

export async function createAttachmentFromFile(
  file: File,
  currentCount: number,
): Promise<AiChatAttachment> {
  return createAttachmentFromNormalizedFile(normalizeImageUploadFile(file), currentCount)
}

async function createAttachmentFromNormalizedFile(
  file: File,
  currentCount: number,
): Promise<AiChatAttachment> {
  if (currentCount >= AI_ATTACHMENT_LIMITS.maxCount) {
    throw new AiAttachmentError('tooMany', 'tooMany')
  }

  const inferredImageMime = inferImageMimeType(file.name, file.type)
  const mimeType = inferredImageMime || file.type || 'application/octet-stream'

  if (inferredImageMime || isImageMimeType(mimeType)) {
    if (file.size > AI_ATTACHMENT_LIMITS.maxImageBytes) {
      throw new AiAttachmentError('tooLarge', 'tooLarge')
    }
    const dataUrl = await readFileAsDataUrl(file).catch(() => {
      throw new AiAttachmentError('readFailed', 'readFailed')
    })
    if (!dataUrl.startsWith('data:')) {
      throw new AiAttachmentError('readFailed', 'readFailed')
    }
    return {
      id: newAttachmentId(),
      kind: 'image',
      name: file.name,
      mimeType: inferredImageMime || mimeType,
      dataUrl,
      size: file.size,
    }
  }

  if (isTextLikeFile(file.name, mimeType)) {
    if (file.size > AI_ATTACHMENT_LIMITS.maxTextFileBytes) {
      throw new AiAttachmentError('tooLarge', 'tooLarge')
    }
    const textContent = await readFileAsText(file).catch(() => {
      throw new AiAttachmentError('readFailed', 'readFailed')
    })
    return {
      id: newAttachmentId(),
      kind: 'file',
      name: file.name,
      mimeType,
      dataUrl: '',
      size: file.size,
      textContent,
    }
  }

  if (file.size > AI_ATTACHMENT_LIMITS.maxTextFileBytes) {
    throw new AiAttachmentError('tooLarge', 'tooLarge')
  }

  return {
    id: newAttachmentId(),
    kind: 'file',
    name: file.name,
    mimeType,
    dataUrl: '',
    size: file.size,
  }
}

export async function createAttachmentsFromFileList(
  files: FileList | File[],
  currentCount: number,
): Promise<AiChatAttachment[]> {
  const list = Array.from(files)
  if (!list.length) return []

  const remaining = AI_ATTACHMENT_LIMITS.maxCount - currentCount
  if (remaining <= 0) {
    throw new AiAttachmentError('tooMany', 'tooMany')
  }
  if (list.length > remaining) {
    throw new AiAttachmentError('tooMany', 'tooMany')
  }

  const result: AiChatAttachment[] = []
  for (const file of list) {
    result.push(await createAttachmentFromFile(file, currentCount + result.length))
  }
  return result
}

export function attachmentAcceptAttribute(): string {
  return [
    ...AI_ATTACHMENT_LIMITS.imageMimeTypes,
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
    '.pdf',
  ].join(',')
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
