import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { WorkspaceFileEntry } from '../../../../shared/types'
import { buildWorkspaceTree, mergeWorkspaceTree, type WorkspaceFsNode } from '../../utils/workspaceTree'
import { openNewWindow } from '../../utils/windowActions'
import { useRevisionStore } from '../../stores/revisionStore'
import { useEditorStore } from '../../stores/editorStore'

function isMarkdownExt(extOrPath: string): boolean {
  return /\.(md|markdown|mdown|mkd)$/i.test(extOrPath)
}

function fileBasename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() ?? filePath
}

const EMOJI_MAP: Record<string, string> = {
  '.json': '📋',
  '.jsonc': '📋',
  '.md': '📄',
  '.markdown': '📄',
  '.log': '📄',
  '.txt': '📄',
  '.csv': '📊',
  '.xml': '📄',
  '.yaml': '📋',
  '.yml': '📋',
}

function fileEmoji(ext: string): string {
  return EMOJI_MAP[ext] || '📄'
}

interface WorkspaceTreePanelProps {
  workspaceRoot: string | null
  workspaceFiles: WorkspaceFileEntry[]
  scanVersion: number
  scanStatus: 'idle' | 'scanning' | 'complete' | 'cancelled' | 'error'
  scanError: string | null
  currentFile: string | null
  onOpenFile: (path: string) => void
}

