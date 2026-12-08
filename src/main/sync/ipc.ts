import { ipcMain, BrowserWindow } from 'electron'
import { readFile } from 'fs/promises'
import { getSyncService, cancelSync, isSyncing } from './sync-service'
import { getPlatformPreprocessConfigs } from './adapter-registry'
import {
  openSyncWindow,
  requestEditorPayloadFromParent,
  isParentWindowAlive,
  getSyncStandaloneSession,
  getSyncWindowForParent,
} from './sync-window'
import { getWeixinHtmlSession } from '../ai/weixin-html-window'
import { assetUrlToLocalPath, ASSET_PROTOCOL } from '../asset-protocol'
import type { SyncArticlePayload } from '../../shared/sync/types'

function getSenderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

export function registerSyncIPC(): void {
  const service = getSyncService()

  ipcMain.handle('sync:listPlatforms', () => {
    return service.listPlatforms()
  })

  ipcMain.handle('sync:listPlatformsWithCachedAuth', () => {
    return service.listPlatformsWithCachedAuth()
  })

  ipcMain.handle('sync:checkAuth', async (_e, platformId: string, force?: boolean) => {
    return service.checkAuth(platformId, !!force)
  })

  ipcMain.handle('sync:checkAllAuth', async (_e, force?: boolean) => {
    return service.checkAllAuth(!!force)
  })

  ipcMain.handle('sync:syncArticle', async (event, payload: SyncArticlePayload) => {
    const win = getSenderWindow(event)
    const parentId = win ? getSyncStandaloneSession(win.id)?.parentId : undefined

    return service.syncArticle(payload, (progress) => {
      const notified = new Set<number>()
      const sendProgress = (target: BrowserWindow | null | undefined) => {
        if (!target || target.isDestroyed() || notified.has(target.id)) return
        notified.add(target.id)
        target.webContents.send('sync:progress', progress)
      }

      sendProgress(win)
      // Reopened sync windows share the same parent — fan out progress to the active one
      if (parentId != null) {
        sendProgress(getSyncWindowForParent(parentId))
      }
    })
  })

  ipcMain.handle('sync:cancel', () => {
    return cancelSync()
  })

  ipcMain.handle('sync:openWindow', (event) => {
    const parent = getSenderWindow(event)
    if (!parent) return false
    // WeChat HTML child must open sync via ai:weixinHtml:openSyncWindow (editor as parent)
    if (getWeixinHtmlSession(parent.id) || getSyncStandaloneSession(parent.id)) return false
    openSyncWindow(parent)
    return true
  })

  ipcMain.handle('sync:requestEditorPayload', async (event, parentId: number) => {
    const sender = getSenderWindow(event)
    const session = sender ? getSyncStandaloneSession(sender.id) : undefined
    if (!session || session.parentId !== parentId) {
      return null
    }
    return requestEditorPayloadFromParent(parentId)
  })

  ipcMain.handle('sync:isParentAlive', (_event, parentId: number) => {
    return isParentWindowAlive(parentId)
  })

  ipcMain.handle('sync:isSyncing', () => {
    return isSyncing()
  })

  ipcMain.handle('sync:openLogin', async (event, platformId: string) => {
    await service.openLogin(platformId, getSenderWindow(event))
  })

  ipcMain.handle('sync:openDraftUrl', (_e, url: string) => {
    service.openDraftUrl(url)
  })

  ipcMain.handle('sync:clearAuth', async () => {
    await service.clearAuth()
  })

  ipcMain.handle('sync:getHistory', async () => {
    return service.getHistory()
  })

  ipcMain.handle('sync:clearHistory', async () => {
    await service.clearHistory()
  })

  ipcMain.handle('sync:getPreprocessConfigs', (_e, platformIds: string[]) => {
    return getPlatformPreprocessConfigs(platformIds)
  })

  /** Read local-asset / file path as data URL for renderer preprocessing */
  ipcMain.handle('sync:readAssetAsDataUrl', async (_e, url: string) => {
    try {
      let localPath: string | null = null
      if (url.startsWith(`${ASSET_PROTOCOL}:`)) {
        localPath = assetUrlToLocalPath(url)
      } else if (url.startsWith('file:')) {
        const { fileURLToPath } = await import('url')
        localPath = fileURLToPath(url)
      } else if (url.startsWith('/') || /^[A-Za-z]:[\\/]/.test(url)) {
        localPath = url
      }
      if (!localPath) return null
      const buf = await readFile(localPath)
      const ext = localPath.split('.').pop()?.toLowerCase() || 'png'
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        svg: 'image/svg+xml',
      }
      const mime = mimeMap[ext] || 'image/png'
      return `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      return null
    }
  })
}
