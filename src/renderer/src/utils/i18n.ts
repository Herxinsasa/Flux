import { useCallback } from 'react'
import { useSettingsStore } from '../stores/settingsStore'

export type AppLanguage = 'zh-CN' | 'en'

const LANGUAGE_STORAGE_KEY = 'flux.language'

export function readStoredLanguage(): AppLanguage {
  if (typeof window === 'undefined' || !window.localStorage) return 'zh-CN'
  let language: AppLanguage = 'zh-CN'
  try {
    language = window.localStorage.getItem(LANGUAGE_STORAGE_KEY) === 'en' ? 'en' : 'zh-CN'
  } catch {
    language = 'zh-CN'
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language
  }
  return language
}

export function writeStoredLanguage(language: AppLanguage): void {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.documentElement.lang = language
  }
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Ignore storage errors
  }
}

/** Return localized string for the active language (direct Chinese/English mapping). */
export function tr(language: AppLanguage, zh: string, en: string): string {
  return language === 'en' ? en : zh
}

/** Imperative translation helper for non-React utilities and callbacks. */
export function tStatic(zh: string, en: string): string {
  return useSettingsStore.getState().language === 'en' ? en : zh
}

/** React hook returning current language and reactive translator `t(zh, en)`. */
export function useT(): {
  language: AppLanguage
  t: (zh: string, en: string) => string
} {
  const language = useSettingsStore((s) => s.language)
  const t = useCallback((zh: string, en: string) => (language === 'en' ? en : zh), [language])
  return { language, t }
}
