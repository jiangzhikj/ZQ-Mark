import { ref } from 'vue'
import { prepareSyncArticle } from '@/lib/sync/prepare-sync-article'
import type {
  AuthResult,
  SyncArticlePayload,
  SyncDetailProgress,
  SyncHistoryItem,
  SyncPlatformInfo,
  SyncResult,
} from '../../../shared/sync/types'

const panelVisible = ref(false)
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
let getEditorHtml: (() => string) | null = null
let getFileName: (() => string) | null = null
let getDocPath: (() => string | null) | null = null
let ensureEditorReady: (() => Promise<void>) | null = null
let prepAbortController: AbortController | null = null
let historyLoadSeq = 0
let refreshSeq = 0

const isDesktopSyncAvailable = ref(false)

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
  }) {
    getEditorHtml = api.getHTML
    getFileName = api.getFileName
    getDocPath = api.getDocPath || null
    ensureEditorReady = api.ensureReady || null
  }

  async function openSyncPanel() {
    await detectDesktopSync()
    panelVisible.value = true
    // Mid-sync reopen: keep live progress; only refresh platforms lightly
    if (syncing.value) {
      ensureProgressListener()
      return
    }
    progressMap.value = {}
    lastResults.value = []
    if (isDesktopSyncAvailable.value) {
      void refreshPlatforms(true)
      void loadHistory()
      ensureProgressListener()
    }
  }

  function closeSyncPanel() {
    panelVisible.value = false
  }

  function toggleSyncPanel() {
    if (panelVisible.value) {
      closeSyncPanel()
    } else {
      void openSyncPanel()
    }
  }

  /** @deprecated use openSyncPanel */
  const openSyncDialog = openSyncPanel
  /** @deprecated use closeSyncPanel */
  const closeSyncDialog = closeSyncPanel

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
      // Show each platform's result as soon as it finishes (don't wait for all)
      if (progress.result) {
        const next = lastResults.value.filter((r) => r.platform !== progress.platform)
        next.push(progress.result)
        lastResults.value = next
      }
    })
  }

  async function runSync(platformIdsOverride?: string[]): Promise<SyncResult[]> {
    if (!window.electron?.sync || !getEditorHtml) {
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
    progressMap.value = {}
    lastResults.value = []
    prepAbortController = new AbortController()
    const prepSignal = prepAbortController.signal
    ensureProgressListener()

    try {
      await ensureEditorReady?.()
      if (prepSignal.aborted) throw new DOMException('Aborted', 'AbortError')

      const html = getEditorHtml()
      const fileName = getFileName?.() || 'untitled'

      const payload: SyncArticlePayload = await prepareSyncArticle({
        html,
        fileName,
        docPath: getDocPath?.() ?? null,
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
    }
  }

  async function cancelSync() {
    if (prepAbortController) {
      prepAbortController.abort()
    }
    if (!window.electron?.sync) return false
    return window.electron.sync.cancelSync()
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
    // One-shot retry — do not overwrite persisted platform selection
    return runSync(failed)
  }

  return {
    panelVisible,
    dialogVisible: panelVisible,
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
    bindEditor,
    openSyncPanel,
    closeSyncPanel,
    toggleSyncPanel,
    openSyncDialog,
    closeSyncDialog,
    refreshPlatforms,
    togglePlatform,
    selectAllAuthenticated,
    areAllAuthenticatedSelected,
    loginPlatform,
    runSync,
    cancelSync,
    retryFailed,
    loadHistory,
    clearHistory,
    clearAuth,
    openDraftUrl,
  }
}
