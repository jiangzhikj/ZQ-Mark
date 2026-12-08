import { contextBridge, ipcRenderer } from 'electron'
import type { LibraryNode } from '../shared/types'
import type { SupportedLocale } from '../shared/i18n'
import type {
  DrawioBundleStatus,
  DrawioInstallProgress,
  DrawioPluginManifest,
} from '../shared/drawio-plugin'
import type {
  ExcalidrawBundleStatus,
  ExcalidrawInstallProgress,
  ExcalidrawPluginManifest,
} from '../shared/excalidraw-plugin'
import type {
  WisemappingBundleStatus,
  WisemappingInstallProgress,
  WisemappingPluginManifest,
} from '../shared/wisemapping-plugin'
import type { MdAssetSettings } from '../shared/markdown-assets'
import type { SyncEditorPayload } from '../shared/sync/editor-payload'
import type {
  AuthResult,
  SyncArticlePayload,
  SyncDetailProgress,
  SyncHistoryItem,
  SyncPlatformInfo,
  SyncResult,
} from '../shared/sync/types'
import type {
  AiChatMessage,
  AiChatRequest,
  AiConnectionTestResult,
  AiStreamChunk,
} from '../shared/ai/types'

/** Minimal preprocess config shape for IPC (mirrors vendor PreprocessConfig) */
export type SyncPreprocessConfig = Record<string, unknown>

export interface LocalFileResult {
  id: string
  path: string
  url: string
  name: string
  size?: number
  relativePath?: string
}

export interface OpenFileResult {
  filePath?: string
  content?: string
  json?: any
  meta?: any
  isZq?: boolean
  opened?: 'library-window' | 'library-in-place' | 'folder-window' | 'folder-in-place'
}

export interface AppSettings {
  autoSave: boolean
  updateUrl: string
  codeTheme: string
  telemetryEnabled: boolean
  /**
   * draw.io 编辑界面：full 为与 diagrams.net 一致的默认布局；
   * minimal 为侧栏精简的嵌入布局（历史行为）
   */
  drawioUiLayout: 'full' | 'minimal'
  /** 桌面端：UI 语言选择（可为 system，渲染侧会解析为具体 locale） */
  uiLocale: 'system' | SupportedLocale
  /** 桌面端：UI 主题选择（system/light/dark） */
  uiThemeMode: 'system' | 'light' | 'dark'
  saveFormatAskDialog: boolean
  saveFormatDefault: 'md' | 'zq'
  spellcheck: boolean
  mdAssetMode: 'relative' | 'absolute'
  mdAssetFolder: 'assets' | 'docNamed' | 'same' | 'custom'
  mdAssetCustomFolder: string
  mdAssetFileName: 'original' | 'uuid'
  aiEnabled: boolean
  aiProviders: import('../shared/ai/types').AiProviderProfile[]
  aiProvider: 'openai-compat' | 'ollama'
  aiProviderPreset: string
  aiBaseUrl: string
  aiModel: string
  aiManagedModels: import('../shared/ai/types').AiManagedModel[]
  aiDefaultModelId: string
  aiTemperature: number
  aiMaxTokens: number
  aiIncludeDocContext: boolean
  aiDocContextMaxChars: number
  aiSendSelectionByDefault: boolean
  aiCoWriteEnabled: boolean
  aiCoWriteDelayMs: number
  aiCoWriteMaxContextChars: number
  aiFullDocMaxChars: number
  aiDoubleCtrlShortcut: boolean
}

