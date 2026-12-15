import type { Locator, Page } from '@playwright/test';
import { editorText, expect, needsModules, show, test } from '../support/aun';

const before = '# Fruit\n\nText with a | pipe before the table.  \n\n';
const after = '\n\nText after it.\n\n|x|y|\n|-|-|\n|untouched|table|\n';
const fruit = [
  '| Name | Count | Note |',
  '|:--|--:|---|',
  '| apple | 10 | *red* and `sweet` |',
  '| banana | 2 | a \\| b |',
].join('\n');
const sample = before + fruit + after;

/** The document with the table of the sample replaced. */
const withTable = (...lines: string[]): string => before + lines.join('\n') + after;

const table = (page: Page): Locator => page.locator('.aun-table').first();
const cell = (page: Page, text: string): Locator =>
  table(page).locator('th, td', { hasText: text }).first();
const field = (page: Page): Locator => table(page).locator('textarea');

async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}

async function runFromPalette(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+Shift+p');
  await page.locator('.aun-palette-input').fill(title);
  await expect(page.locator('.aun-palette-item').first()).toContainText(title);
  await page.keyboard.press('Enter');
}

test('types into a cell and writes the table back padded, with nothing else touched', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await expect(cell(page, 'red and sweet').locator('em')).toHaveText('red');

  await cell(page, 'apple').click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('apple');
  await page.keyboard.type(' pie | tart');
  const changed = withTable(
    '| Name              | Count | Note              |',
    '| :---------------- | ----: | ----------------- |',
    '| apple pie \\| tart |    10 | *red* and `sweet` |',
    '| banana            |     2 | a \\| b            |',
  );
  expect(await editorText(page)).toBe(changed);
  await expect.poll(() => document.read()).toBe(changed);
  // No source and no pipe shows up while the table is edited.
  await expect(page.locator('.cm-line.aun-table-source')).toHaveCount(0);

  // The cell that is typed in shows its Markdown, the others what it makes.
  await cell(page, 'red and sweet').click();
  await expect(field(page)).toHaveValue('*red* and `sweet`');
  await expect(cell(page, 'apple pie | tart')).toBeVisible();
  await page.keyboard.type(' **now**');
  await cell(page, 'banana').click();
  await expect(field(page)).toHaveValue('banana');
  await expect(table(page).locator('td strong')).toHaveText('now');

  // An escaped pipe is typed and shown as a plain one.
  await cell(page, 'a | b').click();
  await expect(field(page)).toHaveValue('a | b');
});

test('moves between the cells with the keyboard', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await cell(page, 'Name').click();
  await expect(field(page)).toHaveValue('Name');

  await page.keyboard.press('Tab');
  await expect(field(page)).toHaveValue('Count');
  await page.keyboard.press('Shift+Tab');
  await expect(field(page)).toHaveValue('Name');
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveValue('apple');
  await page.keyboard.press('ArrowDown');
  await expect(field(page)).toHaveValue('banana');
  await page.keyboard.press('ArrowUp');
  await expect(field(page)).toHaveValue('apple');

  // The arrows only leave a cell at the edge of its text.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await expect(field(page)).toHaveValue('apple');
  await page.keyboard.press('ArrowRight');
  await expect(field(page)).toHaveValue('10');
  await page.keyboard.press('ArrowLeft');
  await expect(field(page)).toHaveValue('apple');

  // Shift-Enter breaks the line inside the cell.
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('green');
  await expect(field(page)).toHaveValue('apple\ngreen');
  expect(await editorText(page)).toContain('| apple<br>green |');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'apple').locator('br')).toHaveCount(1);

  // Tab in the last cell adds a row.
  await cell(page, 'a | b').click();
  await page.keyboard.press('Tab');
  await expect(table(page).locator('tbody tr')).toHaveCount(3);
  await expect(field(page)).toHaveValue('');
  await page.keyboard.type('cherry');
  expect(await editorText(page)).toContain('\n| cherry         |       |                   |\n');

  // Escape gives the keyboard back to the document, with the cursor at the table.
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(table(page)).toHaveClass(/aun-block-selected/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('!');
  expect(await editorText(page)).toContain('!Text after it.');
});

