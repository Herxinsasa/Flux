import { normalizeDocumentPath, useEditorStore } from '../stores/editorStore'
import { useFileStore } from '../stores/fileStore'
import { useRevisionStore } from '../stores/revisionStore'
import { beginDocumentOperation } from './documentOperations'
import { flushPendingEditorDraft } from './editorDraftBuffer'
import { discardDocumentBackup } from './documentBackup'
import { captureEditableFocus } from './editorFocus'

export function getSaveErrorMessage(code?: string, error?: string): string {
  if (code === 'VERSION_CONFLICT') return '文件已在外部修改，未覆盖原文件'
  return error ? `保存失败：${error}` : '保存失败，请稍后重试'
}

async function reloadDocumentFromDisk(filePath: string): Promise<boolean> {
  const response = await window.electronAPI.file.readText(filePath)
  if (!response?.success || !response.data) {
    window.alert(response?.error ? `重新载入失败：${response.error}` : '重新载入失败')
    return false
  }

  useEditorStore.getState().setDocumentSnapshot(filePath, response.data)
  useRevisionStore.getState().clearDocument(filePath)
  return true
}

/** Save one captured document session without depending on the active file tab. */
export async function saveDocument(filePath?: string): Promise<boolean> {
  flushPendingEditorDraft()
  const editorState = useEditorStore.getState()
  const key = filePath ? normalizeDocumentPath(filePath) : editorState.activeDocumentPath
  const session = key ? editorState.documentSessions[key] : undefined
  if (!session?.snapshot || session.sampled || session.mode === 'log') return false

  const savedContent = session.draft
  const savedGeneration = session.editGeneration ?? 0
  const { encoding, lineEnding, version: expectedVersion } = session.snapshot
  let res: Awaited<ReturnType<typeof window.electronAPI.file.saveText>>
  try {
    res = await window.electronAPI.file.saveText({
      filePath: session.filePath,
      content: savedContent,
      encoding,
      lineEnding,
      expectedVersion,
    })
  } finally {
    await discardDocumentBackup(session.filePath)
  }
  if (res?.success && res.data) {
    useEditorStore.getState().commitSavedDocument(
      session.filePath,
      savedContent,
      res.data.version,
      savedGeneration,
    )
    return true
  }

  if (res?.code === 'VERSION_CONFLICT') {
    const restoreEditorFocus = captureEditableFocus()
    const reload = window.confirm(
      '文件已在外部修改，Flux 未覆盖磁盘文件。\n\n是否放弃 Flux 中的未保存内容并重新载入磁盘版本？',
    )
    if (reload) await reloadDocumentFromDisk(session.filePath)
    restoreEditorFocus()
    return false
  }

  const message = getSaveErrorMessage(res?.code, res?.error)
  console.error('Save failed:', res?.code ?? res?.error ?? 'unknown error')
  window.alert(message)
  return false
}

export const saveActiveDocument = (): Promise<boolean> => saveDocument()

/**
 * Save the active document to a user-chosen path (Typora-style Save As).
 * Switches the active document session to the newly saved file without losing content.
 */
export async function saveActiveDocumentAs(): Promise<boolean> {
  const finishOp = beginDocumentOperation()
  if (!finishOp) return false
  try {
    flushPendingEditorDraft()
    const editorState = useEditorStore.getState()
    const fileState = useFileStore.getState()
    const key = editorState.activeDocumentPath
    const session = key ? editorState.documentSessions[key] : undefined
    if (!session || session.sampled || session.mode === 'log') return false

    const sourceFilePath = session.filePath
    const sourceKey = normalizeDocumentPath(sourceFilePath)
    const savedContent = session.draft
    const savedGeneration = session.editGeneration ?? 0
    const encoding = session.snapshot?.encoding ?? 'utf8'
    const lineEnding = session.snapshot?.lineEnding ?? 'lf'
    const expectedVersion = session.snapshot?.version

    const res = await window.electronAPI.file.saveAs({
      content: savedContent,
      defaultPath: sourceFilePath || fileState.currentFile || 'untitled.md',
      encoding,
      lineEnding,
      sourceFilePath,
      expectedVersion,
    })
    if (!res?.success) {
      window.alert(res?.error ? `另存为失败：${res.error}` : '另存为失败，请稍后重试')
      return false
    }
    if (res.data?.cancelled || !res.data?.filePath) return false

    const targetPath = res.data.filePath
    const sameAsSource = normalizeDocumentPath(targetPath) === sourceKey
    await window.electronAPI.recent?.record?.(targetPath, 'file')?.catch?.(() => undefined)
    if (sameAsSource) {
      const reloaded = await reloadDocumentFromDisk(targetPath)
      if (reloaded) {
        const latestSource = useEditorStore.getState().documentSessions[sourceKey]
        if ((latestSource?.editGeneration ?? 0) === savedGeneration) {
          await discardDocumentBackup(sourceFilePath)
        }
      }
      return reloaded
    }

    // Reserve and verify target document BEFORE clearing dirty state / backup on source.
    let targetCredential: import('../../../shared/types').DocumentCredential | undefined
    if (window.electronAPI.document?.reserve) {
      const reservation = await window.electronAPI.document.reserve({
        filePath: targetPath,
        purpose: 'open',
      })
      if (!reservation?.success || !reservation.data) {
        window.alert(reservation?.error ? `打开另存文件失败：${reservation.error}` : '打开另存文件失败')
        return false
      }
      if (reservation.data.status === 'focused') {
        return false
      }
      targetCredential = {
        filePath: reservation.data.filePath,
        reservationId: reservation.data.reservationId,
      }
    }

    const readRes = await window.electronAPI.file.readText(targetPath)
    if (!readRes?.success || !readRes.data) {
      if (targetCredential) {
        await window.electronAPI.document?.release?.(targetCredential)?.catch?.(() => undefined)
      }
      window.alert(readRes?.error ? `读取另存文件失败：${readRes.error}` : '读取另存文件失败')
      return false
    }

    // Only revert source draft & backup once target is verified readable and reserved.
    // Do NOT commit savedContent onto sourceFilePath (disk still holds source's original content).
    const latestSource = useEditorStore.getState().documentSessions[sourceKey]
    const canClearSource =
      Boolean(latestSource) && (latestSource?.editGeneration ?? 0) === savedGeneration
    if (canClearSource) {
      useEditorStore.getState().discardDocumentChanges(sourceFilePath)
      useRevisionStore.getState().clearDocument(sourceFilePath)
      await discardDocumentBackup(sourceFilePath)
    }

    await useFileStore.getState().openFile(targetPath, targetCredential)
    return normalizeDocumentPath(useFileStore.getState().currentFile ?? '') === normalizeDocumentPath(targetPath)
  } finally {
    finishOp()
  }
}
