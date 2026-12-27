import { MenuBar } from './MenuBar'
import { Bot, CircleHelp, MessageSquareText, PanelLeft, Sun } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { tr } from '../../utils/i18n'

interface TitleBarProps {
  onOpenSettings?: () => void
  onOpenSkills?: () => void
  onOpenHelp?: () => void
  onOpenAbout?: () => void
  onToggleTheme?: () => void
  onToggleChat?: () => void
  chatVisible?: boolean
  onToggleReview?: () => void
  reviewVisible?: boolean
  reviewCount?: number
  onToggleWorkspace?: () => void
  workspaceVisible?: boolean
}

/**
 * 顶栏：主题化菜单 + 右侧拖拽区（系统窗口按钮由 OS 绘制，明暗由 nativeTheme 同步）
 */
export function TitleBar({ onOpenSettings, onOpenSkills, onOpenHelp, onOpenAbout, onToggleTheme, onToggleChat, chatVisible, onToggleReview, reviewVisible, reviewCount = 0, onToggleWorkspace, workspaceVisible }: TitleBarProps) {
  const language = useSettingsStore((s) => s.language)
  return (
    <div
      className="h-8 flex flex-row items-stretch shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]"
    >
      <div className="flex items-center pl-2" style={{ WebkitAppRegion: 'no-drag' }}>
        <button type="button" className="sidebar-toolbar-btn" title={workspaceVisible ? tr(language, '隐藏工作区', 'Hide workspace') : tr(language, '显示工作区', 'Show workspace')} onClick={onToggleWorkspace} aria-pressed={workspaceVisible}>
          <PanelLeft size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <MenuBar onOpenSettings={onOpenSettings} onOpenSkills={onOpenSkills} onOpenHelp={onOpenHelp} onOpenAbout={onOpenAbout} />
      <div
        className="flex-1 min-w-0"
        style={{ WebkitAppRegion: 'drag' }}
        aria-hidden
      />
      <div className="flex items-center gap-1 pr-2" style={{ WebkitAppRegion: 'no-drag' }}>
        <button type="button" className="sidebar-toolbar-btn sidebar-toolbar-btn--with-badge" title={reviewCount > 0 ? tr(language, `${reviewVisible ? '关闭' : '打开'}批注，${reviewCount} 条未解决`, `${reviewVisible ? 'Close' : 'Open'} comments (${reviewCount} open)`) : reviewVisible ? tr(language, '关闭批注', 'Close comments') : tr(language, '打开批注', 'Open comments')} onClick={onToggleReview} aria-pressed={reviewVisible}>
          <MessageSquareText size={14} strokeWidth={1.75} aria-hidden />
          {reviewCount > 0 && <span className="sidebar-toolbar-badge">{reviewCount > 99 ? '99+' : reviewCount}</span>}
        </button>
        <button type="button" className="sidebar-toolbar-btn" title={chatVisible ? tr(language, '隐藏 AI 面板', 'Hide AI panel') : tr(language, '显示 AI 面板', 'Show AI panel')} onClick={onToggleChat} aria-pressed={chatVisible}>
          <Bot size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <button type="button" className="sidebar-toolbar-btn" title={tr(language, '主题切换', 'Toggle theme')} onClick={onToggleTheme}>
          <Sun size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <button type="button" className="sidebar-toolbar-btn" title={tr(language, '帮助', 'Help')} onClick={onOpenHelp}>
          <CircleHelp size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    </div>
  )
}