test('changes rows and columns from the toolbar, the menu of a cell and the keyboard', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const toolbar = table(page).getByRole('toolbar');
  const menu = page.getByRole('menu');
  const rows = (): Promise<string[]> =>
    table(page)
      .locator('tr')
      .evaluateAll((all) =>
        all.map((row) =>
          [...row.querySelectorAll('th, td')]
            .map((found) => found.querySelector('textarea')?.value ?? found.textContent)
            .join(','),
        ),
      );

  await cell(page, 'banana').click();
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole('button', { name: 'Row' }).click();
  await menu.getByRole('menuitem', { name: 'Insert row above' }).click();
  await expect(menu).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('cherry');
  expect(await rows()).toEqual([
    'Name,Count,Note',
    'apple,10,red and sweet',
    'cherry,,',
    'banana,2,a | b',
  ]);

  // The keys of the menu work while the keyboard is in a cell.
  await page.keyboard.press('Alt+Shift+ArrowUp');
  expect((await rows())[1]).toBe('cherry,,');
  await expect(field(page)).toHaveValue('cherry');
  await page.keyboard.press('Alt+Shift+ArrowRight');
  expect(await rows()).toEqual([
    'Count,Name,Note',
    ',cherry,',
    '10,apple,red and sweet',
    '2,banana,a | b',
  ]);
  // The alignment went with its column.
  expect(await editorText(page)).toContain('| ----: | :----- | ');
  await page.keyboard.press('Alt+Shift+Enter');
  await page.keyboard.type('date');
  await page.keyboard.press('Alt+Shift+Backspace');
  expect((await rows()).join(';')).not.toContain('date');

  // The menu of a cell has everything.
  await cell(page, '10').click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveCount(14);
  await menu.getByRole('menuitem', { name: 'Sort by this column' }).click();
  expect((await rows()).map((row) => row.split(',')[0])).toEqual(['Count', '', '2', '10']);
  await toolbar.getByRole('button', { name: 'Column' }).click();
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitem', { name: 'Delete column' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(field(page)).toBeFocused();

  await toolbar.getByRole('button', { name: 'Column' }).click();
  await menu.getByRole('menuitem', { name: 'Centre' }).click();
  expect(await editorText(page)).toContain('| :---: | :----- | ');
  await expect(table(page).locator('td:has(textarea)')).toHaveCSS('text-align', 'center');
  await expect(field(page)).toHaveCSS('text-align', 'center');
  await page.keyboard.press('Alt+Shift+Period');
  await page.keyboard.type('new');
  expect((await rows())[0]).toBe('Count,,Name,Note');
  await toolbar.getByRole('button', { name: 'Column' }).click();
  await menu.getByRole('menuitem', { name: 'Delete column' }).click();
  await runFromPalette(page, 'Table: delete the row');
  expect(await rows()).toEqual(['Count,Name,Note', ',cherry,', '2,banana,a | b']);

  // The header stays.
  await cell(page, 'Count').click();
  await page.keyboard.press('Alt+Shift+Backspace');
  await expect(page.locator('.aun-notification')).toContainText('header row');
  const text = await editorText(page);
  expect(text.startsWith(before)).toBe(true);
  expect(text.endsWith(after)).toBe(true);
  await expect.poll(() => document.read()).toBe(text);
});

test('fills the cells from pasted rows and grows by them', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await cell(page, 'banana').click();
  await paste(page, 'kiwi\t7\tgreen\tnew column\nplum\t3\t"a | pipe"\t\n');
  expect(await editorText(page)).toBe(
    withTable(
      '| Name  | Count | Note              |            |',
      '| :---- | ----: | ----------------- | ---------- |',
      '| apple |    10 | *red* and `sweet` |            |',
      '| kiwi  |     7 | green             | new column |',
      '| plum  |     3 | a \\| pipe         |            |',
    ),
  );
  await expect(field(page)).toHaveValue('kiwi');

  // Comma-separated lines fill cells as well; one line of text is just text.
  await cell(page, 'apple').click();
  await paste(page, 'fig,1\npear,2\n');
  await expect(cell(page, 'pear')).toBeVisible();
  await expect(table(page).locator('tbody tr')).toHaveCount(3);
  expect(await editorText(page)).toContain('| fig  |     1 | *red* and `sweet` |');
});

