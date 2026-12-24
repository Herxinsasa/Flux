import { isExternalUrl, resolvePathFromBase } from '../../../shared/markdown-path'
import { findMarkdownLinkAt } from '../components/editor/markdownLink'
import { useFileStore } from '../stores/fileStore'
import { headingSlug, parseMarkdownOutline, type MdOutlineItem } from './markdownHeadingIds'

export interface NavigateMarkdownLinkOptions {
  href: string
  currentFile: string | null
  content: string
  surface: 'wysiwyg' | 'source'
  onScrollWysiwygHeading?: (item: MdOutlineItem) => void
  onJumpSourceLine?: (line: number) => void
  onNotice?: (message: string) => void
}

export type ResolvedAnchorTarget =
  | { kind: 'outline'; item: MdOutlineItem }
  | { kind: 'line'; line: number }

/**
 * Normalize a raw Markdown link destination:
 * - trim whitespace
 * - strip surrounding `<...>` angle brackets
 * - strip optional trailing quoted title (`"title"` or `'title'`)
 */
export function stripOptionalLinkTitle(rawHref: string): string {
  const trimmed = rawHref.trim()
  if (!trimmed) return ''

  if (trimmed.startsWith('<')) {
    const closeIdx = trimmed.indexOf('>')
    if (closeIdx > 0) {
      return trimmed.slice(1, closeIdx).trim()
    }
  }

  // Strip optional trailing title separated by whitespace: `url "title"` or `url 'title'`
  const withoutTitle = trimmed.replace(/\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*$/, '')
  return withoutTitle.trim()
}

/**
 * Split a cleaned href into path part and optional `#anchor` (without the leading `#`).
 */
