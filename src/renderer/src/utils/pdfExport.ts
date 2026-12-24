import { renderMarkdownForPreview, MERMAID_CLASS } from './markdownPreviewRenderer'
import { resetMermaidThemeCache } from '../components/editor/mermaidCodeBlockView'

export interface PreparedPdfHtml {
  html: string
  warnings: string[]
}

export type MermaidRendererFn = (id: string, source: string) => Promise<{ svg: string }>

async function defaultMermaidRender(id: string, source: string): Promise<{ svg: string }> {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    startOnLoad: false,
    theme: 'default',
    securityLevel: 'strict',
  })
  resetMermaidThemeCache()
  return mermaid.render(id, source)
}

/**
 * Convert clean (unmarked) Markdown content into sanitized print-ready HTML.
 * Mermaid blocks are pre-rendered into inline SVGs so the offscreen print window
 * can run with `javascript: false`. Single-block errors degrade to source text with a warning.
 */
export async function preparePdfHtml(
  markdown: string,
  baseFilePath?: string | null,
  renderMermaid: MermaidRendererFn = defaultMermaidRender,
): Promise<PreparedPdfHtml> {
  const warnings: string[] = []
  const rawHtml = renderMarkdownForPreview(markdown, baseFilePath)
  if (!rawHtml.includes(MERMAID_CLASS) || typeof DOMParser === 'undefined') {
    return { html: rawHtml, warnings }
  }

  const parser = new DOMParser()
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, 'text/html')
  const container = doc.body.firstElementChild as HTMLElement | null
  if (!container) return { html: rawHtml, warnings }

  const blocks = container.querySelectorAll<HTMLPreElement>(`.${MERMAID_CLASS}`)
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    const code = block.querySelector('code')
    const source = block.dataset.mermaidSource ?? code?.textContent ?? ''
    if (!source.trim() || !code) continue
    try {
      const { svg } = await renderMermaid(`flux-pdf-mermaid-${i}`, source)
      code.innerHTML = svg
      code.setAttribute('data-rendered', 'true')
    } catch {
      warnings.push(`第 ${i + 1} 个 Mermaid 图表语法有误，已保留源码导出`)
      code.removeAttribute('class')
      code.removeAttribute('data-rendered')
    }
  }

  return { html: container.innerHTML, warnings }
}

export function defaultExportFilename(filePath: string | null, ext: 'pdf' | 'html' | 'png'): string {
  if (!filePath) return `document.${ext}`
  const base = filePath.split(/[/\\]/).pop() ?? 'document.md'
  const stem = base.replace(/\.(md|markdown|mdown|mkd)$/i, '') || base
  return `${stem}.${ext}`
}

export function defaultPdfFilename(filePath: string | null): string {
  return defaultExportFilename(filePath, 'pdf')
}

export function documentTitleFromPath(filePath: string | null): string {
  if (!filePath) return 'Flux Document'
  const base = filePath.split(/[/\\]/).pop() ?? 'Flux Document'
  return base.replace(/\.(md|markdown|mdown|mkd)$/i, '') || base
}
