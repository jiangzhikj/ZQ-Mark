import { ref } from 'vue'
import { prepareRawHtmlSyncArticle, prepareSyncArticle } from '@/lib/sync/prepare-sync-article'
import type { SyncEditorPayload } from '../../../shared/sync/editor-payload'
import type {
  AuthResult,
  SyncArticlePayload,
  SyncDetailProgress,
  SyncHistoryItem,
  SyncPlatformInfo,
  SyncResult,
} from '../../../shared/sync/types'

const urlSearchParams = new URLSearchParams(window.location.search)
const isSyncStandaloneWindow = urlSearchParams.get('syncStandalone') === '1'
const syncParentWindowId = Number(urlSearchParams.get('parentWindowId')) || 0

const platforms = ref<SyncPlatformInfo[]>([])
const selectedIds = ref<string[]>([])
const syncing = ref(false)
const progressMap = ref<Record<string, SyncDetailProgress>>({})
const lastResults = ref<SyncResult[]>([])
const history = ref<SyncHistoryItem[]>([])
const authLoading = ref(false)
const authCheckingIds = ref<Set<string>>(new Set())
const tags = ref<string[]>([])
const coverOverride = ref<string | undefined>()

let unsubProgress: (() => void) | null = null
let unsubCollectPayload: (() => void) | null = null
let getEditorHtml: (() => string) | null = null
let getFileName: (() => string) | null = null
let getDocPath: (() => string | null) | null = null
let ensureEditorReady: (() => Promise<void>) | null = null
let isEditorAvailable: (() => boolean) | null = null
let prepAbortController: AbortController | null = null
let historyLoadSeq = 0
let refreshSeq = 0
let syncingWatcherTimer: ReturnType<typeof setInterval> | null = null

const isDesktopSyncAvailable = ref(false)

async function refreshSyncingFromMain() {
  if (!window.electron?.sync?.isSyncing) return
  syncing.value = await window.electron.sync.isSyncing()
  if (!syncing.value) {
    stopSyncingWatcher()
  }
}

function startSyncingWatcher() {
  if (syncingWatcherTimer) return
  syncingWatcherTimer = setInterval(() => {
    void refreshSyncingFromMain()
  }, 1000)
}

function stopSyncingWatcher() {
  if (syncingWatcherTimer) {
    clearInterval(syncingWatcherTimer)
    syncingWatcherTimer = null
  }
}

async function detectDesktopSync() {
  try {
    const platform = await window.electron?.getPlatform?.()
    isDesktopSyncAvailable.value =
      !!window.electron?.sync?.listPlatforms && platform !== 'web' && !!platform
  } catch {
    isDesktopSyncAvailable.value = false
  }
}

