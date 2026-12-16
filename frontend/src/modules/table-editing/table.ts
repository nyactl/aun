/**
 * A GFM table as rows of cells, and the way back to its source. Every
 * change of a table goes through here: the source is parsed, changed and
 * written again with padded columns, so nobody has to line up the pipes.
 */

export type Alignment = 'none' | 'left' | 'centre' | 'right';

/** What the source of a table may choose, and what writing it again keeps. */
export interface TableStyle {
  /** Whether a row starts with a pipe. */
  readonly leadingPipe: boolean;
  /** Whether a row ends with a pipe. */
  readonly trailingPipe: boolean;
  /** What stands before every line after the first, as in a table inside a list. */
  readonly indentation: string;
}

export interface Table {
  /**
   * The cells as the source writes them, without the padding. The first
   * row is the header. Every row has a cell for every column.
   */
  readonly rows: readonly (readonly string[])[];
  /** One entry per column. */
  readonly alignments: readonly Alignment[];
  readonly style: TableStyle;
}

interface SourceRow {
  readonly cells: string[];
  readonly leadingPipe: boolean;
  readonly trailingPipe: boolean;
}

function splitRow(line: string): SourceRow {
  let text = line.trim();
  const leadingPipe = text.startsWith('|');
  if (leadingPipe) {
    text = text.slice(1);
  }
  const cells: string[] = [];
  let cell = '';
  let escaped = false;
  for (const character of text) {
    if (character === '|' && !escaped) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += character;
    }
    escaped = !escaped && character === '\\';
  }
  // The text was trimmed, so nothing after the last pipe means the row ends with it.
  const trailingPipe = cell === '' && cells.length > 0;
  if (!trailingPipe) {
    cells.push(cell.trim());
  }
  return { cells, leadingPipe, trailingPipe };
}

function alignmentOf(delimiter: string): Alignment | null {
  if (!/^:?-+:?$/.test(delimiter)) {
    return null;
  }
  const left = delimiter.startsWith(':');
  const right = delimiter.endsWith(':');
  return left && right ? 'centre' : right ? 'right' : left ? 'left' : 'none';
}

/**
 * Reads the source of a table. Null for a source this module does not
 * write back faithfully, such as a table inside a quotation, whose lines
 * carry the quotation marks.
 */
export function parseTable(source: string): Table | null {
  const lines = source.split('\n');
  const [headerLine, delimiterLine, ...bodyLines] = lines;
  if (headerLine === undefined || delimiterLine === undefined) {
    return null;
  }
  const header = splitRow(headerLine);
  const delimiter = splitRow(delimiterLine);
  const declared = delimiter.cells.map(alignmentOf);
  if (declared.length !== header.cells.length || declared.includes(null)) {
    return null;
  }
  if (lines.slice(1).some((line) => /^\s*>/.test(line))) {
    return null;
  }
  const body = bodyLines.map((line) => splitRow(line).cells);
  const columns = Math.max(header.cells.length, ...body.map((cells) => cells.length));
  const filled = (cells: readonly string[]): string[] =>
    Array.from({ length: columns }, (_, column) => cells[column] ?? '');
  return {
    rows: [header.cells, ...body].map(filled),
    alignments: Array.from({ length: columns }, (_, column) => declared[column] ?? 'none'),
    style: {
      leadingPipe: header.leadingPipe,
      trailingPipe: header.trailingPipe,
      indentation: /^[ \t]*/.exec(delimiterLine)?.[0] ?? '',
    },
  };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The code points that take two columns in a font of fixed width. */
const wideRanges: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x3fffd],
];

function graphemeWidth(grapheme: string): number {
  if (/^[\p{Mn}\p{Me}\p{Cf}]+$/u.test(grapheme)) {
    return 0;
  }
  if (/\p{Emoji_Presentation}|\p{Regional_Indicator}|️/u.test(grapheme)) {
    return 2;
  }
  const codePoint = grapheme.codePointAt(0) ?? 0;
  return wideRanges.some(([from, to]) => codePoint >= from && codePoint <= to) ? 2 : 1;
}

