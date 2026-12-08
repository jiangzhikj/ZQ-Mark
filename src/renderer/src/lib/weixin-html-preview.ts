import DOMPurify from 'dompurify'
import {
  resolveLocalAssets,
  resolveRelativeAssets,
} from '@/lib/sync/prepare-sync-article'

/** Allowed tags/attrs for WeChat-oriented HTML preview (defense in depth with iframe sandbox). */
const PURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  ADD_TAGS: ['section'],
  ADD_ATTR: ['style', 'class', 'id', 'target', 'rel', 'colspan', 'rowspan'],
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'link', 'meta'],
  FORBID_ATTR: ['srcdoc'],
  // Keep custom asset protocols until materialize rewrites them to data:
  ALLOWED_URI_REGEXP:
    /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|data|blob|local-asset|file):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
}

/** Sanitize AI HTML before injecting into srcdoc. */
export function purifyWeixinHtmlForPreview(bodyHtml: string): string {
  return DOMPurify.sanitize(bodyHtml || '', PURIFY_CONFIG)
}

const SUBSTANTIAL_CHILD =
  'h1,h2,h3,h4,p,img,ul,ol,table,blockquote,pre,figure,article,section'

/** Drop leading empty / bar-only chrome blocks AI often emits above the title. */
export function stripLeadingWeixinDecorChrome(html: string): string {
  if (typeof DOMParser === 'undefined' || !html.trim()) return html
  try {
    const doc = new DOMParser().parseFromString(`<div id="__zq_wx_root">${html}</div>`, 'text/html')
    const root = doc.getElementById('__zq_wx_root')
    if (!root) return html

    while (root.firstElementChild) {
      const el = root.firstElementChild
      const tag = el.tagName.toLowerCase()
      if (tag === 'hr' || tag === 'br') {
        el.remove()
        continue
      }
      if (!['div', 'section', 'header', 'nav', 'span'].includes(tag)) break
      if (el.querySelector(SUBSTANTIAL_CHILD)) break
      const text = (el.textContent || '').replace(/\s+/g, '').trim()
      if (text.length > 12) break
      el.remove()
    }
    return root.innerHTML
  } catch {
    return html
  }
}

/** Wrap body HTML for sandboxed iframe srcdoc preview. */
export function buildWeixinHtmlSrcdoc(bodyHtml: string): string {
  const purified = purifyWeixinHtmlForPreview(bodyHtml)
  const safe = stripLeadingWeixinDecorChrome(purified) || '<p style="color:#999;">…</p>'
  // img-src is intentionally permissive: preview must show local-asset / file / relative
  // images after materialization (and must not CSP-block them while resolving).
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src * data: blob: local-asset: file:; media-src * data: blob: local-asset: file:; style-src 'unsafe-inline'; font-src * data:; base-uri 'none'; form-action 'none'; script-src 'none'; frame-ancestors 'none';" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: #fff;
  }
  .zq-weixin-preview-shell {
    box-sizing: border-box;
    max-width: 100%;
    margin: 0 auto;
    padding: 8px 16px 40px;
    background: #fff;
    min-height: 100%;
    color: #333;
    font-size: 15px;
    line-height: 1.75;
    word-wrap: break-word;
    border: none;
    outline: none;
    box-shadow: none;
  }
  /* Backup hide for leftover bar-only first blocks */
  .zq-weixin-preview-shell > :is(hr, div, section, header, nav):first-child:not(:has(h1, h2, h3, h4, p, img, ul, ol, table, blockquote, pre, figure, article)) {
    display: none !important;
  }
  .zq-weixin-preview-shell img {
    max-width: 100%;
    height: auto;
  }
  .zq-weixin-preview-shell pre {
    overflow-x: auto;
    white-space: pre;
  }
</style>
</head>
<body>
<div class="zq-weixin-preview-shell">${safe}</div>
</body>
</html>`
}

/** Map rewritten AI img srcs back to original article URLs by basename (uuid.png etc.). */
export function remapWeixinImageSrcsByBasename(
  html: string,
  sourceMarkdown?: string | null,
): string {
  const source = sourceMarkdown?.trim()
  if (!html.trim() || !source) return html

  const byBase = new Map<string, string>()
  const collect = (url: string) => {
    const u = url.trim()
    if (!u || u.startsWith('data:') || u.startsWith('blob:')) return
    const base = u.split(/[?#]/)[0].split(/[/\\]/).pop()?.toLowerCase()
    if (!base) return
    // Prefer local-asset / file / http over relative guesses from the model
    const prev = byBase.get(base)
    if (
      !prev ||
      u.startsWith('local-asset:') ||
      u.startsWith('file:') ||
      /^https?:/i.test(u)
    ) {
      byBase.set(base, u)
    }
  }

  for (const m of Array.from(source.matchAll(/!\[[^\]]*]\(([^)\s]+)\)/g))) collect(m[1] || '')
  for (const m of Array.from(source.matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["']/gi))) {
    collect(m[1] || '')
  }

  if (!byBase.size) return html

  return html.replace(/(<img\b[^>]*?\bsrc=["'])([^"']+)(["'])/gi, (full, pre, src, post) => {
    const current = String(src)
    // data/blob are already preview-safe; never remap those.
    if (current.startsWith('data:') || current.startsWith('blob:')) return full

    const base = current.split(/[?#]/)[0].split(/[/\\]/).pop()?.toLowerCase()
    if (!base) return full
    const preferred = byBase.get(base)
    // Prefer the article's original URL (local-asset/file/http) when the model
    // rewrote the path but kept the same basename — including wrong local-asset ids.
    if (!preferred || preferred === current) return full
    return `${pre}${preferred}${post}`
  })
}

/**
 * Resolve local-asset / file / relative paths to data URLs so sandboxed iframe can show images.
 */
export async function materializeWeixinHtmlAssets(
  html: string,
  docPath?: string | null,
  signal?: AbortSignal,
  sourceMarkdown?: string | null,
): Promise<string> {
  let out = remapWeixinImageSrcsByBasename(html, sourceMarkdown)
  if (docPath) {
    out = await resolveRelativeAssets(out, docPath, signal)
  }
  out = await resolveLocalAssets(out, signal)
  return out
}
