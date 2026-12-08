import { preprocessForMultiplePlatforms } from './content-preprocessor'
import type { SyncArticlePayload } from '../../../../shared/sync/types'
import type { PreprocessConfig } from '@sync/core/adapters/types'
import { htmlToMarkdownNative, unwrapListItemParagraphs, unwrapTableCellParagraphs } from '@sync/core/lib/turndown'
import { isAbsolutePath, isRelativeAssetPath } from '../../../../shared/markdown-assets'

const LOCAL_URL_RE =
  /(?:src|href)=["'](local-asset:[^"']+|file:[^"']+)["']|!\[[^\]]*]\((local-asset:[^)\s]+|file:[^)\s]+)\)/gi
const RELATIVE_IMG_RE =
  /(?:src|href)=["'](?!https?:|data:|blob:|local-asset:|file:|mailto:|#|\/\/)([^"']+)["']|!\[[^\]]*]\((?!https?:|data:|blob:|local-asset:|file:|\/\/)([^)\s]+)\)/gi
const IMG_SRC_RE = /<img[^>]+src=["']([^"']+)["']/i

export interface PrepareSyncOptions {
  html: string
  markdown?: string
  fileName?: string
  /** Absolute document path for resolving relative asset URLs */
  docPath?: string | null
  platformIds: string[]
  cover?: string
  tags?: string[]
  draftOnly?: boolean
  signal?: AbortSignal
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError')
  }
}

function extractTitle(html: string, fileName?: string): string {
  const m = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  if (m) {
    const text = m[1]
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim()
    if (text) return text
  }
  const fromFile = fileName?.replace(/\.[^.]+$/, '').trim()
  if (
    fromFile &&
    fromFile !== 'untitled' &&
    !/^未命名/.test(fromFile) &&
    !/^untitled$/i.test(fromFile)
  ) {
    return fromFile
  }
  return 'untitled'
}

function extractFirstImage(html: string): string | undefined {
  const m = html.match(IMG_SRC_RE)
  return m?.[1]
}

/**
 * Replace TipTap-specific rich blocks with sync-friendly placeholders.
 */
export function normalizeRichBlocks(html: string): string {
  const container = document.createElement('div')
  container.innerHTML = html

  container.querySelectorAll('div[data-type="video"], video, div[data-video]').forEach((el) => {
    const p = document.createElement('p')
    p.textContent = '[视频]'
    el.replaceWith(p)
  })
  container.querySelectorAll('div[data-type="audio"], audio').forEach((el) => {
    const p = document.createElement('p')
    p.textContent = '[音频]'
    el.replaceWith(p)
  })

  container
    .querySelectorAll(
      '[data-type="drawio"], [data-type="excalidraw"], [data-type="wisemapping"], .drawio-block, .excalidraw-block, .wisemapping-block',
    )
    .forEach((el) => {
      const preview = el.querySelector('img')
      if (preview?.getAttribute('src')) {
        const img = document.createElement('img')
        img.src = preview.getAttribute('src')!
        img.alt = preview.getAttribute('alt') || '图表'
        el.replaceWith(img)
      } else {
        const p = document.createElement('p')
        p.textContent = '[图表]'
        el.replaceWith(p)
      }
    })

  container.querySelectorAll('[data-type="callout"], .callout').forEach((el) => {
    const bq = document.createElement('blockquote')
    bq.innerHTML = el.innerHTML
    el.replaceWith(bq)
  })

  container.querySelectorAll('[data-type="columns"], .columns').forEach((el) => {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = el.innerHTML
    el.replaceWith(...Array.from(wrapper.childNodes))
  })

  container.querySelectorAll('[data-type="toggleList"], [data-type="toggle"]').forEach((el) => {
    const div = document.createElement('div')
    div.innerHTML = el.innerHTML
    el.replaceWith(div)
  })

  // TipTap lists/tables wrap text in <p>; unwrap for all platforms before sync
  unwrapListItemParagraphs(container)
  unwrapTableCellParagraphs(container)

  return container.innerHTML
}

function collectMatches(text: string, reSrc: RegExp): string[] {
  const urls = new Set<string>()
  const re = new RegExp(reSrc.source, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const url = m[1] || m[2]
    if (url) urls.add(url)
  }
  return Array.from(urls)
}

function replaceAllExact(haystack: string, needle: string, replacement: string): string {
  if (!needle) return haystack
  let out = haystack
  const attrs = ['src', 'href'] as const
  for (const attr of attrs) {
    out = out.split(`${attr}="${needle}"`).join(`${attr}="${replacement}"`)
    out = out.split(`${attr}='${needle}'`).join(`${attr}='${replacement}'`)
  }
  out = out.split(`](${needle})`).join(`](${replacement})`)
  out = out.split(`](${needle} `).join(`](${replacement} `)
  out = out.split(`](${needle}")`).join(`](${replacement}")`)
  out = out.split(`](${needle}')`).join(`](${replacement}')`)
  return out
}

/**
 * Convert local-asset:// and file:// URLs in HTML/Markdown to data URLs via IPC.
 */
