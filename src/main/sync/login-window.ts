import { BrowserWindow, session as electronSession } from 'electron'
import { SYNC_PARTITION } from '../../shared/sync/types'
import { getCatalogEntry } from '../../shared/sync/platform-meta'
import { getSyncBrowserUA } from './browser-ua'
import { getElectronRuntime } from './electron-runtime'
import { closeWeixinPageWindow } from './weixin-page-fetch'
import { closeAllPageTabs } from './page-tabs'

export const WEIXIN_AUTH_SNAPSHOT_KEY = 'weixin-auth-snapshot'

export interface WeixinAuthSnapshot {
  url: string
  html: string
  scripts: string
  nick: string
  thumb: string
  capturedAt: number
}

const loginWindows = new Map<string, BrowserWindow>()

function isWeixinLoggedInUrl(url: string): boolean {
  return (
    /mp\.weixin\.qq\.com/.test(url) &&
    /[?&]token=\d+/.test(url) &&
    !/loginpage|scanlogin|bizlogin|wxm2-login/i.test(url)
  )
}

async function captureWeixinAuthFromWindow(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return
  try {
    const url = win.webContents.getURL()
    if (!isWeixinLoggedInUrl(url)) return

    const data = (await win.webContents.executeJavaScript(`
      (function() {
        var nick = '';
        var nickSelectors = [
          '.weui-desktop-account__nickname',
          '.weui-desktop-account__info .weui-desktop-account__nickname',
          '.account_nickname',
          '#js_account_nickname'
        ];
        for (var i = 0; i < nickSelectors.length; i++) {
          var el = document.querySelector(nickSelectors[i]);
          if (el && el.textContent && el.textContent.trim()) {
            nick = el.textContent.trim();
            break;
          }
        }
        var thumb = '';
        var img = document.querySelector('.weui-desktop-account__thumb');
        if (img) thumb = img.getAttribute('src') || img.src || '';
        var scripts = '';
        try {
          scripts = Array.from(document.scripts).map(function(s) {
            return s.textContent || '';
          }).join('\\n');
        } catch (e) {}
        var html = '';
        try {
          html = document.documentElement.outerHTML || '';
        } catch (e) {}
        return {
          url: location.href,
          nick: nick,
          thumb: thumb,
          html: String(html).slice(0, 500000),
          scripts: String(scripts).slice(0, 500000)
        };
      })()
    `)) as Omit<WeixinAuthSnapshot, 'capturedAt'>

    if (!data?.url) return

    const snapshot: WeixinAuthSnapshot = {
      ...data,
      capturedAt: Date.now(),
    }
    const rt = getElectronRuntime()
    await rt.session.set(WEIXIN_AUTH_SNAPSHOT_KEY, snapshot)
    await rt.storage.set(WEIXIN_AUTH_SNAPSHOT_KEY, snapshot)
  } catch {
    /* page may have navigated away */
  }
}

export async function clearWeixinAuthSnapshot(): Promise<void> {
  const rt = getElectronRuntime()
  await rt.session.set(WEIXIN_AUTH_SNAPSHOT_KEY, null)
  await rt.storage.remove(WEIXIN_AUTH_SNAPSHOT_KEY)
}

/**
 * Open a BrowserWindow bound to the sync partition so the user can log in.
 * Resolves when the window is closed (user finished or cancelled login).
 */
export async function openPlatformLoginWindow(
  platformId: string,
  parent?: BrowserWindow | null,
): Promise<void> {
  const meta = getCatalogEntry(platformId)
  if (!meta) {
    throw new Error(`Unknown platform: ${platformId}`)
  }

  const existing = loginWindows.get(platformId)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return new Promise((resolve) => {
      existing.once('closed', () => resolve())
    })
  }

  const win = new BrowserWindow({
    width: 960,
    height: 720,
    parent: parent || undefined,
    modal: false,
    title: `登录 ${meta.name}`,
    webPreferences: {
      partition: SYNC_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })

  loginWindows.set(platformId, win)
  win.webContents.setUserAgent(getSyncBrowserUA())

  const closed = new Promise<void>((resolve) => {
    win.once('closed', () => {
      loginWindows.delete(platformId)
      resolve()
    })
  })

  if (platformId === 'weixin') {
    let captureTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleCapture = (url: string) => {
      if (win.isDestroyed()) return
      if (/loginpage|scanlogin|bizlogin|wxm2-login/i.test(url)) {
        win.setTitle(`登录 ${meta.name} — 请使用微信扫码`)
        return
      }
      if (!isWeixinLoggedInUrl(url)) return
      win.setTitle(`登录 ${meta.name} — 登录成功，可关闭此窗口`)
      void captureWeixinAuthFromWindow(win)
      if (captureTimer) clearTimeout(captureTimer)
      captureTimer = setTimeout(() => {
        captureTimer = null
        void captureWeixinAuthFromWindow(win)
      }, 1200)
    }

    const onNavigated = (_event: Electron.Event, url: string) => {
      scheduleCapture(url)
    }
    win.webContents.on('did-navigate', onNavigated)
    win.webContents.on('did-navigate-in-page', onNavigated)
    win.webContents.on('did-finish-load', () => {
      if (!win.isDestroyed()) scheduleCapture(win.webContents.getURL())
    })
    win.once('closed', () => {
      if (captureTimer) clearTimeout(captureTimer)
    })
  }

  await win.loadURL(meta.homepage)
  await closed

  const ses = electronSession.fromPartition(SYNC_PARTITION)
  await ses.cookies.flushStore().catch(() => {})
}

export function closeAllLoginWindows(): void {
  for (const win of Array.from(loginWindows.values())) {
    if (!win.isDestroyed()) win.close()
  }
  loginWindows.clear()
}

const draftWindows = new Set<BrowserWindow>()

/**
 * Open a platform URL in an independent in-app window that shares the sync login partition.
 * No parent link to the main window — closing/minimizing the editor must not affect it.
 */
export function openSyncDraftWindow(url: string): void {
  if (!/^https?:\/\//i.test(url)) return

  for (const win of Array.from(draftWindows)) {
    if (win.isDestroyed()) {
      draftWindows.delete(win)
      continue
    }
    try {
      if (win.webContents.getURL() === url) {
        win.focus()
        return
      }
    } catch {
      /* ignore */
    }
  }

  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    title: 'ZQ Mark',
    webPreferences: {
      partition: SYNC_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })

  draftWindows.add(win)
  win.webContents.setUserAgent(getSyncBrowserUA())
  win.once('closed', () => {
    draftWindows.delete(win)
  })

  // Keep in-app navigation inside the sync session window
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) {
      void win.loadURL(target)
    }
    return { action: 'deny' }
  })

  void win.loadURL(url)
}

export function closeAllDraftWindows(): void {
  for (const win of Array.from(draftWindows)) {
    if (!win.isDestroyed()) win.close()
  }
  draftWindows.clear()
}

export async function clearSyncCookies(): Promise<void> {
  const ses = electronSession.fromPartition(SYNC_PARTITION)
  await clearWeixinAuthSnapshot().catch(() => {})
  closeWeixinPageWindow()
  closeAllPageTabs()
  closeAllDraftWindows()
  await ses.clearCache().catch(() => {})
  try {
    await ses.clearStorageData({
      storages: [
        'cookies',
        'filesystem',
        'indexdb',
        'localstorage',
        'shadercache',
        'websql',
        'serviceworkers',
        'cachestorage',
      ],
    })
  } catch {
    await ses.clearStorageData({ storages: ['cookies'] })
  }
  await ses.cookies.flushStore().catch(() => {})
}
