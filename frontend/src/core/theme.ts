import type { Configuration } from './configuration';

/**
 * Applies the light or the dark theme: the one the configuration names, or
 * the system's. Returns whether the theme is dark now and calls `changed`
 * whenever that switches later.
 */
export function followTheme(
  theme: Configuration['editor']['theme'],
  changed: (dark: boolean) => void,
): boolean {
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = (): boolean => {
    const dark = theme === 'dark' || (theme === 'system' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    return dark;
  };
  system.addEventListener('change', () => {
    changed(apply());
  });
  return apply();
}
