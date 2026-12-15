/**
 * The toolbar's controls for how the document looks: the theme switch and
 * the two font size buttons. They only show state and run commands.
 */
import { formatShortcut, type CommandDeclaration } from './commands';
import { toolbarButton, type Shell } from './shell/shell';
import type { Theme, ThemeMode } from './theme';
import { maximumFontSizePixels, minimumFontSizePixels, type Typography } from './typography';

export const appearanceCommands = {
  cycleTheme: {
    identifier: 'theme.cycle',
    title: 'Switch the theme: auto, light, dark',
    shortcut: 'Alt-t',
  },
  increaseFontSize: {
    identifier: 'typography.increase-font-size',
    title: 'Increase the font size',
    shortcut: 'Alt-Plus',
  },
  decreaseFontSize: {
    identifier: 'typography.decrease-font-size',
    title: 'Decrease the font size',
    shortcut: 'Alt-Minus',
  },
  resetFontSize: {
    identifier: 'typography.reset-font-size',
    title: 'Reset the font size',
    shortcut: 'Alt-0',
  },
} as const satisfies Record<string, CommandDeclaration>;

export const themeLabels: Readonly<Record<ThemeMode, string>> = {
  auto: 'Theme: auto, follows the system',
  light: 'Theme: light',
  dark: 'Theme: dark',
};

const frame = 'viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none"';
const stroke = 'stroke="currentColor" stroke-width="1.5" stroke-linecap="round"';

/** A half-filled circle for auto, a sun for light and a moon for dark. */
const themeIcons: Readonly<Record<ThemeMode, string>> = {
  auto: `<svg ${frame}><circle cx="8" cy="8" r="6.25" ${stroke}/><path d="M8 1.75a6.25 6.25 0 0 1 0 12.5z" fill="currentColor"/></svg>`,
  light: `<svg ${frame}><circle cx="8" cy="8" r="3" ${stroke}/><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3.05 3.05l1.06 1.06M11.89 11.89l1.06 1.06M3.05 12.95l1.06-1.06M11.89 4.11l1.06-1.06" ${stroke}/></svg>`,
  dark: `<svg ${frame}><path d="M13.75 9.5A6 6 0 0 1 6.5 2.25a6 6 0 1 0 7.25 7.25z" ${stroke} stroke-linejoin="round"/></svg>`,
};

/** The text of a tooltip: what the control does and the shortcut that does the same. */
export function withShortcut(label: string, command: CommandDeclaration): string {
  return command.shortcut === '' ? label : `${label} (${formatShortcut(command.shortcut)})`;
}

/** A toolbar button with text on it that runs a command; the tooltip names the shortcut. */
export function commandButton(
  label: string,
  command: CommandDeclaration,
  run: (identifier: string) => void,
): HTMLButtonElement {
  const button = toolbarButton(withShortcut(command.title, command));
  button.textContent = label;
  button.classList.add('aun-toolbar-text-button');
  button.dataset.command = command.identifier;
  button.addEventListener('click', () => {
    run(command.identifier);
  });
  return button;
}

export function addAppearanceControls(
  shell: Shell,
  theme: Theme,
  typography: Typography,
  run: (identifier: string) => void,
): void {
  const smaller = toolbarButton(
    withShortcut(appearanceCommands.decreaseFontSize.title, appearanceCommands.decreaseFontSize),
  );
  smaller.textContent = 'A−';
  smaller.dataset.role = 'decrease-font-size';
  smaller.addEventListener('click', () => {
    run(appearanceCommands.decreaseFontSize.identifier);
  });
  const larger = toolbarButton(
    withShortcut(appearanceCommands.increaseFontSize.title, appearanceCommands.increaseFontSize),
  );
  larger.textContent = 'A+';
  larger.dataset.role = 'increase-font-size';
  larger.addEventListener('click', () => {
    run(appearanceCommands.increaseFontSize.identifier);
  });
  const showFontSize = (): void => {
    smaller.disabled = typography.fontSizePixels <= minimumFontSizePixels;
    larger.disabled = typography.fontSizePixels >= maximumFontSizePixels;
  };
  typography.onChange(showFontSize);
  showFontSize();

  const themeSwitch = toolbarButton('');
  themeSwitch.dataset.role = 'theme-switch';
  themeSwitch.addEventListener('click', () => {
    run(appearanceCommands.cycleTheme.identifier);
  });
  const showTheme = (): void => {
    themeSwitch.dataset.mode = theme.mode;
    themeSwitch.innerHTML = themeIcons[theme.mode];
    themeSwitch.setAttribute('aria-label', themeLabels[theme.mode]);
    themeSwitch.title = withShortcut(themeLabels[theme.mode], appearanceCommands.cycleTheme);
  };
  theme.onChange(showTheme);
  showTheme();

  shell.addToolbarItem(10).element.append(smaller);
  shell.addToolbarItem(11).element.append(larger);
  shell.addToolbarItem(20).element.append(themeSwitch);
}
