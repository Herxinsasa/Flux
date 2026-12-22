import { useMemo } from 'react'
import { useChatStore } from '../../stores/chatStore'
import { useFileStore } from '../../stores/fileStore'
import { useEditorStore, EDITOR_MODE_LABEL, normalizeDocumentPath } from '../../stores/editorStore'
import { resolveEffectiveRevisionBaseline, useRevisionStore } from '../../stores/revisionStore'
import { buildDiffHunks } from '../../../../shared/revision-diff'

function formatSize(bytes: number): string {
  if (bytes === 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatNumber(n: number): string {
  return n.toLocaleString()
}

export function StatusBar() {
  useChatStore((s) => s.agentStatus)
  const files = useFileStore((s) => s.files)
  const currentFile = useFileStore((s) => s.currentFile)
  const mode = useEditorStore((s) => s.mode)
  const isDirty = useEditorStore((s) => s.isDirty)
  const content = useEditorStore((s) => s.content)
  const savedSnapshotContent = useEditorStore((s) => {
    const key = s.activeDocumentPath
    return key ? (s.documentSessions[key]?.snapshot?.content ?? null) : null
  })
  const activeDocKey = currentFile ? normalizeDocumentPath(currentFile) : '__untitled__'
  const docRevision = useRevisionStore((s) => s.documents[activeDocKey])

  const activeFile = files.find((f) => f.path === currentFile)

  const rightLabel = useMemo(() => {
    if (mode !== 'markdown') return EDITOR_MODE_LABEL[mode]
    if (docRevision?.compareMode) {
      return `对比 · ${docRevision.compareBaseline.label}`
    }
    if (docRevision) {
      const baseline = resolveEffectiveRevisionBaseline(docRevision, savedSnapshotContent)
      if (baseline !== null) {
        const count = buildDiffHunks(baseline, content).length
        if (count > 0) return `${count} 处修订 · Markdown`
      }
    }
    return EDITOR_MODE_LABEL[mode]
  }, [content, docRevision, mode, savedSnapshotContent])

  return (
    <div className="h-[26px] bg-[var(--bg-panel)] border-t border-[var(--border-subtle)] flex items-center justify-between px-3 text-[12px] text-[var(--text-tertiary)] shrink-0 select-none">
      {/* Left: File info */}
      <div className="flex items-center gap-1 min-w-0">
        {activeFile ? (
          <>
            <span className="truncate" title={activeFile.path}>
              {activeFile.name}
              {isDirty ? <span className="text-[var(--warning)] ml-0.5">*</span> : null}
            </span>
            <span>·</span>
            <span className="whitespace-nowrap">{formatNumber(activeFile.lines)} 行</span>
            <span>·</span>
            <span className="whitespace-nowrap">{formatSize(activeFile.size)}</span>
          </>
        ) : (
          <span>未打开文件</span>
        )}
      </div>

      {/* Right: Editor / Revision / Compare info */}
      <div className="flex items-center gap-2 flex-shrink-0 tabular-nums">
        <span>{rightLabel}</span>
      </div>
    </div>
  )
}