/**
 * How many columns a text takes in a font of fixed width: two for an
 * ideograph or an emoji, none for a combining mark.
 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const { segment } of graphemes.segment(text)) {
    width += graphemeWidth(segment);
  }
  return width;
}

const minimumColumnWidth = 3;

function padded(cell: string, width: number, alignment: Alignment): string {
  const room = width - displayWidth(cell);
  if (alignment === 'right') {
    return ' '.repeat(room) + cell;
  }
  if (alignment === 'centre') {
    const before = Math.floor(room / 2);
    return ' '.repeat(before) + cell + ' '.repeat(room - before);
  }
  return cell + ' '.repeat(room);
}

function delimiterCell(width: number, alignment: Alignment): string {
  switch (alignment) {
    case 'left':
      return `:${'-'.repeat(width - 1)}`;
    case 'right':
      return `${'-'.repeat(width - 1)}:`;
    case 'centre':
      return `:${'-'.repeat(width - 2)}:`;
    case 'none':
      return '-'.repeat(width);
  }
}

/** Writes a table as source with padded columns, in the style it was read in. */
export function formatTable(table: Table): string {
  const columns = table.alignments.length;
  // An empty cell at the edge of a row only exists between two pipes.
  const leadingPipe =
    table.style.leadingPipe || columns === 1 || table.rows.some((row) => row[0] === '');
  const trailingPipe =
    table.style.trailingPipe || columns === 1 || table.rows.some((row) => row[columns - 1] === '');
  const widths = table.alignments.map((_, column) =>
    Math.max(minimumColumnWidth, ...table.rows.map((row) => displayWidth(row[column] ?? ''))),
  );
  const line = (cells: readonly string[]): string =>
    `${leadingPipe ? '| ' : ''}${cells.join(' | ')}${trailingPipe ? ' |' : ''}`.trimEnd();
  const row = (cells: readonly string[]): string =>
    line(
      table.alignments.map((alignment, column) =>
        padded(cells[column] ?? '', widths[column] ?? minimumColumnWidth, alignment),
      ),
    );
  const [header = [], ...body] = table.rows;
  return [
    row(header),
    line(
      table.alignments.map((alignment, column) =>
        delimiterCell(widths[column] ?? minimumColumnWidth, alignment),
      ),
    ),
    ...body.map(row),
  ]
    .map((text, index) => (index === 0 ? text : table.style.indentation + text))
    .join('\n');
}

/** A table of `rows` rows, the header among them, whose columns are named "Column 1" and so on. */
export function newTable(rows: number, columns: number): Table {
  return {
    rows: Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (__, column) => (row === 0 ? `Column ${column + 1}` : '')),
    ),
    alignments: Array.from({ length: columns }, () => 'none'),
    style: { leadingPipe: true, trailingPipe: true, indentation: '' },
  };
}

/**
 * The text of a cell as it is typed: a pipe is a pipe and a line break is
 * a line break. The source writes them "\|" and "<br>".
 */
export function cellText(source: string): string {
  return source
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\(.)/gs, (pair, next: string) => (next === '|' ? '|' : pair));
}

/** The source of a cell that shows the typed text. */
export function cellSource(text: string): string {
  return text
    .trim()
    .replace(/\\.|\|/gs, (found) => (found === '|' ? '\\|' : found))
    .replace(/\r?\n/g, '<br>');
}

/** A change of a table, with the cell the cursor belongs in afterwards. */
export interface Changed {
  readonly table: Table;
  readonly row: number;
  readonly column: number;
}

function withRows(table: Table, rows: readonly (readonly string[])[]): Table {
  return { ...table, rows };
}

function swapped<Item>(items: readonly Item[], first: number, second: number): Item[] {
  const result = [...items];
  const [one, other] = [result[first], result[second]];
  if (one !== undefined && other !== undefined) {
    result[first] = other;
    result[second] = one;
  }
  return result;
}

export function setCell(table: Table, row: number, column: number, source: string): Table {
  return withRows(
    table,
    table.rows.map((cells, index) =>
      index === row ? cells.map((cell, at) => (at === column ? source : cell)) : cells,
    ),
  );
}

/** Adds an empty row before the row with the index; nothing goes above the header. */
export function insertRow(table: Table, index: number, column: number): Changed {
  const at = Math.min(Math.max(index, 1), table.rows.length);
  const rows = [...table.rows];
  rows.splice(
    at,
    0,
    table.alignments.map(() => ''),
  );
  return { table: withRows(table, rows), row: at, column };
}

