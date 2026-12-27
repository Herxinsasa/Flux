import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import type { ReactCodeMirrorRef } from '@uiw/react-codemirror'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { EditorView as EV } from '@codemirror/view'
import { selectAll } from '@codemirror/commands'
import { foldAll, unfoldAll } from '@codemirror/language'
import { useEditor } from '../../hooks/useEditor'
import { useSelectionHighlight } from '../../hooks/useSelectionHighlight'
import { useJsonFormat } from '../../hooks/useJsonFormat'
import { useEditorStore, EDITOR_MODE_LABEL } from '../../stores/editorStore'
import { useChatStore } from '../../stores/chatStore'
import {
  DEFAULT_READING_PREFERENCES,
  READING_CODE_FONT_SIZE_MAX,
  READING_CODE_FONT_SIZE_MIN,
  useSettingsStore,
} from '../../stores/settingsStore'
import { useLayoutStore } from '../../stores/layoutStore'
import { useFileStore } from '../../stores/fileStore'
import { JsonContextMenu } from './JsonContextMenu'
import { SearchPanel } from './SearchPanel'
import { createReviewAnchor, type ReviewAnchor } from '../../../../shared/review'
import { normalizeDocumentPath } from '../../stores/editorStore'
import { useReviewStore } from '../../stores/reviewStore'
import {
  reviewDecorationField,
  setReviewDecorations,
} from '../../editor/codemirror/reviewDecorations'
import {
  revisionDecorationField,
  setRevisionDecorations,
} from '../../editor/codemirror/revisionDecorations'
import { resolveEffectiveRevisionBaseline, useRevisionStore } from '../../stores/revisionStore'
import { buildDiffHunks } from '../../../../shared/revision-diff'
import { MarkdownContextMenu } from './MarkdownContextMenu'
import { LinkDialog } from './LinkDialog'
import { findMarkdownImageAt, findMarkdownLinkAt, formatMarkdownLink } from './markdownLink'
import { findLinkHrefAtSourceOffset, navigateMarkdownLink } from '../../utils/markdownLinkNavigation'
import { createSourceMarkdownEdit, type MarkdownCommandId } from './sourceMarkdownCommands'
import { registerEditorDraftBuffer } from '../../utils/editorDraftBuffer'
import { WysiwygReviewComposer } from './WysiwygReviewComposer'
import { getMarkdownZoomAction } from '../../hooks/useShortcuts'
import { listenForMarkdownCommands } from './markdownCommandEvents'
import {
  isSupportedImageFile,
  markdownImageSyntax,
  saveMarkdownImages,
} from '../../utils/imageAttachment'
import { editorScrollRatio, editorScrollTopForRatio } from '../../utils/editorScrollPosition'
import { CompareView } from './CompareView'
import { useDocumentCompare } from '../../hooks/useDocumentCompare'
import { tStatic, useT } from '../../utils/i18n'

/* ── Main editor pane ────────────────────────────────────────────── */

export interface EditorPaneProps {
  /** 在 Markdown 单栏内嵌编辑器时隐藏顶部文件名条，避免与外层工具栏重复 */
  hideFileBar?: boolean
  /** 保活隐藏时置为 false，避免与可见视图抢占快捷键/命令 */
  active?: boolean
  /** 暴露底层 CodeMirror 实例，供外部监听真实滚动容器 */
  onEditorViewChange?: (view: EditorView | null) => void
  onLinkNotice?: (message: string) => void
}

