/**
 * Moving through a Markdown document by its parts: from heading to heading,
 * from block to block, half a page at a time. The modules that offer keys
 * or commands for this share these functions.
 */
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, Facet, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { collectBlocks } from './blocks';

/** Where the lines of the headings start, in document order. */
export function headingStarts(state: EditorState): number[] {
  const starts: number[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (!/^(?:ATX|Setext)Heading\d$/.test(node.name)) {
        return true;
      }
      starts.push(state.doc.lineAt(node.from).from);
      return false;
    },
  });
  return starts;
}

/** The nearest of the positions after the cursor, or before it. */
export function nearest(
  positions: readonly number[],
  cursor: number,
  forward: boolean,
): number | null {
  return (
    (forward
      ? positions.find((position) => position > cursor)
      : positions.findLast((position) => position < cursor)) ?? null
  );
}

function go(view: EditorView, target: number | null, vertically: 'start' | 'center'): void {
  if (target !== null) {
    view.dispatch({
      selection: { anchor: target },
      effects: EditorView.scrollIntoView(target, { y: vertically, yMargin: 24 }),
      userEvent: 'select',
    });
  }
}

/** Puts the cursor on the next or the previous heading and brings it to the top. */
export function goToHeading(view: EditorView, forward: boolean): void {
  const { state } = view;
  go(view, nearest(headingStarts(state), state.selection.main.head, forward), 'start');
}

/** Puts the cursor at the next or the previous table, diagram or formula. */
export function goToBlock(
  view: EditorView,
  rendererFor: (language: string) => string | null,
  forward: boolean,
): void {
  const { state } = view;
  const { head } = state.selection.main;
  const blocks = collectBlocks(state, rendererFor);
  // The cursor at the end of a block is still at that block.
  const from = blocks.find((block) => block.to === head)?.from ?? head;
  go(
    view,
    nearest(
      blocks.map((block) => block.from),
      from,
      forward,
    ),
    'center',
  );
}

/** Moves the cursor half the height of the window and keeps it in the middle. */
export function moveHalfPage(view: EditorView, forward: boolean): void {
  const target = view.moveVertically(
    view.state.selection.main,
    forward,
    view.scrollDOM.clientHeight / 2,
  );
  view.dispatch({
    selection: EditorSelection.cursor(target.head),
    effects: EditorView.scrollIntoView(target.head, { y: 'center' }),
    userEvent: 'select',
  });
}

/**
 * Follows keys that are pressed one after the other, as in "g g". A
 * sequence is written as its keys with spaces between them; a key is the
 * character it types, or a name such as "Enter", with "Ctrl-" in front of
 * it when Control is held.
 */
export class KeySequences {
  private pending = '';

  constructor(private readonly sequences: readonly string[]) {}

  /** The sequence the key completes, "pending" if it may begin one, or null. */
  press(key: string): string | null {
    const candidate = this.pending === '' ? key : `${this.pending} ${key}`;
    this.pending = '';
    if (this.sequences.includes(candidate)) {
      return candidate;
    }
    if (this.sequences.some((sequence) => sequence.startsWith(`${candidate} `))) {
      this.pending = candidate;
      return 'pending';
    }
    return null;
  }
}

/** Runs the handler of a key sequence when its keys are pressed in the document. */
export function keySequences(
  handlers: Readonly<Record<string, (view: EditorView) => void>>,
): Extension {
  const sequences = new KeySequences(Object.keys(handlers));
  return EditorView.domEventHandlers({
    keydown(event, view) {
      if (event.metaKey || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
        return false;
      }
      // Alt is ignored: some keyboards need it to type a bracket.
      const found = sequences.press(event.ctrlKey ? `Ctrl-${event.key}` : event.key);
      if (found === null) {
        return false;
      }
      if (found !== 'pending') {
        handlers[found]?.(view);
      }
      event.preventDefault();
      return true;
    },
  });
}

/**
 * Whether the keys of a modal editor are in force, as in the Vim mode: a
 * place that takes keys of its own then starts in a mode that moves, and
 * types only when asked to.
 */
export const modalKeys = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
