import type { AppearanceSnapshot, AppearanceUpdate, ReadingPreferences } from '../../shared/types'
import { normalizeReadingPreferences } from '../store/schema'

interface AppearanceStore {
  get(key: string): unknown
  set(values: Record<string, unknown>): void
}

const MIGRATION_KEY = 'codeFontMigrationVersion'
const FONT_MIGRATION_VERSION = 1
const UI_FONT_MIGRATION_KEY = 'uiFontMigrationVersion'
const UI_FONT_MIGRATION_VERSION = 1
const MAPLE_MONO_MIGRATION_KEY = 'mapleMonoMigrationVersion'
const MAPLE_MONO_MIGRATION_VERSION = 1
const HARMONY_GEIST_MIGRATION_KEY = 'harmonyGeistMigrationVersion'
const HARMONY_GEIST_MIGRATION_VERSION = 1
const LEGACY_UI_FONT_FAMILY = 'Microsoft YaHei'
const PREVIOUS_UI_FONT_FAMILY = 'MiSans'
const DEFAULT_UI_FONT_FAMILY = 'Inter'
const LEGACY_CODE_FONT_FAMILY = 'Cascadia Mono'
const PREVIOUS_CODE_FONT_FAMILY = 'Maple Mono'
const DEFAULT_CODE_FONT_FAMILY = 'Geist Mono'

export class AppearanceValidationError extends Error {}

export class AppearanceService {
  private revision = 0
  private legacyBodyMapping: boolean | null = null
  private readonly listeners = new Set<(snapshot: AppearanceSnapshot) => void>()

  constructor(private readonly store: AppearanceStore) {}

  snapshot(): AppearanceSnapshot {
    this.migrate()
    return this.current()
  }

  current(): AppearanceSnapshot {
    const preferences = normalizeReadingPreferences(
      this.store.get('readingPreferences') as Partial<ReadingPreferences>,
    )
    if (this.legacyBodyMapping === null) this.legacyBodyMapping = preferences.bodyFontSize === 14
    return {
      revision: this.revision,
      theme: this.store.get('theme') === 'light' ? 'light' : 'dark',
      readingPreferences: this.legacyBodyMapping
        ? { ...preferences, bodyFontSize: 15 }
        : preferences,
    }
  }

