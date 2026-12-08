/** Shared sync types (renderer + main + preload) */

export interface AuthResult {
  isAuthenticated: boolean
  username?: string
  userId?: string
  avatar?: string
  error?: string
}

export type PlatformCapability =
  | 'article'
  | 'draft'
  | 'image_upload'
  | 'categories'
  | 'tags'
  | 'cover'
  | 'schedule'

export interface PlatformMeta {
  id: string
  name: string
  icon: string
  homepage: string
  capabilities: PlatformCapability[]
}

export interface SyncResult {
  platform: string
  platformName?: string
  success: boolean
  postId?: string
  postUrl?: string
  draftOnly?: boolean
  error?: string
  message?: string
  timestamp: number
}

export interface SyncPlatformInfo extends PlatformMeta {
  isAuthenticated: boolean
  username?: string
  avatar?: string
  error?: string
  /** Private / unavailable adapters shown as coming soon */
  comingSoon?: boolean
}

export interface SyncPlatformContent {
  html: string
  markdown: string
}

export type SyncContentMode = 'editor' | 'raw-html'

export interface SyncArticlePayload {
  title: string
  markdown: string
  html?: string
  /** Prefer this body HTML for platforms that support raw upload (e.g. WeChat). */
  rawHtml?: string
  /** When `raw-html`, adapters should preserve structure and skip TipTap-oriented rewrites. */
  contentMode?: SyncContentMode
  cover?: string
  tags?: string[]
  platformContents?: Record<string, SyncPlatformContent>
  platformIds: string[]
  draftOnly?: boolean
}

export type SyncStage =
  | 'starting'
  | 'uploading_images'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface SyncDetailProgress {
  platform: string
  platformName: string
  stage: SyncStage
  imageProgress?: { current: number; total: number }
  result?: SyncResult
  error?: string
}

export interface SyncHistoryItem {
  id: string
  status: 'syncing' | 'completed' | 'partial' | 'failed' | 'cancelled'
  title: string
  cover?: string
  platforms: string[]
  results: SyncResult[]
  startTime: number
  endTime?: number
}

export const SYNC_PARTITION = 'persist:platform-sync'

/** Unified timeout for sync fetches, tab loads, and publish operations */
export const SYNC_OPERATION_TIMEOUT_MS = 10 * 60 * 1000