/** Null for the header, which a table cannot be without. */
export function deleteRow(table: Table, row: number, column: number): Changed | null {
  if (row < 1 || row >= table.rows.length) {
    return null;
  }
  const rows = table.rows.filter((_, index) => index !== row);
  return { table: withRows(table, rows), row: Math.min(row, rows.length - 1), column };
}

/** Null where the row cannot go: the header stays, and nothing passes it. */
export function moveRow(table: Table, row: number, column: number, by: -1 | 1): Changed | null {
  const target = row + by;
  if (row < 1 || target < 1 || target >= table.rows.length) {
    return null;
  }
  return { table: withRows(table, swapped(table.rows, row, target)), row: target, column };
}

export function insertColumn(table: Table, index: number, row: number): Changed {
  const at = Math.min(Math.max(index, 0), table.alignments.length);
  const alignments = [...table.alignments];
  alignments.splice(at, 0, 'none');
  const rows = table.rows.map((cells) => {
    const next = [...cells];
    next.splice(at, 0, '');
    return next;
  });
  return { table: { ...table, rows, alignments }, row, column: at };
}

/** Null for the last column, which a table cannot be without. */
export function deleteColumn(table: Table, row: number, column: number): Changed | null {
  if (table.alignments.length < 2 || column < 0 || column >= table.alignments.length) {
    return null;
  }
  const keep = (_: unknown, index: number): boolean => index !== column;
  const alignments = table.alignments.filter(keep);
  return {
    table: { ...table, rows: table.rows.map((cells) => cells.filter(keep)), alignments },
    row,
    column: Math.min(column, alignments.length - 1),
  };
}

export function moveColumn(table: Table, row: number, column: number, by: -1 | 1): Changed | null {
  const target = column + by;
  if (column < 0 || target < 0 || Math.max(column, target) >= table.alignments.length) {
    return null;
  }
  return {
    table: {
      ...table,
      rows: table.rows.map((cells) => swapped(cells, column, target)),
      alignments: swapped(table.alignments, column, target),
    },
    row,
    column: target,
  };
}

/** Aligns a column; the alignment it already has is taken away again. */
export function alignColumn(table: Table, column: number, alignment: Alignment): Table {
  return {
    ...table,
    alignments: table.alignments.map((current, index) =>
      index !== column ? current : current === alignment ? 'none' : alignment,
    ),
  };
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Sorts the rows below the header by a column, numbers by their value.
 * Rows that are already in that order are put into the opposite one.
 */
export function sortByColumn(table: Table, row: number, column: number): Changed {
  const [header = [], ...body] = table.rows;
  const compare = (first: readonly string[], second: readonly string[]): number =>
    order.compare(cellText(first[column] ?? ''), cellText(second[column] ?? ''));
  const ascending = body.every((cells, index) => {
    const next = body[index + 1];
    return next === undefined || compare(cells, next) <= 0;
  });
  const sorted = [...body].sort(ascending ? (first, second) => compare(second, first) : compare);
  const current = table.rows[row];
  return {
    table: withRows(table, [header, ...sorted]),
    row: row === 0 || current === undefined ? row : sorted.indexOf(current) + 1,
    column,
  };
}

/**
 * Puts a block of cells into the table, its first cell at the given one.
 * The table grows by the rows and columns the block needs.
 */
export function fillCells(
  table: Table,
  row: number,
  column: number,
  cells: readonly (readonly string[])[],
): Changed {
  const rowCount = Math.max(table.rows.length, row + cells.length);
  const columnCount = Math.max(
    table.alignments.length,
    column + Math.max(0, ...cells.map((line) => line.length)),
  );
  const rows = Array.from({ length: rowCount }, (_, rowIndex) =>
    Array.from(
      { length: columnCount },
      (__, columnIndex) =>
        cells[rowIndex - row]?.[columnIndex - column] ?? table.rows[rowIndex]?.[columnIndex] ?? '',
    ),
  );
  const alignments = Array.from(
    { length: columnCount },
    (_, index) => table.alignments[index] ?? 'none',
  );
  return { table: { ...table, rows, alignments }, row, column };
}
