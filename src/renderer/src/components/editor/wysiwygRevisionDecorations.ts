import { $prose } from '@milkdown/utils'
import { Plugin, PluginKey } from '@milkdown/prose/state'
import type { Node as ProseMirrorNode } from '@milkdown/prose/model'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/prose/view'
import { diffWordOps, type DiffHunk } from '../../../../shared/revision-diff'
import type { RevisionMarkupView } from '../../stores/revisionStore'

export interface WysiwygRevisionPayload {
  tracking: boolean
  markupView: RevisionMarkupView
  hunks: DiffHunk[]
  activeHunkId: string | null
}

const wysiwygRevisionKey = new PluginKey<DecorationSet>('flux-wysiwyg-revision-decorations')

interface PlainTextIndex {
  text: string
  map: number[]
}

function collectPlainText(doc: ProseMirrorNode): PlainTextIndex {
  let text = ''
  const map: number[] = []
  doc.descendants((node, position) => {
    if (node.isTextblock && text.length > 0 && text[text.length - 1] !== '\u0000') {
      text += '\u0000'
      map.push(-1)
    }
    if (!node.isText || !node.text) return true
    for (let index = 0; index < node.text.length; index += 1) {
      text += node.text[index]
      map.push(position + index)
    }
    return true
  })
  return { text, map }
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.length > 0 && /^\|?[\s:-]+(?:\|[\s:-]+)*\|?$/.test(trimmed) && trimmed.includes('-')
}

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.startsWith('|') && trimmed.includes('|', 1) && !isTableSeparatorLine(trimmed)
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, '$1$2')
    .replace(/<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s[^<>]*)?>/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripMarkdownLineSyntax(raw: string): string {
  const withoutBlock = raw
    .trim()
    .replace(/^(?:>\s*)+/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, '')
  return stripInlineMarkdown(withoutBlock)
}

function splitTableCells(raw: string): string[] {
  const trimmed = raw.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => stripInlineMarkdown(cell))
}

function createDeletedBlockWidget(text: string, hunkId: string, isActive: boolean): HTMLElement {
  const el = document.createElement('div')
  el.className = `flux-wysiwyg-rev-del-block${isActive ? ' is-active' : ''}`
  el.dataset.revisionHunkId = hunkId
  el.textContent = text
  return el
}

function formatDeletedLinesReadable(lines: string[]): string {
  const formatted: string[] = []
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed || isTableSeparatorLine(trimmed)) continue
    if (isTableRowLine(trimmed)) {
      const cells = splitTableCells(trimmed).filter(Boolean)
      if (cells.length > 0) formatted.push(cells.join(' · '))
      continue
    }
    const cleaned = stripMarkdownLineSyntax(trimmed)
    if (cleaned) formatted.push(cleaned)
  }
  return formatted.join('\n')
}

function resolveTopLevelBlockPos(
  doc: ProseMirrorNode,
  hunk: DiffHunk,
  maxLineHint?: number,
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
  const estimatedIdx =
    maxLineHint && maxLineHint > blocks.length
      ? Math.min(
          blocks.length - 1,
          Math.max(0, Math.round(((hunk.newStart - 1) / Math.max(1, maxLineHint - 1)) * (blocks.length - 1))),
        )
      : Math.min(blocks.length - 1, Math.max(0, hunk.newStart - 1))
  const block = blocks[estimatedIdx]
  return { from: block.from, to: block.to, boundaryPos: block.to }
}

function locateInPlain(
  plain: PlainTextIndex,
  needle: string,
  preferredPos?: number,
): { start: number; end: number } | null {
  if (!needle) return null
  const matches: Array<{ start: number; end: number; pmPos: number }> = []
  let searchFrom = 0
  while (searchFrom <= plain.text.length - needle.length) {
    const idx = plain.text.indexOf(needle, searchFrom)
    if (idx < 0) break
    const pmPos = plain.map[idx]
    if (pmPos != null) {
      matches.push({ start: idx, end: idx + needle.length, pmPos })
    }
    searchFrom = idx + Math.max(1, needle.length)
  }
  if (matches.length === 0) return null
  if (preferredPos == null || !Number.isFinite(preferredPos)) {
    return { start: matches[0].start, end: matches[0].end }
  }
  const best = matches.reduce((nearest, candidate) =>
    Math.abs(candidate.pmPos - preferredPos) < Math.abs(nearest.pmPos - preferredPos)
      ? candidate
      : nearest,
  )
  return { start: best.start, end: best.end }
}

