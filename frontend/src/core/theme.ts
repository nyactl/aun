import { readPreference, writePreference } from './preferences';

/** "auto" follows the system; the other two stay whatever the system says. */
export type ThemeMode = 'auto' | 'light' | 'dark';

/** The modes in the order the theme switch goes through them. */
export const themeModes: readonly ThemeMode[] = ['auto', 'light', 'dark'];

const preference = 'theme';

function isThemeMode(value: string | null): value is ThemeMode {
  return themeModes.some((mode) => mode === value);
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  return themeModes[(themeModes.indexOf(mode) + 1) % themeModes.length] ?? 'auto';
}

/**
 * The page's theme: the mode chosen in the page, or else the configured
 * one, and whether that means dark right now. The colours themselves are
 * style sheet values that follow the two attributes set here.
 */
export class Theme {
  private current: ThemeMode;
  private isDark: boolean;
  private readonly system = window.matchMedia('(prefers-color-scheme: dark)');
  private readonly listeners = new Set<() => void>();

  constructor(configured: ThemeMode) {
    const stored = readPreference(preference);
    this.current = isThemeMode(stored) ? stored : configured;
    this.isDark = this.apply();
    this.system.addEventListener('change', () => {
      this.update();
    });
  }

  get mode(): ThemeMode {
    return this.current;
  }

  get dark(): boolean {
    return this.isDark;
  }

  /** Switches to the mode and remembers it for the next visit. */
  choose(mode: ThemeMode): void {
    writePreference(preference, mode);
    this.current = mode;
    this.update();
  }

  cycle(): void {
    this.choose(nextThemeMode(this.current));
  }

  /** Calls the listener when the mode or the colours change; the result stops that. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private apply(): boolean {
    const dark = this.current === 'dark' || (this.current === 'auto' && this.system.matches);
    const root = document.documentElement;
    root.dataset.themeMode = this.current;
    root.dataset.theme = dark ? 'dark' : 'light';
    return dark;
  }

  private update(): void {
    this.isDark = this.apply();
    for (const listener of this.listeners) {
      listener();
    }
  }
}
