/**
 * The blocks of a Markdown document that are shown as one picture each:
 * tables, diagrams and formulas. Modules that lead from block to block or
 * show one on its own use this list, so they agree on what a block is.
 */
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { renderableAt } from './renderables';

export interface Block {
  /** The extent of the lines the block fills. */
  readonly from: number;
  readonly to: number;
  /** The fence language in lower case, "math", or null for a table. */
  readonly language: string | null;
  /** What is drawn: the content of the fence, the formula, or the table's markup. */
  readonly source: string;
  /** The number of the line the block starts on, counted from 1. */
  readonly line: number;
}

/** All blocks of the document that have a picture, in document order. */
export function collectBlocks(
  state: EditorState,
  rendererFor: (language: string) => string | null,
): Block[] {
  const { doc } = state;
  const blocks: Block[] = [];
  const add = (from: number, to: number, language: string | null, source: string): void => {
    const first = doc.lineAt(from);
    blocks.push({ from: first.from, to: doc.lineAt(to).to, language, source, line: first.number });
  };
  syntaxTree(state).iterate({
    enter(node) {
      const renderable = renderableAt(state, node);
      if (renderable !== null) {
        if (!renderable.inline && rendererFor(renderable.language) !== null) {
          add(renderable.from, renderable.to, renderable.language, renderable.source);
        }
        return false;
      }
      if (node.name === 'Table') {
        add(node.from, node.to, null, doc.sliceString(node.from, node.to));
        return false;
      }
      return undefined;
    },
  });
  return blocks;
}

/** The index of the block the position is in, or else of the next one, or else of the last. */
export function blockIndexAt(blocks: readonly Block[], position: number): number {
  const index = blocks.findIndex((block) => block.to >= position);
  return index === -1 ? blocks.length - 1 : index;
}
