import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react'
import type { EditorView } from '@codemirror/view'
import { ListTree, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { useEditorStore, normalizeDocumentPath } from '../../stores/editorStore'
import { useFileStore } from '../../stores/fileStore'
import {
  REVISION_BASELINE_LABEL,
  resolveEffectiveRevisionBaseline,
  useRevisionStore,
  type CompareBaselineKind,
  type RevisionBaselineSource,
} from '../../stores/revisionStore'
import { DEFAULT_READING_PREFERENCES, useSettingsStore } from '../../stores/settingsStore'
import { applyMarkdownZoomAction, getMarkdownZoomPercent } from '../../hooks/useShortcuts'
import { applyHunkToBaseline, buildDiffHunks, normalizeLineEndings, type DiffHunk } from '../../../../shared/revision-diff'
import { EditorPane } from './EditorPane'
import { MdWysiwygEditor } from './MdWysiwygEditor'
import { MdOutlinePanel } from './MdOutlinePanel'
import { RevisionSubBar } from './RevisionSubBar'
import { CompareView } from './CompareView'
import { VerticalResizeHandle } from '../layout/VerticalResizeHandle'
import { useLayoutStore } from '../../stores/layoutStore'
import type { MdOutlineItem } from '../../utils/markdownHeadingIds'
import { resolveHeadingTargetForAnchor } from '../../utils/markdownLinkNavigation'
import { FluxToast, type FluxToastState } from '../common/FluxToast'
import { editorScrollRatio } from '../../utils/editorScrollPosition'
import { flushPendingEditorDraft } from '../../utils/editorDraftBuffer'
import { useT } from '../../utils/i18n'

const OUTLINE_COLLAPSE_THRESHOLD_PX = 110

const StableEditorPane = memo(EditorPane)

/** 仅在大纲打开时挂载；输入期间合并全文更新，避免每个按键都重新解析长文档。 */
const MarkdownOutlineAside = memo(function MarkdownOutlineAside({
  onPick,
  onClose,
  activeId,
  width,
  resizing,
}: {
  onPick: (item: MdOutlineItem) => void
  onClose: () => void
  activeId: string | null
  width: number
  resizing: boolean
}) {
  const [outlineMarkdown, setOutlineMarkdown] = useState(() => useEditorStore.getState().content)
  useEffect(() => {
    let timer: number | null = null
    const unsubscribe = useEditorStore.subscribe((state, previousState) => {
      if (state.content === previousState.content) return
      if (timer != null) window.clearTimeout(timer)
      timer = window.setTimeout(() => setOutlineMarkdown(useEditorStore.getState().content), 250)
    })
    return () => {
      unsubscribe()
      if (timer != null) window.clearTimeout(timer)
    }
  }, [])
  return (
    <div
      className="flex flex-col min-h-0 shrink-0 overflow-hidden"
      style={{
        width,
        transition: resizing ? 'none' : 'width 140ms cubic-bezier(0.22, 1, 0.36, 1)',
        borderRight: '1px solid var(--border-subtle)',
        background: 'var(--bg-panel)',
      }}
    >
      <MdOutlinePanel content={outlineMarkdown} onPick={onPick} activeId={activeId} onClose={onClose} />
    </div>
  )
})

function basename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() ?? filePath
}

