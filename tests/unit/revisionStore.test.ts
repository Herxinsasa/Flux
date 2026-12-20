import { beforeEach, describe, expect, it } from 'vitest'
import { buildDiffHunks } from '../../src/shared/revision-diff'
import {
  resolveEffectiveRevisionBaseline,
  useRevisionStore,
} from '../../src/renderer/src/stores/revisionStore'

const DOC_PATH = 'F:\\notes\\design.md'

describe('revisionStore (TC-004, TC-005, TC-006)', () => {
  beforeEach(() => {
    useRevisionStore.getState().resetAll()
  })

  it('preserves snapshot and pending revisions when toggling tracking off/on or switching markup views', () => {
    const store = useRevisionStore.getState()
    store.setTracking(DOC_PATH, true, 'v1\nline2')
    const edited = 'v2\nline2\nadded'

    // Turn tracking OFF -> snapshot remains intact (Q-001/Q-002)
    store.setTracking(DOC_PATH, false, edited)
    let doc = useRevisionStore.getState().getDocument(DOC_PATH)
    expect(doc.tracking).toBe(false)
    expect(doc.snapshotContent).toBe('v1\nline2')

    // Re-enable -> snapshot is NOT overwritten by edited text
    store.setTracking(DOC_PATH, true, edited)
    doc = useRevisionStore.getState().getDocument(DOC_PATH)
    expect(doc.snapshotContent).toBe('v1\nline2')

    // Switching markupView to simple/none never discards snapshot
    store.setMarkupView(DOC_PATH, 'simple')
    expect(useRevisionStore.getState().getDocument(DOC_PATH).markupView).toBe('simple')
    store.setMarkupView(DOC_PATH, 'none')
    expect(useRevisionStore.getState().getDocument(DOC_PATH).markupView).toBe('none')
    expect(resolveEffectiveRevisionBaseline(useRevisionStore.getState().getDocument(DOC_PATH), 'disk')).toBe('v1\nline2')
    store.setMarkupView(DOC_PATH, 'all')
    expect(buildDiffHunks(useRevisionStore.getState().getDocument(DOC_PATH).snapshotContent!, edited).length).toBeGreaterThan(0)
  })

  it('updates only internal baseline overrides on Accept under external baselines (Q-002)', () => {
    const store = useRevisionStore.getState()
    const savedDisk = 'alpha\nbeta'
    const current = 'alpha-new\nbeta'

    store.setTracking(DOC_PATH, true, savedDisk)
    store.setBaselineSource(DOC_PATH, 'saved')
    const docBefore = useRevisionStore.getState().getDocument(DOC_PATH)
    const baseline = resolveEffectiveRevisionBaseline(docBefore, savedDisk)!
    const hunks = buildDiffHunks(baseline, current)
    expect(hunks).toHaveLength(1)

    store.acceptHunk(DOC_PATH, hunks[0], savedDisk)
    const docAfter = useRevisionStore.getState().getDocument(DOC_PATH)
    expect(resolveEffectiveRevisionBaseline(docAfter, savedDisk)).toBe('alpha-new\nbeta')
    // Original snapshot content remains untouched
    expect(docAfter.snapshotContent).toBe(savedDisk)

    // Git HEAD unavailable handled gracefully
    store.setBaselineSource(DOC_PATH, 'git')
    store.setGitBaselineResult(DOC_PATH, { available: false, message: '当前文件不在 Git 仓库中' })
    const gitDoc = useRevisionStore.getState().getDocument(DOC_PATH)
    expect(gitDoc.git.status).toBe('unavailable')
    expect(resolveEffectiveRevisionBaseline(gitDoc, savedDisk)).toBeNull()
  })

  it('supports cycling hunks, acceptAll, rejectHunk, and rejectAll', () => {
    const store = useRevisionStore.getState()
    const base = 'one\ntwo\nthree\nfour'
    const cur = 'ONE\ntwo\nthree\nFOUR'
    store.setTracking(DOC_PATH, true, base)
    const hunks = buildDiffHunks(base, cur)
    expect(hunks).toHaveLength(2)

    store.stepActiveHunk(DOC_PATH, hunks, 1)
    expect(useRevisionStore.getState().getDocument(DOC_PATH).activeHunkId).toBe(hunks[0].id)
    store.stepActiveHunk(DOC_PATH, hunks, 1)
    expect(useRevisionStore.getState().getDocument(DOC_PATH).activeHunkId).toBe(hunks[1].id)
    store.stepActiveHunk(DOC_PATH, hunks, 1)
    expect(useRevisionStore.getState().getDocument(DOC_PATH).activeHunkId).toBe(hunks[0].id)

    const reverted = store.rejectHunk(DOC_PATH, hunks[0], cur, base)
    expect(reverted).toBe('one\ntwo\nthree\nFOUR')
    expect(useRevisionStore.getState().getDocument(DOC_PATH).activeHunkId).toBe('h-0')

    // Reject under external `saved` baseline without prior Accept uses savedSnapshotContent
    const externalSaved = 'alpha\nbeta\ngamma'
    const externalCur = 'ALPHA\nbeta\nGAMMA'
    store.setBaselineSource(DOC_PATH, 'saved')
    const extHunks = buildDiffHunks(externalSaved, externalCur)
    const afterExtReject = store.rejectHunk(DOC_PATH, extHunks[0], externalCur, externalSaved)
    expect(afterExtReject).toBe('alpha\nbeta\nGAMMA')
    expect(useRevisionStore.getState().getDocument(DOC_PATH).activeHunkId).toBe('h-0')

    expect(store.rejectAll(DOC_PATH, base)).toBe(base)

    store.acceptAll(DOC_PATH, cur)
    expect(
      resolveEffectiveRevisionBaseline(useRevisionStore.getState().getDocument(DOC_PATH), base),
    ).toBe(cur)
  })

  it('handles Compare view revert consistently for same vs different baselines (Q-003)', () => {
    const store = useRevisionStore.getState()
    const snapshot = 'base-a\nbase-b'
    const otherFile = 'other-a\nbase-b'
    const current = 'edited-a\nbase-b'

    store.setTracking(DOC_PATH, true, snapshot)

    // Same baseline revert eliminates the revision hunk
    const sameHunks = buildDiffHunks(snapshot, current)
    const afterSame = store.revertFromCompare(DOC_PATH, sameHunks[0], current)
    expect(afterSame).toBe(snapshot)
    expect(buildDiffHunks(snapshot, afterSame)).toHaveLength(0)

    // Different baseline revert records as normal edit against revision snapshot
    const otherHunks = buildDiffHunks(otherFile, current)
    const afterOther = store.revertFromCompare(DOC_PATH, otherHunks[0], current)
    expect(afterOther).toBe('other-a\nbase-b')
    expect(buildDiffHunks(snapshot, afterOther)).toHaveLength(1)
  })

  it('freezes saved baseline before AI reload without falling back to an older snapshot', () => {
    const store = useRevisionStore.getState()
    store.setTracking(DOC_PATH, true, 'v1')
    store.setBaselineSource(DOC_PATH, 'saved')
    // User saved v2 earlier, then AI edits v2 -> v3
    store.freezeSavedBaseline(DOC_PATH, 'v2')
    const doc = useRevisionStore.getState().getDocument(DOC_PATH)
    expect(doc.baselineSource).toBe('saved')
    expect(doc.snapshotContent).toBe('v1')
    expect(resolveEffectiveRevisionBaseline(doc, 'v3')).toBe('v2')
    expect(buildDiffHunks(resolveEffectiveRevisionBaseline(doc, 'v3')!, 'v3')).toHaveLength(1)

    // Subsequent freeze call does not overwrite the first pre-AI baseline
    store.freezeSavedBaseline(DOC_PATH, 'v3')
    expect(resolveEffectiveRevisionBaseline(useRevisionStore.getState().getDocument(DOC_PATH), 'v4')).toBe('v2')
  })
})
