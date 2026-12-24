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

  it('decorates only the edited characters inline (Word-style) instead of the entire paragraph', () => {
    const newText = '表格内不依赖 Markdown 复选框分析。请在状态列填写测试结果。'
    const doc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [testSchema.text(newText)]),
    ])
    const base = '> 表格内不依赖 Markdown 复选框解析。请在状态列填写测试结果。'
    const cur = `> ${newText}`
    const hunks = buildDiffHunks(base, cur)
    expect(hunks).toHaveLength(1)

    const decos = buildWysiwygRevisionDecorations(doc, {
      tracking: true,
      markupView: 'all',
      hunks,
      activeHunkId: null,
    }).find()

    // Expect: 1 block-bar node decoration + 1 single-char inline add ('分') + 1 inline delete widget ('解')
    const inlineAdds = decos.filter((d) => (d as any).type?.attrs?.class?.includes('flux-wysiwyg-rev-add'))
    expect(inlineAdds).toHaveLength(1)
    expect(inlineAdds[0].to - inlineAdds[0].from).toBe(1) // ONLY '分', not the whole 30-char paragraph!

    const widgets = decos.filter((d) => typeof (d as any).type?.toDOM === 'function')
    expect(widgets).toHaveLength(1)
    const widgetEl = (widgets[0] as any).type.toDOM() as HTMLElement
    expect(widgetEl.textContent).toBe('解') // ONLY deleted char '解', no raw '>' or unchanged sentence!
  })

  it('ignores table separator lines and empty <br /> cells when rendering WYSIWYG revisions', () => {
    const doc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [testSchema.text('待测 START-001 正常')]),
    ])
    const base = '| 状态 | ID | 备注 |\n| --- | --- | --- |\n| 待测 | START-001 | <br /> |'
    const cur = '| 状态 | ID | 备注 |\n| - | - | - |\n| 待测 | START-001 |  |'
    const hunks = buildDiffHunks(base, cur)

    const decos = buildWysiwygRevisionDecorations(doc, {
      tracking: true,
      markupView: 'all',
      hunks,
      activeHunkId: null,
    }).find()
    expect(decos).toHaveLength(0)
  })

  it('preserves underscores in snake_case identifiers and inline code when locating word-level revisions', () => {
    const doc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [testSchema.text('Field user_id and max_retry_count updated')]),
    ])
    const base = 'Field `user_id` and `max_retry` updated'
    const cur = 'Field `user_id` and `max_retry_count` updated'
    const hunks = buildDiffHunks(base, cur)

    const decos = buildWysiwygRevisionDecorations(doc, {
      tracking: true,
      markupView: 'all',
      hunks,
      activeHunkId: null,
    }).find()

    const inlineAdds = decos.filter((d) => (d as any).type?.attrs?.class?.includes('flux-wysiwyg-rev-add'))
    expect(inlineAdds.length).toBeGreaterThanOrEqual(1)
  })
})
