/**
 * Turns a piece of Markdown source into DOM nodes without going through an
 * HTML string, for the places where the preview shows a rendered copy
 * instead of the source: table cells and hover previews.
 */
import type { SyntaxNode } from '@lezer/common';
import { GFM, Subscript, Superscript, parser as commonMark } from '@lezer/markdown';
import { footnotes, mathematics } from './syntax';

const parser = commonMark.configure([GFM, Subscript, Superscript, footnotes, mathematics]);

const elementNames: Readonly<Record<string, keyof HTMLElementTagNameMap>> = {
  Emphasis: 'em',
  StrongEmphasis: 'strong',
  Strikethrough: 'del',
  InlineCode: 'code',
  Subscript: 'sub',
  Superscript: 'sup',
};

const markNames = new Set([
  'EmphasisMark',
  'StrikethroughMark',
  'CodeMark',
  'SubscriptMark',
  'SuperscriptMark',
  'LinkMark',
  'URL',
  'LinkTitle',
  'LinkLabel',
]);

/** Whether a link target is safe to put into an href. */
export function isSafeAddress(address: string): boolean {
  return /^(https?:|mailto:|#|\/|\.{0,2}\/|[^:]*$)/i.test(address.trim());
}

function appendInline(target: Node, node: SyntaxNode, source: string): void {
  let position = node.from;
  const text = (to: number): void => {
    if (to > position) {
      target.appendChild(document.createTextNode(source.slice(position, to)));
    }
    position = to;
  };
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    text(child.from);
    position = child.to;
    if (markNames.has(child.name)) {
      continue;
    }
    const elementName = elementNames[child.name];
    if (elementName !== undefined) {
      const created = document.createElement(elementName);
      appendInline(created, child, source);
      target.appendChild(created);
    } else if (child.name === 'Link') {
      const link = document.createElement('a');
      const address = child.getChild('URL');
      const href = address === null ? '' : source.slice(address.from, address.to);
      if (href !== '' && isSafeAddress(href)) {
        link.href = href;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
      }
      appendInline(link, child, source);
      target.appendChild(link);
    } else if (child.name === 'Escape') {
      target.appendChild(document.createTextNode(source.slice(child.from + 1, child.to)));
    } else if (
      child.name === 'HardBreak' ||
      // The one way to break a line inside a table cell.
      (child.name === 'HTMLTag' && /^<br\s*\/?>$/i.test(source.slice(child.from, child.to)))
    ) {
      target.appendChild(document.createElement('br'));
    } else if (child.firstChild !== null) {
      appendInline(target, child, source);
    } else {
      target.appendChild(document.createTextNode(source.slice(child.from, child.to)));
    }
  }
  text(node.to);
}

/** Renders the inline content of one paragraph of Markdown. */
export function renderInlineMarkdown(source: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const tree = parser.parse(source);
  for (let block = tree.topNode.firstChild; block !== null; block = block.nextSibling) {
    appendInline(fragment, block, source);
  }
  return fragment;
}

/** Renders the source of one table cell, the way the table it stands in reads it. */
export function renderTableCell(source: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const row = `| ${source} |\n| - |`;
  const cell = parser
    .parse(row)
    .topNode.getChild('Table')
    ?.getChild('TableHeader')
    ?.getChild('TableCell');
  if (cell !== null && cell !== undefined) {
    appendInline(fragment, cell, row);
  }
  return fragment;
}

type Alignment = 'left' | 'center' | 'right' | '';

function alignments(delimiterRow: string): Alignment[] {
  return delimiterRow
    .replace(/^\s*\||\|\s*$/g, '')
    .split('|')
    .map((cell) => {
      const trimmed = cell.trim();
      const left = trimmed.startsWith(':');
      const right = trimmed.endsWith(':');
      return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
    });
}

/** Renders the source of a GFM table as a table element. */
export function renderTable(source: string): HTMLTableElement {
  const table = document.createElement('table');
  const tree = parser.parse(source);
  const tableNode = tree.topNode.getChild('Table');
  if (tableNode === null) {
    return table;
  }
  const delimiter = tableNode.getChild('TableDelimiter');
  const aligned = delimiter === null ? [] : alignments(source.slice(delimiter.from, delimiter.to));
  const body = document.createElement('tbody');
  for (let row = tableNode.firstChild; row !== null; row = row.nextSibling) {
    if (row.name !== 'TableHeader' && row.name !== 'TableRow') {
      continue;
    }
    const header = row.name === 'TableHeader';
    const rowElement = document.createElement('tr');
    row.getChildren('TableCell').forEach((cell, index) => {
      const cellElement = document.createElement(header ? 'th' : 'td');
      const alignment = aligned[index];
      if (alignment !== undefined && alignment !== '') {
        cellElement.style.textAlign = alignment;
      }
      appendInline(cellElement, cell, source);
      rowElement.appendChild(cellElement);
    });
    if (header) {
      const head = document.createElement('thead');
      head.appendChild(rowElement);
      table.appendChild(head);
    } else {
      body.appendChild(rowElement);
    }
  }
  table.appendChild(body);
  return table;
}
