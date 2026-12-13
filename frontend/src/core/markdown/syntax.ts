/**
 * Markdown syntax beyond CommonMark and GFM: footnotes, abbreviations and
 * mathematics.
 * These extend the parser only; how the nodes look is the live preview's
 * business.
 */
import type {
  BlockContext,
  InlineContext,
  LeafBlock,
  LeafBlockParser,
  Line,
  MarkdownConfig,
} from '@lezer/markdown';

const footnoteLabel = /^\[\^[^\s\]]+\]/;
const footnoteDefinitionStart = /^\[\^[^\s\]]+\]:/;

const openingBracket = 91;
const caret = 94;
const dollar = 36;
const backslash = 92;

class FootnoteDefinitionParser implements LeafBlockParser {
  nextLine(): boolean {
    return false;
  }

  finish(context: BlockContext, leaf: LeafBlock): boolean {
    const label = footnoteDefinitionStart.exec(leaf.content);
    if (label === null) {
      return false;
    }
    const labelEnd = leaf.start + label[0].length;
    context.addLeafElement(
      leaf,
      context.elt('FootnoteDefinition', leaf.start, leaf.start + leaf.content.length, [
        context.elt('FootnoteLabel', leaf.start, labelEnd),
        ...context.parser.parseInline(leaf.content.slice(label[0].length), labelEnd),
      ]),
    );
    return true;
  }
}

/** `[^label]` references and `[^label]: text` definitions. */
export const footnotes: MarkdownConfig = {
  defineNodes: [
    { name: 'FootnoteReference' },
    { name: 'FootnoteDefinition', block: true },
    { name: 'FootnoteLabel' },
  ],
  parseInline: [
    {
      name: 'FootnoteReference',
      before: 'Link',
      parse(context: InlineContext, next: number, position: number): number {
        if (next !== openingBracket || context.char(position + 1) !== caret) {
          return -1;
        }
        const match = footnoteLabel.exec(context.slice(position, context.end));
        if (match === null) {
          return -1;
        }
        return context.addElement(
          context.elt('FootnoteReference', position, position + match[0].length),
        );
      },
    },
  ],
  parseBlock: [
    {
      name: 'FootnoteDefinition',
      before: 'LinkReference',
      leaf(_context: BlockContext, leaf: LeafBlock): LeafBlockParser | null {
        return footnoteDefinitionStart.test(leaf.content) ? new FootnoteDefinitionParser() : null;
      },
    },
  ],
};

const abbreviationDefinitionStart = /^\*\[[^\]\n]+\]:/;

class AbbreviationDefinitionParser implements LeafBlockParser {
  /** Every line is a definition of its own, so a second line ends the first. */
  nextLine(context: BlockContext, _line: Line, leaf: LeafBlock): boolean {
    return this.finish(context, leaf);
  }

  finish(context: BlockContext, leaf: LeafBlock): boolean {
    const label = abbreviationDefinitionStart.exec(leaf.content);
    if (label === null) {
      return false;
    }
    context.addLeafElement(
      leaf,
      context.elt('AbbreviationDefinition', leaf.start, leaf.start + leaf.content.length, [
        context.elt('AbbreviationLabel', leaf.start, leaf.start + label[0].length),
      ]),
    );
    return true;
  }
}

/** `*[HTML]: Hypertext Markup Language` definitions, one to a line. */
export const abbreviations: MarkdownConfig = {
  defineNodes: [{ name: 'AbbreviationDefinition', block: true }, { name: 'AbbreviationLabel' }],
  parseBlock: [
    {
      name: 'AbbreviationDefinition',
      before: 'LinkReference',
      leaf(_context: BlockContext, leaf: LeafBlock): LeafBlockParser | null {
        return abbreviationDefinitionStart.test(leaf.content)
          ? new AbbreviationDefinitionParser()
          : null;
      },
    },
  ],
};

function startsBlockMath(line: Line): boolean {
  return line.text.startsWith('$$', line.pos);
}

function closesBlockMath(text: string): boolean {
  return text.trimEnd().endsWith('$$');
}

/**
 * Finds the closing `$` of inline mathematics opened at `position`. As in
 * Pandoc, the content must not start or end with a space and the closing
 * sign must not be followed by a digit, so prices like $5 and $10 stay text.
 */
function inlineMathEnd(context: InlineContext, position: number): number {
  const first = context.char(position + 1);
  if (first === dollar || first === 32 || first === 9 || first < 0) {
    return -1;
  }
  for (let index = position + 1; index < context.end; index++) {
    const character = context.char(index);
    if (character === backslash) {
      index++;
      continue;
    }
    if (character !== dollar) {
      continue;
    }
    const previous = context.char(index - 1);
    const following = context.char(index + 1);
    if (previous === 32 || previous === 9 || (following >= 48 && following <= 57)) {
      return -1;
    }
    return index + 1;
  }
  return -1;
}

/** `$inline$` and `$$block$$` mathematics. */
export const mathematics: MarkdownConfig = {
  defineNodes: [{ name: 'InlineMath' }, { name: 'BlockMath', block: true }],
  parseInline: [
    {
      name: 'InlineMath',
      parse(context: InlineContext, next: number, position: number): number {
        if (next !== dollar) {
          return -1;
        }
        const end = inlineMathEnd(context, position);
        return end < 0 ? -1 : context.addElement(context.elt('InlineMath', position, end));
      },
    },
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      parse(context: BlockContext, line: Line): boolean {
        if (!startsBlockMath(line)) {
          return false;
        }
        const start = context.lineStart + line.pos;
        let closed =
          line.text.length - line.pos > 2 && closesBlockMath(line.text.slice(line.pos + 2));
        let end = context.lineStart + line.text.length;
        while (!closed && context.nextLine()) {
          end = context.lineStart + line.text.length;
          closed = closesBlockMath(line.text);
        }
        if (closed) {
          context.nextLine();
        }
        context.addElement(context.elt('BlockMath', start, end));
        return true;
      },
      endLeaf(_context: BlockContext, line: Line): boolean {
        return startsBlockMath(line);
      },
    },
  ],
};

/** The source between the `$` signs of an InlineMath or BlockMath node. */
export function mathSource(nodeText: string, block: boolean): string {
  const signs = block ? 2 : 1;
  const trimmed = block ? nodeText.trimEnd() : nodeText;
  const closed = trimmed.length >= 2 * signs && trimmed.endsWith('$'.repeat(signs));
  return trimmed.slice(signs, closed ? trimmed.length - signs : undefined);
}
