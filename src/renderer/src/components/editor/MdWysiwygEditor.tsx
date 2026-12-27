import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  remarkStringifyOptionsCtx,
  rootCtx,
  serializerCtx,
  type Editor as MilkdownEditor,
} from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import {
  gfm,
  remarkGFMPlugin,
  strikethroughInputRule,
  strikethroughSchema,
} from '@milkdown/kit/preset/gfm'
import { tableBlock, tableBlockConfig, type RenderType } from '@milkdown/kit/component/table-block'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { history } from '@milkdown/kit/plugin/history'
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener'
import { trailing } from '@milkdown/kit/plugin/trailing'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@milkdown/kit/prose/model'
import { markRule } from '@milkdown/kit/prose'
import type { EditorView } from '@milkdown/kit/prose/view'
import { TextSelection } from '@milkdown/kit/prose/state'
import { deleteColumn, deleteRow, selectedRect } from '@milkdown/kit/prose/tables'
import {
  addColAfterCommand,
  addRowAfterCommand,
  selectColCommand,
  setAlignCommand,
} from '@milkdown/kit/preset/gfm'
import { $inputRule, callCommand, replaceAll } from '@milkdown/kit/utils'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns3,
  Minus,
  Plus,
  Rows3,
  TableProperties,
} from 'lucide-react'
import '@milkdown/kit/prose/view/style/prosemirror.css'
import '@milkdown/kit/prose/tables/style/tables.css'
import './MdWysiwygEditor.css'
import type { ReviewAnchor } from '../../../../shared/review'
import { useChatStore } from '../../stores/chatStore'
import { normalizeDocumentPath, useEditorStore } from '../../stores/editorStore'
import { useFileStore } from '../../stores/fileStore'
import { useLayoutStore } from '../../stores/layoutStore'
import { useReviewStore } from '../../stores/reviewStore'
import { DEFAULT_READING_PREFERENCES, useSettingsStore } from '../../stores/settingsStore'
import { MarkdownContextMenu } from './MarkdownContextMenu'
import { LinkDialog } from './LinkDialog'
import type { MarkdownCommandId } from './sourceMarkdownCommands'
import { WysiwygReviewComposer } from './WysiwygReviewComposer'
import { WysiwygSearchPanel, wysiwygSearchPlugin } from './WysiwygSearchPanel'
import { wysiwygMarkdownInputAssist } from './wysiwygMarkdownInputAssist'
import { createWysiwygTaskListPlugin, emptyTaskListRemarkPlugin } from './wysiwygTaskList'
import { applyWysiwygLink, runWysiwygMarkdownCommand } from './wysiwygMarkdownCommands'
import { findWysiwygLinkRange, selectionContainsImage } from './wysiwygLinkRange'
import { resolveSerializedReviewAnchor } from './wysiwygReviewAnchor'
import { mermaidCodeBlockView, refreshMermaidCodeBlockViews } from './mermaidCodeBlockView'
import { wysiwygCodeBlockHighlight } from './wysiwygCodeBlockHighlight'
import {
  frontmatterNode,
  registerFrontmatterParsing,
  registerFrontmatterStringify,
} from './frontmatterNode'
import {
  haveWysiwygReviewDecorationsChanged,
  wysiwygReviewDecorations,
  refreshWysiwygReviewDecorations,
} from './wysiwygReviewDecorations'
import {
  wysiwygRevisionDecorations,
  refreshWysiwygRevisionDecorations,
} from './wysiwygRevisionDecorations'
import { resolveEffectiveRevisionBaseline, useRevisionStore } from '../../stores/revisionStore'
import { buildDiffHunks } from '../../../../shared/revision-diff'
import { findTextRangeInProseMirror } from './wysiwygReviewPosition'
import { plainHeadingText, type MdOutlineItem } from '../../utils/markdownHeadingIds'
import { navigateMarkdownLink } from '../../utils/markdownLinkNavigation'
import { listenForMarkdownCommands } from './markdownCommandEvents'
import {
  hasTrailingMarkdownHardBreak,
  normalizeWysiwygMarkdown,
  preserveTrailingMarkdownHardBreak,
  registerWysiwygLineBreakStringify,
} from './wysiwygLineBreaks'
import { placeTableCaretFromPointer } from './wysiwygTableInteractions'
import { createWysiwygImageView, type WysiwygImagePickRequest } from './wysiwygImageView'
import { isSupportedImageFile, saveMarkdownImages } from '../../utils/imageAttachment'
import {
  captureConnectedEditorScrollPosition,
  editorScrollRatio,
  editorScrollTopForRatio,
  type EditorScrollPosition,
} from '../../utils/editorScrollPosition'
import {
  registerTocStringify,
  tocNode,
  tocNodeView,
  tocRefreshPlugin,
  tocRemarkPlugin,
} from './wysiwygToc'

interface MdWysiwygEditorProps {
  fileKey: string
  onMarkdownCommit: (markdown: string) => void
  theme: 'light' | 'dark'
  contentZoom?: number
  codeFontSize?: number
  outlineTarget?: {
    level: number
    text: string
    occurrence: number
    requestId: number
  } | null
  active?: boolean
  onScrollToHeading?: (item: MdOutlineItem) => void
  onJumpSourceLine?: (line: number) => void
  onLinkNotice?: (message: string) => void
  onRegisterCanonicalGetter?: (getter: (() => string | null) | null) => void
}

interface WysiwygSurfaceState {
  selection: { from: number; to: number } | null
  scrollTop: number
}

const wysiwygSurfaceStates = new Map<string, WysiwygSurfaceState>()

const strictGfm = gfm.filter((plugin) => plugin !== strikethroughInputRule)
const strictStrikethroughInputRule = $inputRule((ctx) =>
  markRule(/(?<!~)(~~)(?![~\s])((?:.+?\S)|[^\s~])\1(?!~)$/, strikethroughSchema.type(ctx)),
)

function getEditorScrollContainer(root: HTMLElement | null): HTMLElement | null {
  return root?.closest<HTMLElement>('.flux-scroll') ?? root
}

