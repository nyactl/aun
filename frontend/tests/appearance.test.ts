import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addAppearanceControls, themeLabels } from '../src/core/appearance-controls';
import {
  CommandRegistry,
  formatShortcut,
  shortcutKeys,
  shortcutMatches,
} from '../src/core/commands';
import { readPreference, writePreference } from '../src/core/preferences';
import { createShell } from '../src/core/shell/shell';
import { Theme, nextThemeMode } from '../src/core/theme';
import { Typography, maximumFontSizePixels, minimumFontSizePixels } from '../src/core/typography';
import { defaultConfiguration } from './support';

/** Stands in for the system's colour scheme, which jsdom does not have. */
function systemScheme(dark: boolean): { set(dark: boolean): void } {
  let matches = dark;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return matches;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
  }));
  return {
    set(value) {
      matches = value;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

const root = document.documentElement;

beforeEach(() => {
  writePreference('theme', null);
  writePreference('font-size', null);
  root.removeAttribute('style');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('preferences', () => {
  it('keeps a value until it is forgotten', () => {
    expect(readPreference('theme')).toBeNull();
    writePreference('theme', 'dark');
    writePreference('font-size', '19');
    expect(readPreference('theme')).toBe('dark');
    expect(readPreference('font-size')).toBe('19');
    writePreference('theme', null);
    expect(readPreference('theme')).toBeNull();
    expect(readPreference('font-size')).toBe('19');
  });
});

describe('theme', () => {
  it('goes from auto to light to dark and back to auto', () => {
    expect(nextThemeMode('auto')).toBe('light');
    expect(nextThemeMode('light')).toBe('dark');
    expect(nextThemeMode('dark')).toBe('auto');
  });

  it('starts with the configured mode and follows the system in auto', () => {
    const system = systemScheme(false);
    const theme = new Theme('auto');
    const changes = vi.fn();
    theme.onChange(changes);
    expect([theme.mode, theme.dark, root.dataset.theme]).toEqual(['auto', false, 'light']);
    system.set(true);
    expect([theme.dark, root.dataset.theme, root.dataset.themeMode]).toEqual([
      true,
      'dark',
      'auto',
    ]);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('stays light or dark whatever the system says', () => {
    const system = systemScheme(true);
    const theme = new Theme('light');
    expect(theme.dark).toBe(false);
    system.set(false);
    system.set(true);
    expect([theme.dark, root.dataset.theme]).toEqual([false, 'light']);
    theme.choose('dark');
    system.set(false);
    expect([theme.dark, root.dataset.theme, root.dataset.themeMode]).toEqual([
      true,
      'dark',
      'dark',
    ]);
  });

  it('remembers the mode chosen in the page over the configured one', () => {
    systemScheme(false);
    const first = new Theme('auto');
    first.cycle();
    first.cycle();
    expect(first.mode).toBe('dark');
    expect(new Theme('auto').mode).toBe('dark');
    expect(new Theme('light').dark).toBe(true);
  });

  it('ignores a stored value that is no mode', () => {
    systemScheme(false);
    writePreference('theme', 'sepia');
    expect(new Theme('light').mode).toBe('light');
  });
});

describe('typography', () => {
  const editor = (overrides: Partial<ReturnType<typeof defaultConfiguration>['editor']> = {}) => ({
    ...defaultConfiguration().editor,
    ...overrides,
  });

  it('hands the configured values to the style sheets', () => {
    const typography = new Typography(
      editor({ fontFamily: 'Georgia, serif', fontSizePixels: 19, lineWidthCharacters: 80 }),
    );
    expect(typography.fontSizePixels).toBe(19);
    expect(root.style.getPropertyValue('--font-size')).toBe('19px');
    expect(root.style.getPropertyValue('--font-prose')).toBe('Georgia, serif');
    expect(root.style.getPropertyValue('--line-width-characters')).toBe('80');
    expect(root.style.getPropertyValue('--diagram-minimum-scale')).toBe('0.6');
    expect(root.style.getPropertyValue('--font-code')).toBe('');
  });

  it('changes the font size in steps, within its limits, and tells listeners', () => {
    const typography = new Typography(editor());
    const changes = vi.fn();
    typography.onChange(changes);
    typography.increase();
    typography.increase();
    expect(typography.fontSizePixels).toBe(19);
    expect(root.style.getPropertyValue('--font-size')).toBe('19px');
    typography.decrease();
    expect(typography.fontSizePixels).toBe(18);
    expect(changes).toHaveBeenCalledTimes(3);
    for (let step = 0; step < 40; step++) {
      typography.increase();
    }
    expect(typography.fontSizePixels).toBe(maximumFontSizePixels);
    for (let step = 0; step < 40; step++) {
      typography.decrease();
    }
    expect(typography.fontSizePixels).toBe(minimumFontSizePixels);
  });

  it('remembers the chosen size and forgets it on reset', () => {
    const first = new Typography(editor());
    first.increase();
    expect(new Typography(editor()).fontSizePixels).toBe(18);
    const second = new Typography(editor({ fontSizePixels: 15 }));
    expect(second.fontSizePixels).toBe(18);
    second.reset();
    expect(second.fontSizePixels).toBe(15);
    expect(new Typography(editor()).fontSizePixels).toBe(17);
  });
});

describe('appearance controls', () => {
  it('show the current theme with a label and run commands on a click', () => {
    systemScheme(false);
    const page = document.createElement('div');
    const theme = new Theme('auto');
    const typography = new Typography(defaultConfiguration().editor);
    const run = vi.fn();
    addAppearanceControls(createShell(page), theme, typography, run);

    const themeSwitch = page.querySelector<HTMLButtonElement>('[data-role="theme-switch"]');
    expect(themeSwitch?.closest('[role="toolbar"]')).not.toBeNull();
    expect(themeSwitch?.getAttribute('aria-label')).toBe(themeLabels.auto);
    expect(themeSwitch?.querySelector('svg')).not.toBeNull();
    themeSwitch?.click();
    expect(run).toHaveBeenCalledWith('theme.cycle');

    theme.cycle();
    expect(themeSwitch?.getAttribute('aria-label')).toBe('Theme: light');
    expect(themeSwitch?.title).toContain('Theme: light');
    theme.cycle();
    expect(themeSwitch?.dataset.mode).toBe('dark');

    page.querySelector<HTMLButtonElement>('[data-role="increase-font-size"]')?.click();
    expect(run).toHaveBeenCalledWith('typography.increase-font-size');
    const smaller = page.querySelector<HTMLButtonElement>('[data-role="decrease-font-size"]');
    expect(smaller?.disabled).toBe(false);
    for (let step = 0; step < 10; step++) {
      typography.decrease();
    }
    expect(smaller?.disabled).toBe(true);
  });
});

describe('shortcuts with the plus and the minus key', () => {
  const key = (code: string, typed: string): KeyboardEvent =>
    new KeyboardEvent('keydown', { code, key: typed, altKey: true });

  it('match the key whatever character Alt makes of it', () => {
    expect(shortcutMatches('Alt-Plus', key('Equal', '≠'))).toBe(true);
    expect(shortcutMatches('Alt-Plus', key('NumpadAdd', '+'))).toBe(true);
    expect(shortcutMatches('Alt-Minus', key('Minus', '–'))).toBe(true);
    expect(shortcutMatches('Alt-Minus', key('Equal', '≠'))).toBe(false);
    expect(shortcutMatches('Alt-0', key('Digit0', 'º'))).toBe(true);
  });

  it('are written with the sign', () => {
    expect(formatShortcut('Alt-Plus')).toMatch(/\+$/);
    expect(formatShortcut('Alt-Minus')).toMatch(/−$/);
  });

  it('name one key each for the palette', () => {
    expect(shortcutKeys('Mod-Shift-p')).toHaveLength(3);
    expect(shortcutKeys('Alt-0').at(-1)).toBe('0');
    expect(shortcutKeys('Alt-b').at(-1)).toBe('B');
    expect(['↩', 'Enter']).toContain(shortcutKeys('Alt-Enter').at(-1));
  });

  it('are not there for a command without a shortcut', () => {
    expect(shortcutKeys('')).toEqual([]);
    expect(shortcutMatches('', key('KeyA', 'a'))).toBe(false);
    const registry = new CommandRegistry(() => undefined);
    const run = (): void => undefined;
    registry.register({ identifier: 'one', title: 'One', shortcut: '', vimKeys: ']]', run });
    registry.register({ identifier: 'two', title: 'Two', shortcut: '', run });
    expect(registry.list().map(({ identifier }) => identifier)).toEqual(['one', 'two']);
    registry.register({ identifier: 'three', title: 'Three', shortcut: 'Alt-x', run });
    expect(() =>
      registry.register({ identifier: 'four', title: 'Four', shortcut: 'Alt-x', run }),
    ).toThrow('share the shortcut');
  });

  it('belong to one place only when the command says so', () => {
    const registry = new CommandRegistry(() => undefined);
    const ran: string[] = [];
    const command = (identifier: string, within?: 'table') => ({
      identifier,
      title: identifier,
      shortcut: 'Alt-x',
      ...(within === undefined ? {} : { within }),
      run: (): void => {
        ran.push(identifier);
      },
    });
    registry.register(command('everywhere'));
    registry.register(command('in a table', 'table'));
    expect(() => registry.register(command('in a table too', 'table'))).toThrow(
      'share the shortcut',
    );
    // The page only runs the command that is not bound to a place.
    expect(registry.handleKey(key('KeyX', '≈'))).toBe(true);
    expect(ran).toEqual(['everywhere']);

    // Inside the place, the key is left to the module that binds it there.
    const place = document.createElement('div');
    place.dataset.commandsWithin = 'table';
    const field = place.appendChild(document.createElement('textarea'));
    document.body.append(place);
    const inside = new KeyboardEvent('keydown', { code: 'KeyX', key: '≈', altKey: true });
    Object.defineProperty(inside, 'target', { value: field });
    expect(registry.handleKey(inside)).toBe(false);
    expect(ran).toEqual(['everywhere']);
    place.remove();
  });

  it('name the arrow keys and the keys of the punctuation', () => {
    expect(shortcutKeys('Alt-Shift-ArrowUp').at(-1)).toBe('↑');
    expect(shortcutKeys('Alt-Shift-Comma').at(-1)).toBe(',');
    expect(
      shortcutMatches(
        'Alt-Shift-Period',
        new KeyboardEvent('keydown', { code: 'Period', key: '˘', altKey: true, shiftKey: true }),
      ),
    ).toBe(true);
    expect(
      shortcutMatches(
        'Alt-Shift-ArrowLeft',
        new KeyboardEvent('keydown', {
          code: 'ArrowLeft',
          key: 'ArrowLeft',
          altKey: true,
          shiftKey: true,
        }),
      ),
    ).toBe(true);
  });
});
