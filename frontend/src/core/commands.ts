/**
 * Every action of the page is a command: it has a title for the command
 * palette and a keyboard shortcut. Modules declare their commands in their
 * manifest, so the commands exist before the module's code is loaded.
 */

export interface CommandDeclaration {
  /** Unique name, prefixed with the module's identifier: "outline.toggle". */
  readonly identifier: string;
  readonly title: string;
  /**
   * Keys joined by "-": modifiers Mod (Command on macOS, Control elsewhere),
   * Control, Alt and Shift, then one key, e.g. "Mod-Shift-p" or "Alt-o".
   * The plus, the minus, the comma and the full stop key are written "Plus",
   * "Minus", "Comma" and "Period". Empty for a
   * command that has no shortcut of its own.
   */
  readonly shortcut: string;
  /**
   * The keys that run the command in reading mode and in the normal mode of
   * the Vim mode, as Vim writes them: "]]". The modules that bind keys there
   * bind these; the palette shows them.
   */
  readonly vimKeys?: string;
  /**
   * Where the shortcut applies, for a command that only makes sense in one
   * place. Such a shortcut is not a key of the whole page: the module binds
   * it there itself, on an element marked with `data-commands-within`. Other
   * places may use the same keys; inside that element they mean this command.
   */
  readonly within?: 'table';
}

export type CommandHandler = () => void | Promise<void>;

export interface Command extends CommandDeclaration {
  readonly run: CommandHandler;
}

const isApple = /Mac|iPhone|iPad/.test(navigator.platform);

interface ParsedShortcut {
  readonly control: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly key: string;
}

function parseShortcut(shortcut: string): ParsedShortcut {
  const parts = shortcut.split('-');
  const key = parts.pop() ?? '';
  const modifiers = new Set(parts);
  const mod = modifiers.has('Mod');
  return {
    control: modifiers.has('Control') || (mod && !isApple),
    meta: mod && isApple,
    alt: modifiers.has('Alt'),
    shift: modifiers.has('Shift'),
    key: key.toLowerCase(),
  };
}

/** The keys a shortcut names by a word, by the code of the key that has them. */
const namedKeys: Readonly<Record<string, string>> = {
  Equal: 'plus',
  NumpadAdd: 'plus',
  Minus: 'minus',
  NumpadSubtract: 'minus',
  Comma: 'comma',
  Period: 'period',
};

/**
 * The key a keyboard event stands for, independent of what the modifiers
 * turn it into: Alt-o types "ø" on a Mac, but its code is still KeyO.
 */
function eventKey(event: KeyboardEvent): string {
  const named = namedKeys[event.code];
  if (named !== undefined) {
    return named;
  }
  const letter = /^Key([A-Z])$/.exec(event.code);
  if (letter?.[1] !== undefined) {
    return letter[1].toLowerCase();
  }
  const digit = /^Digit(\d)$/.exec(event.code);
  return digit?.[1] ?? event.key.toLowerCase();
}

export function shortcutMatches(shortcut: string, event: KeyboardEvent): boolean {
  if (shortcut === '') {
    return false;
  }
  const parsed = parseShortcut(shortcut);
  return (
    parsed.key === eventKey(event) &&
    parsed.control === event.ctrlKey &&
    parsed.meta === event.metaKey &&
    parsed.alt === event.altKey &&
    parsed.shift === event.shiftKey
  );
}

/** The keys of a shortcut as the platform names them, one entry per key. */
export function shortcutKeys(shortcut: string): string[] {
  const names: Record<string, string> = {
    Plus: '+',
    Minus: '−',
    Comma: ',',
    Period: '.',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    ...(isApple
      ? { Mod: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧', Enter: '↩', Backspace: '⌫' }
      : {
          Mod: 'Ctrl',
          Control: 'Ctrl',
          Alt: 'Alt',
          Shift: 'Shift',
          Enter: 'Enter',
          Backspace: 'Backspace',
        }),
  };
  return shortcut === ''
    ? []
    : shortcut.split('-').map((part) => names[part] ?? part.toUpperCase());
}

/** The shortcut as the platform writes it, for tooltips and messages. */
export function formatShortcut(shortcut: string): string {
  return shortcutKeys(shortcut).join(isApple ? '' : '+');
}

export class CommandRegistry {
  private readonly commands = new Map<string, Command>();

  constructor(private readonly reportFailure: (command: Command, error: unknown) => void) {}

  /** Adds a command; the result removes it again. */
  register(command: Command): () => void {
    if (this.commands.has(command.identifier)) {
      throw new Error(`command ${command.identifier} is registered twice`);
    }
    const clash = this.list().find(
      (other) =>
        command.shortcut !== '' &&
        other.shortcut === command.shortcut &&
        other.within === command.within,
    );
    if (clash !== undefined) {
      throw new Error(
        `commands ${clash.identifier} and ${command.identifier} share the shortcut ${command.shortcut}`,
      );
    }
    this.commands.set(command.identifier, command);
    return () => {
      this.commands.delete(command.identifier);
    };
  }

  list(): Command[] {
    return [...this.commands.values()];
  }

  async run(identifier: string): Promise<void> {
    const command = this.commands.get(identifier);
    if (command === undefined) {
      throw new Error(`unknown command ${identifier}`);
    }
    try {
      await command.run();
    } catch (error) {
      this.reportFailure(command, error);
    }
  }

  /** Runs the command bound to the key event, if any. */
  handleKey(event: KeyboardEvent): boolean {
    // Inside a place with keys of its own, those keys go first: the module there runs them.
    const place =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-commands-within]')?.dataset.commandsWithin
        : undefined;
    if (
      place !== undefined &&
      this.list().some(
        (command) => command.within === place && shortcutMatches(command.shortcut, event),
      )
    ) {
      return false;
    }
    for (const command of this.commands.values()) {
      if (command.within === undefined && shortcutMatches(command.shortcut, event)) {
        void this.run(command.identifier);
        return true;
      }
    }
    return false;
  }
}
