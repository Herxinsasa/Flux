import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CompareView } from '../../src/renderer/src/components/editor/CompareView'
import { WorkspaceTreePanel } from '../../src/renderer/src/components/common/WorkspaceTreePanel'
import { useEditorStore } from '../../src/renderer/src/stores/editorStore'
import { useRevisionStore } from '../../src/renderer/src/stores/revisionStore'

const { openNewWindow } = vi.hoisted(() => ({ openNewWindow: vi.fn() }))
vi.mock('../../src/renderer/src/utils/windowActions', () => ({ openNewWindow }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useRevisionStore.getState().resetAll()
})

import { isDiffTooLarge, MAX_DIFF_LINES_TOTAL } from '../../src/shared/revision-diff'

describe('CompareView & WorkspaceTree compare trigger (TC-011)', () => {
  it('guards against oversized diffs above MAX_DIFF_LINES_TOTAL', () => {
    const big = new Array(Math.ceil(MAX_DIFF_LINES_TOTAL / 2) + 5).fill('line').join('\n')
    expect(isDiffTooLarge(big, big)).toBe(true)

    render(
      <CompareView
        baseline={{
          kind: 'saved',
          label: '大文件',
          filePath: null,
          content: big,
          loading: false,
          error: null,
        }}
        currentContent={big}
        diffLayout="split"
        onlyChanges={false}
        onSelectBaselineKind={vi.fn()}
        onChangeLayout={vi.fn()}
        onToggleOnlyChanges={vi.fn()}
        onRevertHunk={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert').textContent).toContain('超过对比保护上限')
  })
  it('displays vs wording (no → arrow), split headers, and labelled ← 还原 button', () => {
    const onRevertHunk = vi.fn()
    const onChangeLayout = vi.fn()
    const onToggleOnlyChanges = vi.fn()

    render(
      <CompareView
        baseline={{
          kind: 'snapshot',
          label: '修订快照',
          filePath: null,
          content: '第一行\n旧内容\n第三行',
          loading: false,
          error: null,
        }}
        currentContent={'第一行\n新内容\n第三行'}
        diffLayout="split"
        onlyChanges={false}
        onSelectBaselineKind={vi.fn()}
        onChangeLayout={onChangeLayout}
        onToggleOnlyChanges={onToggleOnlyChanges}
        onRevertHunk={onRevertHunk}
      />,
    )

    expect(screen.getByText('vs')).toBeTruthy()
    expect(screen.queryByText('→')).toBeNull()
    expect(screen.getAllByText('当前文档').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('修订快照').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(/左 · 编辑稿/)).toBeNull()
    expect(screen.queryByText(/右 · 基准/)).toBeNull()
    expect(screen.queryByRole('button', { name: '→ 写入' })).toBeNull()

    const revertBtn = screen.getByRole('button', { name: '← 还原' })
    fireEvent.click(revertBtn)
    expect(onRevertHunk).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '单栏' }))
    expect(onChangeLayout).toHaveBeenCalledWith('unified')

    fireEvent.click(screen.getByRole('button', { name: '仅看改动' }))
    expect(onToggleOnlyChanges).toHaveBeenCalledTimes(1)
  })

  it('shows empty state for identical documents and readable error state for invalid baseline', () => {
    const { rerender } = render(
      <CompareView
        baseline={{
          kind: 'saved',
          label: '已保存版本',
          filePath: null,
          content: '一致内容',
          loading: false,
          error: null,
        }}
        currentContent="一致内容"
        diffLayout="split"
        onlyChanges={false}
        onSelectBaselineKind={vi.fn()}
        onChangeLayout={vi.fn()}
        onToggleOnlyChanges={vi.fn()}
        onRevertHunk={vi.fn()}
      />,
    )
    expect(screen.getByText('与「已保存版本」相比没有差异')).toBeTruthy()

    rerender(
      <CompareView
        baseline={{
          kind: 'file',
          label: 'missing.md',
          filePath: '/notes/missing.md',
          content: null,
          loading: false,
          error: '基准文件不存在或无权限读取',
        }}
        currentContent="正文"
        diffLayout="split"
        onlyChanges={false}
        onSelectBaselineKind={vi.fn()}
        onChangeLayout={vi.fn()}
        onToggleOnlyChanges={vi.fn()}
        onRevertHunk={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert').textContent).toContain('基准文件不存在或无权限读取')
  })

  it('triggers compare mode from WorkspaceTreePanel hover button or context menu', async () => {
    useEditorStore.setState({ mode: 'markdown' })
    const readText = vi.fn().mockResolvedValue({
      success: true,
      data: { content: '# Old Version' },
    })
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { file: { readText } },
    })

    render(
      <WorkspaceTreePanel
        workspaceRoot="/notes"
        workspaceFiles={[
          { path: '/notes/current.md', relativePath: 'current.md' },
          { path: '/notes/other.md', relativePath: 'other.md' },
        ]}
        scanVersion={1}
        scanStatus="complete"
        scanError={null}
        currentFile="/notes/current.md"
        onOpenFile={vi.fn()}
      />,
    )

    fireEvent.contextMenu(screen.getByText('other.md'), { clientX: 10, clientY: 20 })
    fireEvent.click(screen.getByText('与当前文档对比'))
    await vi.waitFor(() => {
      const doc = useRevisionStore.getState().getDocument('/notes/current.md')
      expect(doc.compareMode).toBe(true)
      expect(doc.compareBaseline.content).toBe('# Old Version')
    })
  })
})