export interface ElectronAPI {
  getSystemLocale: () => Promise<string>
  getSystemTheme: () => Promise<'light' | 'dark'>
  changeLocale: (locale: string) => Promise<void>
  getWindowMode: () => Promise<'document' | 'library' | 'folder'>
  getSettings: () => Promise<AppSettings>
  setSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>
  onSettingsChanged: (callback: (settings: AppSettings) => void) => () => void
  onThemeChanged: (callback: (theme: 'light' | 'dark') => void) => () => void
  onMenuAction: (callback: (action: string) => void) => () => void
  /** 最近项目列表在主进程被更新或清空时触发（桌面端） */
  onRecentFilesChanged: (callback: () => void) => () => void
  onCheckDirty: (callback: () => boolean) => () => void
  onLoadFile: (callback: (data: { filePath: string; content: string; json?: any; meta?: any; isZq: boolean }) => void) => () => void
  getPendingFile: () => Promise<{ filePath: string; content: string; json?: any; meta?: any; isZq: boolean } | null>
  onUnsavedDialogShow: (callback: () => void) => () => void
  sendUnsavedDialogResult: (result: 'save' | 'discard' | 'cancel') => void
  requestClose: () => void
  newDocumentWindow: () => void
  newLibraryWindow: () => void
  openFile: () => Promise<OpenFileResult | null>
  saveFile: (data: { filePath: string | null; content: string }) => Promise<string | null>
  pickMdSavePath: (filePath: string | null) => Promise<string | null>
  pickMdAssetCustomFolder: () => Promise<string | null>
  saveZqFile: (data: { filePath: string | null; json: any; title: string; existingMeta?: any }) => Promise<string | null>
  saveDroppedFile: (buffer: ArrayBuffer, fileName: string) => Promise<LocalFileResult>
  saveMdAsset: (data: {
    buffer: ArrayBuffer
    fileName: string
    docPath: string
    settings?: Partial<MdAssetSettings>
  }) => Promise<LocalFileResult | null>
  materializeMdAssets: (data: {
    json: any
    docPath: string
    settings?: Partial<MdAssetSettings>
  }) => Promise<{ json: any }>
  materializeMdContent: (data: {
    md: string
    docPath: string
    settings?: Partial<MdAssetSettings>
  }) => Promise<string>
  resolveMdAssetsInJson: (data: { json: any; docPath: string }) => Promise<any>
  resolveDocAssetUrl: (data: { docPath: string; assetPath: string }) => Promise<string | null>
  resolveMdContent: (data: { md: string; docPath: string }) => Promise<string>
  openLocalFileForDoc: (data: {
    docPath: string
    settings?: Partial<MdAssetSettings>
    filters?: { name: string; extensions: string[] }[]
  }) => Promise<LocalFileResult | null>
  /** 弹出「另存为」将二进制写入用户选择的路径；取消返回 null */
  saveArrayBufferAs: (buffer: ArrayBuffer, defaultFileName: string) => Promise<string | null>
  /** 将 data URL 写入本地资源目录，用于 diagram 预览等；失败或 Web 返回 null */
  saveDataUrlAsset: (dataUrl: string) => Promise<LocalFileResult | null>
  /** 将 UTF-8 文本写入本地资源（.xml / .json）；失败或 Web 返回 null */
  saveTextAsset: (text: string, ext: string) => Promise<LocalFileResult | null>
  openLocalFile: (options: { filters?: { name: string; extensions: string[] }[] }) => Promise<LocalFileResult | null>
  importLocalPath: (localSrc: string) => Promise<LocalFileResult | null>
  exportFile: (options: {
    format: string
    html: string
    title: string
    css?: string
    pdfSettings?: import('../shared/pdf-export').PdfExportSettings
  }) => Promise<string | null>
  showInFolder: (filePath: string) => Promise<void>
  openAssetUrl: (url: string) => Promise<{ ok: boolean; error?: string }>
  initLibraryInPlace: () => Promise<boolean>
  createLibrary: (data: { name: string; dirPath: string }) => Promise<{ opened: string; filePath: string } | null>
  selectDirectory: () => Promise<string | null>
  getRecentFiles: () => Promise<string[]>
  openRecentFile: (filePath: string) => Promise<any>

  // Library API
  libraryGetTree: () => Promise<LibraryNode[]>
  libraryOpenDoc: (docId: string) => Promise<{ json: any; name: string } | null>
  librarySaveDoc: (data: { docId: string; json: any }) => Promise<boolean>
  librarySave: () => Promise<string | null>
  libraryCreateDoc: (data: { parentId: string | null; name: string }) => Promise<LibraryNode | null>
  libraryCreateFolder: (data: { parentId: string | null; name: string }) => Promise<LibraryNode | null>
  libraryRename: (data: { id: string; newName: string }) => Promise<boolean>
  libraryDelete: (data: { id: string }) => Promise<boolean>
  libraryMove: (data: { id: string; newParentId: string | null; index: number }) => Promise<boolean>
  libraryIsDirty: () => Promise<boolean>
  libraryGetName: () => Promise<string>
  librarySetName: (name: string) => Promise<boolean>

  // Folder workspace API
  folderGetTree: () => Promise<LibraryNode[]>
  folderGetRoot: () => Promise<string | null>
  folderGetName: () => Promise<string>
  folderReadFile: (filePath: string) => Promise<{ content?: string; json?: any; meta?: any; isZq: boolean; name: string } | null>
  folderWriteFile: (data: {
    filePath: string
    content?: string
    json?: any
    title?: string
    meta?: any
  }) => Promise<boolean>
  folderCreateFile: (data: { parentId: string | null; name: string }) => Promise<LibraryNode | null>
  folderCreateFolder: (data: { parentId: string | null; name: string }) => Promise<LibraryNode | null>
  folderRename: (data: { id: string; newName: string }) => Promise<string | null>
  folderDelete: (data: { id: string }) => Promise<boolean>
  folderMove: (data: { id: string; newParentId: string | null; index: number }) => Promise<boolean>

