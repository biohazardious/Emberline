import type { ThemeMode } from '@emberline/protocol';

export const THEME_STORAGE_KEY = 'emberline.theme';

const LIGHT = '(prefers-color-scheme: light)';

export const isThemeMode = (value: unknown): value is ThemeMode =>
  value === 'light' || value === 'dark' || value === 'system';

/** The colors `mode` stands for on this device now. */
export const shownTheme = (mode: ThemeMode): 'dark' | 'light' =>
  mode !== 'system' ? mode : window.matchMedia(LIGHT).matches ? 'light' : 'dark';

/** Tells when the device changes between light and dark. */
export function onDeviceTheme(changed: () => void): () => void {
  const query = window.matchMedia(LIGHT);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}
