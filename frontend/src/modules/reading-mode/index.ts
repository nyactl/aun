import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { formatShortcut } from '../../core/commands';
import { neverRevealMarkup } from '../../core/markdown/live-preview';
import type { ModuleFactory } from '../../core/modules/module';
import type { HiddenStatusBar } from '../../core/shell/shell';
import manifest from './manifest';
import './reading-mode.css';

const defaultLineWidthCharacters = 60;

const activeLine = Decoration.line({ class: 'aun-focus-active' });

/** The lines of the paragraph, list, quote, table or code block the cursor is in. */
export function focusedLines(state: EditorState): { from: number; to: number } {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  let block = syntaxTree(state).resolveInner(line.from === line.to ? head : line.from, 1);
  while (block.parent !== null && block.parent.parent !== null) {
    block = block.parent;
  }
  if (block.parent === null) {
    return { from: line.number, to: line.number };
  }
  return { from: state.doc.lineAt(block.from).number, to: state.doc.lineAt(block.to).number };
}

function focusDecorations(state: EditorState): DecorationSet {
  const { from, to } = focusedLines(state);
  const ranges = [];
  for (let number = from; number <= to; number++) {
    ranges.push(activeLine.range(state.doc.line(number).from));
  }
  return Decoration.set(ranges);
}

const focusMode: Extension = [
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = focusDecorations(view.state);
      }

      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.selectionSet ||
          syntaxTree(update.state) !== syntaxTree(update.startState)
        ) {
          this.decorations = focusDecorations(update.state);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
  EditorView.editorAttributes.of({ class: 'aun-focus-mode' }),
];

const readingMode: ModuleFactory = (context) => {
  const lineWidth =
    typeof context.options.lineWidthCharacters === 'number' &&
    context.options.lineWidthCharacters > 0
      ? context.options.lineWidthCharacters
      : defaultLineWidthCharacters;
  let statusBar: HiddenStatusBar | null = null;
  const reading: Extension = [
    EditorView.editorAttributes.of({
      class: 'aun-reading-mode',
      // The core's style sheet sets the column's width from this property.
      style: `--line-width-characters: ${lineWidth}`,
    }),
    neverRevealMarkup,
    // Escape is the key people try first to get out of a mode: it shows
    // the status bar with the way out.
    keymap.of([
      {
        key: 'Escape',
        run: () => {
          statusBar?.peek();
          return true;
        },
      },
    ]),
  ];

  const switchable = (extension: Extension): (() => boolean) => {
    let remove: (() => void) | null = null;
    return () => {
      if (remove === null) {
        remove = context.editor.addExtension(extension);
      } else {
        remove();
        remove = null;
      }
      return remove !== null;
    };
  };
  const switchReading = switchable(reading);
  const toggleFocus = switchable(focusMode);

  const shortcut = formatShortcut(
    manifest.commands.find(({ identifier }) => identifier === 'reading-mode.toggle')?.shortcut ??
      '',
  );
  const leave = document.createElement('button');
  leave.type = 'button';
  leave.className = 'aun-status-button aun-reading-leave';
  leave.textContent = 'Leave reading mode';
  leave.title = `Leave reading mode (${shortcut})`;
  const leaveItem = context.shell.addStatusItem('left', 5).element;

  const toggleReading = (): void => {
    if (switchReading()) {
      statusBar = context.shell.hideStatusBar();
      leaveItem.append(leave);
      context.shell.notify(
        'information',
        `Reading mode. ${shortcut}, Escape or the bottom edge of the window lead back.`,
      );
    } else {
      statusBar?.restore();
      statusBar = null;
      leave.remove();
    }
  };
  leave.addEventListener('click', toggleReading);

  if (context.options.active === true) {
    toggleReading();
  }
  if (context.options.focus === true) {
    toggleFocus();
  }
  return {
    commands: {
      'reading-mode.toggle': toggleReading,
      'reading-mode.focus': () => {
        toggleFocus();
      },
    },
  };
};

export default readingMode;