  // Update API
  updateCheck: (updateUrl: string) => Promise<void>
  updateDownload: (updateUrl: string) => Promise<void>
  updateInstall: () => Promise<void>
  updateGetVersion: () => Promise<string>
  onUpdateEvent: (callback: (payload: any) => void) => () => void

  /** 桌面端：draw.io index.html 的 local-asset URL；Web 为 null */
  getDrawioIndexUrl: () => Promise<string | null>

  getDrawioBundleStatus: () => Promise<DrawioBundleStatus>
  fetchDrawioManifest: () => Promise<DrawioPluginManifest>
  installDrawioBundle: () => Promise<{ ok: true }>
  removeDrawioBundle: () => Promise<{ ok: true }>
  onDrawioInstallProgress: (
    callback: (payload: DrawioInstallProgress) => void,
  ) => () => void
  onDrawioBundleReady: (callback: () => void) => () => void

  /** 桌面端：Excalidraw embed index.html 的 local-asset URL；Web 为 null */
  getExcalidrawIndexUrl: () => Promise<string | null>
  getExcalidrawBundleStatus: () => Promise<ExcalidrawBundleStatus>
  fetchExcalidrawManifest: () => Promise<ExcalidrawPluginManifest>
  installExcalidrawBundle: () => Promise<{ ok: true }>
  removeExcalidrawBundle: () => Promise<{ ok: true }>
  onExcalidrawInstallProgress: (
    callback: (payload: ExcalidrawInstallProgress) => void,
  ) => () => void
  onExcalidrawBundleReady: (callback: () => void) => () => void

  /** 在新 BrowserWindow 中编辑流程图；Web 为空操作 */
  openDrawioStandalone: (opts: {
    xml: string
    token: string
  }) => Promise<{ ok: boolean }>
  /** 独立 draw.io 窗口启动时拉取会话中的初始 XML */
  getDrawioStandaloneInitial: () => Promise<{
    xml: string
    token: string
  } | null>
  /** 独立窗口点「完成」后回写并关闭子窗口 */
  drawioStandaloneCommit: (payload: {
    xml: string
    preview: string
    token: string
  }) => Promise<{ ok: boolean }>
  /** 主窗口：接收子窗口提交的画布数据（按 token 匹配块） */
  onDrawioStandaloneCommit: (
    callback: (payload: {
      token: string
      xml: string
      preview: string
    }) => void,
  ) => () => void

  /** 在新 BrowserWindow 中编辑 Excalidraw；Web 为空操作 */
  openExcalidrawStandalone: (opts: {
    scene: string
    token: string
  }) => Promise<{ ok: boolean }>
  getExcalidrawStandaloneInitial: () => Promise<{
    scene: string
    token: string
  } | null>
  excalidrawStandaloneCommit: (payload: {
    scene: string
    preview: string
    token: string
  }) => Promise<{ ok: boolean }>
  onExcalidrawStandaloneCommit: (
    callback: (payload: {
      token: string
      scene: string
      preview: string
    }) => void,
  ) => () => void

  /** 桌面端：WiseMapping embed index.html 的 local-asset URL；Web 为 null */
  getWisemappingIndexUrl: () => Promise<string | null>
  getWisemappingBundleStatus: () => Promise<WisemappingBundleStatus>
  fetchWisemappingManifest: () => Promise<WisemappingPluginManifest>
  installWisemappingBundle: () => Promise<{ ok: true }>
  removeWisemappingBundle: () => Promise<{ ok: true }>
  onWisemappingInstallProgress: (
    callback: (payload: WisemappingInstallProgress) => void,
  ) => () => void
  onWisemappingBundleReady: (callback: () => void) => () => void

  openWisemappingStandalone: (opts: {
    mapXml: string
    token: string
  }) => Promise<{ ok: boolean }>
  getWisemappingStandaloneInitial: () => Promise<{
    mapXml: string
    token: string
  } | null>
  wisemappingStandaloneCommit: (payload: {
    mapXml: string
    preview: string
    token: string
  }) => Promise<{ ok: boolean }>
  onWisemappingStandaloneCommit: (
    callback: (payload: {
      token: string
      mapXml: string
      preview: string
    }) => void,
  ) => () => void

