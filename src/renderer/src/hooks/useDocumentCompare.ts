import { useCallback, useMemo, useRef } from 'react'
import { useEditorStore, normalizeDocumentPath } from '../stores/editorStore'
import {
  REVISION_BASELINE_LABEL,
  useRevisionStore,
  type CompareBaselineKind,
  type CompareBaselineState,
} from '../stores/revisionStore'
import { applyHunkToBaseline, normalizeLineEndings, type DiffHunk } from '../../../shared/revision-diff'

function basename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() ?? filePath
}

interface UseDocumentCompareOptions {
  currentFile: string | null
  allowSnapshot?: boolean
}

export function useDocumentCompare({ currentFile, allowSnapshot = false }: UseDocumentCompareOptions) {
  const content = useEditorStore((s) => s.content)
  const setContent = useEditorStore((s) => s.setContent)
  const markClean = useEditorStore((s) => s.markClean)
  const savedSnapshotContent = useEditorStore((s) => {
    const key = s.activeDocumentPath
    return key ? (s.documentSessions[key]?.snapshot?.content ?? null) : null
  })

  const docKeyForStore = currentFile ?? '__untitled__'
  const activeDocKey = currentFile ? normalizeDocumentPath(currentFile) : '__untitled__'
  const docRevision = useRevisionStore((s) => s.documents[activeDocKey])
  const setGitBaselineLoading = useRevisionStore((s) => s.setGitBaselineLoading)
  const setGitBaselineResult = useRevisionStore((s) => s.setGitBaselineResult)
  const setCompareMode = useRevisionStore((s) => s.setCompareMode)
  const setCompareBaseline = useRevisionStore((s) => s.setCompareBaseline)
  const setDiffLayout = useRevisionStore((s) => s.setDiffLayout)
  const setOnlyChanges = useRevisionStore((s) => s.setOnlyChanges)
  const revertFromCompare = useRevisionStore((s) => s.revertFromCompare)

  const gitRequestSeqRef = useRef(0)
  const fileRequestSeqRef = useRef(0)
  const applyingHunkRef = useRef(false)

  const gitState = docRevision?.git ?? { status: 'idle' as const, content: null, commit: null, message: null }
  const compareMode = docRevision?.compareMode ?? false
  const diffLayout = docRevision?.diffLayout ?? 'split'
  const onlyChanges = docRevision?.onlyChanges ?? false
  const defaultKind: CompareBaselineKind = allowSnapshot ? 'snapshot' : 'saved'
  const compareBaselineState: CompareBaselineState = docRevision?.compareBaseline ?? {
    kind: defaultKind,
    label: REVISION_BASELINE_LABEL[defaultKind],
    filePath: null,
    content: null,
    loading: false,
    error: null,
  }

  const effectiveKind: CompareBaselineKind =
    !allowSnapshot && compareBaselineState.kind === 'snapshot' ? 'saved' : compareBaselineState.kind

  const resolvedCompareBaseline = useMemo<CompareBaselineState>(() => {
    if (effectiveKind === 'file') return compareBaselineState
    if (effectiveKind === 'saved') {
      return {
        ...compareBaselineState,
        kind: 'saved',
        label: '已保存版本',
        content: savedSnapshotContent,
        loading: false,
        error: savedSnapshotContent === null ? '当前文档尚未保存到磁盘' : null,
      }
    }
    if (effectiveKind === 'git') {
      return {
        ...compareBaselineState,
        kind: 'git',
        label: gitState.commit ? `Git HEAD (${gitState.commit})` : 'Git HEAD',
        content: gitState.status === 'ready' ? gitState.content : null,
        loading: gitState.status === 'loading',
        error: gitState.status === 'unavailable' ? (gitState.message ?? 'Git HEAD 不可用') : null,
      }
    }
    const hasSnapshot = docRevision?.snapshotContent !== null && docRevision?.snapshotContent !== undefined
    const snap = hasSnapshot ? docRevision!.snapshotContent : savedSnapshotContent
    return {
      ...compareBaselineState,
      kind: 'snapshot',
      label: hasSnapshot ? '修订快照' : '已保存版本',
      content: snap,
      loading: false,
      error: snap === null ? '暂无修订快照，请先开启修订或切换其他基准' : null,
    }
  }, [compareBaselineState, docRevision?.snapshotContent, effectiveKind, gitState, savedSnapshotContent])

  const loadGitBaseline = useCallback(async () => {
    const requestSeq = ++gitRequestSeqRef.current
    const targetDocKey = docKeyForStore
    if (!currentFile) {
      setGitBaselineResult(targetDocKey, {
        available: false,
        message: '未保存的文件无法读取 Git HEAD',
      })
      return
    }
    if (!window.electronAPI?.git?.readHeadFile) {
      setGitBaselineResult(targetDocKey, {
        available: false,
        message: 'Git 读取接口不可用',
      })
      return
    }
    setGitBaselineLoading(targetDocKey)
    try {
      const response = await window.electronAPI.git.readHeadFile(currentFile)
      if (requestSeq !== gitRequestSeqRef.current) return
      if (response?.success && response.data) {
        setGitBaselineResult(targetDocKey, {
          available: response.data.available,
          content: response.data.content,
          commit: response.data.commit,
          message: response.data.message,
        })
      } else {
        setGitBaselineResult(targetDocKey, {
          available: false,
          message: response?.error ?? 'Git HEAD 不可用',
        })
      }
    } catch {
      if (requestSeq !== gitRequestSeqRef.current) return
      setGitBaselineResult(targetDocKey, {
        available: false,
        message: '读取 Git HEAD 失败',
      })
    }
  }, [currentFile, docKeyForStore, setGitBaselineLoading, setGitBaselineResult])

  const handleSelectCompareBaselineKind = useCallback(
    async (kind: CompareBaselineKind) => {
      if (kind === 'file') {
        if (!window.electronAPI?.file?.open) return
        const openRes = (await window.electronAPI.file.open()) as {
          success?: boolean
          data?: string | null
          error?: string
        }
        if (!openRes?.success || !openRes.data) return
        const requestSeq = ++fileRequestSeqRef.current
        const targetPath = openRes.data
        setCompareBaseline(docKeyForStore, {
          kind: 'file',
          label: basename(targetPath),
          filePath: targetPath,
          content: null,
          loading: true,
          error: null,
        })
        try {
          const readRes = await window.electronAPI.file.readText(targetPath)
          if (requestSeq !== fileRequestSeqRef.current) return
          if (readRes?.success && readRes.data) {
            setCompareBaseline(docKeyForStore, {
              kind: 'file',
              label: basename(targetPath),
              filePath: targetPath,
              content: readRes.data.content,
              loading: false,
              error: null,
            })
          } else {
            setCompareBaseline(docKeyForStore, {
              kind: 'file',
              label: basename(targetPath),
              filePath: targetPath,
              content: null,
              loading: false,
              error: readRes?.error ?? '无法读取基准文件',
            })
          }
        } catch (err) {
          if (requestSeq !== fileRequestSeqRef.current) return
          setCompareBaseline(docKeyForStore, {
            kind: 'file',
            label: basename(targetPath),
            filePath: targetPath,
            content: null,
            loading: false,
            error: err instanceof Error ? err.message : '无法读取基准文件',
          })
        }
        return
      }

      fileRequestSeqRef.current += 1
      setCompareBaseline(docKeyForStore, {
        kind,
        label: REVISION_BASELINE_LABEL[kind],
        filePath: null,
        content: null,
        loading: kind === 'git',
        error: null,
      })
      if (kind === 'git') void loadGitBaseline()
    },
    [docKeyForStore, loadGitBaseline, setCompareBaseline],
  )

  const handleRevertFromCompare = useCallback(
    (hunk: DiffHunk) => {
      const nextContent = revertFromCompare(docKeyForStore, hunk, content)
      setContent(nextContent)
      if (
        savedSnapshotContent !== null &&
        normalizeLineEndings(nextContent) === normalizeLineEndings(savedSnapshotContent)
      ) {
        markClean()
      }
    },
    [content, docKeyForStore, markClean, revertFromCompare, savedSnapshotContent, setContent],
  )

  const handleApplyToBaseline = useCallback(
    async (hunk: DiffHunk) => {
      if (applyingHunkRef.current || !window.electronAPI?.file?.write) return
      const latestDoc = useRevisionStore.getState().documents[activeDocKey]
      const latestBaseline = latestDoc?.compareBaseline ?? resolvedCompareBaseline
      if (
        latestBaseline.kind !== 'file' ||
        !latestBaseline.filePath ||
        latestBaseline.content === null
      ) {
        return
      }
      const targetPath = latestBaseline.filePath
      const normalizedTarget = normalizeDocumentPath(targetPath)
      if (
        normalizedTarget === activeDocKey ||
        Boolean(useEditorStore.getState().documentSessions[normalizedTarget])
      ) {
        setCompareBaseline(docKeyForStore, {
          ...latestBaseline,
          error: '该文件正在当前窗口中打开，请先切换或关闭后再写入',
        })
        return
      }
      applyingHunkRef.current = true
      try {
        const nextBaseline = applyHunkToBaseline(latestBaseline.content, hunk)
        const res = await window.electronAPI.file.write(targetPath, nextBaseline)
        const afterDoc = useRevisionStore.getState().documents[activeDocKey]
        if (
          afterDoc?.compareBaseline.kind !== 'file' ||
          afterDoc.compareBaseline.filePath !== targetPath
        ) {
          return
        }
        if (res?.success) {
          setCompareBaseline(docKeyForStore, {
            ...afterDoc.compareBaseline,
            content: nextBaseline,
            loading: false,
            error: null,
          })
        } else {
          setCompareBaseline(docKeyForStore, {
            ...afterDoc.compareBaseline,
            error: res?.error ?? '写入对比文件失败',
          })
        }
      } catch (err) {
        const afterDoc = useRevisionStore.getState().documents[activeDocKey]
        if (
          afterDoc?.compareBaseline.kind === 'file' &&
          afterDoc.compareBaseline.filePath === targetPath
        ) {
          setCompareBaseline(docKeyForStore, {
            ...afterDoc.compareBaseline,
            error: err instanceof Error ? err.message : '写入对比文件失败',
          })
        }
      } finally {
        applyingHunkRef.current = false
      }
    },
    [activeDocKey, docKeyForStore, resolvedCompareBaseline, setCompareBaseline],
  )

  return {
    content,
    compareMode,
    diffLayout,
    onlyChanges,
    resolvedCompareBaseline,
    setCompareMode: (enabled: boolean) => setCompareMode(docKeyForStore, enabled),
    setDiffLayout: (layout: 'split' | 'unified') => setDiffLayout(docKeyForStore, layout),
    toggleOnlyChanges: () => setOnlyChanges(docKeyForStore, !onlyChanges),
    handleSelectCompareBaselineKind,
    handleRevertFromCompare,
    handleApplyToBaseline,
  }
}
