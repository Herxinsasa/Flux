import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/renderer/src/components/layout/MenuBar', () => ({
  MenuBar: () => <div data-testid="menubar-stub">文件</div>,
}))

vi.mock('../../src/renderer/src/components/editor/EditorPane', () => ({
  EditorPane: () => <div data-testid="editor-pane-stub" />,
}))

vi.mock('../../src/renderer/src/components/editor/MdWysiwygEditor', () => ({
  MdWysiwygEditor: () => <div data-testid="wysiwyg-stub" />,
}))

vi.mock('../../src/renderer/src/components/editor/MdOutlinePanel', () => ({
  MdOutlinePanel: () => <div data-testid="outline-panel-stub">Outline</div>,
}))

vi.mock('../../src/renderer/src/components/editor/RevisionSubBar', () => ({
  RevisionSubBar: () => null,
}))

vi.mock('../../src/renderer/src/components/editor/CompareView', () => ({
  CompareView: () => null,
}))

vi.mock('../../src/renderer/src/utils/workspaceSync', () => ({
  reportWorkspaceChanged: vi.fn(),
}))

import fs from 'fs'
import path from 'path'
import { TitleBar } from '../../src/renderer/src/components/layout/TitleBar'
import { MarkdownEditor } from '../../src/renderer/src/components/editor/MarkdownEditor'
import { useLayoutStore } from '../../src/renderer/src/stores/layoutStore'
import { useFileStore } from '../../src/renderer/src/stores/fileStore'
import {
  applyReadingPreferences,
  DEFAULT_READING_PREFERENCES,
} from '../../src/renderer/src/stores/settingsStore'

describe('ux polish & bundled Maple Mono (TC-003..TC-006)', () => {
  beforeEach(() => {
    localStorage.clear()
    useLayoutStore.setState({
      sidebarWidth: 240,
      chatWidth: 400,
      outlineWidth: 220,
      sidebarVisible: true,
      chatVisible: false,
      minimalMode: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('places the workspace toggle button to the left of MenuBar in TitleBar (TC-003)', () => {
    render(
      <TitleBar
        onOpenSettings={vi.fn()}
        onOpenSkills={vi.fn()}
        onOpenHelp={vi.fn()}
        onOpenAbout={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleChat={vi.fn()}
        chatVisible={false}
        onToggleReview={vi.fn()}
        reviewVisible={false}
        onToggleWorkspace={vi.fn()}
        workspaceVisible
      />,
    )
    const toggleBtn = screen.getByTitle('隐藏工作区')
    const menuBar = screen.getByTestId('menubar-stub')
    expect(toggleBtn.compareDocumentPosition(menuBar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('reveals the workspace panel cleanly when opening a folder after session auto-hide (TC-004)', async () => {
    useLayoutStore.getState().setSidebarVisibleSession(false)
    expect(useLayoutStore.getState().sidebarVisible).toBe(false)

    const previousElectronAPI = (window as any).electronAPI
    ;(window as any).electronAPI = {
      file: {
        openFolder: vi.fn().mockResolvedValue({
          success: true,
          data: { root: 'F:/demo-folder', files: [] },
        }),
        watchWorkspace: vi.fn().mockResolvedValue({ success: false }),
        stopWorkspaceWatch: vi.fn().mockResolvedValue({ success: true }),
        onWorkspaceChange: vi.fn(() => () => undefined),
        scanWorkspace: vi.fn().mockResolvedValue({ success: false }),
        cancelWorkspaceScan: vi.fn().mockResolvedValue({ success: true }),
        onWorkspaceScan: vi.fn(() => () => undefined),
      },
      window: {
        workspaceChanged: vi.fn().mockResolvedValue({ success: true }),
      },
      recent: {
        record: vi.fn().mockResolvedValue({ success: true }),
      },
      workspace: {
        readSession: vi.fn().mockResolvedValue({ success: true, data: null }),
        session: { list: vi.fn().mockResolvedValue({ success: true, data: [] }) },
      },
    }

    try {
      await useFileStore.getState().openFolder('F:/demo-folder')
      expect(useFileStore.getState().workspaceRoot).toBe('F:/demo-folder')
      expect(useLayoutStore.getState().sidebarVisible).toBe(true)
    } finally {
      ;(window as any).electronAPI = previousElectronAPI
    }
  })

  it('resizes Markdown outline by dragging and auto-hides when dragged past the left threshold (TC-005)', () => {
    if (!HTMLElement.prototype.setPointerCapture) {
      HTMLElement.prototype.setPointerCapture = vi.fn()
    }
    if (!HTMLElement.prototype.releasePointerCapture) {
      HTMLElement.prototype.releasePointerCapture = vi.fn()
    }

    render(<MarkdownEditor />)
    fireEvent.click(screen.getByRole('button', { name: '大纲' }))
    expect(screen.getByTestId('outline-panel-stub')).toBeTruthy()

    const handle = screen.getByRole('separator', { name: '调整面板宽度' })
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 220 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 280 })
    expect(useLayoutStore.getState().outlineWidth).toBe(280)

    // Drag sharply left below collapse threshold (280 + (40 - 220) = 100 < 110)
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 40 })
    const widthAfterCollapse = useLayoutStore.getState().outlineWidth
    expect(screen.queryByTestId('outline-panel-stub')).toBeNull()
    expect(widthAfterCollapse).toBeGreaterThanOrEqual(160)

    // Subsequent right movement before pointerup after unmount must not mutate outlineWidth
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 350 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 350 })
    expect(useLayoutStore.getState().outlineWidth).toBe(widthAfterCollapse)
  })

  it('uses bundled Inter + HarmonyOS Sans SC + Geist Mono defaults and quotes multi-word font tokens (TC-006)', () => {
    expect(DEFAULT_READING_PREFERENCES.uiFontFamily).toBe('Inter')
    expect(DEFAULT_READING_PREFERENCES.monoFontFamily).toBe('Geist Mono')
    applyReadingPreferences(DEFAULT_READING_PREFERENCES)
    expect(document.documentElement.style.getPropertyValue('--font-mono').startsWith("'Geist Mono',")).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--font-ui')).toContain('HarmonyOS Sans SC')
    expect(document.documentElement.style.getPropertyValue('--font-body-size')).toBe('15px')

    const themeCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/styles/theme.css'),
      'utf8',
    )
    expect(themeCss).toContain(".editor-pane-container[data-editor-mode='json'] .cm-editor .cm-scroller")
    expect(themeCss).toContain(
      ".editor-pane-container[data-editor-mode='text']:not([data-file-ext='txt']):not([data-file-ext='']) .cm-editor .cm-scroller",
    )
    expect(themeCss).toContain(".editor-pane-container[data-editor-mode='text'] .cm-editor .cm-scroller")
    expect(themeCss).toContain(".editor-pane-container[data-editor-mode='markdown'] .cm-editor .cm-scroller")
    expect(themeCss).toContain('font-size: calc(var(--font-body-size) - 1px);')
  })
})