  /** Multi-platform article sync (desktop only) */
  sync: {
    listPlatforms: () => Promise<SyncPlatformInfo[]>
    listPlatformsWithCachedAuth: () => Promise<SyncPlatformInfo[]>
    checkAuth: (platformId: string, force?: boolean) => Promise<AuthResult>
    checkAllAuth: (force?: boolean) => Promise<SyncPlatformInfo[]>
    syncArticle: (payload: SyncArticlePayload) => Promise<SyncResult[]>
    cancelSync: () => Promise<boolean>
    openWindow: () => Promise<boolean>
    requestEditorPayload: (parentWindowId: number) => Promise<SyncEditorPayload | null>
    replyEditorPayload: (replyChannel: string, payload: SyncEditorPayload | null) => void
    onCollectEditorPayload: (callback: (replyChannel: string) => void) => () => void
    isParentAlive: (parentWindowId: number) => Promise<boolean>
    isSyncing: () => Promise<boolean>
    openLogin: (platformId: string) => Promise<void>
    openDraftUrl: (url: string) => Promise<void>
    clearAuth: () => Promise<void>
    getHistory: () => Promise<SyncHistoryItem[]>
    clearHistory: () => Promise<void>
    getPreprocessConfigs: (platformIds: string[]) => Promise<Record<string, SyncPreprocessConfig>>
    readAssetAsDataUrl: (url: string) => Promise<string | null>
    onSyncProgress: (callback: (progress: SyncDetailProgress) => void) => () => void
  }

  /** AI writing assistant */
  ai: {
    setApiKey: (key: string) => Promise<void>
    clearApiKey: () => Promise<void>
    hasApiKey: () => Promise<boolean>
    setProviderApiKey: (providerId: string, key: string) => Promise<void>
    clearProviderApiKey: (providerId: string) => Promise<void>
    hasProviderApiKey: (providerId: string) => Promise<boolean>
    testConnection: (req: AiChatRequest) => Promise<AiConnectionTestResult>
    listModels: (req: AiChatRequest) => Promise<string[]>
    chat: (messages: AiChatMessage[], req: AiChatRequest) => Promise<string>
    chatStream: (
      messages: AiChatMessage[],
      req: AiChatRequest,
      onChunk: (chunk: AiStreamChunk) => void,
      onStart?: (requestId: string) => void,
    ) => Promise<{ requestId: string }>
    cancelStream: (requestId: string) => Promise<boolean>
    cancelAll: () => void
    weixinHtml: {
      openWindow: () => Promise<boolean>
      requestContext: (parentWindowId: number) => Promise<{
        markdown: string
        fileName: string
        docPath: string | null
      } | null>
      replyContext: (
        replyChannel: string,
        payload: {
          markdown: string
          fileName: string
          docPath: string | null
        } | null,
      ) => void
      onCollectContext: (callback: (replyChannel: string) => void) => () => void
      isParentAlive: (parentWindowId: number) => Promise<boolean>
      openAiSettings: () => Promise<boolean>
      openSyncWindow: () => Promise<boolean>
      closeWindow: () => Promise<boolean>
    }
  }

  // Platform & window controls
  getPlatform: () => Promise<string>
  windowMinimize: () => void
  windowMaximizeToggle: () => void
  windowClose: () => void
  windowIsMaximized: () => Promise<boolean>
  popupMenu: () => void
  onMaximizeChange: (callback: (isMaximized: boolean) => void) => () => void
  /** 公众号 HTML 独立窗口开/关（父窗口用于按钮高亮） */
  onWeixinHtmlWindowState: (callback: (open: boolean) => void) => () => void
  /** 独立子窗口请求父窗口打开 AI 设置 */
  onOpenAiSettings: (callback: () => void) => () => void
}

const windowId = new URLSearchParams(window.location.search).get('windowId') || '0'