export function splitHrefAndAnchor(rawHref: string): { pathPart: string; anchor: string | null } {
  const cleaned = stripOptionalLinkTitle(rawHref)
  const hashIndex = cleaned.indexOf('#')
  if (hashIndex === -1) return { pathPart: cleaned, anchor: null }
  return {
    pathPart: cleaned.slice(0, hashIndex),
    anchor: cleaned.slice(hashIndex + 1) || null,
  }
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Find a clickable link href at a CodeMirror source offset.
 * Checks inline Markdown links `[text](href)` first, then falls back to bare URLs / `mailto:`.
 */
export function findLinkHrefAtSourceOffset(content: string, offset: number): string | null {
  if (offset < 0 || offset > content.length) return null

  const mdLink = findMarkdownLinkAt(content, offset, offset)
  if (mdLink?.href) {
    const cleaned = stripOptionalLinkTitle(mdLink.href)
    if (cleaned) return cleaned
  }

  const lineStart = content.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  const nextNewline = content.indexOf('\n', offset)
  const lineEnd = nextNewline === -1 ? content.length : nextNewline
  const line = content.slice(lineStart, lineEnd)
  const col = offset - lineStart

  const bareUrlRegex = /(?:https?:\/\/|mailto:)[^\s<>()，。；：！？、（）【】「」『』《》"']+/gi
  let match: RegExpExecArray | null
  while ((match = bareUrlRegex.exec(line)) !== null) {
    const raw = match[0].replace(/[.,;:!?'"`]+$/, '')
    const start = match.index
    const end = start + raw.length
    if (col >= start && col <= end) {
      return raw
    }
  }

  return null
}

/**
 * Resolve a heading/line target for a `#anchor` inside a Markdown document.
 * Matches:
 * 1. `#md-line-N` and `#L<num>` line anchors
 * 2. GitHub/Typora slugs (`headingSlug`, including `-1`/`-2` duplicate suffixes)
 * 3. Case-insensitive raw decoded heading text
 */
export function resolveHeadingTargetForAnchor(
  content: string,
  anchor: string,
): ResolvedAnchorTarget | null {
  const rawAnchor = anchor.replace(/^#/, '').trim()
  if (!rawAnchor) return null

  const decoded = safeDecodeURIComponent(rawAnchor)

  const mdLineMatch = decoded.match(/^md-line-(\d+)$/i) ?? decoded.match(/^L(\d+)$/i)
  if (mdLineMatch) {
    const line = Number.parseInt(mdLineMatch[1], 10)
    if (Number.isFinite(line) && line > 0) {
      return { kind: 'line', line }
    }
  }

  const outline = parseMarkdownOutline(content)
  if (outline.length === 0) return null

  const slugCounts = new Map<string, number>()
  const entries = outline.map((item) => {
    const baseSlug = headingSlug(item.text)
    const count = slugCounts.get(baseSlug) ?? 0
    slugCounts.set(baseSlug, count + 1)
    const slug = count === 0 ? baseSlug : `${baseSlug}-${count}`
    return { item, slug }
  })

  const lowerRaw = rawAnchor.toLocaleLowerCase()
  const lowerDecoded = decoded.toLocaleLowerCase()

  const exactSlug = entries.find(
    (entry) => entry.slug === lowerDecoded || entry.slug === lowerRaw,
  )
  if (exactSlug) return { kind: 'outline', item: exactSlug.item }

  const normalizedSlug = headingSlug(decoded)
  const slugMatch = entries.find((entry) => entry.slug === normalizedSlug)
  if (slugMatch) return { kind: 'outline', item: slugMatch.item }

  const textMatch = entries.find(
    (entry) => entry.item.text.trim().toLocaleLowerCase() === lowerDecoded,
  )
  if (textMatch) return { kind: 'outline', item: textMatch.item }

  return null
}

/**
 * Navigate a Markdown link using Typora-style Ctrl/Cmd+Left-Click semantics:
 * - `#anchor`: scroll/jump inside the current document
 * - `http(s):` / `mailto:`: open externally via OS default handler
 * - local file / `.md` path: open in a new window (or focus existing owner window) with optional `#anchor`
 */
export async function navigateMarkdownLink(
  options: NavigateMarkdownLinkOptions,
): Promise<{ handled: boolean; error?: string }> {
  const cleaned = stripOptionalLinkTitle(options.href)
  if (!cleaned) return { handled: false }

  // 1. In-document heading/line anchor
  if (cleaned.startsWith('#')) {
    const target = resolveHeadingTargetForAnchor(options.content, cleaned)
    if (!target) {
      options.onNotice?.('未找到目标标题')
      return { handled: true, error: '未找到目标标题' }
    }
    if (options.surface === 'wysiwyg') {
      if (target.kind === 'outline') {
        options.onScrollWysiwygHeading?.(target.item)
      } else {
        const outline = parseMarkdownOutline(options.content)
        const nearest = outline.find((item) => item.line === target.line)
        if (nearest) options.onScrollWysiwygHeading?.(nearest)
        else options.onJumpSourceLine?.(target.line)
      }
    } else {
      const line = target.kind === 'line' ? target.line : target.item.line
      options.onJumpSourceLine?.(line)
    }
    return { handled: true }
  }

  // 2. External URL / mailto
  if (isExternalUrl(cleaned)) {
    const res = await window.electronAPI?.shell?.openExternal?.(cleaned)
    if (res && !res.success) {
      const msg = res.error ?? '无法打开外部链接'
      options.onNotice?.(msg)
      return { handled: true, error: msg }
    }
    return { handled: true }
  }

  // 3. Local document / file link -> open in new or focused window (Typora-style)
  const { pathPart, anchor } = splitHrefAndAnchor(cleaned)
  if (!pathPart) return { handled: false }

  const isAbsoluteOrFileUrl =
    /^file:\/\//i.test(pathPart) ||
    /^[a-zA-Z]:[/\\]/.test(pathPart) ||
    pathPart.startsWith('\\\\') ||
    pathPart.startsWith('/')
  if (!options.currentFile && !isAbsoluteOrFileUrl) {
    const msg = '请先保存当前文档后再打开相对路径链接'
    options.onNotice?.(msg)
    return { handled: true, error: msg }
  }

  const resolvedPath = resolvePathFromBase(options.currentFile ?? '', pathPart)
  if (!resolvedPath) {
    options.onNotice?.(`无法解析链接路径：${pathPart}`)
    return { handled: true, error: `无法解析链接路径：${pathPart}` }
  }

  const workspaceRoot = useFileStore.getState().workspaceRoot
  if (window.electronAPI?.window?.create) {
    const res = await window.electronAPI.window.create({
      workspaceRoot,
      filePath: resolvedPath,
      ...(anchor ? { anchor } : {}),
    })
    if (!res?.success) {
      const msg = `无法打开链接文件：${res?.error ?? resolvedPath}`
      options.onNotice?.(msg)
      return { handled: true, error: msg }
    }
    return { handled: true }
  }

  await useFileStore.getState().openFile(resolvedPath)
  return { handled: true }
}