function restoreTrailingHardBreak(view: EditorView, markdown: string): void {
  if (!hasTrailingMarkdownHardBreak(markdown)) return
  const lastBlock = view.state.doc.lastChild
  const hardBreak = view.state.schema.nodes.hardbreak
  if (!lastBlock?.isTextblock || !hardBreak || lastBlock.lastChild?.type === hardBreak) return
  const transaction = view.state.tr.setSelection(TextSelection.atEnd(view.state.doc))
  view.dispatch(transaction.replaceSelectionWith(hardBreak.create()))
}

function scrollEditorPositionIntoView(
  view: EditorView,
  root: HTMLElement | null,
  position: number,
): void {
  window.requestAnimationFrame(() => {
    const scrollContainer = getEditorScrollContainer(root)
    if (!scrollContainer) return
    const target = view.nodeDOM(position)
    const targetElement = target instanceof Element ? target : target?.parentElement
    if (targetElement) {
      const targetRect = targetElement.getBoundingClientRect()
      const containerRect = scrollContainer.getBoundingClientRect()
      scrollContainer.scrollTop +=
        targetRect.top - containerRect.top - (containerRect.height - targetRect.height) / 2
      return
    }
    const coords = view.coordsAtPos(position)
    const containerRect = scrollContainer.getBoundingClientRect()
    scrollContainer.scrollTop += coords.top - containerRect.top - containerRect.height / 2
  })
}

/** 按内联子节点拼装标题文本：文本节点取文本、image 节点取 alt（图片无文本内容） */
function headingTextFromNode(node: ProseMirrorNode): string {
  let text = ''
  node.forEach((child) => {
    if (child.isText && child.text) text += child.text
    else if (child.type.name === 'image') text += (child.attrs.alt as string) ?? ''
  })
  return text
}

