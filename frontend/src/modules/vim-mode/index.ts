import { Prec } from '@codemirror/state';
import { Vim, getCM, vim } from '@replit/codemirror-vim';
import type { ModuleFactory } from '../../core/modules/module';
import './vim-mode.css';

interface ModeChange {
  readonly mode: string;
  readonly subMode?: string;
}

/** The mode as Vim's own status line names it. */
export function modeName(change: ModeChange): string {
  const name = change.mode.toUpperCase();
  return change.subMode === undefined || change.subMode === ''
    ? name
    : `${name} ${change.subMode === 'linewise' ? 'LINE' : 'BLOCK'}`;
}

const vimMode: ModuleFactory = (context) => {
  // ":w" saves the way the page's own save command does.
  Vim.defineEx('write', 'w', () => {
    void context.commands.run('document.save');
  });
  // Undo and redo go the page's way, which is the attached editor's
  // history when there is one.
  Vim.defineAction('aunUndo', () => {
    void context.commands.run('document.undo');
  });
  Vim.defineAction('aunRedo', () => {
    void context.commands.run('document.redo');
  });
  Vim.mapCommand('u', 'action', 'aunUndo', {}, { context: 'normal' });
  Vim.mapCommand('<C-r>', 'action', 'aunRedo', {}, { context: 'normal' });
  // The bindings have to see keys before the editor's own key map does.
  // The mode stands in the status bar of the page, not in a line of its own.
  const bindings = Prec.highest(vim({ status: false }));
  let remove: (() => void) | null = null;
  const item = context.shell.addStatusItem('right', 80).element;
  item.dataset.role = 'vim-mode';

  const toggle = (): void => {
    if (remove === null) {
      remove = context.editor.addExtension(bindings);
      item.textContent = modeName({ mode: 'normal' });
      getCM(context.editor.view)?.on('vim-mode-change', (change: ModeChange) => {
        item.textContent = modeName(change);
      });
    } else {
      remove();
      remove = null;
      item.textContent = '';
    }
    context.editor.view.focus();
  };
  if (context.options.active === true) {
    toggle();
  }
  return { commands: { 'vim-mode.toggle': toggle } };
};

export default vimMode;
