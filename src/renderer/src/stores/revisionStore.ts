import { create } from 'zustand'
import { normalizeDocumentPath } from './editorStore'
import {
  applyAcceptHunk,
  applyRevertHunk,
  buildDiffHunks,
  type DiffHunk,
} from '../../../shared/revision-diff'

export type RevisionMarkupView = 'all' | 'simple' | 'none'
export type RevisionBaselineSource = 'snapshot' | 'saved' | 'git'
export type CompareBaselineKind = 'snapshot' | 'saved' | 'git' | 'file'
export type DiffLayout = 'split' | 'unified'

export interface GitBaselineState {
  status: 'idle' | 'loading' | 'ready' | 'unavailable'
  content: string | null
  commit: string | null
  message: string | null
}

export interface CompareBaselineState {
  kind: CompareBaselineKind
  label: string
  filePath: string | null
  content: string | null
  loading: boolean
  error: string | null
}

export interface DocumentRevisionState {
  tracking: boolean
  markupView: RevisionMarkupView
  baselineSource: RevisionBaselineSource
  /** Locked once when tracking is first enabled; NOT cleared on ordinary Ctrl+S save (Q-002). */
  snapshotContent: string | null
  /** Canonical WYSIWYG serialization staged at enable-time to avoid spurious formatting diffs on first edit. */
  pendingCanonicalSnapshot: string | null
  /** Internal baseline overrides updated only on "接受"; NEVER touches disk or Git (Q-002). */
  baselineOverrides: Partial<Record<RevisionBaselineSource, string>>
  git: GitBaselineState
  activeHunkId: string | null
  compareMode: boolean
  compareBaseline: CompareBaselineState
  diffLayout: DiffLayout
  onlyChanges: boolean
}

function createInitialDocState(): DocumentRevisionState {
  return {
    tracking: false,
    markupView: 'all',
    baselineSource: 'snapshot',
    snapshotContent: null,
    pendingCanonicalSnapshot: null,
    baselineOverrides: {},
    git: {
      status: 'idle',
      content: null,
      commit: null,
      message: null,
    },
    activeHunkId: null,
    compareMode: false,
    compareBaseline: {
      kind: 'snapshot',
      label: '修订快照',
      filePath: null,
      content: null,
      loading: false,
      error: null,
    },
    diffLayout: 'split',
    onlyChanges: false,
  }
}

export const REVISION_BASELINE_LABEL: Record<RevisionBaselineSource, string> = {
  snapshot: '修订快照',
  saved: '已保存版本',
  git: 'Git HEAD',
}

export const REVISION_MARKUP_LABEL: Record<RevisionMarkupView, string> = {
  all: '所有标记',
  simple: '简单标记',
  none: '无标记',
}

function getOrCreate(docs: Record<string, DocumentRevisionState>, key: string): DocumentRevisionState {
  return docs[key] ?? createInitialDocState()
}

export function resolveEffectiveRevisionBaseline(
  doc: DocumentRevisionState,
  savedSnapshotContent: string | null,
): string | null {
  const source = doc.baselineSource
  const override = doc.baselineOverrides[source]
  if (override !== undefined) return override
  if (source === 'snapshot') return doc.snapshotContent ?? savedSnapshotContent
  if (source === 'saved') return savedSnapshotContent
  if (source === 'git') return doc.git.status === 'ready' ? doc.git.content : null
  return null
}

