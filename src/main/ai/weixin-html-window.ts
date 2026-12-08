import { BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { getLocale } from '../window-manager'
import { aiCancelAllForWebContents } from './ai-service'
import { openSyncWindow } from '../sync/sync-window'

export interface WeixinHtmlEditorContext {
  markdown: string
  fileName: string
  docPath: string | null
}

interface WeixinHtmlStandaloneSession {
  parentId: number
}

const sessions = new Map<number, WeixinHtmlStandaloneSession>()
const windowsByParent = new Map<number, BrowserWindow>()

export function isWeixinHtmlParentAlive(parentId: number): boolean {
  const parent = BrowserWindow.fromId(parentId)
  return !!parent && !parent.isDestroyed()
}

export function openWeixinHtmlWindow(parent: BrowserWindow): BrowserWindow {
  const parentId = parent.id
  const existing = windowsByParent.get(parentId)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.focus()
    notifyParentWindowState(parentId, true)
    return existing
  }
  return createWeixinHtmlWindow(parentId)
}

/** Ask the editor window (parent) to open AI settings, since the child cannot own them. */
export function requestAiSettingsFromParent(parentId: number): boolean {
  const parent = BrowserWindow.fromId(parentId)
  if (!parent || parent.isDestroyed()) return false
  parent.webContents.send('ai:openAiSettings')
  if (parent.isMinimized()) parent.restore()
  parent.focus()
  return true
}

/** Open the sync window anchored to the editor window (child has no editor payload). */
export function openSyncFromWeixinHtmlChild(child: BrowserWindow): boolean {
  const session = sessions.get(child.id)
  if (!session) return false
  const parent = BrowserWindow.fromId(session.parentId)
  if (!parent || parent.isDestroyed()) return false
  openSyncWindow(parent)
  return true
}

/** Close the standalone window when the parent switches documents. */
export function closeWeixinHtmlWindowForParent(parentId: number): boolean {
  const win = windowsByParent.get(parentId)
  if (!win || win.isDestroyed()) return false
  win.close()
  return true
}

/** Broadcast to all open WeChat HTML standalone windows (not tracked by window-manager). */
export function broadcastToWeixinHtmlWindows(channel: string, payload: unknown): void {
  for (const win of windowsByParent.values()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

function notifyParentWindowState(parentId: number, open: boolean): void {
  const parent = BrowserWindow.fromId(parentId)
  if (!parent || parent.isDestroyed()) return
  parent.webContents.send('ai:weixinHtml:windowState', open)
}

export function createWeixinHtmlWindow(parentId: number): BrowserWindow {
  const isMac = process.platform === 'darwin'

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'WeChat HTML — AI',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 15, y: 15 } }
      : { frame: false }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  sessions.set(win.id, { parentId })
  windowsByParent.set(parentId, win)
  // Notify as soon as the window is tracked so parent UI / doc-switch close stay in sync
  // even before ready-to-show (avoids race where open flag stays false during boot).
  notifyParentWindowState(parentId, true)

  const parentWin = BrowserWindow.fromId(parentId)
  if (parentWin && !parentWin.isDestroyed()) {
    const onParentClosed = () => {
      if (!win.isDestroyed()) win.close()
    }
    parentWin.once('closed', onParentClosed)
    win.once('closed', () => {
      if (!parentWin.isDestroyed()) parentWin.removeListener('closed', onParentClosed)
    })
  }

  win.on('closed', () => {
    sessions.delete(win.id)
    const current = windowsByParent.get(parentId)
    if (current?.id === win.id) windowsByParent.delete(parentId)
    notifyParentWindowState(parentId, false)
  })

  // Abort in-flight AI streams so the provider request stops when the window goes away
  win.on('close', () => {
    if (!win.webContents.isDestroyed()) aiCancelAllForWebContents(win.webContents)
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Block external navigations; allow the app origin (incl. Vite HMR full reload in dev)
  const appOrigin =
    is.dev && process.env['ELECTRON_RENDERER_URL']
      ? new URL(process.env['ELECTRON_RENDERER_URL']).origin
      : null
  win.webContents.on('will-navigate', (event, url) => {
    try {
      const next = new URL(url)
      if (appOrigin && next.origin === appOrigin) return
      if (!appOrigin && next.protocol === 'file:') return
    } catch {
      /* reject malformed URLs */
    }
    event.preventDefault()
  })

  win.on('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
    // -3 = ERR_ABORTED (e.g. window closed during load)
    if (!isMainFrame || errorCode === -3 || win.isDestroyed()) return
    console.error('[weixin-html-window] failed to load:', errorCode, errorDescription)
  })

  if (!isMac) {
    win.on('maximize', () => win.webContents.send('window:maximize-change', true))
    win.on('unmaximize', () => win.webContents.send('window:maximize-change', false))
  }

  const query: Record<string, string> = {
    windowId: String(win.id),
    mode: 'document',
    weixinHtmlStandalone: '1',
    parentWindowId: String(parentId),
    appLocale: getLocale(),
  }

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(process.env['ELECTRON_RENDERER_URL'])
    for (const [k, v] of Object.entries(query)) {
      url.searchParams.set(k, v)
    }
    win.loadURL(url.toString())
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  }

  return win
}

const WEIXIN_HTML_CONTEXT_REPLY_PREFIX = 'ai:weixinHtml:context-reply-'

export async function requestWeixinHtmlContextFromParent(
  parentId: number,
): Promise<WeixinHtmlEditorContext | null> {
  const parent = BrowserWindow.fromId(parentId)
  if (!parent || parent.isDestroyed()) return null

  return new Promise((resolve) => {
    const replyChannel = `${WEIXIN_HTML_CONTEXT_REPLY_PREFIX}${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const parentContentsId = parent.webContents.id
    const onReply = (event: Electron.IpcMainEvent, payload: WeixinHtmlEditorContext | null) => {
      // Only accept the reply from the editor window that was asked
      if (event.sender.id !== parentContentsId) return
      clearTimeout(timeout)
      ipcMain.removeListener(replyChannel, onReply)
      resolve(payload)
    }
    const timeout = setTimeout(() => {
      ipcMain.removeListener(replyChannel, onReply)
      resolve(null)
    }, 8000)

    ipcMain.on(replyChannel, onReply)
    parent.webContents.send('ai:weixinHtml:collectContext', replyChannel)
  })
}

export function getWeixinHtmlSession(winId: number): WeixinHtmlStandaloneSession | undefined {
  return sessions.get(winId)
}
