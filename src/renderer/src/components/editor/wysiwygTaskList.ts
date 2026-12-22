import type { Node as ProseMirrorNode } from '@milkdown/kit/prose/model'
import type { EditorView } from '@milkdown/kit/prose/view'
import { splitListItem } from '@milkdown/kit/prose/schema-list'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@milkdown/kit/prose/state'
import { $prose, $remark } from '@milkdown/kit/utils'

const CHECKBOX_HIT_WIDTH = 26
const CHECKBOX_HIT_HEIGHT = 30
const taskInputPluginKey = new PluginKey<{ suppressSpaceAt: number } | null>('flux-task-list-input')

interface MarkdownAstNode {
  type: string
  value?: string
  checked?: boolean | null
  children?: MarkdownAstNode[]
}

function parentListItem(state: EditorState): { node: ProseMirrorNode; position: number } | null {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.type.name === 'list_item') return { node, position: $from.before(depth) }
  }
  return null
}

export function normalizeEmptyTaskListItems(tree: MarkdownAstNode): void {
  const visit = (node: MarkdownAstNode) => {
    if (node.type === 'listItem' && node.checked == null && node.children && node.children.length >= 1) {
      const paragraph = node.children[0]
      const marker = paragraph.type === 'paragraph' && paragraph.children?.length === 1
        ? paragraph.children[0]
        : null
      const match = marker?.type === 'text' ? /^\[([ xX])\]$/.exec(marker.value ?? '') : null
      if (match) {
        node.checked = match[1].toLowerCase() === 'x'
        paragraph.children = []
      }
    }
    node.children?.forEach(visit)
  }
  visit(tree)
}

export const emptyTaskListRemarkPlugin = $remark(
  'flux-empty-task-list',
  () => () => (tree: MarkdownAstNode) => normalizeEmptyTaskListItems(tree),
)

export function isTaskListItem(node: ProseMirrorNode): boolean {
  return node.type.name === 'list_item' && typeof node.attrs.checked === 'boolean'
}

