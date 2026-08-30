import { app, session as electronSession, type Session } from 'electron'
import { readFile, writeFile, mkdir, rename } from 'fs/promises'
import { existsSync } from 'fs'
import { join, dirname } from 'path'
import { parseHTML } from 'linkedom'
import type { Cookie, HeaderRule } from '../../../vendor/sync/core/types'
import type { RuntimeInterface, RuntimeConfig } from '../../../vendor/sync/core/runtime/interface'
import { assetUrlToLocalPath, ASSET_PROTOCOL } from '../asset-protocol'
import { HeaderRulesManager } from './header-rules'
import { getSyncBrowserUA } from './browser-ua'
import { SYNC_PARTITION, SYNC_OPERATION_TIMEOUT_MS } from '../../shared/sync/types'
import {
  fetchWeixinOperateAppmsg,
  isWeixinOperateAppmsgUrl,
} from './weixin-page-fetch'
import { closeAllPageTabs, createPageTabs } from './page-tabs'

const DEFAULT_FETCH_TIMEOUT = SYNC_OPERATION_TIMEOUT_MS

function getStoragePath(): string {
  return join(app.getPath('userData'), 'sync-storage.json')
}

async function loadJsonFile<T extends Record<string, unknown>>(path: string): Promise<T> {
  try {
    if (!existsSync(path)) return {} as T
    return JSON.parse(await readFile(path, 'utf-8')) as T
  } catch {
    return {} as T
  }
}

async function saveJsonFile(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true }).catch(() => {})
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8')
  await rename(tmp, path)
}

let storageWriteChain: Promise<void> = Promise.resolve()

function enqueueStorageWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = storageWriteChain.then(fn, fn)
  storageWriteChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function guessMime(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
  }
  return map[ext] || 'application/octet-stream'
}

/**
 * Electron implementation of Wechatsync RuntimeInterface.
 * Uses a dedicated session partition so platform cookies stay isolated.
 */
export class ElectronRuntime implements RuntimeInterface {
  readonly type = 'node' as const
  private headerManager: HeaderRulesManager
  private memorySession = new Map<string, unknown>()
  private timeout: number
  tabs: RuntimeInterface['tabs']

  constructor(
    private ses: Session,
    private config?: RuntimeConfig,
  ) {
    this.headerManager = new HeaderRulesManager(ses)
    this.timeout = config?.timeout ?? DEFAULT_FETCH_TIMEOUT
    this.tabs = createPageTabs(ses)
  }

  async fetch(url: string, options?: RequestInit): Promise<Response> {
    // data: / blob: — Chromium session.fetch does not support these
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      return globalThis.fetch(url, options)
    }

    // local-asset: / file: — read from disk
    if (url.startsWith(`${ASSET_PROTOCOL}:`) || url.startsWith('file:')) {
      let localPath: string | null = null
      if (url.startsWith(`${ASSET_PROTOCOL}:`)) {
        localPath = assetUrlToLocalPath(url)
      } else {
        try {
          const { fileURLToPath } = await import('url')
          localPath = fileURLToPath(url)
        } catch {
          localPath = null
        }
      }
      if (!localPath) {
        return new Response('Bad local asset URL', { status: 400 })
      }
      try {
        const { readFile: rf } = await import('fs/promises')
        const buf = await rf(localPath)
        return new Response(buf, {
          status: 200,
          headers: { 'Content-Type': guessMime(localPath) },
        })
      } catch (e) {
        return new Response(`Failed to read asset: ${(e as Error).message}`, { status: 404 })
      }
    }

    const timeoutController = new AbortController()
    const timeoutId = setTimeout(() => timeoutController.abort(), this.timeout)
    let timedOut = false
    timeoutController.signal.addEventListener(
      'abort',
      () => {
        timedOut = true
      },
      { once: true },
    )

