import { cursorDocEnd, cursorDocStart, cursorLineDown, cursorLineUp } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { openSearchPanel } from '@codemirror/search';
import { EditorState, Prec, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { formatShortcut } from '../../core/commands';
import { moveOverBlocks, neverRevealMarkup, selectedBlock } from '../../core/markdown/live-preview';
import { goToBlock, goToHeading, keySequences, moveHalfPage } from '../../core/markdown/navigation';
import type { ModuleFactory } from '../../core/modules/module';
import type { HiddenStatusBar } from '../../core/shell/shell';
import manifest from './manifest';
import './reading-mode.css';

const defaultLineWidthCharacters = 60;

/** The command that shows a block full screen, where a module of the build offers it. */
const fullScreenCommand = 'diagram-viewer.open';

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

  const rendererFor = (language: string): string | null => context.rendering.rendererFor(language);
  const commandOffered = (wanted: string): boolean =>
    context.commands.list().some(({ identifier }) => identifier === wanted);
  /** A block shows no source in reading mode, so both keys for a block show it full screen. */
  const showFullScreen = (view: EditorView): void => {
    if (selectedBlock(view.state) !== null && commandOffered(fullScreenCommand)) {
      void context.commands.run(fullScreenCommand);
    }
  };
  /**
   * The keys of Vim that move through a text. Reading mode has them without
   * the Vim mode; what is typed then changes nothing, so no key is a letter
   * in one place and a movement in another.
   */
  const navigationKeys: Extension = [
    Prec.highest(
      keySequences({
        j: (view) => moveOverBlocks(view, true) || cursorLineDown(view),
        k: (view) => moveOverBlocks(view, false) || cursorLineUp(view),
        'Ctrl-d': (view) => {
          moveHalfPage(view, true);
        },
        'Ctrl-u': (view) => {
          moveHalfPage(view, false);
        },
        'g g': cursorDocStart,
        G: cursorDocEnd,
        '] ]': (view) => {
          goToHeading(view, true);
        },
        '[ [': (view) => {
          goToHeading(view, false);
        },
        '] d': (view) => {
          goToBlock(view, rendererFor, true);
        },
        '[ d': (view) => {
          goToBlock(view, rendererFor, false);
        },
        Enter: showFullScreen,
        f: showFullScreen,
        '/': openSearchPanel,
      }),
    ),
    EditorState.readOnly.of(true),
  ];
  const reading: Extension = [
    context.options.navigationKeys === false ? [] : navigationKeys,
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
  const keysShortcut = context.commands
    .list()
    .find(({ identifier }) => identifier === 'navigation.keys')?.shortcut;
  const keysHint =
    context.options.navigationKeys === false
      ? ''
      : ` j, k and the other keys of Vim move through the text${keysShortcut === undefined ? '' : `; ${formatShortcut(keysShortcut)} lists them`}.`;

  const toggleReading = (): void => {
    if (switchReading()) {
      statusBar = context.shell.hideStatusBar();
      leaveItem.append(leave);
      context.shell.notify(
        'information',
        `Reading mode. ${shortcut}, Escape or the bottom edge of the window lead back.${keysHint}`,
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
