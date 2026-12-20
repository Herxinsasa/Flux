import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { DiffHunk } from '../../../../shared/revision-diff'
import {
  REVISION_BASELINE_LABEL,
  REVISION_MARKUP_LABEL,
  type RevisionBaselineSource,
  type RevisionMarkupView,
} from '../../stores/revisionStore'
import { RoundedDropdown, type RoundedDropdownOption } from '../common/RoundedDropdown'

interface RevisionSubBarProps {
  markupView: RevisionMarkupView
  baselineSource: RevisionBaselineSource
  hunks: DiffHunk[]
  activeHunkId: string | null
  gitStatus: 'idle' | 'loading' | 'ready' | 'unavailable'
  gitMessage: string | null
  onChangeMarkup: (view: RevisionMarkupView) => void
  onChangeBaseline: (source: RevisionBaselineSource) => void
  onPrev: () => void
  onNext: () => void
  onAccept: () => void
  onReject: () => void
  onAcceptAll: () => void
  onRejectAll: () => void
}

const MARKUP_OPTIONS: RoundedDropdownOption<RevisionMarkupView>[] = [
  { value: 'all', label: REVISION_MARKUP_LABEL.all },
  { value: 'simple', label: REVISION_MARKUP_LABEL.simple },
  { value: 'none', label: REVISION_MARKUP_LABEL.none },
]

const BASELINE_OPTIONS: RoundedDropdownOption<RevisionBaselineSource>[] = [
  { value: 'snapshot', label: REVISION_BASELINE_LABEL.snapshot },
  { value: 'saved', label: REVISION_BASELINE_LABEL.saved },
  { value: 'git', label: REVISION_BASELINE_LABEL.git },
]

const MORE_OPTIONS: RoundedDropdownOption<'acceptAll' | 'rejectAll'>[] = [
  { value: 'acceptAll', label: '全部接受' },
  { value: 'rejectAll', label: '全部拒绝' },
]

export function RevisionSubBar({
  markupView,
  baselineSource,
  hunks,
  activeHunkId,
  gitStatus,
  gitMessage,
  onChangeMarkup,
  onChangeBaseline,
  onPrev,
  onNext,
  onAccept,
  onReject,
  onAcceptAll,
  onRejectAll,
}: RevisionSubBarProps) {
  const activeIdx = hunks.findIndex((h) => h.id === activeHunkId)
  const displayIndex = hunks.length === 0 ? 0 : activeIdx >= 0 ? activeIdx + 1 : 1
  const canAct = hunks.length > 0

  return (
    <div className="flux-sub-bar" role="toolbar" aria-label="修订工具栏">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <RoundedDropdown
          ariaLabel="标记显示"
          label={REVISION_MARKUP_LABEL[markupView]}
          options={MARKUP_OPTIONS}
          value={markupView}
          onSelect={onChangeMarkup}
        />
        <RoundedDropdown
          ariaLabel="对照基准"
          label={REVISION_BASELINE_LABEL[baselineSource]}
          options={BASELINE_OPTIONS}
          value={baselineSource}
          onSelect={onChangeBaseline}
        />
        {baselineSource === 'git' && gitStatus === 'loading' && (
          <span className="text-xs text-[var(--text-hint)]">正在读取…</span>
        )}
        {baselineSource === 'git' && gitStatus === 'unavailable' && (
          <span className="text-xs text-[var(--warning)]" role="status">
            {gitMessage ?? 'Git HEAD 不可用'}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {canAct ? (
          <>
            <button
              type="button"
              className="flux-icon-step-btn"
              onClick={onPrev}
              aria-label="上一处修订"
              title="上一处"
            >
              <ChevronLeft size={13} aria-hidden="true" />
            </button>
            <span className="tabular-nums px-1 text-xs text-[var(--text-tertiary)]">
              {displayIndex} / {hunks.length}
            </span>
            <button
              type="button"
              className="flux-icon-step-btn"
              onClick={onNext}
              aria-label="下一处修订"
              title="下一处"
            >
              <ChevronRight size={13} aria-hidden="true" />
            </button>
            <span className="flux-toolbar-divider" aria-hidden="true" />
            <button type="button" className="flux-rev-accept-btn" onClick={onAccept}>
              接受
            </button>
            <button type="button" className="flux-rev-reject-btn" onClick={onReject}>
              拒绝
            </button>
            <RoundedDropdown
              ariaLabel="更多修订操作"
              label="⋯"
              align="right"
              options={MORE_OPTIONS}
              onSelect={(action) => {
                if (action === 'acceptAll') onAcceptAll()
                else onRejectAll()
              }}
            />
          </>
        ) : (
          <span className="text-xs text-[var(--text-hint)]">已全部处理</span>
        )}
      </div>
    </div>
  )
}
