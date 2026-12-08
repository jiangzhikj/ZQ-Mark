import { app, BrowserWindow } from 'electron'
import { readFile, writeFile, rename } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import type { Article, AuthResult } from '../../../vendor/sync/core/types'
import {
  getRegisteredAdapter,
  getAllRegisteredMeta,
  getRegisteredPlatformIds,
  initAdapterRegistry,
  resetAdapterInstances,
} from './adapter-registry'
import {
  loadAuthCache,
  updateAuthCacheEntry,
  clearAuthCache,
  isCacheValid,
  removeAuthCacheEntry,
} from './auth-cache'
import {
  openPlatformLoginWindow,
  clearSyncCookies,
  closeAllLoginWindows,
  openSyncDraftWindow,
  closeAllDraftWindows,
} from './login-window'
import { createElectronRuntime, getElectronRuntime } from './electron-runtime'
import { closeAllPageTabs } from './page-tabs'
import { PLATFORM_CATALOG } from '../../shared/sync/platform-meta'
import type {
  SyncArticlePayload,
  SyncDetailProgress,
  SyncHistoryItem,
  SyncPlatformInfo,
  SyncResult,
} from '../../shared/sync/types'
import { SYNC_OPERATION_TIMEOUT_MS } from '../../shared/sync/types'

const AUTH_CHECK_CONCURRENCY = 5
const AUTH_CHECK_TIMEOUT = SYNC_OPERATION_TIMEOUT_MS
const PUBLISH_TIMEOUT = SYNC_OPERATION_TIMEOUT_MS
const CONCURRENCY_LIMIT = 3
const MAX_HISTORY_ITEMS = 25

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => reject(new Error(message)), ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    promise
      .then((v) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(v)
      })
      .catch((e) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        reject(e)
      })
  })
}

function getHistoryPath(): string {
  return join(app.getPath('userData'), 'sync-history.json')
}

async function atomicWriteJson(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8')
  await rename(tmp, path)
}

let historyWriteChain: Promise<void> = Promise.resolve()

function enqueueHistoryWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = historyWriteChain.then(fn, fn)
  historyWriteChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

async function loadHistory(): Promise<SyncHistoryItem[]> {
  try {
    if (!existsSync(getHistoryPath())) return []
    return JSON.parse(await readFile(getHistoryPath(), 'utf-8')) as SyncHistoryItem[]
  } catch {
    return []
  }
}

async function saveHistory(items: SyncHistoryItem[]): Promise<void> {
  await enqueueHistoryWrite(async () => {
    await atomicWriteJson(getHistoryPath(), items.slice(0, MAX_HISTORY_ITEMS))
  })
}

async function appendHistoryItem(item: SyncHistoryItem): Promise<void> {
  await enqueueHistoryWrite(async () => {
    const history = await loadHistory()
    history.unshift(item)
    await atomicWriteJson(getHistoryPath(), history.slice(0, MAX_HISTORY_ITEMS))
  })
}

export type SyncProgressCallback = (progress: SyncDetailProgress) => void

let syncAbortController: AbortController | null = null

export function isSyncing(): boolean {
  return syncAbortController !== null
}

export function cancelSync(): boolean {
  if (syncAbortController) {
    syncAbortController.abort()
    // Keep controller until syncArticle finally clears it, so a second sync cannot start mid-flight
    return true
  }
  return false
}

export class SyncService {
  private initialized = false

  init(): void {
    if (this.initialized) return
    const runtime = createElectronRuntime()
    initAdapterRegistry(runtime)
    this.initialized = true
  }

  listPlatforms(): SyncPlatformInfo[] {
    this.init()
    const registered = new Set(getRegisteredPlatformIds())
    return PLATFORM_CATALOG.map((p) => ({
      ...p,
      capabilities: p.capabilities,
      isAuthenticated: false,
      comingSoon: p.comingSoon || !registered.has(p.id),
    }))
  }

  /** Catalog with cached auth merged in (no network). */
  async listPlatformsWithCachedAuth(): Promise<SyncPlatformInfo[]> {
    this.init()
    const platforms = this.listPlatforms()
    const cache = await loadAuthCache()
    const now = Date.now()
    return platforms.map((p) => {
      if (p.comingSoon) return p
      const cached = cache[p.id]
      if (!isCacheValid(cached, now)) return p
      return {
        ...p,
        isAuthenticated: cached.isAuthenticated,
        username: cached.username,
        avatar: cached.avatar,
        error: cached.error,
      }
    })
  }

