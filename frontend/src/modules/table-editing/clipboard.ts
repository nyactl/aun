/**
 * Reads the text of the clipboard as rows of cells, the way a spreadsheet
 * copies them: one row per line, the cells separated by tabs, or by commas
 * where there is no tab. A cell in double quotes may hold the separator, a
 * line break, and a double quote written twice.
 *
 * Null for text that is one cell, which is pasted as text.
 */
export function cellsFromText(text: string): string[][] | null {
  const content = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!content.includes('\t') && !content.includes('\n')) {
    return null;
  }
  const separator = content.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < content.length; index += 1) {
    const character = content.charAt(index);
    if (quoted) {
      if (character !== '"') {
        cell += character;
      } else if (content[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = false;
      }
    } else if (character === '"' && cell === '') {
      quoted = true;
    } else if (character === separator) {
      row.push(cell);
      cell = '';
    } else if (character === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += character;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}