interface RevisionStoreState {
  documents: Record<string, DocumentRevisionState>
  getDocument: (filePath: string) => DocumentRevisionState
  setTracking: (
    filePath: string,
    enabled: boolean,
    currentContent: string,
    canonicalContent?: string | null,
  ) => void
  toggleTracking: (
    filePath: string,
    currentContent: string,
    canonicalContent?: string | null,
  ) => void
  promoteCanonicalSnapshot: (filePath: string) => void
  clearPendingCanonicalSnapshot: (filePath: string) => void
  setMarkupView: (filePath: string, view: RevisionMarkupView) => void
  setBaselineSource: (filePath: string, source: RevisionBaselineSource) => void
  freezeSavedBaseline: (filePath: string, content: string) => void
  setGitBaselineLoading: (filePath: string) => void
  setGitBaselineResult: (
    filePath: string,
    result: { available: boolean; content?: string; commit?: string; message?: string },
  ) => void
  setActiveHunkId: (filePath: string, hunkId: string | null) => void
  stepActiveHunk: (filePath: string, hunks: DiffHunk[], delta: 1 | -1) => void
  acceptHunk: (
    filePath: string,
    hunk: DiffHunk,
    savedSnapshotContent: string | null,
  ) => void
  acceptAll: (filePath: string, currentContent: string) => void
  rejectHunk: (
    filePath: string,
    hunk: DiffHunk,
    currentContent: string,
    savedSnapshotContent: string | null,
  ) => string
  rejectAll: (filePath: string, savedSnapshotContent: string | null) => string | null
  setCompareMode: (filePath: string, enabled: boolean) => void
  setCompareBaseline: (filePath: string, baseline: CompareBaselineState) => void
  setDiffLayout: (filePath: string, layout: DiffLayout) => void
  setOnlyChanges: (filePath: string, onlyChanges: boolean) => void
  /**
   * Revert a hunk from Compare view (Q-003):
   * Always returns the reverted document text. When tracking is active and compare baseline
   * matches the active revision baseline, the hunk naturally disappears from diff.
   */
  revertFromCompare: (filePath: string, hunk: DiffHunk, currentContent: string) => string
  clearDocument: (filePath: string) => void
  resetAll: () => void
}

