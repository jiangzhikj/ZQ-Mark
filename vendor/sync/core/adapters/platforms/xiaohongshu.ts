/**
 * 小红书适配器
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { markdownToProseMirror, type ProseMirrorDoc } from '../../lib/markdown-to-prosemirror'
import { createLogger } from '../../lib/logger'

const logger = createLogger('Xiaohongshu')

const XHS_HOMEPAGE = 'https://creator.xiaohongshu.com/publish/publish?from=menu&target=article'
const XHS_API_BASE = 'https://creator.xiaohongshu.com'
const XHS_MAX_CHARS = 10000

interface XhsUserInfoResponse {
  success?: boolean
  data?: {
    userId?: string
    userName?: string
    userAvatar?: string
  }
}

interface ScriptResult {
  success: boolean
  error?: string
  fileId?: string
  previewUrl?: string
}

export class XiaohongshuAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'xiaohongshu',
    name: '小红书',
    icon: 'https://www.xiaohongshu.com/favicon.ico',
    homepage: XHS_HOMEPAGE,
    capabilities: ['article', 'draft', 'image_upload'],
  }

  readonly preprocessConfig = {
    outputFormat: 'markdown' as const,
  }

  private userId: string | null = null
  /** Tabs that already have article-draft IndexedDB ready */
  private draftReadyTabs = new Set<number>()

  private readonly HEADER_RULES = [
    {
      urlFilter: '*://creator.xiaohongshu.com/*',
      headers: {
        Origin: 'https://creator.xiaohongshu.com',
        Referer: XHS_HOMEPAGE,
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
    {
      urlFilter: '*://ros-upload.xiaohongshu.com/*',
      headers: {
        Origin: 'https://creator.xiaohongshu.com',
        Referer: 'https://creator.xiaohongshu.com/',
      },
      resourceTypes: ['xmlhttprequest' as const],
    },
  ]

  private async ensureXHSTab(): Promise<number> {
    if (!this.runtime.tabs) {
      throw new Error('小红书发布需要浏览器 tabs API 支持')
    }

    const tabs = await this.runtime.tabs.query('https://creator.xiaohongshu.com/*')
    // Drop stale readiness marks for destroyed tabs
    const liveIds = new Set(tabs.map((t) => t.id).filter((id): id is number => id != null))
    for (const id of Array.from(this.draftReadyTabs)) {
      if (!liveIds.has(id)) this.draftReadyTabs.delete(id)
    }

    let tabId: number
    if (tabs.length > 0 && tabs[0]!.id) {
      tabId = tabs[0]!.id
    } else {
      logger.info('No existing XHS creator tab found, creating new one...')
      const tab = await this.runtime.tabs.create(XHS_HOMEPAGE, false)
      await this.runtime.tabs.waitForLoad(tab.id)
      logger.info('New XHS creator tab created and loaded:', tab.id)
      tabId = tab.id
    }

    await this.waitForDraftStore(tabId)
    return tabId
  }

  /** SPA 初始化 IndexedDB 需要时间，轮询直到 article-draft store 可用 */
  private async waitForDraftStore(tabId: number, timeoutMs = 10 * 60 * 1000): Promise<void> {
    if (!this.runtime.tabs) return
    if (this.draftReadyTabs.has(tabId)) return

    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const ready = await this.runtime.tabs.executeScript(
        tabId,
        async () => {
          // Must NOT create an empty DB — that blocks the SPA from creating article-draft.
          return await new Promise<boolean>((resolve) => {
            try {
              let createdByProbe = false
              const request = indexedDB.open('draft-database-v1')
              request.onupgradeneeded = () => {
                createdByProbe = true
              }
              request.onerror = () => resolve(false)
              request.onsuccess = () => {
                const db = request.result
                if (createdByProbe) {
                  db.close()
                  try {
                    indexedDB.deleteDatabase('draft-database-v1')
                  } catch {
                    /* ignore */
                  }
                  resolve(false)
                  return
                }
                const ok = db.objectStoreNames.contains('article-draft')
                db.close()
                resolve(ok)
              }
            } catch {
              resolve(false)
            }
          })
        },
        [],
      )
      if (ready) {
        this.draftReadyTabs.add(tabId)
        return
      }
      await this.delay(500)
    }
    throw new Error('小红书编辑器未就绪（草稿库未初始化），请确认已登录创作者平台后重试')
  }

  private async fetchUserInfo(): Promise<XhsUserInfoResponse> {
    const response = await this.runtime.fetch(`${XHS_API_BASE}/api/galaxy/user/info`, {
      credentials: 'include',
      headers: {
        Accept: 'application/json, text/plain, */*',
      },
    })
    return response.json() as Promise<XhsUserInfoResponse>
  }

  async checkAuth(): Promise<AuthResult> {
    try {
      return await this.withHeaderRules(this.HEADER_RULES, async () => {
        const data = await this.fetchUserInfo()

        if (data.success && data.data) {
          this.userId = data.data.userId || null
          logger.info('XHS auth success:', data.data.userName)
          return {
            isAuthenticated: true,
            userId: this.userId || undefined,
            username: data.data.userName,
            avatar: data.data.userAvatar,
          }
        }

        this.userId = null
        return {
          isAuthenticated: false,
          error: '未登录小红书创作者平台',
        }
      })
    } catch (error) {
      logger.error('checkAuth error:', error)
      this.userId = null
      return {
        isAuthenticated: false,
        error: (error as Error).message,
      }
    }
  }

  async publish(article: Article, options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      logger.info('Starting publish to Xiaohongshu...')

      if (!this.runtime.tabs) {
        throw new Error('小红书发布需要浏览器 tabs API 支持')
      }

      const tabId = await this.ensureXHSTab()

      // Always refresh userId — avoid stale id after logout/re-login
      const userInfo = await this.fetchUserInfo()
      if (!userInfo.success || !userInfo.data?.userId) {
        this.userId = null
        throw new Error('请先登录小红书创作者平台')
      }
      this.userId = userInfo.data.userId

      // Upload images first — length check must not count huge data: URIs
      let markdown = article.markdown || article.html || ''
      markdown = await this.processImages(
        markdown,
        (src) => this.uploadImageByUrl(src),
        {
          skipPatterns: ['xhscdn.com', 'xiaohongshu.com', 'ros-preview'],
          onProgress: options?.onImageProgress,
        },
      )

      if (/data:image\/|local-asset:|file:\/\//i.test(markdown)) {
        throw new Error('图片未能上传到小红书图床，请检查网络后重试')
      }

      const plainTextLength = this.getPlainTextLength(markdown)
      if (plainTextLength > XHS_MAX_CHARS) {
        throw new Error(`文章字数超出小红书限制：当前 ${plainTextLength} 字，最多 ${XHS_MAX_CHARS} 字`)
      }

      const richJson = await markdownToProseMirror(markdown, {
        platform: 'xiaohongshu',
        // Images already uploaded & rewritten; only handle any remaining remote URLs
        uploadImage: async (src) => {
          if (
            src.includes('xhscdn.com') ||
            src.includes('xiaohongshu.com') ||
            src.includes('ros-preview')
          ) {
            return { url: src }
          }
          const uploadResult = await this.uploadImageByUrl(src)
          return {
            url: uploadResult.url,
            width: uploadResult.attrs?.width as number | undefined,
            height: uploadResult.attrs?.height as number | undefined,
            fileId: uploadResult.attrs?.fileId as string | undefined,
          }
        },
        onImageProgress: options?.onImageProgress,
      }) as ProseMirrorDoc

      const draftId = this.generateUUID()
      logger.info('userId before save:', this.userId)

      const saveResult = await this.runtime.tabs.executeScript(
        tabId,
        async (draftIdArg: string, title: string, richJsonArg: ProseMirrorDoc, userId: string) => {
          const timeoutPromise = new Promise<ScriptResult>((resolve) => {
            setTimeout(() => resolve({
              success: false,
              error: 'IndexedDB timeout (10min)',
            }), 10 * 60 * 1000)
          })

          const savePromise = new Promise<ScriptResult>((resolve) => {
            try {
              const request = indexedDB.open('draft-database-v1')
              request.onerror = (event) => {
                resolve({
                  success: false,
                  error: 'IndexedDB open error: ' + ((event.target as IDBOpenDBRequest).error?.message || ''),
                })
              }
              request.onsuccess = () => {
                try {
                  const db = request.result
                  const currentUrl = window.location.href
                  const storeNames = Array.from(db.objectStoreNames)

                  if (!db.objectStoreNames.contains('article-draft')) {
                    db.close()
                    resolve({
                      success: false,
                      error: `article-draft store not found. URL: ${currentUrl}, stores: ${storeNames.join(', ')}`,
                    })
                    return
                  }

                  const transaction = db.transaction(['article-draft'], 'readwrite')
                  const store = transaction.objectStore('article-draft')
                  const record = {
                    content: {
                      contextStore: {
                        liveContext: {
                          time: 0,
                          title: '',
                        },
                        previewAuditContext: {
                          status: 0,
                          detail: {
                            hasLimit: true,
                            remainingCalls: 0,
                            taskId: '',
                            taskType: '1',
                            status: 0,
                            taskResultInfo: {
                              detectionStatus: 1,
                              optimizationPoints: [],
                            },
                          },
                          isChange: false,
                        },
                        coverContext: {
                          coverUrl: '',
                          cover: {
                            width: 0,
                            height: 0,
                            fileid: '',
                            frame: {
                              ts: 0,
                              isUserSelect: false,
                              isUpload: false,
                            },
                            stickers: {
                              version: 2,
                              neptune: [],
                            },
                            fonts: [],
                            coverTemplateId: '',
                            extra_info_json: '',
                          },
                          templateBlob: null,
                          rate: 0,
                          recommendCoverIdx: -1,
                        },
                        goodsContext: {
                          goodsInfo: {},
                          goodsPreviewDetail: [],
                        },
                        bizRelationContext: {
                          bizRelation: [],
                        },
                        recommendCovers: [],
                      },
                      draftStore: {
                        descInnerHTML: '',
                        descLength: 0,
                        video: {
                          width: 0,
                          height: 0,
                          fileid: '',
                          fsize: 0,
                          duration: 0,
                          videoId: '',
                          videoMarks: [],
                          timelines: [],
                          frame: {
                            ts: 0,
                            userSelect: false,
                          },
                          transcodeVideoFileId: '',
                          coverInfo: {},
                        },
                        videoInfo: null,
                        audioInfo: null,
                        videoMeta: '',
                        audioMeta: '',
                        cover: {
                          width: 0,
                          height: 0,
                          fileid: '',
                          frame: {
                            ts: 0,
                            isUserSelect: false,
                            isUpload: false,
                          },
                          stickers: {
                            neptune: [],
                            version: 2,
                          },
                          fonts: [],
                        },
                        chapters: [],
                        markers: [],
                        needTranscode: false,
                        imgList: [],
                        colorGroup: null,
                        title,
                        desc: '',
                        ats: [],
                        hashTag: [],
                      },
                      settingStore: {
                        privacyInfo: {
                          opType: 1,
                          type: 0,
                          userIds: [],
                        },
                        collectionId: '',
                        orderId: '',
                        brandAccountId: '',
                        noteSketch: {
                          id: '',
                          name: '',
                        },
                        original: false,
                        originalDateStamp: '',
                        coProduceBind: {
                          enable: true,
                        },
                        noteCopyBind: {
                          copyable: true,
                        },
                        coOrderId: '',
                        interactionPermissionBind: {
                          commentPermission: 0,
                        },
                        fileRelate: {
                          fileId: '',
                          docId: '',
                          docName: '',
                          docShowName: '',
                          docType: '',
                          docSize: 0,
                        },
                      },
                      articleStore: {
                        articleContent: '',
                        summeryContent: '',
                        orderPattern: '',
                        richJson: richJsonArg,
                        articleTitle: title,
                        articleEditorMode: 0,
                        authorAndSummaryTemp: {
                          author: '',
                          summary: '',
                          readingStats: '',
                        },
                        selectedThemeId: 6,
                        selectedColorIndexMap: {},
                        blob2Map: {},
                        coverSetting: {
                          styleType: 0,
                          showAuthor: true,
                          showReadingStats: true,
                          showSummery: true,
                        },
                        editPageSource: 'import',
                        schemaCopy: {},
                        url2FileIdMap: {},
                      },
                      shortDraftStore: {
                        isShort: true,
                        editStatus: 0,
                        textCardList: [{
                          createTime: Date.now(),
                          text: '',
                          originText: '',
                          length: 0,
                          image: '',
                          imageFileId: '',
                          isManualInsert: false,
                        }],
                        coverList: [],
                        currentCoverIdx: 0,
                        cacheData: {},
                      },
                      publishStore: {
                        publishType: 1,
                        imageNoteOrigin: 0,
                        systemId: 'web',
                        step: 0,
                        uploadState: 2,
                        status: 0,
                        codec: 'unknown',
                      },
                    },
                    draftId: draftIdArg,
                    uid: userId,
                    timeStamp: Date.now(),
                  }

                  const putRequest = store.put(record)
                  putRequest.onsuccess = () => {
                    db.close()
                    resolve({
                      success: true,
                      error: `saved with uid: ${userId}`,
                    })
                  }
                  putRequest.onerror = () => {
                    db.close()
                    resolve({
                      success: false,
                      error: 'put error: ' + (putRequest.error?.message || ''),
                    })
                  }
                  transaction.onerror = () => {
                    db.close()
                    resolve({
                      success: false,
                      error: 'transaction error: ' + (transaction.error?.message || ''),
                    })
                  }
                } catch (error) {
                  resolve({
                    success: false,
                    error: 'db error: ' + (error as Error).message,
                  })
                }
              }
            } catch (error) {
              resolve({
                success: false,
                error: 'open error: ' + (error as Error).message,
              })
            }
          })

          return Promise.race([savePromise, timeoutPromise])
        },
        [draftId, article.title, richJson, this.userId!]
      )

      if (!saveResult?.success) {
        throw new Error(saveResult?.error || '保存草稿失败')
      }

      logger.info('Draft saved to IndexedDB:', draftId, 'debug:', saveResult.error)

      return this.createResult(true, {
        postId: draftId,
        postUrl: XHS_HOMEPAGE,
        draftOnly: true,
        message: '请到「草稿箱 → 长文笔记」查看',
      })
    }).catch((error) => {
      logger.error('Publish failed:', error)
      return this.createResult(false, {
        error: (error as Error).message,
      })
    })
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    if (!this.runtime.tabs) {
      throw new Error('小红书图片上传需要浏览器 tabs API 支持')
    }

    const tabId = await this.ensureXHSTab()
    let mimeType: string
    let base64Data: string
    let width = 0
    let height = 0

    if (src.startsWith('data:')) {
      const match = src.match(/^data:([^;]+);base64,(.+)$/)
      if (!match) {
        throw new Error('Invalid data URI')
      }
      mimeType = match[1]!
      base64Data = match[2]!

      try {
        const binary = atob(base64Data)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i)
        }
        const blob = new Blob([bytes], { type: mimeType })
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(blob)
          width = bitmap.width
          height = bitmap.height
          bitmap.close()
        }
      } catch (error) {
        logger.warn('Failed to get image dimensions from data URI:', error)
      }
    } else {
      const response = await this.runtime.fetch(src)
      const blob = await response.blob()
      mimeType = blob.type || 'image/jpeg'

      try {
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(blob)
          width = bitmap.width
          height = bitmap.height
          bitmap.close()
        }
      } catch (error) {
        logger.warn('Failed to get image dimensions:', error)
      }

      const buffer = await blob.arrayBuffer()
      base64Data = Buffer.from(buffer).toString('base64')
    }

    const uploadResult = await this.runtime.tabs.executeScript(
      tabId,
      async (imageBase64: string, imageMimeType: string) => {
        try {
          const permitPath = '/api/media/v1/upload/creator/permit?biz_name=spectrum&scene=image&file_count=1&version=1&source=web'
          const win = window as Window & {
            _webmsxyw?: (path: string) => Record<string, string> | undefined
          }

          let headers: Record<string, string> = {
            Accept: 'application/json, text/plain, */*',
          }

          if (typeof win._webmsxyw === 'function') {
            const signed = win._webmsxyw(permitPath)
            if (signed) {
              headers = {
                ...headers,
                'X-s': signed['X-s']!,
                'X-t': signed['X-t']!,
                'X-s-common': signed['X-s-common']!,
              }
            }
          }

          const permitResponse = await fetch(`${'https://creator.xiaohongshu.com'}${permitPath}`, {
            method: 'GET',
            credentials: 'include',
            headers,
          })
          const permitData = await permitResponse.json() as {
            success?: boolean
            data?: {
              uploadTempPermits?: Array<{
                uploadAddr?: string
                token?: string
                fileIds?: string[]
              }>
            }
          }

          const permits = permitData.data?.uploadTempPermits
          if (!permitData.success || !permits?.[0]) {
            return {
              success: false,
              error: '获取上传凭证失败: ' + JSON.stringify(permitData),
            }
          }

          const permit = permits.find((item) => item.uploadAddr === 'ros-upload.xiaohongshu.com') || permits[0]
          const fileId = permit?.fileIds?.[0]
          if (!fileId || !permit?.uploadAddr || !permit.token) {
            return {
              success: false,
              error: '获取 fileId 失败',
            }
          }

          const binary = atob(imageBase64)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i)
          }
          const imageBlob = new Blob([bytes], { type: imageMimeType })
          const uploadUrl = `https://${permit.uploadAddr}/${fileId}`
          const uploadResponse = await fetch(uploadUrl, {
            method: 'PUT',
            headers: {
              Authorization: permit.token,
              'Content-Type': imageMimeType,
              'x-cos-security-token': permit.token,
            },
            body: imageBlob,
          })

          if (!uploadResponse.ok) {
            return {
              success: false,
              error: `上传失败: ${uploadResponse.status} ${uploadResponse.statusText}`,
            }
          }

          const previewUrl = uploadResponse.headers.get('x-ros-preview-url')
          return {
            success: true,
            fileId,
            previewUrl: previewUrl || undefined,
          }
        } catch (error) {
          return {
            success: false,
            error: (error as Error).message,
          }
        }
      },
      [base64Data, mimeType]
    )

    if (!uploadResult?.success || !uploadResult.fileId) {
      throw new Error(uploadResult?.error || '图片上传失败')
    }

    logger.debug('Image uploaded:', uploadResult.fileId)
    return {
      url: uploadResult.previewUrl || `https://ros-preview.xhscdn.com/${uploadResult.fileId}`,
      attrs: {
        fileId: uploadResult.fileId,
        width,
        height,
      },
    }
  }

  private generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
      const random = Math.random() * 16 | 0
      return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16)
    })
  }

  private getPlainTextLength(content: string): number {
    let text = content
      // Always strip images first (markdown + HTML). Mixed HTML/Markdown used to
      // take the HTML branch and leave ![](data:...) in the counted text.
      .replace(/!\[[^\]]*]\([^)]*\)/g, '')
      .replace(/<img\b[^>]*>/gi, '')
      .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi, '')

    if (/<[^>]+>/.test(text)) {
      text = text
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(parseInt(code, 10)))
    } else {
      text = text
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`]+`/g, '')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/(\*\*|__)(.*?)\1/g, '$2')
        .replace(/(\*|_)(.*?)\1/g, '$2')
        .replace(/~~(.*?)~~/g, '$1')
        .replace(/^[\-*+]\s+/gm, '')
        .replace(/^\d+\.\s+/gm, '')
        .replace(/^>\s*/gm, '')
        .replace(/^[-*_]{3,}\s*$/gm, '')
    }

    return text.replace(/\s+/g, ' ').trim().length
  }
}