  subscribe(listener: (snapshot: AppearanceSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(update: AppearanceUpdate): AppearanceSnapshot {
    this.validate(update)
    const previous = this.snapshot()
    const persisted = this.store.get('readingPreferences')
    const persistedPreferences = persisted && typeof persisted === 'object' ? persisted : {}
    const mergedPreferences = { ...persistedPreferences, ...update.readingPreferences }
    const next = {
      theme: update.theme ?? previous.theme,
      readingPreferences: normalizeReadingPreferences(mergedPreferences),
    }
    const changes: Record<string, unknown> = {}
    if (update.theme !== undefined) changes.theme = update.theme
    if (update.readingPreferences !== undefined) changes.readingPreferences = mergedPreferences
    if (Object.keys(changes).length > 0) this.store.set(changes)
    if (update.readingPreferences?.bodyFontSize !== undefined) this.legacyBodyMapping = false
    this.revision++
    const snapshot = {
      revision: this.revision,
      theme: next.theme,
      readingPreferences: this.legacyBodyMapping
        ? { ...next.readingPreferences, bodyFontSize: 15 }
        : next.readingPreferences,
    }
    for (const listener of this.listeners) listener(snapshot)
    return snapshot
  }

  private migrate(): void {
    const codeVersion = this.store.get(MIGRATION_KEY)
    const uiVersion = this.store.get(UI_FONT_MIGRATION_KEY)
    const needsCodeMigration = typeof codeVersion !== 'number' || codeVersion < FONT_MIGRATION_VERSION
    const current = this.store.get('readingPreferences')
    const preferences = (current && typeof current === 'object' ? current : {}) as Record<string, unknown>

    const nextPrefs: Record<string, unknown> = { ...preferences }
    const changes: Record<string, unknown> = {}
    let prefsChanged = false

    if (needsCodeMigration) {
      if (
        preferences.monoFontFamily !== PREVIOUS_CODE_FONT_FAMILY &&
        preferences.monoFontFamily !== DEFAULT_CODE_FONT_FAMILY
      ) {
        nextPrefs.monoFontFamily = LEGACY_CODE_FONT_FAMILY
        prefsChanged = true
      }
      changes[MIGRATION_KEY] = FONT_MIGRATION_VERSION
    }

    const mapleVersion = this.store.get(MAPLE_MONO_MIGRATION_KEY)
    const needsMapleMigration =
      typeof mapleVersion !== 'number' || mapleVersion < MAPLE_MONO_MIGRATION_VERSION
    if (needsMapleMigration) {
      if (preferences.monoFontFamily === LEGACY_CODE_FONT_FAMILY) {
        nextPrefs.monoFontFamily = PREVIOUS_CODE_FONT_FAMILY
        prefsChanged = true
      }
      changes[MAPLE_MONO_MIGRATION_KEY] = MAPLE_MONO_MIGRATION_VERSION
    }

    const needsUiMigration = typeof uiVersion !== 'number' || uiVersion < UI_FONT_MIGRATION_VERSION
    if (needsUiMigration) {
      let migratedUi = false
      if (preferences.uiFontFamily === LEGACY_UI_FONT_FAMILY) {
        nextPrefs.uiFontFamily = PREVIOUS_UI_FONT_FAMILY
        migratedUi = true
      }
      if (preferences.editorFontFamily === LEGACY_UI_FONT_FAMILY) {
        nextPrefs.editorFontFamily = PREVIOUS_UI_FONT_FAMILY
        migratedUi = true
      }
      if (migratedUi) prefsChanged = true
      changes[UI_FONT_MIGRATION_KEY] = UI_FONT_MIGRATION_VERSION
    }

    const harmonyGeistVersion = this.store.get(HARMONY_GEIST_MIGRATION_KEY)
    const needsHarmonyGeistMigration =
      typeof harmonyGeistVersion !== 'number' || harmonyGeistVersion < HARMONY_GEIST_MIGRATION_VERSION
    if (needsHarmonyGeistMigration) {
      if (nextPrefs.uiFontFamily === PREVIOUS_UI_FONT_FAMILY) {
        nextPrefs.uiFontFamily = DEFAULT_UI_FONT_FAMILY
        prefsChanged = true
      }
      if (nextPrefs.editorFontFamily === PREVIOUS_UI_FONT_FAMILY) {
        nextPrefs.editorFontFamily = DEFAULT_UI_FONT_FAMILY
        prefsChanged = true
      }
      if (nextPrefs.monoFontFamily === PREVIOUS_CODE_FONT_FAMILY) {
        nextPrefs.monoFontFamily = DEFAULT_CODE_FONT_FAMILY
        prefsChanged = true
      }
      changes[HARMONY_GEIST_MIGRATION_KEY] = HARMONY_GEIST_MIGRATION_VERSION
    }

    if (Object.keys(changes).length === 0) return
    if (prefsChanged) changes.readingPreferences = nextPrefs
    this.store.set(changes)
  }

  private validate(update: AppearanceUpdate): void {
    if (!update || typeof update !== 'object' || Array.isArray(update))
      throw new AppearanceValidationError('Invalid appearance update')
    if (Object.keys(update).some((key) => key !== 'theme' && key !== 'readingPreferences'))
      throw new AppearanceValidationError('Invalid appearance field')
    if (update.theme !== undefined && update.theme !== 'dark' && update.theme !== 'light')
      throw new AppearanceValidationError('Invalid theme')
    if (update.readingPreferences === undefined) return
    const preferences = update.readingPreferences
    if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences))
      throw new AppearanceValidationError('Invalid reading preferences')
    for (const [key, value] of Object.entries(preferences)) {
      if (['uiFontFamily', 'editorFontFamily', 'monoFontFamily'].includes(key)) {
        if (
          typeof value !== 'string' ||
          !value.trim() ||
          value.trim().length > 120 ||
          /[;{}]/.test(value)
        )
          throw new AppearanceValidationError('Invalid font family')
      } else if (key === 'bodyFontSize' || key === 'codeFontSize') {
        const min = key === 'bodyFontSize' ? 8 : 6
        const max = key === 'bodyFontSize' ? 40 : 36
        if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
          throw new AppearanceValidationError('Invalid font size')
      } else {
        throw new AppearanceValidationError('Invalid reading preference')
      }
    }
  }
}