function attachBlockBar(
  doc: ProseMirrorNode,
  pos: number,
  barClass: string,
  isActive: boolean,
  hunkId: string,
  decorations: Decoration[],
  decoratedBlocks: Set<string>,
): void {
  const clamped = Math.max(0, Math.min(doc.content.size, pos))
  const resolved = doc.resolve(clamped)
  if (resolved.depth < 1) return
  const from = resolved.before(1)
  const to = resolved.after(1)
  const key = `${from}:${to}`
  if (decoratedBlocks.has(key)) return
  decoratedBlocks.add(key)
  decorations.push(
    Decoration.node(from, to, {
      class: `flux-wysiwyg-rev-block-bar ${barClass}${isActive ? ' is-active' : ''}`,
      'data-revision-hunk-id': hunkId,
    }),
  )
}

function createInlineDeleteWidget(pos: number, text: string, hunkId: string, isActive: boolean): Decoration {
  return Decoration.widget(
    pos,
    () => {
      const span = document.createElement('span')
      span.className = `flux-wysiwyg-rev-del-inline${isActive ? ' is-active' : ''}`
      span.dataset.revisionHunkId = hunkId
      span.textContent = text
      return span
    },
    { side: -1 },
  )
}

function applyWordDiffToMatch(
  doc: ProseMirrorNode,
  plain: PlainTextIndex,
  match: { start: number; end: number },
  oldClean: string,
  newClean: string,
  hunk: DiffHunk,
  isAll: boolean,
  isActive: boolean,
  barClass: string,
  decorations: Decoration[],
  decoratedBlocks: Set<string>,
): boolean {
  const startPm = plain.map[match.start]
  const lastPm = plain.map[match.end - 1]
  if (startPm == null || lastPm == null) return false
  attachBlockBar(doc, startPm, barClass, isActive, hunk.id, decorations, decoratedBlocks)

  if (!isAll) return true

  const ops = diffWordOps(oldClean, newClean)
  let newOffset = 0
  let appliedAny = false

  for (const op of ops) {
    if (op.kind === 'equal') {
      newOffset += op.text.length
      continue
    }
    if (op.kind === 'add') {
      const fromIdx = match.start + newOffset
      const toIdx = match.start + newOffset + op.text.length - 1
      const from = plain.map[fromIdx]
      const toLast = plain.map[toIdx]
      if (from != null && toLast != null) {
        const clampedFrom = Math.max(0, from)
        const clampedTo = Math.min(doc.content.size, Math.max(clampedFrom + 1, toLast + 1))
        if (clampedTo > clampedFrom) {
          decorations.push(
            Decoration.inline(clampedFrom, clampedTo, {
              class: `flux-wysiwyg-rev-add${isActive ? ' is-active' : ''}`,
              'data-revision-hunk-id': hunk.id,
            }),
          )
          appliedAny = true
        }
      }
      newOffset += op.text.length
      continue
    }
    // op.kind === 'del': insert only the deleted words at the exact edit position
    const delText = op.text
    if (delText.trim().length === 0) continue
    const delPos =
      newOffset < newClean.length
        ? (plain.map[match.start + newOffset] ?? startPm)
        : Math.min(doc.content.size, lastPm + 1)
    decorations.push(createInlineDeleteWidget(delPos, delText, hunk.id, isActive))
    appliedAny = true
  }

  return appliedAny
}

function applyPureAddNeedle(
  doc: ProseMirrorNode,
  plain: PlainTextIndex,
  needle: string,
  hunk: DiffHunk,
  isAll: boolean,
  isActive: boolean,
  barClass: string,
  decorations: Decoration[],
  decoratedBlocks: Set<string>,
  preferredPos?: number,
): number | null {
  const match = locateInPlain(plain, needle, preferredPos)
  if (!match) return null
  const from = plain.map[match.start]
  const last = plain.map[match.end - 1]
  if (from == null || last == null) return null
  attachBlockBar(doc, from, barClass, isActive, hunk.id, decorations, decoratedBlocks)
  if (isAll) {
    const clampedFrom = Math.max(0, from)
    const clampedTo = Math.min(doc.content.size, Math.max(clampedFrom + 1, last + 1))
    if (clampedTo > clampedFrom) {
      decorations.push(
        Decoration.inline(clampedFrom, clampedTo, {
          class: `flux-wysiwyg-rev-add${isActive ? ' is-active' : ''}`,
          'data-revision-hunk-id': hunk.id,
        }),
      )
    }
  }
  return from
}

/**
 * Build ProseMirror DecorationSet for Word-style Track Changes in WYSIWYG mode:
 * - `all`: word/character-level inline green additions + compact inline red strikethrough ONLY on edited words,
 *   plus a clean 2.5px Word-style left vertical bar on modified blocks (untouched text stays normal!).
 * - `simple`: left vertical indicator bar on modified blocks only.
 * - `none` or `!tracking`: empty set (records remain intact in revisionStore).
 */
