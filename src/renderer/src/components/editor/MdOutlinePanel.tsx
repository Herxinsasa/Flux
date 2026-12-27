import { useMemo, useState } from 'react'
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Search, X } from 'lucide-react'
import { parseMarkdownOutline, type MdOutlineItem } from '../../utils/markdownHeadingIds'
import { useT } from '../../utils/i18n'

interface MdOutlinePanelProps {
  content: string
  onPick: (item: MdOutlineItem) => void
  activeId?: string | null
  onClose?: () => void
}

interface OutlineTreeEntry {
  item: MdOutlineItem
  parentId: string | null
  hasChildren: boolean
}

export function buildOutlineTreeMeta(items: MdOutlineItem[]): OutlineTreeEntry[] {
  const stack: MdOutlineItem[] = []
  const parentMap = new Map<string, string | null>()
  const childrenCount = new Map<string, number>()

  for (const item of items) {
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) {
      stack.pop()
    }
    const parent = stack.length > 0 ? stack[stack.length - 1] : null
    parentMap.set(item.id, parent?.id ?? null)
    if (parent) {
      childrenCount.set(parent.id, (childrenCount.get(parent.id) ?? 0) + 1)
    }
    stack.push(item)
  }

  return items.map((item) => ({
    item,
    parentId: parentMap.get(item.id) ?? null,
    hasChildren: (childrenCount.get(item.id) ?? 0) > 0,
  }))
}

