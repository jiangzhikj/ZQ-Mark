import { ipcMain, BrowserWindow } from 'electron'
import { readFile } from 'fs/promises'
import { getSyncService, cancelSync } from './sync-service'
import { getPlatformPreprocessConfigs } from './adapter-registry'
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
    return service.syncArticle(payload, (progress) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('sync:progress', progress)
      }
    })
  })

  ipcMain.handle('sync:cancel', () => {
    return cancelSync()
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
