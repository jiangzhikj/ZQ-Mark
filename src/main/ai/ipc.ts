import { BrowserWindow, ipcMain } from 'electron'
import type { AiChatMessage, AiChatRequest } from '../../shared/ai/types'
import {
  aiChatComplete,
  aiChatStreamCancel,
  aiChatStreamStart,
  aiClearApiKey,
  aiClearProviderApiKey,
  aiHasApiKey,
  aiHasProviderApiKey,
  aiListModels,
  aiSetApiKey,
  aiSetProviderApiKey,
  aiTestConnection,
  aiCancelAllForWebContents,
} from './ai-service'
import {
  closeWeixinHtmlWindowForParent,
  getWeixinHtmlSession,
  isWeixinHtmlParentAlive,
  openSyncFromWeixinHtmlChild,
  openWeixinHtmlWindow,
  requestAiSettingsFromParent,
  requestWeixinHtmlContextFromParent,
} from './weixin-html-window'

export function registerAiIPC(): void {
  ipcMain.handle('ai:setApiKey', (_e, key: string) => aiSetApiKey(key))

  ipcMain.handle('ai:clearApiKey', () => aiClearApiKey())

  ipcMain.handle('ai:hasApiKey', () => aiHasApiKey())

  ipcMain.handle('ai:setProviderApiKey', (_e, providerId: string, key: string) =>
    aiSetProviderApiKey(providerId, key),
  )

  ipcMain.handle('ai:clearProviderApiKey', (_e, providerId: string) =>
    aiClearProviderApiKey(providerId),
  )

  ipcMain.handle('ai:hasProviderApiKey', (_e, providerId: string) =>
    aiHasProviderApiKey(providerId),
  )

  ipcMain.handle('ai:testConnection', (_e, req: AiChatRequest) => aiTestConnection(req))

  ipcMain.handle('ai:listModels', (_e, req: AiChatRequest) => aiListModels(req))

  ipcMain.handle('ai:chat', (_e, messages: AiChatMessage[], req: AiChatRequest) =>
    aiChatComplete(messages, req),
  )

  ipcMain.handle('ai:chatStreamStart', (event, messages: AiChatMessage[], req: AiChatRequest) => {
    const requestId = aiChatStreamStart(event.sender, messages, req)
    return { requestId }
  })

  ipcMain.handle('ai:chatStreamCancel', (_e, requestId: string) => {
    return aiChatStreamCancel(requestId)
  })

  ipcMain.on('ai:cancelAll', (event) => {
    aiCancelAllForWebContents(event.sender)
  })

  ipcMain.handle('ai:weixinHtml:openWindow', (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent || parent.isDestroyed()) return false
    // Child windows must not parent another WeChat HTML window onto themselves
    if (getWeixinHtmlSession(parent.id)) return false
    openWeixinHtmlWindow(parent)
    return true
  })

  ipcMain.handle('ai:weixinHtml:requestContext', async (event, parentWindowId: number) => {
    const child = BrowserWindow.fromWebContents(event.sender)
    if (!child || child.isDestroyed()) return null
    const session = getWeixinHtmlSession(child.id)
    // Only a registered standalone child of that parent may read the editor content
    if (!session) return null
    if (
      parentWindowId != null &&
      Number.isFinite(parentWindowId) &&
      parentWindowId > 0 &&
      session.parentId !== parentWindowId
    ) {
      return null
    }
    if (!isWeixinHtmlParentAlive(session.parentId)) return null
    return requestWeixinHtmlContextFromParent(session.parentId)
  })

  ipcMain.handle('ai:weixinHtml:isParentAlive', (event, parentWindowId: number) => {
    const child = BrowserWindow.fromWebContents(event.sender)
    const session = child ? getWeixinHtmlSession(child.id) : undefined
    // Only the registered child may probe its own parent
    if (!session) return false
    if (
      parentWindowId != null &&
      Number.isFinite(parentWindowId) &&
      parentWindowId > 0 &&
      session.parentId !== parentWindowId
    ) {
      return false
    }
    return isWeixinHtmlParentAlive(session.parentId)
  })

  ipcMain.handle('ai:weixinHtml:openAiSettings', (event) => {
    const child = BrowserWindow.fromWebContents(event.sender)
    const session = child ? getWeixinHtmlSession(child.id) : undefined
    if (!session) return false
    return requestAiSettingsFromParent(session.parentId)
  })

  ipcMain.handle('ai:weixinHtml:openSyncWindow', (event) => {
    const child = BrowserWindow.fromWebContents(event.sender)
    if (!child || child.isDestroyed()) return false
    return openSyncFromWeixinHtmlChild(child)
  })

  ipcMain.handle('ai:weixinHtml:closeWindow', (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent || parent.isDestroyed()) return false
    return closeWeixinHtmlWindowForParent(parent.id)
  })
}
