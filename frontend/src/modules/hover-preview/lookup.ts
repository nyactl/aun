import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

export interface Preview {
  readonly from: number;
  readonly to: number;
  readonly kind: 'link' | 'footnote' | 'abbreviation';
  readonly text: string;
}

const abbreviationDefinition = /^\*\[([^\]\n]+)\]:[ \t]*(.+)$/gm;
const referenceDefinition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*<?(\S+?)>?(?:[ \t]+.*)?$/gm;

function normalize(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Abbreviations defined as `*[HTML]: Hypertext Markup Language`. */
export function abbreviations(text: string): Map<string, string> {
  const defined = new Map<string, string>();
  for (const match of text.matchAll(abbreviationDefinition)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      defined.set(match[1], match[2].trim());
    }
  }
  return defined;
}

function footnoteText(state: EditorState, label: string): string | null {
  let found: string | null = null;
  syntaxTree(state).iterate({
    enter(node) {
      if (found !== null) {
        return false;
      }
      if (node.name !== 'FootnoteDefinition') {
        return true;
      }
      const source = state.sliceDoc(node.from, node.to);
      const prefix = `[^${label}]:`;
      if (source.startsWith(prefix)) {
        found = source.slice(prefix.length).trim();
      }
      return false;
    },
  });
  return found;
}

function referenceAddress(text: string, label: string): string | null {
  const wanted = normalize(label);
  for (const match of text.matchAll(referenceDefinition)) {
    if (match[1] !== undefined && !match[1].startsWith('^') && normalize(match[1]) === wanted) {
      return match[2] ?? null;
    }
  }
  return null;
}

/** What to show for the position the pointer is at, if anything. */
export function previewAt(state: EditorState, position: number): Preview | null {
  for (
    let node = syntaxTree(state).resolveInner(position, 1);
    node.parent !== null;
    node = node.parent
  ) {
    if (node.name === 'FootnoteReference') {
      const label = state.sliceDoc(node.from + 2, node.to - 1);
      const text = footnoteText(state, label);
      return {
        from: node.from,
        to: node.to,
        kind: 'footnote',
        text: text ?? `Footnote "${label}" is not defined.`,
      };
    }
    if (node.name === 'Link' || node.name === 'Image') {
      const address = node.getChild('URL');
      if (address !== null) {
        return {
          from: node.from,
          to: node.to,
          kind: 'link',
          text: state.sliceDoc(address.from, address.to),
        };
      }
      const label = node.getChild('LinkLabel');
      const source = state.sliceDoc(node.from, node.to);
      const name =
        label === null ? source.slice(1, -1) : state.sliceDoc(label.from + 1, label.to - 1);
      const resolved = referenceAddress(
        state.doc.toString(),
        name || source.slice(1, source.indexOf(']')),
      );
      return resolved === null
        ? null
        : { from: node.from, to: node.to, kind: 'link', text: resolved };
    }
    if (node.name === 'Autolink' || node.name === 'URL') {
      return {
        from: node.from,
        to: node.to,
        kind: 'link',
        text: state.sliceDoc(node.from, node.to).replace(/^<|>$/g, ''),
      };
    }
    if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'InlineCode') {
      return null;
    }
  }

  const line = state.doc.lineAt(position);
  if (abbreviationDefinition.test(line.text)) {
    abbreviationDefinition.lastIndex = 0;
    return null;
  }
  abbreviationDefinition.lastIndex = 0;
  for (const [abbreviation, meaning] of abbreviations(state.doc.toString())) {
    for (
      let index = line.text.indexOf(abbreviation);
      index !== -1;
      index = line.text.indexOf(abbreviation, index + 1)
    ) {
      const from = line.from + index;
      const to = from + abbreviation.length;
      const before = line.text.charAt(index - 1);
      const after = line.text.charAt(index + abbreviation.length);
      if (position >= from && position <= to && !/\w/.test(before) && !/\w/.test(after)) {
        return { from, to, kind: 'abbreviation', text: meaning };
      }
    }
  }
  return null;
}
