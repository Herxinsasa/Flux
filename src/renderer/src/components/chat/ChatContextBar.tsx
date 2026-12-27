import {
  MAX_REQUEST_INPUT_CHARS,
  WARN_INPUT_CHARS,
  estimateInputChars,
  type BudgetChatMessage,
} from '../../../../shared/context-budget'
import { useT } from '../../utils/i18n'

interface ChatContextBarProps {
  history: BudgetChatMessage[]
  prefaceChars: number
  userMessageChars: number
  systemChars: number
  hasSummary: boolean
  isRunning: boolean
  isAutoCompressing?: boolean
}

export function ChatContextBar({
  history,
  prefaceChars,
  userMessageChars,
  systemChars,
  hasSummary,
  isRunning,
  isAutoCompressing = false,
}: ChatContextBarProps) {
  const { language } = useT()
  const estimate = estimateInputChars({
    system: 'x'.repeat(systemChars + (hasSummary ? 2000 : 0)),
    preface: prefaceChars > 0 ? 'x'.repeat(prefaceChars) : undefined,
    history,
    userMessage: 'x'.repeat(Math.max(1, userMessageChars)),
  })

  const pct = Math.min(100, Math.round((estimate.total / MAX_REQUEST_INPUT_CHARS) * 100))
  const level =
    estimate.total > MAX_REQUEST_INPUT_CHARS
      ? 'over'
      : estimate.total >= WARN_INPUT_CHARS
        ? 'warn'
        : 'ok'

  const barColor =
    level === 'over'
      ? 'var(--error)'
      : level === 'warn'
        ? 'var(--warning, #d4a017)'
        : 'var(--accent)'

  const kb = Math.round(estimate.total / 1024)
  const capKb = Math.round(MAX_REQUEST_INPUT_CHARS / 1024)

  return (
    <div
      className="chat-context-bar-wrap"
      style={{
        padding: '8px 8px 0 8px',
        borderTop: '1px solid var(--border-subtle)',
        background: 'transparent',
      }}
    >
      <div
        className="chat-context-bar"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          padding: '7px 10px',
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-card)',
          fontFamily: 'var(--font-ui)',
          fontSize: 12,
          color: 'var(--text-tertiary)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              flex: 1,
              height: 4,
              borderRadius: 999,
              background: 'var(--border-subtle)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: 999,
                background: barColor,
                transition: 'width 0.2s ease',
              }}
            />
          </div>
          <span
            style={{
              whiteSpace: 'nowrap',
              fontVariantNumeric: 'tabular-nums',
              color: level === 'ok' ? undefined : barColor,
            }}
          >
            ≈ {kb} / {capKb} KB ({estimate.tokenEstimate.toLocaleString()} tokens)
          </span>
        </div>
        {isAutoCompressing ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              fontSize: 11.5,
              color: 'var(--warning, #d4a017)',
            }}
          >
            {language === 'en' ? 'Compacting context…' : '正在压缩上下文，暂不可发送…'}
          </div>
        ) : !isRunning ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11.5,
              color: 'var(--text-hint)',
            }}
          >
            <span>
              {language === 'en'
                ? level === 'ok'
                  ? 'Context usage normal'
                  : level === 'warn'
                    ? 'Approaching context limit'
                    : 'Context limit exceeded'
                : level === 'ok'
                  ? '上下文用量正常'
                  : level === 'warn'
                    ? '上下文接近上限'
                    : '上下文已超出上限'}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--text-tertiary)' }}>
              <span
                aria-hidden="true"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: 'var(--success)',
                }}
              />
              {language === 'en' ? 'Auto-compact on' : '自动压缩已启用'}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  )
}
