import { app, safeStorage } from 'electron'
import { join } from 'path'
import { readFile, writeFile, mkdir, unlink } from 'fs/promises'
import { existsSync } from 'fs'

const SECRETS_FILE = 'ai-secrets.json'

interface SecretsFile {
  encrypted?: boolean
  apiKey?: string
  providerKeys?: Record<string, string>
}

function getSecretsPath(): string {
  return join(app.getPath('userData'), SECRETS_FILE)
}

let writeChain: Promise<void> = Promise.resolve()

function atomicWrite(path: string, data: string): Promise<void> {
  writeChain = writeChain.then(async () => {
    const tmp = `${path}.tmp`
    await writeFile(tmp, data, 'utf-8')
    const fs = await import('fs/promises')
    await fs.rename(tmp, path)
  })
  return writeChain
}

export function isSafeStorageAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

async function readSecretsFile(): Promise<SecretsFile> {
  const path = getSecretsPath()
  if (!existsSync(path)) return {}
  try {
    const raw = await readFile(path, 'utf-8')
    return JSON.parse(raw) as SecretsFile
  } catch {
    return {}
  }
}

async function writeSecretsFile(payload: SecretsFile): Promise<void> {
  const path = getSecretsPath()
  await mkdir(app.getPath('userData'), { recursive: true })
  await atomicWrite(path, JSON.stringify(payload, null, 2))
}

function encryptValue(value: string): string {
  if (isSafeStorageAvailable()) {
    return safeStorage.encryptString(value).toString('base64')
  }
  return value
}

function decryptValue(value: string, encrypted?: boolean): string | null {
  if (!encrypted) return value
  if (!isSafeStorageAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(value, 'base64'))
  } catch {
    return null
  }
}

export async function setApiKey(key: string): Promise<void> {
  const trimmed = key.trim()
  if (!trimmed) {
    await clearApiKey()
    return
  }

  const existing = await readSecretsFile()
  const encrypted = isSafeStorageAvailable()
  await writeSecretsFile({
    ...existing,
    encrypted,
    apiKey: encryptValue(trimmed),
  })
}

export async function getApiKey(): Promise<string | null> {
  const parsed = await readSecretsFile()
  if (!parsed.apiKey) return null
  return decryptValue(parsed.apiKey, parsed.encrypted)
}

export async function hasApiKey(): Promise<boolean> {
  return !!(await getApiKey())
}

export async function clearApiKey(): Promise<void> {
  const parsed = await readSecretsFile()
  delete parsed.apiKey
  if (!parsed.providerKeys || Object.keys(parsed.providerKeys).length === 0) {
    const path = getSecretsPath()
    if (existsSync(path)) await unlink(path).catch(() => {})
    return
  }
  await writeSecretsFile(parsed)
}

export async function setProviderApiKey(providerId: string, key: string): Promise<void> {
  const trimmed = key.trim()
  const parsed = await readSecretsFile()
  const providerKeys = { ...(parsed.providerKeys ?? {}) }
  if (!trimmed) {
    delete providerKeys[providerId]
  } else {
    providerKeys[providerId] = encryptValue(trimmed)
  }
  await writeSecretsFile({
    ...parsed,
    encrypted: isSafeStorageAvailable(),
    providerKeys,
  })
}

export async function getProviderApiKey(providerId: string): Promise<string | null> {
  const parsed = await readSecretsFile()
  const stored = parsed.providerKeys?.[providerId]
  if (!stored) return null
  return decryptValue(stored, parsed.encrypted)
}

export async function hasProviderApiKey(providerId: string): Promise<boolean> {
  return !!(await getProviderApiKey(providerId))
}

export async function clearProviderApiKey(providerId: string): Promise<void> {
  await setProviderApiKey(providerId, '')
}
