/**
 * Enter and Backspace for the markup at the start of a line: Enter in a
 * list item or a quote starts the next line with the same markup, Enter in
 * an empty item ends the list, and Backspace right after the markup takes
 * it away in one step.
 */
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, type ChangeSpec, type EditorState, type Line } from '@codemirror/state';
import type { Command } from '@codemirror/view';

interface LineMarkup {
  /** The `>` signs of the quotes the line is in, with their spaces. */
  readonly quote: string;
  readonly indentation: string;
  /** The list mark with the space after it and a task box, or empty. */
  readonly item: string;
  readonly length: number;
}

const lineMarkup =
  /^((?:[ \t]*>[ \t]?)*)([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

const withoutContinuation = new Set([
  'FencedCode',
  'CodeBlock',
  'BlockMath',
  'HTMLBlock',
  'HorizontalRule',
  'Table',
]);

/** The markup the line starts with, if the cursor is in a list item or a quote. */
function markupAt(state: EditorState, position: number, line: Line): LineMarkup | null {
  let inItem = false;
  let inQuote = false;
  for (
    let node = syntaxTree(state).resolveInner(position, -1);
    node.parent !== null;
    node = node.parent
  ) {
    if (withoutContinuation.has(node.name)) {
      return null;
    }
    inItem ||= node.name === 'ListItem';
    inQuote ||= node.name === 'Blockquote';
  }
  const match = lineMarkup.exec(line.text);
  if (match === null) {
    return null;
  }
  const quote = inQuote ? (match[1] ?? '') : '';
  const item = inItem && (inQuote || match[1] === '') ? (match[3] ?? '') : '';
  if (quote === '' && item === '') {
    return null;
  }
  const indentation = match[2] ?? '';
  return {
    quote,
    indentation,
    item,
    length: quote.length + indentation.length + item.length,
  };
}

/** The mark of the item after this one: the next number, and an open task. */
export function nextItemMark(item: string): string {
  return item.replace(/^\d+/, (number) => String(Number(number) + 1)).replace(/\[[xX]\]/, '[ ]');
}

function forEveryCursor(
  state: EditorState,
  change: (position: number, line: Line) => { changes: ChangeSpec; cursor: number } | null,
): ReturnType<EditorState['changeByRange']> | null {
  const skipped: number[] = [];
  const result = state.changeByRange((range) => {
    const changed = range.empty ? change(range.head, state.doc.lineAt(range.head)) : null;
    if (changed === null) {
      skipped.push(range.head);
      return { range };
    }
    return { changes: changed.changes, range: EditorSelection.cursor(changed.cursor) };
  });
  return skipped.length === 0 ? result : null;
}

export const continueMarkup: Command = (view) => {
  const { state } = view;
  const result = forEveryCursor(state, (position, line) => {
    const markup = markupAt(state, position, line);
    if (markup === null || position - line.from < markup.length) {
      return null;
    }
    if (line.text.slice(markup.length).trim() === '') {
      // An empty item or an empty quoted line ends what it would continue.
      const from = line.from + (markup.item === '' ? 0 : markup.quote.length);
      return { changes: { from, to: line.to }, cursor: from };
    }
    const insert = `\n${markup.quote}${markup.indentation}${nextItemMark(markup.item)}`;
    return { changes: { from: position, insert }, cursor: position + insert.length };
  });
  if (result === null) {
    return false;
  }
  view.dispatch(state.update(result, { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

export const deleteMarkupBackward: Command = (view) => {
  const { state } = view;
  const result = forEveryCursor(state, (position, line) => {
    const markup = markupAt(state, position, line);
    if (markup?.length !== position - line.from) {
      return null;
    }
    const from =
      markup.item === ''
        ? line.from + markup.quote.trimEnd().lastIndexOf('>')
        : position - markup.item.length;
    return { changes: { from, to: position }, cursor: from };
  });
  if (result === null) {
    return false;
  }
  view.dispatch(state.update(result, { scrollIntoView: true, userEvent: 'delete' }));
  return true;
};
