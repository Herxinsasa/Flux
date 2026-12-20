import { $prose } from '@milkdown/utils'
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/prose/view'
import type { DiffHunk } from '../../../../shared/revision-diff'
import type { RevisionMarkupView } from '../../stores/revisionStore'
import { findTextRangeInProseMirror } from './wysiwygReviewPosition'

export interface WysiwygRevisionPayload {
  tracking: boolean
  markupView: RevisionMarkupView
  hunks: DiffHunk[]
  activeHunkId: string | null
}

const wysiwygRevisionKey = new PluginKey<DecorationSet>('flux-wysiwyg-revision-decorations')

function resolveTopLevelBlockPos(
  doc: EditorView['state']['doc'],
  hunk: DiffHunk,
): { from: number; to: number; boundaryPos: number } | null {
  if (doc.childCount === 0) return null
  if (hunk.newStart === 0) {
    const first = doc.child(0)
    return { from: 0, to: first.nodeSize, boundaryPos: 0 }
  }
  const blocks: Array<{ from: number; to: number }> = []
  doc.forEach((node, offset) => {
    blocks.push({ from: offset, to: offset + node.nodeSize })
  })
  const estimatedIdx = Math.min(
    blocks.length - 1,
    Math.max(0, hunk.newStart - 1),
  )
  const block = blocks[estimatedIdx]
  return { from: block.from, to: block.to, boundaryPos: block.to }
}

function extractSearchNeedles(lines: string[]): string[] {
  const needles: string[] = []
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed || /^\|?[\s:-]+\|?$/.test(trimmed)) continue
    if (trimmed.startsWith('|')) {
      const cells = trimmed
        .split('|')
        .map((cell) => cell.trim())
        .filter(Boolean)
      needles.push(...cells)
    } else {
      const cleaned = trimmed.replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, '').trim()
      if (cleaned) needles.push(cleaned)
    }
  }
  return needles
}

/**
 * Build ProseMirror DecorationSet for Word-style Track Changes in WYSIWYG mode.
 * - `all`: green tint + left bar for additions, red strikethrough block widget for deletions, amber left bar + old strikethrough + green tint for modifications.
 * - `simple`: left colored bar for all three states (including deletions).
 * - `none` or `!tracking`: empty set (records remain intact in revisionStore).
 */
export function buildWysiwygRevisionDecorations(
  doc: EditorView['state']['doc'],
  payload: WysiwygRevisionPayload,
): DecorationSet {
  if (!payload.tracking || payload.markupView === 'none' || payload.hunks.length === 0) {
    return DecorationSet.empty
  }

  const isAll = payload.markupView === 'all'
  const decorations: Decoration[] = []

  for (const hunk of payload.hunks) {
    const isActive = hunk.id === payload.activeHunkId
    const barClass =
      hunk.kind === 'add'
        ? 'flux-rev-node-add'
        : hunk.kind === 'del'
          ? 'flux-rev-node-del'
          : 'flux-rev-node-mod'

    if (hunk.kind === 'del') {
      const block = resolveTopLevelBlockPos(doc, hunk)
      if (!block) continue
      if (isAll && hunk.oldText) {
        const pos = Math.max(0, Math.min(doc.content.size, block.boundaryPos))
        decorations.push(
          Decoration.widget(
            pos,
            () => {
              const el = document.createElement('div')
              el.className = `flux-wysiwyg-rev-del-block${isActive ? ' is-active' : ''}`
              el.dataset.revisionHunkId = hunk.id
              el.textContent = hunk.oldText
              return el
            },
            { side: hunk.newStart === 0 ? -1 : 1 },
          ),
        )
      } else {
        // `simple` mode keeps a visible left red bar on the nearest top-level block.
        decorations.push(
          Decoration.node(block.from, block.to, {
            class: `flux-wysiwyg-rev-simple ${barClass}${isActive ? ' is-active' : ''}`,
            'data-revision-hunk-id': hunk.id,
          }),
        )
      }
      continue
    }

    const needles = extractSearchNeedles(hunk.newLines)
    let matchedCount = 0
    let firstFrom: number | null = null

    for (const needle of needles) {
      const located = findTextRangeInProseMirror(doc, needle)
      if (!located) continue
      const from = Math.max(0, located.from)
      const to = Math.min(doc.content.size, Math.max(from + 1, located.to))
      if (to <= from) continue
      if (firstFrom === null) firstFrom = from
      matchedCount++
      decorations.push(
        Decoration.inline(from, to, {
          class: isAll
            ? `flux-wysiwyg-rev-add ${barClass}${isActive ? ' is-active' : ''}`
            : `flux-wysiwyg-rev-simple ${barClass}${isActive ? ' is-active' : ''}`,
          'data-revision-hunk-id': hunk.id,
        }),
      )
    }

    if (matchedCount === 0) {
      const fallbackBlock = resolveTopLevelBlockPos(doc, hunk)
      if (fallbackBlock) {
        decorations.push(
          Decoration.node(fallbackBlock.from, fallbackBlock.to, {
            class: `${isAll ? 'flux-wysiwyg-rev-add' : 'flux-wysiwyg-rev-simple'} ${barClass}${isActive ? ' is-active' : ''}`,
            'data-revision-hunk-id': hunk.id,
          }),
        )
        firstFrom = fallbackBlock.from
      }
    }

    if (hunk.kind === 'mod' && isAll && hunk.oldText && firstFrom !== null) {
      const oldClean = hunk.oldText.trim()
      if (oldClean) {
        decorations.push(
          Decoration.widget(
            firstFrom,
            () => {
              const span = document.createElement('span')
              span.className = `flux-wysiwyg-rev-del-inline${isActive ? ' is-active' : ''}`
              span.dataset.revisionHunkId = hunk.id
              span.textContent = oldClean
              return span
            },
            { side: -1 },
          ),
        )
      }
    }
  }

  return DecorationSet.create(doc, decorations)
}

export const wysiwygRevisionDecorations = $prose(
  () =>
    new Plugin<DecorationSet>({
      key: wysiwygRevisionKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, value) {
          const incoming = transaction.getMeta(wysiwygRevisionKey) as
            | WysiwygRevisionPayload
            | undefined
          if (incoming) {
            return buildWysiwygRevisionDecorations(transaction.doc, incoming)
          }
          if (transaction.docChanged) {
            return value.map(transaction.mapping, transaction.doc)
          }
          return value
        },
      },
      props: {
        decorations: (state) => wysiwygRevisionKey.getState(state) ?? DecorationSet.empty,
      },
    }),
)

export function refreshWysiwygRevisionDecorations(
  view: EditorView,
  payload: WysiwygRevisionPayload,
): void {
  view.dispatch(view.state.tr.setMeta(wysiwygRevisionKey, payload))
}
