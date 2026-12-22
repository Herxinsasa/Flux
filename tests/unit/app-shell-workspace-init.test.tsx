import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => ({
  initialize: null as ((payload: any) => void) | null,
  reserved: null as ((credential: any) => void) | null,
  openFile: null as ((filePath: string) => void) | null,
}))

vi.mock('../../src/renderer/src/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: any) => children,
}))
vi.mock('../../src/renderer/src/components/layout/TitleBar', () => ({ TitleBar: () => null }))
vi.mock('../../src/renderer/src/components/layout/Sidebar', () => ({ Sidebar: () => null }))
vi.mock('../../src/renderer/src/components/layout/StatusBar', () => ({ StatusBar: () => null }))
vi.mock('../../src/renderer/src/components/layout/VerticalResizeHandle', () => ({
  VerticalResizeHandle: () => null,
}))
vi.mock('../../src/renderer/src/components/common/FluxToast', () => ({ FluxToast: () => null }))
vi.mock('../../src/renderer/src/components/common/DropZone', () => ({ DropZone: () => null }))
vi.mock('../../src/renderer/src/components/FileImporter', () => ({
  FileImporter: ({ children }: any) => children,
}))
vi.mock('../../src/renderer/src/components/chat/ChatPanel', () => ({ ChatPanel: () => null }))
vi.mock('../../src/renderer/src/components/settings/SettingsView', () => ({
  SettingsView: () => null,
}))
vi.mock('../../src/renderer/src/components/skill/SkillPanel', () => ({ SkillPanel: () => null }))
vi.mock('../../src/renderer/src/components/help/HelpView', () => ({ HelpView: () => null }))
vi.mock('../../src/renderer/src/components/help/AboutDialog', () => ({ AboutDialog: () => null }))
vi.mock('../../src/renderer/src/components/review/ReviewPanel', () => ({ ReviewPanel: () => null }))
vi.mock('../../src/renderer/src/components/common/RecoveryBar', () => ({ RecoveryBar: () => null }))
vi.mock('../../src/renderer/src/components/common/UnsavedChangesDialog', () => ({
  UnsavedChangesDialog: () => null,
}))
vi.mock('../../src/renderer/src/registry/EditorRouter', () => ({ EditorRouter: () => null }))
vi.mock('../../src/renderer/src/hooks/useFileImport', () => ({
  useFileImport: () => ({ importFiles: vi.fn() }),
}))
vi.mock('../../src/renderer/src/hooks/useProvider', () => ({
  useProvider: () => ({ load: vi.fn() }),
}))
vi.mock('../../src/renderer/src/hooks/useShortcuts', () => ({ useShortcuts: vi.fn() }))
vi.mock('../../src/renderer/src/hooks/useBackupScheduler', () => ({
  useBackupScheduler: () => null,
}))
vi.mock('../../src/renderer/src/utils/editorDraftBuffer', () => ({
  flushPendingEditorDraft: vi.fn(),
}))

import { AppShell } from '../../src/renderer/src/components/layout/AppShell'
import { useLayoutStore } from '../../src/renderer/src/stores/layoutStore'
import { useFileStore } from '../../src/renderer/src/stores/fileStore'

describe('AppShell workspace initialization & single-file session visibility (AC-001.2 / AC-001.3)', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('flux-layout-v1', JSON.stringify({ sidebarVisible: true }))
    useLayoutStore.setState({ sidebarVisible: true, minimalMode: false })
    useFileStore.setState({ workspaceRoot: null, files: [], currentFile: null })
    handlers.initialize = null
    handlers.reserved = null
    handlers.openFile = null
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('keeps workspace visible when window:initialize carries workspaceRoot and document:open-reserved fires before openFolder resolves', async () => {
    let resolveFolder!: () => void
    const openFolderMock = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFolder = resolve
        }),
    )
    const openFileMock = vi.fn().mockResolvedValue(undefined)
    useFileStore.setState({
      openFolder: openFolderMock as any,
      openFile: openFileMock as any,
      openFileFromLaunch: vi.fn().mockResolvedValue(undefined) as any,
    })

    const unsubscribe = () => undefined
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        app: {
          getVersion: vi.fn().mockResolvedValue({ success: true, data: { version: '2.0.3' } }),
          onOpenFile: (cb: any) => {
            handlers.openFile = cb
            return unsubscribe
          },
          onCoordinatedClose: () => unsubscribe,
          onCloseCancelled: () => unsubscribe,
          closeResult: vi.fn(),
        },
        window: {
          ready: vi.fn().mockResolvedValue({ success: true }),
          onInitialize: (cb: any) => {
            handlers.initialize = cb
            return unsubscribe
          },
          onWorkspaceQuery: () => unsubscribe,
        },
        appearance: {
          onChanged: () => unsubscribe,
        },
        document: {
          onOpenReserved: (cb: any) => {
            handlers.reserved = cb
            return unsubscribe
          },
        },
      },
    })

    render(<AppShell />)
    await waitFor(() => expect(handlers.initialize).not.toBeNull())

    // Simulate inherited workspace + immediate reserved file open while openFolder is still pending
    handlers.initialize!({ workspaceRoot: 'F:/my-project', theme: 'dark', readingPreferences: {} })
    handlers.reserved!({ filePath: 'F:/my-project/README.md', reservationId: 'res-1' })

    expect(useLayoutStore.getState().sidebarVisible).toBe(true)
    expect(openFileMock).toHaveBeenCalledWith('F:/my-project/README.md', {
      filePath: 'F:/my-project/README.md',
      reservationId: 'res-1',
    })

    resolveFolder()
    await waitFor(() => expect(openFolderMock).toHaveBeenCalledWith('F:/my-project', true))
    expect(useLayoutStore.getState().sidebarVisible).toBe(true)

    // Standalone single-file window hides sidebar in session without erasing persisted folder preference
    handlers.initialize!({ workspaceRoot: null, theme: 'dark', readingPreferences: {} })
    handlers.reserved!({ filePath: 'F:/notes.txt', reservationId: 'res-2' })
    expect(useLayoutStore.getState().sidebarVisible).toBe(false)
    expect(JSON.parse(localStorage.getItem('flux-layout-v1') ?? '{}').sidebarVisible).toBe(true)
  })
})
