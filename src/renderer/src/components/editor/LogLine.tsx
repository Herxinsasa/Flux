import { memo } from 'react'
import { splitLogLineSegments, type LogLine as LogLineData } from '../../hooks/useLogParser'

export interface LogLineProps {
  item: LogLineData
}

/**
 * Single log line rendered inside react-virtuoso.
 * Uses the same monospace code font as other code files and highlights log timestamps & severity levels.
 * Wrapped in React.memo to avoid re-renders during virtual scrolling.
 */
export const LogLine = memo(function LogLine({ item }: LogLineProps) {
  const segments = splitLogLineSegments(item.text, item.level)
  const levelClass = item.level ? ` log-line--${item.level}` : ''

  return (
    <div
      className={`log-line${levelClass}`}
      data-log-level={item.level ?? undefined}
      style={{
        display: 'flex',
        alignItems: 'baseline',
        fontFamily: 'var(--font-mono)',
        fontSize: 'var(--font-code-size, 14px)',
        lineHeight: 1.65,
      }}
    >
      <span
        className="log-line-number"
        style={{
          width: 52,
          textAlign: 'right',
          paddingRight: 10,
          paddingLeft: 12,
          color: 'var(--text-tertiary)',
          fontVariantNumeric: 'tabular-nums',
          userSelect: 'none',
          flexShrink: 0,
        }}
      >
        {item.index}
      </span>
      <span
        className="log-line-text"
        style={{
          color: item.level === 'debug' ? 'var(--log-debug)' : 'var(--text-primary)',
          whiteSpace: 'pre',
        }}
      >
        {segments.length === 0
          ? item.text
          : segments.map((seg, idx) => {
              if (seg.kind === 'timestamp') {
                return (
                  <span key={idx} className="log-token-timestamp">
                    {seg.text}
                  </span>
                )
              }
              if (seg.kind === 'level') {
                return (
                  <span
                    key={idx}
                    className="log-token-level"
                    style={{ color: item.color ?? undefined }}
                  >
                    {seg.text}
                  </span>
                )
              }
              return <span key={idx}>{seg.text}</span>
            })}
      </span>
    </div>
  )
})
