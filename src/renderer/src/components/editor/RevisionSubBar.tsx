import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { DiffHunk } from '../../../../shared/revision-diff'
import {
  REVISION_BASELINE_LABEL,
  REVISION_MARKUP_LABEL,
  type RevisionBaselineSource,
  type RevisionMarkupView,
} from '../../stores/revisionStore'
import { RoundedDropdown, type RoundedDropdownOption } from '../common/RoundedDropdown'
import { useT } from '../../utils/i18n'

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
  const { t } = useT()
  const activeIdx = hunks.findIndex((h) => h.id === activeHunkId)
  const displayIndex = hunks.length === 0 ? 0 : activeIdx >= 0 ? activeIdx + 1 : 1
  const canAct = hunks.length > 0

  const markupOptions: RoundedDropdownOption<RevisionMarkupView>[] = [
    { value: 'all', label: t(REVISION_MARKUP_LABEL.all, 'All Markup') },
    { value: 'simple', label: t(REVISION_MARKUP_LABEL.simple, 'Simple Markup') },
    { value: 'none', label: t(REVISION_MARKUP_LABEL.none, 'No Markup') },
  ]
  const baselineOptions: RoundedDropdownOption<RevisionBaselineSource>[] = [
    { value: 'snapshot', label: t(REVISION_BASELINE_LABEL.snapshot, 'Revision Snapshot') },
    { value: 'saved', label: t(REVISION_BASELINE_LABEL.saved, 'Saved Version') },
    { value: 'git', label: REVISION_BASELINE_LABEL.git },
  ]
  const moreOptions: RoundedDropdownOption<'acceptAll' | 'rejectAll'>[] = [
    { value: 'acceptAll', label: t('全部接受', 'Accept All') },
    { value: 'rejectAll', label: t('全部拒绝', 'Reject All') },
  ]

  const markupLabel = markupOptions.find((o) => o.value === markupView)?.label ?? REVISION_MARKUP_LABEL[markupView]
  const baselineLabel = baselineOptions.find((o) => o.value === baselineSource)?.label ?? REVISION_BASELINE_LABEL[baselineSource]

  return (
    <div className="flux-sub-bar" role="toolbar" aria-label={t('修订工具栏', 'Review toolbar')}>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <RoundedDropdown
          ariaLabel={t('标记显示', 'Display for Review')}
          label={markupLabel}
          options={markupOptions}
          value={markupView}
          onSelect={onChangeMarkup}
        />
        <RoundedDropdown
          ariaLabel={t('对照基准', 'Compare Baseline')}
          label={baselineLabel}
          options={baselineOptions}
          value={baselineSource}
          onSelect={onChangeBaseline}
        />
        {baselineSource === 'git' && gitStatus === 'loading' && (
          <span className="text-xs text-[var(--text-hint)]">{t('正在读取…', 'Loading…')}</span>
        )}
        {baselineSource === 'git' && gitStatus === 'unavailable' && (
          <span className="text-xs text-[var(--warning)]" role="status">
            {gitMessage ?? t('Git HEAD 不可用', 'Git HEAD unavailable')}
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
              aria-label={t('上一处修订', 'Previous change')}
              title={t('上一处', 'Previous')}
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
              aria-label={t('下一处修订', 'Next change')}
              title={t('下一处', 'Next')}
            >
              <ChevronRight size={13} aria-hidden="true" />
            </button>
            <span className="flux-toolbar-divider" aria-hidden="true" />
            <button type="button" className="flux-rev-accept-btn" onClick={onAccept}>
              {t('接受', 'Accept')}
            </button>
            <button type="button" className="flux-rev-reject-btn" onClick={onReject}>
              {t('拒绝', 'Reject')}
            </button>
            <RoundedDropdown
              ariaLabel={t('更多修订操作', 'More actions')}
              label="⋯"
              align="right"
              options={moreOptions}
              onSelect={(action) => {
                if (action === 'acceptAll') onAcceptAll()
                else onRejectAll()
              }}
            />
          </>
        ) : baselineSource === 'git' && gitStatus !== 'ready' ? null : (
          <span className="text-xs text-[var(--text-hint)]">{t('已全部处理', 'All resolved')}</span>
        )}
      </div>
    </div>
  )
}