test('undoes and redoes a change of a table like any other', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await cell(page, 'banana').click();
  await page.keyboard.type('s');
  expect(await editorText(page)).toContain('| bananas |');
  await page.keyboard.press('Alt+Shift+Enter');
  await expect(table(page).locator('tbody tr')).toHaveCount(3);

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(table(page).locator('tbody tr')).toHaveCount(2);
  expect(await editorText(page)).toBe(sample);
  // The table is still shown as a table.
  await expect(page.locator('.cm-line.aun-table-source')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+Shift+z');
  expect(await editorText(page)).toContain('| bananas |');
  await expect(page.locator('.cm-line.aun-table-source')).toHaveCount(0);
});

test('shows the source of a table only when asked to', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const source = page.locator('.cm-line.aun-table-source');

  await cell(page, 'apple').click();
  await expect(source).toHaveCount(0);
  await table(page).getByRole('button', { name: 'Source' }).click();
  await expect(source).toHaveCount(4);
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(source).toHaveCount(0);

  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveValue('Name');
  await runFromPalette(page, 'Show the source of the table at the cursor');
  await expect(source).toHaveCount(4);
});

test('lets a table use the width of the window or fits it to the text', async ({
  page,
  workspace,
}) => {
  const wide = (columns: number): string =>
    [
      `| ${Array.from({ length: columns }, (_, index) => `Column number ${index + 1}`).join(' | ')} |`,
      `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`,
      `| ${Array.from({ length: columns }, (_, index) => `value ${index + 1} of the row`).join(' | ')} |`,
    ].join('\n');
  const opened = await workspace.open(
    'note.md',
    `Text.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n${wide(5)}\n\n${wide(14)}\n\nEnd.\n`,
  );
  await page.setViewportSize({ width: 1400, height: 800 });
  await show(page, opened);
  const tables = page.locator('.aun-table');
  await expect(tables).toHaveCount(3);
  const text = await page.locator('.cm-line', { hasText: 'Text.' }).boundingBox();
  const box = async (index: number) => {
    const found = await tables.nth(index).locator('table').boundingBox();
    const scroller = await tables.nth(index).locator('.aun-table-scroller').boundingBox();
    const room = await tables
      .nth(index)
      .locator('.aun-table-scroller')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    if (found === null || scroller === null || text === null) {
      throw new Error('the table is not on the page');
    }
    return { table: found, scroller, room };
  };

  // A table starts where the text does while it has the room for that.
  const small = await box(0);
  expect(Math.round(small.table.x)).toBe(Math.round((text?.x ?? 0) + 32));
  const medium = await box(1);
  expect(Math.round(medium.table.x)).toBe(Math.round(small.table.x));
  expect(medium.table.x + medium.table.width).toBeGreaterThan((text?.x ?? 0) + (text?.width ?? 0));
  expect(medium.room).toBe(0);

  // A table that needs more reaches from margin to margin and scrolls inside its block.
  const large = await box(2);
  expect(Math.round(large.scroller.x)).toBe(24);
  expect(Math.round(large.scroller.x + large.scroller.width)).toBe(1400 - 24);
  expect(large.room).toBeGreaterThan(100);
  const columnWidth = await tables.nth(2).locator('th').first().boundingBox();
  expect(columnWidth?.width).toBeGreaterThan(140);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1400);

  // "Fit" keeps one table as wide as the text; it scrolls sideways from there on.
  await tables.nth(1).locator('td').first().click();
  const toggle = tables.nth(1).locator('[data-role="table-width"]');
  await expect(toggle).toHaveText('Fit');
  await toggle.click();
  await expect(toggle).toHaveText('Expand');
  const fitted = await box(1);
  expect(fitted.scroller.x + fitted.scroller.width).toBeLessThanOrEqual(
    (text?.x ?? 0) + (text?.width ?? 0),
  );
  expect(fitted.room).toBeGreaterThan(100);
  expect((await box(2)).room).toBe(large.room);
  // The choice stays with the table while it is edited.
  await page.keyboard.type('x');
  await expect(toggle).toHaveText('Expand');
  await runFromPalette(page, 'Let the table at the cursor use the width of the window');
  await expect(toggle).toHaveText('Fit');
});

