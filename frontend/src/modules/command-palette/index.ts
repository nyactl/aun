import { shortcutKeys } from '../../core/commands';
import type { ModuleFactory } from '../../core/modules/module';
import { filterTitles } from './filter';
import './command-palette.css';

const commandPalette: ModuleFactory = (context) => {
  let isOpen = false;

  const open = (): void => {
    if (isOpen) {
      return;
    }
    isOpen = true;
    const commands = context.commands
      .list()
      .filter((command) => command.identifier !== 'command-palette.open')
      .sort((one, other) => one.title.localeCompare(other.title));
    const overlay = context.shell.openOverlay({
      title: 'Commands',
      size: 'dialog',
      closed: () => {
        isOpen = false;
      },
    });
    overlay.element.classList.add('aun-palette');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'aun-field aun-palette-input';
    input.placeholder = 'Type to find a command';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Find a command');
    const list = document.createElement('ul');
    list.className = 'aun-palette-list';
    list.setAttribute('role', 'listbox');
    const none = document.createElement('p');
    none.className = 'aun-palette-none';
    none.textContent = 'No command matches';
    overlay.element.append(input, list, none);

    let shown: number[] = [];
    let selected = 0;

    const run = (index: number | undefined): void => {
      const command = index === undefined ? undefined : commands[index];
      if (command === undefined) {
        return;
      }
      overlay.close();
      void context.commands.run(command.identifier);
    };

    const render = (): void => {
      none.hidden = shown.length > 0;
      list.hidden = shown.length === 0;
      list.replaceChildren(
        ...shown.map((commandIndex, position) => {
          const command = commands[commandIndex];
          const item = document.createElement('li');
          item.className = 'aun-palette-item';
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', String(position === selected));
          const title = document.createElement('span');
          title.textContent = command?.title ?? '';
          const shortcut = document.createElement('span');
          shortcut.className = 'aun-palette-shortcut';
          for (const key of command === undefined ? [] : shortcutKeys(command.shortcut)) {
            const cap = document.createElement('kbd');
            cap.textContent = key;
            shortcut.append(cap);
          }
          if (command?.vimKeys !== undefined) {
            const keys = document.createElement('kbd');
            keys.className = 'aun-palette-vim-keys';
            keys.textContent = command.vimKeys;
            keys.title = 'In reading mode and in the normal mode of the Vim mode';
            shortcut.append(keys);
          }
          item.append(title, shortcut);
          item.addEventListener('mousedown', (event) => {
            event.preventDefault();
            run(commandIndex);
          });
          return item;
        }),
      );
      list.children[selected]?.scrollIntoView({ block: 'nearest' });
    };

    const filter = (): void => {
      shown = filterTitles(
        commands.map((command) => command.title),
        input.value,
      );
      selected = 0;
      render();
    };

    input.addEventListener('input', filter);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        selected = (selected + step + shown.length) % Math.max(shown.length, 1);
        render();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        run(shown[selected]);
      }
    });
    filter();
    input.focus();
  };

  return { commands: { 'command-palette.open': open } };
};

export default commandPalette;
