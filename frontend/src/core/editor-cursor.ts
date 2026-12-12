/**
 * Shows where the attached editor's cursor is and follows its scrolling,
 * and reports the page's own cursor so the editor can follow it.
 */
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

const setEditorCursorLine = StateEffect.define<number | null>();

const editorCursorLine = Decoration.line({ class: 'lantern-editor-cursor-line' });

const editorCursorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let mapped = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setEditorCursorLine)) {
        const lineNumber = effect.value;
        mapped =
          lineNumber === null || lineNumber > transaction.state.doc.lines
            ? Decoration.none
            : Decoration.set([editorCursorLine.range(transaction.state.doc.line(lineNumber).from)]);
      }
    }
    return mapped;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function lineStart(view: EditorView, lineIndex: number): number {
  const { doc } = view.state;
  return doc.line(Math.min(Math.max(lineIndex + 1, 1), doc.lines)).from;
}

/** Marks the line the attached editor's cursor is on, scrolling to it if it is out of view. */
export function showEditorCursor(view: EditorView, lineIndex: number, follow: boolean): void {
  const position = lineStart(view, lineIndex);
  view.dispatch({
    effects: [
      setEditorCursorLine.of(view.state.doc.lineAt(position).number),
      ...(follow ? [EditorView.scrollIntoView(position, { y: 'nearest', yMargin: 80 })] : []),
    ],
  });
}

/** Removes the mark, for when the editor detaches. */
export function hideEditorCursor(view: EditorView): void {
  view.dispatch({ effects: setEditorCursorLine.of(null) });
}

/** Scrolls so that the editor's top line is the page's top line. */
export function followEditorViewport(view: EditorView, topLineIndex: number): void {
  view.dispatch({
    effects: EditorView.scrollIntoView(lineStart(view, topLineIndex), { y: 'start' }),
  });
}

const reportDelayMilliseconds = 50;

/**
 * Reports the page's cursor after the user moved it. Line and column count
 * from zero; the column counts UTF-16 code units, as the editor's text does.
 */
export function cursorReporting(report: (line: number, column: number) => void): Extension {
  let timer: number | undefined;
  return [
    editorCursorField,
    EditorView.updateListener.of((update) => {
      const moved = update.transactions.some(
        (transaction) => transaction.selection !== undefined && transaction.isUserEvent('select'),
      );
      if (!moved) {
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const head = update.view.state.selection.main.head;
        const line = update.view.state.doc.lineAt(head);
        report(line.number - 1, head - line.from);
      }, reportDelayMilliseconds);
    }),
  ];
}
