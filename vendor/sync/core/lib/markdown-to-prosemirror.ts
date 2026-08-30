/**
 * Markdown → ProseMirror JSON 转换
 * 从小红书等平台的内容格式需求提取
 */

export interface ConverterCapabilities {
  id: string
  outputFormat: 'markdown' | 'prosemirror'
  maxHeadingLevel: number
  supportNestedList: boolean
  supportTable: boolean
  supportCodeBlock: boolean
  supportInlineCode: boolean
  supportLink: boolean
  supportImage: boolean
  supportBlockquote: boolean
  supportHorizontalRule: boolean
  supportBold: boolean
  supportItalic: boolean
  supportStrikethrough: boolean
  supportHighlight: boolean
  supportLatex: boolean
}

export interface UploadedImageInfo {
  url: string
  width: number
  height: number
  fileId?: string
}

export interface MarkdownToProseMirrorOptions {
  platform?: string
  capabilities?: Partial<ConverterCapabilities>
  uploadImage?: (src: string) => Promise<{
    url: string
    width?: number
    height?: number
    fileId?: string
  }>
  onImageProgress?: (current: number, total: number) => void
  /** 返回 JSON 字符串而非对象 */
  asString?: boolean
}

export type ProseMirrorMark = {
  type: string
  attrs?: Record<string, unknown>
}

export type ProseMirrorNode = {
  type: string
  attrs?: Record<string, unknown>
  marks?: ProseMirrorMark[]
  content?: ProseMirrorNode[]
  text?: string
}

export type ProseMirrorDoc = {
  type: 'doc'
  content: ProseMirrorNode[]
}

type MdNode =
  | { type: 'root'; children: MdBlock[] }
  | { type: 'heading'; depth: number; children: MdInline[] }
  | { type: 'paragraph'; children: MdInline[] }
  | { type: 'blockquote'; children: MdBlock[] }
  | { type: 'list'; ordered: boolean; start?: number; children: MdBlock[] }
  | { type: 'listItem'; children: MdBlock[] }
  | { type: 'table'; children: MdBlock[] }
  | { type: 'thematicBreak' }
  | { type: 'code'; lang?: string; value: string }
  | { type: 'image'; alt?: string; url: string }
  | { type: 'text'; value: string }
  | { type: 'strong' | 'emphasis' | 'delete'; children: MdInline[] }
  | { type: 'inlineCode'; value: string }
  | { type: 'link'; url: string; children: MdInline[] }
  | { type: 'break' }
  | { type: 'tableRow'; children: MdInline[] }

type MdBlock = Exclude<MdNode, { type: 'text' } | { type: 'strong' } | { type: 'emphasis' } | { type: 'delete' } | { type: 'inlineCode' } | { type: 'link' } | { type: 'break' }>
type MdInline = Extract<MdNode, { type: 'text' } | { type: 'strong' } | { type: 'emphasis' } | { type: 'delete' } | { type: 'inlineCode' } | { type: 'link' } | { type: 'image' } | { type: 'break' }>

const DEFAULT_CAPABILITIES: ConverterCapabilities = {
  id: 'default',
  outputFormat: 'markdown',
  maxHeadingLevel: 6,
  supportNestedList: true,
  supportTable: true,
  supportCodeBlock: true,
  supportInlineCode: true,
  supportLink: true,
  supportImage: true,
  supportBlockquote: true,
  supportHorizontalRule: true,
  supportBold: true,
  supportItalic: true,
  supportStrikethrough: true,
  supportHighlight: true,
  supportLatex: true,
}

const PLATFORM_CAPABILITIES: Record<string, Partial<ConverterCapabilities>> = {
  xiaohongshu: {
    id: 'xiaohongshu',
    outputFormat: 'prosemirror',
    maxHeadingLevel: 3,
    supportNestedList: false,
    supportTable: false,
    supportCodeBlock: false,
    supportInlineCode: false,
    supportLink: false,
    supportImage: true,
    supportBlockquote: true,
    supportHorizontalRule: false,
    supportBold: false,
    supportItalic: false,
    supportStrikethrough: false,
    supportHighlight: true,
    supportLatex: false,
  },
}

function getCapabilities(platform?: string, overrides?: Partial<ConverterCapabilities>): ConverterCapabilities {
  const platformConfig = platform ? PLATFORM_CAPABILITIES[platform] : undefined
  return {
    ...DEFAULT_CAPABILITIES,
    ...platformConfig,
    ...overrides,
    outputFormat: 'prosemirror',
  }
}

