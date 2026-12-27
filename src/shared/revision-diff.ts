/**
 * Pure line/word diff and revision hunk engine.
 * Zero Electron/DOM dependencies so it runs identically in renderer, main, and Vitest.
 */

export type DiffOpKind = 'equal' | 'add' | 'del'
export type HunkKind = 'add' | 'del' | 'mod'

export interface DiffLineOp {
  kind: DiffOpKind
  oldLineNo: number | null
  newLineNo: number | null
  text: string
}

export interface WordDiffPart {
  kind: 'equal' | 'add' | 'del'
  text: string
}

export interface DiffHunk {
  id: string
  kind: HunkKind
  /** 1-based inclusive start line in baseline (0 when pure insertion before line 1). */
  oldStart: number
  /** 1-based inclusive end line in baseline (0 when pure insertion). */
  oldEnd: number
  /** 1-based inclusive start line in current (0 when pure deletion). */
  newStart: number
  /** 1-based inclusive end line in current (0 when pure deletion). */
  newEnd: number
  oldLines: string[]
  newLines: string[]
  oldText: string
  newText: string
  /** Inline word-level diff computed for `mod` hunks. */
  oldWordDiff?: WordDiffPart[]
  newWordDiff?: WordDiffPart[]
}

export interface DiffSummary {
  added: number
  deleted: number
  hunkCount: number
}

export interface SplitDiffRow {
  kind: 'equal' | 'change' | 'collapse'
  hunkId?: string
  isHunkStart?: boolean
  oldLineNo: number | null
  newLineNo: number | null
  oldText: string | null
  newText: string | null
  oldWordDiff?: WordDiffPart[]
  newWordDiff?: WordDiffPart[]
  collapsedCount?: number
}

export interface UnifiedDiffRow {
  kind: 'equal' | 'add' | 'del' | 'collapse'
  hunkId?: string
  oldLineNo: number | null
  newLineNo: number | null
  text: string
  wordDiff?: WordDiffPart[]
  collapsedCount?: number
}

export const MAX_DIFF_LINES_FOR_LCS = 2000
export const MAX_DIFF_LINES_TOTAL = 10000

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function splitNormalizedLines(text: string): string[] {
  const normalized = normalizeLineEndings(text)
  if (normalized.length === 0) return []
  return normalized.split('\n')
}

/**
 * Tokenize text into CJK single characters, ASCII word/number runs, whitespace runs, and punctuation.
 */
function tokenizeForWordDiff(text: string): string[] {
  if (!text) return []
  return text.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef]|[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_\u4e00-\u9fff]/g) ?? [text]
}