/** Markdown-first live editor. The store remains the source of truth for saving. */
function MdWysiwygEditorInner({
  fileKey,
  onMarkdownCommit,
  theme,
  contentZoom = 1,
  codeFontSize = DEFAULT_READING_PREFERENCES.codeFontSize,
  outlineTarget,
  active = true,
  onScrollToHeading,
  onJumpSourceLine,
  onLinkNotice,
  onRegisterCanonicalGetter,
}: MdWysiwygEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const pendingImagePositionRef = useRef<number | null>(null)
  const isReadOnlyRef = useRef(false)
  const editorRef = useRef<MilkdownEditor | null>(null)
  const syncExternalMarkdownRef = useRef<(() => void) | null>(null)
  const lifecycleQueueRef = useRef<Promise<void>>(Promise.resolve())
  /** 已创建完成的 editorView；editor 在 create 前/销毁后不可用，统一走此引用避免 .doc 崩溃 */
  const viewRef = useRef<EditorView | null>(null)
  /** 批注高亮订阅（view 就绪后注册，卸载时移除） */
  const unsubscribeReviewRef = useRef<(() => void) | undefined>(undefined)
  const onCommitRef = useRef(onMarkdownCommit)
  const userEditRef = useRef(false)
  const currentFile = useFileStore((state) => state.currentFile)
  const currentFileName = useFileStore((state) => {
    const file = state.files.find((item) => item.path === state.currentFile)
    return file?.name
  })
  const aiConfigured = useSettingsStore((state) => state.isConfigured)
  const locateTick = useReviewStore((state) => state.locateTick)
  const reviewDocument = useReviewStore((state) =>
    currentFile ? state.documents[normalizeDocumentPath(currentFile)] : undefined,
  )
  const markdownCommandTick = useEditorStore((state) => state.markdownCommandTick)
  const isReadOnly = useEditorStore((state) => {
    const session = state.activeDocumentPath
      ? state.documentSessions[state.activeDocumentPath]
      : undefined
    return session?.sampled === true || state.mode === 'log'
  })
  isReadOnlyRef.current = isReadOnly
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    hasSelection: boolean
    selectedText: string
    reviewAnchor: ReviewAnchor | null
  } | null>(null)
  const [reviewComposer, setReviewComposer] = useState<{
    x: number
    y: number
    anchor: ReviewAnchor
  } | null>(null)
  const [tableTools, setTableTools] = useState<{
    left: number
    top: number
    rows: number
    columns: number
    canDeleteRow: boolean
  } | null>(null)
  const [tableSizeOpen, setTableSizeOpen] = useState(false)
  const [viewReady, setViewReady] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [ctrlLinkMode, setCtrlLinkMode] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const [linkDialog, setLinkDialog] = useState<{
    mode: 'insert' | 'edit'
    href: string
    text: string
    range: { from: number; to: number }
  } | null>(null)
  const [linkError, setLinkError] = useState('')

  const openLinkDialog = useCallback(() => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection
    if (selectionContainsImage(view.state.doc, from, to)) return
    const linkType = view.state.schema.marks.link
    const existing = linkType ? findWysiwygLinkRange(view.state.doc, from, to, linkType) : null
    const selectedText = from === to ? '' : view.state.doc.textBetween(from, to, '\n').trim()
    setLinkError('')
    setLinkDialog({
      mode: existing ? 'edit' : 'insert',
      href: existing?.href || 'https://',
      text: existing?.text || selectedText || '链接文本',
      range: existing ? { from: existing.from, to: existing.to } : { from, to },
    })
  }, [])

  const submitLink = useCallback(
    (value: { href: string; text: string }) => {
      const editor = editorRef.current
      if (!editor || !linkDialog) return
      userEditRef.current = true
      const applied = applyWysiwygLink(editor, {
        href: value.href,
        text: value.text,
        range: linkDialog.range,
      })
      if (applied) {
        setLinkDialog(null)
        setLinkError('')
      } else {
        setLinkError('无法在此位置插入链接，请重新选择文本')
      }
    },
    [linkDialog],
  )

  useEffect(() => {
    setLinkDialog(null)
    setLinkError('')
  }, [fileKey])

  // Ctrl+F 打开搜索（仅当前激活表面响应）
  useEffect(() => {
    if (!active) {
      setSearchOpen(false)
      return
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [active])

  // 切回预览态时先同步外部正文改动（源码编辑/对比还原），再恢复滚动位置
  useEffect(() => {
    if (!active) return
    syncExternalMarkdownRef.current?.()
    const scrollContainer = rootRef.current?.closest('.flux-scroll') as HTMLElement | null
    if (!scrollContainer) return
    const state = useEditorStore.getState()
    const saved = state.activeDocumentPath
      ? state.documentSessions[state.activeDocumentPath]
      : undefined
    if (!saved) return
    const frame = window.requestAnimationFrame(() => {
      scrollContainer.scrollTop =
        saved.scrollRatio != null
          ? editorScrollTopForRatio(scrollContainer, saved.scrollRatio)
          : saved.scrollTop
    })
    return () => window.cancelAnimationFrame(frame)
  }, [active])

  useEffect(() => {
    onCommitRef.current = onMarkdownCommit
  }, [onMarkdownCommit])

  const insertImageFiles = useCallback(
    async (files: File[], target?: { position?: number; replace?: boolean }) => {
      if (isReadOnly) return false
      setImageError(null)
      const result = await saveMarkdownImages(currentFile, files)
      if (result.error) setImageError(result.error)
      if (result.images.length === 0) return true
      if (useFileStore.getState().currentFile !== currentFile) return true

      const view = viewRef.current
      const imageType = view?.state.schema.nodes.image
      if (!view || !imageType) return true
      const imageNodes = result.images.map((image) =>
        imageType.create({
          src: image.markdownPath,
          alt: image.alt,
          title: '',
        }),
      )
      let transaction = view.state.tr
      const targetPosition = target?.position

      if (target?.replace && targetPosition != null) {
        const existing = view.state.doc.nodeAt(targetPosition)
        if (existing?.type === imageType) {
          transaction = transaction.setNodeMarkup(targetPosition, imageType, imageNodes[0].attrs)
          let insertAt = targetPosition + existing.nodeSize
          for (const imageNode of imageNodes.slice(1)) {
            transaction = transaction.insert(
              insertAt,
              Fragment.fromArray([view.state.schema.text(' '), imageNode]),
            )
            insertAt += imageNode.nodeSize + 1
          }
        }
      } else {
        if (targetPosition == null) transaction = transaction.deleteSelection()
        const insertAt = targetPosition ?? transaction.selection.from
        const nodes: ProseMirrorNode[] = []
        imageNodes.forEach((imageNode, index) => {
          if (index > 0) nodes.push(view.state.schema.text(' '))
          nodes.push(imageNode)
        })
        transaction = transaction.insert(
          insertAt,
          new Slice(Fragment.fromArray(nodes), 0, 0).content,
        )
      }

      userEditRef.current = true
      view.dispatch(transaction.scrollIntoView())
      view.focus()
      return true
    },
    [currentFile, isReadOnly],
  )

  const requestImagePick = useCallback((request: WysiwygImagePickRequest) => {
    if (isReadOnlyRef.current) return
    pendingImagePositionRef.current = request.position
    if (imageInputRef.current) {
      imageInputRef.current.value = ''
      imageInputRef.current.click()
    }
  }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    setTableTools(null)
    setTableSizeOpen(false)

    let disposed = false
    let unsubscribeStore: (() => void) | undefined
    let scrollContainer: HTMLElement | null = null
    let scrollSaveFrame: number | null = null
    let restoreFrame: number | null = null
    let releaseRestoreFrame: number | null = null
    let restoringScroll = true
    let lastScrollPosition: EditorScrollPosition | null = null
    let lastMarkdown = normalizeWysiwygMarkdown(useEditorStore.getState().content)
    let hydratingMarkdown = true
    userEditRef.current = false
    const markUserEdit = () => {
      userEditRef.current = true
    }
    const markUserEditOnKeyDown = (event: KeyboardEvent) => {
      const key = event.key
      if (
        key === 'Control' ||
        key === 'Meta' ||
        key === 'Shift' ||
        key === 'Alt' ||
        key === 'AltGraph' ||
        key === 'CapsLock' ||
        key === 'Escape' ||
        key === 'ArrowUp' ||
        key === 'ArrowDown' ||
        key === 'ArrowLeft' ||
        key === 'ArrowRight' ||
        key === 'Home' ||
        key === 'End' ||
        key === 'PageUp' ||
        key === 'PageDown' ||
        /^F\d{1,2}$/.test(key)
      ) {
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        const lower = key.toLowerCase()
        // Only treat actual editing shortcuts as user edits; ignore Ctrl+Click prep, Ctrl+C/F/A/S/zoom, etc.
        if (
          lower !== 'x' &&
          lower !== 'v' &&
          lower !== 'z' &&
          lower !== 'y' &&
          lower !== 'b' &&
          lower !== 'i' &&
          lower !== 'u' &&
          lower !== 'k' &&
          key !== 'Backspace' &&
          key !== 'Delete' &&
          key !== 'Enter'
        ) {
          return
        }
      }
      userEditRef.current = true
    }
    const placeTableCaret = (event: PointerEvent) => {
      const view = viewRef.current
      if (view) placeTableCaretFromPointer(view, event)
    }
    const captureScrollPosition = () => {
      lastScrollPosition = captureConnectedEditorScrollPosition(
        scrollContainer,
        lastScrollPosition,
      )
      return lastScrollPosition
    }
    const writeSurfaceState = (persistSharedScroll: boolean) => {
      const view = viewRef.current
      if (!view) return
      const scrollPosition = captureScrollPosition()
      const scrollTop =
        scrollPosition?.scrollTop ?? wysiwygSurfaceStates.get(fileKey)?.scrollTop ?? 0
      wysiwygSurfaceStates.set(fileKey, {
        selection: { from: view.state.selection.from, to: view.state.selection.to },
        scrollTop,
      })
      if (persistSharedScroll && scrollPosition && !restoringScroll) {
        useEditorStore
          .getState()
          .setDocumentScrollTop(scrollTop, scrollPosition.scrollRatio)
      }
    }
    const saveSurfaceState = () => writeSurfaceState(true)
    const scheduleSurfaceStateSave = () => {
      if (restoringScroll) return
      captureScrollPosition()
      if (scrollSaveFrame != null) return
      scrollSaveFrame = window.requestAnimationFrame(() => {
        scrollSaveFrame = null
        saveSurfaceState()
      })
    }
    const restoreSurfaceState = () => {
      const view = viewRef.current
      const saved = wysiwygSurfaceStates.get(fileKey)
      if (!view) return
      if (saved) {
        try {
          const maxPosition = Math.max(1, view.state.doc.content.size)
          const from = Math.min(Math.max(1, saved.selection?.from ?? 1), maxPosition)
          const to = Math.min(Math.max(from, saved.selection?.to ?? from), maxPosition)
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
        } catch {
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(1))))
        }
      } else {
        // 首次打开文档时清空残留的浏览器原生选区（避免双击打开时误全选文档内容）
        window.getSelection?.()?.removeAllRanges()
      }
      let attempts = 0
      let previousScrollMaximum = -1
      let stableLayoutFrames = 0
      const restoreWhenLayoutReady = () => {
        restoreFrame = window.requestAnimationFrame(() => {
          restoreFrame = null
          const currentScrollContainer = scrollContainer
          if (!currentScrollContainer) {
            restoringScroll = false
            return
          }
          const editorState = useEditorStore.getState()
          const session = editorState.activeDocumentPath
            ? editorState.documentSessions[editorState.activeDocumentPath]
            : undefined
          const ratio = session?.scrollRatio
          const scrollMaximum = Math.max(
            0,
            currentScrollContainer.scrollHeight - currentScrollContainer.clientHeight,
          )

          if (ratio != null && ratio > 0) {
            stableLayoutFrames =
              scrollMaximum > 0 && Math.abs(scrollMaximum - previousScrollMaximum) < 1
                ? stableLayoutFrames + 1
                : 0
            previousScrollMaximum = scrollMaximum
            if ((scrollMaximum === 0 || stableLayoutFrames < 2) && attempts < 12) {
              attempts += 1
              restoreWhenLayoutReady()
              return
            }
          }

          currentScrollContainer.scrollTop =
            ratio != null
              ? editorScrollTopForRatio(currentScrollContainer, ratio)
              : saved?.scrollTop ?? 0
          lastScrollPosition = {
            scrollTop: currentScrollContainer.scrollTop,
            scrollRatio: editorScrollRatio(currentScrollContainer),
          }
          releaseRestoreFrame = window.requestAnimationFrame(() => {
            restoringScroll = false
            releaseRestoreFrame = null
          })
        })
      }
      restoreWhenLayoutReady()
    }

    const taskListPlugin = createWysiwygTaskListPlugin(() => {
      userEditRef.current = true
    })
    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root)
        ctx.set(defaultValueCtx, lastMarkdown)
        ctx.set(remarkGFMPlugin.options.key, { singleTilde: false })
        ctx.set(tableBlockConfig.key, {
          renderButton: (type: RenderType) =>
            ({
              add_row: '+',
              add_col: '+',
              delete_row: '−',
              delete_col: '−',
              align_col_left: 'L',
              align_col_center: 'C',
              align_col_right: 'R',
              col_drag_handle: '⋮',
              row_drag_handle: '⋯',
            })[type],
        })
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => {
          const lastBlock = viewRef.current?.state.doc.lastChild
          const normalizedMarkdown = normalizeWysiwygMarkdown(
            preserveTrailingMarkdownHardBreak(
              markdown,
              lastBlock?.lastChild?.type.name === 'hardbreak',
            ),
          )
          if (disposed || normalizedMarkdown === lastMarkdown) return
          if (hydratingMarkdown) return
          if (!userEditRef.current && !useEditorStore.getState().isDirty) {
            lastMarkdown = normalizedMarkdown
            return
          }
          lastMarkdown = normalizedMarkdown
          onCommitRef.current(normalizedMarkdown)
        })
        // frontmatter：解析（remark-frontmatter）与序列化（remark-stringify handler）对称接入，
        // 避免 `---` 被解析为 hr + setext 标题
        registerFrontmatterParsing(ctx)
        registerFrontmatterStringify(ctx)
        registerWysiwygLineBreakStringify(ctx)
        registerTocStringify(ctx)
        ctx.update(remarkStringifyOptionsCtx, (prev) => ({
          ...prev,
          bullet: '-',
          rule: '-',
          listItemIndent: 'one',
          emphasis: '*',
          strong: '*',
        }))
      })
      // 任务列表键盘处理需先于 commonmark 的通用列表 Enter 快捷键注册。
      .use(taskListPlugin)
      .use(commonmark)
      .use(tocNode)
      .use(tocRemarkPlugin)
      .use(strictGfm)
      .use(strictStrikethroughInputRule)
      .use(emptyTaskListRemarkPlugin)
      .use(tableBlock)
      .use(listener)
      .use(history)
      .use(clipboard)
      .use(trailing)
      .use(mermaidCodeBlockView)
      .use(wysiwygCodeBlockHighlight)
      .use(
        createWysiwygImageView({
          baseFilePath: currentFile,
          onPick: requestImagePick,
          isReadOnly: () => isReadOnlyRef.current,
        }),
      )
      .use(frontmatterNode)
      .use(tocNodeView)
      .use(tocRefreshPlugin)
      .use(wysiwygReviewDecorations)
      .use(wysiwygRevisionDecorations)
      .use(wysiwygSearchPlugin)
      .use(wysiwygMarkdownInputAssist)

    let createStarted = false
    let destroyPromise: Promise<void> | null = null
    const destroyEditor = (): Promise<void> => {
      if (!createStarted) return Promise.resolve()
      if (!destroyPromise) {
        destroyPromise = Promise.resolve()
          .then(() => editor.destroy())
          .catch((error: unknown) => {
            console.error(`[MdWysiwygEditor] editor.destroy 失败 fileKey=${fileKey}`, error)
          })
      }
      return destroyPromise
    }

    const createEditor = async (): Promise<void> => {
      if (disposed) return
      createStarted = true
      editorRef.current = editor
      try {
        await editor.create()
        if (disposed) {
          await destroyEditor()
          return
        }
        const latestMarkdown = normalizeWysiwygMarkdown(useEditorStore.getState().content)
        try {
          viewRef.current = editor.ctx.get(editorViewCtx)
          viewRef.current.dom.spellcheck = false
        } catch {
          viewRef.current = null
        }
        // 文件读取可能先于 Milkdown 初始化完成；补齐订阅建立前错过的正文快照。
        if (latestMarkdown !== lastMarkdown) {
          lastMarkdown = latestMarkdown
          editor.action(replaceAll(latestMarkdown, true))
        }
        if (viewRef.current) restoreTrailingHardBreak(viewRef.current, latestMarkdown)
        hydratingMarkdown = false
        // view 就绪后触发跳转 effect 补执行（初始化窗口期内的双击/大纲点击不再丢失）
        if (viewRef.current) {
          setViewReady(true)
          onRegisterCanonicalGetter?.(() => {
            if (disposed || !viewRef.current) return null
            try {
              const serializer = editor.ctx.get(serializerCtx)
              const serialized = serializer(viewRef.current.state.doc)
              const lastBlock = viewRef.current.state.doc.lastChild
              return normalizeWysiwygMarkdown(
                preserveTrailingMarkdownHardBreak(
                  serialized,
                  lastBlock?.lastChild?.type.name === 'hardbreak',
                ),
              )
            } catch {
              return null
            }
          })
          scrollContainer = root.closest<HTMLElement>('.flux-scroll')
          restoreSurfaceState()
          root.addEventListener('keyup', saveSurfaceState)
          root.addEventListener('mouseup', saveSurfaceState)
          root.addEventListener('focusout', saveSurfaceState)
          root.addEventListener('beforeinput', markUserEdit)
          root.addEventListener('keydown', markUserEditOnKeyDown)
          root.addEventListener('paste', markUserEdit)
          root.addEventListener('drop', markUserEdit)
          root.addEventListener('pointerdown', placeTableCaret, true)
          scrollContainer?.addEventListener('scroll', scheduleSurfaceStateSave, { passive: true })
        }
        const syncLatestFromStore = () => {
          if (disposed) return
          const hydratedMarkdown = normalizeWysiwygMarkdown(useEditorStore.getState().content)
          if (hydratedMarkdown === lastMarkdown) return
          lastMarkdown = hydratedMarkdown
          hydratingMarkdown = true
          try {
            editor.action(replaceAll(hydratedMarkdown, true))
            if (viewRef.current) restoreTrailingHardBreak(viewRef.current, hydratedMarkdown)
          } finally {
            hydratingMarkdown = false
          }
        }
        syncExternalMarkdownRef.current = syncLatestFromStore
        unsubscribeStore = useEditorStore.subscribe((state, previousState) => {
          if (state.editorHydrationEpoch === previousState.editorHydrationEpoch) return
          syncLatestFromStore()
        })
        // 批注高亮：批注列表变化时刷新装饰
        let decorationComments: ReviewComment[] = []
        const refreshDecorations = (force = false) => {
          if (disposed || !viewRef.current) return
          const document =
            useReviewStore.getState().documents[normalizeDocumentPath(currentFile ?? '')]
          const comments = document?.sidecar.comments ?? []
          if (!force && !haveWysiwygReviewDecorationsChanged(decorationComments, comments)) return
          decorationComments = comments
          refreshWysiwygReviewDecorations(viewRef.current, comments)
        }
        const unsubscribeReview = useReviewStore.subscribe((state, previousState) => {
          if (state.documents === previousState.documents) return
          refreshDecorations()
        })
        unsubscribeReviewRef.current = unsubscribeReview
        refreshDecorations(true)
      } catch (error: unknown) {
        if (disposed) {
          await destroyEditor()
          return
        }
        console.error(`[MdWysiwygEditor] editor.create 失败 fileKey=${fileKey}`, error)
        setViewReady(false)
        useEditorStore.getState().setMarkdownEditSurface('source')
        await destroyEditor()
      }
    }

    const queueCreate = lifecycleQueueRef.current
      .catch((error: unknown) => {
        console.error(`[MdWysiwygEditor] lifecycle queue 失败 fileKey=${fileKey}`, error)
      })
      .then(createEditor)
    lifecycleQueueRef.current = queueCreate.catch((error: unknown) => {
      console.error(`[MdWysiwygEditor] lifecycle task 失败 fileKey=${fileKey}`, error)
    })

    return () => {
      writeSurfaceState(false)
      if (scrollSaveFrame != null) window.cancelAnimationFrame(scrollSaveFrame)
      if (restoreFrame != null) window.cancelAnimationFrame(restoreFrame)
      if (releaseRestoreFrame != null) window.cancelAnimationFrame(releaseRestoreFrame)
      root.removeEventListener('keyup', saveSurfaceState)
      root.removeEventListener('mouseup', saveSurfaceState)
      root.removeEventListener('focusout', saveSurfaceState)
      root.removeEventListener('beforeinput', markUserEdit)
      root.removeEventListener('keydown', markUserEditOnKeyDown)
      root.removeEventListener('paste', markUserEdit)
      root.removeEventListener('drop', markUserEdit)
      root.removeEventListener('pointerdown', placeTableCaret, true)
      scrollContainer?.removeEventListener('scroll', scheduleSurfaceStateSave)
      disposed = true
      syncExternalMarkdownRef.current = null
      unsubscribeStore?.()
      unsubscribeReviewRef.current?.()
      unsubscribeReviewRef.current = undefined
      if (editorRef.current === editor) {
        editorRef.current = null
        viewRef.current = null
      }
      onRegisterCanonicalGetter?.(null)
      setViewReady(false)
      const queueDestroy = lifecycleQueueRef.current
        .catch((error: unknown) => {
          console.error(`[MdWysiwygEditor] lifecycle queue 失败 fileKey=${fileKey}`, error)
        })
        .then(destroyEditor)
      lifecycleQueueRef.current = queueDestroy.catch((error: unknown) => {
        console.error(`[MdWysiwygEditor] lifecycle destroy 失败 fileKey=${fileKey}`, error)
      })
    }
  }, [fileKey])

  useEffect(() => {
    if (!viewReady) return
    refreshMermaidCodeBlockViews(theme === 'dark' ? 'dark' : 'default')
  }, [theme, viewReady])

  useEffect(() => {
    if (!active) return
    return listenForMarkdownCommands((command) => {
      const editor = editorRef.current
      if (!editor || isReadOnly) return
      if (command === 'insert-link') {
        openLinkDialog()
        return
      }
      userEditRef.current = true
      runWysiwygMarkdownCommand(editor, command)
    })
  }, [active, isReadOnly, openLinkDialog])

  const refreshTableTools = useCallback(() => {
    const root = rootRef.current
    if (!root) return
    const view = viewRef.current
    if (!view) return
    const { $from } = view.state.selection
    let tableDepth = -1
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === 'table') {
        tableDepth = depth
        break
      }
    }
    if (tableDepth < 0) {
      setTableTools(null)
      setTableSizeOpen(false)
      return
    }
    const tableNode = $from.node(tableDepth)
    const tableDom = view.nodeDOM($from.before(tableDepth)) as HTMLElement | null
    const block = tableDom?.closest<HTMLElement>('.milkdown-table-block') ?? tableDom
    if (!block) return
    const positioningHost = root.parentElement ?? root
    const hostRect = positioningHost.getBoundingClientRect()
    const tableRect = block.getBoundingClientRect()
    let canDeleteRow = false
    try {
      const rect = selectedRect(view.state)
      const selectedRowCount = rect.bottom - rect.top
      // Milkdown 表格 schema 要求保留表头行（row 0）且至少保留 1 行数据行
      canDeleteRow = tableNode.childCount > 2 && rect.top > 0 && selectedRowCount < tableNode.childCount - 1
    } catch {
      canDeleteRow = false
    }
    setTableTools({
      left: Math.max(4, tableRect.left - hostRect.left),
      top: Math.max(4, tableRect.top - hostRect.top),
      rows: tableNode.childCount,
      columns: tableNode.firstChild?.childCount ?? 0,
      canDeleteRow,
    })
  }, [])

  const runTableCommand = useCallback(
    (
      command:
        | 'add-row'
        | 'remove-row'
        | 'add-column'
        | 'remove-column'
        | 'left'
        | 'center'
        | 'right',
    ) => {
      const editor = editorRef.current
      if (!editor) return
      userEditRef.current = true
      if (command === 'add-row') editor.action(callCommand(addRowAfterCommand.key))
      else if (command === 'add-column') editor.action(callCommand(addColAfterCommand.key))
      else if (command === 'left' || command === 'center' || command === 'right') {
        const view = viewRef.current
        if (!view) return
        const originPos = view.state.selection.from
        let rect: ReturnType<typeof selectedRect>
        try {
          rect = selectedRect(view.state)
        } catch {
          return
        }
        // 对齐需同步更新表头列对齐属性，避免被 keepTableAlignPlugin 按表头覆写回弹
        for (let col = rect.left; col < rect.right; col += 1) {
          editor.action(
            callCommand(selectColCommand.key, {
              index: col,
              pos: originPos,
            }),
          )
          editor.action(callCommand(setAlignCommand.key, command))
        }
        try {
          const clamped = Math.min(Math.max(1, originPos), view.state.doc.content.size)
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(clamped))))
        } catch {
          /* ignore */
        }
      } else {
        const view = viewRef.current
        if (!view) return
        if (command === 'remove-row') {
          try {
            const rect = selectedRect(view.state)
            const tableNode = rect.table
            if (rect.top === 0 || rect.bottom - rect.top >= tableNode.childCount - 1) return
          } catch {
            return
          }
        }
        const proseCommand = command === 'remove-row' ? deleteRow : deleteColumn
        proseCommand(view.state, view.dispatch)
      }
      requestAnimationFrame(refreshTableTools)
    },
    [refreshTableTools],
  )

  useEffect(() => {
    if (!outlineTarget || !viewReady) return
    const view = viewRef.current
    if (!view) return
    let matchIndex = 0
    let targetPosition: number | null = null
    view.state.doc.descendants((node, position) => {
      if (targetPosition != null || node.type.name !== 'heading') return
      // 按内联子节点拼装（含图片 alt），再过同款规范化，与大纲文本对称比较
      const nodeText = plainHeadingText(headingTextFromNode(node))
      if (Number(node.attrs.level) !== outlineTarget.level || nodeText !== outlineTarget.text)
        return
      if (matchIndex === outlineTarget.occurrence) targetPosition = position + 1
      matchIndex += 1
    })
    if (targetPosition == null) {
      console.warn('[MdWysiwygEditor] 大纲跳转未找到匹配标题', outlineTarget)
      return
    }
    view.dispatch(
      view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(targetPosition))),
    )
    // 大纲跳转：标题滚动到可视区顶部；nodeDOM 返回 Text 节点时取其父元素
    const rawDom = view.nodeDOM(targetPosition)
    const targetDom =
      rawDom instanceof Element ? (rawDom as HTMLElement) : (rawDom?.parentElement ?? null)
    const scrollable = targetDom?.closest<HTMLElement>('.flux-scroll') ?? rootRef.current
    if (scrollable && targetDom) {
      scrollable.scrollTo({
        top:
          scrollable.scrollTop +
          targetDom.getBoundingClientRect().top -
          scrollable.getBoundingClientRect().top,
      })
    }
    view.focus()
  }, [outlineTarget, viewReady])

  useEffect(() => {
    if (!viewReady || !viewRef.current) return
    refreshWysiwygReviewDecorations(viewRef.current, reviewDocument?.sidecar.comments ?? [])
  }, [currentFile, reviewDocument?.sidecar.comments, viewReady])

  const docRevisionKey = currentFile ? normalizeDocumentPath(currentFile) : '__untitled__'
  const docRevision = useRevisionStore((s) => s.documents[docRevisionKey])
  const contentForRevision = useEditorStore((s) => s.content)
  const savedSnapshotForRevision = useEditorStore((s) => {
    const key = s.activeDocumentPath
    return key ? (s.documentSessions[key]?.snapshot?.content ?? null) : null
  })

  useEffect(() => {
    if (!active || !viewReady || !viewRef.current) return
    if (!docRevision || !docRevision.tracking || docRevision.markupView === 'none') {
      refreshWysiwygRevisionDecorations(viewRef.current, {
        tracking: false,
        markupView: 'none',
        hunks: [],
        activeHunkId: null,
      })
      return
    }
    const baseline = resolveEffectiveRevisionBaseline(docRevision, savedSnapshotForRevision)
    const hunks = baseline !== null ? buildDiffHunks(baseline, contentForRevision) : []
    refreshWysiwygRevisionDecorations(viewRef.current, {
      tracking: docRevision.tracking,
      markupView: docRevision.markupView,
      hunks,
      activeHunkId: docRevision.activeHunkId,
    })
  }, [active, contentForRevision, docRevision, savedSnapshotForRevision, viewReady])

  useEffect(() => {
    if (!viewReady || !viewRef.current) return
    const dom = viewRef.current.dom
    const onClick = (event: MouseEvent) => {
      const target = (event.target as HTMLElement | null)?.closest?.('[data-revision-hunk-id]') as HTMLElement | null
      const hunkId = target?.dataset.revisionHunkId
      if (!hunkId) return
      useRevisionStore.getState().setActiveHunkId(currentFile ?? '__untitled__', hunkId)
    }
    dom.addEventListener('click', onClick)
    return () => dom.removeEventListener('click', onClick)
  }, [currentFile, viewReady])

  // 双击跳转（locateTick 驱动）：单击选中（activeCommentId）只作用于面板高亮，不触发跳转。
  // 用 ref 记录已处理的 tick，避免 reviewDocument.comments 变化（编辑 reanchor）时 effect 重跑导致误跳。
  const lastLocateTickRef = useRef(0)
  useEffect(() => {
    if (!active || !viewReady || locateTick === 0 || locateTick === lastLocateTickRef.current) return
    lastLocateTickRef.current = locateTick
    const activeCommentId = useReviewStore.getState().activeCommentId
    if (!activeCommentId) return
    const comment = reviewDocument?.sidecar.comments.find((item) => item.id === activeCommentId)
    if (!comment || comment.anchorStatus === 'orphaned') return
    const view = viewRef.current
    if (!view) return
    const sourceLength = Math.max(1, useEditorStore.getState().content.length)
    const range = findTextRangeInProseMirror(
      view.state.doc,
      comment.anchor.quote,
      comment.anchor.start / sourceLength,
    )
    if (range == null) {
      console.warn('[MdWysiwygEditor] 批注定位失败', comment.id, comment.anchor.quote.slice(0, 80))
      return
    }
    const from = Math.max(1, Math.min(range.from, view.state.doc.content.size))
    const to = Math.max(from, Math.min(range.to, view.state.doc.content.size))
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
    view.focus()
    scrollEditorPositionIntoView(view, rootRef.current, from)
  }, [locateTick, viewReady, reviewDocument?.sidecar.comments])

  useEffect(() => {
    if (!active) return
    const command = useEditorStore.getState().markdownCommand
    const editor = editorRef.current
    if (!command || !editor) return
    if (command === 'insert-link') {
      openLinkDialog()
    } else {
      runWysiwygMarkdownCommand(editor, command)
    }
    useEditorStore.getState().clearMarkdownCommand()
  }, [active, markdownCommandTick, openLinkDialog])

  const handleContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const editor = editorRef.current
    if (!editor) return
    event.preventDefault()

    const view = viewRef.current
    if (!view) return
    let selection = view.state.selection
    const position = view.posAtCoords({ left: event.clientX, top: event.clientY })
    if (
      position &&
      (selection.empty || position.pos < selection.from || position.pos > selection.to)
    ) {
      view.dispatch(
        view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position.pos))),
      )
      selection = view.state.selection
    }

    const selectedText = selection.empty
      ? ''
      : view.state.doc.textBetween(selection.from, selection.to, '\n').trim()
    const markdown = normalizeWysiwygMarkdown(useEditorStore.getState().content)
    let reviewAnchor: ReviewAnchor | null = null
    if (!selection.empty && selectedText) {
      const markerId =
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}${selection.from}${selection.to}${Math.random().toString(36).slice(2)}`
      const startMarker = `FLUXREVIEWSTART${markerId}`
      const endMarker = `FLUXREVIEWEND${markerId}`
      const markedDoc = view.state.tr
        .insertText(endMarker, selection.to)
        .insertText(startMarker, selection.from).doc
      const markedMarkdown = normalizeWysiwygMarkdown(editor.ctx.get(serializerCtx)(markedDoc))
      reviewAnchor = resolveSerializedReviewAnchor(markdown, markedMarkdown, startMarker, endMarker)
    }

    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      hasSelection: !selection.empty && !!selectedText,
      selectedText,
      reviewAnchor,
    })
  }, [])

  const runCommand = useCallback(
    (command: MarkdownCommandId) => {
      const editor = editorRef.current
      const menu = contextMenu
      if (!editor || !menu) return

      if (command === 'quote-ai') {
        if (!aiConfigured || !menu.selectedText) return
        useChatStore.getState().appendQuote({
          text: menu.selectedText,
          range: null,
          sourceLabel: currentFileName,
        })
        useLayoutStore.getState().showChat()
        return
      }
      if (command === 'comment') {
        if (menu.reviewAnchor) {
          setReviewComposer({ x: menu.x, y: menu.y, anchor: menu.reviewAnchor })
        }
        return
      }

      if (command === 'insert-link') {
        openLinkDialog()
        return
      }
      userEditRef.current = true
      runWysiwygMarkdownCommand(editor, command)
    },
    [aiConfigured, contextMenu, currentFileName, openLinkDialog],
  )

  const handleImagePaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      const files = Array.from(event.clipboardData.files).filter(isSupportedImageFile)
      if (files.length === 0) return
      event.preventDefault()
      void insertImageFiles(files)
    },
    [insertImageFiles],
  )

  const handleImageDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const files = Array.from(event.dataTransfer.files).filter(isSupportedImageFile)
      if (files.length === 0) return
      event.preventDefault()
      const position = viewRef.current?.posAtCoords({
        left: event.clientX,
        top: event.clientY,
      })?.pos
      void insertImageFiles(files, { position })
    },
    [insertImageFiles],
  )

  useEffect(() => {
    if (!active) {
      setCtrlLinkMode(false)
      return
    }
    const updateMod = (event: KeyboardEvent) => {
      setCtrlLinkMode(event.ctrlKey || event.metaKey)
    }
    const clearMod = () => setCtrlLinkMode(false)
    window.addEventListener('keydown', updateMod)
    window.addEventListener('keyup', updateMod)
    window.addEventListener('blur', clearMod)
    return () => {
      window.removeEventListener('keydown', updateMod)
      window.removeEventListener('keyup', updateMod)
      window.removeEventListener('blur', clearMod)
    }
  }, [active])

  const handleLinkMouseDownCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return
      const target = event.target instanceof Element ? event.target : null
      if (!target?.closest('a[href]')) return
      event.preventDefault()
      event.stopPropagation()
    },
    [],
  )

  const handleContainerClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if ((event.ctrlKey || event.metaKey) && event.button === 0) {
        const target = event.target instanceof Element ? event.target : null
        const anchor = target?.closest('a[href]') as HTMLAnchorElement | null
        const href = anchor?.getAttribute('href')?.trim()
        if (href) {
          event.preventDefault()
          event.stopPropagation()
          void navigateMarkdownLink({
            href,
            currentFile,
            content: useEditorStore.getState().content,
            surface: 'wysiwyg',
            onScrollWysiwygHeading: onScrollToHeading,
            onJumpSourceLine: onJumpSourceLine ?? ((line) => useEditorStore.getState().requestJumpToOutlineLine(line)),
            onNotice: (message) => {
              if (onLinkNotice) onLinkNotice(message)
              else setImageError(message)
            },
          })
          return
        }
      }
      refreshTableTools()
    },
    [currentFile, onJumpSourceLine, onLinkNotice, onScrollToHeading, refreshTableTools],
  )

  return (
    <div
      className={`flux-milkdown-editor ${theme === 'dark' ? 'dark' : 'light'}${ctrlLinkMode ? ' is-ctrl-link-mode' : ''}`}
      onContextMenu={handleContextMenu}
      onMouseDownCapture={handleLinkMouseDownCapture}
      onClick={handleContainerClick}
      onKeyUp={refreshTableTools}
      onPasteCapture={handleImagePaste}
      onDropCapture={handleImageDrop}
      onDragOverCapture={(event) => {
        if (
          Array.from(event.dataTransfer.items).some((item) =>
            (['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as string[]).includes(
              item.type,
            ),
          )
        ) {
          event.preventDefault()
        }
      }}
    >
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          const position = pendingImagePositionRef.current
          pendingImagePositionRef.current = null
          if (files.length > 0 && position != null) {
            void insertImageFiles(files, { position, replace: true })
          }
        }}
      />
      {searchOpen && viewRef.current && (
        <WysiwygSearchPanel view={viewRef.current} onClose={() => setSearchOpen(false)} />
      )}
      {imageError && (
        <div className="editor-inline-notice" role="status">
          {imageError}
        </div>
      )}
      <div
        ref={rootRef}
        className="flux-milkdown-root"
        style={
          {
            width: '100%',
            fontSize: `${Math.round(DEFAULT_READING_PREFERENCES.bodyFontSize * contentZoom)}px`,
            '--content-zoom': `${contentZoom}`,
            '--font-code-size': `${codeFontSize}px`,
          } as CSSProperties
        }
      />
      {tableTools && (
        <div
          className="flux-table-toolbar"
          contentEditable={false}
          style={{ left: tableTools.left, top: tableTools.top }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            type="button"
            title="调整行列数量"
            aria-expanded={tableSizeOpen}
            onClick={() => setTableSizeOpen((value) => !value)}
          >
            <TableProperties size={16} />
          </button>
          <button type="button" title="左对齐" onClick={() => runTableCommand('left')}>
            <AlignLeft size={16} />
          </button>
          <button type="button" title="居中" onClick={() => runTableCommand('center')}>
            <AlignCenter size={16} />
          </button>
          <button type="button" title="右对齐" onClick={() => runTableCommand('right')}>
            <AlignRight size={16} />
          </button>
          {tableSizeOpen && (
            <div className="flux-table-size-popover">
              <div>
                <Rows3 size={15} />
                <span>行</span>
                <button
                  type="button"
                  title="减少一行"
                  disabled={!tableTools.canDeleteRow}
                  onClick={() => runTableCommand('remove-row')}
                >
                  <Minus size={14} />
                </button>
                <output>{tableTools.rows}</output>
                <button type="button" title="增加一行" onClick={() => runTableCommand('add-row')}>
                  <Plus size={14} />
                </button>
              </div>
              <div>
                <Columns3 size={15} />
                <span>列</span>
                <button
                  type="button"
                  title="减少一列"
                  disabled={tableTools.columns <= 1}
                  onClick={() => runTableCommand('remove-column')}
                >
                  <Minus size={14} />
                </button>
                <output>{tableTools.columns}</output>
                <button
                  type="button"
                  title="增加一列"
                  onClick={() => runTableCommand('add-column')}
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {contextMenu && (
        <MarkdownContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          hasSelection={contextMenu.hasSelection}
          readOnly={isReadOnly}
          aiEnabled={aiConfigured}
          commentEnabled={!!currentFile && !!contextMenu.reviewAnchor}
          onClose={() => setContextMenu(null)}
          onCommand={runCommand}
        />
      )}
      {reviewComposer && currentFile && (
        <WysiwygReviewComposer
          x={reviewComposer.x}
          y={reviewComposer.y}
          onCancel={() => setReviewComposer(null)}
          onSave={async (body) => {
            const content = useEditorStore.getState().content
            const saved = await useReviewStore
              .getState()
              .addComment(currentFile, content, reviewComposer.anchor, body)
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
            viewRef.current?.focus()
          }}
          onSubmit={submitLink}
          submitError={linkError}
          onClearSubmitError={() => setLinkError('')}
        />
      )}
    </div>
  )
}

export const MdWysiwygEditor = memo(MdWysiwygEditorInner)
