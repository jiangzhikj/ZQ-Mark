/**
 * 抖音图文适配器
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { signAWS4, crc32 } from '../../lib'
import { createLogger } from '../../lib/logger'

const logger = createLogger('Douyin')

const AID = '1128'
const IMAGEX_SERVICE_ID = 'jm8ajry58r'

const CREATION_ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

function generateCreationId(): string {
  let id = ''
  for (let i = 0; i < 8; i++) {
    id += CREATION_ID_CHARS[Math.floor(Math.random() * CREATION_ID_CHARS.length)]
  }
  return id + Date.now().toString()
}

interface DouyinSTSCredentials {
  AccessKeyID: string
  SecretAccessKey: string
  SessionToken: string
  ExpiredTime: string
}

interface ImageXApplyUploadResponse {
  Result?: {
    UploadAddress?: ImageXUploadAddress
  }
}

interface ImageXUploadAddress {
  StoreInfos: Array<{
    StoreUri: string
    Auth: string
  }>
  UploadHosts: string[]
  SessionKey: string
}

interface ImageXCommitUploadResponse {
  Result?: {
    PluginResult?: Array<{
      ImageWidth?: number
      ImageHeight?: number
    }>
  }
}

interface DouyinDraftResponse {
  status_code?: number
  status_msg?: string
}

interface DouyinAuthResponse {
  status_code?: number
  auth?: string
}

interface DouyinImageUrlResponse {
  url?: {
    url_list?: string[]
  }
}

interface DouyinImageInfo {
  key: string
  value: {
    url: string
    width: number
    height: number
  }
}

interface ScriptResult<T> {
  success: boolean
  data?: T
  error?: string
}

export class DouyinAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'douyin',
    name: '抖音图文',
    icon: 'https://lf1-cdn-tos.bytegoofy.com/goofy/ies/douyin_web/public/favicon.ico',
    homepage: 'https://creator.douyin.com',
    capabilities: ['article', 'draft', 'image_upload'],
  }

  readonly preprocessConfig = {
    outputFormat: 'markdown' as const,
  }

  private cachedSTS: DouyinSTSCredentials | null = null
  private stsExpiry = 0

  private readonly HEADER_RULES = [
    {
      urlFilter: '*://imagex.bytedanceapi.com/*',
      headers: {
        Origin: 'https://creator.douyin.com',
        Referer: 'https://creator.douyin.com/',
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
    {
      urlFilter: '*://tos-hl-x.snssdk.com/*',
      headers: {
        Origin: 'https://creator.douyin.com',
        Referer: 'https://creator.douyin.com/',
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
  ]

  async checkAuth(): Promise<AuthResult> {
    try {
      const cookies = await this.runtime.cookies.get('.douyin.com')
      const hasValue = (name: string) =>
        cookies.some((cookie) => cookie.name === name && !!cookie.value)

      // passport_assist_user is the primary signal used by Wechatsync;
      // sessionid / sessionid_ss / sid_tt cover creator.douyin.com sessions.
      const loggedIn =
        hasValue('passport_assist_user') ||
        hasValue('sessionid') ||
        hasValue('sessionid_ss') ||
        hasValue('sid_tt')

      if (loggedIn) {
        return { isAuthenticated: true }
      }

      return { isAuthenticated: false }
    } catch (error) {
      logger.debug('checkAuth: not logged in -', error)
      return { isAuthenticated: false, error: (error as Error).message }
    }
  }

  async publish(article: Article, options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      logger.info('Starting publish...')

      let markdown = article.markdown || ''
      const imageInfos: DouyinImageInfo[] = []

      markdown = await this.processImages(
        markdown,
        async (src) => {
          const result = await this.uploadImageFull(src)
          if (result.imageInfo) {
            imageInfos.push(result.imageInfo)
          }
          return { url: result.storeUri }
        },
        {
          skipPatterns: ['douyin.com', 'snssdk.com', 'byteimg.com', 'bytedanceapi.com', IMAGEX_SERVICE_ID],
          onProgress: options?.onImageProgress,
        }
      )

      let truncated = false
      if (markdown.length > 8000) {
        markdown = markdown.slice(0, 8000)
        truncated = true
        logger.warn('Content truncated to 8000 chars for Douyin limit')
      }

      const creationId = generateCreationId()
      const initTimestamp = Math.floor(Date.now() / 1000)
      const draftBody = {
        item: {
          common: {
            draft: {
              title: article.title,
              description: '',
              long_article: markdown,
              image_info: imageInfos,
              head_poster: '',
              text_extra: '[]',
              visibility_type: 0,
              timing: 0,
              creation_id: creationId,
              init_timestamp: initTimestamp,
              req_type: 0,
            },
          },
          cover: {},
        },
      }

      const draftResult = await this.executeInDouyinTab<DouyinDraftResponse>(
        `https://creator.douyin.com/web/api/media/aweme/draft?aid=${AID}`,
        'POST',
        draftBody
      )

      if (draftResult.status_code !== 0) {
        this.cachedSTS = null
        this.stsExpiry = 0
        throw new Error(draftResult.status_msg || '保存草稿失败')
      }

      logger.info('Draft saved successfully')
      const draftUrl = `https://creator.douyin.com/creator-micro/content/post/article?enter_from=draft&creation_id=${creationId}&init_timestamp=${initTimestamp}`

      return this.createResult(true, {
        postUrl: draftUrl,
        draftOnly: options?.draftOnly ?? true,
        message: truncated ? '内容已截断至 8000 字（抖音图文字数限制）' : undefined,
      })
    }).catch((error) => this.createResult(false, {
      error: (error as Error).message,
    }))
  }

  private async ensureDouyinTab(): Promise<number> {
    if (!this.runtime.tabs) {
      throw new Error('抖音发布需要浏览器 tabs API 支持')
    }

    const tabs = await this.runtime.tabs.query('https://creator.douyin.com/*')
    if (tabs.length > 0 && tabs[0]!.id) {
      return tabs[0]!.id
    }

    logger.info('No existing tab found, creating new one...')
    const tab = await this.runtime.tabs.create(
      'https://creator.douyin.com/creator-micro/content/post/article',
      false
    )
    await this.runtime.tabs.waitForLoad(tab.id)
    logger.info('New tab created and loaded:', tab.id)
    return tab.id
  }

  private async executeInDouyinTab<T>(
    url: string,
    method: string,
    body?: unknown
  ): Promise<T> {
    if (!this.runtime.tabs) {
      throw new Error('抖音发布需要浏览器 tabs API 支持')
    }

    const tabId = await this.ensureDouyinTab()
    logger.debug('Using tab:', tabId, 'for', method, url.substring(0, 80))

    const result = await this.runtime.tabs.executeScript(
      tabId,
      async (fetchUrl: string, fetchMethod: string, fetchBody: string | null) => {
        try {
          const options: RequestInit = {
            method: fetchMethod,
            credentials: 'include',
          }
          if (fetchBody) {
            options.headers = { 'Content-Type': 'application/json' }
            options.body = fetchBody
          }
          const response = await fetch(fetchUrl, options)
          return {
            success: true,
            data: await response.json(),
          } as ScriptResult<T>
        } catch (error) {
          return {
            success: false,
            error: (error as Error).message,
          } as ScriptResult<T>
        }
      },
      [url, method, body ? JSON.stringify(body) : null]
    )

    if (!result?.success) {
      throw new Error(result?.error || '请求失败')
    }

    return result.data!
  }

  private async getSTSCredentials(): Promise<DouyinSTSCredentials> {
    if (this.cachedSTS && Date.now() < this.stsExpiry - 60000) {
      return this.cachedSTS
    }

    const authResult = await this.executeInDouyinTab<DouyinAuthResponse>(
      `https://creator.douyin.com/web/api/media/upload/auth/v5/?aid=${AID}`,
      'GET'
    )

    if (authResult.status_code !== 0 || !authResult.auth) {
      this.cachedSTS = null
      this.stsExpiry = 0
      throw new Error('获取上传凭证失败')
    }

    const credentials = JSON.parse(authResult.auth) as DouyinSTSCredentials
    if (!credentials.AccessKeyID || !credentials.SecretAccessKey) {
      this.cachedSTS = null
      this.stsExpiry = 0
      throw new Error('上传凭证无效')
    }

    this.cachedSTS = credentials
    this.stsExpiry = new Date(credentials.ExpiredTime).getTime()
    logger.debug('Got STS credentials, expires:', credentials.ExpiredTime)
    return this.cachedSTS
  }

  private async uploadImageFull(src: string): Promise<{ storeUri: string; imageInfo?: DouyinImageInfo }> {
    let blob: Blob

    if (src.startsWith('data:')) {
      blob = await this.dataUriToBlob(src)
    } else {
      const response = await this.runtime.fetch(src, { method: 'GET' })
      if (!response.ok) {
        throw new Error(`图片下载失败: HTTP ${response.status}`)
      }
      blob = await response.blob()
    }

    if (!blob.size) {
      throw new Error('图片内容为空')
    }

    const credentials = await this.getSTSCredentials()
    const uploadAddress = await this.applyImageUpload(credentials)
    const storeUri = uploadAddress.StoreInfos[0]?.StoreUri

    if (!storeUri) {
      throw new Error('No store URI in upload address')
    }

    logger.debug('Apply upload success, storeUri:', storeUri)
    await this.uploadToTOS(uploadAddress, blob)

    const commitResult = await this.commitImageUpload(credentials, uploadAddress.SessionKey)
    const pluginResult = commitResult.PluginResult?.[0]
    const previewUrl = await this.getImagePreviewUrl(storeUri)
    const imageInfo: DouyinImageInfo = {
      key: storeUri,
      value: {
        url: previewUrl,
        width: pluginResult?.ImageWidth || 0,
        height: pluginResult?.ImageHeight || 0,
      },
    }

    logger.debug('Image uploaded:', storeUri, `(${imageInfo.value.width}x${imageInfo.value.height})`)
    return { storeUri, imageInfo }
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    const result = await this.uploadImageFull(src)
    return { url: result.storeUri }
  }

  private async applyImageUpload(credentials: DouyinSTSCredentials): Promise<ImageXUploadAddress> {
    const url = `https://imagex.bytedanceapi.com/?Action=ApplyImageUpload&Version=2018-08-01&ServiceId=${IMAGEX_SERVICE_ID}`
    const signResult = await signAWS4({
      method: 'GET',
      url,
      accessKeyId: credentials.AccessKeyID,
      secretAccessKey: credentials.SecretAccessKey,
      securityToken: credentials.SessionToken,
      region: 'cn-north-1',
      service: 'imagex',
    })

    // Node fetch — session.fetch + cookies can break signed ImageX requests
    const response = await globalThis.fetch(url, {
      method: 'GET',
      headers: { ...signResult.headers },
    })
    const data = await response.json() as ImageXApplyUploadResponse

    if (!data.Result?.UploadAddress) {
      throw new Error('Failed to apply image upload')
    }

    return data.Result.UploadAddress
  }

  private async uploadToTOS(uploadAddress: ImageXUploadAddress, file: Blob): Promise<void> {
    const storeInfo = uploadAddress.StoreInfos[0]
    const uploadHost = uploadAddress.UploadHosts[0]

    if (!storeInfo || !uploadHost) {
      throw new Error('Invalid upload address')
    }

    const uploadUrl = `https://${uploadHost}/${storeInfo.StoreUri}`
    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)
    const crc32Value = crc32(uint8Array)

    logger.debug('Uploading to TOS:', uploadUrl, 'size:', file.size, 'crc32:', crc32Value)

    // Electron session.fetch often fails (net::ERR_FAILED) on binary PUT to TOS
    const body =
      typeof Buffer !== 'undefined' ? Buffer.from(uint8Array) : uint8Array

    const response = await globalThis.fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        Authorization: storeInfo.Auth,
        'Content-Type': file.type || 'application/octet-stream',
        'Content-CRC32': crc32Value,
      },
      body,
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`TOS upload failed: ${response.status} ${text}`)
    }

    logger.debug('TOS upload success')
  }

  private async commitImageUpload(
    credentials: DouyinSTSCredentials,
    sessionKey: string
  ): Promise<NonNullable<ImageXCommitUploadResponse['Result']>> {
    const url = `https://imagex.bytedanceapi.com/?Action=CommitImageUpload&Version=2018-08-01&ServiceId=${IMAGEX_SERVICE_ID}`
    const body = JSON.stringify({ SessionKey: sessionKey })
    const signResult = await signAWS4({
      method: 'POST',
      url,
      accessKeyId: credentials.AccessKeyID,
      secretAccessKey: credentials.SecretAccessKey,
      securityToken: credentials.SessionToken,
      region: 'cn-north-1',
      service: 'imagex',
      body,
    })

    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers: {
        ...signResult.headers,
        'Content-Type': 'application/json',
      },
      body,
    })
    const data = await response.json() as ImageXCommitUploadResponse

    if (!data.Result) {
      throw new Error('Failed to commit image upload')
    }

    return data.Result
  }

  private async getImagePreviewUrl(uri: string): Promise<string> {
    const result = await this.executeInDouyinTab<DouyinImageUrlResponse>(
      `https://creator.douyin.com/aweme/v1/creator/get/url/?uri=${encodeURIComponent(uri)}&aid=${AID}`,
      'GET'
    )
    const previewUrl = result.url?.url_list?.[0]

    if (!previewUrl) {
      throw new Error('获取图片预览 URL 失败')
    }

    return previewUrl
  }
}