function lcsOps<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean): Array<{ kind: DiffOpKind; aIdx: number | null; bIdx: number | null }> {
  // Trim common prefix and suffix first to keep DP table minimal.
  let prefix = 0
  while (prefix < a.length && prefix < b.length && eq(a[prefix], b[prefix])) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < a.length - prefix
    && suffix < b.length - prefix
    && eq(a[a.length - 1 - suffix], b[b.length - 1 - suffix])
  ) {
    suffix++
  }

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)
  const ops: Array<{ kind: DiffOpKind; aIdx: number | null; bIdx: number | null }> = []

  for (let i = 0; i < prefix; i++) ops.push({ kind: 'equal', aIdx: i, bIdx: i })

  if (midA.length === 0) {
    for (let j = 0; j < midB.length; j++) ops.push({ kind: 'add', aIdx: null, bIdx: prefix + j })
  } else if (midB.length === 0) {
    for (let i = 0; i < midA.length; i++) ops.push({ kind: 'del', aIdx: prefix + i, bIdx: null })
  } else if (midA.length * midB.length > MAX_DIFF_LINES_FOR_LCS * MAX_DIFF_LINES_FOR_LCS / 4) {
    // Safety fallback for huge modified middles: treat middle block as del + add to avoid freezing UI.
    for (let i = 0; i < midA.length; i++) ops.push({ kind: 'del', aIdx: prefix + i, bIdx: null })
    for (let j = 0; j < midB.length; j++) ops.push({ kind: 'add', aIdx: null, bIdx: prefix + j })
  } else {
    const n = midA.length
    const m = midB.length
    const dp = new Uint32Array((n + 1) * (m + 1))
    const stride = m + 1
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (eq(midA[i], midB[j])) {
          dp[i * stride + j] = dp[(i + 1) * stride + j + 1] + 1
        } else {
          const down = dp[(i + 1) * stride + j]
          const right = dp[i * stride + j + 1]
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (eq(midA[i], midB[j])) {
        ops.push({ kind: 'equal', aIdx: prefix + i, bIdx: prefix + j })
        i++
        j++
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        ops.push({ kind: 'del', aIdx: prefix + i, bIdx: null })
        i++
      } else {
        ops.push({ kind: 'add', aIdx: null, bIdx: prefix + j })
        j++
      }
    }
    while (i < n) {
      ops.push({ kind: 'del', aIdx: prefix + i, bIdx: null })
      i++
    }
    while (j < m) {
      ops.push({ kind: 'add', aIdx: null, bIdx: prefix + j })
      j++
    }
  }

  for (let k = 0; k < suffix; k++) {
    ops.push({
      kind: 'equal',
      aIdx: a.length - suffix + k,
      bIdx: b.length - suffix + k,
    })
  }
  return ops
}

function mergeWordParts(parts: WordDiffPart[]): WordDiffPart[] {
  const merged: WordDiffPart[] = []
  for (const part of parts) {
    if (!part.text) continue
    const last = merged[merged.length - 1]
    if (last && last.kind === part.kind) {
      last.text += part.text
    } else {
      merged.push({ ...part })
    }
  }
  return merged
}

/**
 * Compute sequential word/character-level diff ops in inline reading order (`equal`, `del`, `add`).
 * Ideal for Word-style Track Changes where unchanged text stays untouched and only edited spans are decorated.
 */
export function diffWordOps(oldText: string, newText: string): WordDiffPart[] {
  if (oldText === newText) {
    return oldText ? [{ kind: 'equal', text: oldText }] : []
  }
  const a = tokenizeForWordDiff(oldText)
  const b = tokenizeForWordDiff(newText)
  const ops = lcsOps(a, b, (x, y) => x === y)
  const parts: WordDiffPart[] = []
  for (const op of ops) {
    if (op.kind === 'equal') {
      parts.push({ kind: 'equal', text: a[op.aIdx!] })
    } else if (op.kind === 'del') {
      parts.push({ kind: 'del', text: a[op.aIdx!] })
    } else {
      parts.push({ kind: 'add', text: b[op.bIdx!] })
    }
  }
  return mergeWordParts(parts)
}

export function diffWords(oldText: string, newText: string): { oldParts: WordDiffPart[]; newParts: WordDiffPart[] } {
  if (oldText === newText) {
    return {
      oldParts: oldText ? [{ kind: 'equal', text: oldText }] : [],
      newParts: newText ? [{ kind: 'equal', text: newText }] : [],
    }
  }
  const a = tokenizeForWordDiff(oldText)
  const b = tokenizeForWordDiff(newText)
  const ops = lcsOps(a, b, (x, y) => x === y)
  const oldParts: WordDiffPart[] = []
  const newParts: WordDiffPart[] = []

  for (const op of ops) {
    if (op.kind === 'equal') {
      const token = a[op.aIdx!]
      oldParts.push({ kind: 'equal', text: token })
      newParts.push({ kind: 'equal', text: token })
    } else if (op.kind === 'del') {
      oldParts.push({ kind: 'del', text: a[op.aIdx!] })
    } else {
      newParts.push({ kind: 'add', text: b[op.bIdx!] })
    }
  }

  return {
    oldParts: mergeWordParts(oldParts),
    newParts: mergeWordParts(newParts),
  }
}