export async function resolveLocalAssets(
  content: string,
  signal?: AbortSignal,
): Promise<string> {
  const urls = collectMatches(content, LOCAL_URL_RE)
  if (urls.length === 0) return content

  const sync = window.electron?.sync
  if (!sync?.readAssetAsDataUrl) return content

  let result = content
  urls.sort((a, b) => b.length - a.length)
  for (let i = 0; i < urls.length; i++) {
    assertNotAborted(signal)
    const url = urls[i]
    try {
      const dataUrl = await sync.readAssetAsDataUrl(url)
      if (dataUrl) {
        result = replaceAllExact(result, url, dataUrl)
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
    }
  }
  return result
}

/**
 * Resolve relative / absolute local asset paths to data URLs.
 */
export async function resolveRelativeAssets(
  content: string,
  docPath: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!docPath || docPath.startsWith('web:')) return content
  const paths = collectMatches(content, RELATIVE_IMG_RE)
  if (paths.length === 0) return content

  const resolveDoc = window.electron?.resolveDocAssetUrl
  const readData = window.electron?.sync?.readAssetAsDataUrl
  if (!readData) return content

  let result = content
  paths.sort((a, b) => b.length - a.length)
  for (let i = 0; i < paths.length; i++) {
    assertNotAborted(signal)
    const assetPath = paths[i]
    if (assetPath.startsWith('javascript:') || assetPath.includes('{{')) continue
    try {
      let dataUrl: string | null = null
      if (isAbsolutePath(assetPath)) {
        dataUrl = await readData(assetPath)
      } else if (isRelativeAssetPath(assetPath) && resolveDoc) {
        const assetUrl = await resolveDoc({ docPath, assetPath })
        if (assetUrl) dataUrl = await readData(assetUrl)
      }
      if (dataUrl) {
        result = replaceAllExact(result, assetPath, dataUrl)
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
    }
  }
  return result
}

/**
 * Build SyncArticlePayload from editor HTML for selected platforms.
 */
export async function prepareSyncArticle(
  options: PrepareSyncOptions,
): Promise<SyncArticlePayload> {
  assertNotAborted(options.signal)
  let html = normalizeRichBlocks(options.html)
  if (options.docPath) {
    html = await resolveRelativeAssets(html, options.docPath, options.signal)
  }
  html = await resolveLocalAssets(html, options.signal)
  assertNotAborted(options.signal)

  const title = extractTitle(html, options.fileName)
  const cover = options.cover || (await resolveCover(extractFirstImage(html), options.docPath))

  // Always derive markdown from resolved HTML so local-asset URLs are not left behind
  const markdown = htmlToMarkdownNative(html)

  let platformContents: Record<string, { html: string; markdown: string }> | undefined

  const sync = window.electron?.sync
  if (sync?.getPreprocessConfigs && options.platformIds.length > 0) {
    assertNotAborted(options.signal)
    try {
      const configs = (await sync.getPreprocessConfigs(options.platformIds)) as unknown as Record<
        string,
        PreprocessConfig
      >
      platformContents = preprocessForMultiplePlatforms(html, configs)
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
      console.warn('[Sync] preprocess configs failed, using default content', e)
    }
  }

  assertNotAborted(options.signal)

  return {
    title,
    markdown,
    html,
    cover,
    tags: options.tags,
    platformContents,
    platformIds: options.platformIds,
    draftOnly: options.draftOnly ?? true,
  }
}

export interface PrepareRawHtmlSyncOptions {
  html: string
  title?: string
  fileName?: string
  docPath?: string | null
  cover?: string
  tags?: string[]
  draftOnly?: boolean
  /** Defaults to `['weixin']` */
  platformIds?: string[]
  signal?: AbortSignal
}

/**
 * Build a WeChat-oriented payload from pre-authored HTML (e.g. AI 公众号 HTML).
 * Skips TipTap rich-block normalization and multi-platform preprocess rewrites.
 */
export async function prepareRawHtmlSyncArticle(
  options: PrepareRawHtmlSyncOptions,
): Promise<SyncArticlePayload> {
  assertNotAborted(options.signal)
  let html = options.html.trim()
  if (!html) {
    throw new Error('EMPTY_HTML')
  }

  if (options.docPath) {
    html = await resolveRelativeAssets(html, options.docPath, options.signal)
  }
  html = await resolveLocalAssets(html, options.signal)
  assertNotAborted(options.signal)

  const title = (options.title?.trim() || extractTitle(html, options.fileName)).trim() || 'untitled'
  const cover = options.cover || (await resolveCover(extractFirstImage(html), options.docPath))
  const markdown = htmlToMarkdownNative(html)
  const platformIds = options.platformIds?.length ? options.platformIds : ['weixin']

  return {
    title,
    markdown,
    html,
    rawHtml: html,
    contentMode: 'raw-html',
    cover,
    tags: options.tags,
    platformContents: Object.fromEntries(
      platformIds.map((id) => [id, { html, markdown }]),
    ),
    platformIds,
    draftOnly: options.draftOnly ?? true,
  }
}

async function resolveCover(
  src: string | undefined,
  docPath?: string | null,
): Promise<string | undefined> {
  if (!src) return undefined
  if (src.startsWith('data:') || src.startsWith('http')) return src
  const sync = window.electron?.sync
  if (sync?.readAssetAsDataUrl && (src.startsWith('local-asset:') || src.startsWith('file:'))) {
    return (await sync.readAssetAsDataUrl(src)) || src
  }
  if (isAbsolutePath(src) && sync?.readAssetAsDataUrl) {
    return (await sync.readAssetAsDataUrl(src)) || src
  }
  if (
    docPath &&
    !docPath.startsWith('web:') &&
    isRelativeAssetPath(src) &&
    window.electron?.resolveDocAssetUrl &&
    sync?.readAssetAsDataUrl
  ) {
    try {
      const assetUrl = await window.electron.resolveDocAssetUrl({ docPath, assetPath: src })
      if (assetUrl) {
        return (await sync.readAssetAsDataUrl(assetUrl)) || src
      }
    } catch {
      /* ignore */
    }
  }
  return src
}