test('fits tables to the text by default when the configuration says so', async ({
  page,
  workspace,
}) => {
  await workspace.configure('[modules.table-editing]\nfull_width = false\n');
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await cell(page, 'apple').click();
  await expect(table(page).locator('[data-role="table-width"]')).toHaveText('Expand');
  await expect(table(page)).not.toHaveClass(/aun-table-expanded/);
});

test('inserts a table of a chosen size and starts in its first cell', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', 'First line.\nSecond line.\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'First line.' }).click();
  await runFromPalette(page, 'Insert a table');
  const dialog = page.getByRole('dialog', { name: 'Insert a table' });
  await expect(dialog.getByLabel('Rows below the header')).toBeFocused();
  await dialog.getByLabel('Rows below the header').fill('2');
  await dialog.getByLabel('Columns').fill('2');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);

  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Key');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Value');
  expect(await editorText(page)).toBe(
    [
      'First line.',
      '',
      '| Key | Value |',
      '| --- | ----- |',
      '|     |       |',
      '|     |       |',
      '',
      'Second line.',
      '',
    ].join('\n'),
  );
});

test('leaves a table alone in reading mode', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await page.keyboard.press('Alt+r');
  await cell(page, 'apple').click();
  await expect(field(page)).toHaveCount(0);
  await expect(table(page)).toHaveClass(/aun-block-selected/);
  await expect(table(page).getByRole('button', { name: 'Row' })).toBeHidden();
  expect(await editorText(page)).toBe(sample);
});

test('moves through the cells with the keys of Vim and types after i or a', async ({
  page,
  workspace,
}) => {
  needsModules('vim-mode');
  await workspace.configure('[modules.vim-mode]\nactive = true\n');
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const standing = table(page).locator('.aun-table-cell-selected');
  await expect(page.locator('[data-role="vim-mode"]')).toHaveText('NORMAL');

  await page.locator('.cm-line', { hasText: 'Text with a' }).click();
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(table(page)).toHaveClass(/aun-block-selected/);
  await page.keyboard.press('Enter');
  await expect(standing).toHaveText('Name');
  await expect(standing).toBeFocused();
  await expect(page.locator('.cm-vimCursorLayer')).toBeHidden();
  await page.keyboard.press('j');
  await page.keyboard.press('l');
  await expect(standing).toHaveText('10');
  await page.keyboard.press('k');
  await page.keyboard.press('h');
  await expect(standing).toHaveText('Name');
  // Nothing is typed into a cell that is only stood on.
  await page.keyboard.type('xyz');
  expect(await editorText(page)).toBe(sample);

  await page.keyboard.press('j');
  await page.keyboard.press('a');
  await expect(field(page)).toHaveValue('apple');
  await page.keyboard.type('s');
  await page.keyboard.press('Escape');
  await expect(standing).toHaveText('apples');
  await page.keyboard.press('i');
  await page.keyboard.type('2 ');
  await expect(field(page)).toHaveValue('2 apples');
  await page.keyboard.press('Escape');
  await page.keyboard.press('u');
  await expect(standing).toHaveText('apple');

  // A click stands on a cell as well; Escape goes back to the document.
  await cell(page, 'banana').click();
  await expect(standing).toHaveText('banana');
  await page.keyboard.press('Escape');
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(table(page)).toHaveClass(/aun-block-selected/);
  await page.keyboard.press('j');
  await expect(table(page)).not.toHaveClass(/aun-block-selected/);
});
