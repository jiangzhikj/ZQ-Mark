/**
 * 微信公众号适配器
 *
 * Adapted from Wechatsync-2 packages/core/src/adapters/platforms/weixin.ts
 * Image download uses runtime.fetch so Electron can resolve data: / local-asset: URLs.
 */
import { CodeAdapter, type ImageUploadResult } from '../code-adapter'
import type { Article, AuthResult, SyncResult, PlatformMeta } from '../../types'
import type { PublishOptions } from '../types'
import { createLogger } from '../../lib/logger'
import juice from 'juice'

const logger = createLogger('Weixin')

interface WeixinMeta {
  token: string
  userName: string
  nickName: string
  ticket: string
  svrTime: number
  avatar: string
}

// 微信公众号的默认 CSS 样式
const WEIXIN_CSS = `
p {
  color: rgb(51, 51, 51);
  font-size: 15px;
  line-height: 1.75em;
  margin: 0 0 1em 0;
}
h1, h2, h3, h4, h5, h6 {
  font-weight: bold;
}
h1 { font-size: 1.25em; line-height: 1.4em; margin: 1em 0 0.5em 0; }
h2 { font-size: 1.125em; margin: 1em 0 0.5em 0; }
h3 { font-size: 1.05em; margin: 0.8em 0 0.4em 0; }
h4, h5, h6 { font-size: 1em; margin: 0.8em 0 0.4em 0; }
li p { margin: 0; }
ul, ol { margin: 1em 0; padding-left: 2em; }
li { margin-bottom: 0.4em; }
pre, tt, code, kbd, samp { font-family: monospace; }
pre { white-space: pre; margin: 1em 0; }
blockquote { border-left: 4px solid #ddd; padding-left: 1em; margin: 1em 0; color: #666; }
hr { border: none; border-top: 1px solid #ddd; margin: 1.5em 0; }
i, cite, em, var, address { font-style: italic; }
b, strong { font-weight: bolder; }
`

const WEIXIN_AUTH_SNAPSHOT_KEY = 'weixin-auth-snapshot'

interface WeixinAuthSnapshot {
  url?: string
  html?: string
  scripts?: string
  nick?: string
  thumb?: string
}

