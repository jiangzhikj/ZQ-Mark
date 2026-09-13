import { BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { getLocale } from '../window-manager'
import type { SyncEditorPayload } from '../../shared/sync/editor-payload'

export interface SyncStandaloneSession {
  parentId: number
}

const syncSessions = new Map<number, SyncStandaloneSession>()
const syncWindowsByParent = new Map<number, BrowserWindow>()

export function getSyncStandaloneSession(winId: number): SyncStandaloneSession | undefined {
  return syncSessions.get(winId)
}

export function isParentWindowAlive(parentId: number): boolean {
  const parent = BrowserWindow.fromId(parentId)
  return !!parent && !parent.isDestroyed()
}

export function getSyncWindowForParent(parentId: number): BrowserWindow | undefined {
  const win = syncWindowsByParent.get(parentId)
  return win && !win.isDestroyed() ? win : undefined
}

export function openSyncWindow(parent: BrowserWindow): void {
  const parentId = parent.id
  const existing = syncWindowsByParent.get(parentId)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return
  }
  createSyncWindow(parentId)
}

export function createSyncWindow(parentId: number): BrowserWindow {
  const isMac = process.platform === 'darwin'

  const win = new BrowserWindow({
    width: 920,
    height: 680,
    minWidth: 640,
    minHeight: 480,
    show: false,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 15, y: 15 } }
      : { frame: false }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
    },
  })

  syncSessions.set(win.id, { parentId })
  syncWindowsByParent.set(parentId, win)

  const parentWin = BrowserWindow.fromId(parentId)
  if (parentWin && !parentWin.isDestroyed()) {
    parentWin.once('closed', () => {
      if (!win.isDestroyed()) {
        win.close()
      }
    })
  }

  win.on('closed', () => {
    syncSessions.delete(win.id)
    const current = syncWindowsByParent.get(parentId)
    if (current?.id === win.id) {
      syncWindowsByParent.delete(parentId)
    }
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  win.on('ready-to-show', () => {
    win.show()
  })

  if (!isMac) {
    win.on('maximize', () => win.webContents.send('window:maximize-change', true))
    win.on('unmaximize', () => win.webContents.send('window:maximize-change', false))
  }

  const query: Record<string, string> = {
    windowId: String(win.id),
    mode: 'document',
    syncStandalone: '1',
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

export async function requestEditorPayloadFromParent(
  parentId: number,
): Promise<SyncEditorPayload | null> {
  const parent = BrowserWindow.fromId(parentId)
  if (!parent || parent.isDestroyed()) return null

  return new Promise((resolve) => {
    const replyChannel = `sync:editor-payload-reply-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const onReply = (_event: Electron.IpcMainEvent, payload: SyncEditorPayload | null) => {
      clearTimeout(timeout)
      resolve(payload)
    }
    const timeout = setTimeout(() => {
      ipcMain.removeListener(replyChannel, onReply)
      resolve(null)
    }, 60_000)

    ipcMain.once(replyChannel, onReply)

    parent.webContents.send('sync:collect-editor-payload', replyChannel)
  })
}
