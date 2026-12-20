import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { Schema } from '@milkdown/prose/model'
import { buildDiffHunks } from '../../src/shared/revision-diff'
import { buildRevisionDecorationSet } from '../../src/renderer/src/editor/codemirror/revisionDecorations'
import { buildWysiwygRevisionDecorations } from '../../src/renderer/src/components/editor/wysiwygRevisionDecorations'

const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    text: { group: 'inline' },
  },
})

describe('CodeMirror & WYSIWYG revision decorations (TC-014)', () => {
  it('returns empty decorations when tracking is off or markupView is none', () => {
    const state = EditorState.create({ doc: 'line 1\nline 2\nline 3' })
    const hunks = buildDiffHunks('line 1\nold\nline 3', 'line 1\nline 2\nline 3')

    expect(
      buildRevisionDecorationSet(state.doc, {
        tracking: false,
        markupView: 'all',
        hunks,
        activeHunkId: null,
      }).size,
    ).toBe(0)

    expect(
      buildRevisionDecorationSet(state.doc, {
        tracking: true,
        markupView: 'none',
        hunks,
        activeHunkId: null,
      }).size,
    ).toBe(0)
  })

  it('places CodeMirror pure deletion widgets AFTER the anchor line (not before)', () => {
    const state = EditorState.create({ doc: 'line 1\nline 3' })
    const hunks = buildDiffHunks('line 1\nline 2 deleted\nline 3', 'line 1\nline 3')
    expect(hunks[0].kind).toBe('del')
    expect(hunks[0].newStart).toBe(1)

    const set = buildRevisionDecorationSet(state.doc, {
      tracking: true,
      markupView: 'all',
      hunks,
      activeHunkId: hunks[0].id,
    })
    const positions: number[] = []
    set.between(0, state.doc.length, (from) => positions.push(from))
    // End of line 1 (`'line 1'.length === 6`), NOT position 0.
    expect(positions).toContain(state.doc.line(1).to)
  })

  it('produces line+widget decorations in all mode and line-only bar in simple mode for CodeMirror', () => {
    const state = EditorState.create({ doc: 'line 1\nline 2-new\nline 3' })
    const hunks = buildDiffHunks('line 1\nline 2-old\nline 3', 'line 1\nline 2-new\nline 3')

    expect(
      buildRevisionDecorationSet(state.doc, {
        tracking: true,
        markupView: 'all',
        hunks,
        activeHunkId: hunks[0].id,
      }).size,
    ).toBeGreaterThanOrEqual(2)

    expect(
      buildRevisionDecorationSet(state.doc, {
        tracking: true,
        markupView: 'simple',
        hunks,
        activeHunkId: null,
      }).size,
    ).toBe(1)
  })

  it('renders ProseMirror WYSIWYG decorations for add/del/mod across all, simple, and none views', () => {
    const doc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [testSchema.text('第一段保留')]),
      testSchema.node('paragraph', null, [testSchema.text('第二段改后')]),
      testSchema.node('paragraph', null, [testSchema.text('第三段新增')]),
    ])
    const base = '第一段保留\n第二段改前\n被删段落'
    const cur = '第一段保留\n第二段改后\n第三段新增'
    const hunks = buildDiffHunks(base, cur)

    expect(
      buildWysiwygRevisionDecorations(doc, {
        tracking: false,
        markupView: 'all',
        hunks,
        activeHunkId: null,
      }).find().length,
    ).toBe(0)

    expect(
      buildWysiwygRevisionDecorations(doc, {
        tracking: true,
        markupView: 'none',
        hunks,
        activeHunkId: null,
      }).find().length,
    ).toBe(0)

    const allDecos = buildWysiwygRevisionDecorations(doc, {
      tracking: true,
      markupView: 'all',
      hunks,
      activeHunkId: hunks[0].id,
    }).find()
    expect(allDecos.length).toBeGreaterThanOrEqual(2)

    const delOnlyDoc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [testSchema.text('保留行')]),
    ])
    const delHunks = buildDiffHunks('保留行\n删除行', '保留行')
    const simpleDelDecos = buildWysiwygRevisionDecorations(delOnlyDoc, {
      tracking: true,
      markupView: 'simple',
      hunks: delHunks,
      activeHunkId: null,
    }).find()
    expect(simpleDelDecos.length).toBe(1)
  })
})