  async checkAuth(platformId: string, forceRefresh = false): Promise<AuthResult> {
    this.init()
    if (!forceRefresh) {
      const cache = await loadAuthCache()
      if (isCacheValid(cache[platformId])) {
        const c = cache[platformId]
        return {
          isAuthenticated: c.isAuthenticated,
          username: c.username,
          avatar: c.avatar,
          error: c.error,
        }
      }
    }

    const adapter = await getRegisteredAdapter(platformId)
    if (!adapter) {
      return { isAuthenticated: false, error: 'Platform not available' }
    }

    try {
      const auth = await withTimeout(
        adapter.checkAuth(),
        AUTH_CHECK_TIMEOUT,
        `认证检查超时（${AUTH_CHECK_TIMEOUT / 60000}分钟）`,
      )
      await updateAuthCacheEntry(platformId, {
        isAuthenticated: auth.isAuthenticated,
        username: auth.username,
        avatar: auth.avatar,
        error: auth.error,
        timestamp: Date.now(),
      })
      return auth
    } catch (e) {
      const error = (e as Error).message
      await updateAuthCacheEntry(platformId, {
        isAuthenticated: false,
        error,
        timestamp: Date.now(),
      })
      return { isAuthenticated: false, error }
    }
  }

  async checkAllAuth(forceRefresh = false): Promise<SyncPlatformInfo[]> {
    this.init()
    const platforms = this.listPlatforms()
    const cache = await loadAuthCache()
    const now = Date.now()
    const results: SyncPlatformInfo[] = []
    const needsCheck: SyncPlatformInfo[] = []

    for (const p of platforms) {
      if (p.comingSoon) {
        results.push({ ...p, isAuthenticated: false })
        continue
      }
      const cached = cache[p.id]
      if (!forceRefresh && isCacheValid(cached, now)) {
        results.push({
          ...p,
          isAuthenticated: cached.isAuthenticated,
          username: cached.username,
          avatar: cached.avatar,
          error: cached.error,
        })
      } else {
        needsCheck.push(p)
      }
    }

    for (let i = 0; i < needsCheck.length; i += AUTH_CHECK_CONCURRENCY) {
      const batch = needsCheck.slice(i, i + AUTH_CHECK_CONCURRENCY)
      const batchResults = await Promise.all(
        batch.map(async (p) => {
          const auth = await this.checkAuth(p.id, true)
          return {
            ...p,
            isAuthenticated: auth.isAuthenticated,
            username: auth.username,
            avatar: auth.avatar,
            error: auth.error,
          }
        }),
      )
      results.push(...batchResults)
    }

    // Preserve catalog order
    const byId = new Map(results.map((r) => [r.id, r]))
    return platforms.map((p) => byId.get(p.id) || { ...p, isAuthenticated: false })
  }

  async openLogin(platformId: string, parent?: BrowserWindow | null): Promise<void> {
    this.init()
    if (syncAbortController) {
      throw new Error('同步进行中，请先取消或等待完成后再登录')
    }
    await openPlatformLoginWindow(platformId, parent)
    // Window closed — drop hidden page tabs so next publish loads with fresh session cookies
    closeAllPageTabs()
    // Invalidate cache and drop adapter instances so tokens refresh
    await removeAuthCacheEntry(platformId)
    resetAdapterInstances()
  }

  async clearAuth(): Promise<void> {
    if (syncAbortController) {
      throw new Error('同步进行中，请先取消或等待完成后再清除登录')
    }
    await clearAuthCache()
    await clearSyncCookies()
    resetAdapterInstances()
    closeAllLoginWindows()
  }

  async getHistory(): Promise<SyncHistoryItem[]> {
    return loadHistory()
  }

  async clearHistory(): Promise<void> {
    if (syncAbortController) {
      throw new Error('同步进行中，请先取消或等待完成后再清除历史')
    }
    await saveHistory([])
  }

