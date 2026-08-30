/**
 * CSDN 适配器
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { createLogger } from '../../lib/logger'
import { markdownToHtml } from '../../lib/turndown'

const logger = createLogger('CSDN')

/** OBS policy content-length-range max is 5242880 (5MB) */
const CSDN_MAX_UPLOAD_BYTES = 5 * 1024 * 1024 - 128 * 1024

interface CSDNUserInfo {
  csdnid: string
  username: string
  avatarurl: string
}

export class CSDNAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'csdn',
    name: 'CSDN',
    icon: 'https://g.csdnimg.cn/static/logo/favicon32.ico',
    homepage: 'https://editor.csdn.net/md/',
    capabilities: ['article', 'draft', 'image_upload'],
  }

  /** 预处理配置: CSDN 使用 Markdown 格式 */
  readonly preprocessConfig = {
    outputFormat: 'markdown' as const,
  }

  private userInfo: CSDNUserInfo | null = null

  // CSDN API 签名密钥
  private readonly API_KEY = '203803574'
  private readonly API_SECRET = '9znpamsyl2c7cdrr9sas0le9vbc3r6ba'

  /** CSDN API 需要的 Header 规则 */
  private readonly HEADER_RULES = [
    {
      urlFilter: '*://bizapi.csdn.net/*',
      headers: {
        'Origin': 'https://editor.csdn.net',
        'Referer': 'https://editor.csdn.net/',
      },
      resourceTypes: ['xmlhttprequest'],
    },
    {
      urlFilter: '*://imgservice.csdn.net/*',
      headers: {
        'Origin': 'https://editor.csdn.net',
        'Referer': 'https://editor.csdn.net/',
      },
      resourceTypes: ['xmlhttprequest'],
    },
    {
      urlFilter: '*://csdn-img-blog.obs.cn-north-4.myhuaweicloud.com/*',
      headers: {
        'Origin': 'https://editor.csdn.net',
        'Referer': 'https://editor.csdn.net/',
      },
      resourceTypes: ['xmlhttprequest'],
    },
  ]

  async checkAuth(): Promise<AuthResult> {
    try {
      // 使用带签名的 API
      const apiPath = '/blog-console-api/v3/editor/getBaseInfo'
      const headers = await this.signRequest(apiPath, 'GET')

      const response = await this.runtime.fetch(
        `https://bizapi.csdn.net${apiPath}`,
        {
          method: 'GET',
          credentials: 'include',
          headers,
        }
      )

      const res = await response.json() as {
        code: number
        data?: {
          name: string
          nickname: string
          avatar: string
          blog_url: string
        }
      }

      logger.debug('checkAuth response:', res)

      if (res.code === 200 && res.data?.name) {
        this.userInfo = {
          csdnid: res.data.name,
          username: res.data.nickname || res.data.name,
          avatarurl: res.data.avatar,
        }
        return {
          isAuthenticated: true,
          userId: res.data.name,
          username: res.data.nickname || res.data.name,
          avatar: res.data.avatar,
        }
      }

      return { isAuthenticated: false }
    } catch (error) {
      logger.debug('checkAuth: not logged in -', error)
      return { isAuthenticated: false, error: (error as Error).message }
    }
  }

  /**
   * 生成 UUID
   */
  private createUuid(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0
      const v = c === 'x' ? r : (r & 0x3 | 0x8)
      return v.toString(16)
    })
  }

  /**
   * HMAC-SHA256 签名 (使用 Web Crypto API)
   */
  private async hmacSha256(message: string, secret: string): Promise<string> {
    const encoder = new TextEncoder()
    const keyData = encoder.encode(secret)
    const messageData = encoder.encode(message)

    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      keyData,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )

    const signature = await crypto.subtle.sign('HMAC', cryptoKey, messageData)

    // 转换为 Base64
    const bytes = new Uint8Array(signature)
    let binary = ''
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i])
    }
    return btoa(binary)
  }

  /**
   * 生成 CSDN API 签名
   * 签名格式: METHOD\nAccept\nContent-MD5\nContent-Type\n\nHeaders\nPath
   */
  private async signRequest(apiPath: string, method: 'GET' | 'POST' = 'POST'): Promise<Record<string, string>> {
    const nonce = this.createUuid()

    // GET: 没有 Content-Type，所以那一行为空
    // POST: Content-Type 为 application/json
    const signStr = method === 'GET'
      ? `GET\n*/*\n\n\n\nx-ca-key:${this.API_KEY}\nx-ca-nonce:${nonce}\n${apiPath}`
      : `POST\n*/*\n\napplication/json\n\nx-ca-key:${this.API_KEY}\nx-ca-nonce:${nonce}\n${apiPath}`

    logger.debug('Sign string:', JSON.stringify(signStr))

    const signature = await this.hmacSha256(signStr, this.API_SECRET)

    const headers: Record<string, string> = {
      'accept': '*/*',
      'x-ca-key': this.API_KEY,
      'x-ca-nonce': nonce,
      'x-ca-signature': signature,
      'x-ca-signature-headers': 'x-ca-key,x-ca-nonce',
    }

    if (method === 'POST') {
      headers['content-type'] = 'application/json'
    }

    return headers
  }

  async publish(article: Article, options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      logger.info('Starting publish...')

      // 1. 确保已登录
      if (!this.userInfo) {
        const auth = await this.checkAuth()
        if (!auth.isAuthenticated) {
          throw new Error('请先登录 CSDN')
        }
      }

      // Use pre-processed markdown content directly
      let markdown = article.markdown || ''

      // Process images in markdown
      markdown = await this.processImages(
        markdown,
        (src) => this.uploadImageByUrl(src),
        {
          skipPatterns: ['csdnimg.cn', 'csdn.net'],
          onProgress: options?.onImageProgress,
        }
      )

      // CSDN validates `content` (HTML) length. TipTap HTML often still contains huge
      // data: URIs after markdown images were rewritten — rebuild HTML from processed MD.
      const htmlContent = markdownToHtml(markdown)

      // Generate signature and save article
      const apiPath = '/blog-console-api/v3/mdeditor/saveArticle'
      const headers = await this.signRequest(apiPath)

      const response = await this.runtime.fetch(
        `https://bizapi.csdn.net${apiPath}`,
        {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            title: article.title,
            markdowncontent: markdown,
            content: htmlContent,
            readType: 'public',
            level: 0,
            tags: '',
            status: 2, // 草稿
            categories: '',
            type: 'original',
            original_link: '',
            authorized_status: false,
            not_auto_saved: '1',
            source: 'pc_mdeditor',
            cover_images: [],
            cover_type: 1,
            is_new: 1,
            vote_id: 0,
            resource_id: '',
            pubStatus: 'draft',
            creator_activity_id: '',
          }),
        }
      )

      const res = await response.json() as {
        code: number
        message?: string
        msg?: string
        data?: { id: string }
      }

      logger.debug('Save response:', res)

      if (res.code !== 200 || !res.data?.id) {
        const errMsg = res.msg || res.message || '保存草稿失败'
        if (/字数太多|分成几篇/.test(errMsg)) {
          throw new Error(
            `${errMsg}（当前约 ${markdown.length} 字，建议拆成多篇后再同步）`,
          )
        }
        throw new Error(errMsg)
      }

      const postId = res.data.id
      const draftUrl = `https://editor.csdn.net/md?articleId=${postId}`

      return this.createResult(true, {
        postId: postId,
        postUrl: draftUrl,
        draftOnly: options?.draftOnly ?? true,
      })
    }).catch((error) => this.createResult(false, {
      error: (error as Error).message,
    }))
  }

  /**
   * 通过 Blob 上传图片（覆盖基类方法）
   * 需要设置动态请求头规则以支持 MCP 调用
   */
  async uploadImage(file: Blob, _filename?: string): Promise<string> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      const dataUri = await this.blobToDataUri(file)
      const result = await this.uploadImageByUrl(dataUri)
      return result.url
    })
  }

  /**
   * 通过 URL 上传图片
   */
  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    let imageBlob: Blob
    let validExt = 'jpg'

    if (src.startsWith('data:')) {
      imageBlob = await this.dataUriToBlob(src)
      const mimeExt = (imageBlob.type || 'image/jpeg').split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'
      validExt = ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(mimeExt) ? mimeExt : 'jpg'
    } else {
      const imageResponse = await this.runtime.fetch(src)
      if (!imageResponse.ok) {
        throw new Error('图片下载失败: ' + src.slice(0, 120))
      }
      imageBlob = await imageResponse.blob()
      try {
        const basename = new URL(src).pathname.split('.').pop()?.toLowerCase() || ''
        if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(basename)) {
          validExt = basename
        }
      } catch {
        /* ignore */
      }
    }

    if (!imageBlob.size) {
      throw new Error('图片内容为空')
    }

    // CSDN OBS policy caps uploads at 5MB — compress oversized images first
    if (imageBlob.size > CSDN_MAX_UPLOAD_BYTES) {
      logger.info(
        `Image too large for CSDN (${Math.round(imageBlob.size / 1024)}KB), compressing…`,
      )
      const compressed = await this.compressImageForCsdn(imageBlob)
      imageBlob = compressed.blob
      validExt = compressed.ext
      logger.info(`Compressed to ${Math.round(imageBlob.size / 1024)}KB (.${validExt})`)
    }

    if (imageBlob.size > CSDN_MAX_UPLOAD_BYTES) {
      throw new Error(
        `图片过大（${Math.round(imageBlob.size / 1024)}KB），CSDN 限制约 5MB，压缩后仍超限`,
      )
    }

    // 3. 获取上传签名 (新 API: bizapi.csdn.net)
    const apiPath = '/resource-api/v1/image/direct/upload/signature'
    const headers = await this.signRequest(apiPath, 'POST')

    const signatureRes = await this.runtime.fetch(
      `https://bizapi.csdn.net${apiPath}`,
      {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          imageTemplate: '',
          appName: 'direct_blog_markdown',
          imageSuffix: validExt,
        }),
      }
    )

    const signatureData = await signatureRes.json() as {
      code: number
      data?: {
        filePath: string
        host: string
        accessId: string
        policy: string
        signature: string
        callbackUrl: string
        callbackBody: string
        callbackBodyType: string
        customParam: {
          rtype: string
          filePath: string
          isAudit: number
          'x-image-app': string
          type: string
          'x-image-suffix': string
          username: string
        }
      }
    }

    logger.debug('Upload signature response:', signatureData)

    if (signatureData.code !== 200 || !signatureData.data) {
      throw new Error('获取 CSDN 上传签名失败')
    }

    const uploadData = signatureData.data
    const customParam = uploadData.customParam

    // 4. 上传到华为云 OBS — session.fetch + FormData 常返回空 body / net::ERR_FAILED
    const formData = new FormData()
    formData.append('key', uploadData.filePath)
    formData.append('policy', uploadData.policy)
    formData.append('signature', uploadData.signature)
    formData.append('callbackBody', uploadData.callbackBody)
    formData.append('callbackBodyType', uploadData.callbackBodyType)
    formData.append('callbackUrl', uploadData.callbackUrl)
    formData.append('AccessKeyId', uploadData.accessId)
    formData.append('x:rtype', customParam.rtype)
    formData.append('x:filePath', customParam.filePath)
    formData.append('x:isAudit', String(customParam.isAudit))
    formData.append('x:x-image-app', customParam['x-image-app'])
    formData.append('x:type', customParam.type)
    formData.append('x:x-image-suffix', customParam['x-image-suffix'])
    formData.append('x:username', customParam.username)
    formData.append('file', imageBlob, `image.${validExt}`)

    const obsResponse = await globalThis.fetch(uploadData.host, {
      method: 'POST',
      headers: {
        Origin: 'https://editor.csdn.net',
        Referer: 'https://editor.csdn.net/',
      },
      body: formData,
    })

    const raw = await obsResponse.text()
    logger.debug('OBS upload response:', obsResponse.status, raw.slice(0, 300))

    if (!obsResponse.ok) {
      if (/EntityTooLarge/i.test(raw)) {
        throw new Error('图片超过 CSDN 5MB 上传限制，请缩小后再试')
      }
      throw new Error(`OBS 上传失败: HTTP ${obsResponse.status} ${raw.slice(0, 120)}`)
    }

    let imageUrl: string | undefined
    if (raw.trim()) {
      try {
        const obsRes = JSON.parse(raw) as {
          code?: number
          data?: { imageUrl?: string }
        }
        imageUrl = obsRes.data?.imageUrl
        if (obsRes.code && obsRes.code !== 200) {
          throw new Error(`OBS 上传失败: code=${obsRes.code}`)
        }
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('OBS 上传失败')) throw e
        // Callback may return non-JSON; fall through to CDN URL
      }
    }

    if (!imageUrl) {
      imageUrl = `https://img-blog.csdnimg.cn/${uploadData.filePath}`
    }

    return { url: imageUrl }
  }

  /**
   * Compress / resize image under CSDN OBS 5MB policy using Electron nativeImage.
   */
  private async compressImageForCsdn(
    blob: Blob,
  ): Promise<{ blob: Blob; ext: string }> {
    const { nativeImage } = await import('electron')
    const input = Buffer.from(await blob.arrayBuffer())
    let image = nativeImage.createFromBuffer(input)
    if (image.isEmpty()) {
      throw new Error('无法解码超大图片，请手动压缩后重试')
    }

    const qualities = [82, 70, 58, 45]
    const maxEdges = [2400, 1920, 1600, 1280, 1024]

    for (const maxEdge of maxEdges) {
      const { width, height } = image.getSize()
      if (width > maxEdge || height > maxEdge) {
        const scale = maxEdge / Math.max(width, height)
        image = image.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
          quality: 'better',
        })
      }

      for (const quality of qualities) {
        const jpeg = image.toJPEG(quality)
        if (jpeg.byteLength <= CSDN_MAX_UPLOAD_BYTES) {
          return {
            blob: new Blob([jpeg], { type: 'image/jpeg' }),
            ext: 'jpg',
          }
        }
      }
    }

    const fallback = image.toJPEG(40)
    return {
      blob: new Blob([fallback], { type: 'image/jpeg' }),
      ext: 'jpg',
    }
  }
}