function resolveElementZoom(element: HTMLElement): number {
  const root = element.closest?.('.flux-milkdown-root') as HTMLElement | null
  if (!root || typeof window === 'undefined') return 1
  const raw = root.style.zoom || window.getComputedStyle(root).getPropertyValue('zoom')
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

export function isTaskCheckboxHit(element: HTMLElement, event: MouseEvent): boolean {
  const rect = element.getBoundingClientRect()
  const zoom = resolveElementZoom(element)
  return event.clientX >= rect.left
    && event.clientX <= rect.left + CHECKBOX_HIT_WIDTH * zoom
    && event.clientY >= rect.top
    && event.clientY <= rect.top + CHECKBOX_HIT_HEIGHT * zoom
}

export function toggleTaskListItem(
  view: EditorView,
  node: ProseMirrorNode,
  nodePosition: number,
  options?: { preserveSelection?: boolean },
): void {
  view.dispatch(view.state.tr.setNodeMarkup(nodePosition, undefined, {
    ...node.attrs,
    checked: !node.attrs.checked,
  }))
  if (!options?.preserveSelection) {
    view.focus()
  }
}

export function createTaskMarkerTransaction(
  state: EditorState,
  from: number,
  to: number,
  text: string,
): Transaction | null {
  if (text !== ']' || !state.selection.empty) return null
  const item = parentListItem(state)
  if (!item || item.node.attrs.checked != null) return null

  const blockStart = state.selection.$from.start()
  const before = state.doc.textBetween(blockStart, from, '\n', '\n')
  const match = /^\[([ xX])$/.exec(before)
  if (!match) return null

  return state.tr
    .delete(from - before.length, to)
    .setNodeMarkup(item.position, undefined, {
      ...item.node.attrs,
      checked: match[1].toLowerCase() === 'x',
    })
}

export function splitTaskListItem(
  state: EditorState,
  dispatch?: (transaction: Transaction) => void,
): boolean {
  // 任务项内部嵌套代码块时，Enter 应保留给代码块换行而不是拆分列表项。
  if (state.selection.$from.parent.type.spec.code || state.selection.$from.parent.type.name === 'code_block') {
    return false
  }
  const item = parentListItem(state)
  if (!item || !isTaskListItem(item.node)) return false
  return splitListItem(item.node.type, {
    ...item.node.attrs,
    checked: false,
  })(state, dispatch
    ? (tr) => {
        // 已勾选任务项在正文中间按 Enter 时，splitListItem 默认会继承 checked: true；强制新项为未勾选。
        const nextItem = parentListItem({ ...state, doc: tr.doc, selection: tr.selection } as EditorState)
        if (nextItem && nextItem.position !== item.position && nextItem.node.attrs.checked === true) {
          tr.setNodeMarkup(nextItem.position, undefined, {
            ...nextItem.node.attrs,
            checked: false,
          })
        }
        dispatch(tr)
      }
    : undefined)
}

function findTaskListItemFromEvent(
  view: EditorView,
  event: MouseEvent,
): { node: ProseMirrorNode; position: number; element: HTMLElement } | null {
  const target = event.target instanceof Element ? event.target : null
  const listItemEl = target?.closest?.('li')
  if (!(listItemEl instanceof HTMLElement) || !view.dom.contains(listItemEl)) return null
  try {
    const insidePos = view.posAtDOM(listItemEl, 0)
    const $pos = view.state.doc.resolve(insidePos)
    // 仅检查最近的 list_item，避免嵌套普通列表项向上误触父级任务项复选框
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const candidate = $pos.node(depth)
      if (candidate.type.name === 'list_item') {
        if (!isTaskListItem(candidate)) return null
        const position = $pos.before(depth)
        const dom = view.nodeDOM(position)
        if (dom instanceof HTMLElement && dom === listItemEl) {
          return { node: candidate, position, element: dom }
        }
        return null
      }
    }
  } catch {
    return null
  }
  return null
}

export function createWysiwygTaskListPlugin(onToggle: () => void) {
  let suppressNextClickPosition: number | null = null
  return $prose(() => new Plugin({
    key: taskInputPluginKey,
    state: {
      init: () => null,
      apply(transaction, previous) {
        const incoming = transaction.getMeta(taskInputPluginKey) as { suppressSpaceAt: number } | null | undefined
        if (incoming !== undefined) return incoming
        return transaction.docChanged || transaction.selectionSet ? null : previous
      },
    },
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          suppressNextClickPosition = null
          if (event.button !== 0 || !view.editable) return false
          const hit = findTaskListItemFromEvent(view, event)
          if (!hit || !isTaskCheckboxHit(hit.element, event)) return false
          // 在 mousedown 阶段立即阻止默认选区移动，点击勾选不改变当前光标位置。
          event.preventDefault()
          suppressNextClickPosition = hit.position
          onToggle()
          toggleTaskListItem(view, hit.node, hit.position, { preserveSelection: true })
          return true
        },
      },
      handleTextInput(view, from, to, text) {
        const pending = taskInputPluginKey.getState(view.state)
        if (pending && text === ' ' && from === pending.suppressSpaceAt && view.state.selection.$from.parent.content.size === 0) {
          view.dispatch(view.state.tr.setMeta(taskInputPluginKey, null))
          return true
        }

        const transaction = createTaskMarkerTransaction(view.state, from, to, text)
        if (!transaction) return false
        onToggle()
        transaction.setMeta(taskInputPluginKey, { suppressSpaceAt: from - 2 })
        view.dispatch(transaction)
        return true
      },
      handleKeyDown(view, event) {
        if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || view.composing) return false
        const handled = splitTaskListItem(view.state, view.dispatch)
        if (handled) onToggle()
        return handled
      },
      handleClickOn(view, _position, node, nodePosition, event) {
        if (!isTaskListItem(node) || !view.editable) return false
        const element = view.nodeDOM(nodePosition)
        if (!(element instanceof HTMLElement) || !isTaskCheckboxHit(element, event)) return false
        event.preventDefault()
        if (suppressNextClickPosition === nodePosition) {
          suppressNextClickPosition = null
          return true
        }
        onToggle()
        toggleTaskListItem(view, node, nodePosition, { preserveSelection: true })
        return true
      },
    },
  }))
}
