import { create } from 'zustand'
import { normalizeDocumentPath } from './editorStore'
import {
  applyAcceptHunk,
  applyRevertHunk,
  buildDiffHunks,
  normalizeLineEndings,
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

const PERSISTED_REVISIONS_KEY = 'flux.revision.persisted.v1'
const MAX_PERSISTED_DOCS = 20
const MAX_PERSISTED_CONTENT_CHARS = 500_000
const MAX_PERSISTED_TOTAL_CHARS = 1_800_000

interface PersistedRevisionEntry {
  tracking: boolean
  markupView: RevisionMarkupView
  baselineSource: RevisionBaselineSource
  snapshotContent: string | null
  baselineOverrides: Partial<Record<RevisionBaselineSource, string>>
  updatedAt: number
}

function readPersistedRevisions(): Record<string, PersistedRevisionEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(PERSISTED_REVISIONS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as Record<string, PersistedRevisionEntry>
  } catch {
    return {}
  }
}

function estimateEntryChars(entry: PersistedRevisionEntry): number {
  let total = (entry.snapshotContent?.length ?? 0) + 128
  for (const v of Object.values(entry.baselineOverrides ?? {})) {
    if (typeof v === 'string') total += v.length
  }
  return total
}

function writePersistedRevisions(entries: Record<string, PersistedRevisionEntry>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  const sortedKeys = Object.keys(entries).sort(
    (a, b) => (entries[b]?.updatedAt ?? 0) - (entries[a]?.updatedAt ?? 0),
  )
  const kept: string[] = []
  let totalChars = 0
  for (const k of sortedKeys.slice(0, MAX_PERSISTED_DOCS)) {
    const size = estimateEntryChars(entries[k])
    if (kept.length > 0 && totalChars + size > MAX_PERSISTED_TOTAL_CHARS) continue
    kept.push(k)
    totalChars += size
  }

  while (kept.length > 0) {
    const payload: Record<string, PersistedRevisionEntry> = {}
    for (const k of kept) payload[k] = entries[k]
    try {
      window.localStorage.setItem(PERSISTED_REVISIONS_KEY, JSON.stringify(payload))
      return
    } catch {
      // Evict oldest entry and retry on QuotaExceededError
      kept.pop()
    }
  }
  try {
    window.localStorage.removeItem(PERSISTED_REVISIONS_KEY)
  } catch {
    // Ignore storage removal errors
  }
}

export function deletePersistedRevision(filePath: string): void {
  const key = normalizeDocumentPath(filePath)
  const entries = readPersistedRevisions()
  if (!(key in entries)) return
  delete entries[key]
  writePersistedRevisions(entries)
}

function persistRevisionIfPending(
  filePath: string,
  doc: DocumentRevisionState,
  currentContent: string,
  savedSnapshotContent: string | null,
): void {
  const key = normalizeDocumentPath(filePath)
  if (!filePath || filePath === '__untitled__') return
  const effectiveBaseline = resolveEffectiveRevisionBaseline(doc, savedSnapshotContent)
  const hasPendingDiff =
    doc.tracking &&
    effectiveBaseline !== null &&
    normalizeLineEndings(effectiveBaseline) !== normalizeLineEndings(currentContent) &&
    effectiveBaseline.length <= MAX_PERSISTED_CONTENT_CHARS

  const entries = readPersistedRevisions()
  if (!hasPendingDiff) {
    if (key in entries) {
      delete entries[key]
      writePersistedRevisions(entries)
    }
    return
  }

  // Materialize effective baseline cleanly so snapshot, saved, and git (including partial accepts)
  // restore deterministically after restart without losing accepted hunks.
  const persistedSource: RevisionBaselineSource =
    doc.baselineSource === 'git' ? 'snapshot' : doc.baselineSource
  const persistedOverrides: Partial<Record<RevisionBaselineSource, string>> = {}
  if (persistedSource === 'snapshot') {
    if (doc.baselineSource === 'git' || doc.baselineOverrides.snapshot !== undefined) {
      persistedOverrides.snapshot = effectiveBaseline
    }
  } else if (persistedSource === 'saved') {
    persistedOverrides.saved = effectiveBaseline
  }

  entries[key] = {
    tracking: true,
    markupView: doc.markupView,
    baselineSource: persistedSource,
    snapshotContent: persistedSource === 'snapshot' ? effectiveBaseline : doc.snapshotContent,
    baselineOverrides: persistedOverrides,
    updatedAt: Date.now(),
  }
  writePersistedRevisions(entries)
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
  hydrateDocument: (filePath: string, currentContent: string, savedSnapshotContent?: string | null) => void
  syncPersistedRevision: (filePath: string, currentContent: string, savedSnapshotContent?: string | null) => void
  clearDocument: (filePath: string, options?: { keepPersisted?: boolean }) => void
  clearDocuments: (filePaths: string[]) => void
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
    deletePersistedRevision(filePath)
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
    deletePersistedRevision(filePath)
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

  hydrateDocument: (filePath, currentContent, savedSnapshotContent = currentContent) => {
    if (!filePath || filePath === '__untitled__') return
    const key = normalizeDocumentPath(filePath)
    const existing = get().documents[key]
    if (existing && (existing.tracking || existing.snapshotContent !== null)) return
    const entries = readPersistedRevisions()
    const entry = entries[key]
    if (!entry || !entry.tracking) return
    const hasSnapshot = typeof entry.snapshotContent === 'string'
    const hasOverrides =
      entry.baselineOverrides && Object.keys(entry.baselineOverrides).length > 0
    if (!hasSnapshot && !hasOverrides) return
    const candidate: DocumentRevisionState = {
      ...createInitialDocState(),
      tracking: true,
      markupView: entry.markupView ?? 'all',
      baselineSource: entry.baselineSource ?? 'snapshot',
      snapshotContent: hasSnapshot ? entry.snapshotContent : null,
      baselineOverrides: entry.baselineOverrides ?? {},
    }
    const baseline = resolveEffectiveRevisionBaseline(candidate, savedSnapshotContent)
    if (
      baseline === null ||
      normalizeLineEndings(baseline) === normalizeLineEndings(currentContent)
    ) {
      deletePersistedRevision(filePath)
      return
    }
    set((state) => ({
      documents: {
        ...state.documents,
        [key]: candidate,
      },
    }))
  },

  syncPersistedRevision: (filePath, currentContent, savedSnapshotContent = currentContent) => {
    if (!filePath || filePath === '__untitled__') return
    const key = normalizeDocumentPath(filePath)
    const doc = get().documents[key]
    if (!doc) {
      deletePersistedRevision(filePath)
      return
    }
    persistRevisionIfPending(filePath, doc, currentContent, savedSnapshotContent)
  },

  clearDocument: (filePath, options) => {
    const key = normalizeDocumentPath(filePath)
    if (!options?.keepPersisted) {
      deletePersistedRevision(filePath)
    }
    set((state) => {
      if (!(key in state.documents)) return state
      const next = { ...state.documents }
      delete next[key]
      return { documents: next }
    })
  },

  clearDocuments: (filePaths) => {
    for (const filePath of filePaths) {
      deletePersistedRevision(filePath)
    }
    set((state) => {
      const next = { ...state.documents }
      let changed = false
      for (const filePath of filePaths) {
        const key = normalizeDocumentPath(filePath)
        if (key in next) {
          delete next[key]
          changed = true
        }
      }
      return changed ? { documents: next } : state
    })
  },

  resetAll: () => set({ documents: {} }),
}))
