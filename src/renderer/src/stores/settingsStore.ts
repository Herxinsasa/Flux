import { create } from 'zustand'
import type { AppearanceSnapshot, AppearanceUpdate } from '../../../shared/types'
import { readStoredLanguage, writeStoredLanguage, type AppLanguage } from '../utils/i18n'

type Theme = 'dark' | 'light'

export function resolveInitialTheme(value: unknown): Theme {
  return value === 'light' ? 'light' : 'dark'
}

function getInitialTheme(): Theme {
  return resolveInitialTheme(
    typeof document === 'undefined' ? undefined : document.documentElement.dataset.theme,
  )
}

export interface ReadingPreferences {
  uiFontFamily: string
  editorFontFamily: string
  monoFontFamily: string
  bodyFontSize: number
  codeFontSize: number
}

export interface Provider {
  id: string
  name: string
  type: 'anthropic' | 'anthropic_compat' | 'openai_compat'
  apiKey: string
  baseUrl?: string
  model: string
}

export const DEFAULT_READING_PREFERENCES: ReadingPreferences = {
  uiFontFamily: 'Inter',
  editorFontFamily: 'Inter',
  monoFontFamily: 'Geist Mono',
  bodyFontSize: 15,
  codeFontSize: 14,
}

export const READING_BODY_FONT_SIZE_MIN = 8
export const READING_BODY_FONT_SIZE_MAX = 40
export const READING_CODE_FONT_SIZE_MIN = 6
export const READING_CODE_FONT_SIZE_MAX = 36

const FONT_FALLBACKS = {
  ui: "'HarmonyOS Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Segoe UI', system-ui, sans-serif",
  editor: "'HarmonyOS Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Segoe UI', system-ui, sans-serif",
  mono: "'Geist Mono', 'HarmonyOS Sans SC', 'JetBrains Mono', 'SF Mono', 'PingFang SC', 'Microsoft YaHei UI', Consolas, monospace",
}

function safeFontFamily(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed && trimmed.length <= 120 && !/[;{}]/.test(trimmed) ? trimmed : fallback
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, Math.round(numeric)))
}

/** 旧版默认正文字号：仅持久化加载边界做一次性迁移，实时缩放路径不受影响 */
const LEGACY_BODY_FONT_SIZE = 14

export function normalizeReadingPreferences(value: Partial<ReadingPreferences> | undefined): ReadingPreferences {
  return {
    uiFontFamily: safeFontFamily(value?.uiFontFamily, DEFAULT_READING_PREFERENCES.uiFontFamily),
    editorFontFamily: safeFontFamily(value?.editorFontFamily, DEFAULT_READING_PREFERENCES.editorFontFamily),
    monoFontFamily: safeFontFamily(value?.monoFontFamily, DEFAULT_READING_PREFERENCES.monoFontFamily),
    bodyFontSize: clamp(
      value?.bodyFontSize,
      READING_BODY_FONT_SIZE_MIN,
      READING_BODY_FONT_SIZE_MAX,
      DEFAULT_READING_PREFERENCES.bodyFontSize,
    ),
    codeFontSize: clamp(
      value?.codeFontSize,
      READING_CODE_FONT_SIZE_MIN,
      READING_CODE_FONT_SIZE_MAX,
      DEFAULT_READING_PREFERENCES.codeFontSize,
    ),
  }
}

/** 加载持久化旧值时迁移一次：旧默认 14 → 新默认 15，避免缩放百分比偏移；用户已主动缩放的值不动 */
export function migrateLegacyReadingPreferences(value: ReadingPreferences): ReadingPreferences {
  if (DEFAULT_READING_PREFERENCES.bodyFontSize === LEGACY_BODY_FONT_SIZE) return value
  if (value.bodyFontSize !== LEGACY_BODY_FONT_SIZE) return value
  return { ...value, bodyFontSize: DEFAULT_READING_PREFERENCES.bodyFontSize }
}

const GENERIC_FONT_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
])