function WorkspaceNodes({
  nodes,
  depth,
  expanded,
  toggleDir,
  currentFile,
  onOpenFile,
  onContextFile,
  onCompareFile,
}: {
  nodes: WorkspaceFsNode[]
  depth: number
  expanded: Set<string>
  toggleDir: (pathKey: string) => void
  currentFile: string | null
  onOpenFile: (path: string) => void
  onContextFile: (path: string, x: number, y: number) => void
  onCompareFile?: (path: string) => void
}) {
  return (
    <div className="flex flex-col gap-[2px]">
      {nodes.map((node) => {
        if (node.kind === 'file') {
          const isActive = node.path === currentFile
          const emoji = fileEmoji(node.extension)
          const canCompare = Boolean(onCompareFile && !isActive && isMarkdownExt(node.extension))
          return (
            <div
              key={node.path}
              className={`group w-full rounded-[var(--radius-sm)] text-app-sm transition-colors duration-[var(--transition-fast)] flex items-center gap-1 ${
                isActive
                  ? 'bg-[var(--selection)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--hover)]'
              }`}
              style={{ paddingRight: 6 }}
            >
              <button
                type="button"
                onClick={() => void onOpenFile(node.path)}
                onContextMenu={(event) => { event.preventDefault(); onContextFile(node.path, event.clientX, event.clientY) }}
                className="flex-1 min-w-0 text-left cursor-pointer flex items-center gap-2 font-[var(--font-ui)] border-0 bg-transparent text-inherit"
                style={{ padding: '8px 6px', paddingLeft: 6 + depth * 12 }}
                title={node.path}
              >
                <span className="shrink-0 text-app-sm leading-none" aria-hidden>
                  {emoji}
                </span>
                <span className="truncate flex-1 min-w-0">{node.name}</span>
              </button>
              {canCompare && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onCompareFile?.(node.path)
                  }}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0 px-1.5 py-0.5 rounded text-xs cursor-pointer border-0 bg-transparent"
                  style={{ color: 'var(--accent)' }}
                  title={`将 ${node.name} 设为对比基准`}
                >
                  对比
                </button>
              )}
            </div>
          )
        }

        const isOpen = expanded.has(node.pathKey)
        return (
          <div key={node.pathKey} className="flex flex-col gap-[2px]">
            <button
              type="button"
              onClick={() => toggleDir(node.pathKey)}
              className="w-full text-left rounded-[var(--radius-sm)] text-app-sm cursor-pointer transition-colors duration-[var(--transition-fast)] flex items-center gap-1 font-[var(--font-ui)] text-[var(--text-secondary)] hover:bg-[var(--hover)] hover:text-[var(--text-primary)] border-0 bg-transparent"
              style={{ padding: '8px 6px', paddingLeft: 4 + depth * 12 }}
              title={node.pathKey}
            >
              <ChevronRight
                size={14}
                strokeWidth={2}
                className={`shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`}
                aria-hidden
              />
              <span className="shrink-0 text-app-sm leading-none" aria-hidden>
                📁
              </span>
              <span className="truncate flex-1 min-w-0">{node.name}</span>
            </button>
            {isOpen && (
              <WorkspaceNodes
                nodes={node.children}
                depth={depth + 1}
                expanded={expanded}
                toggleDir={toggleDir}
                currentFile={currentFile}
                onOpenFile={onOpenFile}
                onContextFile={onContextFile}
                onCompareFile={onCompareFile}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

export function WorkspaceTreePanel({
  workspaceRoot,
  workspaceFiles,
  scanVersion,
  scanStatus,
  scanError,
  currentFile,
  onOpenFile,
}: WorkspaceTreePanelProps) {
  const [tree, setTree] = useState<WorkspaceFsNode[]>([])
  const seenPaths = useRef(new Set<string>())
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [contextFile, setContextFile] = useState<{ path: string; x: number; y: number } | null>(null)
  const isCurrentMarkdown = useEditorStore((s) => s.mode === 'markdown')

  useEffect(() => {
    if (!contextFile) return
    const dismiss = () => setContextFile(null)
    window.addEventListener('click', dismiss)
    window.addEventListener('blur', dismiss)
    return () => { window.removeEventListener('click', dismiss); window.removeEventListener('blur', dismiss) }
  }, [contextFile])

  /** 切换工作区时清空展开状态；默认全部折叠，避免一次展开过多目录 */
  useEffect(() => {
    seenPaths.current = new Set(workspaceFiles.map((file) => file.path))
    setTree(workspaceRoot ? buildWorkspaceTree(workspaceFiles) : [])
    setExpanded((current) => workspaceRoot ? current : new Set())
  }, [workspaceRoot, scanVersion])

  useEffect(() => {
    if (!workspaceRoot) return
    const additions = workspaceFiles.filter((file) => !seenPaths.current.has(file.path))
    if (additions.length === 0) return
    additions.forEach((file) => seenPaths.current.add(file.path))
    setTree((current) => mergeWorkspaceTree(current, additions))
  }, [workspaceFiles, workspaceRoot])

  const toggleDir = useCallback((pathKey: string) => {
    setExpanded((prev) => {
      const n = new Set(prev)
      if (n.has(pathKey)) n.delete(pathKey)
      else n.add(pathKey)
      return n
    })
  }, [])

  const handleCompareFile = useCallback(async (targetPath: string) => {
    const activeKey = currentFile ?? '__untitled__'
    const editorMode = useEditorStore.getState().mode
    if (editorMode !== 'markdown') return
    const revisionStore = useRevisionStore.getState()
    revisionStore.setCompareBaseline(activeKey, {
      kind: 'file',
      label: fileBasename(targetPath),
      filePath: targetPath,
      content: null,
      loading: true,
      error: null,
    })
    revisionStore.setCompareMode(activeKey, true)
    try {
      const readRes = await window.electronAPI.file.readText(targetPath)
      if (readRes?.success && readRes.data) {
        revisionStore.setCompareBaseline(activeKey, {
          kind: 'file',
          label: fileBasename(targetPath),
          filePath: targetPath,
          content: readRes.data.content,
          loading: false,
          error: null,
        })
      } else {
        revisionStore.setCompareBaseline(activeKey, {
          kind: 'file',
          label: fileBasename(targetPath),
          filePath: targetPath,
          content: null,
          loading: false,
          error: readRes?.error ?? '无法读取基准文件',
        })
      }
    } catch (err) {
      revisionStore.setCompareBaseline(activeKey, {
        kind: 'file',
        label: fileBasename(targetPath),
        filePath: targetPath,
        content: null,
        loading: false,
        error: err instanceof Error ? err.message : '无法读取基准文件',
      })
    }
  }, [currentFile])

  if (!workspaceRoot) {
    return <p className="text-app-xs text-[var(--text-hint)] px-1">未打开文件夹</p>
  }

  if (scanStatus === 'error') {
    return <p className="text-app-xs text-[var(--text-hint)] px-1">{scanError ?? '工作区扫描失败'}</p>
  }

  if (tree.length === 0) {
    return <p className="text-app-xs text-[var(--text-hint)] px-1">{scanStatus === 'scanning' ? '正在扫描文件夹…' : '该文件夹下没有可显示的文件'}</p>
  }

  return (
    <>
      <WorkspaceNodes
        nodes={tree}
        depth={0}
        expanded={expanded}
        toggleDir={toggleDir}
        currentFile={currentFile}
        onOpenFile={onOpenFile}
        onContextFile={(path, x, y) => setContextFile({ path, x, y })}
        onCompareFile={isCurrentMarkdown ? handleCompareFile : undefined}
      />
      {contextFile && <div style={{ position: 'fixed', left: contextFile.x, top: contextFile.y, zIndex: 200 }} className="flux-rounded-popover" role="menu">
        <button type="button" role="menuitem" className="flux-rounded-popover-item" onClick={() => { const filePath = contextFile.path; setContextFile(null); void openNewWindow(filePath) }}>在新窗口打开</button>
        {isCurrentMarkdown && isMarkdownExt(contextFile.path) && contextFile.path !== currentFile && (
          <button type="button" role="menuitem" className="flux-rounded-popover-item" onClick={() => { const filePath = contextFile.path; setContextFile(null); void handleCompareFile(filePath) }}>与当前文档对比</button>
        )}
      </div>}
      {scanStatus === 'scanning' && <p className="text-app-xs text-[var(--text-hint)] px-1 pt-1">正在扫描…</p>}
    </>
  )
}
