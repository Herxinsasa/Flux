import { useState, useCallback, useEffect, useRef, lazy, Suspense, startTransition } from 'react'
import { ErrorBoundary } from '../ErrorBoundary'
import { TitleBar } from './TitleBar'
import { Sidebar } from './Sidebar'
import { StatusBar } from './StatusBar'
import { VerticalResizeHandle } from './VerticalResizeHandle'
import { FluxToast, type FluxToastState } from '../common/FluxToast'
import { FluxTooltipHost } from '../common/FluxTooltipHost'
import { useLayoutStore } from '../../stores/layoutStore'
const EditorRouter = lazy(() =>
  import('../../registry/EditorRouter').then((m) => ({ default: m.EditorRouter })),
)
import { DropZone } from '../common/DropZone'
import { FileImporter } from '../FileImporter'
const ChatPanel = lazy(() => import('../chat/ChatPanel').then((m) => ({ default: m.ChatPanel })))
const SettingsView = lazy(() => import('../settings/SettingsView').then((m) => ({ default: m.SettingsView })))
const SkillPanel = lazy(() => import('../skill/SkillPanel').then((m) => ({ default: m.SkillPanel })))
const HelpView = lazy(() => import('../help/HelpView').then((m) => ({ default: m.HelpView })))
const AboutDialog = lazy(() => import('../help/AboutDialog').then((m) => ({ default: m.AboutDialog })))
import { useFileStore } from '../../stores/fileStore'
import { useFileImport } from '../../hooks/useFileImport'
import { useProvider } from '../../hooks/useProvider'
import { useShortcuts } from '../../hooks/useShortcuts'
import { useSettingsStore } from '../../stores/settingsStore'
import { normalizeDocumentPath, useEditorStore } from '../../stores/editorStore'
import { useReviewStore } from '../../stores/reviewStore'
const ReviewPanel = lazy(() => import('../review/ReviewPanel').then((m) => ({ default: m.ReviewPanel })))
import { useBackupScheduler } from '../../hooks/useBackupScheduler'
import { RecoveryBar } from '../common/RecoveryBar'
import { UnsavedChangesDialog } from '../common/UnsavedChangesDialog'
import {
  confirmUnsavedDocument,
  listDirtyDocumentPaths,
  registerUnsavedPrompt,
  type UnsavedDecision,
} from '../../utils/unsavedChangesGuard'
import { saveDocument } from '../../utils/documentSave'
import { getWorkspaceRevision } from '../../utils/workspaceSync'
import { setDocumentOperationsFrozen, waitForDocumentOperations } from '../../utils/documentOperations'
import { flushPendingEditorDraft } from '../../utils/editorDraftBuffer'

type OverlayView = 'none' | 'settings' | 'skills' | 'help'

const CHAT_COLLAPSE_THRESHOLD_PX = 150