export function diffLines(baseline: string, current: string): DiffLineOp[] {
  const oldLines = splitNormalizedLines(baseline)
  const newLines = splitNormalizedLines(current)
  if (oldLines.length === 0 && newLines.length === 0) return []
  if (oldLines.length === newLines.length && oldLines.every((l, i) => l === newLines[i])) {
    return oldLines.map((text, idx) => ({
      kind: 'equal',
      oldLineNo: idx + 1,
      newLineNo: idx + 1,
      text,
    }))
  }
  const ops = lcsOps(oldLines, newLines, (x, y) => x === y)
  return ops.map((op) => ({
    kind: op.kind,
    oldLineNo: op.aIdx !== null ? op.aIdx + 1 : null,
    newLineNo: op.bIdx !== null ? op.bIdx + 1 : null,
    text: op.kind === 'add' ? newLines[op.bIdx!] : oldLines[op.aIdx!],
  }))
}

export function buildDiffHunks(baseline: string, current: string): DiffHunk[] {
  return buildDiffHunksFromOps(diffLines(baseline, current))
}

export function summarizeDiff(hunks: DiffHunk[]): DiffSummary {
  let added = 0
  let deleted = 0
  for (const hunk of hunks) {
    added += hunk.newLines.length
    deleted += hunk.oldLines.length
  }
  return { added, deleted, hunkCount: hunks.length }
}

/**
 * Revert a single hunk in `current` back to `hunk.oldLines`.
 * Used for both "拒绝" (Revision mode) and "← 还原" (Compare mode).
 */
export function applyRevertHunk(current: string, hunk: DiffHunk): string {
  const usesCrlf = current.includes('\r\n')
  const lines = splitNormalizedLines(current)
  const hadTrailingNewline = normalizeLineEndings(current).endsWith('\n') && current.length > 0
  // Note: splitNormalizedLines already preserves a trailing '' element when text ends with '\n'.
  // Replace newLines slice in current lines with oldLines.
  const insertPos = hunk.kind === 'del' ? hunk.newStart : hunk.newStart - 1
  const deleteCount = hunk.kind === 'del' ? 0 : hunk.newLines.length
  const clampedPos = Math.max(0, Math.min(lines.length, insertPos))
  const nextLines = [
    ...lines.slice(0, clampedPos),
    ...hunk.oldLines,
    ...lines.slice(clampedPos + deleteCount),
  ]
  const joined = nextLines.join(usesCrlf ? '\r\n' : '\n')
  if (hadTrailingNewline && nextLines.length === 0) return ''
  return joined
}

/**
 * Accept a single hunk into the internal `baseline` by replacing `hunk.oldLines` with `hunk.newLines`.
 * Never touches disk or Git.
 */
export function applyAcceptHunk(baseline: string, hunk: DiffHunk): string {
  const usesCrlf = baseline.includes('\r\n')
  const lines = splitNormalizedLines(baseline)
  const insertPos = hunk.kind === 'add' ? hunk.oldStart : hunk.oldStart - 1
  const deleteCount = hunk.kind === 'add' ? 0 : hunk.oldLines.length
  const clampedPos = Math.max(0, Math.min(lines.length, insertPos))
  const nextLines = [
    ...lines.slice(0, clampedPos),
    ...hunk.newLines,
    ...lines.slice(clampedPos + deleteCount),
  ]
  return nextLines.join(usesCrlf ? '\r\n' : '\n')
}

/**
 * Apply a single hunk from `current` onto `baseline` while preserving CRLF when present.
 * Used for Compare mode "→ 写入右侧" when comparing against a real local file.
 */
