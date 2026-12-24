import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import '../../src/renderer/src/registry/builtinModes'
import { useEditorStore } from '../../src/renderer/src/stores/editorStore'
import { getLanguageExtensionsForPath } from '../../src/renderer/src/editor/codemirror/languageFromPath'
import { parseLogLine, splitLogLineSegments } from '../../src/renderer/src/hooks/useLogParser'
import { LogLine } from '../../src/renderer/src/components/editor/LogLine'
import { WorkspaceTreePanel, isSameFileType } from '../../src/renderer/src/components/common/WorkspaceTreePanel'

describe('JSON mode & folding support', () => {
  beforeEach(() => {
    useEditorStore.getState().clearDocuments()
  })

  it('preserves json mode across setDocumentSnapshot and activateDocument', () => {
    const filePath = 'F:/repo/sample-data.json'
    useEditorStore.getState().setDocumentSnapshot(
      filePath,
      {
        path: filePath,
        content: '{\n  "name": "Flux",\n  "items": [1, 2, 3]\n}\n',
        encoding: 'utf-8',
        eol: '\n',
        version: { mtimeMs: 1, size: 42 },
      },
      true,
    )
    expect(useEditorStore.getState().mode).toBe('json')

    // Switch to a text file and switch back: JSON mode must be restored from session
    const otherPath = 'F:/repo/other.ts'
    useEditorStore.getState().setDocumentSnapshot(
      otherPath,
      {
        path: otherPath,
        content: 'export const x = 1\n',
        encoding: 'utf-8',
        eol: '\n',
        version: { mtimeMs: 2, size: 19 },
      },
      true,
    )
    expect(useEditorStore.getState().mode).toBe('text')

    useEditorStore.getState().activateDocument(filePath)
    expect(useEditorStore.getState().mode).toBe('json')
  })

  it('returns JSON language extension for .json and .jsonc paths', () => {
    expect(getLanguageExtensionsForPath('F:/repo/sample.json').length).toBeGreaterThan(0)
    expect(getLanguageExtensionsForPath('F:/repo/tsconfig.jsonc').length).toBeGreaterThan(0)
  })
})

describe('Log monospace font & severity level coloring', () => {
  it('uses word boundaries so words containing err do not falsely match ERROR', () => {
    expect(parseLogLine('current override referral ok', 1).level).toBeNull()
    expect(parseLogLine('[2026-12-24 09:31:18.105] [ERROR] Disk full', 2).level).toBe('error')
    expect(parseLogLine('[2026-12-24 09:32:44.991] [FATAL] Crash', 3).level).toBe('fatal')
    expect(parseLogLine('2026-12-24 09:32:44 WARN Slow query', 4).level).toBe('warn')
  })

  it('splits timestamp, level token and message losslessly', () => {
    const line = '[2026-12-24 09:31:18.105] [ERROR] [network] Timeout'
    const segments = splitLogLineSegments(line, 'error')
    expect(segments.map((s) => s.text).join('')).toBe(line)
    expect(segments.some((s) => s.kind === 'timestamp' && s.text === '[2026-12-24 09:31:18.105]')).toBe(true)
    expect(segments.some((s) => s.kind === 'level' && s.text === '[ERROR]')).toBe(true)
  })

  it('renders LogLine with monospace code font and level color token', () => {
    const item = parseLogLine('[2026-12-24 09:31:18.105] [ERROR] Failed to connect', 10)
    const { container } = render(<LogLine item={item} />)
    const row = container.querySelector('.log-line') as HTMLElement
    expect(row.classList.contains('log-line--error')).toBe(true)
    expect(row.style.fontFamily).toBe('var(--font-mono)')
    expect(row.style.fontSize).toBe('var(--font-code-size, 14px)')
    const levelToken = container.querySelector('.log-token-level') as HTMLElement
    expect(levelToken?.textContent).toBe('[ERROR]')
    expect(levelToken?.style.color).toBe('var(--error)')
  })
})

describe('Workspace compare button filtering & filename-only tooltips', () => {
  it('matches same file types including common extension aliases', () => {
    expect(isSameFileType('a.md', 'b.md')).toBe(true)
    expect(isSameFileType('a.md', 'b.markdown')).toBe(true)
    expect(isSameFileType('a.yaml', 'b.yml')).toBe(true)
    expect(isSameFileType('a.md', 'b.yaml')).toBe(false)
    expect(isSameFileType('a.json', 'b.ts')).toBe(false)
  })

  it('shows compare button only for same-type files and uses filename-only title tooltips', () => {
    render(
      <WorkspaceTreePanel
        workspaceRoot="F:/repo"
        workspaceFiles={[
          { name: 'doc1.md', path: 'F:/repo/doc1.md', relativePath: 'doc1.md', extension: '.md' },
          { name: 'doc2.md', path: 'F:/repo/doc2.md', relativePath: 'doc2.md', extension: '.md' },
          { name: 'config.yaml', path: 'F:/repo/config.yaml', relativePath: 'config.yaml', extension: '.yaml' },
        ]}
        scanVersion={1}
        scanStatus="complete"
        scanError={null}
        currentFile="F:/repo/doc1.md"
        onOpenFile={() => {}}
      />,
    )

    // Only doc2.md gets the Compare button; config.yaml does not
    const compareButtons = screen.getAllByText('对比')
    expect(compareButtons).toHaveLength(1)
    expect(compareButtons[0].getAttribute('title')).toBe('将 doc2.md 设为对比基准')

    // File tooltips show filename only, not full path
    const yamlBtn = screen.getByText('config.yaml').closest('button')
    expect(yamlBtn?.getAttribute('title')).toBe('config.yaml')
  })
})
