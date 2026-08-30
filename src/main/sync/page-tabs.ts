/**
 * Hidden BrowserWindows used as `runtime.tabs` for platforms that must
 * run fetch / IndexedDB in a real page context (toutiao / douyin / xhs).
 */
import { BrowserWindow, type Session } from 'electron'
import { getSyncBrowserUA } from './browser-ua'
import { SYNC_OPERATION_TIMEOUT_MS } from '../../shared/sync/types'

type TabRecord = {
  id: number
  win: BrowserWindow
  url: string
}

let nextTabId = 1
const tabs = new Map<number, TabRecord>()

function matchPattern(url: string, pattern: string): boolean {
  // chrome-style patterns like https://creator.douyin.com/*
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2) // strip /*
    return url === base || url.startsWith(`${base}/`)
  }
  const normalized = pattern.replace(/\*$/, '')
  return url.startsWith(normalized)
}

export function createPageTabs(session: Session) {
  return {
    async query(urlPattern: string): Promise<Array<{ id: number; url?: string }>> {
      const out: Array<{ id: number; url?: string }> = []
      for (const tab of Array.from(tabs.values())) {
        if (tab.win.isDestroyed()) {
          tabs.delete(tab.id)
          continue
        }
        const current = tab.win.webContents.getURL() || tab.url
        if (matchPattern(current, urlPattern)) {
          out.push({ id: tab.id, url: current })
        }
      }
      return out
    },

    async create(url: string, _active = false): Promise<{ id: number }> {
      const id = nextTabId++
      const win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 800,
        webPreferences: {
          session,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      win.webContents.setUserAgent(getSyncBrowserUA())
      tabs.set(id, { id, win, url })
      win.on('closed', () => {
        tabs.delete(id)
      })

      try {
        await win.loadURL(url)
        const record = tabs.get(id)
        if (record && !win.isDestroyed()) {
          record.url = win.webContents.getURL() || url
        }
      } catch (error) {
        tabs.delete(id)
        if (!win.isDestroyed()) {
          win.destroy()
        }
        throw error
      }

      return { id }
    },

    async waitForLoad(tabId: number, timeout = SYNC_OPERATION_TIMEOUT_MS): Promise<void> {
      const tab = tabs.get(tabId)
      if (!tab || tab.win.isDestroyed()) {
        throw new Error(`Tab ${tabId} not found`)
      }
      const wc = tab.win.webContents
      // SPA pages keep isLoading() true while fetching assets / XHR; only wait for main frame
      if (!wc.isLoadingMainFrame()) return

      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (ok: boolean, err?: Error) => {
          if (settled) return
          settled = true
          cleanup()
          if (ok) resolve()
          else reject(err || new Error('Tab load failed'))
        }
        const timer = setTimeout(() => {
          // Soft success if main frame is done (subresources may still load)
          if (!wc.isDestroyed() && !wc.isLoadingMainFrame() && wc.getURL()) {
            finish(true)
            return
          }
          finish(false, new Error(`Tab load timeout (${timeout}ms)`))
        }, timeout)
        const onFinish = () => finish(true)
        const onStop = () => {
          if (!wc.isLoadingMainFrame()) finish(true)
        }
        const onFail = (
          _e: Electron.Event,
          _code: number,
          desc: string,
          _url: string,
          isMainFrame: boolean,
        ) => {
          if (!isMainFrame) return
          finish(false, new Error(`Tab load failed: ${desc}`))
        }
        const cleanup = () => {
          clearTimeout(timer)
          wc.removeListener('did-finish-load', onFinish)
          wc.removeListener('did-stop-loading', onStop)
          wc.removeListener('did-fail-load', onFail)
        }
        wc.once('did-finish-load', onFinish)
        wc.on('did-stop-loading', onStop)
        wc.on('did-fail-load', onFail)
        if (!wc.isLoadingMainFrame()) {
          finish(true)
        }
      })
    },

    async executeScript<T, A extends unknown[]>(
      tabId: number,
      func: (...args: A) => T | Promise<T>,
      args: A,
    ): Promise<T> {
      const tab = tabs.get(tabId)
      if (!tab || tab.win.isDestroyed()) {
        throw new Error(`Tab ${tabId} not found`)
      }
      // Serialize function source into page context (must be self-contained, no closures)
      const fnSrc = func.toString()
      const argsJson = JSON.stringify(args)
      const code = `(async () => {
        const __fn = ${fnSrc};
        return await __fn(...${argsJson});
      })()`
      return (await tab.win.webContents.executeJavaScript(code, true)) as T
    },
  }
}

export function closeAllPageTabs(): void {
  for (const tab of Array.from(tabs.values())) {
    if (!tab.win.isDestroyed()) {
      tab.win.destroy()
    }
  }
  tabs.clear()
}