export function applyHunkToBaseline(baseline: string, hunk: DiffHunk): string {
  const usesCrlf = baseline.includes('\r\n')
  const lines = splitNormalizedLines(baseline)
  const insertPos = hunk.kind === 'add' ? hunk.oldStart : hunk.oldStart - 1
  const deleteCount = hunk.kind === 'add' ? 0 : hunk.oldLines.length
  const clampedPos = Math.max(0, Math.min(lines.length, insertPos))
  const nextLines = [
    ...lines.slice(0, clampedPos),
    ...hunk.newLines,
    ...lines.slice(clampedPos + deleteCount),
  ]
  return nextLines.join(usesCrlf ? '\r\n' : '\n')
}

export function isDiffTooLarge(baseline: string, current: string): boolean {
  const aCount = splitNormalizedLines(baseline).length
  const bCount = splitNormalizedLines(current).length
  return aCount + bCount > MAX_DIFF_LINES_TOTAL
}

export function buildSplitRowsFromOps(
  ops: DiffLineOp[],
  hunks: DiffHunk[],
  onlyChanges = false,
): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []

  let idx = 0
  let hunkIdx = 0
  while (idx < ops.length) {
    if (ops[idx].kind === 'equal') {
      rows.push({
        kind: 'equal',
        oldLineNo: ops[idx].oldLineNo,
        newLineNo: ops[idx].newLineNo,
        oldText: ops[idx].text,
        newText: ops[idx].text,
      })
      idx++
      continue
    }

    const hunk = hunks[hunkIdx++]
    const dels: DiffLineOp[] = []
    const adds: DiffLineOp[] = []
    while (idx < ops.length && ops[idx].kind !== 'equal') {
      if (ops[idx].kind === 'del') dels.push(ops[idx])
      else adds.push(ops[idx])
      idx++
    }
    const maxLen = Math.max(dels.length, adds.length)
    for (let k = 0; k < maxLen; k++) {
      const d = dels[k]
      const a = adds[k]
      const row: SplitDiffRow = {
        kind: 'change',
        hunkId: hunk?.id,
        isHunkStart: k === 0,
        oldLineNo: d?.oldLineNo ?? null,
        newLineNo: a?.newLineNo ?? null,
        oldText: d?.text ?? null,
        newText: a?.text ?? null,
      }
      if (d && a) {
        const wd = diffWords(d.text, a.text)
        row.oldWordDiff = wd.oldParts
        row.newWordDiff = wd.newParts
      }
      rows.push(row)
    }
  }

  if (!onlyChanges) return rows
  return collapseEqualRows(rows, 1)
}

export function buildUnifiedRowsFromOps(
  ops: DiffLineOp[],
  hunks: DiffHunk[],
  onlyChanges = false,
): UnifiedDiffRow[] {
  const rows: UnifiedDiffRow[] = []

  let idx = 0
  let hunkIdx = 0
  while (idx < ops.length) {
    if (ops[idx].kind === 'equal') {
      rows.push({
        kind: 'equal',
        oldLineNo: ops[idx].oldLineNo,
        newLineNo: ops[idx].newLineNo,
        text: ops[idx].text,
      })
      idx++
      continue
    }

    const hunk = hunks[hunkIdx++]
    const dels: DiffLineOp[] = []
    const adds: DiffLineOp[] = []
    while (idx < ops.length && ops[idx].kind !== 'equal') {
      if (ops[idx].kind === 'del') dels.push(ops[idx])
      else adds.push(ops[idx])
      idx++
    }
    const pairCount = Math.min(dels.length, adds.length)
    const delWordDiffs: Array<WordDiffPart[] | undefined> = []
    const addWordDiffs: Array<WordDiffPart[] | undefined> = []
    for (let k = 0; k < pairCount; k++) {
      const wd = diffWords(dels[k].text, adds[k].text)
      delWordDiffs.push(wd.oldParts)
      addWordDiffs.push(wd.newParts)
    }

    for (let k = 0; k < dels.length; k++) {
      rows.push({
        kind: 'del',
        hunkId: hunk?.id,
        oldLineNo: dels[k].oldLineNo,
        newLineNo: null,
        text: dels[k].text,
        wordDiff: delWordDiffs[k],
      })
    }
    for (let k = 0; k < adds.length; k++) {
      rows.push({
        kind: 'add',
        hunkId: hunk?.id,
        oldLineNo: null,
        newLineNo: adds[k].newLineNo,
        text: adds[k].text,
        wordDiff: addWordDiffs[k],
      })
    }
  }

  if (!onlyChanges) return rows
  return collapseEqualRows(rows, 1)
}

