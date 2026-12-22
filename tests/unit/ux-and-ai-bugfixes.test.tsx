import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MdOutlinePanel } from '../../src/renderer/src/components/editor/MdOutlinePanel'
import { CompareView } from '../../src/renderer/src/components/editor/CompareView'
import { StatusBar } from '../../src/renderer/src/components/layout/StatusBar'
import { SuggestionChips } from '../../src/renderer/src/components/chat/SuggestionChips'
import { ChatContextBar } from '../../src/renderer/src/components/chat/ChatContextBar'
import { MacFileIcon, MacFolderIcon } from '../../src/renderer/src/components/common/MacFileIcons'
import { FluxTooltipHost } from '../../src/renderer/src/components/common/FluxTooltipHost'
import { DEFAULT_READING_PREFERENCES } from '../../src/renderer/src/stores/settingsStore'
import { useEditorStore } from '../../src/renderer/src/stores/editorStore'
import { useFileStore } from '../../src/renderer/src/stores/fileStore'
import { useLayoutStore } from '../../src/renderer/src/stores/layoutStore'
import { applyHunkToBaseline, buildDiffHunks } from '../../src/shared/revision-diff'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('UX & Editor regression suite (items 1-8)', () => {
  it('sets Markdown 100% baseline to 15px (source 14px) and code default to 14px without +3 offset', () => {
    expect(DEFAULT_READING_PREFERENCES.bodyFontSize).toBe(15)
    expect(DEFAULT_READING_PREFERENCES.codeFontSize).toBe(14)

    const editorPaneSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/components/editor/EditorPane.tsx'),
      'utf8',
    )
    expect(editorPaneSource).not.toContain('fontSize + 3')
    expect(editorPaneSource).toContain('readingPreferences.bodyFontSize - 1')
  })

  it('keeps MdWysiwygEditor strictly inside width: 100% without CSS zoom or 100/contentZoom overflow clipping', () => {
    const wysiwygSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/components/editor/MdWysiwygEditor.tsx'),
      'utf8',
    )
    expect(wysiwygSource).toContain("width: '100%'")
    expect(wysiwygSource).not.toContain('100 / contentZoom')
    expect(wysiwygSource).not.toContain('zoom: contentZoom')
    expect(wysiwygSource).not.toContain('codeFontSize / contentZoom')
  })

  it('renders MdOutlinePanel with heading count, active location highlight, and close button', () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    const md = '# 第一章\n\n## 1.1 细节\n\n### 1.1.1 补充'
    const { rerender } = render(
      <MdOutlinePanel content={md} onPick={onPick} activeId={null} onClose={onClose} />,
    )

    expect(screen.getByText('大纲')).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy()

    const h2Btn = screen.getByRole('button', { name: '1.1 细节' })
    fireEvent.click(h2Btn)
    expect(onPick).toHaveBeenCalledTimes(1)
    const pickedId = onPick.mock.calls[0]![0].id as string

    rerender(
      <MdOutlinePanel content={md} onPick={onPick} activeId={pickedId} onClose={onClose} />,
    )
    const activeBtn = screen.getByRole('button', { name: '1.1 细节' })
    expect(activeBtn.getAttribute('aria-current')).toBe('location')
    // Must not render curved inset boxShadow arc on rounded outline buttons
    expect(activeBtn.style.boxShadow).toBe('')

    fireEvent.click(screen.getByRole('button', { name: '关闭大纲' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('swaps CompareView columns (left current, right baseline) and supports bidirectional write only for local file', () => {
    const onRevertHunk = vi.fn()
    const onApplyToBaseline = vi.fn()
    const baselineText = 'line 1\r\nold right\r\nline 3'
    const currentText = 'line 1\r\nnew left\r\nline 3'

    render(
      <CompareView
        baseline={{
          kind: 'file',
          label: 'other.md',
          filePath: 'F:/notes/other.md',
          content: baselineText,
          loading: false,
          error: null,
        }}
        currentContent={currentText}
        diffLayout="split"
        onlyChanges={false}
        onSelectBaselineKind={vi.fn()}
        onChangeLayout={vi.fn()}
        onToggleOnlyChanges={vi.fn()}
        onRevertHunk={onRevertHunk}
        onApplyToBaseline={onApplyToBaseline}
      />,
    )

    expect(screen.getAllByText('当前文档').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('other.md').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(/左 · 编辑稿/)).toBeNull()
    expect(screen.queryByText(/右 · 基准/)).toBeNull()

    const writeRightBtn = screen.getByRole('button', { name: '→ 写入' })
    fireEvent.click(writeRightBtn)
    expect(onApplyToBaseline).toHaveBeenCalledTimes(1)

    const hunks = buildDiffHunks(baselineText, currentText)
    expect(hunks).toHaveLength(1)
    const updatedBaseline = applyHunkToBaseline(baselineText, hunks[0]!)
    expect(updatedBaseline).toBe('line 1\r\nnew left\r\nline 3')
  })

  it('shows dirty indicator in bottom StatusBar with uniform 12px styling while omitting duplicate top filename in editors', () => {
    useFileStore.setState({
      files: [{ path: 'F:/notes/demo.md', name: 'demo.md', size: 120, lines: 5 }],
      currentFile: 'F:/notes/demo.md',
    })
    useEditorStore.setState({ mode: 'markdown', isDirty: true, content: '# Demo' })

    const { container } = render(<StatusBar />)
    const rootBar = container.firstElementChild as HTMLElement | null
    expect(rootBar?.className).toContain('text-[12px]')
    expect(rootBar?.className).toContain('text-[var(--text-tertiary)]')
    const fileSpan = screen.getByText('demo.md')
    expect(fileSpan.className).not.toContain('text-[var(--text-secondary)]')
    expect(screen.getByText('*')).toBeTruthy()

    const mdEditorSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/components/editor/MarkdownEditor.tsx'),
      'utf8',
    )
    expect(mdEditorSource).not.toContain('currentFileName')
  })

  it('keeps simplified help documentation concise and up to date', () => {
    const helpMd = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/help/help-content.md'),
      'utf8',
    )
    const lineCount = helpMd.split(/\r?\n/).length
    expect(lineCount).toBeLessThan(120)
    expect(helpMd).toContain('预览')
    expect(helpMd).toContain('→ 写入')
    expect(helpMd).toContain('导出为 PDF')
  })

  it('renders macOS Finder-style SVG icons, soft custom tooltips, rounded ChatContextBar, and preview label', () => {
    const { container: iconContainer } = render(
      <div>
        <MacFolderIcon open={false} />
        <MacFolderIcon open={true} />
        <MacFileIcon extension=".md" />
        <MacFileIcon extension=".ts" />
      </div>,
    )
    expect(iconContainer.querySelectorAll('svg.flux-mac-folder-icon')).toHaveLength(2)
    expect(iconContainer.querySelectorAll('svg.flux-mac-file-icon')).toHaveLength(2)

    const mdEditorSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/components/editor/MarkdownEditor.tsx'),
      'utf8',
    )
    expect(mdEditorSource).toContain('预览')
    expect(mdEditorSource).toContain('wysiwygMounted')
    expect(mdEditorSource).toContain('sourceMounted')

    // Custom tooltip replaces native title on hover and restores it on pointerout
    vi.useFakeTimers()
    try {
      render(
        <div>
          <FluxTooltipHost />
          <button type="button" title="自定义提示">悬停目标</button>
        </div>,
      )
      const btn = screen.getByRole('button', { name: '悬停目标' })
      fireEvent.pointerOver(btn)
      expect(btn.getAttribute('title')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(screen.getByRole('tooltip').textContent).toBe('自定义提示')
      fireEvent.pointerOut(btn)
      expect(btn.getAttribute('title')).toBe('自定义提示')
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('collapses AI panel cleanly via setChatVisible(false) without losing valid chatWidth and uses rounded aligned ChatContextBar', () => {
    useLayoutStore.setState({ chatVisible: true, chatWidth: 420 })
    useLayoutStore.getState().setChatVisible(false)
    expect(useLayoutStore.getState().chatVisible).toBe(false)
    expect(useLayoutStore.getState().chatWidth).toBe(420)

    const { container: chipsContainer } = render(<SuggestionChips onSelect={vi.fn()} />)
    const chipBtn = chipsContainer.querySelector('button')
    expect(chipBtn?.style.fontSize).toBe('13px')

    const { container: ctxContainer } = render(
      <ChatContextBar
        systemChars={1000}
        prefaceChars={0}
        userMessageChars={10}
        hasSummary={false}
        isRunning={false}
        history={[]}
      />,
    )
    const barWrap = ctxContainer.querySelector('.chat-context-bar-wrap') as HTMLElement | null
    const bar = ctxContainer.querySelector('.chat-context-bar') as HTMLElement | null
    expect(barWrap?.style.paddingLeft).toBe('8px')
    expect(barWrap?.style.paddingRight).toBe('8px')
    expect(barWrap?.style.background).toBe('transparent')
    expect(bar?.style.fontSize).toBe('12px')
    expect(bar?.style.borderRadius).toBe('10px')

    const themeCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/styles/theme.css'),
      'utf8',
    )
    expect(themeCss).toContain('scrollbar-gutter: stable;')
    expect(themeCss).toContain('.flux-settings-select')
    expect(themeCss).not.toContain('--settings-stroke: #8795a1')
  })
})