function parseMarkdown(markdown: string): { type: 'root'; children: MdBlock[] } {
  const lines = markdown.split('\n')
  const children: MdBlock[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]!

    if (line.trim() === '') {
      index++
      continue
    }

    if (line.startsWith('```')) {
      const lang = line.slice(3).trim()
      const codeLines: string[] = []
      index++
      while (index < lines.length && !lines[index]!.startsWith('```')) {
        codeLines.push(lines[index]!)
        index++
      }
      index++
      children.push({ type: 'code', lang: lang || undefined, value: codeLines.join('\n') })
      continue
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      children.push({
        type: 'heading',
        depth: headingMatch[1]!.length,
        children: parseInline(headingMatch[2]!),
      })
      index++
      continue
    }

    if (/^[-*_]{3,}\s*$/.test(line)) {
      children.push({ type: 'thematicBreak' })
      index++
      continue
    }

    if (line.startsWith('>')) {
      const quoteLines: string[] = []
      while (
        index < lines.length
        && (lines[index]!.startsWith('>')
          || (lines[index]!.trim() !== '' && quoteLines.length > 0 && !lines[index]!.match(/^[#\-*\d]/)))
      ) {
        quoteLines.push(lines[index]!.replace(/^>\s?/, ''))
        index++
      }
      children.push({
        type: 'blockquote',
        children: parseMarkdown(quoteLines.join('\n')).children,
      })
      continue
    }

    if (/^[\-*+]\s+/.test(line)) {
      const items: MdBlock[] = []
      while (index < lines.length && /^[\-*+]\s+/.test(lines[index]!)) {
        const itemText = lines[index]!.replace(/^[\-*+]\s+/, '')
        items.push({
          type: 'listItem',
          children: [{ type: 'paragraph', children: parseInline(itemText) }],
        })
        index++
      }
      children.push({ type: 'list', ordered: false, children: items })
      continue
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: MdBlock[] = []
      const startMatch = line.match(/^(\d+)\.\s+/)
      const start = startMatch ? parseInt(startMatch[1]!, 10) : 1
      while (index < lines.length && /^\d+\.\s+/.test(lines[index]!)) {
        const itemText = lines[index]!.replace(/^\d+\.\s+/, '')
        items.push({
          type: 'listItem',
          children: [{ type: 'paragraph', children: parseInline(itemText) }],
        })
        index++
      }
      children.push({ type: 'list', ordered: true, start, children: items })
      continue
    }

    if (line.includes('|') && line.trim().startsWith('|')) {
      const rows: MdBlock[] = []
      while (index < lines.length && lines[index]!.includes('|')) {
        const rowLine = lines[index]!.trim()
        if (/^\|[\s\-:|]+\|$/.test(rowLine)) {
          index++
          continue
        }
        const cells = rowLine.split('|').slice(1, -1).map((cell) => cell.trim())
        rows.push({
          type: 'tableRow',
          children: cells.map((cell) => ({ type: 'text', value: cell })),
        })
        index++
      }
      if (rows.length > 0) {
        children.push({ type: 'table', children: rows })
      }
      continue
    }

    const paragraphLines: string[] = []
    while (
      index < lines.length
      && lines[index]!.trim() !== ''
      && !lines[index]!.startsWith('#')
      && !lines[index]!.startsWith('>')
      && !lines[index]!.startsWith('```')
      && !/^[-*+]\s+/.test(lines[index]!)
      && !/^\d+\.\s+/.test(lines[index]!)
      && !/^[-*_]{3,}\s*$/.test(lines[index]!)
      && !(lines[index]!.includes('|') && lines[index]!.trim().startsWith('|'))
    ) {
      paragraphLines.push(lines[index]!)
      index++
    }

    if (paragraphLines.length > 0) {
      children.push({
        type: 'paragraph',
        children: parseInline(paragraphLines.join('\n')),
      })
    }
  }

  return { type: 'root', children }
}

function parseInline(text: string): MdInline[] {
  const nodes: MdInline[] = []
  let remaining = text

  while (remaining.length > 0) {
    const imageMatch = remaining.match(/^!\[([^\]]*)\]\(([^)]+)\)/)
    if (imageMatch) {
      nodes.push({ type: 'image', alt: imageMatch[1], url: imageMatch[2]! })
      remaining = remaining.slice(imageMatch[0].length)
      continue
    }

    const linkMatch = remaining.match(/^\[([^\]]+)\]\(([^)]+)\)/)
    if (linkMatch) {
      nodes.push({
        type: 'link',
        url: linkMatch[2]!,
        children: [{ type: 'text', value: linkMatch[1]! }],
      })
      remaining = remaining.slice(linkMatch[0].length)
      continue
    }

    const strongMatch = remaining.match(/^(\*\*|__)([^*_]+)\1/)
    if (strongMatch) {
      nodes.push({
        type: 'strong',
        children: [{ type: 'text', value: strongMatch[2]! }],
      })
      remaining = remaining.slice(strongMatch[0].length)
      continue
    }

    const emphasisMatch = remaining.match(/^(\*|_)([^*_]+)\1/)
    if (emphasisMatch) {
      nodes.push({
        type: 'emphasis',
        children: [{ type: 'text', value: emphasisMatch[2]! }],
      })
      remaining = remaining.slice(emphasisMatch[0].length)
      continue
    }

    const deleteMatch = remaining.match(/^~~([^~]+)~~/)
    if (deleteMatch) {
      nodes.push({
        type: 'delete',
        children: [{ type: 'text', value: deleteMatch[1]! }],
      })
      remaining = remaining.slice(deleteMatch[0].length)
      continue
    }

    const codeMatch = remaining.match(/^`([^`]+)`/)
    if (codeMatch) {
      nodes.push({ type: 'inlineCode', value: codeMatch[1]! })
      remaining = remaining.slice(codeMatch[0].length)
      continue
    }

    if (remaining.startsWith('  \n') || remaining.startsWith('\n')) {
      nodes.push({ type: 'break' })
      remaining = remaining.replace(/^(\s*\n|\n)/, '')
      continue
    }

    const specialIndex = remaining.search(/[!\[*_~`\n]/)
    if (specialIndex === -1) {
      nodes.push({ type: 'text', value: remaining })
      break
    }

    if (specialIndex === 0) {
      nodes.push({ type: 'text', value: remaining[0]! })
      remaining = remaining.slice(1)
    } else {
      nodes.push({ type: 'text', value: remaining.slice(0, specialIndex) })
      remaining = remaining.slice(specialIndex)
    }
  }

  return nodes
}

