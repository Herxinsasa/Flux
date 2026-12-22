import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import MarkdownIt from 'markdown-it'
import markdownItFootnote from 'markdown-it-footnote'
import markdownItTaskLists from 'markdown-it-task-lists'
import { isPlainTextCodeLanguage, normalizeCodeBlockLanguage } from './codeBlockLanguage'
import { registerMarkdownHeadingIds } from './markdownHeadingIds'
import { registerMarkdownLocalAssets } from './markdownLocalAssets'
import { registerMarkdownToc } from './markdownToc'
import { normalizeMermaidSource } from '../components/editor/mermaidCodeBlockView'

const md = new MarkdownIt({ html: true, linkify: true, typographer: true, breaks: false })
  .use(markdownItFootnote)
  .use(markdownItTaskLists, { enabled: false, label: false })

md.linkify.set({ fuzzyLink: false })

const defaultValidateLink = md.validateLink.bind(md)
md.validateLink = (url: string) => {
  if (/^(file|flux-local):\/\//i.test(url)) return true
  return defaultValidateLink(url)
}

const escapeHtml = md.utils.escapeHtml.bind(md.utils)

/** mermaid 代码块：渲染为占位容器，由 MdPreview 异步加载 SVG（mermaid 需要 DOM） */
export const MERMAID_CLASS = 'mermaid-block'

let mermaidCounter = 0

md.set({
  highlight: (str: string, lang: string) => {
    // ```mermaid / ```flowchart 以及 ```flowchart TB 等带方向参数的语言标注都渲染为图
    const firstToken = normalizeCodeBlockLanguage(lang)
    if (firstToken === 'mermaid' || firstToken === 'flowchart') {
      const id = `mermaid-${++mermaidCounter}`
      const normalized = normalizeMermaidSource(lang, str)
      // data-mermaid-source 保留原始源码：渲染为 SVG 后 code 内容被替换，主题切换时可据此重渲染
      return `<pre class="${MERMAID_CLASS}" data-mermaid-id="${id}" data-mermaid-source="${escapeHtml(normalized)}"><code class="mermaid" id="${id}">${escapeHtml(normalized)}</code></pre>`
    }
    if (firstToken && !isPlainTextCodeLanguage(firstToken) && hljs.getLanguage(firstToken)) {
      try {
        return `<pre><code class="hljs language-${escapeHtml(firstToken)}">${hljs.highlight(str, { language: firstToken, ignoreIllegals: true }).value}</code></pre>`
      } catch {
        // Unknown or malformed language input falls back to escaped code.
      }
    }
    const languageClass = firstToken ? ` language-${escapeHtml(firstToken)}` : ''
    return `<pre><code class="hljs${languageClass}">${escapeHtml(str)}</code></pre>`
  },
})

registerMarkdownHeadingIds(md)
registerMarkdownLocalAssets(md)
registerMarkdownToc(md)

const safeMarkdownUrl =
  /^(?:(?:https?|mailto|file|flux-local):|data:image\/(?:png|gif|jpe?g|webp);|[#/.?]|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i

function extractFrontMatter(markdown: string): { markdown: string; frontMatter: string | null } {
  // UTF-8 BOM 开头时先剥离，避免 ^--- 匹配失败
  const stripped = markdown.charCodeAt(0) === 0xfeff ? markdown.slice(1) : markdown
  const match = stripped.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/)
  if (!match) return { markdown, frontMatter: null }

  return {
    markdown: match[0].replace(/[^\r\n]/g, ' ') + stripped.slice(match[0].length),
    frontMatter: match[1].trimEnd(),
  }
}

/**
 * Typora 式元数据卡：frontmatter 以 key: value 逐行淡化的卡片展示
 * （对应 Typora 的 pre.md-meta-block），编辑面与预览面观感一致。
 */
function frontMatterHtml(frontMatter: string): string {
  const rows = frontMatter
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .map((line) => `<span>${escapeHtml(line) || '&nbsp;'}</span>`)
    .join('\n')
  return `<pre class="markdown-frontmatter-meta-block">${rows}</pre>\n`
}

/**
 * 兼容 Windows 绝对路径图片写法：![x](F:\a\b (1)\c.png)
 * 跳过围栏代码块与行内代码，并支持路径中配对圆括号，统一转成 file:/// URL。
 */
export function normalizeWindowsAbsoluteImageLinks(markdown: string): string {
  if (!markdown || !markdown.includes('![')) return markdown
  const replaceOutsideInlineCode = (line: string): string => {
    let out = ''
    let i = 0
    let plainStart = 0
    const flush = (end: number) => {
      if (end <= plainStart) return
      out += line.slice(plainStart, end).replace(
        /!\[([^\]]*)\]\(([A-Za-z]:\\(?:[^()\r\n]|\([^()\r\n]*\))+)\)/g,
        (_full, alt: string, winPathRaw: string) => {
          const normalizedPath = winPathRaw.replace(/\\/g, '/')
          const encodedPath = normalizedPath
            .split('/')
            .map((seg: string, idx: number) => {
              if (idx === 0 && /^[A-Za-z]:$/.test(seg)) return seg
              return encodeURIComponent(seg)
            })
            .join('/')
          return `![${alt}](file:///${encodedPath})`
        },
      )
    }
    while (i < line.length) {
      if (line[i] === '`') {
        let ticks = 1
        while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1
        const closeIdx = line.indexOf('`'.repeat(ticks), i + ticks)
        if (closeIdx >= 0) {
          flush(i)
          out += line.slice(i, closeIdx + ticks)
          i = closeIdx + ticks
          plainStart = i
          continue
        }
        i += ticks
        continue
      }
      i += 1
    }
    flush(line.length)
    return out
  }

  const lines = markdown.split(/(\r?\n)/)
  let activeFence: { char: string; length: number } | null = null
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i]
    const fenceMatch = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const rest = line.slice(fenceMatch[0].length)
      if (!activeFence) {
        if (marker[0] === '`' && rest.includes('`')) {
          lines[i] = replaceOutsideInlineCode(line)
          continue
        }
        activeFence = { char: marker[0], length: marker.length }
        continue
      }
      if (
        marker[0] === activeFence.char &&
        marker.length >= activeFence.length &&
        rest.trim() === ''
      ) {
        activeFence = null
      }
      continue
    }
    if (!activeFence) lines[i] = replaceOutsideInlineCode(line)
  }
  return lines.join('')
}

