import { describe, expect, it } from 'vitest';
import { cellsFromText } from '../src/modules/table-editing/clipboard';
import {
  alignColumn,
  cellSource,
  cellText,
  deleteColumn,
  deleteRow,
  displayWidth,
  newTable,
  fillCells,
  formatTable,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  parseTable,
  setCell,
  sortByColumn,
  type Table,
} from '../src/modules/table-editing/table';

function read(source: string): Table {
  const table = parseTable(source);
  if (table === null) {
    throw new Error(`not a table: ${source}`);
  }
  return table;
}

const fruit = [
  '| Name   | Count | Note |',
  '| :----- | ----: | :--: |',
  '| apple  |    10 | red  |',
  '| banana |     2 |      |',
].join('\n');

describe('parseTable', () => {
  it('reads the cells, the alignments and the style', () => {
    const table = read(fruit);
    expect(table.rows).toEqual([
      ['Name', 'Count', 'Note'],
      ['apple', '10', 'red'],
      ['banana', '2', ''],
    ]);
    expect(table.alignments).toEqual(['left', 'right', 'centre']);
    expect(table.style).toEqual({ leadingPipe: true, trailingPipe: true, indentation: '' });
  });

  it('reads a table without pipes at the edges', () => {
    const table = read('a | b\n--- | ---\n1 | 2');
    expect(table.rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(table.style).toMatchObject({ leadingPipe: false, trailingPipe: false });
  });

  it('keeps an escaped pipe inside its cell', () => {
    expect(read('| a \\| b | c |\n| --- | --- |').rows[0]).toEqual(['a \\| b', 'c']);
    // A backslash that is escaped itself escapes nothing.
    expect(read('| a \\\\| b |\n| --- | --- |').rows[0]).toEqual(['a \\\\', 'b']);
  });

  it('gives every row a cell for every column', () => {
    const table = read('| a | b |\n| --- | --- |\n| 1 |\n| 1 | 2 | 3 |');
    expect(table.rows).toEqual([
      ['a', 'b', ''],
      ['1', '', ''],
      ['1', '2', '3'],
    ]);
    expect(table.alignments).toEqual(['none', 'none', 'none']);
  });

  it('remembers the indentation of the lines after the first', () => {
    expect(read('| a |\n  | - |\n  | 1 |').style.indentation).toBe('  ');
  });

  it('leaves what it cannot write back alone', () => {
    expect(parseTable('| a |')).toBeNull();
    expect(parseTable('| a | b |\n| --- |')).toBeNull();
    expect(parseTable('| a |\n| === |')).toBeNull();
    expect(parseTable('| a |\n> | - |\n> | 1 |')).toBeNull();
  });
});

describe('formatTable', () => {
  it('writes a table that is already padded exactly as it was', () => {
    expect(formatTable(read(fruit))).toBe(fruit);
  });

  it('pads the columns and keeps the colons of the alignment', () => {
    expect(formatTable(read('|Name|Count|Note|\n|:-|-:|:-:|\n|apple|10|red|\n|banana|2||'))).toBe(
      fruit,
    );
  });

  it('keeps a table without pipes at the edges that way', () => {
    expect(formatTable(read('a|b\n-|-\nlonger|2'))).toBe(
      ['a      | b', '------ | ---', 'longer | 2'].join('\n'),
    );
  });

  it('keeps one of the two pipes where only one was there', () => {
    expect(formatTable(read('| a | b\n| - | -\n| 1 | 2'))).toBe(
      ['| a   | b', '| --- | ---', '| 1   | 2'].join('\n'),
    );
    expect(formatTable(read('a | b |\n- | - |\n1 | 2 |'))).toBe(
      ['a   | b   |', '--- | --- |', '1   | 2   |'].join('\n'),
    );
  });

  it('adds the pipes at the edges an empty cell needs', () => {
    const table = setCell(read('a | b\n--- | ---\n1 | 2'), 1, 0, '');
    expect(formatTable(table)).toBe(['| a   | b', '| --- | ---', '|     | 2'].join('\n'));
    const emptyAtTheEnd = setCell(read('a | b\n--- | ---\n1 | 2'), 1, 1, '');
    expect(formatTable(emptyAtTheEnd)).toBe(
      ['a   | b   |', '--- | --- |', '1   |     |'].join('\n'),
    );
    expect(read(formatTable(table)).rows).toEqual(table.rows);
  });

  it('pads by the width a character takes, not by its length', () => {
    expect(formatTable(read('| 名前 | n |\n| - | - |\n| 日本語の | é |\n| 👍 ok | x |'))).toBe(
      ['| 名前     | n   |', '| -------- | --- |', '| 日本語の | é   |', '| 👍 ok    | x   |'].join(
        '\n',
      ),
    );
  });

  it('keeps the indentation of a table inside a list', () => {
    expect(formatTable(read('| a |\n  | - |\n  | 1 |'))).toBe('| a   |\n  | --- |\n  | 1   |');
  });

  it('writes a new table with named columns', () => {
    expect(formatTable(newTable(2, 2))).toBe(
      ['| Column 1 | Column 2 |', '| -------- | -------- |', '|          |          |'].join('\n'),
    );
  });
});

describe('displayWidth', () => {
  it('counts two columns for ideographs and emoji and none for combining marks', () => {
    expect(displayWidth('abc')).toBe(3);
    expect(displayWidth('日本')).toBe(4);
    expect(displayWidth('한글')).toBe(4);
    expect(displayWidth('👍')).toBe(2);
    expect(displayWidth('👨‍👩‍👧')).toBe(2);
    expect(displayWidth('e\u0301')).toBe(1);
    expect(displayWidth('é')).toBe(1);
    expect(displayWidth('')).toBe(0);
  });
});

describe('the text of a cell', () => {
  it('is typed with plain pipes and line breaks', () => {
    expect(cellText('a \\| b<br>c<br/>d')).toBe('a | b\nc\nd');
    expect(cellSource('a | b\nc')).toBe('a \\| b<br>c');
  });

  it('does not escape a pipe twice', () => {
    expect(cellSource('a \\| b')).toBe('a \\| b');
    expect(cellSource('a \\\\| b')).toBe('a \\\\\\| b');
  });

  it('survives the way to the source and back', () => {
    for (const text of [
      'plain',
      'a | b',
      '| at the edges |',
      'code `x | y`',
      'two\nlines',
      'c:\\dir',
    ]) {
      expect(cellText(cellSource(text))).toBe(text);
    }
    expect(cellSource('  trimmed  ')).toBe('trimmed');
  });
});

describe('changes of rows and columns', () => {
  const table = read(fruit);

  it('inserts a row and puts the cursor into it', () => {
    const changed = insertRow(table, 1, 2);
    expect(changed.table.rows[1]).toEqual(['', '', '']);
    expect(changed).toMatchObject({ row: 1, column: 2 });
    // Nothing goes above the header.
    expect(insertRow(table, 0, 0).row).toBe(1);
    expect(insertRow(table, 9, 0).row).toBe(3);
  });

  it('deletes a row, but never the header', () => {
    expect(deleteRow(table, 1, 0)?.table.rows).toEqual([table.rows[0], table.rows[2]]);
    expect(deleteRow(table, 2, 0)).toMatchObject({ row: 1 });
    expect(deleteRow(table, 0, 0)).toBeNull();
  });

  it('moves a row below the header', () => {
    expect(moveRow(table, 1, 0, 1)?.table.rows).toEqual([
      table.rows[0],
      table.rows[2],
      table.rows[1],
    ]);
    expect(moveRow(table, 1, 0, 1)).toMatchObject({ row: 2 });
    expect(moveRow(table, 1, 0, -1)).toBeNull();
    expect(moveRow(table, 2, 0, 1)).toBeNull();
  });

  it('inserts a column without an alignment', () => {
    const changed = insertColumn(table, 1, 2);
    expect(changed.table.rows[1]).toEqual(['apple', '', '10', 'red']);
    expect(changed.table.alignments).toEqual(['left', 'none', 'right', 'centre']);
    expect(changed).toMatchObject({ row: 2, column: 1 });
  });

  it('deletes a column with its alignment, but never the last one', () => {
    const changed = deleteColumn(table, 0, 2);
    expect(changed?.table.rows[0]).toEqual(['Name', 'Count']);
    expect(changed?.table.alignments).toEqual(['left', 'right']);
    expect(changed).toMatchObject({ column: 1 });
    expect(deleteColumn(read('| a |\n| - |'), 0, 0)).toBeNull();
  });

  it('moves a column with its alignment', () => {
    const changed = moveColumn(table, 0, 0, 1);
    expect(changed?.table.rows[1]).toEqual(['10', 'apple', 'red']);
    expect(changed?.table.alignments).toEqual(['right', 'left', 'centre']);
    expect(changed).toMatchObject({ column: 1 });
    expect(moveColumn(table, 0, 0, -1)).toBeNull();
    expect(moveColumn(table, 0, 2, 1)).toBeNull();
  });

  it('aligns a column, and takes the same alignment away again', () => {
    expect(alignColumn(table, 2, 'left').alignments).toEqual(['left', 'right', 'left']);
    expect(alignColumn(table, 0, 'left').alignments).toEqual(['none', 'right', 'centre']);
  });

  it('sorts numbers by their value, and the other way round the second time', () => {
    const numbers = read('| n |\n| - |\n| 10 |\n| 9 |\n| 100 |');
    const ascending = sortByColumn(numbers, 1, 0);
    expect(ascending.table.rows.map(([cell]) => cell)).toEqual(['n', '9', '10', '100']);
    // The cursor stays with its row.
    expect(ascending.row).toBe(2);
    const descending = sortByColumn(ascending.table, 2, 0);
    expect(descending.table.rows.map(([cell]) => cell)).toEqual(['n', '100', '10', '9']);
  });

  it('fills cells from a block and grows by what the block needs', () => {
    const changed = fillCells(table, 2, 2, [
      ['x', 'y'],
      ['z', 'w'],
    ]);
    expect(changed.table.rows).toEqual([
      ['Name', 'Count', 'Note', ''],
      ['apple', '10', 'red', ''],
      ['banana', '2', 'x', 'y'],
      ['', '', 'z', 'w'],
    ]);
    expect(changed.table.alignments).toEqual(['left', 'right', 'centre', 'none']);
  });
});

describe('a change of a table inside a document', () => {
  const before = '# Title\n\nText with a | pipe and trailing spaces  \n\n';
  const after =
    '\n\n| another | table |\n|---|---|\n| stays | as it is |\n\nEnd without a line feed';

  it('leaves every byte outside the table as it was', () => {
    const sources = [
      fruit,
      'a | b\n--- | ---\n1 | 2',
      '|x|y|\n|-|:-:|\n|1|2|\n|3|4|',
      '| 名前 | n |\n| - | - |\n| 日本語 | 1 |',
    ];
    const changes: ((table: Table) => Table)[] = [
      (table) => setCell(table, 1, 0, cellSource('changed | here')),
      (table) => insertRow(table, 1, 0).table,
      (table) => insertColumn(table, 1, 0).table,
      (table) => moveColumn(table, 0, 0, 1)?.table ?? table,
      (table) => sortByColumn(table, 0, 0).table,
      (table) => alignColumn(table, 0, 'centre'),
      (table) => fillCells(table, 1, 1, [['p', 'q', 'r']]).table,
    ];
    for (const source of sources) {
      for (const change of changes) {
        const document = before + source + after;
        const written = formatTable(change(read(source)));
        const changed =
          document.slice(0, before.length) +
          written +
          document.slice(before.length + source.length);
        expect(changed.startsWith(before)).toBe(true);
        expect(changed.endsWith(after)).toBe(true);
        expect(changed.slice(before.length, changed.length - after.length)).toBe(written);
        // What was written is read back as the same table.
        expect(read(written).rows).toEqual(change(read(source)).rows);
      }
    }
  });
});

describe('cellsFromText', () => {
  it('reads what a spreadsheet copies', () => {
    expect(cellsFromText('a\tb\nc\td\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(cellsFromText('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('reads comma-separated lines', () => {
    expect(cellsFromText('a,b\n"c, d","say ""hi"""')).toEqual([
      ['a', 'b'],
      ['c, d', 'say "hi"'],
    ]);
  });

  it('keeps a line break inside quotes in its cell', () => {
    expect(cellsFromText('"two\nlines"\tb')).toEqual([['two\nlines', 'b']]);
  });

  it('takes text of one cell as text', () => {
    expect(cellsFromText('just a sentence, with a comma')).toBeNull();
    expect(cellsFromText('word\n')).toBeNull();
  });
});
