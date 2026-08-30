/**
 * 头条适配器
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { createLogger } from '../../lib/logger'

const logger = createLogger('Toutiao')

interface ToutiaoMediaInfoResponse {
  data?: {
    user?: {
      id?: string | number
      screen_name?: string
      https_avatar_url?: string
    }
  }
}

interface ToutiaoPublishResponse {
  err_no?: number
  message?: string
  data?: {
    pgc_id?: string
  }
}

interface ToutiaoImageUploadResponse {
  code?: number
  message?: string
  data?: {
    image_url?: string
    image_uri?: string
    image_width?: number
    image_height?: number
  }
}

interface ScriptFetchResult<T> {
  success: boolean
  data?: T
  error?: string
}

export class ToutiaoAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'toutiao',
    name: '头条号',
    icon: 'https://sf1-ttcdn-tos.pstatp.com/obj/ttfe/pgcfe/sz/mp_logo.png',
    homepage: 'https://mp.toutiao.com/profile_v4/graphic/publish',
    capabilities: ['article', 'draft', 'image_upload', 'cover'],
  }

  readonly preprocessConfig = {
    outputFormat: 'html' as const,
    removeLinks: true,
    removeEmptyImages: true,
    removeDataAttributes: true,
    flattenNestedBold: true,
    unwrapSingleChildSpans: true,
  }

  private readonly HEADER_RULES = [
    {
      urlFilter: '*://mp.toutiao.com/*',
      headers: {
        Origin: 'https://mp.toutiao.com',
        Referer: 'https://mp.toutiao.com/profile_v4/graphic/publish',
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
  ]

  async checkAuth(): Promise<AuthResult> {
    try {
      return await this.withHeaderRules(this.HEADER_RULES, async () => {
        const data = await this.get<ToutiaoMediaInfoResponse>('https://mp.toutiao.com/mp/agw/media/get_media_info')
        logger.debug('checkAuth response:', data)

        if (data.data?.user?.id) {
          return {
            isAuthenticated: true,
            userId: String(data.data.user.id),
            username: data.data.user.screen_name,
            avatar: data.data.user.https_avatar_url,
          }
        }

        return { isAuthenticated: false }
      })
    } catch (error) {
      logger.debug('checkAuth: not logged in -', error)
      return { isAuthenticated: false, error: (error as Error).message }
    }
  }

  private async getCsrfToken(): Promise<string> {
    const response = await this.runtime.fetch('https://mp.toutiao.com/ttwid/check/', {
      method: 'HEAD',
      credentials: 'include',
      headers: {
        'x-secsdk-csrf-request': '1',
        'x-secsdk-csrf-version': '1.2.22',
      },
    })
    return response.headers.get('x-ware-csrf-token') || ''
  }

  async publish(article: Article, options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      logger.info('Starting publish...')

      let content = article.html || ''
      content = content.replace(/<figure[^>]*>\s*<\/figure>/gi, '')
      content = content.replace(/\n{3,}/g, '\n\n')
      content = await this.processImages(
        content,
        (src) => this.uploadImageByUrl(src),
        {
          skipPatterns: ['pstatp.com', 'toutiao.com', 'byteimg.com'],
          onProgress: options?.onImageProgress,
        }
      )
      content = content.replace(
        /<img\s+([^>]+)>/gi,
        '<div class="pgc-img"><img $1><p class="pgc-img-caption"></p></div>'
      )

      const extra = JSON.stringify({
        content_source: 100000000402,
        content_word_cnt: content.length,
        is_multi_title: 0,
        sub_titles: [],
        gd_ext: {
          entrance: '',
          from_page: 'publisher_mp',
          enter_from: 'PC',
          device_platform: 'mp',
          is_message: 0,
        },
      })
      const titleId = `${Date.now()}_${Math.random().toString().slice(2, 18)}`
      const params = new URLSearchParams()
      params.append('pgc_id', '0')
      params.append('source', '29')
      params.append('extra', extra)
      params.append('content', content)
      params.append('title', article.title)
      params.append('search_creation_info', JSON.stringify({
        searchTopOne: 0,
        abstract: '',
        clue_id: '',
      }))
      params.append('title_id', titleId)
      params.append('mp_editor_stat', '{}')
      params.append('is_refute_rumor', '0')
      params.append('save', '0')
      params.append('timer_status', '0')
      params.append('timer_time', '')
      params.append('educluecard', '')
      params.append('draft_form_data', JSON.stringify({ coverType: 3 }))
      params.append('pgc_feed_covers', '[]')
      params.append('article_ad_type', '3')
      params.append('is_fans_article', '0')
      params.append('govern_forward', '0')
      params.append('praise', '0')
      params.append('disable_praise', '0')
      params.append('tree_plan_article', '0')
      params.append('activity_tag', '0')
      params.append('trends_writing_tag', '0')
      params.append('claim_exclusive', '0')

      const publishResult = await this.publishViaContentScript(
        'https://mp.toutiao.com/mp/agw/article/publish?source=mp&type=article&aid=1231',
        params.toString()
      )
      logger.debug('publish response:', publishResult)

      if (publishResult.err_no !== 0 || !publishResult.data?.pgc_id) {
        throw new Error(publishResult.message || '发布失败')
      }

      const postId = publishResult.data.pgc_id
      const draftUrl = `https://mp.toutiao.com/profile_v4/graphic/publish?pgc_id=${postId}`

      return this.createResult(true, {
        postId,
        postUrl: draftUrl,
        draftOnly: options?.draftOnly ?? true,
      })
    }).catch((error) => this.createResult(false, {
      error: (error as Error).message,
    }))
  }

  private async ensureToutiaoTab(): Promise<number> {
    if (!this.runtime.tabs) {
      throw new Error('头条发布需要浏览器 tabs API 支持')
    }

    const tabs = await this.runtime.tabs.query('https://mp.toutiao.com/*')
    if (tabs.length > 0 && tabs[0]!.id) {
      return tabs[0]!.id
    }

    logger.info('No existing tab found, creating new one...')
    const tab = await this.runtime.tabs.create('https://mp.toutiao.com/profile_v4/graphic/publish', false)
    await this.runtime.tabs.waitForLoad(tab.id)
    logger.info('New tab created and loaded:', tab.id)
    return tab.id
  }

  private async publishViaContentScript(url: string, body: string): Promise<ToutiaoPublishResponse> {
    if (!this.runtime.tabs) {
      throw new Error('头条发布需要浏览器 tabs API 支持')
    }

    const tabId = await this.ensureToutiaoTab()
    logger.debug('Using tab:', tabId, 'to execute fetch in MAIN world')

    const result = await this.runtime.tabs.executeScript(
      tabId,
      async (fetchUrl: string, fetchBody: string) => {
        try {
          const response = await fetch(fetchUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: fetchBody,
            credentials: 'include',
          })
          return {
            success: true,
            data: await response.json(),
          } as ScriptFetchResult<ToutiaoPublishResponse>
        } catch (error) {
          return {
            success: false,
            error: (error as Error).message,
          } as ScriptFetchResult<ToutiaoPublishResponse>
        }
      },
      [url, body]
    )

    if (!result?.success) {
      throw new Error(result?.error || '发布请求失败')
    }

    return result.data!
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    const response = await this.runtime.fetch(src)
    if (!response.ok) {
      throw new Error(`图片下载失败: ${src}`)
    }

    const blob = await response.blob()
    const csrfToken = await this.getCsrfToken()
    const formData = new FormData()
    formData.append('image', blob, 'image.jpg')

    const uploadResponse = await this.runtime.fetch(
      'https://mp.toutiao.com/spice/image?upload_source=20020002&aid=1231&device_platform=web',
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'x-secsdk-csrf-token': csrfToken,
        },
        body: formData,
      }
    )

    const responseText = await uploadResponse.text()
    let result: ToutiaoImageUploadResponse
    try {
      result = JSON.parse(responseText) as ToutiaoImageUploadResponse
    } catch {
      throw new Error('图片上传响应解析失败')
    }

    logger.debug('Image upload response:', result)

    if (result.code !== 0 || !result.data) {
      throw new Error(result.message || '图片上传失败')
    }

    if (!result.data.image_url || !result.data.image_uri) {
      logger.error('Upload response missing URL:', result)
      throw new Error('图片上传返回数据不完整')
    }

    return {
      url: result.data.image_url,
      attrs: {
        class: '',
        'ic-uri': '',
        image_type: 'image/png',
        mime_type: '',
        web_uri: result.data.image_uri,
        img_width: String(result.data.image_width || 0),
        img_height: String(result.data.image_height || 0),
      },
    }
  }
}