interface ConvertContext {
  capabilities: ConverterCapabilities
  uploadImage?: MarkdownToProseMirrorOptions['uploadImage']
  uploadedImages: Map<string, UploadedImageInfo>
  imageQueue: Array<{ src: string; alt: string }>
  onImageProgress?: (current: number, total: number) => void
}

function collectImages(node: MdNode | { children: MdBlock[] }, context: ConvertContext): void {
  if ('type' in node && node.type === 'image') {
    context.imageQueue.push({ src: node.url, alt: node.alt || '' })
  }
  if ('children' in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      collectImages(child as MdNode, context)
    }
  }
}

function isEmptyParagraph(node: ProseMirrorNode): boolean {
  return node.type === 'paragraph' && (!node.content || node.content.length === 0)
}

function cleanNode(node: ProseMirrorNode): ProseMirrorNode {
  const cleaned: ProseMirrorNode = { type: node.type }

  if (node.attrs !== undefined) {
    cleaned.attrs = node.attrs
  }

  if (node.marks !== undefined) {
    cleaned.marks = node.marks.map((mark) => {
      const cleanedMark: ProseMirrorMark = { type: mark.type }
      if (mark.attrs !== undefined) {
        cleanedMark.attrs = mark.attrs
      }
      return cleanedMark
    })
  }

  if (node.content !== undefined) {
    const cleanedContent = node.content
      .filter((child) => !(child.type === 'text' && (!child.text || child.text === '')))
      .map(cleanNode)
    if (cleanedContent.length > 0) {
      cleaned.content = cleanedContent
    }
  }

  if (node.text !== undefined) {
    cleaned.text = node.text
  }

  return cleaned
}

async function astToProseMirror(
  root: { children: MdBlock[] },
  context: ConvertContext
): Promise<ProseMirrorDoc> {
  collectImages(root, context)

  if (context.uploadImage && context.imageQueue.length > 0) {
    let processed = 0
    for (const image of context.imageQueue) {
      if (context.uploadedImages.has(image.src)) {
        continue
      }
      try {
        processed++
        context.onImageProgress?.(processed, context.imageQueue.length)
        const uploaded = await context.uploadImage(image.src)
        context.uploadedImages.set(image.src, {
          url: uploaded.url,
          width: uploaded.width || 800,
          height: uploaded.height || 600,
          fileId: uploaded.fileId,
        })
        await delay(300)
      } catch (error) {
        console.error('Failed to upload image:', image.src, error)
      }
    }
  }

  let content = convertBlocks(root.children, context)
  while (content.length > 0 && isEmptyParagraph(content[0]!)) {
    content.shift()
  }
  if (content.length === 0) {
    content.push({ type: 'paragraph', content: [] })
  }

  return {
    type: 'doc',
    content: content.map(cleanNode),
  }
}