export function useSync() {
  void detectDesktopSync()

  function bindEditor(api: {
    getHTML: () => string
    getMarkdown?: () => string
    getFileName: () => string
    getDocPath?: () => string | null
    /** Flush source mode / pending edits before reading HTML */
    ensureReady?: () => Promise<void>
    /** Whether the editor is currently mounted and readable */
    isAvailable?: () => boolean
  }) {
    getEditorHtml = api.getHTML
    getFileName = api.getFileName
    getDocPath = api.getDocPath || null
    ensureEditorReady = api.ensureReady || null
    isEditorAvailable = api.isAvailable || null
  }

  function ensureCollectPayloadListener() {
    if (isSyncStandaloneWindow || unsubCollectPayload || !window.electron?.sync?.onCollectEditorPayload) {
      return
    }
    unsubCollectPayload = window.electron.sync.onCollectEditorPayload(async (replyChannel) => {
      const reply = (payload: SyncEditorPayload | null) => {
        window.electron?.sync?.replyEditorPayload(replyChannel, payload)
      }
      try {
        if (isEditorAvailable && !isEditorAvailable()) {
          reply(null)
          return
        }
        if (!getEditorHtml) {
          reply(null)
          return
        }
        await ensureEditorReady?.()
        const html = getEditorHtml() || ''
        if (!html.trim()) {
          reply(null)
          return
        }
        reply({
          html,
          fileName: getFileName?.() || 'untitled',
          docPath: getDocPath?.() ?? null,
        })
      } catch {
        reply(null)
      }
    })
  }

  async function initSyncWindow() {
    await detectDesktopSync()
    if (!isDesktopSyncAvailable.value) return
    ensureProgressListener()
    if (window.electron?.sync?.isSyncing) {
      syncing.value = await window.electron.sync.isSyncing()
      if (syncing.value) {
        startSyncingWatcher()
      }
    }
    if (!syncing.value) {
      progressMap.value = {}
      lastResults.value = []
    }
    await refreshPlatforms(true)
    void loadHistory()
  }

  async function openSyncPanel() {
    await detectDesktopSync()
    if (!isDesktopSyncAvailable.value) return
    if (isSyncStandaloneWindow) {
      await initSyncWindow()
      return
    }
    await window.electron?.sync?.openWindow?.()
  }

  /** @deprecated use openSyncPanel */
  const openSyncDialog = openSyncPanel

  function restoreSelectedIds() {
    selectedIds.value = selectedIds.value.filter((id) =>
      platforms.value.some((p) => p.id === id && !p.comingSoon),
    )
    if (selectedIds.value.length === 0) {
      const stored = localStorage.getItem('zq-sync-selected-platforms')
      if (stored) {
        try {
          const ids = JSON.parse(stored) as string[]
          selectedIds.value = ids.filter((id) =>
            platforms.value.some((p) => p.id === id && !p.comingSoon),
          )
        } catch {
          /* ignore */
        }
      }
    }
    localStorage.setItem('zq-sync-selected-platforms', JSON.stringify(selectedIds.value))
  }

  function applyPlatformAuth(id: string, auth: AuthResult) {
    const idx = platforms.value.findIndex((p) => p.id === id)
    if (idx < 0) return
    platforms.value[idx] = {
      ...platforms.value[idx],
      isAuthenticated: auth.isAuthenticated,
      username: auth.username,
      avatar: auth.avatar,
      error: auth.error,
    }
  }

  async function refreshPlatforms(force = true) {
    if (!window.electron?.sync) return
    const seq = ++refreshSeq

    platforms.value = await window.electron.sync.listPlatformsWithCachedAuth()
    if (seq !== refreshSeq) return

    restoreSelectedIds()

    const toCheck = platforms.value.filter((p) => !p.comingSoon)
    authCheckingIds.value = new Set(toCheck.map((p) => p.id))
    authLoading.value = true

    try {
      await Promise.all(
        toCheck.map(async (p) => {
          try {
            const auth = await window.electron!.sync!.checkAuth(p.id, force)
            if (seq !== refreshSeq) return
            applyPlatformAuth(p.id, auth)
          } catch {
            /* ignore per-platform errors */
          } finally {
            if (seq === refreshSeq) {
              const next = new Set(authCheckingIds.value)
              next.delete(p.id)
              authCheckingIds.value = next
            }
          }
        }),
      )
      if (seq === refreshSeq) {
        platforms.value = [...platforms.value]
      }
    } finally {
      if (seq === refreshSeq) {
        authLoading.value = false
        authCheckingIds.value = new Set()
      }
    }
  }

  function togglePlatform(id: string) {
    const p = platforms.value.find((x) => x.id === id)
    if (!p || p.comingSoon) return
    const idx = selectedIds.value.indexOf(id)
    if (idx >= 0) {
      selectedIds.value = selectedIds.value.filter((x) => x !== id)
    } else {
      selectedIds.value = [...selectedIds.value, id]
    }
    localStorage.setItem('zq-sync-selected-platforms', JSON.stringify(selectedIds.value))
  }

  function selectAllAuthenticated() {
    const authIds = platforms.value
      .filter((p) => p.isAuthenticated && !p.comingSoon)
      .map((p) => p.id)
    const allSelected =
      authIds.length > 0 && authIds.every((id) => selectedIds.value.includes(id))
    selectedIds.value = allSelected ? [] : authIds
    localStorage.setItem('zq-sync-selected-platforms', JSON.stringify(selectedIds.value))
  }

  /** True when every signed-in platform is currently selected */
  function areAllAuthenticatedSelected(): boolean {
    const authIds = platforms.value
      .filter((p) => p.isAuthenticated && !p.comingSoon)
      .map((p) => p.id)
    return authIds.length > 0 && authIds.every((id) => selectedIds.value.includes(id))
  }

  async function loginPlatform(platformId: string) {
    if (!window.electron?.sync) return
    await window.electron.sync.openLogin(platformId)
    await refreshPlatforms(true)
  }

  function ensureProgressListener() {
    if (unsubProgress || !window.electron?.sync) return
    unsubProgress = window.electron.sync.onSyncProgress((progress) => {
      progressMap.value = { ...progressMap.value, [progress.platform]: progress }
      if (progress.result) {
        const next = lastResults.value.filter((r) => r.platform !== progress.platform)
        next.push(progress.result)
        lastResults.value = next
      }
    })
  }

  async function resolveEditorPayload(): Promise<SyncEditorPayload> {
    if (isSyncStandaloneWindow) {
      if (!syncParentWindowId || !window.electron?.sync?.requestEditorPayload) {
        throw new Error('EDITOR_NOT_READY')
      }
      const alive = await window.electron.sync.isParentAlive?.(syncParentWindowId)
      if (alive === false) {
        throw new Error('PARENT_CLOSED')
      }
      const payload = await window.electron.sync.requestEditorPayload(syncParentWindowId)
      if (!payload?.html?.trim()) {
        throw new Error('EDITOR_NOT_READY')
      }
      return payload
    }

    if (isEditorAvailable && !isEditorAvailable()) {
      throw new Error('EDITOR_NOT_READY')
    }
    if (!getEditorHtml) {
      throw new Error('EDITOR_NOT_READY')
    }
    await ensureEditorReady?.()
    return {
      html: getEditorHtml(),
      fileName: getFileName?.() || 'untitled',
      docPath: getDocPath?.() ?? null,
    }
  }

  async function runSync(platformIdsOverride?: string[]): Promise<SyncResult[]> {
    if (!window.electron?.sync) {
      throw new Error('EDITOR_NOT_READY')
    }

    const sourceIds = platformIdsOverride ?? selectedIds.value
    const runnable = sourceIds.filter((id) => {
      const p = platforms.value.find((x) => x.id === id)
      return p && !p.comingSoon && p.isAuthenticated
    })
    if (runnable.length === 0) {
      const anySelected = sourceIds.some((id) => {
        const p = platforms.value.find((x) => x.id === id)
        return p && !p.comingSoon
      })
      throw new Error(anySelected ? 'NO_AUTH_PLATFORMS' : 'NO_PLATFORMS')
    }

    syncing.value = true
    startSyncingWatcher()
    progressMap.value = {}
    lastResults.value = []
    prepAbortController = new AbortController()
    const prepSignal = prepAbortController.signal
    ensureProgressListener()

    try {
      const editorPayload = await resolveEditorPayload()
      if (prepSignal.aborted) throw new DOMException('Aborted', 'AbortError')

      const payload: SyncArticlePayload = await prepareSyncArticle({
        html: editorPayload.html,
        fileName: editorPayload.fileName,
        docPath: editorPayload.docPath ?? null,
        platformIds: runnable,
        cover: coverOverride.value,
        tags: tags.value.length ? tags.value : undefined,
        draftOnly: true,
        signal: prepSignal,
      })

      if (prepSignal.aborted) throw new DOMException('Aborted', 'AbortError')

      const results = await window.electron.sync.syncArticle(payload)
      lastResults.value = results
      await loadHistory()
      return results
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        lastResults.value = []
        return []
      }
      throw e
    } finally {
      prepAbortController = null
      syncing.value = false
      stopSyncingWatcher()
    }
  }

  async function cancelSync() {
    if (prepAbortController) {
      prepAbortController.abort()
    }
    if (window.electron?.sync) {
      await window.electron.sync.cancelSync()
    }
    await refreshSyncingFromMain()
    return !syncing.value
  }

  async function loadHistory() {
    if (!window.electron?.sync?.getHistory) return
    const seq = ++historyLoadSeq
    const items = await window.electron.sync.getHistory()
    if (seq === historyLoadSeq) {
      history.value = items
    }
  }

  async function clearHistory() {
    if (!window.electron?.sync?.clearHistory) return
    const seq = ++historyLoadSeq
    await window.electron.sync.clearHistory()
    if (seq === historyLoadSeq) {
      history.value = []
    }
  }

  async function clearAuth() {
    if (!window.electron?.sync?.clearAuth) return
    await window.electron.sync.clearAuth()
    await refreshPlatforms(true)
  }

  function openDraftUrl(url: string) {
    void window.electron?.sync?.openDraftUrl(url)
  }

  async function retryFailed(): Promise<SyncResult[]> {
    const failed = lastResults.value
      .filter((r) => !r.success && r.error !== 'Cancelled')
      .map((r) => r.platform)
    if (failed.length === 0) return []
    return runSync(failed)
  }

  /**
   * Sync AI / author HTML directly to WeChat (bypasses editor.getHTML()).
   */
  async function runSyncWithRawHtml(options: {
    html: string
    title?: string
    fileName?: string
    docPath?: string | null
    platformIds?: string[]
  }): Promise<SyncResult[]> {
    if (!window.electron?.sync) {
      throw new Error('EDITOR_NOT_READY')
    }

    await detectDesktopSync()
    if (!isDesktopSyncAvailable.value) {
      throw new Error('DESKTOP_ONLY')
    }
    if (syncing.value) {
      throw new Error('SYNC_BUSY')
    }

    const platformIds = options.platformIds?.length ? options.platformIds : ['weixin']
    await refreshPlatforms(true)

    const runnable = platformIds.filter((id) => {
      const p = platforms.value.find((x) => x.id === id)
      return p && !p.comingSoon && p.isAuthenticated
    })
    if (runnable.length === 0) {
      const anySelected = platformIds.some((id) => {
        const p = platforms.value.find((x) => x.id === id)
        return p && !p.comingSoon
      })
      throw new Error(anySelected ? 'NO_AUTH_PLATFORMS' : 'NO_PLATFORMS')
    }

    syncing.value = true
    startSyncingWatcher()
    progressMap.value = {}
    lastResults.value = []
    prepAbortController = new AbortController()
    const prepSignal = prepAbortController.signal
    ensureProgressListener()

    try {
      const payload: SyncArticlePayload = await prepareRawHtmlSyncArticle({
        html: options.html,
        title: options.title,
        fileName: options.fileName,
        docPath: options.docPath ?? null,
        platformIds: runnable,
        cover: coverOverride.value,
        tags: tags.value.length ? tags.value : undefined,
        draftOnly: true,
        signal: prepSignal,
      })

      if (prepSignal.aborted) throw new DOMException('Aborted', 'AbortError')

      const results = await window.electron.sync.syncArticle(payload)
      lastResults.value = results
      await loadHistory()
      return results
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        lastResults.value = []
        return []
      }
      throw e
    } finally {
      prepAbortController = null
      syncing.value = false
      stopSyncingWatcher()
    }
  }

  ensureCollectPayloadListener()

  return {
    platforms,
    selectedIds,
    syncing,
    progressMap,
    lastResults,
    history,
    authLoading,
    authCheckingIds,
    tags,
    coverOverride,
    isDesktopSyncAvailable,
    isSyncStandaloneWindow,
    bindEditor,
    openSyncPanel,
    openSyncDialog,
    initSyncWindow,
    refreshPlatforms,
    togglePlatform,
    selectAllAuthenticated,
    areAllAuthenticatedSelected,
    loginPlatform,
    runSync,
    runSyncWithRawHtml,
    cancelSync,
    retryFailed,
    loadHistory,
    clearHistory,
    clearAuth,
    openDraftUrl,
  }
}
