/**
 * 什么值得买适配器
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { createLogger } from '../../lib/logger'

const logger = createLogger('Smzdm')

const SMZDM_DEFAULT_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-origin',
}

function isWafChallenge(body: string): boolean {
  return body.includes('probe.js') || body.includes('var buid')
}

interface SmzdmUploadResponse {
  error_code: number
  error_msg?: string
  data?: {
    url?: string
  }
}

interface SmzdmSubmitResponse {
  error_code: number
  error_msg?: string
  data?: unknown
}

export class SmzdmAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'smzdm',
    name: '什么值得买',
    icon: 'https://www.smzdm.com/favicon.ico',
    homepage: 'https://post.smzdm.com/tougao/',
    capabilities: ['article', 'draft', 'image_upload'],
  }

  readonly preprocessConfig = {
    outputFormat: 'html' as const,
    removeLinks: true,
  }

  private readonly HEADER_RULES = [
    {
      urlFilter: '*://post.smzdm.com/*',
      headers: {
        Origin: 'https://post.smzdm.com',
        Referer: 'https://post.smzdm.com/',
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
  ]

  private _currentArticleId: string | null = null

  private async fetchWithRetry(
    url: string,
    options: RequestInit = {},
    maxRetries = 5,
  ): Promise<Response> {
    const headers = {
      ...SMZDM_DEFAULT_HEADERS,
      ...(options.headers as Record<string, string> | undefined),
    }
    const requestOptions: RequestInit = { ...options, headers }

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const response = await this.runtime.fetch(url, requestOptions)
      const body = await response.clone().text()

      if (!isWafChallenge(body)) {
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        })
      }

      logger.warn(`WAF challenge on attempt ${attempt}/${maxRetries}: ${url}`)
      if (attempt < maxRetries) {
        await this.sleep(1500 * attempt)
      }
    }

    throw new Error('请求被 WAF 拦截，请稍后重试')
  }

  async checkAuth(): Promise<AuthResult> {
    try {
      return await this.withHeaderRules(this.HEADER_RULES, async () => {
        const html = await (await this.fetchWithRetry('https://post.smzdm.com/tougao/', {
          credentials: 'include',
        })).text()

        if (!html.includes('release-new')) {
          return { isAuthenticated: false, error: '未登录' }
        }

        const nameMatch = html.match(/class="user-name[^"]*"[^>]*>([^<]+)</)
          || html.match(/nickname['"]\s*:\s*['"]([^'"]+)/)
        const username = nameMatch ? nameMatch[1]!.trim() : undefined

        const avatarMatch = html.match(/class="user-avatar[^"]*"[^>]*src="([^"]+)"/)
          || html.match(/avatar['"]\s*:\s*['"]([^'"]+)/)
        const avatar = avatarMatch ? avatarMatch[1] : undefined

        return {
          isAuthenticated: true,
          username,
          avatar,
        }
      })
    } catch (error) {
      return { isAuthenticated: false, error: (error as Error).message }
    }
  }

  private async createNewArticle(): Promise<string> {
    const html = await (await this.fetchWithRetry('https://post.smzdm.com/tougao/', {
      credentials: 'include',
    })).text()

    const match = html.match(/href="\/edit\/([^"]+)"\s+class="release-new"/)
      || html.match(/class="release-new"[^>]*href="\/edit\/([^"]+)"/)

    if (!match) {
      throw new Error('无法创建新文章，请确认已登录什么值得买')
    }

    const articleId = match[1]!
    logger.debug('Created new article:', articleId)
    return articleId
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    const response = await this.runtime.fetch(src)
    const blob = await response.blob()

    if (!this._currentArticleId) {
      throw new Error('上传图片需要先创建文章')
    }

    const formData = new FormData()
    formData.append('imgFile', blob, 'WU_FILE_0')
    formData.append('type', blob.type || 'image/png')
    formData.append('article_id', this._currentArticleId)
    formData.append('insert', '1')
    formData.append('storage', '1')
    formData.append('size', String(blob.size))

    const uploadResponse = await this.fetchWithRetry('https://post.smzdm.com/api/images/upload/local', {
      method: 'POST',
      credentials: 'include',
      body: formData,
    })
    const result = await uploadResponse.json() as SmzdmUploadResponse

    if (result.error_code !== 0 || !result.data?.url) {
      throw new Error(`图片上传失败: ${result.error_msg || JSON.stringify(result)}`)
    }

    logger.debug(`Image uploaded: ${result.data.url}`)
    return { url: result.data.url }
  }

  async publish(article: Article, _options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      try {
        const articleId = await this.createNewArticle()
        this._currentArticleId = articleId
        await this.sleep(800)

        let content = article.html || ''
        content = await this.processImages(
          content,
          (src) => this.uploadImageByUrl(src),
          {
            skipPatterns: ['zdmimg.com', 'smzdm.com'],
            onProgress: _options?.onImageProgress,
          }
        )

        const params = new URLSearchParams()
        params.append('article_id', articleId)
        params.append('submit_type', 'auto_save')
        params.append('title', article.title)
        params.append('editorValue', content)
        params.append('series_title', '')
        params.append('focus_image', '')
        params.append('series_order_id', '0')
        params.append('series_id', '0')
        params.append('anonymous', '0')
        params.append('first_publish', '0')
        params.append('remark', '')
        params.append('create_state_type', '3')
        params.append('ai_state_type', '3')
        params.append('square_pic_url', '')
        params.append('cover_image_rectangle', '')
        params.append('custom_topics', '')
        params.append('group_id', '')

        const saveResponse = await this.fetchWithRetry('https://post.smzdm.com/api/editor/article/submit', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          },
          body: params.toString(),
        })
        const saveResult = await saveResponse.json() as SmzdmSubmitResponse

        if (saveResult.error_code !== 0) {
          throw new Error(`保存草稿失败: ${saveResult.error_msg || JSON.stringify(saveResult)}`)
        }

        logger.debug('Draft saved:', saveResult.data)
        return this.createResult(true, {
          postId: articleId,
          postUrl: `https://post.smzdm.com/edit/${articleId}`,
          draftOnly: true,
        })
      } catch (error) {
        return this.createResult(false, {
          error: (error as Error).message,
        })
      } finally {
        this._currentArticleId = null
      }
    })
  }

  /** WAF backoff with small jitter (matches Wechatsync) */
  private async sleep(ms: number): Promise<void> {
    const jitter = Math.floor(Math.random() * 500)
    await this.delay(ms + jitter)
  }
}