function convertBlocks(blocks: MdBlock[], context: ConvertContext): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = []
  for (const block of blocks) {
    nodes.push(...convertBlock(block, context))
  }
  return nodes
}

function convertBlock(block: MdBlock, context: ConvertContext): ProseMirrorNode[] {
  const { capabilities } = context

  switch (block.type) {
    case 'heading':
      return [{
        type: 'heading',
        attrs: { level: Math.min(block.depth, capabilities.maxHeadingLevel) },
        content: convertInlines(block.children, context),
      }]
    case 'paragraph':
      return convertParagraph(block, context)
    case 'blockquote':
      return capabilities.supportBlockquote
        ? [{ type: 'blockquote', content: convertBlocks(block.children, context) }]
        : convertBlockquoteAsText(block, context)
    case 'list':
      return convertList(block, context)
    case 'listItem':
      return convertListItem(block, context)
    case 'table':
      return capabilities.supportTable ? [] : convertTableToParagraphs(block)
    case 'thematicBreak':
      return capabilities.supportHorizontalRule ? [{ type: 'horizontalRule' }] : []
    case 'code':
      return capabilities.supportCodeBlock
        ? [{
          type: 'codeBlock',
          attrs: { language: block.lang || '' },
          content: [{ type: 'text', text: block.value }],
        }]
        : [{ type: 'paragraph', content: [{ type: 'text', text: block.value }] }]
    case 'image':
      return capabilities.supportImage
        ? convertImage(block, context)
        : [{ type: 'paragraph', content: [{ type: 'text', text: `[图片: ${block.alt || block.url}]` }] }]
    default:
      return []
  }
}

function convertParagraph(block: Extract<MdBlock, { type: 'paragraph' }>, context: ConvertContext): ProseMirrorNode[] {
  if (block.children.some((child) => child.type === 'image') && context.capabilities.supportImage) {
    const nodes: ProseMirrorNode[] = []
    let inlineBuffer: MdInline[] = []

    for (const child of block.children) {
      if (child.type === 'image') {
        if (inlineBuffer.length > 0) {
          const content = convertInlines(inlineBuffer, context)
          if (content.length > 0) {
            nodes.push({ type: 'paragraph', content })
          }
          inlineBuffer = []
        }
        nodes.push(...convertImage(child, context))
      } else {
        inlineBuffer.push(child)
      }
    }

    if (inlineBuffer.length > 0) {
      const content = convertInlines(inlineBuffer, context)
      if (content.length > 0) {
        nodes.push({ type: 'paragraph', content })
      }
    }

    return nodes.length > 0 ? nodes : [{ type: 'paragraph' }]
  }

  const content = convertInlines(block.children, context)
  return content.length === 0 ? [{ type: 'paragraph' }] : [{ type: 'paragraph', content }]
}

function convertBlockquoteAsText(
  block: Extract<MdBlock, { type: 'blockquote' }>,
  context: ConvertContext
): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = []
  for (const child of block.children) {
    if (child.type === 'paragraph') {
      const content = convertInlines(child.children, context)
      content.unshift({ type: 'text', text: '> ' })
      nodes.push({ type: 'paragraph', content })
    }
  }
  return nodes
}

function convertList(block: Extract<MdBlock, { type: 'list' }>, context: ConvertContext): ProseMirrorNode[] {
  const items = convertBlocks(block.children, context)
  if (block.ordered) {
    return [{
      type: 'orderedList',
      attrs: { start: block.start || 1, type: null },
      content: items,
    }]
  }
  return [{ type: 'bulletList', content: items }]
}

function convertListItem(block: Extract<MdBlock, { type: 'listItem' }>, context: ConvertContext): ProseMirrorNode[] {
  const { capabilities } = context
  const content: ProseMirrorNode[] = []

  for (const child of block.children) {
    if (child.type === 'paragraph') {
      content.push({ type: 'paragraph', content: convertInlines(child.children, context) })
    } else if (child.type === 'list') {
      if (capabilities.supportNestedList) {
        content.push(...convertList(child, context))
      } else {
        for (const nestedItem of child.children) {
          if (nestedItem.type === 'listItem') {
            for (const nestedChild of nestedItem.children) {
              if (nestedChild.type === 'paragraph') {
                content.push({
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: '  • ' },
                    ...convertInlines(nestedChild.children, context),
                  ],
                })
              }
            }
          }
        }
      }
    }
  }

  return [{
    type: 'listItem',
    content: content.length > 0 ? content : [{ type: 'paragraph' }],
  }]
}

