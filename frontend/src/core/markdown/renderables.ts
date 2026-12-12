/**
 * Finds the parts of a Markdown document that a renderer turns into a
 * picture: fenced code blocks and mathematics. The live preview and
 * `lantern check` both use this, so they always agree on what is rendered.
 */
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNodeRef } from '@lezer/common';
import { mathSource } from './syntax';

export interface Renderable {
  /** The fence language in lower case, or "math". */
  readonly language: string;
  readonly source: string;
  /** Inline mathematics, as opposed to a block. */
  readonly inline: boolean;
  /** The extent of the whole construct in the document. */
  readonly from: number;
  readonly to: number;
  /** The number of the document line the source starts on, counted from 1. */
  readonly sourceLine: number;
}

export const mathLanguage = 'math';

/** The language named by a fence's info string, e.g. "mermaid" for "```Mermaid title". */
export function fenceLanguage(information: string): string {
  return (/^[^\s{,]+/.exec(information.trim())?.[0] ?? '').toLowerCase();
}

/** Describes the node as a renderable, or returns null if it is none. */
export function renderableAt(state: EditorState, node: SyntaxNodeRef): Renderable | null {
  const { doc } = state;
  switch (node.name) {
    case 'FencedCode': {
      const information = node.node.getChild('CodeInfo');
      if (information === null) {
        return null;
      }
      const text = node.node.getChild('CodeText');
      const firstLine = doc.lineAt(node.from).number;
      return {
        language: fenceLanguage(doc.sliceString(information.from, information.to)),
        source: text === null ? '' : doc.sliceString(text.from, text.to),
        inline: false,
        from: node.from,
        to: node.to,
        sourceLine: firstLine + 1,
      };
    }
    case 'BlockMath':
    case 'InlineMath': {
      const block = node.name === 'BlockMath';
      const line = doc.lineAt(node.from);
      const nodeText = doc.sliceString(node.from, node.to);
      return {
        language: mathLanguage,
        source: mathSource(nodeText, block),
        inline: !block,
        from: node.from,
        to: node.to,
        sourceLine:
          block && line.to < node.to && line.to - node.from <= 2 ? line.number + 1 : line.number,
      };
    }
    default:
      return null;
  }
}

/** All renderables of the document, in document order. */
export function collectRenderables(state: EditorState): Renderable[] {
  const renderables: Renderable[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      const renderable = renderableAt(state, node);
      if (renderable !== null) {
        renderables.push(renderable);
        return false;
      }
      return undefined;
    },
  });
  return renderables;
}
