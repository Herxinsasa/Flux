import { useMemo } from 'react'
import {
  buildDiffHunksFromOps,
  buildSplitRowsFromOps,
  buildUnifiedRowsFromOps,
  diffLines,
  isDiffTooLarge,
  summarizeDiff,
  type DiffHunk,
  type WordDiffPart,
} from '../../../../shared/revision-diff'
import type { CompareBaselineKind, CompareBaselineState, DiffLayout } from '../../stores/revisionStore'
import { RoundedDropdown, type RoundedDropdownOption } from '../common/RoundedDropdown'

interface CompareViewProps {
  baseline: CompareBaselineState
  currentContent: string
  diffLayout: DiffLayout
  onlyChanges: boolean
  /** 普通文本/代码无修订快照概念时可隐藏“修订快照”选项，默认 true 保留 Markdown 行为 */
  showSnapshotOption?: boolean
  /** 只读采样态禁止通过对比视图回写内容 */
  readOnly?: boolean
  onSelectBaselineKind: (kind: CompareBaselineKind) => void
  onChangeLayout: (layout: DiffLayout) => void
  onToggleOnlyChanges: () => void
  onRevertHunk: (hunk: DiffHunk) => void
  /** 右侧基准为本地真实文件时，支持将左侧当前文档的差异块写入右侧文件 */
  onApplyToBaseline?: (hunk: DiffHunk) => void | Promise<void>
}

const COMPARE_BASELINE_OPTIONS: RoundedDropdownOption<CompareBaselineKind>[] = [
  { value: 'snapshot', label: '修订快照' },
  { value: 'saved', label: '已保存版本' },
  { value: 'git', label: 'Git HEAD' },
  { value: 'file', label: '选择本地文件…' },
]

function renderWordParts(parts: WordDiffPart[] | undefined, fallback: string | null, strongKind: 'add' | 'del') {
  if (fallback === null) return null
  if (!parts || parts.length === 0) return fallback || ' '
  return parts.map((part, idx) =>
    part.kind === strongKind ? (
      <span
        key={idx}
        className={strongKind === 'add' ? 'flux-diff-word-add' : 'flux-diff-word-del'}
      >
        {part.text}
      </span>
    ) : (
      <span key={idx}>{part.text}</span>
    ),
  )
}