export function buildWysiwygRevisionDecorations(
  doc: ProseMirrorNode,
  payload: WysiwygRevisionPayload,
): DecorationSet {
  if (!payload.tracking || payload.markupView === 'none' || payload.hunks.length === 0) {
    return DecorationSet.empty
  }

  const isAll = payload.markupView === 'all'
  const plain = collectPlainText(doc)
  const decorations: Decoration[] = []
  const decoratedBlocks = new Set<string>()
  const maxLineHint = payload.hunks.reduce((max, h) => Math.max(max, h.newEnd, h.newStart), 0)

  for (const hunk of payload.hunks) {
    const isActive = hunk.id === payload.activeHunkId
    const barClass =
      hunk.kind === 'add'
        ? 'flux-rev-node-add'
        : hunk.kind === 'del'
          ? 'flux-rev-node-del'
          : 'flux-rev-node-mod'

    const estimatedBlock = resolveTopLevelBlockPos(doc, hunk, maxLineHint)
    const preferredPos = estimatedBlock?.from

    if (hunk.kind === 'del') {
      if (!estimatedBlock) continue
      const readableDeleted = formatDeletedLinesReadable(hunk.oldLines)
      if (!readableDeleted) continue
      if (isAll) {
        const pos = Math.max(0, Math.min(doc.content.size, estimatedBlock.boundaryPos))
        decorations.push(
          Decoration.widget(
            pos,
            () => {
              const el = document.createElement('div')
              el.className = `flux-wysiwyg-rev-del-block${isActive ? ' is-active' : ''}`
              el.dataset.revisionHunkId = hunk.id
              el.textContent = readableDeleted
              return el
            },
            { side: hunk.newStart === 0 ? -1 : 1 },
          ),
        )
      } else {
        attachBlockBar(
          doc,
          estimatedBlock.from + 1,
          barClass,
          isActive,
          hunk.id,
          decorations,
          decoratedBlocks,
        )
      }
      continue
    }

    if (hunk.kind === 'add') {
      let matchedAny = false
      let cursorHint = preferredPos
      for (const raw of hunk.newLines) {
        const trimmed = raw.trim()
        if (!trimmed || isTableSeparatorLine(trimmed)) continue
        if (isTableRowLine(trimmed)) {
          for (const cell of splitTableCells(trimmed)) {
            if (!cell) continue
            const foundPos = applyPureAddNeedle(
              doc,
              plain,
              cell,
              hunk,
              isAll,
              isActive,
              barClass,
              decorations,
              decoratedBlocks,
              cursorHint,
            )
            if (foundPos != null) {
              matchedAny = true
              cursorHint = foundPos
            }
          }
        } else {
          const cleaned = stripMarkdownLineSyntax(trimmed)
          if (!cleaned) continue
          const foundPos = applyPureAddNeedle(
            doc,
            plain,
            cleaned,
            hunk,
            isAll,
            isActive,
            barClass,
            decorations,
            decoratedBlocks,
            cursorHint,
          )
          if (foundPos != null) {
            matchedAny = true
            cursorHint = foundPos
          }
        }
      }
      if (!matchedAny && estimatedBlock) {
        attachBlockBar(
          doc,
          estimatedBlock.from + 1,
          barClass,
          isActive,
          hunk.id,
          decorations,
          decoratedBlocks,
        )
      }
      continue
    }

    // hunk.kind === 'mod': pair old & new lines/cells and perform precise word-level diff
    const oldMeaningful = hunk.oldLines.filter((line) => line.trim() && !isTableSeparatorLine(line))
    const newMeaningful = hunk.newLines.filter((line) => line.trim() && !isTableSeparatorLine(line))
    const pairCount = Math.min(oldMeaningful.length, newMeaningful.length)
    let matchedAny = false
    let cursorHint = preferredPos

    for (let i = 0; i < pairCount; i += 1) {
      const oldRaw = oldMeaningful[i]
      const newRaw = newMeaningful[i]

      if (isTableRowLine(oldRaw) && isTableRowLine(newRaw)) {
        const oldCells = splitTableCells(oldRaw)
        const newCells = splitTableCells(newRaw)
        const maxCols = Math.max(oldCells.length, newCells.length)
        let rowAnchorPos: number | null = null
        for (const c of newCells) {
          if (!c) continue
          const m = locateInPlain(plain, c, cursorHint)
          if (m && plain.map[m.start] != null) {
            rowAnchorPos = plain.map[m.start]
            break
          }
        }
        for (let col = 0; col < maxCols; col += 1) {
          const oldCell = oldCells[col] ?? ''
          const newCell = newCells[col] ?? ''
          if (oldCell === newCell) continue
          if (newCell && oldCell) {
            const match = locateInPlain(plain, newCell, rowAnchorPos ?? cursorHint)
            if (
              match &&
              applyWordDiffToMatch(
                doc,
                plain,
                match,
                oldCell,
                newCell,
                hunk,
                isAll,
                isActive,
                barClass,
                decorations,
                decoratedBlocks,
              )
            ) {
              matchedAny = true
              cursorHint = plain.map[match.start] ?? cursorHint
            }
          } else if (newCell) {
            const foundPos = applyPureAddNeedle(
              doc,
              plain,
              newCell,
              hunk,
              isAll,
              isActive,
              barClass,
              decorations,
              decoratedBlocks,
              rowAnchorPos ?? cursorHint,
            )
            if (foundPos != null) {
              matchedAny = true
              cursorHint = foundPos
            }
          } else if (oldCell && isAll && rowAnchorPos != null) {
            attachBlockBar(doc, rowAnchorPos, barClass, isActive, hunk.id, decorations, decoratedBlocks)
            decorations.push(createInlineDeleteWidget(rowAnchorPos, oldCell, hunk.id, isActive))
            matchedAny = true
          }
        }
        continue
      }

      const oldClean = stripMarkdownLineSyntax(oldRaw)
      const newClean = stripMarkdownLineSyntax(newRaw)
      if (oldClean === newClean) continue
      if (newClean && oldClean) {
        const match = locateInPlain(plain, newClean, cursorHint)
        if (
          match &&
          applyWordDiffToMatch(
            doc,
            plain,
            match,
            oldClean,
            newClean,
            hunk,
            isAll,
            isActive,
            barClass,
            decorations,
            decoratedBlocks,
          )
        ) {
          matchedAny = true
          cursorHint = plain.map[match.start] ?? cursorHint
        }
      } else if (newClean) {
        const foundPos = applyPureAddNeedle(
          doc,
          plain,
          newClean,
          hunk,
          isAll,
          isActive,
          barClass,
          decorations,
          decoratedBlocks,
          cursorHint,
        )
        if (foundPos != null) {
          matchedAny = true
          cursorHint = foundPos
        }
      } else if (oldClean && isAll && estimatedBlock) {
        const anchorPos = cursorHint != null ? Math.min(doc.content.size, cursorHint) : estimatedBlock.boundaryPos
        decorations.push(
          Decoration.widget(anchorPos, () => createDeletedBlockWidget(oldClean, hunk.id, isActive), {
            side: 1,
            key: `rev-mod-old-${hunk.id}-${i}`,
          }),
        )
        matchedAny = true
      }
    }

    // Extra added lines in a `mod` hunk
    for (let i = pairCount; i < newMeaningful.length; i += 1) {
      const raw = newMeaningful[i]
      const cleaned = isTableRowLine(raw)
        ? splitTableCells(raw).filter(Boolean)
        : [stripMarkdownLineSyntax(raw)].filter(Boolean)
      for (const item of cleaned) {
        const foundPos = applyPureAddNeedle(
          doc,
          plain,
          item,
          hunk,
          isAll,
          isActive,
          barClass,
          decorations,
          decoratedBlocks,
          cursorHint,
        )
        if (foundPos != null) {
          matchedAny = true
          cursorHint = foundPos
        }
      }
    }

    // Extra deleted lines in a `mod` hunk
    if (oldMeaningful.length > pairCount && isAll) {
      const extraDeleted = formatDeletedLinesReadable(oldMeaningful.slice(pairCount))
      if (extraDeleted && estimatedBlock) {
        const pos = Math.max(0, Math.min(doc.content.size, estimatedBlock.boundaryPos))
        decorations.push(
          Decoration.widget(
            pos,
            () => {
              const el = document.createElement('div')
              el.className = `flux-wysiwyg-rev-del-block${isActive ? ' is-active' : ''}`
              el.dataset.revisionHunkId = hunk.id
              el.textContent = extraDeleted
              return el
            },
            { side: 1 },
          ),
        )
        matchedAny = true
      }
    }

    // Fallback: only add left bar if content couldn't be matched (never dump raw Markdown syntax)
    if (!matchedAny && estimatedBlock) {
      const fallbackReadableOld = formatDeletedLinesReadable(oldMeaningful)
      const fallbackReadableNew = formatDeletedLinesReadable(newMeaningful)
      if (fallbackReadableOld !== fallbackReadableNew) {
        attachBlockBar(
          doc,
          estimatedBlock.from + 1,
          barClass,
          isActive,
          hunk.id,
          decorations,
          decoratedBlocks,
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
