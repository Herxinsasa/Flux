import { describe, expect, it, vi } from 'vitest'
import {
  defaultPdfFilename,
  documentTitleFromPath,
  preparePdfHtml,
} from '../../src/renderer/src/utils/pdfExport'

describe('pdfExport renderer helper (TC-009)', () => {
  it('derives clean PDF filenames and titles from markdown paths', () => {
    expect(defaultPdfFilename('F:\\docs\\design.md')).toBe('design.pdf')
    expect(defaultPdfFilename('/notes/spec.markdown')).toBe('spec.pdf')
    expect(defaultPdfFilename(null)).toBe('document.pdf')
    expect(documentTitleFromPath('F:\\docs\\design.md')).toBe('design')
  })

  it('converts valid Mermaid blocks to inline SVG and keeps source + warning for invalid blocks', async () => {
    const md = [
      '# 导出测试',
      '',
      '```mermaid',
      'graph LR; A-->B;',
      '```',
      '',
      '```mermaid',
      'INVALID DIAGRAM',
      '```',
    ].join('\n')

    const renderMermaid = vi.fn(async (_id: string, source: string) => {
      if (source.includes('INVALID')) throw new Error('syntax error')
      return { svg: '<svg data-ok="true"><text>A->B</text></svg>' }
    })

    const res = await preparePdfHtml(md, null, renderMermaid)
    expect(renderMermaid).toHaveBeenCalledTimes(2)
    expect(res.html).toContain('<svg data-ok="true">')
    expect(res.html).toContain('INVALID DIAGRAM')
    expect(res.warnings).toHaveLength(1)
    expect(res.warnings[0]).toContain('Mermaid')
  })

  it('exports clean unmarked prose with zero revision strikethrough classes', async () => {
    const res = await preparePdfHtml('这是改后的干净正文。', null)
    expect(res.html).toContain('这是改后的干净正文。')
    expect(res.html).not.toContain('flux-wysiwyg-rev-del')
    expect(res.warnings).toHaveLength(0)
  })
})
