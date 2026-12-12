import { Prec } from '@codemirror/state';
import { Vim, vim } from '@replit/codemirror-vim';
import type { ModuleFactory } from '../../core/modules/module';

const vimMode: ModuleFactory = (context) => {
  // ":w" saves the way the page's own save command does.
  Vim.defineEx('write', 'w', () => {
    void context.commands.run('document.save');
  });
  // Undo and redo go the page's way, which is the attached editor's
  // history when there is one.
  Vim.defineAction('lanternUndo', () => {
    void context.commands.run('document.undo');
  });
  Vim.defineAction('lanternRedo', () => {
    void context.commands.run('document.redo');
  });
  Vim.mapCommand('u', 'action', 'lanternUndo', {}, { context: 'normal' });
  Vim.mapCommand('<C-r>', 'action', 'lanternRedo', {}, { context: 'normal' });
  // The bindings have to see keys before the editor's own key map does.
  const bindings = Prec.highest(vim({ status: true }));
  let remove: (() => void) | null = null;
  const item = context.shell.addStatusItem('right', 80).element;
  item.dataset.role = 'vim-mode';

  const toggle = (): void => {
    if (remove === null) {
      remove = context.editor.addExtension(bindings);
    } else {
      remove();
      remove = null;
    }
    item.textContent = remove === null ? '' : 'VIM';
    context.editor.view.focus();
  };
  if (context.options.active === true) {
    toggle();
  }
  return { commands: { 'vim-mode.toggle': toggle } };
};

export default vimMode;