export function MdOutlinePanel({ content, onPick, activeId = null, onClose }: MdOutlinePanelProps) {
  const { t } = useT()
  const items = useMemo(() => parseMarkdownOutline(content), [content])
  const entries = useMemo(() => buildOutlineTreeMeta(items), [items])
  const [query, setQuery] = useState('')
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())

  const parentLookup = useMemo(() => {
    const map = new Map<string, string | null>()
    for (const entry of entries) map.set(entry.item.id, entry.parentId)
    return map
  }, [entries])

  const collapsibleIds = useMemo(
    () => entries.filter((entry) => entry.hasChildren).map((entry) => entry.item.id),
    [entries],
  )

  const trimmedQuery = query.trim().toLowerCase()

  const visibleEntries = useMemo(() => {
    if (trimmedQuery) {
      const matched = new Set<string>()
      const visible = new Set<string>()
      for (const entry of entries) {
        if (entry.item.text.toLowerCase().includes(trimmedQuery)) {
          matched.add(entry.item.id)
          visible.add(entry.item.id)
          let cur = entry.parentId
          while (cur) {
            visible.add(cur)
            cur = parentLookup.get(cur) ?? null
          }
        }
      }
      return entries
        .filter((entry) => visible.has(entry.item.id))
        .map((entry) => ({ ...entry, isSearchMatch: matched.has(entry.item.id) }))
    }

    return entries
      .filter((entry) => {
        let cur = entry.parentId
        while (cur) {
          if (collapsedIds.has(cur)) return false
          cur = parentLookup.get(cur) ?? null
        }
        return true
      })
      .map((entry) => ({ ...entry, isSearchMatch: false }))
  }, [collapsedIds, entries, parentLookup, trimmedQuery])

  const allCollapsed =
    collapsibleIds.length > 0 && collapsibleIds.every((id) => collapsedIds.has(id))

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set())
    } else {
      setCollapsedIds(new Set(collapsibleIds))
    }
  }

  return (
    <div className="flex flex-col min-h-0 h-full w-full font-[var(--font-ui)]">
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[12px] font-semibold tracking-wide text-[var(--text-secondary)]">
            {t('大纲', 'Outline')}
          </span>
          {items.length > 0 && (
            <span className="text-[11px] tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--hover)] text-[var(--text-tertiary)]">
              {trimmedQuery ? visibleEntries.filter((e) => e.isSearchMatch).length : items.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {collapsibleIds.length > 0 && !trimmedQuery && (
            <button
              type="button"
              onClick={toggleCollapseAll}
              aria-label={allCollapsed ? t('全部展开大纲', 'Expand all') : t('全部折叠大纲', 'Collapse all')}
              title={allCollapsed ? t('全部展开', 'Expand All') : t('全部折叠', 'Collapse All')}
              className="p-0.5 rounded-[var(--radius-sm)] text-[var(--text-hint)] hover:text-[var(--text-primary)] hover:bg-[var(--hover)] border-0 bg-transparent cursor-pointer flex items-center justify-center"
            >
              {allCollapsed ? (
                <ChevronsUpDown size={13} aria-hidden="true" />
              ) : (
                <ChevronsDownUp size={13} aria-hidden="true" />
              )}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('关闭大纲', 'Close outline')}
              title={t('关闭大纲（也可向左拖到底关闭）', 'Close outline (or drag left edge to hide)')}
              className="p-0.5 rounded-[var(--radius-sm)] text-[var(--text-hint)] hover:text-[var(--text-primary)] hover:bg-[var(--hover)] border-0 bg-transparent cursor-pointer flex items-center justify-center"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <div className="shrink-0 px-2 py-1.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-[var(--radius-sm)] bg-[var(--bg-card)] border border-[var(--border-subtle)] focus-within:border-[var(--accent)] transition-colors">
            <Search size={12} className="shrink-0 text-[var(--text-hint)]" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('搜索大纲…', 'Filter outline…')}
              aria-label={t('搜索大纲', 'Search outline')}
              className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-hint)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('清空搜索', 'Clear search')}
                title={t('清空搜索', 'Clear search')}
                className="p-0 border-0 bg-transparent text-[var(--text-hint)] hover:text-[var(--text-primary)] cursor-pointer flex items-center justify-center"
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-[12.5px] text-[var(--text-hint)] px-3 py-6 text-center">
          {t('当前文档无标题', 'No headings')}
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-[12.5px] text-[var(--text-hint)] px-3 py-6 text-center">
          {t('未找到匹配标题', 'No matching headings')}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flux-scroll flux-scroll--panel overflow-y-auto overflow-x-hidden py-1.5 px-1.5">
          <ul className="list-none m-0 p-0 flex flex-col gap-0.5">
            {visibleEntries.map(({ item, hasChildren, isSearchMatch }) => {
              const isActive = activeId === item.id
              const isTop = item.level === 1
              const isCollapsed = !trimmedQuery && collapsedIds.has(item.id)
              const indentPx = 4 + (item.level - 1) * 12
              return (
                <li key={item.id} className="flex items-center min-w-0">
                  <div
                    className={`flex items-center flex-1 min-w-0 rounded-[var(--radius-sm)] transition-colors ${
                      isActive
                        ? 'bg-[var(--selection)] text-[var(--accent)] font-medium'
                        : isTop
                          ? 'text-[var(--text-primary)] font-medium hover:bg-[var(--hover)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--hover)] hover:text-[var(--text-primary)]'
                    }`}
                    style={{ paddingLeft: indentPx }}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        disabled={Boolean(trimmedQuery)}
                        onClick={(event) => {
                          event.stopPropagation()
                          if (trimmedQuery) return
                          toggleCollapse(item.id)
                        }}
                        aria-label={
                          isCollapsed
                            ? t(`展开 ${item.text}`, `Expand ${item.text}`)
                            : t(`折叠 ${item.text}`, `Collapse ${item.text}`)
                        }
                        aria-expanded={!isCollapsed}
                        className="shrink-0 w-4 h-4 mr-0.5 p-0 border-0 bg-transparent text-[var(--text-hint)] hover:text-[var(--text-primary)] disabled:opacity-40 disabled:cursor-default cursor-pointer flex items-center justify-center rounded"
                      >
                        <ChevronRight
                          size={12}
                          className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`}
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      <span className="shrink-0 w-4 mr-0.5" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      aria-current={isActive ? 'location' : undefined}
                      className={`flex-1 min-w-0 text-left truncate py-1.5 pr-2 border-0 bg-transparent cursor-pointer text-inherit ${
                        isSearchMatch ? 'font-medium text-[var(--accent)]' : ''
                      }`}
                      style={{ fontSize: isTop ? 13 : 12.5 }}
                      title={item.text}
                      onClick={() => onPick(item)}
                    >
                      {item.text}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
