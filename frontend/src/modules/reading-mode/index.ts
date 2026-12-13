import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';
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
  const reading: Extension = [
    EditorView.editorAttributes.of({
      class: 'aun-reading-mode',
      // The core's style sheet sets the column's width from this property.
      style: `--line-width-characters: ${lineWidth}`,
    }),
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
  const toggleReading = switchable(reading);
  const toggleFocus = switchable(focusMode);

  if (context.options.active === true) {
    toggleReading();
  }
  if (context.options.focus === true) {
    toggleFocus();
  }
  return {
    commands: {
      'reading-mode.toggle': () => {
        toggleReading();
      },
      'reading-mode.focus': () => {
        toggleFocus();
      },
    },
  };
};

export default readingMode;