const api: ElectronAPI = {
  getSystemLocale: () => ipcRenderer.invoke('get-system-locale'),
  getSystemTheme: () => ipcRenderer.invoke('get-system-theme'),
  changeLocale: (locale) => ipcRenderer.invoke('change-locale', locale),
  getWindowMode: () => ipcRenderer.invoke('get-window-mode'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (partial) => ipcRenderer.invoke('settings:set', partial),
  onSettingsChanged: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: AppSettings) => callback(settings)
    ipcRenderer.on('settings-changed', handler)
    return () => ipcRenderer.removeListener('settings-changed', handler)
  },
  onThemeChanged: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, theme: 'light' | 'dark') => callback(theme)
    ipcRenderer.on('theme-changed', handler)
    return () => ipcRenderer.removeListener('theme-changed', handler)
  },
  onMenuAction: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, action: string) => callback(action)
    ipcRenderer.on('menu-action', handler)
    return () => ipcRenderer.removeListener('menu-action', handler)
  },
  onRecentFilesChanged: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('recent-files-changed', handler)
    return () => ipcRenderer.removeListener('recent-files-changed', handler)
  },
  onCheckDirty: (callback) => {
    const handler = () => {
      const isDirty = callback()
      ipcRenderer.send(`check-dirty-reply-${windowId}`, isDirty)
    }
    ipcRenderer.on('check-dirty', handler)
    return () => ipcRenderer.removeListener('check-dirty', handler)
  },
  onLoadFile: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, data: any) => callback(data)
    ipcRenderer.on('load-file', handler)
    return () => ipcRenderer.removeListener('load-file', handler)
  },
  getPendingFile: () => ipcRenderer.invoke('get-pending-file'),
  onUnsavedDialogShow: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('dialog:unsaved-show', handler)
    return () => ipcRenderer.removeListener('dialog:unsaved-show', handler)
  },
  sendUnsavedDialogResult: (result) => {
    ipcRenderer.send('dialog:unsaved-result', result)
  },
  requestClose: () => ipcRenderer.send('request-close'),
  newDocumentWindow: () => ipcRenderer.send('window:new-document'),
  newLibraryWindow: () => ipcRenderer.send('window:new-library'),
  openFile: () => ipcRenderer.invoke('dialog:open-file'),
  saveFile: (data) => ipcRenderer.invoke('dialog:save-file', data),
  pickMdSavePath: (filePath) => ipcRenderer.invoke('dialog:pick-md-save-path', filePath),
  pickMdAssetCustomFolder: () => ipcRenderer.invoke('dialog:pick-md-asset-custom-folder'),
  saveZqFile: (data) => ipcRenderer.invoke('zq:save', data),
  saveDroppedFile: (buffer, fileName) => ipcRenderer.invoke('editor:save-dropped-file', buffer, fileName),
  saveMdAsset: (data) => ipcRenderer.invoke('editor:save-md-asset', data),
  materializeMdAssets: (data) => ipcRenderer.invoke('editor:materialize-md-assets', data),
  materializeMdContent: (data) => ipcRenderer.invoke('editor:materialize-md-content', data),
  resolveMdAssetsInJson: (data) => ipcRenderer.invoke('editor:resolve-md-assets-in-json', data),
  resolveDocAssetUrl: (data) => ipcRenderer.invoke('editor:resolve-doc-asset-url', data),
  resolveMdContent: (data) => ipcRenderer.invoke('editor:resolve-md-content', data),
  openLocalFileForDoc: (data) => ipcRenderer.invoke('editor:open-local-file-for-doc', data),
  saveArrayBufferAs: (buffer, defaultFileName) =>
    ipcRenderer.invoke('editor:save-array-buffer-as', buffer, defaultFileName),
  saveDataUrlAsset: (dataUrl) => ipcRenderer.invoke('editor:save-data-url-asset', dataUrl),
  saveTextAsset: (text, ext) => ipcRenderer.invoke('editor:save-text-asset', text, ext),
  openLocalFile: (options) => ipcRenderer.invoke('editor:open-local-file', options),
  importLocalPath: (localSrc) => ipcRenderer.invoke('editor:import-local-path', localSrc),
  exportFile: (options) => ipcRenderer.invoke('export:run', options),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openAssetUrl: (url) => ipcRenderer.invoke('shell:open-asset-url', url),
  initLibraryInPlace: () => ipcRenderer.invoke('window:init-library-in-place'),
  createLibrary: (data) => ipcRenderer.invoke('window:create-library', data),
  selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),
  getRecentFiles: () => ipcRenderer.invoke('recent:get'),
  openRecentFile: (filePath) => ipcRenderer.invoke('recent:open', filePath),

  // Library
  libraryGetTree: () => ipcRenderer.invoke('library:get-tree'),
  libraryOpenDoc: (docId) => ipcRenderer.invoke('library:open-doc', docId),
  librarySaveDoc: (data) => ipcRenderer.invoke('library:save-doc', data),
  librarySave: () => ipcRenderer.invoke('library:save'),
  libraryCreateDoc: (data) => ipcRenderer.invoke('library:create-doc', data),
  libraryCreateFolder: (data) => ipcRenderer.invoke('library:create-folder', data),
  libraryRename: (data) => ipcRenderer.invoke('library:rename', data),
  libraryDelete: (data) => ipcRenderer.invoke('library:delete', data),
  libraryMove: (data) => ipcRenderer.invoke('library:move', data),
  libraryIsDirty: () => ipcRenderer.invoke('library:is-dirty'),
  libraryGetName: () => ipcRenderer.invoke('library:get-name'),
  librarySetName: (name) => ipcRenderer.invoke('library:set-name', name),

  // Folder workspace
  folderGetTree: () => ipcRenderer.invoke('folder:get-tree'),
  folderGetRoot: () => ipcRenderer.invoke('folder:get-root'),
  folderGetName: () => ipcRenderer.invoke('folder:get-name'),
  folderReadFile: (filePath) => ipcRenderer.invoke('folder:read-file', filePath),
  folderWriteFile: (data) => ipcRenderer.invoke('folder:write-file', data),
  folderCreateFile: (data) => ipcRenderer.invoke('folder:create-file', data),
  folderCreateFolder: (data) => ipcRenderer.invoke('folder:create-folder', data),
  folderRename: (data) => ipcRenderer.invoke('folder:rename', data),
  folderDelete: (data) => ipcRenderer.invoke('folder:delete', data),
  folderMove: (data) => ipcRenderer.invoke('folder:move', data),

  // Update
  updateCheck: (updateUrl) => ipcRenderer.invoke('update:check', updateUrl),
  updateDownload: (updateUrl) => ipcRenderer.invoke('update:download', updateUrl),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateGetVersion: () => ipcRenderer.invoke('update:get-version'),
  onUpdateEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: any) => callback(payload)
    ipcRenderer.on('update-event', handler)
    return () => ipcRenderer.removeListener('update-event', handler)
  },

  getDrawioIndexUrl: () => ipcRenderer.invoke('drawio:get-index-url'),

  getDrawioBundleStatus: () => ipcRenderer.invoke('drawio:get-bundle-status'),
  fetchDrawioManifest: () => ipcRenderer.invoke('drawio:fetch-manifest'),
  installDrawioBundle: () => ipcRenderer.invoke('drawio:install-bundle'),
  removeDrawioBundle: () => ipcRenderer.invoke('drawio:remove-bundle'),
  onDrawioInstallProgress: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: DrawioInstallProgress,
    ) => callback(payload)
    ipcRenderer.on('drawio:install-progress', handler)
    return () => ipcRenderer.removeListener('drawio:install-progress', handler)
  },
  onDrawioBundleReady: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('drawio:bundle-ready', handler)
    return () => ipcRenderer.removeListener('drawio:bundle-ready', handler)
  },

  getExcalidrawIndexUrl: () => ipcRenderer.invoke('excalidraw:get-index-url'),
  getExcalidrawBundleStatus: () => ipcRenderer.invoke('excalidraw:get-bundle-status'),
  fetchExcalidrawManifest: () => ipcRenderer.invoke('excalidraw:fetch-manifest'),
  installExcalidrawBundle: () => ipcRenderer.invoke('excalidraw:install-bundle'),
  removeExcalidrawBundle: () => ipcRenderer.invoke('excalidraw:remove-bundle'),
  onExcalidrawInstallProgress: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: ExcalidrawInstallProgress,
    ) => callback(payload)
    ipcRenderer.on('excalidraw:install-progress', handler)
    return () => ipcRenderer.removeListener('excalidraw:install-progress', handler)
  },
  onExcalidrawBundleReady: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('excalidraw:bundle-ready', handler)
    return () => ipcRenderer.removeListener('excalidraw:bundle-ready', handler)
  },

  openDrawioStandalone: (opts) =>
    ipcRenderer.invoke('drawio:open-standalone', opts),
  getDrawioStandaloneInitial: () =>
    ipcRenderer.invoke('drawio:get-standalone-initial'),
  drawioStandaloneCommit: (payload) =>
    ipcRenderer.invoke('drawio:standalone-commit', payload),
  onDrawioStandaloneCommit: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { token: string; xml: string; preview: string },
    ) => callback(payload)
    ipcRenderer.on('drawio:standalone-commit', handler)
    return () => ipcRenderer.removeListener('drawio:standalone-commit', handler)
  },

  openExcalidrawStandalone: (opts) =>
    ipcRenderer.invoke('excalidraw:open-standalone', opts),
  getExcalidrawStandaloneInitial: () =>
    ipcRenderer.invoke('excalidraw:get-standalone-initial'),
  excalidrawStandaloneCommit: (payload) =>
    ipcRenderer.invoke('excalidraw:standalone-commit', payload),
  onExcalidrawStandaloneCommit: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { token: string; scene: string; preview: string },
    ) => callback(payload)
    ipcRenderer.on('excalidraw:standalone-commit', handler)
    return () => ipcRenderer.removeListener('excalidraw:standalone-commit', handler)
  },

  getWisemappingIndexUrl: () => ipcRenderer.invoke('wisemapping:get-index-url'),
  getWisemappingBundleStatus: () => ipcRenderer.invoke('wisemapping:get-bundle-status'),
  fetchWisemappingManifest: () => ipcRenderer.invoke('wisemapping:fetch-manifest'),
  installWisemappingBundle: () => ipcRenderer.invoke('wisemapping:install-bundle'),
  removeWisemappingBundle: () => ipcRenderer.invoke('wisemapping:remove-bundle'),
  onWisemappingInstallProgress: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: WisemappingInstallProgress,
    ) => callback(payload)
    ipcRenderer.on('wisemapping:install-progress', handler)
    return () => ipcRenderer.removeListener('wisemapping:install-progress', handler)
  },
  onWisemappingBundleReady: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('wisemapping:bundle-ready', handler)
    return () => ipcRenderer.removeListener('wisemapping:bundle-ready', handler)
  },

  openWisemappingStandalone: (opts) =>
    ipcRenderer.invoke('wisemapping:open-standalone', opts),
  getWisemappingStandaloneInitial: () =>
    ipcRenderer.invoke('wisemapping:get-standalone-initial'),
  wisemappingStandaloneCommit: (payload) =>
    ipcRenderer.invoke('wisemapping:standalone-commit', payload),
  onWisemappingStandaloneCommit: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { token: string; mapXml: string; preview: string },
    ) => callback(payload)
    ipcRenderer.on('wisemapping:standalone-commit', handler)
    return () => ipcRenderer.removeListener('wisemapping:standalone-commit', handler)
  },

  // Platform sync
  sync: {
    listPlatforms: () => ipcRenderer.invoke('sync:listPlatforms') as Promise<SyncPlatformInfo[]>,
    listPlatformsWithCachedAuth: () =>
      ipcRenderer.invoke('sync:listPlatformsWithCachedAuth') as Promise<SyncPlatformInfo[]>,
    checkAuth: (platformId: string, force?: boolean) =>
      ipcRenderer.invoke('sync:checkAuth', platformId, force) as Promise<AuthResult>,
    checkAllAuth: (force?: boolean) =>
      ipcRenderer.invoke('sync:checkAllAuth', force) as Promise<SyncPlatformInfo[]>,
    syncArticle: (payload: SyncArticlePayload) =>
      ipcRenderer.invoke('sync:syncArticle', payload) as Promise<SyncResult[]>,
    cancelSync: () => ipcRenderer.invoke('sync:cancel') as Promise<boolean>,
    openWindow: () => ipcRenderer.invoke('sync:openWindow') as Promise<boolean>,
    requestEditorPayload: (parentWindowId: number) =>
      ipcRenderer.invoke('sync:requestEditorPayload', parentWindowId) as Promise<
        SyncEditorPayload | null
      >,
    replyEditorPayload: (replyChannel: string, payload: SyncEditorPayload | null) => {
      ipcRenderer.send(replyChannel, payload)
    },
    onCollectEditorPayload: (callback: (replyChannel: string) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, replyChannel: string) =>
        callback(replyChannel)
      ipcRenderer.on('sync:collect-editor-payload', handler)
      return () => ipcRenderer.removeListener('sync:collect-editor-payload', handler)
    },
    isParentAlive: (parentWindowId: number) =>
      ipcRenderer.invoke('sync:isParentAlive', parentWindowId) as Promise<boolean>,
    isSyncing: () => ipcRenderer.invoke('sync:isSyncing') as Promise<boolean>,
    openLogin: (platformId: string) => ipcRenderer.invoke('sync:openLogin', platformId) as Promise<void>,
    openDraftUrl: (url: string) => ipcRenderer.invoke('sync:openDraftUrl', url) as Promise<void>,
    clearAuth: () => ipcRenderer.invoke('sync:clearAuth') as Promise<void>,
    getHistory: () => ipcRenderer.invoke('sync:getHistory') as Promise<SyncHistoryItem[]>,
    clearHistory: () => ipcRenderer.invoke('sync:clearHistory') as Promise<void>,
    getPreprocessConfigs: (platformIds: string[]) =>
      ipcRenderer.invoke('sync:getPreprocessConfigs', platformIds) as Promise<
        Record<string, SyncPreprocessConfig>
      >,
    readAssetAsDataUrl: (url: string) =>
      ipcRenderer.invoke('sync:readAssetAsDataUrl', url) as Promise<string | null>,
    onSyncProgress: (callback: (progress: SyncDetailProgress) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, progress: SyncDetailProgress) =>
        callback(progress)
      ipcRenderer.on('sync:progress', handler)
      return () => ipcRenderer.removeListener('sync:progress', handler)
    },
  },

  ai: {
    setApiKey: (key) => ipcRenderer.invoke('ai:setApiKey', key),
    clearApiKey: () => ipcRenderer.invoke('ai:clearApiKey'),
    hasApiKey: () => ipcRenderer.invoke('ai:hasApiKey'),
    setProviderApiKey: (providerId, key) =>
      ipcRenderer.invoke('ai:setProviderApiKey', providerId, key),
    clearProviderApiKey: (providerId) =>
      ipcRenderer.invoke('ai:clearProviderApiKey', providerId),
    hasProviderApiKey: (providerId) =>
      ipcRenderer.invoke('ai:hasProviderApiKey', providerId),
    testConnection: (req) => ipcRenderer.invoke('ai:testConnection', req),
    listModels: (req) => ipcRenderer.invoke('ai:listModels', req),
    chat: (messages, req) => ipcRenderer.invoke('ai:chat', messages, req),
    chatStream: (messages, req, onChunk, onStart) => {
      return new Promise<{ requestId: string }>((resolve, reject) => {
        let requestId: string | null = null
        let settled = false

        const handler = (_event: Electron.IpcRendererEvent, chunk: AiStreamChunk) => {
          if (!requestId) {
            requestId = chunk.requestId
            onStart?.(chunk.requestId)
          } else if (chunk.requestId !== requestId) {
            return
          }
          onChunk(chunk)
          if (!chunk.done) return

          if (settled) return
          settled = true
          ipcRenderer.removeListener('ai:streamChunk', handler)

          if (chunk.error && chunk.error !== 'Cancelled') {
            reject(new Error(chunk.error))
            return
          }
          resolve({ requestId: requestId ?? chunk.requestId })
        }

        ipcRenderer.on('ai:streamChunk', handler)
        ipcRenderer
          .invoke('ai:chatStreamStart', messages, req)
          .then((result: { requestId: string }) => {
            if (!requestId) {
              requestId = result.requestId
              onStart?.(result.requestId)
            }
          })
          .catch((err) => {
            if (settled) return
            settled = true
            ipcRenderer.removeListener('ai:streamChunk', handler)
            reject(err)
          })
      })
    },
    cancelStream: (requestId) => ipcRenderer.invoke('ai:chatStreamCancel', requestId),
    cancelAll: () => ipcRenderer.send('ai:cancelAll'),
    weixinHtml: {
      openWindow: () => ipcRenderer.invoke('ai:weixinHtml:openWindow') as Promise<boolean>,
      requestContext: (parentWindowId: number) =>
        ipcRenderer.invoke('ai:weixinHtml:requestContext', parentWindowId) as Promise<{
          markdown: string
          fileName: string
          docPath: string | null
        } | null>,
      replyContext: (replyChannel, payload) => {
        // Defense in depth: only allow the ephemeral reply channels main created
        if (
          typeof replyChannel !== 'string' ||
          !replyChannel.startsWith('ai:weixinHtml:context-reply-')
        ) {
          return
        }
        ipcRenderer.send(replyChannel, payload)
      },
      onCollectContext: (callback) => {
        const handler = (_event: Electron.IpcRendererEvent, replyChannel: string) => {
          if (
            typeof replyChannel !== 'string' ||
            !replyChannel.startsWith('ai:weixinHtml:context-reply-')
          ) {
            return
          }
          callback(replyChannel)
        }
        ipcRenderer.on('ai:weixinHtml:collectContext', handler)
        return () => ipcRenderer.removeListener('ai:weixinHtml:collectContext', handler)
      },
      isParentAlive: (parentWindowId: number) =>
        ipcRenderer.invoke('ai:weixinHtml:isParentAlive', parentWindowId) as Promise<boolean>,
      openAiSettings: () =>
        ipcRenderer.invoke('ai:weixinHtml:openAiSettings') as Promise<boolean>,
      openSyncWindow: () =>
        ipcRenderer.invoke('ai:weixinHtml:openSyncWindow') as Promise<boolean>,
      closeWindow: () => ipcRenderer.invoke('ai:weixinHtml:closeWindow') as Promise<boolean>,
    },
  },

  // Platform & window controls
  getPlatform: () => ipcRenderer.invoke('get-platform'),
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximizeToggle: () => ipcRenderer.send('window:maximize-toggle'),
  windowClose: () => ipcRenderer.send('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  popupMenu: () => ipcRenderer.send('menu:popup'),
  onMaximizeChange: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized)
    ipcRenderer.on('window:maximize-change', handler)
    return () => ipcRenderer.removeListener('window:maximize-change', handler)
  },
  onWeixinHtmlWindowState: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open)
    ipcRenderer.on('ai:weixinHtml:windowState', handler)
    return () => ipcRenderer.removeListener('ai:weixinHtml:windowState', handler)
  },
  onOpenAiSettings: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('ai:openAiSettings', handler)
    return () => ipcRenderer.removeListener('ai:openAiSettings', handler)
  },
}

contextBridge.exposeInMainWorld('electron', api)
