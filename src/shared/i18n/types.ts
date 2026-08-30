export interface MenuLocale {
  app: {
    about: string
    preferences: string
    quit: string
    hide: string
    hideOthers: string
    showAll: string
  }
  file: {
    label: string
    new: string
    newLibrary: string
    open: string
    openRecent: string
    /** 文件菜单中「最近项目」子菜单标题（与欢迎页列表含义一致） */
    recentProjects: string
    /** 尚无最近项目时的占位项 */
    recentEmpty: string
    clearRecent: string
    save: string
    saveAs: string
    saveAsZq: string
    saveAsMd: string
    export: string
    exportPDF: string
    exportHTML: string
    exportWord: string
    exportImage: string
    syncToPlatforms: string
    close: string
  }
  edit: {
    label: string
    undo: string
    redo: string
    cut: string
    copy: string
    paste: string
    selectAll: string
    find: string
    replace: string
  }
  paragraph: {
    label: string
    heading1: string
    heading2: string
    heading3: string
    heading4: string
    heading5: string
    heading6: string
    paragraph: string
    table: string
    codeFences: string
    quote: string
    orderedList: string
    unorderedList: string
    indent: string
    outdent: string
  }
  format: {
    label: string
    bold: string
    italic: string
    underline: string
    strikethrough: string
    code: string
    hyperlink: string
    image: string
    clearFormat: string
  }
  view: {
    label: string
    toggleSidebar: string
    sourceCode: string
    zoomIn: string
    zoomOut: string
    actualSize: string
    fullscreen: string
  }
  help: {
    label: string
    markdownReference: string
    checkUpdate: string
    about: string
    devTools: string
  }
  tray: {
    show: string
    newDocument: string
    newLibrary: string
    quit: string
  }
}

