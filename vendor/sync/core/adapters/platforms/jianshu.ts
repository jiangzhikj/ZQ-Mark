/**
 * 简书适配器
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { createLogger } from '../../lib/logger'

const logger = createLogger('Jianshu')

interface JianshuNotebook {
  id: number
}

interface JianshuNoteResponse {
  id?: number
}

interface JianshuAuthResponse {
  data?: {
    nickname?: string
    avatar?: string
    preferred_note_type?: string
  }
}

interface JianshuUploadTokenResponse {
  token: string
  key: string
}

interface QiniuUploadResponse {
  url?: string
  key?: string
  hash?: string
  error?: string
}

function resolveJianshuImageUrl(data: QiniuUploadResponse, keyFromToken?: string): string {
  if (data.url) return data.url
  const key = data.key || keyFromToken
  if (!key) {
    throw new Error('七牛上传响应缺少图片地址')
  }
  if (/^https?:\/\//i.test(key)) return key
  return `https://upload-images.jianshu.io/${key.replace(/^\/+/, '')}`
}

export class JianshuAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'jianshu',
    name: '简书',
    icon: 'https://www.jianshu.com/favicon.ico',
    homepage: 'https://www.jianshu.com/writer',
    capabilities: ['article', 'draft', 'image_upload', 'categories'],
  }

  readonly preprocessConfig = {
    outputFormat: 'html' as const,
  }

  private defaultNotebookId: number | null = null
  private preferredNoteType: 'plain' | 'markdown' = 'plain'

  private readonly HEADER_RULES = [
    {
      urlFilter: '*://www.jianshu.com/*',
      headers: {
        Origin: 'https://www.jianshu.com',
        Referer: 'https://www.jianshu.com/writer',
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
  ]

  async checkAuth(): Promise<AuthResult> {
    try {
      return await this.withHeaderRules(this.HEADER_RULES, async () => {
        const response = await this.runtime.fetch('https://www.jianshu.com/settings/basic.json', {
          method: 'GET',
          credentials: 'include',
        })
        const data = await response.json() as JianshuAuthResponse

        if (data.data?.nickname) {
          this.preferredNoteType = data.data.preferred_note_type === 'markdown' ? 'markdown' : 'plain'
          logger.debug('preferred_note_type:', this.preferredNoteType)
          return {
            isAuthenticated: true,
            username: data.data.nickname,
            avatar: data.data.avatar,
          }
        }

        this.defaultNotebookId = null
        return { isAuthenticated: false }
      })
    } catch (error) {
      logger.debug('checkAuth: not logged in -', error)
      return { isAuthenticated: false, error: (error as Error).message }
    }
  }

  async getNotebooks(): Promise<JianshuNotebook[]> {
    const response = await this.runtime.fetch('https://www.jianshu.com/author/notebooks', {
      method: 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
      },
    })
    return response.json() as Promise<JianshuNotebook[]>
  }

  async getDefaultNotebookId(): Promise<number> {
    // Always resolve from API so notebook list stays valid after re-login
    const notebooks = await this.getNotebooks()
    if (notebooks.length === 0) {
      throw new Error('没有可用的文集')
    }

    this.defaultNotebookId = notebooks[0]!.id
    return this.defaultNotebookId
  }

  async publish(article: Article, options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      logger.info('Starting publish...')
      const auth = await this.checkAuth()
      if (!auth.isAuthenticated) {
        throw new Error(auth.error || '请先登录简书')
      }

      const notebookId = await this.getDefaultNotebookId()
      const createResponse = await this.runtime.fetch('https://www.jianshu.com/author/notes', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          at_bottom: false,
          notebook_id: notebookId,
          title: article.title,
        }),
      })
      const createData = await createResponse.json() as JianshuNoteResponse

      if (!createData.id) {
        throw new Error('创建草稿失败')
      }

      const noteId = createData.id
      logger.debug('Draft created:', noteId)

      // Always upload images from HTML (reliable <img> tags), then format for note type
      const sourceHtml = article.html || ''
      const imageCache = new Map<string, ImageUploadResult>()
      const uploadCached = async (src: string): Promise<ImageUploadResult> => {
        const hit = imageCache.get(src)
        if (hit) return hit
        const result = await this.uploadImageByUrl(src)
        imageCache.set(src, result)
        return result
      }
      const imageOpts = {
        skipPatterns: ['jianshu.com', 'jianshuapi.com', 'upload-images.jianshu.io'],
        onProgress: options?.onImageProgress,
      }

      if (sourceHtml) {
        await this.processImages(sourceHtml, uploadCached, imageOpts)
      }

      let content: string
      if (this.preferredNoteType === 'markdown') {
        // Prefer renderer Turndown markdown (list formatting is correct in renderer DOM)
        content = article.markdown || sourceHtml
        content = await this.processImages(content, uploadCached, imageOpts)
      } else if (sourceHtml) {
        const processed = await this.processImages(sourceHtml, uploadCached, imageOpts)
        content = this.formatPlainContent(processed)
      } else {
        content = this.formatPlainMarkdownImages(
          await this.processImages(article.markdown || '', uploadCached, imageOpts),
        )
      }

      const updateResponse = await this.runtime.fetch(`https://www.jianshu.com/author/notes/${noteId}`, {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          id: String(noteId),
          autosave_control: 1,
          title: article.title,
          content,
        }),
      })
      const updateData = await updateResponse.json() as JianshuNoteResponse

      if (!updateData.id) {
        throw new Error('更新草稿失败')
      }

      logger.debug('Draft updated')
      const draftUrl = `https://www.jianshu.com/writer#/notebooks/${notebookId}/notes/${noteId}`

      return this.createResult(true, {
        postId: String(noteId),
        postUrl: draftUrl,
        draftOnly: options?.draftOnly ?? true,
      })
    }).catch((error) => this.createResult(false, {
      error: (error as Error).message,
    }))
  }

  private formatPlainContent(html: string): string {
    return html.replace(
      /<img\b[^>]*?\bsrc\s*=\s*(["'])([^"']+)\1[^>]*\/?>/gi,
      (_match, _quote, url: string) => this.formatJianshuImageBlock(url),
    )
  }

  private formatPlainMarkdownImages(markdown: string): string {
    return markdown.replace(
      /!\[([^\]]*)\]\(([^)]+)\)/g,
      (_match, _alt, url: string) => this.formatJianshuImageBlock(url),
    )
  }

  private formatJianshuImageBlock(url: string): string {
    const safe = url.replace(/"/g, '&quot;')
    return (
      '<div class="image-package">' +
      '<div class="image-container" style="max-width: 700px; max-height: 527px;">' +
      `<img data-original-src="${safe}" data-original="${safe}" src="${safe}">` +
      '</div></div>'
    )
  }

  private async getUploadToken(filename: string): Promise<JianshuUploadTokenResponse> {
    const response = await this.runtime.fetch(
      `https://www.jianshu.com/upload_images/token.json?filename=${encodeURIComponent(filename)}`,
      {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
        },
      }
    )
    return response.json() as Promise<JianshuUploadTokenResponse>
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    // Must use runtime.fetch so local-asset: / session cookies work
    const response = await this.runtime.fetch(src)
    if (!response.ok) {
      throw new Error('图片下载失败')
    }

    const blob = await response.blob()
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'
    let filename = `image_${Date.now()}.${ext}`

    try {
      if (!src.startsWith('data:') && !src.startsWith('local-asset:')) {
        const basename = new URL(src).pathname.split('/').pop() || ''
        if (/\.(jpe?g|png|gif|webp|bmp|svg)$/i.test(basename)) {
          filename = basename
        }
      }
    } catch {
      // ignore invalid URL
    }

    const { token, key } = await this.getUploadToken(filename)
    const formData = new FormData()
    formData.append('token', token)
    formData.append('key', key)
    formData.append('file', blob, filename)
    formData.append('x:protocol', 'https')

    // Qiniu upload is cross-origin and does not need session cookies
    const uploadResponse = await globalThis.fetch('https://upload.qiniup.com/', {
      method: 'POST',
      body: formData,
    })
    const raw = await uploadResponse.text()
    let uploadData: QiniuUploadResponse = {}
    if (raw) {
      try {
        uploadData = JSON.parse(raw) as QiniuUploadResponse
      } catch {
        throw new Error(`七牛上传失败: ${raw.slice(0, 120)}`)
      }
    }
    if (!uploadResponse.ok) {
      throw new Error(uploadData.error || `七牛上传失败 HTTP ${uploadResponse.status}`)
    }

    const url = resolveJianshuImageUrl(uploadData, key)
    logger.debug('Image uploaded:', url)
    return { url }
  }
}
