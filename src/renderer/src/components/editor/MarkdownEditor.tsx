import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react'
import type { EditorView } from '@codemirror/view'
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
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
import { buildDiffHunks, normalizeLineEndings, type DiffHunk } from '../../../../shared/revision-diff'
import { EditorPane } from './EditorPane'
import { MdWysiwygEditor } from './MdWysiwygEditor'
import { MdOutlinePanel } from './MdOutlinePanel'
import { RevisionSubBar } from './RevisionSubBar'
import { CompareView } from './CompareView'
import type { MdOutlineItem } from '../../utils/markdownHeadingIds'
import { editorScrollRatio } from '../../utils/editorScrollPosition'

const StableEditorPane = memo(EditorPane)

/** 仅在大纲打开时挂载；输入期间合并全文更新，避免每个按键都重新解析长文档。 */
const MarkdownOutlineAside = memo(function MarkdownOutlineAside({
  onPick,
}: {
  onPick: (item: MdOutlineItem) => void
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
        width: 220,
        borderRight: '1px solid var(--border-subtle)',
        background: 'var(--bg-panel)',
      }}
    >
      <MdOutlinePanel content={outlineMarkdown} onPick={onPick} />
    </div>
  )
})

function basename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() ?? filePath
}

export function MarkdownEditor() {
  const markdownEditSurface = useEditorStore((s) => s.markdownEditSurface)
  const content = useEditorStore((s) => s.content)
  const isDirty = useEditorStore((s) => s.isDirty)
  const setMarkdownEditSurface = useEditorStore((s) => s.setMarkdownEditSurface)
  const setDocumentScrollTop = useEditorStore((s) => s.setDocumentScrollTop)
  const setContent = useEditorStore((s) => s.setContent)
  const requestJumpToOutlineLine = useEditorStore((s) => s.requestJumpToOutlineLine)
  const theme = useSettingsStore((s) => s.theme)
  const readingPreferences = useSettingsStore((s) => s.readingPreferences)

  const currentFile = useFileStore((s) => s.currentFile)
  const currentFileName = useFileStore((s) => {
    const f = s.files.find((x) => x.path === s.currentFile)
    return f?.name ?? null
  })
  const activeDocKey = currentFile ? normalizeDocumentPath(currentFile) : '__untitled__'
  const savedSnapshotContent = useEditorStore((s) => {
    const key = s.activeDocumentPath
    return key ? (s.documentSessions[key]?.snapshot?.content ?? null) : null
  })
  const docRevision = useRevisionStore((s) => s.documents[activeDocKey])
  const toggleTracking = useRevisionStore((s) => s.toggleTracking)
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

  const [outlineOpen, setOutlineOpen] = useState(false)
  const wysiwygScrollRef = useRef<HTMLDivElement>(null)
  const sourceEditorViewRef = useRef<EditorView | null>(null)
  const gitRequestSeqRef = useRef(0)
  const [wysiwygOutlineTarget, setWysiwygOutlineTarget] = useState<{
    level: number
    text: string
    occurrence: number
    requestId: number
  } | null>(null)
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

  const switchMarkdownSurface = useCallback(
    (surface: 'wysiwyg' | 'source') => {
      if (compareMode) setCompareMode(docKeyForStore, false)
      if (surface === markdownEditSurface && !compareMode) return
      const scrollElement =
        markdownEditSurface === 'wysiwyg'
          ? wysiwygScrollRef.current
          : sourceEditorViewRef.current?.scrollDOM
      if (scrollElement) {
        setDocumentScrollTop(scrollElement.scrollTop, editorScrollRatio(scrollElement))
      }
      setMarkdownEditSurface(surface)
    },
    [compareMode, docKeyForStore, markdownEditSurface, setCompareMode, setDocumentScrollTop, setMarkdownEditSurface],
  )

  useEffect(() => {
    setOutlineOpen(false)
    setWysiwygOutlineTarget(null)
  }, [currentFile])

  const onOutlinePick = useCallback(
    (item: MdOutlineItem) => {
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
        {currentFileName && (
          <span
            style={{
              fontFamily: 'var(--font-ui)',
              fontSize: 13.5,
              color: 'var(--accent)',
              marginRight: 2,
              maxWidth: 180,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={currentFile ?? undefined}
          >
            {currentFileName}{isDirty ? ' *' : ''}
          </span>
        )}
        <div className="flux-segmented-pill">
          <button
            type="button"
            className={`flux-segmented-btn ${!compareMode && markdownEditSurface === 'wysiwyg' ? 'is-active' : ''}`}
            onClick={() => switchMarkdownSurface('wysiwyg')}
          >
            编辑
          </button>
          <button
            type="button"
            className={`flux-segmented-btn ${!compareMode && markdownEditSurface === 'source' ? 'is-active' : ''}`}
            onClick={() => switchMarkdownSurface('source')}
          >
            源码
          </button>
          <button
            type="button"
            className={`flux-segmented-btn ${compareMode ? 'is-active' : ''}`}
            onClick={() => setCompareMode(docKeyForStore, true)}
          >
            对比
          </button>
        </div>
        <button type="button" className={tabBtn(outlineOpen)} onClick={() => setOutlineOpen((o) => !o)}>
          大纲
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
          <button
            type="button"
            role="switch"
            aria-checked={tracking}
            aria-label="修订"
            className="flux-track-switch-btn"
            onClick={() => toggleTracking(docKeyForStore, content)}
          >
            <span className="text-xs font-medium text-[var(--text-secondary)]">修订</span>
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
              title="缩小内容 (Ctrl+-)"
              aria-label="缩小内容"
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
              aria-label={`当前内容缩放 ${zoomPercent}%`}
            >
              {zoomPercent}%
            </span>
            <button
              type="button"
              className={tabBtn(false)}
              onClick={() => applyMarkdownZoomAction('in')}
              title="放大内容 (Ctrl+=)"
              aria-label="放大内容"
            >
              <ZoomIn size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={tabBtn(false)}
              onClick={() => applyMarkdownZoomAction('reset')}
              title="复位内容缩放 (Ctrl+0)"
              aria-label="复位内容缩放"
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
        {outlineOpen && <MarkdownOutlineAside onPick={onOutlinePick} />}
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {compareMode ? (
            <CompareView
              baseline={resolvedCompareBaseline}
              currentContent={content}
              diffLayout={diffLayout}
              onlyChanges={onlyChanges}
              onSelectBaselineKind={handleSelectCompareBaselineKind}
              onChangeLayout={(layout) => setDiffLayout(docKeyForStore, layout)}
              onToggleOnlyChanges={() => setOnlyChanges(docKeyForStore, !onlyChanges)}
              onRevertHunk={handleRevertFromCompare}
            />
          ) : markdownEditSurface === 'wysiwyg' ? (
            <div
              ref={wysiwygScrollRef}
              className="flux-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
              }}
            >
              <MdWysiwygEditor
                fileKey={currentFile ?? 'untitled'}
                onMarkdownCommit={setContent}
                theme={theme}
                contentZoom={contentZoom}
                codeFontSize={readingPreferences.codeFontSize}
                outlineTarget={wysiwygOutlineTarget}
              />
            </div>
          ) : (
            <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              <StableEditorPane
                hideFileBar
                onEditorViewChange={handleSourceEditorViewChange}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
