import { useEffect, useState } from 'react'
import type { BackupRecoveryCandidate, BackupSnapshotContent } from '../../../../shared/attachment-backup'
import { normalizeDocumentPath } from '../../stores/editorStore'
import { subscribeDocumentBackupDiscard } from '../../utils/documentBackup'
import { MdPreview } from '../editor/MdPreview'
import { useT } from '../../utils/i18n'

export function RecoveryBar({ sourcePath }: { sourcePath: string | null }) {
  const { t } = useT()
  const [candidates, setCandidates] = useState<BackupRecoveryCandidate[]>([])
  const [preview, setPreview] = useState<BackupSnapshotContent | null>(null)
  useEffect(() => { setPreview(null); if (!sourcePath) { setCandidates([]); return }; void window.electronAPI.backup.recoveries(sourcePath).then((result) => setCandidates(result.success ? result.data ?? [] : [])) }, [sourcePath])
  useEffect(() => subscribeDocumentBackupDiscard((discardedPath) => {
    if (!sourcePath || normalizeDocumentPath(discardedPath) !== normalizeDocumentPath(sourcePath)) return
    setCandidates([])
    setPreview(null)
  }), [sourcePath])
  if (candidates.length === 0) return null
  const latest = candidates[0]
  const discard = async (id: string) => { const result = await window.electronAPI.backup.discard(id); if (result.success) { setCandidates((items) => items.filter((item) => item.id !== id)); if (preview?.id === id) setPreview(null) } }
  return <div style={{ borderBottom: '1px solid var(--border-subtle)', padding: '7px 12px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg-panel)' }}>
    <span style={{ flex: 1 }}>{t(`发现 ${candidates.length} 份可恢复内容，最近于 ${new Date(latest.createdAt).toLocaleString()}`, `Found ${candidates.length} recovery backup(s), latest at ${new Date(latest.createdAt).toLocaleString()}`)}</span>
    <button type="button" className="flux-btn-secondary" onClick={async () => { const result = await window.electronAPI.backup.read(latest.id); if (result.success) setPreview(result.data ?? null) }}>{t('预览', 'Preview')}</button>
    <button type="button" className="flux-btn-secondary" onClick={() => void window.electronAPI.backup.saveAs({ snapshotId: latest.id, targetPath: '' })}>{t('另存为', 'Save As')}</button>
    <button type="button" className="flux-btn-secondary" onClick={() => void discard(latest.id)}>{t('丢弃', 'Discard')}</button>
    {preview && <div role="dialog" aria-label={t('恢复内容预览', 'Recovery Preview')} style={{ position: 'fixed', zIndex: 50, inset: '12% 14%', display: 'flex', flexDirection: 'column', background: 'var(--bg-primary)', border: '2px solid var(--border-visible)', boxShadow: '0 16px 48px rgba(0, 0, 0, 0.32)', padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}><strong>{t('恢复内容预览', 'Recovery Preview')}</strong><button type="button" className="flux-btn-secondary" onClick={() => setPreview(null)}>{t('关闭', 'Close')}</button></div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
        <MdPreview content={preview.content} baseFilePath={sourcePath} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}><button type="button" className="flux-btn-secondary" onClick={() => void window.electronAPI.backup.saveAs({ snapshotId: preview.id, targetPath: '' })}>{t('另存为', 'Save As')}</button><button type="button" className="flux-btn-secondary" onClick={() => void discard(preview.id)}>{t('丢弃', 'Discard')}</button></div>
    </div>}
  </div>
}
