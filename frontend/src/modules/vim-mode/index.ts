import { Prec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Vim, getCM, vim } from '@replit/codemirror-vim';
import { moveOverBlocks, openSelectedBlock, selectedBlock } from '../../core/markdown/live-preview';
import { goToBlock, goToHeading, modalKeys } from '../../core/markdown/navigation';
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

/** The command that shows a block full screen, where a module of the build offers it. */
const fullScreenCommand = 'diagram-viewer.open';

/** Whether Vim is in normal mode and waits for the first key of a command. */
function awaitsCommand(view: EditorView): boolean {
  const state = getCM(view)?.state.vim;
  if (state === undefined || state === null || state.insertMode || state.visualMode) {
    return false;
  }
  const input = state.inputState;
  return (
    input.keyBuffer.length === 0 &&
    input.prefixRepeat.length === 0 &&
    (input.operator ?? null) === null
  );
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
  const rendererFor = (language: string): string | null => context.rendering.rendererFor(language);
  const jumps: readonly (readonly [string, string, (view: EditorView) => void])[] = [
    [
      ']]',
      'aunNextHeading',
      (view) => {
        goToHeading(view, true);
      },
    ],
    [
      '[[',
      'aunPreviousHeading',
      (view) => {
        goToHeading(view, false);
      },
    ],
    [
      ']d',
      'aunNextBlock',
      (view) => {
        goToBlock(view, rendererFor, true);
      },
    ],
    [
      '[d',
      'aunPreviousBlock',
      (view) => {
        goToBlock(view, rendererFor, false);
      },
    ],
  ];
  for (const [keys, name, jump] of jumps) {
    Vim.defineAction(name, () => {
      jump(context.editor.view);
    });
    Vim.mapCommand(keys, 'action', name, {}, { context: 'normal' });
  }

  const showFullScreen = (): boolean => {
    const offered = context.commands
      .list()
      .some(({ identifier }) => identifier === fullScreenCommand);
    if (offered) {
      void context.commands.run(fullScreenCommand);
    }
    return offered;
  };
  /**
   * A table, a diagram or a formula is one unit for the cursor. Vim moves
   * by lines of the source and would walk into it, so the keys that meet
   * such a block are handled here, before Vim sees them.
   */
  const blockKeys = EditorView.domEventHandlers({
    keydown(event, view) {
      if (event.ctrlKey || event.metaKey || event.altKey || !awaitsCommand(view)) {
        return false;
      }
      switch (event.key) {
        case 'j':
        case 'k': {
          if (!moveOverBlocks(view, event.key === 'j')) {
            return false;
          }
          // Vim keeps its cursor on a character, and the end of a block is behind the last one.
          const block = selectedBlock(view.state);
          if (block !== null && view.state.selection.main.head !== block.from) {
            view.dispatch({ selection: { anchor: block.from }, userEvent: 'select' });
          }
          return true;
        }
        case 'Enter':
          return (
            selectedBlock(view.state) !== null && (openSelectedBlock(view) || showFullScreen())
          );
        case 'f':
          return selectedBlock(view.state) !== null && showFullScreen();
        default:
          return false;
      }
    },
  });
  // The bindings have to see keys before the editor's own key map does.
  // The mode stands in the status bar of the page, not in a line of its own.
  const bindings = [modalKeys.of(true), Prec.highest([blockKeys, vim({ status: false })])];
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