    const combined = new AbortController()
    const onAbort = () => combined.abort()
    timeoutController.signal.addEventListener('abort', onAbort, { once: true })
    if (options?.signal) {
      if (options.signal.aborted) {
        clearTimeout(timeoutId)
        throw new DOMException('Aborted', 'AbortError')
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }

    try {
      const headers = new Headers()
      const ruleHeaders = this.headerManager.headersFor(url)
      for (const [key, value] of Object.entries(ruleHeaders)) {
        headers.set(key, value)
      }
      const optHeaders = new Headers(options?.headers || {})
      optHeaders.forEach((value, key) => {
        headers.set(key, value)
      })
      if (!headers.has('User-Agent')) {
        headers.set('User-Agent', getSyncBrowserUA())
      }

      let body = options?.body
      if (body instanceof URLSearchParams) {
        if (!headers.has('Content-Type')) {
          headers.set('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8')
        }
        body = body.toString()
      }

      if (
        isWeixinOperateAppmsgUrl(url) &&
        (options?.method || 'GET').toUpperCase() === 'POST' &&
        typeof body === 'string'
      ) {
        // WeChat draft save still needs same-origin page context (ticket/token checks)
        if (!headers.has('Cookie')) {
          try {
            const cookieList = await this.ses.cookies.get({ url })
            if (cookieList.length > 0) {
              headers.set(
                'Cookie',
                cookieList.map((c) => `${c.name}=${c.value}`).join('; '),
              )
            }
          } catch {
            /* ignore */
          }
        }
        const headerMap: Record<string, string> = {}
        headers.forEach((value, key) => {
          headerMap[key] = value
        })
        console.log('[Weixin] Saving draft via in-page fetch (same-origin)')
        clearTimeout(timeoutId)
        return await fetchWeixinOperateAppmsg(url, body, headerMap)
      }

      // Prefer session.fetch over net.fetch — net.fetch often fails auth (e.g. Zhihu 401
      // "请求头或参数封装错误") even with useSessionCookies / manual Cookie headers.
      // session.fetch uses Chromium's cookie jar like a real browser / Wechatsync extension.
      return await this.ses.fetch(url, {
        ...options,
        headers,
        body,
        signal: combined.signal,
        credentials: options?.credentials ?? 'include',
      })
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        if (timedOut && !options?.signal?.aborted) {
          throw new Error(`请求超时（${this.timeout / 60000}分钟）: ${url}`)
        }
        throw new DOMException('Aborted', 'AbortError')
      }
      throw error
    } finally {
      clearTimeout(timeoutId)
      timeoutController.signal.removeEventListener('abort', onAbort)
      options?.signal?.removeEventListener('abort', onAbort)
    }
  }

  cookies = {
    get: async (domain: string): Promise<Cookie[]> => {
      const host = domain.replace(/^\./, '').toLowerCase()
      const all = await this.ses.cookies.get({})
      let list = all.filter((c) => {
        const d = (c.domain || '').replace(/^\./, '').toLowerCase()
        return d === host || host.endsWith(`.${d}`) || d.endsWith(`.${host}`)
      })
      if (list.length === 0) {
        list = await this.ses.cookies.get({ url: `https://${host}/` })
      }
      return list.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        expirationDate: c.expirationDate,
      }))
    },

    set: async (cookie: Cookie): Promise<void> => {
      const domain = cookie.domain.replace(/^\./, '')
      await this.ses.cookies.set({
        url: `https://${domain}${cookie.path || '/'}`,
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        expirationDate: cookie.expirationDate,
      })
    },

    remove: async (name: string, domain: string): Promise<void> => {
      const d = domain.replace(/^\./, '')
      await this.ses.cookies.remove(`https://${d}`, name)
    },
  }

  async getCookie(domain: string, name: string): Promise<string | null> {
    const host = domain.replace(/^\./, '')
    let cookies = await this.ses.cookies.get({ url: `https://${host}/`, name })
    if (cookies.length === 0) {
      cookies = await this.ses.cookies.get({ domain: host, name })
    }
    return cookies.length > 0 ? cookies[0].value : null
  }

  storage = {
    get: async <T>(key: string): Promise<T | null> => {
      const data = await loadJsonFile<Record<string, unknown>>(getStoragePath())
      return (data[key] as T) ?? null
    },
    set: async <T>(key: string, value: T): Promise<void> => {
      await enqueueStorageWrite(async () => {
        const data = await loadJsonFile<Record<string, unknown>>(getStoragePath())
        data[key] = value
        await saveJsonFile(getStoragePath(), data)
      })
    },
    remove: async (key: string): Promise<void> => {
      await enqueueStorageWrite(async () => {
        const data = await loadJsonFile<Record<string, unknown>>(getStoragePath())
        delete data[key]
        await saveJsonFile(getStoragePath(), data)
      })
    },
  }

  session = {
    get: async <T>(key: string): Promise<T | null> => {
      return (this.memorySession.get(key) as T) ?? null
    },
    set: async <T>(key: string, value: T): Promise<void> => {
      this.memorySession.set(key, value)
    },
  }

  headerRules = {
    add: async (rule: HeaderRule): Promise<string> => {
      return this.headerManager.add(rule)
    },
    remove: async (ruleId: string): Promise<void> => {
      await this.headerManager.remove(ruleId)
    },
    clear: async (): Promise<void> => {
      await this.headerManager.clear()
    },
  }

  dom = {
    parseHTML: async (html: string): Promise<Document> => {
      const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`)
      return document as unknown as Document
    },
    querySelector: (doc: Document, selector: string): Element | null => {
      return doc.querySelector(selector)
    },
    querySelectorAll: (doc: Document, selector: string): Element[] => {
      return Array.from(doc.querySelectorAll(selector))
    },
    getTextContent: (element: Element): string => {
      return element.textContent || ''
    },
    getInnerHTML: (element: Element): string => {
      return element.innerHTML
    },
  }
}

let runtimeInstance: ElectronRuntime | null = null

export function getSyncSession(): Session {
  return electronSession.fromPartition(SYNC_PARTITION)
}

export function createElectronRuntime(config?: RuntimeConfig): ElectronRuntime {
  runtimeInstance = new ElectronRuntime(getSyncSession(), config)
  return runtimeInstance
}

export function getElectronRuntime(): ElectronRuntime {
  if (!runtimeInstance) {
    return createElectronRuntime()
  }
  return runtimeInstance
}
