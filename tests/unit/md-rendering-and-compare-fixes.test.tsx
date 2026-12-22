import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeWysiwygMarkdown,
  serializeMarkdownHardBreak,
} from '../../src/renderer/src/components/editor/wysiwygLineBreaks'
import { normalizeEmptyTaskListItems } from '../../src/renderer/src/components/editor/wysiwygTaskList'
import { normalizeMermaidSource } from '../../src/renderer/src/components/editor/mermaidCodeBlockView'
import {
  normalizeWindowsAbsoluteImageLinks,
  renderMarkdownForPreview,
} from '../../src/renderer/src/utils/markdownPreviewRenderer'
import { CompareView } from '../../src/renderer/src/components/editor/CompareView'
import { useRevisionStore } from '../../src/renderer/src/stores/revisionStore'
import { WorkspaceTreePanel } from '../../src/renderer/src/components/common/WorkspaceTreePanel'

describe('MD rendering audit fixes & plain text Compare alignment', () => {
  beforeEach(() => {
    useRevisionStore.setState({ documents: {} })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('preserves \\~ inside fenced/inline code and protects escaped \\~\\~ / \\~~ strikethrough and fences', () => {
    const md = [
      'Literal \\~tilde\\~, remark-gfm \\~\\~not-strike\\~\\~, \\~~also-not~~, and \\~\\~\\~fence',
      '```inline``` still keeps \\~single\\~ unescaped after leading triple backtick span',
      'Inline code `echo \\~` stays intact',
      '```bash',
      'echo \\~ && sed /\\~/d',
      '```',
    ].join('\n')
    const out = normalizeWysiwygMarkdown(md)
    expect(out).toContain('Literal ~tilde~, remark-gfm \\~\\~not-strike\\~\\~, \\~~also-not~~, and \\~\\~\\~fence')
    expect(out).toContain('```inline``` still keeps ~single~ unescaped after leading triple backtick span')
    expect(out).toContain('Inline code `echo \\~` stays intact')
    expect(out).toContain('echo \\~ && sed /\\~/d')
  })

  it('serializes hard breaks as space inside heading/tableCell to avoid breaking Markdown structure', () => {
    expect(serializeMarkdownHardBreak(null, { type: 'heading' })).toBe(' ')
    expect(serializeMarkdownHardBreak(null, { type: 'tableCell' })).toBe(' ')
    expect(serializeMarkdownHardBreak(null, { type: 'paragraph' })).toBe('  \n')
  })

  it('normalizes empty task items even when they contain nested sublists', () => {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'listItem',
          checked: null,
          children: [
            { type: 'paragraph', children: [{ type: 'text', value: '[ ]' }] },
            { type: 'list', children: [] },
          ],
        },
      ],
    }
    normalizeEmptyTaskListItems(tree)
    expect(tree.children[0].checked).toBe(false)
    expect(tree.children[0].children[0].children).toEqual([])
  })

  it('prepends flowchart info string for ```flowchart TB blocks with multi-line %% comments in linear time', () => {
    expect(normalizeMermaidSource('flowchart TB', 'A --> B')).toBe('flowchart TB\nA --> B')
    expect(normalizeMermaidSource('flowchart TB', 'flowchart LR\nA --> B')).toBe('flowchart LR\nA --> B')
    expect(normalizeMermaidSource('mermaid', 'A --> B')).toBe('A --> B')

    const manyComments = `${Array.from({ length: 40 }, (_, i) => `%% comment ${i}`).join('\n')}\nA --> B\ngraphNode --> C`
    const started = performance.now()
    const normalized = normalizeMermaidSource('flowchart TB', manyComments)
    expect(performance.now() - started).toBeLessThan(100)
    expect(normalized.startsWith('flowchart TB\n')).toBe(true)
  })

  it('normalizes Windows image paths with parentheses outside code blocks without corrupting code', () => {
    const md = [
      '![图](F:\\docs\\图 (1).png)',
      '`![code](F:\\docs\\a.png)`',
      '```md',
      '![fenced](F:\\docs\\b.png)',
      '```',
    ].join('\n')
    const out = normalizeWindowsAbsoluteImageLinks(md)
    expect(out).toContain('![图](file:///F:/docs/%E5%9B%BE%20(1).png)')
    expect(out).toContain('`![code](F:\\docs\\a.png)`')
    expect(out).toContain('![fenced](F:\\docs\\b.png)')
  })

  it('rewrites HTML <img src> without corrupting alt or data-src attributes and handles uppercase <IMG>', () => {
    const prevApi = (window as any).electronAPI
    ;(window as any).electronAPI = {
      media: {
        toLocalUrl: (abs: string) => `flux-local:///${abs.replace(/\\/g, '/')}`,
      },
    }
    try {
      const html = renderMarkdownForPreview('<img alt="a.png" data-src="a.png" src="b.png">', 'F:\\docs\\note.md')
      expect(html).toContain('alt="a.png"')
      expect(html).toContain('data-src="a.png"')
      expect(html).toContain('src="flux-local:///')
      expect(html).toContain('b.png')

      const upperHtml = renderMarkdownForPreview('<IMG src="c.png">', 'F:\\docs\\note.md')
      expect(upperHtml).toContain('src="flux-local:///')
    } finally {
      ;(window as any).electronAPI = prevApi
    }
  })

  it('hides snapshot option in CompareView when showSnapshotOption=false for plain text/code', () => {
    render(
      <CompareView
        baseline={{
          kind: 'saved',
          label: '已保存版本',
          filePath: null,
          content: 'const a = 1\n',
          loading: false,
          error: null,
        }}
        currentContent={'const a = 2\n'}
        diffLayout="split"
        onlyChanges={false}
        showSnapshotOption={false}
        onSelectBaselineKind={vi.fn()}
        onChangeLayout={vi.fn()}
        onToggleOnlyChanges={vi.fn()}
        onRevertHunk={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '对比基准' }))
    expect(screen.queryByRole('menuitem', { name: '修订快照' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '已保存版本' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Git HEAD' })).toBeTruthy()
  })

  it('enables workspace file hover compare for non-Markdown code/text files and hides it for .log files', () => {
    const { rerender } = render(
      <WorkspaceTreePanel
        workspaceRoot="F:/repo"
        workspaceFiles={[
          { path: 'F:/repo/a.ts', relativePath: 'a.ts', name: 'a.ts', extension: '.ts', size: 10 },
          { path: 'F:/repo/b.ts', relativePath: 'b.ts', name: 'b.ts', extension: '.ts', size: 12 },
        ]}
        scanVersion={1}
        scanStatus="complete"
        scanError={null}
        currentFile="F:/repo/a.ts"
        onOpenFile={vi.fn()}
      />,
    )
    expect(screen.getByTitle('将 b.ts 设为对比基准')).toBeTruthy()

    rerender(
      <WorkspaceTreePanel
        workspaceRoot="F:/repo"
        workspaceFiles={[
          { path: 'F:/repo/app.log', relativePath: 'app.log', name: 'app.log', extension: '.log', size: 10 },
          { path: 'F:/repo/b.ts', relativePath: 'b.ts', name: 'b.ts', extension: '.ts', size: 12 },
        ]}
        scanVersion={1}
        scanStatus="complete"
        scanError={null}
        currentFile="F:/repo/app.log"
        onOpenFile={vi.fn()}
      />,
    )
    expect(screen.queryByTitle('将 b.ts 设为对比基准')).toBeNull()
  })
})
