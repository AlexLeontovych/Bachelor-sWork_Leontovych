import { useSyncExternalStore } from 'react'

export type ThemeName = 'light' | 'dark'

/** Also read by the inline script in index.html, keep both in sync. */
export const THEME_STORAGE_KEY = 'cws-theme'

const listeners = new Set<() => void>()

const isThemeName = (value: unknown): value is ThemeName => value === 'light' || value === 'dark'

const readStoredTheme = (): ThemeName | null => {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeName(stored) ? stored : null
  } catch {
    return null
  }
}

export const getTheme = (): ThemeName => {
  if (typeof document === 'undefined') return 'light'
  const applied = document.documentElement.dataset.theme
  if (isThemeName(applied)) return applied
  return readStoredTheme() ?? 'light'
}

export const setTheme = (theme: ThemeName) => {
  document.documentElement.dataset.theme = theme
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Private mode or blocked storage: the theme still applies for this page.
  }
  listeners.forEach((listener) => listener())
}

export const toggleTheme = () => setTheme(getTheme() === 'dark' ? 'light' : 'dark')

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Current theme; re-renders the component when the theme changes. */
export const useTheme = (): ThemeName => useSyncExternalStore(subscribe, getTheme, () => 'light')