export interface AppLocale {
  app: {
    name: string
  }
  menu: MenuLocale
  editor: {
    placeholder: string
    untitled: string
  }
  welcome: {
    openFile: string
    openFileDesc: string
    openFolder: string
    openFolderDesc: string
    newDocument: string
    newDocumentDesc: string
    newLibrary: string
    newLibraryDesc: string
    recentProjects: string
    viewAll: string
  }
  sidebar: {
    outline: string
    fileTree: string
    noHeadings: string
    toggle: string
  }
  library: {
    untitledLibrary: string
    untitledDoc: string
    untitledFolder: string
    newFile: string
    newFolder: string
    rename: string
    delete: string
    deleteConfirm: string
    showInFinder: string
    copyPath: string
    emptyLibrary: string
    selectOrCreateDoc: string
    newDocName: string
    createLibraryTitle: string
    libraryNameLabel: string
    libraryNamePlaceholder: string
    saveLocationLabel: string
    saveLocationPlaceholder: string
    createDocTitle: string
    createFolderTitle: string
    docNameLabel: string
    docNamePlaceholder: string
    folderNameLabel: string
    folderNamePlaceholder: string
  }
  folder: {
    emptyFolder: string
    selectOrCreateFile: string
    refresh: string
  }
  settings: {
    title: string
    general: string
    appearance: string
    about: string
    sync: string
    language: string
    languageDesc: string
    languageSystem: string
    theme: string
    themeDesc: string
    themeLight: string
    themeDark: string
    themeSystem: string
    autoSave: string
    autoSaveDesc: string
    telemetry: string
    telemetryDesc: string
    restartHint: string
    updateUrl: string
    updateUrlDesc: string
    updateUrlPlaceholder: string
    editor: string
    codeTheme: string
    codeThemeDesc: string
    drawioUiLayout: string
    drawioUiLayoutDesc: string
    drawioUiLayoutFull: string
    drawioUiLayoutMinimal: string
    spellcheck: string
    spellcheckDesc: string
    mdAssetMode: string
    mdAssetModeDesc: string
    mdAssetModeRelative: string
    mdAssetModeAbsolute: string
    mdAssetFolder: string
    mdAssetFolderDesc: string
    mdAssetFolderAssets: string
    mdAssetFolderDocNamed: string
    mdAssetFolderSame: string
    mdAssetFolderCustom: string
    mdAssetCustomFolder: string
    mdAssetCustomFolderDesc: string
    mdAssetCustomFolderPlaceholder: string
    mdAssetCustomFolderBrowse: string
    mdAssetCustomFolderEmptyHint: string
    mdAssetFileName: string
    mdAssetFileNameDesc: string
    mdAssetFileNameOriginal: string
    mdAssetFileNameUuid: string
    mdAssetDesktopOnlyHint: string
    saveFormatAsk: string
    saveFormatAskDesc: string
    saveFormatDefaultLabel: string
    saveFormatDefaultHint: string
    saveFormatMd: string
    saveFormatZq: string
    plugins: string
    pluginCenter: string
    pluginCenterDesc: string
    pluginDrawioTitle: string
    pluginDrawioDesc: string
    pluginDrawioLicense: string
    pluginInstalled: string
    pluginNotInstalled: string
    pluginBuiltinDrawio: string
    pluginBuiltinDrawioHint: string
    pluginExcalidrawTitle: string
    pluginExcalidrawDesc: string
    pluginExcalidrawLicense: string
    pluginBuiltinExcalidraw: string
    pluginBuiltinExcalidrawHint: string
    pluginWisemappingTitle: string
    pluginWisemappingDesc: string
    pluginWisemappingLicense: string
    pluginBuiltinWisemapping: string
    pluginBuiltinWisemappingHint: string
    pluginInstall: string
    pluginUpdate: string
    pluginRemove: string
    pluginRemoteVersion: string
    pluginInstalledVersion: string
    pluginSize: string
    pluginManifestError: string
    pluginPhaseDownloading: string
    pluginPhaseVerifying: string
    pluginPhaseExtracting: string
    pluginDownloadSpeed: string
    pluginInstallFailed: string
    pluginRemoveConfirmTitle: string
    pluginRemoveConfirmMessage: string
    drawioLayoutRequiresPlugin: string
    pluginRemoveWisemappingConfirmTitle: string
    pluginRemoveWisemappingConfirmMessage: string
  }
  update: {
    currentVersion: string
    checkUpdate: string
    checking: string
    updateAvailable: string
    noUpdate: string
    newVersion: string
    releaseNotes: string
    downloading: string
    downloadNow: string
    downloadProgress: string
    downloadSpeed: string
    downloadComplete: string
    installNow: string
    installTip: string
    later: string
    error: string
    retry: string
    networkError: string
  }
  status: {
    characters: string
    lines: string
    words: string
    saved: string
    unsaved: string
    modified: string
  }
  common: {
    copy: string
    delete: string
  }
  exportMsg: {
    exporting: string
    success: string
    failed: string
    openFolder: string
  }
  exportPdf: {
    untitled: string
    subtitle: string
    export: string
    close: string
    firstPage: string
    prevPage: string
    nextPage: string
    lastPage: string
    paperSize: string
    margins: string
    orientation: string
    portrait: string
    landscape: string
    margin: {
      normal: string
      narrow: string
      wide: string
      minimal: string
      custom: string
    }
    marginTop: string
    marginBottom: string
    marginLeft: string
    marginRight: string
    marginUnit: string
  }
  saveMsg: {
    success: string
  }
  titlebar: {
    menu: string
    minimize: string
    maximize: string
    close: string
  }
  dialog: {
    unsavedTitle: string
    unsavedMessage: string
    save: string
    dontSave: string
    cancel: string
    confirm: string
    sourceModeTitle: string
    sourceModeMessage: string
    sourceModeConfirm: string
    saveFormatTitle: string
    saveFormatSubtitle: string
    newDocFormatTitle: string
    newDocFormatSubtitle: string
    saveFormatMdBadge: string
    saveFormatZqBadge: string
    saveFormatMdTitle: string
    saveFormatMdBody: string
    saveFormatZqTitle: string
    saveFormatZqBody: string
    saveFormatRemember: string
    saveFormatRememberHint: string
    saveFormatSaveAsMd: string
    saveFormatSaveAsZq: string
  }
  largeFile: {
    truncatedWarning: string
    loadedLines: string
    totalLines: string
    loadMore: string
    loadAll: string
    loading: string
    loadSuccess: string
  }
  sync: {
    title: string
    description: string
    tipDraft: string
    tipLogin: string
    tipImages: string
    desktopOnly: string
    close: string
    login: string
    relogin: string
    loggedIn: string
    notLoggedIn: string
    comingSoon: string
    selectedCount: string
    selectLoggedIn: string
    deselectAll: string
    refreshAuth: string
    refreshing: string
    checkingAuth: string
    startSync: string
    syncing: string
    cancelSync: string
    starting: string
    uploadingImages: string
    saving: string
    completed: string
    failed: string
    cancelled: string
    results: string
    savedDraft: string
    published: string
    openDraft: string
    errorDetail: string
    syncSuccessAll: string
    syncPartial: string
    syncFailedAll: string
    settingsTitle: string
    clearAuth: string
    clearAuthDone: string
    clearHistory: string
    clearHistoryDone: string
    historyEmpty: string
    historyTitle: string
    attribution: string
    retryFailed: string
    editorNotReady: string
    noPlatforms: string
    noAuthPlatforms: string
  }
  'zq-editor': ZqEditorLocale
}

export interface ZqEditorLocale {
  placeholder: string
  bubble: Record<string, string>
  blockMenu: Record<string, string>
  turnInto: Record<string, string>
  search: Record<string, string>
  link: Record<string, string>
  imageInsert: Record<string, string>
  color: Record<string, string>
  codeBlock: Record<string, string>
  slash: Record<string, string>
  table: Record<string, string>
  image: Record<string, string>
  attachment: Record<string, string>
  toc: Record<string, string>
  toggle: Record<string, string>
  upload: Record<string, string>
}

export type SupportedLocale = 'zh-CN' | 'zh-TW' | 'en'
