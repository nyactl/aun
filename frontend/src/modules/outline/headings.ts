import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

export interface Heading {
  readonly level: number;
  readonly title: string;
  /** Where the heading starts in the document. */
  readonly from: number;
  /** Where the heading's own line ends. */
  readonly lineEnd: number;
  /** Where its section ends: before the next heading of the same or a higher level. */
  readonly sectionEnd: number;
}

/** The headings of the document with the extent of their sections. */
export function collectHeadings(state: EditorState): Heading[] {
  const found: { level: number; title: string; from: number; lineEnd: number }[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      const match = /^(ATX|Setext)Heading(\d)$/.exec(node.name);
      if (match === null) {
        return true;
      }
      const text = state.sliceDoc(node.from, node.to);
      const title =
        match[1] === 'ATX'
          ? text.replace(/^#+\s*/, '').replace(/\s+#+\s*$/, '')
          : (text.split('\n')[0] ?? '');
      found.push({
        level: Number(match[2]),
        title: title.trim(),
        from: node.from,
        lineEnd: state.doc.lineAt(node.to).to,
      });
      return false;
    },
  });
  return found.map((heading, index) => {
    const next = found.slice(index + 1).find((later) => later.level <= heading.level);
    const end = next === undefined ? state.doc.length : state.doc.lineAt(next.from).from - 1;
    return { ...heading, sectionEnd: Math.max(end, heading.lineEnd) };
  });
}

/** The index of the heading whose section the position is in, or -1. */
export function headingAt(headings: readonly Heading[], position: number): number {
  let current = -1;
  headings.forEach((heading, index) => {
    if (heading.from <= position) {
      current = index;
    }
  });
  return current;
}
