import { BrowserWindow } from 'electron'
import { SYNC_PARTITION, SYNC_OPERATION_TIMEOUT_MS } from '../../shared/sync/types'
import { getSyncBrowserUA } from './browser-ua'

let pageWindow: BrowserWindow | null = null
let pageToken = ''
let loadChain: Promise<BrowserWindow> = Promise.resolve() as Promise<BrowserWindow>

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function closeWeixinPageWindow(): void {
  pageToken = ''
  if (pageWindow && !pageWindow.isDestroyed()) {
    pageWindow.destroy()
  }
  pageWindow = null
}

async function ensureWeixinPageWindow(token: string): Promise<BrowserWindow> {
  const editorUrl =
    `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&token=${token}&lang=zh_CN`

  if (pageWindow && !pageWindow.isDestroyed() && pageToken === token) {
    return pageWindow
  }

  closeWeixinPageWindow()

  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 800,
    webPreferences: {
      partition: SYNC_PARTITION,
      nodeIntegration: false,
      contextIsolation: false,
      sandbox: false,
    },
  })
  win.webContents.setUserAgent(getSyncBrowserUA())
  await win.loadURL(editorUrl)
  await delay(1500)

  const href = win.webContents.getURL()
  if (/loginpage|scanlogin|bizlogin|wxm2-login/i.test(href)) {
    win.destroy()
    throw new Error('微信登录已失效，请重新登录公众号')
  }

  pageWindow = win
  pageToken = token
  win.on('closed', () => {
    if (pageWindow === win) {
      pageWindow = null
      pageToken = ''
    }
  })
  return win
}

/**
 * POST operate_appmsg from a real mp.weixin.qq.com document.
 * Main-process net.fetch is treated as cross-site, so WeChat returns 200003
 * even when the same cookies/token work for filetransfer (ticket in URL).
 */
export async function fetchWeixinOperateAppmsg(
  url: string,
  body: string,
  headers: Record<string, string>,
): Promise<Response> {
  const token = new URL(url).searchParams.get('token') || pageToken
  if (!token) {
    throw new Error('缺少微信 token，请重新登录')
  }

  loadChain = loadChain.then(
    () => ensureWeixinPageWindow(token),
    () => ensureWeixinPageWindow(token),
  )
  const win = await loadChain

  const safeHeaders: Record<string, string> = {}
  const forbidden = new Set(['cookie', 'origin', 'referer', 'host', 'user-agent', 'content-length'])
  for (const [key, value] of Object.entries(headers)) {
    if (!forbidden.has(key.toLowerCase())) {
      safeHeaders[key] = value
    }
  }
  if (!Object.keys(safeHeaders).some((k) => k.toLowerCase() === 'content-type')) {
    safeHeaders['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
  }

  const timeoutMs = SYNC_OPERATION_TIMEOUT_MS

  const script = `
    (async () => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), ${timeoutMs})
      try {
        const res = await fetch(${JSON.stringify(url)}, {
          method: 'POST',
          credentials: 'include',
          headers: ${JSON.stringify(safeHeaders)},
          body: ${JSON.stringify(body)},
          signal: ctrl.signal,
        })
        const text = await res.text()
        return { ok: res.ok, status: res.status, text }
      } catch (e) {
        return {
          ok: false,
          status: 0,
          text: '',
          error: (e && e.message) ? e.message : String(e),
        }
      } finally {
        clearTimeout(timer)
      }
    })()
  `

  let result: { ok: boolean; status: number; text: string; error?: string }
  try {
    result = (await win.webContents.executeJavaScript(script)) as typeof result
  } catch (e) {
    console.error('[Weixin] in-page fetch script failed:', e)
    throw new Error(`微信草稿保存失败: ${(e as Error).message}`)
  }

  if (result.error) {
    console.error('[Weixin] in-page fetch error:', result.error)
    throw new Error(`微信草稿保存失败: ${result.error}`)
  }

  console.log('[Weixin] in-page fetch response:', {
    ok: result.ok,
    status: result.status,
    preview: result.text.slice(0, 200),
  })

  return new Response(result.text, {
    status: result.status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function isWeixinOperateAppmsgUrl(url: string): boolean {
  return /mp\.weixin\.qq\.com\/cgi-bin\/operate_appmsg/i.test(url)
}