function formatFontFamilyToken(font: string): string {
  const trimmed = font.trim()
  if (!trimmed) return trimmed
  if (trimmed.includes(',') || /^['"].*['"]$/.test(trimmed)) return trimmed
  if (GENERIC_FONT_FAMILIES.has(trimmed.toLowerCase())) return trimmed
  return /\s/.test(trimmed) ? `'${trimmed.replace(/'/g, "\\'")}'` : trimmed
}

export function applyReadingPreferences(preferences: ReadingPreferences): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.style.setProperty('--font-ui', `${formatFontFamilyToken(preferences.uiFontFamily)}, ${FONT_FALLBACKS.ui}`)
  root.style.setProperty('--font-editor', `${formatFontFamilyToken(preferences.editorFontFamily)}, ${FONT_FALLBACKS.editor}`)
  root.style.setProperty('--font-mono', `${formatFontFamilyToken(preferences.monoFontFamily)}, ${FONT_FALLBACKS.mono}`)
  root.style.setProperty('--font-body-size', `${preferences.bodyFontSize}px`)
  root.style.setProperty('--font-code-size', `${preferences.codeFontSize}px`)
}

interface SettingsState {
  theme: Theme
  language: AppLanguage
  providers: Provider[]
  activeProvider: string | null
  isConfigured: boolean
  readingPreferences: ReadingPreferences
  appearanceRevision: number
  applyAppearance: (snapshot: AppearanceSnapshot) => void
  providerModelOptions: Record<string, string[]>
  sessionPersistenceEnabled: boolean
  sessionRetentionDays: number
  sessionMaxStorageMb: number
  setTheme: (theme: Theme) => void
  toggleTheme: () => void
  setLanguage: (language: AppLanguage) => void
  setProviders: (providers: Provider[]) => void
  setActiveProvider: (id: string | null) => void
  setConfigured: (configured: boolean) => void
  setReadingPreferences: (preferences: Partial<ReadingPreferences>) => void
  setProviderModelOptions: (options: Record<string, string[]>) => void
  setSessionPersistence: (value: Partial<Pick<SettingsState, 'sessionPersistenceEnabled' | 'sessionRetentionDays' | 'sessionMaxStorageMb'>>) => void
}

let confirmedAppearance: AppearanceSnapshot | null = null

function persistAppearance(update: AppearanceUpdate): void {
  if (typeof window === 'undefined' || !window.electronAPI?.appearance) return
  const current = useSettingsStore.getState()
  const fallback = { theme: current.theme, readingPreferences: current.readingPreferences }
  void window.electronAPI.appearance.update(update).then((response) => {
    if (!response.success) throw new Error(response.error ?? '无法保存外观设置')
  }).catch((error) => {
    const restored = confirmedAppearance ?? fallback
    applyReadingPreferences(restored.readingPreferences)
    useSettingsStore.setState({ theme: restored.theme, readingPreferences: restored.readingPreferences })
    window.alert(error instanceof Error ? error.message : '无法保存外观设置')
  })
}

export const useSettingsStore = create<SettingsState>((set) => ({
  theme: getInitialTheme(),
  language: readStoredLanguage(),
  providers: [],
  activeProvider: null,
  isConfigured: false,
  readingPreferences: DEFAULT_READING_PREFERENCES,
  appearanceRevision: -1,
  applyAppearance: (snapshot) => set((state) => {
    if (snapshot.revision <= state.appearanceRevision) return state
    const readingPreferences = normalizeReadingPreferences(snapshot.readingPreferences)
    confirmedAppearance = { ...snapshot, readingPreferences }
    applyReadingPreferences(readingPreferences)
    return { theme: snapshot.theme, readingPreferences, appearanceRevision: snapshot.revision }
  }),
  providerModelOptions: {},
  sessionPersistenceEnabled: false,
  sessionRetentionDays: 30,
  sessionMaxStorageMb: 200,
  setTheme: (theme) => set({ theme }),
  toggleTheme: () => set((state) => {
    const theme = state.theme === 'dark' ? 'light' : 'dark'
    persistAppearance({ theme })
    return { theme }
  }),
  setLanguage: (language) => {
    writeStoredLanguage(language)
    set({ language })
  },
  setProviders: (providers) => set({ providers }),
  setActiveProvider: (id) => set({ activeProvider: id }),
  setConfigured: (configured) => set({ isConfigured: configured }),
  setReadingPreferences: (preferences) => set((state) => {
    const next = normalizeReadingPreferences({ ...state.readingPreferences, ...preferences })
    applyReadingPreferences(next)
    persistAppearance({ readingPreferences: preferences })
    return { readingPreferences: next }
  }),
  setProviderModelOptions: (providerModelOptions) => set({ providerModelOptions }),
  setSessionPersistence: (value) => set(value),
}))

if (typeof window !== 'undefined') {
  void window.electronAPI?.settings?.get?.().then((response) => {
    if (response?.success && response.data) {
      useSettingsStore.getState().setSessionPersistence({
        sessionPersistenceEnabled: response.data.sessionPersistenceEnabled === true,
        sessionRetentionDays: Number(response.data.sessionRetentionDays) || 30,
        sessionMaxStorageMb: Number(response.data.sessionMaxStorageMb) || 200,
      })
      useSettingsStore.getState().setProviderModelOptions((response.data.providerModelOptions ?? {}) as Record<string, string[]>)
    }
  }).catch(() => undefined)
  applyReadingPreferences(DEFAULT_READING_PREFERENCES)
}
