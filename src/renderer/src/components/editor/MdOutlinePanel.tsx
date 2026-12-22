import { useMemo } from 'react'
import { X } from 'lucide-react'
import { parseMarkdownOutline, type MdOutlineItem } from '../../utils/markdownHeadingIds'

interface MdOutlinePanelProps {
  content: string
  onPick: (item: MdOutlineItem) => void
  activeId?: string | null
  onClose?: () => void
}

export function MdOutlinePanel({ content, onPick, activeId = null, onClose }: MdOutlinePanelProps) {
  const items = useMemo(() => parseMarkdownOutline(content), [content])

  return (
    <div className="flex flex-col min-h-0 h-full w-full font-[var(--font-ui)]">
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[12px] font-semibold tracking-wide text-[var(--text-secondary)]">
            大纲
          </span>
          {items.length > 0 && (
            <span className="text-[11px] tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--hover)] text-[var(--text-tertiary)]">
              {items.length}
            </span>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭大纲"
            title="关闭大纲（也可向左拖到底关闭）"
            className="p-0.5 rounded-[var(--radius-sm)] text-[var(--text-hint)] hover:text-[var(--text-primary)] hover:bg-[var(--hover)] border-0 bg-transparent cursor-pointer flex items-center justify-center"
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-[12.5px] text-[var(--text-hint)] px-3 py-6 text-center">
          当前文档无标题
        </div>
      ) : (
        <div className="flex-1 min-h-0 flux-scroll flux-scroll--panel overflow-y-auto overflow-x-hidden py-1.5 px-1.5">
          <ul className="list-none m-0 p-0 flex flex-col gap-0.5">
            {items.map((item) => {
              const isActive = activeId === item.id
              const isTop = item.level === 1
              const indentPx = 8 + (item.level - 1) * 12
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={isActive ? 'location' : undefined}
                    className={`w-full text-left truncate py-1.5 pr-2 rounded-[var(--radius-sm)] border-0 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[var(--selection)] text-[var(--accent)] font-medium'
                        : isTop
                          ? 'bg-transparent text-[var(--text-primary)] font-medium hover:bg-[var(--hover)]'
                          : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--hover)] hover:text-[var(--text-primary)]'
                    }`}
                    style={{
                      paddingLeft: indentPx,
                      fontSize: isTop ? 13 : 12.5,
                    }}
                    title={item.text}
                    onClick={() => onPick(item)}
                  >
                    {item.text}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
