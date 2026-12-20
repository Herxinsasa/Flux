import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { DiffHunk } from '../../../../shared/revision-diff'
import type { RevisionMarkupView } from '../../stores/revisionStore'

export interface RevisionDecorationPayload {
  tracking: boolean
  markupView: RevisionMarkupView
  hunks: DiffHunk[]
  activeHunkId: string | null
}

const setRevisionPayloadEffect = StateEffect.define<RevisionDecorationPayload>()

class DeletedLinesWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly hunkId: string,
    readonly isActive: boolean,
  ) {
    super()
  }

  eq(other: DeletedLinesWidget): boolean {
    return this.text === other.text && this.hunkId === other.hunkId && this.isActive === other.isActive
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = `flux-cm-rev-deleted-widget${this.isActive ? ' is-active' : ''}`
    el.dataset.revisionHunkId = this.hunkId
    el.textContent = this.text
    return el
  }
}

export function buildRevisionDecorationSet(
  doc: EditorView['state']['doc'],
  payload: RevisionDecorationPayload,
): DecorationSet {
  if (!payload.tracking || payload.markupView === 'none' || payload.hunks.length === 0) {
    return Decoration.none
  }

  const builder = new RangeSetBuilder<Decoration>()
  const entries: Array<{ pos: number; sort: number; deco: Decoration }> = []
  const isAll = payload.markupView === 'all'

  for (const hunk of payload.hunks) {
    const isActive = hunk.id === payload.activeHunkId
    const lineClass =
      hunk.kind === 'add'
        ? 'flux-cm-rev-line-add'
        : hunk.kind === 'del'
          ? 'flux-cm-rev-line-del'
          : 'flux-cm-rev-line-mod'

    if (hunk.kind === 'del') {
      if (isAll) {
        if (hunk.newStart === 0) {
          const firstLine = doc.line(1)
          entries.push({
            pos: firstLine.from,
            sort: 0,
            deco: Decoration.widget({
              widget: new DeletedLinesWidget(hunk.oldText, hunk.id, isActive),
              block: true,
              side: -1,
            }),
          })
        } else {
          const anchorLineNo = Math.min(Math.max(1, hunk.newStart), doc.lines)
          const anchorLine = doc.line(anchorLineNo)
          entries.push({
            pos: anchorLine.to,
            sort: 2,
            deco: Decoration.widget({
              widget: new DeletedLinesWidget(hunk.oldText, hunk.id, isActive),
              block: true,
              side: 1,
            }),
          })
        }
      } else {
        const anchorLineNo = Math.min(Math.max(1, hunk.newStart || 1), doc.lines)
        const line = doc.line(anchorLineNo)
        entries.push({
          pos: line.from,
          sort: 1,
          deco: Decoration.line({
            class: `${lineClass}${isActive ? ' is-active' : ''}`,
            attributes: { 'data-revision-hunk-id': hunk.id },
          }),
        })
      }
      continue
    }

    const startLine = Math.max(1, Math.min(hunk.newStart, doc.lines))
    const endLine = Math.max(startLine, Math.min(hunk.newEnd, doc.lines))
    if (hunk.kind === 'mod' && isAll && hunk.oldText) {
      const firstLine = doc.line(startLine)
      entries.push({
        pos: firstLine.from,
        sort: 0,
        deco: Decoration.widget({
          widget: new DeletedLinesWidget(hunk.oldText, hunk.id, isActive),
          block: true,
          side: -1,
        }),
      })
    }
    for (let ln = startLine; ln <= endLine; ln++) {
      const line = doc.line(ln)
      const tintClass = isAll && hunk.kind === 'add' ? ' flux-cm-rev-tint-add' : isAll && hunk.kind === 'mod' ? ' flux-cm-rev-tint-add' : ''
      entries.push({
        pos: line.from,
        sort: 1,
        deco: Decoration.line({
          class: `${lineClass}${tintClass}${isActive ? ' is-active' : ''}`,
          attributes: { 'data-revision-hunk-id': hunk.id },
        }),
      })
    }
  }

  entries.sort((a, b) => a.pos - b.pos || a.sort - b.sort)
  for (const entry of entries) {
    builder.add(entry.pos, entry.pos, entry.deco)
  }
  return builder.finish()
}

export const revisionDecorationField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setRevisionPayloadEffect)) {
        return buildRevisionDecorationSet(transaction.state.doc, effect.value)
      }
    }
    if (transaction.docChanged) {
      return decorations.map(transaction.changes)
    }
    return decorations
  },
  provide: (field) => EditorView.decorations.from(field),
})

export function setRevisionDecorations(
  view: EditorView,
  payload: RevisionDecorationPayload,
): void {
  view.dispatch({
    effects: setRevisionPayloadEffect.of(payload),
  })
}
