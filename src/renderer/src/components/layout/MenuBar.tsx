import { useState, useCallback, useEffect, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import type { RecentItemData } from '../../../../shared/recent'
import { useFileStore } from '../../stores/fileStore'
import { useEditorStore } from '../../stores/editorStore'
import { MARKDOWN_COMMAND_GROUPS } from '../editor/markdownCommandModel'
import { openNewWindow } from '../../utils/windowActions'
import { saveActiveDocument, saveActiveDocumentAs } from '../../utils/documentSave'
import { flushPendingEditorDraft } from '../../utils/editorDraftBuffer'
import { defaultExportFilename, documentTitleFromPath, preparePdfHtml } from '../../utils/pdfExport'
import { FluxToast, type FluxToastState } from '../common/FluxToast'
import { MacFileIcon, MacFolderIcon } from '../common/MacFileIcons'
import { useT } from '../../utils/i18n'

type TopMenu = 'file' | 'edit' | 'paragraph' | 'view' | 'help' | null
type FileSubmenu = 'recent' | 'export' | null

function fileExtensionOf(filePath: string): string {
  const base = filePath.split(/[/\\]/).pop() ?? filePath
  const dot = base.lastIndexOf('.')
  return dot >= 0 ? base.slice(dot) : ''
}

function fileBaseName(filePath: string): string {
  return filePath.split(/[/\\]/).pop() || filePath
}

interface MenuBarProps {
  onOpenSettings?: () => void
  onOpenSkills?: () => void
  onOpenHelp?: () => void
  onOpenAbout?: () => void
}

export function MenuBar({ onOpenSettings, onOpenSkills, onOpenHelp, onOpenAbout }: MenuBarProps) {
  const { t } = useT()
  const [open, setOpen] = useState<TopMenu>(null)
  const [fileSubmenu, setFileSubmenu] = useState<FileSubmenu>(null)
  const [recentItems, setRecentItems] = useState<RecentItemData[]>([])
  const [toast, setToast] = useState<FluxToastState | null>(null)
  const markdownMode = useEditorStore((state) => state.mode === 'markdown')
  const canSave = useEditorStore((state) => {
    const session = state.activeDocumentPath ? state.documentSessions[state.activeDocumentPath] : undefined
    return Boolean(session && !session.sampled && session.mode !== 'log')
  })
  const rootRef = useRef<HTMLDivElement>(null)
  const lastEditableRef = useRef<HTMLElement | null>(null)

  const refreshRecent = useCallback(async () => {
    try {
      const res = await window.electronAPI?.recent?.list?.()
      if (res?.success && Array.isArray(res.data)) {
        setRecentItems(res.data)
      }
    } catch {
      /* ignore */
    }
  }, [])

  const isEditableElement = useCallback((el: Element | null): el is HTMLElement => {
    if (!el || !(el instanceof HTMLElement)) return false
    const tag = el.tagName.toLowerCase()
    if (tag === 'textarea') return true
    if (tag === 'input') {
      const input = el as HTMLInputElement
      return !['button', 'checkbox', 'radio', 'file', 'submit', 'reset', 'color', 'range'].includes(input.type)
    }
    return el.isContentEditable
  }, [])

  const captureCurrentEditable = useCallback(() => {
    const active = document.activeElement
    if (isEditableElement(active)) {
      lastEditableRef.current = active
    }
  }, [isEditableElement])

  const restoreEditableFocus = useCallback((): HTMLElement | null => {
    const candidate = lastEditableRef.current
    if (candidate && document.contains(candidate)) {
      candidate.focus()
      return candidate
    }
    const active = document.activeElement
    if (isEditableElement(active)) return active
    return null
  }, [isEditableElement])

  const runNativeEdit = useCallback((action: 'cut' | 'copy' | 'paste' | 'select-all'): boolean => {
    const target = restoreEditableFocus()
    if (!target) return false

    if (action === 'select-all') {
      const tag = target.tagName.toLowerCase()
      if (tag === 'textarea' || tag === 'input') {
        const input = target as HTMLInputElement | HTMLTextAreaElement
        const len = input.value?.length ?? 0
        input.setSelectionRange(0, len)
        return true
      }
      return document.execCommand('selectAll')
    }

    const cmd = action === 'cut' ? 'cut' : action === 'copy' ? 'copy' : 'paste'
    return document.execCommand(cmd)
  }, [restoreEditableFocus])

  const close = useCallback(() => {
    setOpen(null)
    setFileSubmenu(null)
  }, [])

  const handleExport = useCallback(async (format: 'pdf' | 'html' | 'png') => {
    close()
    flushPendingEditorDraft()
    const editorState = useEditorStore.getState()
    if (editorState.mode !== 'markdown') return
    const currentFile = useFileStore.getState().currentFile
    const label = format === 'pdf' ? 'PDF' : format === 'html' ? 'HTML' : t('PNG 图片', 'PNG Image')
    try {
      const prepared = await preparePdfHtml(editorState.content, currentFile)
      const exporter = window.electronAPI.export[format]
      const response = await exporter({
        html: prepared.html,
        title: documentTitleFromPath(currentFile),
        defaultFilename: defaultExportFilename(currentFile, format),
        baseFilePath: currentFile,
        warnings: prepared.warnings,
      })
      if (!response.success) {
        setToast({ message: response.error ?? t(`${label} 导出失败`, `Failed to export ${label}`), variant: 'error' })
        return
      }
      if (response.data?.cancelled || !response.data?.filePath) return
      const warnings = response.data.warnings ?? prepared.warnings
      if (warnings.length > 0) {
        setToast({ message: t(`已导出 ${label}（含 ${warnings.length} 条提示）`, `Exported ${label} (${warnings.length} notices)`), variant: 'warn' })
      } else {
        setToast({ message: t(`${label} 已导出`, `Exported ${label}`), variant: 'success' })
      }
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : t(`${label} 导出失败`, `Failed to export ${label}`), variant: 'error' })
    }
  }, [close, t])

  const handleClearRecent = useCallback(async () => {
    try {
      const res = await window.electronAPI?.recent?.clear?.()
      if (res && !res.success) {
        setToast({ message: res.error ?? t('清除最近记录失败', 'Failed to clear recent items'), variant: 'error' })
        return
      }
      setRecentItems([])
      setToast({ message: t('已清除最近记录', 'Recent items cleared'), variant: 'success' })
    } catch {
      setToast({ message: t('清除最近记录失败', 'Failed to clear recent items'), variant: 'error' })
    }
  }, [t])

  useEffect(() => {
    if (!open) {
      setFileSubmenu(null)
      return
    }
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(null)
        setFileSubmenu(null)
      }
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const recentFiles = recentItems.filter((item) => item.kind === 'file')
  const recentFolders = recentItems.filter((item) => item.kind === 'folder')

  const btnClass =
    'px-2.5 py-1 rounded text-app-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover)] border-0 bg-transparent cursor-pointer font-[var(--font-ui)]'

  const itemClass =
    'flex items-center justify-between gap-4 w-full text-left px-3 py-1.5 text-app-sm text-[var(--text-primary)] hover:bg-[var(--hover)] cursor-pointer font-[var(--font-ui)] border-0 bg-transparent disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div
      ref={rootRef}
      className="flex items-center gap-0.5 shrink-0 px-1"
      style={{ WebkitAppRegion: 'no-drag' }}
    >
      <div className="relative">
        <button
          type="button"
          className={btnClass}
          onClick={() => {
            const next = open === 'file' ? null : 'file'
            setOpen(next)
            setFileSubmenu(null)
            if (next === 'file') void refreshRecent()
          }}
        >
          {t('文件', 'File')}
        </button>
        {open === 'file' && (
          <div
            className="absolute left-0 top-full mt-0.5 py-1 min-w-[228px] rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[200]"
          >
            <button
              type="button"
              className={itemClass}
              onMouseEnter={() => setFileSubmenu(null)}
              onClick={() => {
                close()
                void useFileStore.getState().createFile()
              }}
            >
              <span>{t('新建文件', 'New File')}</span>
            </button>
            <button
              type="button"
              className={itemClass}
              onMouseEnter={() => setFileSubmenu(null)}
              onClick={() => {
                close()
                void openNewWindow()
              }}
            >
              <span>{t('新建窗口', 'New Window')}</span>
              <span className="text-[var(--text-hint)] text-[11px]">Ctrl+Shift+N</span>
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" role="separator" />

            <button
              type="button"
              className={itemClass}
              onMouseEnter={() => setFileSubmenu(null)}
              onClick={() => {
                close()
                void useFileStore.getState().openFile()
              }}
            >
              <span>{t('打开文件…', 'Open File…')}</span>
              <span className="text-[var(--text-hint)] text-[11px]">Ctrl+O</span>
            </button>
            <button
              type="button"
              className={itemClass}
              onMouseEnter={() => setFileSubmenu(null)}
              onClick={() => {
                close()
                void useFileStore.getState().openFolder()
              }}
            >
              <span>{t('打开文件夹…', 'Open Folder…')}</span>
            </button>
            <div
              className="relative"
              onMouseEnter={() => {
                setFileSubmenu('recent')
                void refreshRecent()
              }}
            >
              <button
                type="button"
                className={itemClass}
                onClick={() => {
                  setFileSubmenu((prev) => (prev === 'recent' ? null : 'recent'))
                  void refreshRecent()
                }}
              >
                <span>{t('打开最近文档', 'Open Recent')}</span>
                <ChevronRight size={14} className="text-[var(--text-hint)] shrink-0" />
              </button>
              {fileSubmenu === 'recent' && (
                <div
                  className="absolute left-full top-0 ml-1 py-1 min-w-[260px] max-w-[340px] max-h-[380px] overflow-y-auto flux-scroll rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[210]"
                >
                  {recentFiles.length === 0 && recentFolders.length === 0 ? (
                    <div className="px-3 py-2 text-app-xs text-[var(--text-hint)]">{t('暂无最近记录', 'No recent items')}</div>
                  ) : (
                    <>
                      {recentFiles.length > 0 && (
                        <div>
                          <div className="px-3 py-1 text-[11px] font-medium text-[var(--text-hint)]">{t('最近文档', 'Recent Files')}</div>
                          {recentFiles.map((item) => (
                            <button
                              key={`file:${item.path}`}
                              type="button"
                              title={item.path}
                              disabled={!item.exists}
                              className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-app-sm text-[var(--text-primary)] hover:bg-[var(--hover)] cursor-pointer font-[var(--font-ui)] border-0 bg-transparent disabled:opacity-45 disabled:cursor-not-allowed"
                              onClick={() => {
                                close()
                                void useFileStore.getState().openFile(item.path)
                              }}
                            >
                              <MacFileIcon extension={fileExtensionOf(item.path)} size={15} />
                              <span className="truncate">{fileBaseName(item.path)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {recentFiles.length > 0 && recentFolders.length > 0 && (
                        <div className="my-1 border-t border-[var(--border-subtle)]" role="separator" />
                      )}
                      {recentFolders.length > 0 && (
                        <div>
                          <div className="px-3 py-1 text-[11px] font-medium text-[var(--text-hint)]">{t('最近工作区', 'Recent Folders')}</div>
                          {recentFolders.map((item) => (
                            <button
                              key={`folder:${item.path}`}
                              type="button"
                              title={item.path}
                              disabled={!item.exists}
                              className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-app-sm text-[var(--text-primary)] hover:bg-[var(--hover)] cursor-pointer font-[var(--font-ui)] border-0 bg-transparent disabled:opacity-45 disabled:cursor-not-allowed"
                              onClick={() => {
                                close()
                                void useFileStore.getState().openFolder(item.path)
                              }}
                            >
                              <MacFolderIcon size={15} />
                              <span className="truncate">{fileBaseName(item.path)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  <div className="my-1 border-t border-[var(--border-subtle)]" role="separator" />
                  <button
                    type="button"
                    className={itemClass}
                    disabled={recentItems.length === 0}
                    onClick={() => {
                      void handleClearRecent()
                    }}
                  >
                    <span>{t('清除最近记录', 'Clear Recent')}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="my-1 border-t border-[var(--border-subtle)]" role="separator" />

            <button
              type="button"
              className={itemClass}
              disabled={!canSave}
              onMouseEnter={() => setFileSubmenu(null)}
              onClick={() => {
                close()
                void saveActiveDocument()
              }}
            >
              <span>{t('保存', 'Save')}</span>
              <span className="text-[var(--text-hint)] text-[11px]">Ctrl+S</span>
            </button>
            <button
              type="button"
              className={itemClass}
              disabled={!canSave}
              onMouseEnter={() => setFileSubmenu(null)}
              onClick={() => {
                close()
                void saveActiveDocumentAs()
              }}
            >
              <span>{t('另存为…', 'Save As…')}</span>
              <span className="text-[var(--text-hint)] text-[11px]">Ctrl+Shift+S</span>
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" role="separator" />

            <div
              className="relative"
              onMouseEnter={() => {
                if (markdownMode) setFileSubmenu('export')
              }}
            >
              <button
                type="button"
                className={itemClass}
                disabled={!markdownMode}
                onClick={() => {
                  if (markdownMode) setFileSubmenu((prev) => (prev === 'export' ? null : 'export'))
                }}
              >
                <span>{t('导出', 'Export')}</span>
                <ChevronRight size={14} className="text-[var(--text-hint)] shrink-0" />
              </button>
              {fileSubmenu === 'export' && markdownMode && (
                <div
                  className="absolute left-full top-0 ml-1 py-1 min-w-[168px] rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[210]"
                >
                  <button
                    type="button"
                    className={itemClass}
                    onClick={() => {
                      void handleExport('pdf')
                    }}
                  >
                    <span>PDF…</span>
                  </button>
                  <button
                    type="button"
                    className={itemClass}
                    onClick={() => {
                      void handleExport('html')
                    }}
                  >
                    <span>HTML…</span>
                  </button>
                  <button
                    type="button"
                    className={itemClass}
                    onClick={() => {
                      void handleExport('png')
                    }}
                  >
                    <span>{t('图片 (PNG)…', 'Image (PNG)…')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          className={btnClass}
          onMouseDown={captureCurrentEditable}
          onClick={() => setOpen(open === 'edit' ? null : 'edit')}
        >
          {t('编辑', 'Edit')}
        </button>
        {open === 'edit' && (
          <div className="absolute left-0 top-full mt-0.5 py-1 min-w-[200px] rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[200]">
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                void runNativeEdit('cut')
              }}
            >
              {t('剪切', 'Cut')} <span className="text-[var(--text-hint)]">Ctrl+X</span>
            </button>
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                void runNativeEdit('copy')
              }}
            >
              {t('复制', 'Copy')} <span className="text-[var(--text-hint)]">Ctrl+C</span>
            </button>
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                void runNativeEdit('paste')
              }}
            >
              {t('粘贴', 'Paste')} <span className="text-[var(--text-hint)]">Ctrl+V</span>
            </button>
            <div className="mx-2 my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                useEditorStore.getState().requestMenuAction('find')
              }}
            >
              {t('查找', 'Find')} <span className="text-[var(--text-hint)]">Ctrl+F</span>
            </button>
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                const handled = runNativeEdit('select-all')
                if (!handled) {
                  useEditorStore.getState().requestMenuAction('select-all')
                }
              }}
            >
              {t('全选', 'Select All')} <span className="text-[var(--text-hint)]">Ctrl+A</span>
            </button>
          </div>
        )}
      </div>

      <div className="relative">
        <button type="button" className={btnClass} onClick={() => setOpen(open === 'paragraph' ? null : 'paragraph')}>
          {t('段落', 'Paragraph')}
        </button>
        {open === 'paragraph' && (
          <div className="absolute left-0 top-full mt-0.5 py-1 min-w-[200px] rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[200]">
            {MARKDOWN_COMMAND_GROUPS.map((group, groupIndex) => (
              <div key={group.label}>
                {groupIndex > 0 && <div className="mx-2 my-1 border-t border-[var(--border-subtle)]" />}
                <div className="px-3 py-1 text-xs text-[var(--text-hint)] select-none">{t(group.label, group.labelEn)}</div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={itemClass}
                    disabled={!markdownMode}
                    onClick={() => {
                      if (!markdownMode) return
                      close()
                      useEditorStore.getState().requestMarkdownCommand(item.id)
                    }}
                  >
                    {t(item.label, item.labelEn)}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="relative">
        <button type="button" className={btnClass} onClick={() => setOpen(open === 'view' ? null : 'view')}>
          {t('查看', 'View')}
        </button>
        {open === 'view' && (
          <div className="absolute left-0 top-full mt-0.5 py-1 min-w-[200px] rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[200]">
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                onOpenSkills?.()
              }}
            >
              {t('技能管理', 'Skills')}
            </button>
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                onOpenSettings?.()
              }}
            >
              {t('设置', 'Settings')}
            </button>
          </div>
        )}
      </div>

      <div className="relative">
        <button type="button" className={btnClass} onClick={() => setOpen(open === 'help' ? null : 'help')}>
          {t('帮助', 'Help')}
        </button>
        {open === 'help' && (
          <div className="absolute left-0 top-full mt-0.5 py-1 min-w-[200px] rounded-[var(--radius-sm)] border border-[var(--border-visible)] bg-[var(--bg-card)] shadow-lg z-[200]">
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                onOpenHelp?.()
              }}
            >
              {t('使用说明', 'Documentation')}
            </button>
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                close()
                onOpenAbout?.()
              }}
            >
              {t('关于', 'About')}
            </button>
          </div>
        )}
      </div>
      <FluxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  )
}