function parseWeixinMeta(
  html: string,
  pageUrl = '',
  extras?: { nick?: string; thumb?: string },
): WeixinMeta | null {
  const source = html || ''
  const tokenFromUrl = pageUrl.match(/[?&]token=(\d+)/)?.[1] || ''
  const tokenMatch = source.match(/data:\s*\{[\s\S]*?t:\s*["'](\d+)["']/)
  const token = (tokenMatch?.[1] || tokenFromUrl).trim()

  const ticketMatch = source.match(/ticket:\s*["']([^"']+)["']/)
  const userNameMatch = source.match(/user_name:\s*["']([^"']+)["']/)
  const nickNameMatch = source.match(/nick_name:\s*["']([^"']+)["']/)
  const timeMatch = source.match(/time:\s*["'](\d+)["']/)
  const headImgMatch = source.match(/head_img:\s*['"]([^'"]+)['"]/)
  const avatarMatch = source.match(/class="weui-desktop-account__thumb"[^>]*src="([^"]+)"/)

  const userName = (userNameMatch?.[1] || '').trim()
  const nickName = (nickNameMatch?.[1] || extras?.nick || '').trim()
  const ticket = (ticketMatch?.[1] || '').trim()

  if (!/^\d+$/.test(token)) {
    return null
  }
  // 登录落地页脚本也可能带数字 t，没有账号名且 URL 里没有 token 则不算登录
  if (!nickName && !tokenFromUrl) {
    return null
  }

  let avatar = extras?.thumb || (avatarMatch ? avatarMatch[1] : headImgMatch ? headImgMatch[1] : '')
  if (avatar.startsWith('http://')) {
    avatar = avatar.replace('http://', 'https://')
  }

  return {
    token,
    userName,
    nickName: nickName || '已登录',
    ticket,
    svrTime: timeMatch ? Number(timeMatch[1]) : Date.now() / 1000,
    avatar,
  }
}

export class WeixinAdapter extends CodeAdapter {
  readonly meta: PlatformMeta = {
    id: 'weixin',
    name: '微信公众号',
    icon: 'https://mp.weixin.qq.com/favicon.ico',
    homepage: 'https://mp.weixin.qq.com',
    capabilities: ['article', 'draft', 'image_upload'],
  }

  /** 预处理配置: 微信公众号使用 HTML 格式，移除非微信域名链接，压缩标签间空白避免 ProseMirror 产生空节点 */
  readonly preprocessConfig = {
    outputFormat: 'html' as const,
    removeLinks: true,
    keepLinkDomains: ['mp.weixin.qq.com', 'weixin.qq.com'],
    compactHtml: true,
  }

  private weixinMeta: WeixinMeta | null = null

  /** 微信公众号 API 需要的 Header 规则 */
  private readonly HEADER_RULES = [
    {
      urlFilter: '*://mp.weixin.qq.com/cgi-bin/*',
      headers: {
        'Origin': 'https://mp.weixin.qq.com',
        'Referer': 'https://mp.weixin.qq.com/',
      },
      resourceTypes: ['xmlhttprequest'],
    },
  ]

  async checkAuth(): Promise<AuthResult> {
    try {
      if (await this.refreshWeixinMeta()) {
        return {
          isAuthenticated: true,
          userId: this.weixinMeta!.userName,
          username: this.weixinMeta!.nickName,
          avatar: this.weixinMeta!.avatar,
        }
      }
      this.weixinMeta = null
      logger.debug('checkAuth: no account meta')
      return { isAuthenticated: false }
    } catch (error) {
      this.weixinMeta = null
      logger.debug('checkAuth: not logged in -', error)
      return { isAuthenticated: false, error: (error as Error).message }
    }
  }

  /** 从当前 Cookie 会话拉取最新 token（扫码快照里的 token 保存草稿时会 200003） */
  private async refreshWeixinMeta(): Promise<boolean> {
    const snap =
      (await this.runtime.session.get<WeixinAuthSnapshot>(WEIXIN_AUTH_SNAPSHOT_KEY)) ||
      (await this.runtime.storage.get<WeixinAuthSnapshot>(WEIXIN_AUTH_SNAPSHOT_KEY))
    const snapToken = snap?.url?.match(/[?&]token=(\d+)/)?.[1] || this.weixinMeta?.token

    const tryParse = async (url: string): Promise<WeixinMeta | null> => {
      const response = await this.runtime.fetch(url, {
        method: 'GET',
        credentials: 'include',
      })
      const html = await response.text()
      const pageUrl = response.url || url
      return parseWeixinMeta(`${html}\n${snap?.scripts || ''}`, pageUrl, {
        nick: snap?.nick,
        thumb: snap?.thumb,
      })
    }

    let meta = await tryParse('https://mp.weixin.qq.com/')
    const token =
      meta?.token ||
      snapToken
    if ((!meta || !meta.ticket || !meta.userName) && token) {
      const homeMeta = await tryParse(
        `https://mp.weixin.qq.com/cgi-bin/home?t=home/index&lang=zh_CN&token=${token}`,
      )
      if (homeMeta) {
        meta = meta ? { ...meta, ...homeMeta, token: homeMeta.token || meta.token } : homeMeta
      }
    }

    if (!meta && snap) {
      meta = parseWeixinMeta(`${snap.html || ''}\n${snap.scripts || ''}`, snap.url || '', {
        nick: snap.nick,
        thumb: snap.thumb,
      })
    }

    if (!meta?.token) {
      return false
    }

    this.weixinMeta = meta
    logger.debug('Refreshed weixin meta', {
      token: meta.token,
      userName: meta.userName,
      nickName: meta.nickName,
      hasTicket: !!meta.ticket,
    })
    return true
  }

  async publish(article: Article, options?: PublishOptions): Promise<SyncResult> {
    return this.withHeaderRules(this.HEADER_RULES, async () => {
      logger.info('Starting publish...')

      if (!(await this.refreshWeixinMeta())) {
        throw new Error('请先登录微信公众号')
      }

      const isWeixinRepost = article.source?.platform === 'weixin'
      const useRawHtml = article.contentMode === 'raw-html' || isWeixinRepost

      let content = useRawHtml
        ? (article.rawHtml || article.html || '')
        : (article.html || '')

      if (isWeixinRepost && article.contentMode !== 'raw-html') {
        // 微信到微信：使用原始 HTML，跳过所有处理
        logger.info('Source is WeChat, using raw HTML, skipping content processing')
      } else if (article.contentMode === 'raw-html') {
        // AI / 外部 raw HTML：保留结构与内联样式，仍处理外链与图片上传
        logger.info('Using raw HTML mode for WeChat publish')
        content = this.stripExternalLinks(content)
        content = await this.processImages(
          content,
          (src) => this.uploadImageByUrl(src),
          {
            skipPatterns: ['mmbiz.qpic.cn', 'mmbiz.qlogo.cn'],
            onProgress: options?.onImageProgress,
          }
        )
      } else {
        content = this.processLatex(content)
        content = this.stripExternalLinks(content)
        content = await this.processImages(
          content,
          (src) => this.uploadImageByUrl(src),
          {
            skipPatterns: ['mmbiz.qpic.cn', 'mmbiz.qlogo.cn'],
            onProgress: options?.onImageProgress,
          }
        )
        content = this.processContent(content)
      }

      if (!(await this.refreshWeixinMeta())) {
        throw new Error('登录态已过期，请重新登录微信公众号后再试')
      }

      const saveOnce = async () => {
        const token = this.weixinMeta!.token
        const editorReferer =
          `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&token=${token}&lang=zh_CN`

        // Establish same-origin editor session like the MP page (Wechatsync runs in Chrome)
        await this.runtime.fetch(editorReferer, {
          method: 'GET',
          credentials: 'include',
          headers: {
            Referer: 'https://mp.weixin.qq.com/',
          },
        }).catch(() => undefined)

        const formData = new URLSearchParams({
          token,
          lang: 'zh_CN',
          f: 'json',
          ajax: '1',
          random: String(Math.random()),
          AppMsgId: '',
          count: '1',
          data_seq: '0',
          operate_from: 'Chrome',
          isnew: '0',
          ad_video_transition0: '',
          can_reward0: '0',
          related_video0: '',
          is_video_recommend0: '-1',
          title0: article.title,
          author0: '',
          writerid0: '0',
          fileid0: '',
          digest0: '',
          auto_gen_digest0: '1',
          content0: content,
          sourceurl0: '',
          need_open_comment0: '1',
          only_fans_can_comment0: '0',
          cdn_url0: '',
          cdn_235_1_url0: '',
          cdn_1_1_url0: '',
          cdn_url_back0: '',
          crop_list0: '',
          music_id0: '',
          video_id0: '',
          voteid0: '',
          voteismlt0: '',
          supervoteid0: '',
          cardid0: '',
          cardquantity0: '',
          cardlimit0: '',
          vid_type0: '',
          show_cover_pic0: '0',
          shortvideofileid0: '',
          copyright_type0: '0',
          releasefirst0: '',
          platform0: '',
          reprint_permit_type0: '',
          allow_reprint0: '',
          allow_reprint_modify0: '',
          original_article_type0: '',
          ori_white_list0: '',
          free_content0: '',
          fee0: '0',
          ad_id0: '',
          guide_words0: '',
          is_share_copyright0: '0',
          share_copyright_url0: '',
          source_article_type0: '',
          reprint_recommend_title0: '',
          reprint_recommend_content0: '',
          share_page_type0: '0',
          share_imageinfo0: '{"list":[]}',
          share_video_id0: '',
          dot0: '{}',
          share_voice_id0: '',
          insert_ad_mode0: '',
          categories_list0: '[]',
        })

        const response = await this.runtime.fetch(
          `https://mp.weixin.qq.com/cgi-bin/operate_appmsg?t=ajax-response&sub=create&type=77&token=${token}&lang=zh_CN&f=json&ajax=1`,
          {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              Accept: 'application/json, text/javascript, */*; q=0.01',
              'X-Requested-With': 'XMLHttpRequest',
              Origin: 'https://mp.weixin.qq.com',
              Referer: editorReferer,
            },
            body: formData.toString(),
          }
        )

        const raw = await response.text()
        try {
          return JSON.parse(raw) as {
            appMsgId?: string
            ret?: number
            base_resp?: { ret: number; err_msg?: string }
          }
        } catch {
          logger.debug(' Save non-JSON response:', raw.slice(0, 200))
          return { base_resp: { ret: -1, err_msg: raw.slice(0, 80) } }
        }
      }

      let res = await saveOnce()
      logger.debug(' Save response:', res)

      const ret = res.ret ?? res.base_resp?.ret
      if (!res.appMsgId && (ret === 200003 || ret === 200004)) {
        logger.info('Session invalid on save, refreshing token and retrying once')
        if (await this.refreshWeixinMeta()) {
          res = await saveOnce()
          logger.debug(' Save retry response:', res)
        }
      }

      if (!res.appMsgId) {
        throw new Error(this.formatError(res))
      }

      const draftUrl = `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&appmsgid=${res.appMsgId}&token=${this.weixinMeta!.token}&lang=zh_CN`

      return this.createResult(true, {
        postId: res.appMsgId,
        postUrl: draftUrl,
        draftOnly: options?.draftOnly ?? true,
      })
    }).catch((error) => this.createResult(false, {
      error: (error as Error).message,
    }))
  }

  protected async uploadImageByUrl(src: string): Promise<ImageUploadResult> {
    if (!this.weixinMeta) {
      throw new Error('未登录')
    }

    const imageResponse = await this.runtime.fetch(src)
    if (!imageResponse.ok) {
      throw new Error('图片下载失败: ' + src)
    }
    const imageBlob = await imageResponse.blob()

    const formData = new FormData()
    const timestamp = Date.now()
    const fileName = `${timestamp}.jpg`

    formData.append('type', imageBlob.type || 'image/jpeg')
    formData.append('id', String(timestamp))
    formData.append('name', fileName)
    formData.append('lastModifiedDate', new Date().toString())
    formData.append('size', String(imageBlob.size))
    formData.append('file', imageBlob, fileName)

    const { token, userName, ticket, svrTime } = this.weixinMeta
    const seq = Date.now()

    const response = await this.runtime.fetch(
      `https://mp.weixin.qq.com/cgi-bin/filetransfer?action=upload_material&f=json&scene=8&writetype=doublewrite&groupid=1&ticket_id=${userName}&ticket=${ticket}&svr_time=${svrTime}&token=${token}&lang=zh_CN&seq=${seq}&t=${Math.random()}`,
      {
        method: 'POST',
        credentials: 'include',
        body: formData,
      }
    )

    const res = await response.json() as {
      cdn_url?: string
      content?: string
      base_resp?: { err_msg: string; ret: number }
    }

    logger.debug(' Image upload response:', res)

    if (res.base_resp?.err_msg !== 'ok' || !res.cdn_url) {
      throw new Error('图片上传失败: ' + src)
    }

    return {
      url: res.cdn_url,
    }
  }

  private isLatexFormula(text: string): boolean {
    if (/[\\^_{}]/.test(text)) return true
    if (/[α-ωΑ-Ω]/.test(text)) return true
    if (/[∑∏∫∂∇∞≠≤≥±×÷√]/.test(text)) return true
    return false
  }

  private processLatex(content: string): string {
    const LATEX_API = 'https://latex.codecogs.com/png.latex'

    content = content.replace(/\$\$([^$]+)\$\$/g, (match, latex) => {
      if (!this.isLatexFormula(latex)) return match
      const encoded = encodeURIComponent(latex.trim())
      return `<p style="text-align: center;"><img src="${LATEX_API}?\\dpi{150}${encoded}" alt="formula" style="vertical-align: middle; max-width: 100%;"></p>`
    })

    content = content.replace(/\$([^$]+)\$/g, (match, latex) => {
      if (!this.isLatexFormula(latex)) return match
      const encoded = encodeURIComponent(latex.trim())
      return `<img src="${LATEX_API}?\\dpi{120}${encoded}" alt="formula" style="vertical-align: middle;">`
    })

    return content
  }

  private processContent(content: string): string {
    const wrapped = `<section style="margin-left: 6px; margin-right: 6px; line-height: 1.75em;">${content}</section>`
    return juice.inlineContent(wrapped, WEIXIN_CSS)
  }

  /**
   * 移除外部链接（微信不允许非 mp.weixin.qq.com 域名的链接）
   * 将 <a href="外部链接">文字</a> 转换为 文字
   */
  private stripExternalLinks(content: string): string {
    // 匹配 <a> 标签，保留微信域名的链接
    return content.replace(
      /<a\s+[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (match, href, text) => {
        // 保留微信域名的链接
        if (href && (
          href.includes('mp.weixin.qq.com') ||
          href.includes('weixin.qq.com') ||
          href.startsWith('#') ||  // 锚点链接
          href.startsWith('javascript:')  // JS 链接
        )) {
          return match
        }
        // 外部链接只保留文字
        return text
      }
    )
  }

  private formatError(res: { ret?: number; base_resp?: { ret: number } }): string {
    const ret = res.ret ?? res.base_resp?.ret

    const errorMap: Record<number, string> = {
      [-6]: '请输入验证码',
      [-8]: '请输入验证码',
      [-1]: '系统错误，请注意备份内容后重试',
      [-2]: '参数错误，请注意备份内容后重试',
      [-5]: '服务错误，请注意备份内容后重试',
      [-99]: '内容超出字数，请调整',
      [-206]: '服务负荷过大，请稍后重试',
      [200002]: '参数错误，请注意备份内容后重试',
      [200003]: '登录态超时，请重新登录',
      [412]: '图文中含非法外链',
      [62752]: '可能含有具备安全风险的链接，请检查',
      [64502]: '你输入的微信号不存在',
      [64505]: '发送预览失败，请稍后再试',
      [64506]: '保存失败，链接不合法',
      [64507]: '内容不能包含外部链接',
      [64562]: '请勿插入非微信域名的链接',
      [64509]: '正文中不能包含超过3个视频',
      [64515]: '当前素材非最新内容，请重新打开并编辑',
      [64702]: '标题超出64字长度限制',
      [64703]: '摘要超出120字长度限制',
      [64705]: '内容超出字数，请调整',
      [10806]: '正文不能有违规内容，请重新编辑',
      [10807]: '内容不能违反公众平台协议',
      [220001]: '素材管理中的存储数量已达上限',
      [220002]: '图片库已达到存储上限',
    }

    return errorMap[ret as number] || `同步失败 (错误码: ${ret})`
  }
}