function rewriteTableAlignStyles(html: string): string {
  return html.replace(
    /<(th|td)\b([^>]*?)\sstyle="text-align:\s*(left|center|right);?"([^>]*)>/gi,
    (_full, tag: string, before: string, align: string, after: string) => {
      const alignClass = `markdown-align-${align.toLowerCase()}`
      const combined = `${before}${after}`
      if (/\bclass="/i.test(combined)) {
        return `<${tag}${combined.replace(/\bclass="([^"]*)"/i, `class="$1 ${alignClass}"`)}>`
      }
      return `<${tag}${combined} class="${alignClass}">`
    },
  )
}

export function renderMarkdownForPreview(content: string, baseFilePath?: string | null): string {
  const normalizedContent = normalizeWindowsAbsoluteImageLinks(content)
  const extracted = extractFrontMatter(normalizedContent)
  const env: Record<string, unknown> = {}
  if (baseFilePath) {
    env.baseFilePath = baseFilePath
  }
  if (typeof window !== 'undefined' && window.electronAPI?.media?.toLocalUrl) {
    env.toLocalMediaUrl = (path: string) => window.electronAPI.media.toLocalUrl(path)
  }

  const headerHtml = extracted.frontMatter ? frontMatterHtml(extracted.frontMatter) : ''
  const rendered = rewriteTableAlignStyles(headerHtml + md.render(extracted.markdown, env))

  return DOMPurify.sanitize(rendered, {
    ALLOWED_URI_REGEXP: safeMarkdownUrl,
    FORBID_ATTR: ['style'],
    // mermaid 占位符需要 data-mermaid-id / data-mermaid-source 供异步渲染读取
    ALLOW_DATA_ATTR: true,
  })
}
