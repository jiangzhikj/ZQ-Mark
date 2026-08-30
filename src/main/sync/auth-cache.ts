import { app } from 'electron'
import { readFile, writeFile, rename } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'

export interface AuthCacheItem {
  isAuthenticated: boolean
  username?: string
  avatar?: string
  error?: string
  timestamp: number
}

export type AuthCache = Record<string, AuthCacheItem>

export const AUTH_CACHE_TTL_AUTHENTICATED = 5 * 60 * 1000
export const AUTH_CACHE_TTL_UNAUTHENTICATED = 30 * 1000

function getAuthCachePath(): string {
  return join(app.getPath('userData'), 'sync-auth-cache.json')
}

let writeChain: Promise<void> = Promise.resolve()

function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn)
  writeChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

async function atomicWriteJson(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8')
  await rename(tmp, path)
}

export async function loadAuthCache(): Promise<AuthCache> {
  try {
    const p = getAuthCachePath()
    if (!existsSync(p)) return {}
    return JSON.parse(await readFile(p, 'utf-8')) as AuthCache
  } catch {
    return {}
  }
}

export async function saveAuthCache(cache: AuthCache): Promise<void> {
  await enqueueWrite(async () => {
    await atomicWriteJson(getAuthCachePath(), cache)
  })
}

/** Atomically merge one platform entry into the cache (avoids lost updates). */
export async function updateAuthCacheEntry(
  platformId: string,
  item: AuthCacheItem,
): Promise<void> {
  await enqueueWrite(async () => {
    const cache = await loadAuthCache()
    cache[platformId] = item
    await atomicWriteJson(getAuthCachePath(), cache)
  })
}

export async function clearAuthCache(): Promise<void> {
  await enqueueWrite(async () => {
    await atomicWriteJson(getAuthCachePath(), {})
  })
}

/** Atomically remove one platform entry (e.g. after login window closes). */
export async function removeAuthCacheEntry(platformId: string): Promise<void> {
  await enqueueWrite(async () => {
    const cache = await loadAuthCache()
    delete cache[platformId]
    await atomicWriteJson(getAuthCachePath(), cache)
  })
}

export function isCacheValid(item: AuthCacheItem | undefined, now = Date.now()): boolean {
  if (!item) return false
  const ttl = item.isAuthenticated
    ? AUTH_CACHE_TTL_AUTHENTICATED
    : AUTH_CACHE_TTL_UNAUTHENTICATED
  return now - item.timestamp < ttl
}