function convertTableToParagraphs(block: Extract<MdBlock, { type: 'table' }>): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = []
  for (const row of block.children) {
    if (row.type !== 'tableRow') {
      continue
    }
    const text = row.children
      .filter((cell): cell is Extract<MdInline, { type: 'text' }> => cell.type === 'text')
      .map((cell) => cell.value)
      .join(' | ')
    if (text.trim()) {
      nodes.push({ type: 'paragraph', content: [{ type: 'text', text }] })
    }
  }
  return nodes
}

function convertImage(
  block: Extract<MdBlock | MdInline, { type: 'image' }>,
  context: ConvertContext
): ProseMirrorNode[] {
  const uploaded = context.uploadedImages.get(block.url)
  const width = 410

  if (uploaded) {
    const imageWidth = width
    const imageHeight = uploaded.width > 0
      ? Math.round(width * uploaded.height / uploaded.width)
      : 0
    return [{
      type: 'image',
      attrs: {
        imgs: [{
          src: uploaded.url,
          desc: '',
          percent: 30,
          width: imageWidth,
          height: imageHeight,
        }],
      },
    }]
  }

  return [{
    type: 'image',
    attrs: {
      imgs: [{
        src: block.url,
        desc: '',
        percent: 30,
        width,
        height: 0,
      }],
    },
  }]
}

function convertInlines(inlines: MdInline[], context: ConvertContext): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = []

  for (const inline of inlines) {
    switch (inline.type) {
      case 'text':
        if (inline.value) {
          nodes.push({ type: 'text', text: inline.value })
        }
        break
      case 'strong': {
        if (context.capabilities.supportBold) {
          const children = convertInlines(inline.children, context)
          for (const child of children) {
            if (child.type === 'text') {
              child.marks = [...(child.marks || []), { type: 'bold' }]
            }
          }
          nodes.push(...children)
        } else if (context.capabilities.supportHighlight) {
          const children = convertInlines(inline.children, context)
          for (const child of children) {
            if (child.type === 'text') {
              child.marks = [...(child.marks || []), { type: 'highlight' }]
            }
          }
          nodes.push(...children)
        } else {
          nodes.push(...convertInlines(inline.children, context))
        }
        break
      }
      case 'emphasis': {
        if (context.capabilities.supportItalic) {
          const children = convertInlines(inline.children, context)
          for (const child of children) {
            if (child.type === 'text') {
              child.marks = [...(child.marks || []), { type: 'italic' }]
            }
          }
          nodes.push(...children)
        } else {
          nodes.push(...convertInlines(inline.children, context))
        }
        break
      }
      case 'delete': {
        if (context.capabilities.supportStrikethrough) {
          const children = convertInlines(inline.children, context)
          for (const child of children) {
            if (child.type === 'text') {
              child.marks = [...(child.marks || []), { type: 'strike' }]
            }
          }
          nodes.push(...children)
        } else {
          nodes.push(...convertInlines(inline.children, context))
        }
        break
      }
      case 'inlineCode':
        if (context.capabilities.supportInlineCode) {
          nodes.push({
            type: 'text',
            text: inline.value,
            marks: [{ type: 'code' }],
          })
        } else {
          nodes.push({ type: 'text', text: inline.value })
        }
        break
      case 'link': {
        if (context.capabilities.supportLink) {
          const children = convertInlines(inline.children, context)
          for (const child of children) {
            if (child.type === 'text') {
              child.marks = [...(child.marks || []), { type: 'link', attrs: { href: inline.url } }]
            }
          }
          nodes.push(...children)
        } else {
          nodes.push(...convertInlines(inline.children, context))
        }
        break
      }
      case 'image':
      case 'break':
        break
    }
  }

  return nodes
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function markdownToProseMirror(
  markdown: string,
  options: MarkdownToProseMirrorOptions = {}
): Promise<ProseMirrorDoc | string> {
  const capabilities = getCapabilities(options.platform, options.capabilities)
  const ast = parseMarkdown(markdown)
  const context: ConvertContext = {
    capabilities,
    uploadImage: options.uploadImage,
    uploadedImages: new Map(),
    imageQueue: [],
    onImageProgress: options.onImageProgress,
  }

  const doc = await astToProseMirror(ast, context)
  return options.asString ? JSON.stringify(doc) : doc
}

export async function markdownToProseMirrorForPlatform(
  markdown: string,
  platform: string,
  uploadImage?: MarkdownToProseMirrorOptions['uploadImage'],
  onImageProgress?: MarkdownToProseMirrorOptions['onImageProgress']
): Promise<ProseMirrorDoc> {
  const result = await markdownToProseMirror(markdown, {
    platform,
    uploadImage,
    onImageProgress,
  })
  return result as ProseMirrorDoc
}