export function buildDiffHunksFromOps(ops: DiffLineOp[]): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let idx = 0
  let hunkIndex = 0
  let lastOldLine = 0
  let lastNewLine = 0

  while (idx < ops.length) {
    const op = ops[idx]
    if (op.kind === 'equal') {
      lastOldLine = op.oldLineNo ?? lastOldLine
      lastNewLine = op.newLineNo ?? lastNewLine
      idx++
      continue
    }

    const oldLines: string[] = []
    const newLines: string[] = []
    let oldStart = 0
    let oldEnd = 0
    let newStart = 0
    let newEnd = 0

    while (idx < ops.length && ops[idx].kind !== 'equal') {
      const cur = ops[idx]
      if (cur.kind === 'del') {
        const lineNo = cur.oldLineNo!
        if (oldStart === 0) oldStart = lineNo
        oldEnd = lineNo
        lastOldLine = lineNo
        oldLines.push(cur.text)
      } else {
        const lineNo = cur.newLineNo!
        if (newStart === 0) newStart = lineNo
        newEnd = lineNo
        lastNewLine = lineNo
        newLines.push(cur.text)
      }
      idx++
    }

    const kind: HunkKind =
      oldLines.length > 0 && newLines.length > 0
        ? 'mod'
        : oldLines.length > 0
          ? 'del'
          : 'add'

    if (oldStart === 0) {
      oldStart = lastOldLine
      oldEnd = lastOldLine
    }
    if (newStart === 0) {
      newStart = lastNewLine
      newEnd = lastNewLine
    }

    const oldText = oldLines.join('\n')
    const newText = newLines.join('\n')
    const hunk: DiffHunk = {
      id: `h-${hunkIndex++}`,
      kind,
      oldStart,
      oldEnd,
      newStart,
      newEnd,
      oldLines,
      newLines,
      oldText,
      newText,
    }

    if (kind === 'mod') {
      const wd = diffWords(oldText, newText)
      hunk.oldWordDiff = wd.oldParts
      hunk.newWordDiff = wd.newParts
    }

    hunks.push(hunk)
  }

  return hunks
}

export function buildSplitRows(baseline: string, current: string, onlyChanges = false): SplitDiffRow[] {
  const ops = diffLines(baseline, current)
  const hunks = buildDiffHunksFromOps(ops)
  return buildSplitRowsFromOps(ops, hunks, onlyChanges)
}

export function buildUnifiedRows(baseline: string, current: string, onlyChanges = false): UnifiedDiffRow[] {
  const ops = diffLines(baseline, current)
  const hunks = buildDiffHunksFromOps(ops)
  return buildUnifiedRowsFromOps(ops, hunks, onlyChanges)
}

function collapseEqualRows<T extends { kind: string }>(
  rows: T[],
  contextLines: number,
): T[] {
  const keep = new Array<boolean>(rows.length).fill(false)
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== 'equal') {
      for (let k = Math.max(0, i - contextLines); k <= Math.min(rows.length - 1, i + contextLines); k++) {
        keep[k] = true
      }
    }
  }
  const result: T[] = []
  let i = 0
  while (i < rows.length) {
    if (keep[i]) {
      result.push(rows[i])
      i++
      continue
    }
    let count = 0
    while (i < rows.length && !keep[i]) {
      count++
      i++
    }
    if (count > 0) {
      result.push({
        kind: 'collapse',
        oldLineNo: null,
        newLineNo: null,
        oldText: null,
        newText: null,
        text: '',
        collapsedCount: count,
      } as unknown as T)
    }
  }
  return result
}