export function MarkdownEditor() {
  const { t } = useT()
  const markdownEditSurface = useEditorStore((s) => s.markdownEditSurface)
  const content = useEditorStore((s) => s.content)
  const setMarkdownEditSurface = useEditorStore((s) => s.setMarkdownEditSurface)
  const setDocumentScrollTop = useEditorStore((s) => s.setDocumentScrollTop)
  const setContent = useEditorStore((s) => s.setContent)
  const requestJumpToOutlineLine = useEditorStore((s) => s.requestJumpToOutlineLine)
  const theme = useSettingsStore((s) => s.theme)
  const readingPreferences = useSettingsStore((s) => s.readingPreferences)

  const currentFile = useFileStore((s) => s.currentFile)
  const activeDocKey = currentFile ? normalizeDocumentPath(currentFile) : '__untitled__'
  const activeDocumentPath = useEditorStore((s) => s.activeDocumentPath)
  const isActiveDocumentAligned = Boolean(currentFile) && activeDocumentPath === activeDocKey
  const savedSnapshotContent = useEditorStore((s) => {
    const key = s.activeDocumentPath
    return key ? (s.documentSessions[key]?.snapshot?.content ?? null) : null
  })
  const docRevision = useRevisionStore((s) => s.documents[activeDocKey])
  const toggleTracking = useRevisionStore((s) => s.toggleTracking)
  const promoteCanonicalSnapshot = useRevisionStore((s) => s.promoteCanonicalSnapshot)
  const clearPendingCanonicalSnapshot = useRevisionStore((s) => s.clearPendingCanonicalSnapshot)
  const setMarkupView = useRevisionStore((s) => s.setMarkupView)
  const setBaselineSource = useRevisionStore((s) => s.setBaselineSource)
  const setGitBaselineLoading = useRevisionStore((s) => s.setGitBaselineLoading)
  const setGitBaselineResult = useRevisionStore((s) => s.setGitBaselineResult)
  const stepActiveHunk = useRevisionStore((s) => s.stepActiveHunk)
  const acceptHunk = useRevisionStore((s) => s.acceptHunk)
  const rejectHunk = useRevisionStore((s) => s.rejectHunk)
  const acceptAll = useRevisionStore((s) => s.acceptAll)
  const rejectAll = useRevisionStore((s) => s.rejectAll)
  const setCompareMode = useRevisionStore((s) => s.setCompareMode)
  const setCompareBaseline = useRevisionStore((s) => s.setCompareBaseline)
  const setDiffLayout = useRevisionStore((s) => s.setDiffLayout)
  const setOnlyChanges = useRevisionStore((s) => s.setOnlyChanges)
  const revertFromCompare = useRevisionStore((s) => s.revertFromCompare)
  const hydrateDocument = useRevisionStore((s) => s.hydrateDocument)
  const syncPersistedRevision = useRevisionStore((s) => s.syncPersistedRevision)

  const docKeyForStore = currentFile ?? '__untitled__'
  const tracking = docRevision?.tracking ?? false
  const markupView = docRevision?.markupView ?? 'all'
  const baselineSource = docRevision?.baselineSource ?? 'snapshot'
  const gitState = docRevision?.git ?? { status: 'idle' as const, content: null, commit: null, message: null }
  const activeHunkId = docRevision?.activeHunkId ?? null
  const compareMode = docRevision?.compareMode ?? false
  const diffLayout = docRevision?.diffLayout ?? 'split'
  const onlyChanges = docRevision?.onlyChanges ?? false
  const compareBaselineState = docRevision?.compareBaseline ?? {
    kind: 'snapshot' as CompareBaselineKind,
    label: '修订快照',
    filePath: null,
    content: null,
    loading: false,
    error: null,
  }

  const outlineWidth = useLayoutStore((s) => s.outlineWidth)
  const setOutlineWidth = useLayoutStore((s) => s.setOutlineWidth)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(null)
  const [outlineResizing, setOutlineResizing] = useState(false)
  const [wysiwygMounted, setWysiwygMounted] = useState(() => markdownEditSurface === 'wysiwyg')
  const [sourceMounted, setSourceMounted] = useState(() => markdownEditSurface === 'source')
  const outlineDragStartRef = useRef(outlineWidth)
  const outlineCollapsedInDragRef = useRef(false)
  const wysiwygScrollRef = useRef<HTMLDivElement>(null)
  const wysiwygCanonicalGetterRef = useRef<(() => string | null) | null>(null)
  const sourceEditorViewRef = useRef<EditorView | null>(null)
  const gitRequestSeqRef = useRef(0)
  const fileRequestSeqRef = useRef(0)
  const applyingHunkRef = useRef(false)
  const [wysiwygOutlineTarget, setWysiwygOutlineTarget] = useState<{
    level: number
    text: string
    occurrence: number
    requestId: number
  } | null>(null)
  const [linkToast, setLinkToast] = useState<FluxToastState | null>(null)
  const pendingNavigationAnchor = useEditorStore((s) => s.pendingNavigationAnchor)
  const clearPendingNavigationAnchor = useEditorStore((s) => s.clearPendingNavigationAnchor)
  const handleLinkNotice = useCallback((message: string) => {
    setLinkToast({ message, variant: 'warn' })
  }, [])
  const zoomPercent = getMarkdownZoomPercent()
  const contentZoom = readingPreferences.bodyFontSize / DEFAULT_READING_PREFERENCES.bodyFontSize

  const effectiveBaseline = useMemo(() => {
    if (!docRevision) return savedSnapshotContent
    return resolveEffectiveRevisionBaseline(docRevision, savedSnapshotContent)
  }, [docRevision, savedSnapshotContent])

  const hunks = useMemo(() => {
    if (effectiveBaseline === null) return [] as DiffHunk[]
    return buildDiffHunks(effectiveBaseline, content)
  }, [effectiveBaseline, content])

  const resolvedCompareBaseline = useMemo(() => {
    if (compareBaselineState.kind === 'file') return compareBaselineState
    if (compareBaselineState.kind === 'saved') {
      return {
        ...compareBaselineState,
        label: '已保存版本',
        content: savedSnapshotContent,
        loading: false,
        error: savedSnapshotContent === null ? '当前文档尚未保存到磁盘' : null,
      }
    }
    if (compareBaselineState.kind === 'git') {
      return {
        ...compareBaselineState,
        label: gitState.commit ? `Git HEAD (${gitState.commit})` : 'Git HEAD',
        content: gitState.status === 'ready' ? gitState.content : null,
        loading: gitState.status === 'loading',
        error: gitState.status === 'unavailable' ? (gitState.message ?? 'Git HEAD 不可用') : null,
      }
    }
    // snapshot: if no revision snapshot has been locked yet, fall back cleanly to saved version label
    const hasSnapshot = docRevision?.snapshotContent !== null && docRevision?.snapshotContent !== undefined
    const snap = hasSnapshot ? docRevision!.snapshotContent : savedSnapshotContent
    return {
      ...compareBaselineState,
      label: hasSnapshot ? '修订快照' : '已保存版本',
      content: snap,
      loading: false,
      error: snap === null ? '暂无修订快照，请先开启修订或切换其他基准' : null,
    }
  }, [compareBaselineState, docRevision?.snapshotContent, gitState, savedSnapshotContent])

  const loadGitBaseline = useCallback(async () => {
    const requestSeq = ++gitRequestSeqRef.current
    const targetDocKey = docKeyForStore
    if (!currentFile) {
      setGitBaselineResult(targetDocKey, {
        available: false,
        message: '未保存的文件无法读取 Git HEAD',
      })
      return
    }
    if (!window.electronAPI?.git?.readHeadFile) {
      setGitBaselineResult(targetDocKey, {
        available: false,
        message: 'Git 读取接口不可用',
      })
      return
    }
    setGitBaselineLoading(targetDocKey)
    try {
      const response = await window.electronAPI.git.readHeadFile(currentFile)
      if (requestSeq !== gitRequestSeqRef.current) return
      if (response.success && response.data) {
        setGitBaselineResult(targetDocKey, response.data)
      } else {
        setGitBaselineResult(targetDocKey, {
          available: false,
          message: response.error ?? 'Git HEAD 不可用',
        })
      }
    } catch {
      if (requestSeq !== gitRequestSeqRef.current) return
      setGitBaselineResult(targetDocKey, {
        available: false,
        message: '读取 Git HEAD 失败',
      })
    }
  }, [currentFile, docKeyForStore, setGitBaselineLoading, setGitBaselineResult])

  const handleSelectRevisionBaseline = useCallback(
    (source: RevisionBaselineSource) => {
      setBaselineSource(docKeyForStore, source)
      if (source === 'git') void loadGitBaseline()
    },
    [docKeyForStore, loadGitBaseline, setBaselineSource],
  )

  const handleSelectCompareBaselineKind = useCallback(
    async (kind: CompareBaselineKind) => {
      if (kind === 'file') {
        if (!window.electronAPI?.file?.open) return
        const openRes = (await window.electronAPI.file.open()) as {
          success?: boolean
          data?: string | null
          error?: string
        }
        if (!openRes?.success || !openRes.data) return
        const requestSeq = ++fileRequestSeqRef.current
        const targetPath = openRes.data
        setCompareBaseline(docKeyForStore, {
          kind: 'file',
          label: basename(targetPath),
          filePath: targetPath,
          content: null,
          loading: true,
          error: null,
        })
        try {
          const readRes = await window.electronAPI.file.readText(targetPath)
          if (requestSeq !== fileRequestSeqRef.current) return
          if (readRes?.success && readRes.data) {
            setCompareBaseline(docKeyForStore, {
              kind: 'file',
              label: basename(targetPath),
              filePath: targetPath,
              content: readRes.data.content,
              loading: false,
              error: null,
            })
          } else {
            setCompareBaseline(docKeyForStore, {
              kind: 'file',
              label: basename(targetPath),
              filePath: targetPath,
              content: null,
              loading: false,
              error: readRes?.error ?? '无法读取基准文件',
            })
          }
        } catch (err) {
          if (requestSeq !== fileRequestSeqRef.current) return
          setCompareBaseline(docKeyForStore, {
            kind: 'file',
            label: basename(targetPath),
            filePath: targetPath,
            content: null,
            loading: false,
            error: err instanceof Error ? err.message : '无法读取基准文件',
          })
        }
        return
      }

      fileRequestSeqRef.current += 1
      setCompareBaseline(docKeyForStore, {
        kind,
        label: REVISION_BASELINE_LABEL[kind],
        filePath: null,
        content: null,
        loading: kind === 'git',
        error: null,
      })
      if (kind === 'git') void loadGitBaseline()
    },
    [docKeyForStore, loadGitBaseline, setCompareBaseline],
  )

  const handleWheelZoom = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return
    if (event.deltaY === 0) return
    event.preventDefault()
    event.stopPropagation()
    applyMarkdownZoomAction(event.deltaY < 0 ? 'in' : 'out')
  }, [])

  const handleSourceEditorViewChange = useCallback((view: EditorView | null) => {
    sourceEditorViewRef.current = view
  }, [])

  const captureActiveSurfaceScroll = useCallback(() => {
    if (compareMode) return
    const scrollElement =
      markdownEditSurface === 'wysiwyg'
        ? wysiwygScrollRef.current
        : sourceEditorViewRef.current?.scrollDOM
    if (scrollElement) {
      setDocumentScrollTop(scrollElement.scrollTop, editorScrollRatio(scrollElement))
    }
  }, [compareMode, markdownEditSurface, setDocumentScrollTop])

  const switchMarkdownSurface = useCallback(
    (surface: 'wysiwyg' | 'source') => {
      flushPendingEditorDraft()
      if (!compareMode) {
        if (surface === markdownEditSurface) return
        captureActiveSurfaceScroll()
      } else {
        setCompareMode(docKeyForStore, false)
      }
      setMarkdownEditSurface(surface)
    },
    [captureActiveSurfaceScroll, compareMode, docKeyForStore, markdownEditSurface, setCompareMode, setMarkdownEditSurface],
  )

  useEffect(() => {
    setOutlineOpen(false)
    setActiveOutlineId(null)
    setWysiwygOutlineTarget(null)
    setWysiwygMounted(markdownEditSurface === 'wysiwyg')
    setSourceMounted(markdownEditSurface === 'source')
  }, [currentFile])

  const persistFlushRef = useRef<{
    filePath: string | null
    content: string
    savedSnapshotContent: string | null
    aligned: boolean
    hasState: boolean
  }>({
    filePath: null,
    content: '',
    savedSnapshotContent: null,
    aligned: false,
    hasState: false,
  })
  persistFlushRef.current = {
    filePath: currentFile,
    content,
    savedSnapshotContent,
    aligned: isActiveDocumentAligned,
    hasState: Boolean(docRevision && (docRevision.tracking || docRevision.snapshotContent !== null)),
  }

  // Restore persisted active revisions when reopening a file after app restart.
  useEffect(() => {
    if (!currentFile || !isActiveDocumentAligned || savedSnapshotContent === null) return
    hydrateDocument(currentFile, content, savedSnapshotContent)
  }, [currentFile, hydrateDocument, isActiveDocumentAligned, savedSnapshotContent])

  // Debounce persistence writes while typing (350ms); cleanup only cancels timer.
  useEffect(() => {
    if (!currentFile || !isActiveDocumentAligned || savedSnapshotContent === null) return
    if (!docRevision) return
    if (!docRevision.tracking && docRevision.snapshotContent === null) return
    const timer = window.setTimeout(() => {
      syncPersistedRevision(currentFile, content, savedSnapshotContent)
    }, 350)
    return () => {
      window.clearTimeout(timer)
    }
  }, [content, currentFile, docRevision, isActiveDocumentAligned, savedSnapshotContent, syncPersistedRevision])

  // Flush pending persisted revision only when switching files or unmounting.
  useEffect(() => {
    return () => {
      const snap = persistFlushRef.current
      if (snap.filePath && snap.aligned && snap.savedSnapshotContent !== null && snap.hasState) {
        syncPersistedRevision(snap.filePath, snap.content, snap.savedSnapshotContent)
      }
    }
  }, [currentFile, syncPersistedRevision])

  useEffect(() => {
    if (compareMode) return
    if (markdownEditSurface === 'wysiwyg') setWysiwygMounted(true)
    if (markdownEditSurface === 'source') setSourceMounted(true)
  }, [compareMode, markdownEditSurface])

  const handleRegisterCanonicalGetter = useCallback((getter: (() => string | null) | null) => {
    wysiwygCanonicalGetterRef.current = getter
  }, [])

  const handleWysiwygCommit = useCallback(
    (nextMarkdown: string) => {
      promoteCanonicalSnapshot(docKeyForStore)
      setContent(nextMarkdown)
    },
    [docKeyForStore, promoteCanonicalSnapshot, setContent],
  )

  useEffect(() => {
    if (
      markdownEditSurface === 'source' &&
      docRevision?.pendingCanonicalSnapshot &&
      content !== docRevision.snapshotContent
    ) {
      clearPendingCanonicalSnapshot(docKeyForStore)
    }
  }, [clearPendingCanonicalSnapshot, content, docKeyForStore, docRevision?.pendingCanonicalSnapshot, docRevision?.snapshotContent, markdownEditSurface])

  const onOutlinePick = useCallback(
    (item: MdOutlineItem) => {
      setActiveOutlineId(item.id)
      if (compareMode) setCompareMode(docKeyForStore, false)
      if (markdownEditSurface === 'wysiwyg') {
        setWysiwygOutlineTarget({
          level: item.level,
          text: item.text,
          occurrence: item.occurrence,
          requestId: Date.now(),
        })
      } else {
        requestJumpToOutlineLine(item.line)
      }
    },
    [compareMode, docKeyForStore, markdownEditSurface, requestJumpToOutlineLine, setCompareMode],
  )

  const handleJumpLineFromWysiwyg = useCallback(
    (line: number) => {
      setMarkdownEditSurface('source')
      requestJumpToOutlineLine(line)
    },
    [requestJumpToOutlineLine, setMarkdownEditSurface],
  )

  useEffect(() => {
    if (!pendingNavigationAnchor || !currentFile) return
    const currentKey = normalizeDocumentPath(currentFile)
    if (normalizeDocumentPath(pendingNavigationAnchor.filePath) !== currentKey) return
    const editorState = useEditorStore.getState()
    const session = editorState.documentSessions[currentKey]
    if (editorState.activeDocumentPath !== currentKey || !session || (!session.snapshot && !session.sampled)) {
      return
    }
    const target = resolveHeadingTargetForAnchor(content, pendingNavigationAnchor.anchor)
    clearPendingNavigationAnchor()
    if (!target) {
      handleLinkNotice('未找到目标标题')
      return
    }
    if (target.kind === 'outline') {
      onOutlinePick(target.item)
    } else if (markdownEditSurface === 'source') {
      requestJumpToOutlineLine(target.line)
    } else {
      handleJumpLineFromWysiwyg(target.line)
    }
  }, [
    clearPendingNavigationAnchor,
    content,
    currentFile,
    handleJumpLineFromWysiwyg,
    handleLinkNotice,
    markdownEditSurface,
    onOutlinePick,
    pendingNavigationAnchor,
    requestJumpToOutlineLine,
  ])

  const handleAcceptActive = useCallback(() => {
    const target = hunks.find((h) => h.id === activeHunkId) ?? hunks[0]
    if (!target) return
    acceptHunk(docKeyForStore, target, savedSnapshotContent)
  }, [acceptHunk, activeHunkId, docKeyForStore, hunks, savedSnapshotContent])

  const markClean = useEditorStore((s) => s.markClean)

  const syncDirtyAfterRevert = useCallback(
    (nextContent: string) => {
      if (
        savedSnapshotContent !== null
        && normalizeLineEndings(nextContent) === normalizeLineEndings(savedSnapshotContent)
      ) {
        markClean()
      }
    },
    [markClean, savedSnapshotContent],
  )

  const handleRejectActive = useCallback(() => {
    const target = hunks.find((h) => h.id === activeHunkId) ?? hunks[0]
    if (!target) return
    const nextContent = rejectHunk(docKeyForStore, target, content, savedSnapshotContent)
    setContent(nextContent)
    syncDirtyAfterRevert(nextContent)
  }, [activeHunkId, content, docKeyForStore, hunks, rejectHunk, savedSnapshotContent, setContent, syncDirtyAfterRevert])

  const handleRejectAll = useCallback(() => {
    const baseline = rejectAll(docKeyForStore, savedSnapshotContent)
    if (baseline !== null) {
      setContent(baseline)
      syncDirtyAfterRevert(baseline)
    }
  }, [docKeyForStore, rejectAll, savedSnapshotContent, setContent, syncDirtyAfterRevert])

  const handleRevertFromCompare = useCallback(
    (hunk: DiffHunk) => {
      const nextContent = revertFromCompare(docKeyForStore, hunk, content)
      setContent(nextContent)
      syncDirtyAfterRevert(nextContent)
    },
    [content, docKeyForStore, revertFromCompare, setContent, syncDirtyAfterRevert],
  )

  const handleApplyToBaseline = useCallback(
    async (hunk: DiffHunk) => {
      if (applyingHunkRef.current || !window.electronAPI?.file?.write) return
      const latestDoc = useRevisionStore.getState().documents[activeDocKey]
      const latestBaseline = latestDoc?.compareBaseline ?? resolvedCompareBaseline
      if (
        latestBaseline.kind !== 'file' ||
        !latestBaseline.filePath ||
        latestBaseline.content === null
      ) {
        return
      }
      const targetPath = latestBaseline.filePath
      const normalizedTarget = normalizeDocumentPath(targetPath)
      if (
        normalizedTarget === activeDocKey ||
        Boolean(useEditorStore.getState().documentSessions[normalizedTarget])
      ) {
        setCompareBaseline(docKeyForStore, {
          ...latestBaseline,
          error: '该文件正在当前窗口中打开，请先切换或关闭后再写入',
        })
        return
      }
      applyingHunkRef.current = true
      try {
        const nextBaseline = applyHunkToBaseline(latestBaseline.content, hunk)
        const res = await window.electronAPI.file.write(targetPath, nextBaseline)
        const afterDoc = useRevisionStore.getState().documents[activeDocKey]
        if (
          afterDoc?.compareBaseline.kind !== 'file' ||
          afterDoc.compareBaseline.filePath !== targetPath
        ) {
          return
        }
        if (res?.success) {
          setCompareBaseline(docKeyForStore, {
            ...afterDoc.compareBaseline,
            content: nextBaseline,
            loading: false,
            error: null,
          })
        } else {
          setCompareBaseline(docKeyForStore, {
            ...afterDoc.compareBaseline,
            error: res?.error ?? '写入对比文件失败',
          })
        }
      } catch (err) {
        const afterDoc = useRevisionStore.getState().documents[activeDocKey]
        if (
          afterDoc?.compareBaseline.kind === 'file' &&
          afterDoc.compareBaseline.filePath === targetPath
        ) {
          setCompareBaseline(docKeyForStore, {
            ...afterDoc.compareBaseline,
            error: err instanceof Error ? err.message : '写入对比文件失败',
          })
        }
      } finally {
        applyingHunkRef.current = false
      }
    },
    [activeDocKey, docKeyForStore, resolvedCompareBaseline, setCompareBaseline],
  )

  const tabBtn = (active: boolean) =>
    `px-2 py-1 rounded-[var(--radius-sm)] text-app-sm border-0 cursor-pointer font-[var(--font-ui)] ${
      active
        ? 'bg-[var(--selection)] text-[var(--text-primary)]'
        : 'text-[var(--text-secondary)] hover:bg-[var(--hover)] bg-transparent'
    }`

  return (
    <div
      className="markdown-editor-container"
      onWheelCapture={handleWheelZoom}
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-viewer)',
          flexWrap: 'wrap',
        }}
      >
        <div className="flux-segmented-pill">
          <button
            type="button"
            className={`flux-segmented-btn ${!compareMode && markdownEditSurface === 'wysiwyg' ? 'is-active' : ''}`}
            onClick={() => switchMarkdownSurface('wysiwyg')}
          >
            {t('预览', 'Preview')}
          </button>
          <button
            type="button"
            className={`flux-segmented-btn ${!compareMode && markdownEditSurface === 'source' ? 'is-active' : ''}`}
            onClick={() => switchMarkdownSurface('source')}
          >
            {t('源码', 'Source')}
          </button>
          <button
            type="button"
            className={`flux-segmented-btn ${compareMode ? 'is-active' : ''}`}
            onClick={() => {
              flushPendingEditorDraft()
              captureActiveSurfaceScroll()
              setCompareMode(docKeyForStore, true)
            }}
          >
            {t('对比', 'Compare')}
          </button>
        </div>
        <span className="flux-toolbar-divider" aria-hidden="true" />
        <button
          type="button"
          className={`${tabBtn(outlineOpen)} inline-flex items-center gap-1.5`}
          aria-pressed={outlineOpen}
          title={outlineOpen ? t('隐藏大纲', 'Hide outline') : t('显示大纲', 'Show outline')}
          onClick={() => setOutlineOpen((o) => !o)}
        >
          <ListTree size={15} aria-hidden="true" />
          <span>{t('大纲', 'Outline')}</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
          <button
            type="button"
            role="switch"
            aria-checked={tracking}
            aria-label={t('修订', 'Track Changes')}
            className="flux-track-switch-btn"
            onClick={() => {
              if (!tracking && markdownEditSurface === 'wysiwyg' && !useEditorStore.getState().isDirty) {
                const canonical = wysiwygCanonicalGetterRef.current?.() ?? null
                toggleTracking(docKeyForStore, content, canonical)
                return
              }
              toggleTracking(docKeyForStore, content)
            }}
          >
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('修订', 'Track')}</span>
            <span className={`flux-switch${tracking ? ' is-on' : ''}`} aria-hidden="true">
              <span className="flux-switch-thumb" />
            </span>
          </button>
          <span className="flux-toolbar-divider" aria-hidden="true" />
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <button
              type="button"
              className={tabBtn(false)}
              onClick={() => applyMarkdownZoomAction('out')}
              title={t('缩小内容 (Ctrl+-)', 'Zoom Out (Ctrl+-)')}
              aria-label={t('缩小内容', 'Zoom Out')}
            >
              <ZoomOut size={16} aria-hidden="true" />
            </button>
            <span
              style={{
                width: 44,
                textAlign: 'center',
                color: 'var(--text-secondary)',
                fontFamily: 'var(--font-ui)',
                fontSize: 13,
                fontVariantNumeric: 'tabular-nums',
              }}
              aria-label={`${t('当前内容缩放', 'Zoom')} ${zoomPercent}%`}
            >
              {zoomPercent}%
            </span>
            <button
              type="button"
              className={tabBtn(false)}
              onClick={() => applyMarkdownZoomAction('in')}
              title={t('放大内容 (Ctrl+=)', 'Zoom In (Ctrl+=)')}
              aria-label={t('放大内容', 'Zoom In')}
            >
              <ZoomIn size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={tabBtn(false)}
              onClick={() => applyMarkdownZoomAction('reset')}
              title={t('复位内容缩放 (Ctrl+0)', 'Reset Zoom (Ctrl+0)')}
              aria-label={t('复位内容缩放', 'Reset Zoom')}
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Revision sub-bar auto-hides when tracking is OFF or inside Compare mode (UI contract §3.1) */}
      {tracking && !compareMode && (
        <RevisionSubBar
          markupView={markupView}
          baselineSource={baselineSource}
          hunks={hunks}
          activeHunkId={activeHunkId}
          gitStatus={gitState.status}
          gitMessage={gitState.message}
          onChangeMarkup={(view) => setMarkupView(docKeyForStore, view)}
          onChangeBaseline={handleSelectRevisionBaseline}
          onPrev={() => stepActiveHunk(docKeyForStore, hunks, -1)}
          onNext={() => stepActiveHunk(docKeyForStore, hunks, 1)}
          onAccept={handleAcceptActive}
          onReject={handleRejectActive}
          onAcceptAll={() => acceptAll(docKeyForStore, content)}
          onRejectAll={handleRejectAll}
        />
      )}

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row', overflow: 'hidden' }}>
        {outlineOpen && (
          <>
            <MarkdownOutlineAside
              onPick={onOutlinePick}
              onClose={() => setOutlineOpen(false)}
              activeId={activeOutlineId}
              width={outlineWidth}
              resizing={outlineResizing}
            />
            <VerticalResizeHandle
              onResizeStart={() => {
                outlineCollapsedInDragRef.current = false
                setOutlineResizing(true)
                outlineDragStartRef.current = useLayoutStore.getState().outlineWidth
              }}
              onResize={(dx) => {
                if (outlineCollapsedInDragRef.current) return
                const nextWidth = outlineDragStartRef.current + dx
                if (nextWidth < OUTLINE_COLLAPSE_THRESHOLD_PX) {
                  outlineCollapsedInDragRef.current = true
                  setOutlineOpen(false)
                  setOutlineResizing(false)
                  return
                }
                setOutlineWidth(nextWidth)
              }}
              onResizeEnd={() => {
                outlineCollapsedInDragRef.current = false
                setOutlineResizing(false)
              }}
            />
          </>
        )}
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {compareMode && (
            <CompareView
              baseline={resolvedCompareBaseline}
              currentContent={content}
              diffLayout={diffLayout}
              onlyChanges={onlyChanges}
              onSelectBaselineKind={handleSelectCompareBaselineKind}
              onChangeLayout={(layout) => setDiffLayout(docKeyForStore, layout)}
              onToggleOnlyChanges={() => setOnlyChanges(docKeyForStore, !onlyChanges)}
              onRevertHunk={handleRevertFromCompare}
              onApplyToBaseline={handleApplyToBaseline}
            />
          )}
          {wysiwygMounted && (
            <div
              ref={wysiwygScrollRef}
              className="flux-scroll flux-wysiwyg-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                display: !compareMode && markdownEditSurface === 'wysiwyg' ? 'block' : 'none',
              }}
            >
              <MdWysiwygEditor
                fileKey={currentFile ?? 'untitled'}
                onMarkdownCommit={handleWysiwygCommit}
                theme={theme}
                contentZoom={contentZoom}
                codeFontSize={readingPreferences.codeFontSize}
                outlineTarget={wysiwygOutlineTarget}
                active={!compareMode && markdownEditSurface === 'wysiwyg'}
                onScrollToHeading={onOutlinePick}
                onJumpSourceLine={handleJumpLineFromWysiwyg}
                onLinkNotice={handleLinkNotice}
                onRegisterCanonicalGetter={handleRegisterCanonicalGetter}
              />
            </div>
          )}
          {sourceMounted && (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
                display: !compareMode && markdownEditSurface === 'source' ? 'flex' : 'none',
                flexDirection: 'column',
              }}
            >
              <StableEditorPane
                hideFileBar
                active={!compareMode && markdownEditSurface === 'source'}
                onEditorViewChange={handleSourceEditorViewChange}
                onLinkNotice={handleLinkNotice}
              />
            </div>
          )}
        </div>
      </div>
      <FluxToast toast={linkToast} onDismiss={() => setLinkToast(null)} />
    </div>
  )
}