  async syncArticle(
    payload: SyncArticlePayload,
    onProgress?: SyncProgressCallback,
  ): Promise<SyncResult[]> {
    this.init()
    if (syncAbortController) {
      throw new Error('A sync is already in progress')
    }

    syncAbortController = new AbortController()
    const signal = syncAbortController.signal
    const results: SyncResult[] = []
    const startTime = Date.now()
    const syncId = `sync_${startTime}_${Math.random().toString(36).slice(2, 9)}`
    /** Orphaned publishes still run after cancel timeout — wait before unlocking. */
    const inFlightPublishes: Promise<unknown>[] = []
    const platformIds = Array.from(
      new Set(payload.platformIds.filter((id) => getRegisteredPlatformIds().includes(id))),
    )

    const historyItem: SyncHistoryItem = {
      id: syncId,
      status: 'syncing',
      title: payload.title,
      cover: payload.cover,
      platforms: platformIds,
      results: [],
      startTime,
    }

    const metas = getAllRegisteredMeta()
    const nameOf = (id: string) =>
      metas.find((m) => m.id === id)?.name ||
      PLATFORM_CATALOG.find((p) => p.id === id)?.name ||
      id

    const syncOne = async (platformId: string): Promise<SyncResult> => {
      const platformName = nameOf(platformId)

      if (signal.aborted) {
        const cancelled: SyncResult = {
          platform: platformId,
          platformName,
          success: false,
          error: 'Cancelled',
          timestamp: Date.now(),
        }
        onProgress?.({
          platform: platformId,
          platformName,
          stage: 'cancelled',
          result: cancelled,
          error: cancelled.error,
        })
        return cancelled
      }

      onProgress?.({
        platform: platformId,
        platformName,
        stage: 'starting',
      })

      const adapter = await getRegisteredAdapter(platformId)
      if (!adapter) {
        const result: SyncResult = {
          platform: platformId,
          platformName,
          success: false,
          error: 'Platform not available',
          timestamp: Date.now(),
        }
        onProgress?.({ platform: platformId, platformName, stage: 'failed', result, error: result.error })
        return result
      }

      let article: Article = {
        title: payload.title,
        markdown: payload.markdown,
        html: payload.html,
        rawHtml: payload.rawHtml,
        contentMode: payload.contentMode,
        cover: payload.cover,
        tags: payload.tags,
      }

      const pc = payload.platformContents?.[platformId]
      if (pc) {
        article = {
          ...article,
          html: pc.html,
          markdown: pc.markdown,
          rawHtml: payload.contentMode === 'raw-html' ? pc.html : article.rawHtml,
        }
      }

      try {
        onProgress?.({ platform: platformId, platformName, stage: 'saving' })
        const publishPromise = adapter.publish(article, {
          draftOnly: payload.draftOnly ?? true,
          onImageProgress: (current, total) => {
            onProgress?.({
              platform: platformId,
              platformName,
              stage: 'uploading_images',
              imageProgress: { current, total },
            })
          },
        })
        inFlightPublishes.push(publishPromise)

        const result = await withTimeout(
          publishPromise,
          PUBLISH_TIMEOUT,
          `发布超时（${PUBLISH_TIMEOUT / 60000}分钟）`,
          signal,
        )

        // Publish already finished — keep real outcome even if cancel raced afterwards
        const out: SyncResult = { ...result, platformName }
        onProgress?.({
          platform: platformId,
          platformName,
          stage: result.success ? 'completed' : 'failed',
          result: out,
          error: result.error,
        })
        return out
      } catch (e) {
        const aborted =
          signal.aborted ||
          (e as Error).name === 'AbortError' ||
          /abort|cancel/i.test((e as Error).message || '')
        const out: SyncResult = {
          platform: platformId,
          platformName,
          success: false,
          error: aborted ? 'Cancelled' : (e as Error).message,
          timestamp: Date.now(),
        }
        onProgress?.({
          platform: platformId,
          platformName,
          stage: aborted ? 'cancelled' : 'failed',
          result: out,
          error: out.error,
        })
        return out
      }
    }

    try {
      const ids = platformIds
      const started = new Set<string>()
      for (let i = 0; i < ids.length; i += CONCURRENCY_LIMIT) {
        if (signal.aborted) break
        const batch = ids.slice(i, i + CONCURRENCY_LIMIT)
        batch.forEach((id) => started.add(id))
        const batchResults = await Promise.all(batch.map(syncOne))
        results.push(...batchResults)
      }

      // Platforms never started due to cancel → record as cancelled
      if (signal.aborted) {
        for (const platformId of ids) {
          if (started.has(platformId)) continue
          if (results.some((r) => r.platform === platformId)) continue
          const platformName = nameOf(platformId)
          const cancelled: SyncResult = {
            platform: platformId,
            platformName,
            success: false,
            error: 'Cancelled',
            timestamp: Date.now(),
          }
          results.push(cancelled)
          onProgress?.({
            platform: platformId,
            platformName,
            stage: 'cancelled',
            result: cancelled,
            error: cancelled.error,
          })
        }
      }
    } finally {
      // Adapters do not accept AbortSignal; wait so a new sync cannot race cookies/headers
      await Promise.allSettled(inFlightPublishes)
      syncAbortController = null
    }

    historyItem.results = results
    historyItem.endTime = Date.now()
    const anySuccess = results.some((r) => r.success)
    const allSuccess = results.length > 0 && results.every((r) => r.success)
    if (signal.aborted && !anySuccess) {
      historyItem.status = 'cancelled'
    } else if (allSuccess) {
      historyItem.status = 'completed'
    } else if (anySuccess) {
      historyItem.status = 'partial'
    } else {
      historyItem.status = 'failed'
    }

    await appendHistoryItem(historyItem)

    return results
  }

  openDraftUrl(url: string): void {
    openSyncDraftWindow(url)
  }

  /** Clear session header rules and hidden page tabs on quit */
  dispose(): void {
    try {
      closeAllPageTabs()
      closeAllDraftWindows()
      void getElectronRuntime().headerRules.clear()
    } catch {
      /* runtime may not exist */
    }
  }
}

let serviceInstance: SyncService | null = null

export function getSyncService(): SyncService {
  if (!serviceInstance) {
    serviceInstance = new SyncService()
  }
  return serviceInstance
}
