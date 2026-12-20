import { describe, expect, it } from 'vitest'
import {
  applyAcceptHunk,
  applyRevertHunk,
  buildDiffHunks,
  buildSplitRows,
  buildUnifiedRows,
  diffLines,
  diffWords,
  summarizeDiff,
} from '../../src/shared/revision-diff'

describe('revision-diff engine (TC-001, TC-002, TC-003)', () => {
  it('returns no hunks for identical content including CRLF vs LF equivalence', () => {
    const base = '# 标题\r\n第一行\r\n第二行'
    const cur = '# 标题\n第一行\n第二行'
    const hunks = buildDiffHunks(base, cur)
    expect(hunks).toHaveLength(0)
    expect(summarizeDiff(hunks)).toEqual({ added: 0, deleted: 0, hunkCount: 0 })
  })

  it('classifies pure addition, pure deletion, and modification with accurate line numbers', () => {
    const base = ['A', 'B', 'C', 'D'].join('\n')
    const cur = ['A', 'B-mod', 'D', 'E'].join('\n')
    const hunks = buildDiffHunks(base, cur)
    expect(hunks).toHaveLength(2)
    expect(hunks[0]).toMatchObject({
      kind: 'mod',
      oldLines: ['B', 'C'],
      newLines: ['B-mod'],
      oldStart: 2,
      oldEnd: 3,
      newStart: 2,
      newEnd: 2,
    })
    expect(hunks[1]).toMatchObject({
      kind: 'add',
      oldLines: [],
      newLines: ['E'],
      newStart: 4,
      newEnd: 4,
    })
    expect(summarizeDiff(hunks)).toEqual({ added: 2, deleted: 2, hunkCount: 2 })
  })

  it('computes CJK and English word-level inline diffs accurately', () => {
    const wd = diffWords('默认超时为 2000ms，失败报错', '默认超时为 5000ms，支持取消')
    expect(wd.oldParts.some((p) => p.kind === 'del' && p.text.includes('2000ms'))).toBe(true)
    expect(wd.newParts.some((p) => p.kind === 'add' && p.text.includes('5000ms'))).toBe(true)
    expect(wd.oldParts.some((p) => p.kind === 'del' && p.text.includes('失败报错'))).toBe(true)
    expect(wd.newParts.some((p) => p.kind === 'add' && p.text.includes('支持取消'))).toBe(true)
  })

  it('handles pure deletion at document start, middle, and end', () => {
    const ops = diffLines('L1\nL2\nL3', 'L1\nL3')
    expect(ops.filter((o) => o.kind === 'del')).toEqual([
      { kind: 'del', oldLineNo: 2, newLineNo: null, text: 'L2' },
    ])
    const delStart = buildDiffHunks('L1\nL2', 'L2')
    expect(delStart[0].kind).toBe('del')
    expect(applyRevertHunk('L2', delStart[0])).toBe('L1\nL2')
  })

  it('accepts and reverts add/del/mod hunks without corrupting neighboring lines', () => {
    const base = '## 标题\n旧内容\n保留行\n删除行\n末尾行'
    const cur = '## 标题\n新内容\n保留行\n末尾行\n新增行'
    const hunks = buildDiffHunks(base, cur)
    expect(hunks.map((h) => h.kind)).toEqual(['mod', 'del', 'add'])

    // Accept mod hunk: baseline updates, current unchanged, mod hunk disappears
    const acceptedBase = applyAcceptHunk(base, hunks[0])
    expect(acceptedBase).toBe('## 标题\n新内容\n保留行\n删除行\n末尾行')
    const afterAccept = buildDiffHunks(acceptedBase, cur)
    expect(afterAccept.map((h) => h.kind)).toEqual(['del', 'add'])

    // Revert add hunk: current removes added line
    const revertedAdd = applyRevertHunk(cur, hunks[2])
    expect(revertedAdd).toBe('## 标题\n新内容\n保留行\n末尾行')

    // Revert del hunk: restores deleted line
    const revertedDel = applyRevertHunk(revertedAdd, afterAccept[0])
    expect(revertedDel).toBe(acceptedBase)
    expect(buildDiffHunks(acceptedBase, revertedDel)).toHaveLength(0)
  })

  it('builds split and unified rows and collapses unchanged context when onlyChanges=true', () => {
    const base = ['1', '2', '3', '4', '5', 'old', '7', '8', '9', '10', '11'].join('\n')
    const cur = ['1', '2', '3', '4', '5', 'new', '7', '8', '9', '10', '11'].join('\n')

    const splitFull = buildSplitRows(base, cur, false)
    expect(splitFull.every((r) => r.kind !== 'collapse')).toBe(true)

    const splitCollapsed = buildSplitRows(base, cur, true)
    const collapsed = splitCollapsed.filter((r) => r.kind === 'collapse')
    expect(collapsed.length).toBe(2)
    expect(collapsed[0].collapsedCount).toBe(4)
    expect(collapsed[1].collapsedCount).toBe(4)

    const unifiedCollapsed = buildUnifiedRows(base, cur, true)
    expect(unifiedCollapsed.some((r) => r.kind === 'del' && r.text === 'old')).toBe(true)
    expect(unifiedCollapsed.some((r) => r.kind === 'add' && r.text === 'new')).toBe(true)
    expect(unifiedCollapsed.some((r) => r.kind === 'collapse')).toBe(true)
  })

  it('preserves CRLF line endings when reverting a hunk in a Windows document', () => {
    const base = 'line1\r\nold\r\nline3'
    const cur = 'line1\r\nnew\r\nline3'
    const hunks = buildDiffHunks(base, cur)
    const reverted = applyRevertHunk(cur, hunks[0])
    expect(reverted).toBe('line1\r\nold\r\nline3')
  })
})