export function CompareView({
  baseline,
  currentContent,
  diffLayout,
  onlyChanges,
  showSnapshotOption = true,
  readOnly = false,
  onSelectBaselineKind,
  onChangeLayout,
  onToggleOnlyChanges,
  onRevertHunk,
  onApplyToBaseline,
}: CompareViewProps) {
  const baselineOptions = useMemo(
    () => (showSnapshotOption ? COMPARE_BASELINE_OPTIONS : COMPARE_BASELINE_OPTIONS.filter((opt) => opt.value !== 'snapshot')),
    [showSnapshotOption],
  )
  const baselineText = baseline.content
  const canDiff = baselineText !== null && !baseline.loading && !baseline.error

  const tooLarge = canDiff && isDiffTooLarge(baselineText, currentContent)

  const { hunks, summary, splitRows, unifiedRows } = useMemo(() => {
    if (!canDiff || tooLarge) {
      return {
        hunks: [] as DiffHunk[],
        summary: { added: 0, deleted: 0, hunkCount: 0 },
        splitRows: [],
        unifiedRows: [],
      }
    }
    const ops = diffLines(baselineText, currentContent)
    const nextHunks = buildDiffHunksFromOps(ops)
    return {
      hunks: nextHunks,
      summary: summarizeDiff(nextHunks),
      splitRows: buildSplitRowsFromOps(ops, nextHunks, onlyChanges),
      unifiedRows: buildUnifiedRowsFromOps(ops, nextHunks, onlyChanges),
    }
  }, [canDiff, tooLarge, baselineText, currentContent, onlyChanges])

  const hunkById = useMemo(() => {
    const map = new Map<string, DiffHunk>()
    for (const h of hunks) map.set(h.id, h)
    return map
  }, [hunks])

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Control bar: strictly no ambiguous → arrow */}
      <div className="flux-sub-bar" role="toolbar" aria-label="对比控制栏">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-medium text-[var(--text-secondary)]">当前文档</span>
          <span className="text-xs px-1 text-[var(--text-hint)]">vs</span>
          <RoundedDropdown
            ariaLabel="对比基准"
            label={baseline.label}
            options={baselineOptions}
            value={baseline.kind}
            onSelect={onSelectBaselineKind}
          />
          {canDiff && (
            <span className="flex items-center gap-1.5 ml-1 tabular-nums flux-mono text-xs">
              <span className="flux-diff-stat-add">+{summary.added}</span>
              <span className="flux-diff-stat-del">−{summary.deleted}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flux-segmented-pill">
            <button
              type="button"
              className={`flux-segmented-btn ${diffLayout === 'split' ? 'is-active' : ''}`}
              onClick={() => onChangeLayout('split')}
            >
              并排
            </button>
            <button
              type="button"
              className={`flux-segmented-btn ${diffLayout === 'unified' ? 'is-active' : ''}`}
              onClick={() => onChangeLayout('unified')}
            >
              单栏
            </button>
          </div>
          <button
            type="button"
            className={`flux-toggle-chip ${onlyChanges ? 'is-active' : ''}`}
            aria-pressed={onlyChanges}
            onClick={onToggleOnlyChanges}
          >
            仅看改动
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 flux-scroll">
        {baseline.loading && (
          <div className="flux-compare-empty">正在读取对比基准…</div>
        )}

        {!baseline.loading && baseline.error && (
          <div className="flux-compare-error" role="alert">
            {baseline.error}
          </div>
        )}

        {canDiff && tooLarge && (
          <div className="flux-compare-error" role="alert">
            文档行数超过对比保护上限，已降级跳过实时差异渲染，请缩小文件范围后重试。
          </div>
        )}

        {canDiff && !tooLarge && hunks.length === 0 && (
          <div className="flux-compare-empty">与「{baseline.label}」相比没有差异</div>
        )}

        {canDiff && !tooLarge && hunks.length > 0 && diffLayout === 'split' && (
          <div className="flux-diff-frame">
            <div className="flux-diff-split-header">
              <div className="px-3 py-1.5 truncate">当前文档</div>
              <div className="px-1 py-1.5 text-center">操作</div>
              <div className="px-3 py-1.5 truncate">{baseline.label}</div>
            </div>
            <div className="flux-diff-mono">
              {splitRows.map((row, idx) => {
                if (row.kind === 'collapse') {
                  return (
                    <div key={`col-${idx}`} className="flux-diff-collapse">
                      已折叠 {row.collapsedCount} 行未修改内容
                    </div>
                  )
                }
                const hunk = row.hunkId ? hunkById.get(row.hunkId) : undefined
                const isChange = row.kind === 'change'
                const canWriteRight =
                  baseline.kind === 'file' && Boolean(baseline.filePath) && Boolean(onApplyToBaseline)
                return (
                  <div key={idx} className="flux-diff-split-row">
                    <div
                      className={`flux-diff-cell ${isChange && row.newText !== null ? 'is-add' : ''} ${row.newText === null ? 'is-empty' : ''}`}
                    >
                      <span className="flux-diff-lineno">{row.newLineNo ?? ''}</span>
                      <span className="flux-diff-text">
                        {renderWordParts(row.newWordDiff, row.newText, 'add')}
                      </span>
                    </div>
                    <div className="flux-diff-action-col">
                      {!readOnly && row.isHunkStart && hunk && (
                        <div className="flex flex-col items-center gap-1">
                          <button
                            type="button"
                            className="flux-diff-revert-btn"
                            title="用右侧基准还原左侧当前文档"
                            onClick={() => onRevertHunk(hunk)}
                          >
                            ← 还原
                          </button>
                          {canWriteRight && (
                            <button
                              type="button"
                              className="flux-diff-revert-btn"
                              title="将当前文档此块写入对比文件"
                              onClick={() => void onApplyToBaseline?.(hunk)}
                            >
                              → 写入
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div
                      className={`flux-diff-cell ${isChange && row.oldText !== null ? 'is-del' : ''} ${row.oldText === null ? 'is-empty' : ''}`}
                    >
                      <span className="flux-diff-lineno">{row.oldLineNo ?? ''}</span>
                      <span className="flux-diff-text">
                        {renderWordParts(row.oldWordDiff, row.oldText, 'del')}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {canDiff && !tooLarge && hunks.length > 0 && diffLayout === 'unified' && (
          <div className="flux-diff-frame max-w-4xl mx-auto">
            <div className="flux-diff-mono">
              {unifiedRows.map((row, idx) => {
                if (row.kind === 'collapse') {
                  return (
                    <div key={`col-${idx}`} className="flux-diff-collapse">
                      已折叠 {row.collapsedCount} 行未修改内容
                    </div>
                  )
                }
                const sign = row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '
                const cls =
                  row.kind === 'add' ? 'is-add' : row.kind === 'del' ? 'is-del' : ''
                return (
                  <div key={idx} className={`flux-diff-unified-row ${cls}`}>
                    <span className="flux-diff-lineno">{row.oldLineNo ?? ''}</span>
                    <span className="flux-diff-lineno">{row.newLineNo ?? ''}</span>
                    <span className="flux-diff-sign">{sign}</span>
                    <span className="flux-diff-text">
                      {row.kind === 'add'
                        ? renderWordParts(row.wordDiff, row.text, 'add')
                        : row.kind === 'del'
                          ? renderWordParts(row.wordDiff, row.text, 'del')
                          : row.text || ' '}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
