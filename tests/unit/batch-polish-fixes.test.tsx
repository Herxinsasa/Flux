import { afterEach, describe, it, expect, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '../../src/renderer/src/registry/builtinModes'
import { useEditorStore } from '../../src/renderer/src/stores/editorStore'
import { useRevisionStore, deletePersistedRevision } from '../../src/renderer/src/stores/revisionStore'
import { applyAcceptHunk, buildDiffHunks } from '../../src/shared/revision-diff'
import { MdOutlinePanel } from '../../src/renderer/src/components/editor/MdOutlinePanel'

afterEach(() => {
  cleanup()
})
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

describe('Outline tree folding & search filtering', () => {
  const sampleMd = [
    '# 第一章 概览',
    '## 1.1 背景',
    '### 1.1.1 细节',
    '## 1.2 目标',
    '# 第二章 实现',
    '## 2.1 持久化',
  ].join('\n\n')

  it('folds and unfolds child headings and supports collapse-all toggle', () => {
    render(<MdOutlinePanel content={sampleMd} onPick={() => {}} />)
    expect(screen.getByText('1.1 背景')).toBeTruthy()
    expect(screen.getByText('1.1.1 细节')).toBeTruthy()

    // Collapse 第一章 概览 -> hides 1.1, 1.1.1, 1.2
    fireEvent.click(screen.getByLabelText('折叠 第一章 概览'))
    expect(screen.queryByText('1.1 背景')).toBeNull()
    expect(screen.queryByText('1.1.1 细节')).toBeNull()
    expect(screen.getByText('第二章 实现')).toBeTruthy()

    // Expand again
    fireEvent.click(screen.getByLabelText('展开 第一章 概览'))
    expect(screen.getByText('1.1 背景')).toBeTruthy()

    // Collapse all & expand all
    fireEvent.click(screen.getByLabelText('全部折叠大纲'))
    expect(screen.queryByText('2.1 持久化')).toBeNull()
    fireEvent.click(screen.getByLabelText('全部展开大纲'))
    expect(screen.getByText('2.1 持久化')).toBeTruthy()
  })

  it('filters headings by search query while preserving ancestor hierarchy', () => {
    render(<MdOutlinePanel content={sampleMd} onPick={() => {}} />)
    const input = screen.getByLabelText('搜索大纲')
    fireEvent.change(input, { target: { value: '持久化' } })

    expect(screen.getByText('第二章 实现')).toBeTruthy()
    expect(screen.getByText('2.1 持久化')).toBeTruthy()
    expect(screen.queryByText('1.1 背景')).toBeNull()

    fireEvent.change(input, { target: { value: '不存在的标题' } })
    expect(screen.getByText('未找到匹配标题')).toBeTruthy()
  })
})

describe('Revision persistence across restart', () => {
  const docPath = 'F:/repo/revision-persist.md'

  beforeEach(() => {
    useRevisionStore.getState().resetAll()
    deletePersistedRevision(docPath)
  })

  it('restores pending unaccepted revisions after restart and clears them once accepted', () => {
    useRevisionStore.getState().setTracking(docPath, true, 'Hello world')
    useRevisionStore.getState().syncPersistedRevision(docPath, 'Hello Flux')

    // Simulate app restart (in-memory store wiped)
    useRevisionStore.getState().resetAll()
    expect(useRevisionStore.getState().getDocument(docPath).tracking).toBe(false)

    // Reopen file with saved modified content -> restores tracking & snapshot
    useRevisionStore.getState().hydrateDocument(docPath, 'Hello Flux')
    const restored = useRevisionStore.getState().getDocument(docPath)
    expect(restored.tracking).toBe(true)
    expect(restored.snapshotContent).toBe('Hello world')

    // Accept all -> clears persisted state so next restart has no revisions
    useRevisionStore.getState().acceptAll(docPath, 'Hello Flux')
    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().hydrateDocument(docPath, 'Hello Flux')
    expect(useRevisionStore.getState().getDocument(docPath).tracking).toBe(false)
  })

  it('clears persisted revision on clearDocument so external reload never resurrects old diffs (C1)', () => {
    useRevisionStore.getState().setTracking(docPath, true, 'Old base')
    useRevisionStore.getState().syncPersistedRevision(docPath, 'Old edited', 'Old base')

    // Simulate external file reload clearing revision state
    useRevisionStore.getState().clearDocument(docPath)
    useRevisionStore.getState().hydrateDocument(docPath, 'Externally updated content', 'Externally updated content')
    expect(useRevisionStore.getState().getDocument(docPath).tracking).toBe(false)
  })

  it('restores empty-file snapshot and saved-baseline revisions across restart (C2)', () => {
    // Empty file initial snapshot ('')
    useRevisionStore.getState().setTracking(docPath, true, '')
    useRevisionStore.getState().syncPersistedRevision(docPath, 'New text', '')
    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().hydrateDocument(docPath, 'New text', 'New text')
    expect(useRevisionStore.getState().getDocument(docPath).tracking).toBe(true)
    expect(useRevisionStore.getState().getDocument(docPath).snapshotContent).toBe('')

    // Saved baseline with override
    useRevisionStore.getState().clearDocument(docPath)
    useRevisionStore.getState().setTracking(docPath, true, 'Base A')
    useRevisionStore.getState().setBaselineSource(docPath, 'saved')
    useRevisionStore.getState().syncPersistedRevision(docPath, 'Edited B', 'Base A')
    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().hydrateDocument(docPath, 'Edited B', 'Edited B')
    expect(useRevisionStore.getState().getDocument(docPath).tracking).toBe(true)
  })

  it('preserves CRLF in applyAcceptHunk and clears persistence once all CRLF hunks are accepted (C3)', () => {
    const base = 'line1\r\nline2\r\n'
    const cur = 'line1\r\nline2-edited\r\n'
    const hunks = buildDiffHunks(base, cur)
    expect(hunks).toHaveLength(1)
    const accepted = applyAcceptHunk(base, hunks[0])
    expect(accepted).toBe(cur)

    useRevisionStore.getState().setTracking(docPath, true, base)
    useRevisionStore.getState().syncPersistedRevision(docPath, cur, base)
    useRevisionStore.getState().acceptHunk(docPath, hunks[0], base)
    useRevisionStore.getState().syncPersistedRevision(docPath, cur, base)

    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().hydrateDocument(docPath, cur, cur)
    expect(useRevisionStore.getState().getDocument(docPath).tracking).toBe(false)
  })
})

describe('App language switching (zh-CN / en)', () => {
  it('switches UI text cleanly between Chinese default and English', async () => {
    const { useSettingsStore } = await import('../../src/renderer/src/stores/settingsStore')
    const { TitleBar } = await import('../../src/renderer/src/components/layout/TitleBar')
    const { StatusBar } = await import('../../src/renderer/src/components/layout/StatusBar')

    useSettingsStore.getState().setLanguage('zh-CN')
    const { rerender } = render(
      <>
        <TitleBar chatVisible />
        <StatusBar />
      </>,
    )
    expect(screen.getByTitle('隐藏 AI 面板')).toBeTruthy()
    expect(screen.getByText('未打开文件')).toBeTruthy()

    useSettingsStore.getState().setLanguage('en')
    rerender(
      <>
        <TitleBar chatVisible />
        <StatusBar />
      </>,
    )
    expect(screen.getByTitle('Hide AI panel')).toBeTruthy()
    expect(screen.getByText('No file open')).toBeTruthy()

    useSettingsStore.getState().setLanguage('zh-CN')
  })
})