export const useRevisionStore = create<RevisionStoreState>((set, get) => ({
  documents: {},

  getDocument: (filePath) => {
    const key = normalizeDocumentPath(filePath)
    return get().documents[key] ?? createInitialDocState()
  },

  setTracking: (filePath, enabled, currentContent, canonicalContent) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      // Lock snapshot on first enable; turning OFF never discards snapshot or overrides (Q-001/Q-002).
      const lockingNewSnapshot = enabled && prev.snapshotContent === null
      const snapshotContent = lockingNewSnapshot ? currentContent : prev.snapshotContent
      const pendingCanonicalSnapshot = lockingNewSnapshot
        ? canonicalContent && canonicalContent !== currentContent
          ? canonicalContent
          : null
        : prev.pendingCanonicalSnapshot
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            tracking: enabled,
            snapshotContent,
            pendingCanonicalSnapshot,
          },
        },
      }
    })
  },

  toggleTracking: (filePath, currentContent, canonicalContent) => {
    const prev = get().getDocument(filePath)
    get().setTracking(filePath, !prev.tracking, currentContent, canonicalContent)
  },

  promoteCanonicalSnapshot: (filePath) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = state.documents[key]
      if (!prev || prev.pendingCanonicalSnapshot === null) return {}
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            snapshotContent: prev.pendingCanonicalSnapshot,
            pendingCanonicalSnapshot: null,
          },
        },
      }
    })
  },

  clearPendingCanonicalSnapshot: (filePath) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = state.documents[key]
      if (!prev || prev.pendingCanonicalSnapshot === null) return {}
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            pendingCanonicalSnapshot: null,
          },
        },
      }
    })
  },

  setMarkupView: (filePath, view) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, markupView: view },
        },
      }
    })
  },

  setBaselineSource: (filePath, source) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, baselineSource: source, activeHunkId: null },
        },
      }
    })
  },

  freezeSavedBaseline: (filePath, content) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      if (prev.baselineOverrides.saved !== undefined) return state
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            baselineOverrides: {
              ...prev.baselineOverrides,
              saved: content,
            },
          },
        },
      }
    })
  },

  setGitBaselineLoading: (filePath) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            git: { ...prev.git, status: 'loading', message: null },
          },
        },
      }
    })
  },

  setGitBaselineResult: (filePath, result) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            git: result.available
              ? {
                  status: 'ready',
                  content: result.content ?? '',
                  commit: result.commit ?? null,
                  message: null,
                }
              : {
                  status: 'unavailable',
                  content: null,
                  commit: null,
                  message: result.message ?? 'Git HEAD 不可用',
                },
          },
        },
      }
    })
  },

  setActiveHunkId: (filePath, hunkId) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, activeHunkId: hunkId },
        },
      }
    })
  },

  stepActiveHunk: (filePath, hunks, delta) => {
    if (hunks.length === 0) {
      get().setActiveHunkId(filePath, null)
      return
    }
    const prev = get().getDocument(filePath)
    const curIndex = hunks.findIndex((h) => h.id === prev.activeHunkId)
    const nextIndex =
      curIndex < 0 ? 0 : (curIndex + delta + hunks.length) % hunks.length
    get().setActiveHunkId(filePath, hunks[nextIndex].id)
  },

  acceptHunk: (filePath, hunk, savedSnapshotContent) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      const baseline = resolveEffectiveRevisionBaseline(prev, savedSnapshotContent)
      if (baseline === null) return state
      const updatedBaseline = applyAcceptHunk(baseline, hunk)
      const source = prev.baselineSource
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            snapshotContent: source === 'snapshot' ? updatedBaseline : prev.snapshotContent,
            pendingCanonicalSnapshot: null,
            baselineOverrides: {
              ...prev.baselineOverrides,
              [source]: updatedBaseline,
            },
            activeHunkId: null,
          },
        },
      }
    })
  },

  acceptAll: (filePath, currentContent) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      const source = prev.baselineSource
      return {
        documents: {
          ...state.documents,
          [key]: {
            ...prev,
            snapshotContent: source === 'snapshot' ? currentContent : prev.snapshotContent,
            pendingCanonicalSnapshot: null,
            baselineOverrides: {
              ...prev.baselineOverrides,
              [source]: currentContent,
            },
            activeHunkId: null,
          },
        },
      }
    })
  },

  rejectHunk: (filePath, hunk, currentContent, savedSnapshotContent) => {
    const nextContent = applyRevertHunk(currentContent, hunk)
    const prev = get().getDocument(filePath)
    const baseline = resolveEffectiveRevisionBaseline(prev, savedSnapshotContent)
    if (baseline !== null) {
      const remaining = buildDiffHunks(baseline, nextContent)
      get().setActiveHunkId(filePath, remaining[0]?.id ?? null)
    } else {
      get().setActiveHunkId(filePath, null)
    }
    return nextContent
  },

  rejectAll: (filePath, savedSnapshotContent) => {
    const doc = get().getDocument(filePath)
    const baseline = resolveEffectiveRevisionBaseline(doc, savedSnapshotContent)
    if (baseline === null) return null
    get().setActiveHunkId(filePath, null)
    return baseline
  },

  setCompareMode: (filePath, enabled) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, compareMode: enabled },
        },
      }
    })
  },

  setCompareBaseline: (filePath, baseline) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, compareBaseline: baseline },
        },
      }
    })
  },

  setDiffLayout: (filePath, layout) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, diffLayout: layout },
        },
      }
    })
  },

  setOnlyChanges: (filePath, onlyChanges) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      const prev = getOrCreate(state.documents, key)
      return {
        documents: {
          ...state.documents,
          [key]: { ...prev, onlyChanges },
        },
      }
    })
  },

  revertFromCompare: (_filePath, hunk, currentContent) => {
    // Q-003: reverting writes back into currentContent. Because revisions are diffed live
    // against the active baseline, same-baseline reverts naturally eliminate the hunk while
    // different-baseline reverts appear as normal edits against the revision baseline.
    return applyRevertHunk(currentContent, hunk)
  },

  clearDocument: (filePath) => {
    const key = normalizeDocumentPath(filePath)
    set((state) => {
      if (!(key in state.documents)) return state
      const next = { ...state.documents }
      delete next[key]
      return { documents: next }
    })
  },

  resetAll: () => set({ documents: {} }),
}))