export function AppShell() {
  const backupWarning = useBackupScheduler()
  const files = useFileStore((s) => s.files)
  const hasFiles = files.length > 0
  const { importFiles } = useFileImport()
  const { load: loadSettings } = useProvider()
  const [globalToast, setGlobalToast] = useState<FluxToastState | null>(null)

  useEffect(() => {
    if (backupWarning) setGlobalToast({ message: backupWarning, variant: 'error' })
  }, [backupWarning])
  const [overlay, setOverlay] = useState<OverlayView>('none')
  const [aboutOpen, setAboutOpen] = useState(false)
  const [appVersion, setAppVersion] = useState('1.0.0')
  const [unsavedPrompt, setUnsavedPrompt] = useState<{
    filePath: string
    resolve: (decision: UnsavedDecision) => void
  } | null>(null)
  const promptActiveRef = useRef(false)
  const pendingPromptRef = useRef<((decision: UnsavedDecision) => void) | null>(null)
  const closeRequestRef = useRef<string | null>(null)
  const cancelledCloseRequests = useRef(new Set<string>())
  const [unsavedSaving, setUnsavedSaving] = useState(false)

  const sidebarWidth = useLayoutStore((s) => s.sidebarWidth)
  const chatWidth = useLayoutStore((s) => s.chatWidth)
  const sidebarVisible = useLayoutStore((s) => s.sidebarVisible)
  const chatVisible = useLayoutStore((s) => s.chatVisible)
  const minimalMode = useLayoutStore((s) => s.minimalMode)
  const setSidebarWidth = useLayoutStore((s) => s.setSidebarWidth)
  const setChatWidth = useLayoutStore((s) => s.setChatWidth)
  const setChatVisible = useLayoutStore((s) => s.setChatVisible)
  const sidebarDragStart = useRef(sidebarWidth)
  const chatDragStart = useRef(chatWidth)
  const chatCollapsedInDragRef = useRef(false)
  const pendingWorkspaceInitRef = useRef(false)
  const [sidebarResizing, setSidebarResizing] = useState(false)
  const [chatResizing, setChatResizing] = useState(false)
  const [idleWarm, setIdleWarm] = useState(false)
  const toggleTheme = useSettingsStore((s) => s.toggleTheme)
  const toggleChat = useLayoutStore((s) => s.toggleChat)
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar)
  const currentFile = useFileStore((s) => s.currentFile)
  const editorContent = useEditorStore((s) => s.content)
  const activeDocumentPath = useEditorStore((s) => s.activeDocumentPath)
  const isDirty = useEditorStore((s) => s.isDirty)
  const editorHydrationEpoch = useEditorStore((s) => s.editorHydrationEpoch)

  useEffect(() => {
    const fileName = currentFile ? currentFile.split(/[/\\]/).pop() : null
    if (fileName) {
      document.title = isDirty ? `● ${fileName}` : fileName
    } else {
      document.title = 'Flux'
    }
  }, [currentFile, isDirty])
  const reviewOpen = useReviewStore((s) => s.panelOpen)
  const reviewWidth = useReviewStore((s) => s.panelWidth)
  const reviewCount = useReviewStore((s) => {
    if (!currentFile) return 0
    const document = s.documents[normalizeDocumentPath(currentFile)]
    return document?.sidecar.comments.filter((comment) => comment.status === 'open').length ?? 0
  })
  const setReviewWidth = useReviewStore((s) => s.setPanelWidth)
  const reviewDragStart = useRef(reviewWidth)

  const isOpeningFileLaunch =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('openingFile') === '1'
  const [openingInitialFile, setOpeningInitialFile] = useState(isOpeningFileLaunch)
  const initialDocSignaledRef = useRef(false)
  const signalInitialDocReady = useCallback(() => {
    if (initialDocSignaledRef.current) return
    initialDocSignaledRef.current = true
    setOpeningInitialFile(false)
    window.requestAnimationFrame(() => {
      window.electronAPI?.window?.initialDocumentReady?.()
    })
  }, [])

  useEffect(() => {
    if (isOpeningFileLaunch) {
      void import('../../registry/EditorRouter')
      void import('../editor/MarkdownEditor')
      const timer = window.setTimeout(signalInitialDocReady, 1200)
      return () => window.clearTimeout(timer)
    }
    let frame2 = 0
    const frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(() => {
        signalInitialDocReady()
      })
    })
    return () => {
      window.cancelAnimationFrame(frame1)
      if (frame2) window.cancelAnimationFrame(frame2)
    }
  }, [isOpeningFileLaunch, signalInitialDocReady])

  useEffect(() => window.electronAPI.app.onOpenFile((filePath, anchor) => {
    // 双击文档启动：无工作区时默认隐藏工作区；已有或正在初始化工作区时保留工作区并加入当前工作集。
    if (!useFileStore.getState().workspaceRoot && !pendingWorkspaceInitRef.current) {
      useLayoutStore.getState().setSidebarVisibleSession(false)
    }
    if (anchor) {
      useEditorStore.getState().setPendingNavigationAnchor(filePath, anchor)
    }
    void useFileStore.getState().openFileFromLaunch(filePath).finally(() => {
      if (isOpeningFileLaunch) signalInitialDocReady()
    })
  }), [isOpeningFileLaunch, signalInitialDocReady])

  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const warm = () => {
      setIdleWarm(true)
      void import('../../registry/EditorRouter')
      void import('../chat/ChatPanel')
    }
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(warm, { timeout: 1200 })
      return () => win.cancelIdleCallback?.(id)
    }
    const timer = window.setTimeout(warm, 400)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => registerUnsavedPrompt((filePath) => new Promise((resolve) => {
    if (promptActiveRef.current) {
      resolve('cancel')
      return
    }
    promptActiveRef.current = true
    pendingPromptRef.current = resolve
    setUnsavedPrompt({ filePath, resolve })
  })), [])

  const resolveUnsavedPrompt = useCallback((decision: UnsavedDecision) => {
    const pending = unsavedPrompt
    if (!pending) return
    promptActiveRef.current = false
    pendingPromptRef.current = null
    setUnsavedSaving(false)
    setUnsavedPrompt(null)
    pending.resolve(decision)
  }, [unsavedPrompt])

  const saveUnsavedDocument = useCallback(async () => {
    if (!unsavedPrompt || unsavedSaving) return
    setUnsavedSaving(true)
    const saved = await saveDocument(unsavedPrompt.filePath)
    if (saved) resolveUnsavedPrompt('saved')
    else setUnsavedSaving(false)
  }, [resolveUnsavedPrompt, unsavedPrompt, unsavedSaving])

  useEffect(() => {
    let barrier: HTMLDivElement | null = null
    let checking: string | null = null
    const events = ['keydown', 'beforeinput', 'paste', 'cut', 'drop']
    const stopInput = (event: Event) => {
      if (promptActiveRef.current && event instanceof KeyboardEvent && ['Escape', 'Enter', 'Tab'].includes(event.key)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const freeze = () => {
      if (barrier) return
      setDocumentOperationsFrozen(true)
      barrier = document.createElement('div')
      Object.assign(barrier.style, { position: 'fixed', inset: '0', zIndex: '9997' })
      document.body.appendChild(barrier)
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      flushPendingEditorDraft()
      for (const name of events) window.addEventListener(name, stopInput, true)
    }
    const unfreeze = () => {
      barrier?.remove()
      barrier = null
      setDocumentOperationsFrozen(false)
      for (const name of events) window.removeEventListener(name, stopInput, true)
    }
    const onInitialize = window.electronAPI.window.onInitialize((payload) => {
      useSettingsStore.getState().applyAppearance(payload)
      if (payload.workspaceRoot) {
        pendingWorkspaceInitRef.current = true
        useLayoutStore.getState().restorePersistedSidebarVisible()
        void useFileStore.getState().openFolder(payload.workspaceRoot, true).finally(() => {
          pendingWorkspaceInitRef.current = false
        })
      } else {
        pendingWorkspaceInitRef.current = false
        useLayoutStore.getState().setSidebarVisibleSession(false)
      }
    })
    const onAppearance = window.electronAPI.appearance.onChanged((snapshot) => useSettingsStore.getState().applyAppearance(snapshot))
    const onReserved = window.electronAPI.document.onOpenReserved((credential) => {
      if (!useFileStore.getState().workspaceRoot && !pendingWorkspaceInitRef.current) {
        useLayoutStore.getState().setSidebarVisibleSession(false)
      }
      if (credential.anchor) {
        useEditorStore.getState().setPendingNavigationAnchor(credential.filePath, credential.anchor)
      }
      void useFileStore.getState().openFile(credential.filePath, credential).finally(() => {
        if (isOpeningFileLaunch) signalInitialDocReady()
      })
    })
    const onQuery = window.electronAPI.window.onWorkspaceQuery(({ requestId }) => {
      void window.electronAPI.window.workspaceSnapshot(requestId, useFileStore.getState().workspaceRoot, getWorkspaceRevision())
    })
    const onCancelled = window.electronAPI.app.onCloseCancelled(({ requestId }) => {
      cancelledCloseRequests.current.add(requestId)
      if (closeRequestRef.current === requestId) {
        closeRequestRef.current = null
        checking = null
        pendingPromptRef.current?.('cancel')
        pendingPromptRef.current = null
        promptActiveRef.current = false
        setUnsavedPrompt(null)
        unfreeze()
      }
    })
    const onClose = window.electronAPI.app.onCoordinatedClose((request) => {
      if (cancelledCloseRequests.current.has(request.requestId)) return
      if (closeRequestRef.current && closeRequestRef.current !== request.requestId) return
      closeRequestRef.current = request.requestId
      freeze()
      if (request.phase === 'freeze') {
        void waitForDocumentOperations().then(() => window.setTimeout(() => {
          if (closeRequestRef.current === request.requestId) {
            flushPendingEditorDraft()
            window.electronAPI.app.closeResult({ requestId: request.requestId, result: 'frozen' })
          }
        }, 0))
        return
      }
      if (checking === request.requestId) return
      checking = request.requestId
      void (async () => {
        try {
          await waitForDocumentOperations()
          if (closeRequestRef.current !== request.requestId) return
          flushPendingEditorDraft()
          for (const filePath of listDirtyDocumentPaths()) {
            if (!(await confirmUnsavedDocument(filePath))) {
              window.electronAPI.app.closeResult({ requestId: request.requestId, result: 'cancelled' })
              return
            }
          }
          if (closeRequestRef.current === request.requestId) window.electronAPI.app.closeResult({ requestId: request.requestId, result: 'approved' })
        } catch {
          window.electronAPI.app.closeResult({ requestId: request.requestId, result: 'failed' })
        }
      })()
    })
    void window.electronAPI.window.ready().then((response) => {
      if (!response.success) window.alert(response.error ?? '窗口初始化失败，请重新打开窗口')
    }).catch((error) => window.alert(error instanceof Error ? error.message : '窗口初始化失败，请重新打开窗口'))
    return () => { onInitialize(); onAppearance(); onReserved(); onQuery(); onCancelled(); onClose(); unfreeze() }
  }, [])

  useEffect(() => {
    if (!currentFile || activeDocumentPath !== normalizeDocumentPath(currentFile)) return
    void useReviewStore.getState().loadDocument(currentFile, editorContent)
  }, [activeDocumentPath, currentFile, editorHydrationEpoch])

  const handleToggleReview = useCallback(() => {
    const opening = !useReviewStore.getState().panelOpen
    if (opening && useLayoutStore.getState().chatVisible) toggleChat()
    useReviewStore.getState().togglePanel()
  }, [toggleChat])

  const handleToggleChat = useCallback(() => {
    if (!useLayoutStore.getState().chatVisible && useReviewStore.getState().panelOpen) useReviewStore.getState().closePanel()
    toggleChat()
  }, [toggleChat])

  // Register global keyboard shortcuts
  useShortcuts()

  useEffect(() => {
    void (async () => {
      const res = await window.electronAPI.app.getVersion()
      if (res?.success && res.data?.version) {
        setAppVersion(res.data.version)
      }
    })()
  }, [])

  // Load settings configuration from main process on startup
  useEffect(() => {
    loadSettings()
  }, [loadSettings])

  const handleFilesDrop = useCallback(
    async (paths: string[]) => {
      await importFiles(paths)
    },
    [importFiles],
  )

  const handleNavigateToSettings = useCallback(() => {
    startTransition(() => setOverlay('settings'))
  }, [])

  const handleNavigateToSkills = useCallback(() => {
    startTransition(() => setOverlay('skills'))
  }, [])

  const handleNavigateToHelp = useCallback(() => {
    startTransition(() => setOverlay('help'))
  }, [])

  const handleOpenAbout = useCallback(() => {
    setAboutOpen(true)
  }, [])

  const handleBack = useCallback(() => {
    startTransition(() => setOverlay('none'))
  }, [])

  const handleToggleTheme = useCallback(() => {
    toggleTheme()
  }, [toggleTheme])

  const unsavedDialog = (
    <UnsavedChangesDialog
      visible={!!unsavedPrompt}
      fileName={unsavedPrompt?.filePath.split(/[/\\]/).pop()}
      onSave={() => void saveUnsavedDocument()}
      onDiscard={() => resolveUnsavedPrompt('discard')}
      onCancel={() => resolveUnsavedPrompt('cancel')}
      isLoading={unsavedSaving}
    />
  )

  // Settings overlay mode — replace the full view
  if (overlay === 'settings') {
    return (
      <>
        <div className="flex flex-col h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] font-[var(--font-ui)]">
          <Suspense fallback={null}>
            <SettingsView onBack={handleBack} />
          </Suspense>
        </div>
        <FluxToast toast={globalToast} onDismiss={() => setGlobalToast(null)} />
        <FluxTooltipHost />
        {unsavedDialog}
      </>
    )
  }

  // Skills overlay mode
  if (overlay === 'skills') {
    return (
      <>
        <div className="flex flex-col h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] font-[var(--font-ui)]">
          <Suspense fallback={null}>
            <SkillPanel onBack={handleBack} />
          </Suspense>
        </div>
        <FluxToast toast={globalToast} onDismiss={() => setGlobalToast(null)} />
        <FluxTooltipHost />
        {unsavedDialog}
      </>
    )
  }

  // Help overlay mode
  if (overlay === 'help') {
    return (
      <>
        <div className="flex flex-col h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] font-[var(--font-ui)]">
          <Suspense fallback={null}>
            <HelpView onBack={handleBack} />
          </Suspense>
        </div>
        <FluxToast toast={globalToast} onDismiss={() => setGlobalToast(null)} />
        <FluxTooltipHost />
        {unsavedDialog}
      </>
    )
  }

  return (
    <>
      <FileImporter onFilesDrop={handleFilesDrop}>
        <div className="flex flex-col h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] font-[var(--font-ui)]">
          <TitleBar
            onOpenSettings={handleNavigateToSettings}
            onOpenSkills={handleNavigateToSkills}
            onOpenHelp={handleNavigateToHelp}
            onOpenAbout={handleOpenAbout}
            onToggleTheme={handleToggleTheme}
            onToggleWorkspace={toggleSidebar}
            workspaceVisible={sidebarVisible && !minimalMode}
            onToggleChat={handleToggleChat}
            chatVisible={chatVisible && !minimalMode}
            onToggleReview={handleToggleReview}
            reviewVisible={reviewOpen && !minimalMode}
            reviewCount={reviewCount}
          />

          {/* 三栏可拖拽；中间 flex:1 全屏/最大化时由中间吃掉增量，两侧保持当前像素宽度 */}
          <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
            <div
              className="shrink-0 flex flex-col min-h-0 border-r border-[var(--border-subtle)] overflow-hidden"
              style={{
                width: minimalMode || !sidebarVisible ? 0 : sidebarWidth,
                transition: sidebarResizing ? 'none' : 'width 160ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <ErrorBoundary panelName="Sidebar">
                <Sidebar
                  onNavigateToSettings={handleNavigateToSettings}
                  onNavigateToSkills={handleNavigateToSkills}
                />
              </ErrorBoundary>
            </div>

            {!minimalMode && sidebarVisible && <VerticalResizeHandle
              onResizeStart={() => {
                setSidebarResizing(true)
                sidebarDragStart.current = useLayoutStore.getState().sidebarWidth
              }}
              onResize={(dx) => setSidebarWidth(sidebarDragStart.current + dx)}
              onResizeEnd={() => setSidebarResizing(false)}
            />}

            <main className="flex-1 min-w-[200px] flex flex-col min-h-0 overflow-hidden border-r border-[var(--border-subtle)]">
              <RecoveryBar sourcePath={currentFile} />
              <ErrorBoundary panelName="Editor">
                {hasFiles && currentFile ? (
                  <Suspense fallback={null}>
                    <EditorRouter />
                  </Suspense>
                ) : openingInitialFile ? (
                  <div className="flex-1 min-h-0 bg-[var(--bg-viewer)]" aria-busy="true" />
                ) : (
                  <DropZone />
                )}
              </ErrorBoundary>
            </main>

            {!minimalMode && (reviewOpen || chatVisible) && <VerticalResizeHandle
              onResizeStart={() => {
                chatCollapsedInDragRef.current = false
                setChatResizing(true)
                if (reviewOpen) reviewDragStart.current = useReviewStore.getState().panelWidth
                else chatDragStart.current = useLayoutStore.getState().chatWidth
              }}
              /* 分隔条在聊天栏左侧：向左拖加宽聊天区，向右拖缩窄聊天区；拖到右边界自动关闭 AI 栏 */
              onResize={(dx) => {
                if (reviewOpen) {
                  setReviewWidth(reviewDragStart.current - dx)
                  return
                }
                if (chatCollapsedInDragRef.current) return
                const nextWidth = chatDragStart.current - dx
                if (nextWidth < CHAT_COLLAPSE_THRESHOLD_PX) {
                  chatCollapsedInDragRef.current = true
                  setChatVisible(false)
                  setChatResizing(false)
                  return
                }
                setChatWidth(nextWidth)
              }}
              onResizeEnd={() => {
                chatCollapsedInDragRef.current = false
                setChatResizing(false)
              }}
            />}

            <div
              className="shrink-0 flex flex-col h-full min-h-0 min-w-0 overflow-hidden"
              style={{
                width: minimalMode || !reviewOpen ? 0 : reviewWidth,
                transition: chatResizing ? 'none' : 'width 160ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              aria-hidden={minimalMode || !reviewOpen}
            >
              {reviewOpen && (
                <ErrorBoundary panelName="Review">
                  <Suspense fallback={null}>
                    <ReviewPanel />
                  </Suspense>
                </ErrorBoundary>
              )}
            </div>

            <div
              className="shrink-0 flex flex-col h-full min-h-0 min-w-0 overflow-hidden"
              style={{
                width: minimalMode || !chatVisible || reviewOpen ? 0 : chatWidth,
                transition: chatResizing ? 'none' : 'width 160ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              aria-hidden={minimalMode || !chatVisible || reviewOpen}
            >
              {(chatVisible || idleWarm) && (
                <ErrorBoundary panelName="Chat">
                  <Suspense fallback={null}>
                    <ChatPanel onNavigateToSettings={handleNavigateToSettings} />
                  </Suspense>
                </ErrorBoundary>
              )}
            </div>
          </div>

          <ErrorBoundary panelName="StatusBar">
            <StatusBar />
          </ErrorBoundary>
        </div>
      </FileImporter>
      {aboutOpen && (
        <Suspense fallback={null}>
          <AboutDialog open={aboutOpen} version={appVersion} onClose={() => setAboutOpen(false)} />
        </Suspense>
      )}
      <FluxToast toast={globalToast} onDismiss={() => setGlobalToast(null)} />
      <FluxTooltipHost />
      {unsavedDialog}
    </>
  )
}
