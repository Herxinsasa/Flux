import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEditorStore } from '../../src/renderer/src/stores/editorStore'
import { useFileStore } from '../../src/renderer/src/stores/fileStore'
import { useRevisionStore } from '../../src/renderer/src/stores/revisionStore'
import { applyReadingPreferences, DEFAULT_READING_PREFERENCES } from '../../src/renderer/src/stores/settingsStore'

vi.mock('../../src/renderer/src/components/editor/EditorPane', () => ({
  EditorPane: () => <div data-testid="source-editor" />,
}))
vi.mock('../../src/renderer/src/components/editor/MdWysiwygEditor', () => ({
  MdWysiwygEditor: () => <div data-testid="live-editor" />,
}))
vi.mock('../../src/renderer/src/components/editor/MdOutlinePanel', () => ({
  MdOutlinePanel: () => <div data-testid="outline" />,
}))

import { StatusBar } from '../../src/renderer/src/components/layout/StatusBar'
import { MarkdownEditor } from '../../src/renderer/src/components/editor/MarkdownEditor'
import { MenuBar } from '../../src/renderer/src/components/layout/MenuBar'

const FILE_PATH = 'C:\\notes\\rev-ui.md'

describe('Revision UI, Menu PDF entry & smooth font fallbacks (TC-010, TC-012, TC-013)', () => {
  beforeEach(() => {
    useRevisionStore.getState().resetAll()
    useFileStore.setState({
      currentFile: FILE_PATH,
      files: [{ path: FILE_PATH, name: 'rev-ui.md', size: 120, lines: 4, ext: '.md' }],
    })
    useEditorStore.setState({
      mode: 'markdown',
      content: '第一行\n第二行\n第三行',
      markdownEditSurface: 'wysiwyg',
      activeDocumentPath: 'c:/notes/rev-ui.md',
      documentSessions: {
        'c:/notes/rev-ui.md': {
          filePath: FILE_PATH,
          draft: '第一行\n第二行\n第三行',
          dirty: false,
          mode: 'markdown-read',
          scrollTop: 0,
          scrollRatio: 0,
          snapshot: {
            content: '第一行\n第二行\n第三行',
            encoding: 'utf-8',
            eol: '\n',
            bom: false,
            version: { mtimeMs: 1, size: 120 },
          },
          sampled: false,
          lastActivatedAt: 1,
          editGeneration: 0,
        },
      },
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('auto-hides RevisionSubBar when switch is off or in Compare mode, and preserves pending hunks', () => {
    render(<MarkdownEditor />)
    const trackSwitch = screen.getByRole('switch', { name: '修订' })

    // Initially off -> sub-bar hidden
    expect(screen.queryByRole('toolbar', { name: '修订工具栏' })).toBeNull()

    // Turn ON -> sub-bar shown
    fireEvent.click(trackSwitch)
    expect(screen.getByRole('toolbar', { name: '修订工具栏' })).toBeTruthy()

    // Make an edit -> revision appears
    act(() => {
      useEditorStore.getState().setContent('第一行\n第二行-修改\n第三行')
    })
    expect(screen.getByText('1 / 1')).toBeTruthy()

    // Open markup dropdown -> labels have NO parentheses
    fireEvent.click(screen.getByRole('button', { name: '标记显示' }))
    expect(screen.getByRole('menuitem', { name: '所有标记' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '简单标记' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '无标记' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '无标记' }))
    expect(screen.getByText('1 / 1')).toBeTruthy()

    // Switch to Compare -> revision sub-bar hides, compare bar shows
    fireEvent.click(screen.getByRole('button', { name: '对比' }))
    expect(screen.queryByRole('toolbar', { name: '修订工具栏' })).toBeNull()
    expect(screen.getByRole('toolbar', { name: '对比控制栏' })).toBeTruthy()

    // Back to Edit -> revision sub-bar returns with pending revision intact
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(screen.getByRole('toolbar', { name: '修订工具栏' })).toBeTruthy()
    expect(screen.getByText('1 / 1')).toBeTruthy()

    // Turn OFF -> sub-bar auto-hides
    fireEvent.click(trackSwitch)
    expect(screen.queryByRole('toolbar', { name: '修订工具栏' })).toBeNull()

    // Re-enable -> pending revision STILL intact!
    fireEvent.click(trackSwitch)
    expect(screen.getByText('1 / 1')).toBeTruthy()

    // Accept -> clears revision
    fireEvent.click(screen.getByRole('button', { name: '接受' }))
    expect(screen.getByText('已全部处理')).toBeTruthy()
  })

  it('clears isDirty when rejecting a change restores exact saved disk content', () => {
    render(<MarkdownEditor />)
    fireEvent.click(screen.getByRole('switch', { name: '修订' }))

    act(() => {
      useEditorStore.getState().setContent('第一行\n第二行-临时改动\n第三行')
    })
    expect(useEditorStore.getState().isDirty).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    expect(useEditorStore.getState().content).toBe('第一行\n第二行\n第三行')
    expect(useEditorStore.getState().isDirty).toBe(false)
  })

  it('shows revision count and compare baseline in StatusBar', () => {
    const { rerender } = render(<StatusBar />)
    expect(screen.getByText('Markdown')).toBeTruthy()

    act(() => {
      useRevisionStore.getState().setTracking(FILE_PATH, true, '第一行\n第二行')
      useEditorStore.getState().setContent('第一行\n第二行-已改')
    })
    rerender(<StatusBar />)
    expect(screen.getByText('1 处修订 · Markdown')).toBeTruthy()

    act(() => {
      useRevisionStore.getState().setCompareMode(FILE_PATH, true)
    })
    rerender(<StatusBar />)
    expect(screen.getByText('对比 · 修订快照')).toBeTruthy()
  })

  it('places Export submenu (PDF / HTML / PNG) in the File menu and disables it for non-Markdown modes', () => {
    const { rerender } = render(<MenuBar />)
    fireEvent.click(screen.getByRole('button', { name: '文件' }))
    const exportBtn = screen.getByRole('button', { name: '导出' }) as HTMLButtonElement
    expect(exportBtn.disabled).toBe(false)
    fireEvent.mouseEnter(exportBtn.parentElement!)
    expect(screen.getByRole('button', { name: 'PDF…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'HTML…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '图片 (PNG)…' })).toBeTruthy()

    useEditorStore.setState({ mode: 'text' })
    rerender(<MenuBar />)
    expect((screen.getByRole('button', { name: '导出' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('applies smooth font fallbacks without overwriting user font sizes', () => {
    applyReadingPreferences({ ...DEFAULT_READING_PREFERENCES, bodyFontSize: 19, codeFontSize: 17 })
    expect(document.documentElement.style.getPropertyValue('--font-ui')).toContain('HarmonyOS Sans SC')
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toContain('Geist Mono')
    expect(document.documentElement.style.getPropertyValue('--font-body-size')).toBe('19px')
    expect(document.documentElement.style.getPropertyValue('--font-code-size')).toBe('17px')
  })
})