export function EditorPane({ hideFileBar = false, active = true, onEditorViewChange, onLinkNotice }: EditorPaneProps) {
  const { t } = useT()
  const { extensions, handleChange: commitContent } = useEditor()
  const editorExtensions = useMemo(() => [...extensions, reviewDecorationField, revisionDecorationField], [extensions])
  const controlledContent = useEditorStore((s) => (s.mode === 'markdown' ? null : s.content))
  const isDirty = useEditorStore((s) => s.isDirty)
  const mode = useEditorStore((s) => s.mode)
  const cursorLine = useEditorStore((s) => s.cursorLine)
  const isReadOnly = useEditorStore((s) => {
    const session = s.activeDocumentPath ? s.documentSessions[s.activeDocumentPath] : undefined
    return session?.sampled === true || s.mode === 'log'
  })
  const setDocumentSelection = useEditorStore((s) => s.setDocumentSelection)
  const setDocumentScrollTop = useEditorStore((s) => s.setDocumentScrollTop)
  const theme = useSettingsStore((s) => s.theme)
  const aiConfigured = useSettingsStore((s) => s.isConfigured)
  const readingPreferences = useSettingsStore((s) => s.readingPreferences)
  const setReadingPreferences = useSettingsStore((s) => s.setReadingPreferences)
  const currentFileName = useFileStore((s) => {
    const f = s.files.find((x) => x.path === s.currentFile)
    return f?.name ?? null
  })
  const currentFile = useFileStore((s) => s.currentFile)
  const compare = useDocumentCompare({ currentFile, allowSnapshot: false })
  const showCompareView = !hideFileBar && mode !== 'markdown' && compare.compareMode
  const reviewPanelOpen = useReviewStore((s) => s.panelOpen)
  const reviewDocument = useReviewStore((s) =>
    currentFile ? s.documents[normalizeDocumentPath(currentFile)] : undefined,
  )
  const docRevisionKey = currentFile ? normalizeDocumentPath(currentFile) : '__untitled__'
  const docRevision = useRevisionStore((s) => s.documents[docRevisionKey])
  const contentForRevision = useEditorStore((s) => s.content)
  const savedSnapshotForRevision = useEditorStore((s) => {
    const key = s.activeDocumentPath
    return key ? (s.documentSessions[key]?.snapshot?.content ?? null) : null
  })
  const locateTick = useReviewStore((s) => s.locateTick)
  const menuUiTick = useEditorStore((s) => s.menuUiTick)
  const markdownCommandTick = useEditorStore((s) => s.markdownCommandTick)
  const jumpOutlineTick = useEditorStore((s) => s.jumpOutlineTick)
  const jumpOutlineLine = useEditorStore((s) => s.jumpOutlineLine)
  const changeHighlightTick = useEditorStore((s) => s.changeHighlightTick)
  const changeHighlightStartLine = useEditorStore((s) => s.changeHighlightStartLine)
  const changeHighlightEndLine = useEditorStore((s) => s.changeHighlightEndLine)
  const editorHydrationEpoch = useEditorStore((s) => s.editorHydrationEpoch)

  const [editorView, setEditorView] = useState<EditorView | null>(null)
  const [showSearch, setShowSearch] = useState(false)
  const [fontSize, setFontSize] = useState(readingPreferences.codeFontSize)
  const editorRef = useRef<ReactCodeMirrorRef>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const cursorLabelRef = useRef<HTMLSpanElement>(null)
  const lastSelectionRef = useRef<{ from: number; to: number } | null>(null)
  const scrollFrameRef = useRef<number | null>(null)
  const restoringScrollRef = useRef(mode === 'markdown')
  const reanchorTimerRef = useRef<number | null>(null)
  const hydratingRef = useRef(false)
  const markdownValueRef = useRef(useEditorStore.getState().content)
  const pendingDraftRef = useRef<string | null>(null)
  const draftTimerRef = useRef<number | null>(null)
  const dirtyMarkedRef = useRef(useEditorStore.getState().isDirty)

  const MIN_FONT_SIZE = READING_CODE_FONT_SIZE_MIN
  const MAX_FONT_SIZE = READING_CODE_FONT_SIZE_MAX
  const DEFAULT_FONT_SIZE = DEFAULT_READING_PREFERENCES.codeFontSize

  useEffect(() => {
    setFontSize(readingPreferences.codeFontSize)
  }, [readingPreferences.codeFontSize])

  useEffect(() => {
    dirtyMarkedRef.current = isDirty
  }, [isDirty])

  // Track last cursorLine we jumped to, to avoid re-jumping on re-renders
  const lastJumpedLineRef = useRef<number>(0)

  // JSON context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    hasSelection: boolean
  } | null>(null)
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [reviewComposer, setReviewComposer] = useState<{
    x: number
    y: number
    anchor: ReviewAnchor
  } | null>(null)
  const [linkDialog, setLinkDialog] = useState<{
    mode: 'insert' | 'edit'
    href: string
    text: string
    from: number
    to: number
  } | null>(null)
  const [linkError, setLinkError] = useState('')
  const { format, compact, error, clearError } = useJsonFormat()

  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
    clearError()
  }, [clearError])

  /* ── Handle line jump (from chat click) with flash highlight ── */

  const handleLineJump = useCallback(
    (line: number) => {
      if (!editorView || line <= 0) return
      const doc = editorView.state.doc
      if (line > doc.lines) return

      lastJumpedLineRef.current = line

      const lineObj = doc.line(line)
      // Scroll the target line to the top of the viewport
      editorView.dispatch({
        effects: EV.scrollIntoView(lineObj.from, { y: 'start' }),
        selection: { anchor: lineObj.from },
      })

      // Add flash-highlight class to the target line's DOM element
      const lineBlock = editorView.dom.querySelector(
        `.cm-line:nth-child(${line})`,
      ) as HTMLElement | null
      if (lineBlock) {
        lineBlock.classList.add('flash-highlight')
        const onEnd = () => {
          lineBlock.classList.remove('flash-highlight')
          lineBlock.removeEventListener('animationend', onEnd)
        }
        lineBlock.addEventListener('animationend', onEnd)
      }
    },
    [editorView],
  )

  const highlightLineRange = useCallback(
    (startLine: number, endLine: number) => {
      if (!editorView || startLine <= 0 || endLine <= 0) return
      const doc = editorView.state.doc
      const start = Math.min(startLine, endLine)
      const end = Math.max(startLine, endLine)
      const cappedEnd = Math.min(end, start + 40)
      const safeStart = Math.min(start, doc.lines)

      const lineObj = doc.line(safeStart)
      editorView.dispatch({
        effects: EV.scrollIntoView(lineObj.from, { y: 'start' }),
        selection: { anchor: lineObj.from },
      })

      for (let n = safeStart; n <= Math.min(cappedEnd, doc.lines); n++) {
        const lineBlock = editorView.dom.querySelector(
          `.cm-line:nth-child(${n})`,
        ) as HTMLElement | null
        if (!lineBlock) continue
        lineBlock.classList.add('flash-highlight')
        const onEnd = () => {
          lineBlock.classList.remove('flash-highlight')
          lineBlock.removeEventListener('animationend', onEnd)
        }
        lineBlock.addEventListener('animationend', onEnd)
      }
    },
    [editorView],
  )

  const isActiveSurface = active && !showCompareView

  // Watch cursorLine store changes (triggered by chat link clicks)
  useEffect(() => {
    if (!isActiveSurface) return
    if (cursorLine > 0 && cursorLine !== lastJumpedLineRef.current) {
      handleLineJump(cursorLine)
    }
  }, [isActiveSurface, cursorLine, handleLineJump])

  // Markdown 大纲点击 → 跳转到对应源码行
  useEffect(() => {
    if (!isActiveSurface) return
    if (jumpOutlineTick === 0) return
    if (jumpOutlineLine > 0) {
      handleLineJump(jumpOutlineLine)
    }
  }, [isActiveSurface, jumpOutlineTick, jumpOutlineLine, handleLineJump])

  // AI 写入确认后：高亮新增/改动文本范围
  useEffect(() => {
    if (!isActiveSurface) return
    if (changeHighlightTick === 0) return
    if (changeHighlightStartLine > 0 && changeHighlightEndLine > 0) {
      highlightLineRange(changeHighlightStartLine, changeHighlightEndLine)
    }
  }, [isActiveSurface, changeHighlightTick, changeHighlightStartLine, changeHighlightEndLine, highlightLineRange])

  /* ── Quote selection action (shared by context menu trigger) ── */

  const quoteSelectionToChat = useCallback(() => {
    const selectedText = useEditorStore.getState().selectedText
    if (selectedText) {
      const lineRange = useEditorStore.getState().selectedLineRange
      useChatStore.getState().appendQuote({
        text: selectedText,
        range: lineRange,
        sourceLabel: currentFileName ?? undefined,
      })
      useLayoutStore.getState().showChat()
    }
  }, [currentFileName])

  const composeReview = useCallback(() => {
    if (!editorView || !currentFile || !contextMenu) return
    const selection = editorView.state.selection.main
    const anchor = createReviewAnchor(editorView.state.doc.toString(), selection.from, selection.to)
    if (anchor) setReviewComposer({ x: contextMenu.x, y: contextMenu.y, anchor })
  }, [contextMenu, currentFile, editorView])

  const runMarkdownCommand = useCallback(
    (command: MarkdownCommandId) => {
    if (!editorView) return
    if (command === 'quote-ai') {
      quoteSelectionToChat()
      return
    }
    if (command === 'comment') {
      composeReview()
      return
    }
    if (command === 'insert-link') {
      const content = editorView.state.doc.toString()
      const selection = editorView.state.selection.main
      const existing = findMarkdownLinkAt(content, selection.from, selection.to)
      // 链接文本含图片时无法安全往返；图片语法内部也不允许插入链接。
      if (existing?.editable === false) return
      if (!existing && findMarkdownImageAt(content, selection.from, selection.to)) return
      const selectedText =
        selection.from === selection.to ? '' : content.slice(selection.from, selection.to)
      setLinkError('')
      setLinkDialog({
        mode: existing ? 'edit' : 'insert',
        href: existing?.href || 'https://',
        text: existing?.text || selectedText || '链接文本',
        from: existing?.from ?? selection.from,
        to: existing?.to ?? selection.to,
      })
      return
    }
    const selection = editorView.state.selection.main
      const edit = createSourceMarkdownEdit(
        command,
        editorView.state.doc.toString(),
        selection.from,
        selection.to,
      )
    if (!edit) return
    editorView.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: edit.selection,
    })
    editorView.focus()
    },
    [composeReview, editorView, quoteSelectionToChat],
  )

  const submitLink = useCallback(
    (value: { href: string; text: string }) => {
      if (!editorView || !linkDialog) return
      const content = editorView.state.doc.toString()
      const currentLink = findMarkdownLinkAt(content, linkDialog.from, linkDialog.to)
      if (
        currentLink?.editable === false ||
        findMarkdownImageAt(content, linkDialog.from, linkDialog.to)
      ) {
        setLinkError('不能在此位置插入链接')
        return
      }
      const insert = formatMarkdownLink(value.text, value.href)
      try {
        editorView.dispatch({
          changes: { from: linkDialog.from, to: linkDialog.to, insert },
          selection: { anchor: linkDialog.from + insert.length },
        })
      } catch {
        setLinkError('插入链接失败，请重试')
        return
      }
      editorView.focus()
      setLinkDialog(null)
      setLinkError('')
    },
    [editorView, linkDialog],
  )

  useEffect(() => {
    setLinkDialog(null)
    setLinkError('')
  }, [currentFile])

  useEffect(() => {
    if (!isActiveSurface || mode !== 'markdown' || isReadOnly) return
    return listenForMarkdownCommands(runMarkdownCommand)
  }, [isActiveSurface, isReadOnly, mode, runMarkdownCommand])

  const scheduleReviewReanchor = useCallback(() => {
    if (!currentFile || !reviewDocument?.sidecar.comments.length) return
    if (reanchorTimerRef.current != null) window.clearTimeout(reanchorTimerRef.current)
    reanchorTimerRef.current = window.setTimeout(() => {
      if (useFileStore.getState().currentFile === currentFile) {
        useReviewStore.getState().reanchorDocument(currentFile, useEditorStore.getState().content)
      }
    }, 400)
  }, [currentFile, reviewDocument?.sidecar.comments.length])

  const flushPendingDraft = useCallback(() => {
    if (draftTimerRef.current != null) {
      window.clearTimeout(draftTimerRef.current)
      draftTimerRef.current = null
    }
    const pending = pendingDraftRef.current
    if (pending == null) return
    pendingDraftRef.current = null
    commitContent(pending)
    scheduleReviewReanchor()
  }, [commitContent, scheduleReviewReanchor])

  const clearPendingDraft = useCallback(() => {
    if (draftTimerRef.current != null) window.clearTimeout(draftTimerRef.current)
    draftTimerRef.current = null
    pendingDraftRef.current = null
  }, [])

  useEffect(() => {
    const unregister = registerEditorDraftBuffer({
      flush: flushPendingDraft,
      clear: clearPendingDraft,
    })
    return () => {
      flushPendingDraft()
      unregister()
    }
  }, [clearPendingDraft, flushPendingDraft])

  const handleEditorChange = useCallback(
    (value: string) => {
    if (hydratingRef.current) return
    if (!dirtyMarkedRef.current && value === useEditorStore.getState().content) {
      markdownValueRef.current = value
      return
    }
    markdownValueRef.current = value
    if (mode !== 'markdown') {
      commitContent(value)
      return
    }
    pendingDraftRef.current = value
    if (!dirtyMarkedRef.current) {
      dirtyMarkedRef.current = true
      useEditorStore.getState().markDocumentDirty()
    }
    if (draftTimerRef.current != null) window.clearTimeout(draftTimerRef.current)
    draftTimerRef.current = window.setTimeout(flushPendingDraft, 160)
    },
    [commitContent, flushPendingDraft, mode],
  )

  // Right-click handler — show context menu based on mode and selection
  const handleEditorContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!editorView) return
      let selection = editorView.state.selection.main
      const position = editorView.posAtCoords({ x: e.clientX, y: e.clientY })
      if (
        position != null &&
        (selection.empty || position < selection.from || position > selection.to)
      ) {
        editorView.dispatch({ selection: { anchor: position } })
        selection = editorView.state.selection.main
      }
      const hasSelection = !selection.empty
      if (mode === 'json') {
        e.preventDefault()
        setContextMenu({ x: e.clientX, y: e.clientY, hasSelection })
      } else if (mode === 'markdown') {
        e.preventDefault()
        setContextMenu({ x: e.clientX, y: e.clientY, hasSelection })
      }
    },
    [mode, editorView],
  )

  useEffect(() => {
    if (!isActiveSurface) {
      setShowSearch(false)
      return
    }
    if (!editorView) return
    if (mode === 'markdown') {
      const state = useEditorStore.getState()
      const next = state.content
      clearPendingDraft()
      dirtyMarkedRef.current = state.isDirty
      markdownValueRef.current = next
      if (editorView.state.doc.toString() !== next) {
        hydratingRef.current = true
        editorView.dispatch({ changes: { from: 0, to: editorView.state.doc.length, insert: next } })
        hydratingRef.current = false
      }
      const session = state.activeDocumentPath
        ? state.documentSessions[state.activeDocumentPath]
        : undefined
      if (session) {
        restoringScrollRef.current = true
        editorView.requestMeasure({
          read: (view) =>
            session.scrollRatio != null
              ? editorScrollTopForRatio(view.scrollDOM, session.scrollRatio)
              : session.scrollTop,
          write: (scrollTop, view) => {
            view.scrollDOM.scrollTop = scrollTop
            window.requestAnimationFrame(() => {
              restoringScrollRef.current = false
            })
          },
        })
        return
      }
    }
    editorView.requestMeasure()
  }, [clearPendingDraft, editorView, isActiveSurface, mode])

  // Ctrl+F / Ctrl+Plus / Ctrl+Minus / Ctrl+0 快捷键
  useEffect(() => {
    if (!isActiveSurface) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault()
        setShowSearch(true)
      }
      const zoomAction = getMarkdownZoomAction(e)
      if (mode !== 'markdown' && zoomAction) {
        e.preventDefault()
        const next =
          zoomAction === 'reset'
            ? DEFAULT_FONT_SIZE
            : Math.min(
                MAX_FONT_SIZE,
                Math.max(MIN_FONT_SIZE, fontSize + (zoomAction === 'in' ? 1 : -1)),
              )
        setReadingPreferences({ codeFontSize: next })
      }
      if (e.key === 'Escape' && showSearch) {
        setShowSearch(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isActiveSurface, showSearch, fontSize, mode, setReadingPreferences])

  // onCreateEditor gives us the view immediately
  const handleCreateEditor = useCallback(
    (view: EditorView) => {
      setEditorView(view)
      const state = useEditorStore.getState()
      const activeSession = state.activeDocumentPath
        ? state.documentSessions[state.activeDocumentPath]
        : undefined
      if (!activeSession?.selection) {
        window.getSelection?.()?.removeAllRanges()
      }
      if (mode === 'markdown') {
        const next = useEditorStore.getState().content
        clearPendingDraft()
        dirtyMarkedRef.current = useEditorStore.getState().isDirty
        markdownValueRef.current = next
        if (view.state.doc.toString() !== next) {
          hydratingRef.current = true
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
          hydratingRef.current = false
        }
      }
    },
    [clearPendingDraft, mode],
  )

  useEffect(() => {
    if (!editorView || mode !== 'markdown') return
    const next = useEditorStore.getState().content
    clearPendingDraft()
    dirtyMarkedRef.current = useEditorStore.getState().isDirty
    markdownValueRef.current = next
    if (editorView.state.doc.toString() === next) return
    hydratingRef.current = true
    editorView.dispatch({ changes: { from: 0, to: editorView.state.doc.length, insert: next } })
    hydratingRef.current = false
  }, [clearPendingDraft, editorHydrationEpoch, editorView, mode])

  const insertImageFiles = useCallback(
    async (files: File[], position?: number) => {
    if (mode !== 'markdown' || isReadOnly || !currentFile || !editorView) return false
      setAttachmentError(null)
      const result = await saveMarkdownImages(currentFile, files)
      if (result.error) setAttachmentError(result.error)
      if (result.images.length === 0) return true
      if (useFileStore.getState().currentFile !== currentFile) return true
      const selection = editorView.state.selection.main
      const from = position ?? selection.from
      const to = position == null ? selection.to : from
      const insert = result.images.map(markdownImageSyntax).join('\n')
      editorView.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
      })
      editorView.focus()
      return true
    },
    [currentFile, editorView, isReadOnly, mode],
  )

  const handleImagePaste = useCallback(
    (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files)
      if (!files.some(isSupportedImageFile)) return
    event.preventDefault()
    void insertImageFiles(files)
    },
    [insertImageFiles],
  )

  const handleImageDrop = useCallback(
    (event: React.DragEvent) => {
    const files = Array.from(event.dataTransfer.files)
      if (!files.some(isSupportedImageFile)) return
    event.preventDefault()
      const position = editorView?.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined
      void insertImageFiles(files, position)
    },
    [editorView, insertImageFiles],
  )

  useEffect(() => {
    onEditorViewChange?.(editorView)
    return () => {
      onEditorViewChange?.(null)
    }
  }, [editorView, onEditorViewChange])

  /* 菜单栏：查找 / 全选 */
  useEffect(() => {
    if (!isActiveSurface) return
    const action = useEditorStore.getState().menuAction
    if (!action) return
    if (!editorView) {
      useEditorStore.getState().clearMenuAction()
      return
    }
    if (action === 'select-all') {
      selectAll(editorView)
    }
    useEditorStore.getState().clearMenuAction()
  }, [isActiveSurface, menuUiTick, editorView])

  /* 菜单栏与右键菜单共享同一 Markdown 命令。 */
  useEffect(() => {
    if (!isActiveSurface) return
    const command = useEditorStore.getState().markdownCommand
    if (!command) return
    if (mode !== 'markdown') {
      useEditorStore.getState().clearMarkdownCommand()
      return
    }
    if (!editorView) return
    runMarkdownCommand(command)
    useEditorStore.getState().clearMarkdownCommand()
  }, [isActiveSurface, markdownCommandTick, editorView, mode, runMarkdownCommand])

  // Sync selection highlight to editor store
  useSelectionHighlight(editorView)

  useEffect(
    () => () => {
    if (reanchorTimerRef.current != null) window.clearTimeout(reanchorTimerRef.current)
    if (scrollFrameRef.current != null) window.cancelAnimationFrame(scrollFrameRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!editorView) return
    editorView.dispatch({
      effects: setReviewDecorations.of(
        reviewPanelOpen ? (reviewDocument?.sidecar.comments ?? []) : [],
      ),
    })
  }, [editorView, reviewDocument?.sidecar.comments, reviewPanelOpen])

  useEffect(() => {
    if (!isActiveSurface || !editorView || mode !== 'markdown') return
    if (!docRevision || !docRevision.tracking || docRevision.markupView === 'none') {
      setRevisionDecorations(editorView, {
        tracking: false,
        markupView: 'none',
        hunks: [],
        activeHunkId: null,
      })
      return
    }
    const baseline = resolveEffectiveRevisionBaseline(docRevision, savedSnapshotForRevision)
    const hunks = baseline !== null ? buildDiffHunks(baseline, contentForRevision) : []
    setRevisionDecorations(editorView, {
      tracking: docRevision.tracking,
      markupView: docRevision.markupView,
      hunks,
      activeHunkId: docRevision.activeHunkId,
    })
  }, [contentForRevision, docRevision, editorView, isActiveSurface, mode, savedSnapshotForRevision])

  useEffect(() => {
    if (!editorView || mode !== 'markdown') return
    const onClick = (event: MouseEvent) => {
      const target = (event.target as HTMLElement | null)?.closest?.('[data-revision-hunk-id]') as HTMLElement | null
      const hunkId = target?.dataset.revisionHunkId
      if (!hunkId) return
      useRevisionStore.getState().setActiveHunkId(currentFile ?? '__untitled__', hunkId)
    }
    editorView.dom.addEventListener('click', onClick)
    return () => editorView.dom.removeEventListener('click', onClick)
  }, [currentFile, editorView, mode])

  // 双击跳转（locateTick 驱动）：单击选中（activeCommentId）只作用于面板高亮，不触发跳转。
  // 用 ref 记录已处理的 tick，避免 reviewDocument.comments 变化（编辑 reanchor）时 effect 重跑导致误跳。
  const lastLocateTickRef = useRef(0)
  useEffect(() => {
    if (!editorView || locateTick === 0 || locateTick === lastLocateTickRef.current) return
    lastLocateTickRef.current = locateTick
    const activeCommentId = useReviewStore.getState().activeCommentId
    if (!activeCommentId) return
    const comment = reviewDocument?.sidecar.comments.find((item) => item.id === activeCommentId)
    if (
      !comment ||
      comment.anchorStatus === 'orphaned' ||
      comment.anchor.end > editorView.state.doc.length
    )
      return
    editorView.dispatch({
      effects: EV.scrollIntoView(comment.anchor.start, { y: 'center' }),
      selection: { anchor: comment.anchor.start, head: comment.anchor.end },
    })
    editorView.focus()
  }, [locateTick, editorView, reviewDocument?.sidecar.comments])

  // Track cursor position from CM6 updates
  const handleUpdate = useCallback(
    (update: ViewUpdate) => {
    const head = update.state.selection.main.head
    const line = update.state.doc.lineAt(head)
      if (cursorLabelRef.current)
        cursorLabelRef.current.textContent = tStatic(
          `第 ${line.number} 行，第 ${head - line.from + 1} 列`,
          `Ln ${line.number}, Col ${head - line.from + 1}`,
        )
    const selection = update.state.selection.main
    const nextSelection = selection.empty ? null : { from: selection.from, to: selection.to }
    const previous = lastSelectionRef.current
    if (previous?.from !== nextSelection?.from || previous?.to !== nextSelection?.to) {
      lastSelectionRef.current = nextSelection
      setDocumentSelection(nextSelection ?? undefined)
    }
    },
    [setDocumentSelection],
  )

  useEffect(() => {
    if (!editorView) return
    const persistScrollPosition = () => {
      if (mode === 'markdown' && restoringScrollRef.current) return
      const scrollElement = editorView.scrollDOM
      setDocumentScrollTop(
        scrollElement.scrollTop,
        mode === 'markdown' ? editorScrollRatio(scrollElement) : undefined,
      )
    }
    const onScroll = () => {
      if (mode === 'markdown' && restoringScrollRef.current) return
      if (scrollFrameRef.current != null) return
      scrollFrameRef.current = window.requestAnimationFrame(() => {
        scrollFrameRef.current = null
        persistScrollPosition()
      })
    }
    editorView.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      editorView.scrollDOM.removeEventListener('scroll', onScroll)
      if (scrollFrameRef.current != null) {
        window.cancelAnimationFrame(scrollFrameRef.current)
        scrollFrameRef.current = null
      }
      if (editorView.scrollDOM.isConnected) persistScrollPosition()
    }
  }, [editorView, mode, setDocumentScrollTop])

  useEffect(() => {
    if (!editorView) return
    const state = useEditorStore.getState()
    const session = state.activeDocumentPath
      ? state.documentSessions[state.activeDocumentPath]
      : undefined
    if (!session) return
    restoringScrollRef.current = mode === 'markdown'
    if (session.selection) {
      const max = editorView.state.doc.length
      editorView.dispatch({
        selection: {
          anchor: Math.min(session.selection.from, max),
          head: Math.min(session.selection.to, max),
        },
      })
    }
    let releaseFrame: number | null = null
    editorView.requestMeasure({
      read: (view) =>
        mode === 'markdown' && session.scrollRatio != null
          ? editorScrollTopForRatio(view.scrollDOM, session.scrollRatio)
          : session.scrollTop,
      write: (scrollTop, view) => {
        view.scrollDOM.scrollTop = scrollTop
        releaseFrame = window.requestAnimationFrame(() => {
          restoringScrollRef.current = false
          releaseFrame = null
        })
      },
    })
    return () => {
      if (releaseFrame != null) window.cancelAnimationFrame(releaseFrame)
    }
  }, [editorView, editorHydrationEpoch, mode])

  const currentFileExt = useMemo(() => {
    if (!currentFile) return ''
    const base = currentFile.split(/[/\\]/).pop() ?? ''
    const dot = base.lastIndexOf('.')
    return dot >= 0 ? base.slice(dot + 1).toLowerCase() : ''
  }, [currentFile])

  return (
    <div
      ref={containerRef}
      className="editor-pane-container"
      data-editor-mode={mode}
      data-file-ext={currentFileExt}
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--bg-viewer)',
        position: 'relative',
        fontSize: `${mode === 'markdown' ? Math.max(8, readingPreferences.bodyFontSize - 1) : fontSize}px`,
        fontFamily: 'var(--font-editor)',
      }}
    >
      {/* Editor mode bar — filename is already shown in bottom StatusBar */}
      {currentFileName && !hideFileBar && mode !== 'markdown' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-viewer)',
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          <div className="flux-segmented-pill">
            <button
              type="button"
              className={`flux-segmented-btn ${!compare.compareMode ? 'is-active' : ''}`}
              onClick={() => compare.setCompareMode(false)}
            >
              {t('编辑', 'Edit')}
            </button>
            <button
              type="button"
              className={`flux-segmented-btn ${compare.compareMode ? 'is-active' : ''}`}
              onClick={() => compare.setCompareMode(true)}
            >
              {t('对比', 'Compare')}
            </button>
          </div>
          {mode === 'json' && !compare.compareMode && (
            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                className="flux-segmented-btn"
                style={{ fontSize: 12, padding: '4px 9px' }}
                onClick={() => {
                  if (editorView) foldAll(editorView)
                }}
                title={t('折叠所有 JSON 节点', 'Fold all JSON nodes')}
              >
                {t('全部折叠', 'Fold All')}
              </button>
              <button
                type="button"
                className="flux-segmented-btn"
                style={{ fontSize: 12, padding: '4px 9px' }}
                onClick={() => {
                  if (editorView) unfoldAll(editorView)
                }}
                title={t('展开所有 JSON 节点', 'Unfold all JSON nodes')}
              >
                {t('全部展开', 'Unfold All')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Keep CodeMirror mounted while CompareView is active for instant switching */}
      {showCompareView && (
        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <CompareView
            baseline={compare.resolvedCompareBaseline}
            currentContent={compare.content}
            diffLayout={compare.diffLayout}
            onlyChanges={compare.onlyChanges}
            showSnapshotOption={false}
            readOnly={isReadOnly}
            onSelectBaselineKind={compare.handleSelectCompareBaselineKind}
            onChangeLayout={compare.setDiffLayout}
            onToggleOnlyChanges={compare.toggleOnlyChanges}
            onRevertHunk={compare.handleRevertFromCompare}
            onApplyToBaseline={compare.handleApplyToBaseline}
          />
        </div>
      )}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          position: 'relative',
          display: showCompareView ? 'none' : 'flex',
          flexDirection: 'column',
        }}
        onContextMenu={handleEditorContextMenu}
        onPaste={handleImagePaste}
        onDrop={handleImageDrop}
        onDragOver={(event) => {
          if (
            Array.from(event.dataTransfer.items).some((item) =>
              (['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as string[]).includes(
                item.type,
              ),
            )
          )
            event.preventDefault()
        }}
      >
        {/* 自定义搜索面板 */}
        {showSearch && <SearchPanel view={editorView} onClose={() => setShowSearch(false)} />}
        {attachmentError && (
          <div className="editor-inline-notice" role="status">
            {attachmentError}
          </div>
        )}

        <div
          style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}
          onMouseDownCapture={(event) => {
            if (mode !== 'markdown' || !(event.ctrlKey || event.metaKey) || event.button !== 0 || !editorView) return
            const offset = editorView.posAtCoords({ x: event.clientX, y: event.clientY })
            if (offset == null) return
            const href = findLinkHrefAtSourceOffset(editorView.state.doc.toString(), offset)
            if (!href) return
            event.preventDefault()
            event.stopPropagation()
          }}
          onClickCapture={(event) => {
            if (mode !== 'markdown' || !(event.ctrlKey || event.metaKey) || event.button !== 0 || !editorView) return
            const offset = editorView.posAtCoords({ x: event.clientX, y: event.clientY })
            if (offset == null) return
            const docText = editorView.state.doc.toString()
            const href = findLinkHrefAtSourceOffset(docText, offset)
            if (!href) return
            event.preventDefault()
            event.stopPropagation()
            void navigateMarkdownLink({
              href,
              currentFile,
              content: docText,
              surface: 'source',
              onJumpSourceLine: handleLineJump,
              onNotice: (message) => {
                if (onLinkNotice) onLinkNotice(message)
                else setAttachmentError(message)
              },
            })
          }}
        >
          <CodeMirror
            ref={editorRef}
            value={controlledContent ?? markdownValueRef.current}
            onChange={handleEditorChange}
            onUpdate={handleUpdate}
            onCreateEditor={handleCreateEditor}
            extensions={editorExtensions}
            editable={!isReadOnly}
            theme={theme === 'light' ? 'light' : 'dark'}
            height="100%"
            style={{ height: '100%' }}
            indentWithTab={true}
            basicSetup={{
              lineNumbers: false,
              foldGutter: false,
              bracketMatching: true,
              closeBrackets: true,
              autocompletion: false,
              highlightSelectionMatches: false,
              search: false,
            }}
            placeholder={
              useEditorStore.getState().content
                ? undefined
                : t('打开或拖入文件后开始编辑（Ctrl+O 打开）', 'Open or drop a file to start editing (Ctrl+O)')
            }
          />
        </div>
      </div>

      {/* Status bar */}
      <div
        className="editor-statusbar"
        style={{
          height: '24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 12px',
          background: 'var(--bg-panel)',
          borderTop: '1px solid var(--border-subtle)',
          fontFamily: 'var(--font-ui)',
          fontSize: '11px',
          color: 'var(--text-tertiary)',
          userSelect: 'none',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
          <span ref={cursorLabelRef}>{t('第 1 行，第 1 列', 'Ln 1, Col 1')}</span>
          <span style={{ color: isDirty ? 'var(--warning)' : 'var(--text-hint)' }}>
            {isDirty ? t('未保存', 'Unsaved') : t('已保存', 'Saved')}
          </span>
          <span style={{ color: 'var(--text-hint)' }}>
            {mode === 'text' ? t('文本', 'Text') : mode === 'log' ? t('日志', 'Log') : EDITOR_MODE_LABEL[mode]}
          </span>
        </div>
        <span
          style={{ color: 'var(--text-hint)', fontSize: '11px' }}
          title={t('Ctrl+Plus 放大，Ctrl+Minus 缩小，Ctrl+0 重置', 'Ctrl+Plus zoom in, Ctrl+Minus zoom out, Ctrl+0 reset')}
        >
          {t('字体', 'Font')} {mode === 'markdown' ? Math.max(8, readingPreferences.bodyFontSize - 1) : fontSize}px
        </span>
      </div>

      {mode === 'markdown' && contextMenu && (
        <MarkdownContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          hasSelection={contextMenu.hasSelection}
          readOnly={isReadOnly}
          aiEnabled={aiConfigured}
          commentEnabled={!!currentFile}
          onClose={closeContextMenu}
          onCommand={runMarkdownCommand}
        />
      )}

      {reviewComposer && currentFile && (
        <WysiwygReviewComposer
        x={reviewComposer.x}
        y={reviewComposer.y}
        onCancel={() => setReviewComposer(null)}
        onSave={async (body) => {
          flushPendingDraft()
            const saved = await useReviewStore
              .getState()
              .addComment(
                currentFile,
                useEditorStore.getState().content,
                reviewComposer.anchor,
                body,
              )
          if (saved) setReviewComposer(null)
          return saved
        }}
        />
      )}

      {linkDialog && (
        <LinkDialog
          open
          mode={linkDialog.mode}
          initialHref={linkDialog.href}
          initialText={linkDialog.text}
          onCancel={() => {
            setLinkDialog(null)
            setLinkError('')
            editorView?.focus()
          }}
          onSubmit={submitLink}
          submitError={linkError}
          onClearSubmitError={() => setLinkError('')}
        />
      )}

      {/* JSON context menu — includes "引用到对话" when selection exists */}
      {mode === 'json' && contextMenu && !contextMenu.hasSelection && (
        <JsonContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={closeContextMenu}
          onFormat={format}
          onCompact={compact}
          onFoldAll={editorView ? () => foldAll(editorView) : undefined}
          onUnfoldAll={editorView ? () => unfoldAll(editorView) : undefined}
          error={error}
          onClearError={clearError}
          hasSelection={contextMenu.hasSelection}
          onQuote={quoteSelectionToChat}
        />
      )}
    </div>
  )
}
