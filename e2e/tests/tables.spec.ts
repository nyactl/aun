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

test('keeps the toolbar of a narrow table on one line', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', '# Small\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
  await show(page, document);
  await cell(page, '1').click();
  const buttons = table(page).locator('.aun-table-toolbar button');
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    expect((await button.boundingBox())?.height).toBeLessThanOrEqual(24);
  }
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

  // Enter in the last row goes on to the line after the table.
  await cell(page, 'banana').click();
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveCount(0);
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(table(page).locator('tbody tr')).toHaveCount(2);
  await page.keyboard.type('after the table');
  expect(await editorText(page)).toContain(
    '| a \\| b            |\nafter the table\nText after it.',
  );
  await page.keyboard.press('ControlOrMeta+z');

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
  await page.keyboard.press('Alt+Shift+b');
  await page.keyboard.type('date');
  expect((await rows())[2]).toBe(',date,');
  await page.keyboard.press('Alt+Shift+Enter');
  await page.keyboard.type('elder');
  expect((await rows()).slice(1, 4)).toEqual([',cherry,', ',elder,', ',date,']);
  await page.keyboard.press('Alt+Shift+Backspace');
  await page.keyboard.press('Alt+Shift+Backspace');
  expect((await rows()).join(';')).not.toMatch(/date|elder/);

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

  // In a table the keys of the column win over those the page has for the same keys.
  await page.keyboard.press('Alt+Shift+c');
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
  await page.keyboard.press('Alt+Shift+b');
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

for (const width of [1400, 800]) {
  test(`centres tables on the text and lets them grow to both sides at ${width} pixels`, async ({
    page,
    workspace,
  }) => {
    const wide = (columns: number): string =>
      [
        `| ${Array.from({ length: columns }, (_, index) => `Column number ${index + 1}`).join(' | ')} |`,
        `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`,
        `| ${Array.from({ length: columns }, (_, index) => `value ${index + 1} of the row`).join(' | ')} |`,
      ].join('\n');
    const medium = width === 1400 ? 5 : 4;
    const opened = await workspace.open(
      'note.md',
      [
        'A line of text that is long enough to fill the whole width of the column, and then some more of it.',
        '| a | b |\n| - | - |\n| 1 | 2 |',
        wide(medium),
        wide(14),
        '```mermaid\nflowchart LR\n  One --> Two\n```',
        '$$\nx^2\n$$',
        'End.\n',
      ].join('\n\n'),
    );
    await page.setViewportSize({ width, height: 800 });
    await show(page, opened);
    const tables = page.locator('.aun-table');
    await expect(tables).toHaveCount(3);
    const sides = async (found: Locator): Promise<{ left: number; right: number }> => {
      const box = await found.boundingBox();
      if (box === null) {
        throw new Error('the element is not on the page');
      }
      return { left: box.x, right: box.x + box.width };
    };
    const column = await sides(page.locator('.cm-content'));
    const centre = (column.left + column.right) / 2;
    /** How far the middle of an element is from the middle of the column. */
    const offCentre = async (found: Locator): Promise<number> => {
      const { left, right } = await sides(found);
      return Math.abs(centre - left - (right - centre));
    };
    const scroller = (index: number): Locator => tables.nth(index).locator('.aun-table-scroller');
    const hidden = (index: number): Promise<number> =>
      scroller(index).evaluate((element) => element.scrollWidth - element.clientWidth);

    // A narrow table stands in the middle of the column.
    expect(await offCentre(tables.nth(0).locator('table'))).toBeLessThanOrEqual(1);
    const small = await sides(tables.nth(0).locator('table'));
    expect(small.left).toBeGreaterThan(column.left + 100);

    // A table wider than the column grows by the same amount to both sides.
    // Fonts differ between systems, so at the narrow width it may already need the whole window.
    const margin = 24;
    const grown = await sides(tables.nth(1).locator('table'));
    expect(grown.left).toBeLessThan(column.left);
    expect(grown.right).toBeGreaterThan(column.right);
    if ((await hidden(1)) === 0) {
      expect(await offCentre(tables.nth(1).locator('table'))).toBeLessThanOrEqual(1);
    } else {
      expect(width).toBe(800);
      const overflowing = await sides(scroller(1));
      expect(Math.round(overflowing.left)).toBe(margin);
      expect(Math.round(overflowing.right)).toBe(width - margin);
    }
    if (width === 1400) {
      expect(await hidden(1)).toBe(0);
    }

    // A table that needs more reaches from margin to margin and scrolls from its left edge.
    const large = await sides(scroller(2));
    expect(Math.round(large.left)).toBe(margin);
    expect(Math.round(large.right)).toBe(width - margin);
    expect(await offCentre(scroller(2))).toBeLessThanOrEqual(1);
    expect(await hidden(2)).toBeGreaterThan(100);
    expect(await scroller(2).evaluate((element) => element.scrollLeft)).toBe(0);
    expect((await sides(tables.nth(2).locator('table'))).left).toBeCloseTo(large.left, 0);
    const first = await sides(tables.nth(2).locator('th').first());
    expect(first.right - first.left).toBeGreaterThan(140);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    // Diagrams and formulas are centred the same way.
    const diagram = page.locator('.aun-rendered-block[data-language="mermaid"] svg');
    await expect(diagram).toBeVisible();
    expect(await offCentre(diagram)).toBeLessThanOrEqual(1);
    expect(
      await offCentre(page.locator('.aun-rendered-block .katex-html').first()),
    ).toBeLessThanOrEqual(1);

    // The buttons above a table start where the table does.
    for (const index of [0, 1, 2]) {
      await tables.nth(index).locator('td').first().click();
      const toolbar = await sides(tables.nth(index).getByRole('toolbar'));
      const table = await sides(tables.nth(index).locator('table'));
      expect(Math.abs(toolbar.left - table.left)).toBeLessThanOrEqual(1);
    }

    // "Fit" keeps one table as wide as the text; it scrolls sideways from there on.
    await tables.nth(1).locator('td').first().click();
    const toggle = tables.nth(1).locator('[data-role="table-width"]');
    await expect(toggle).toHaveText('Fit');
    await toggle.click();
    await expect(toggle).toHaveText('Expand');
    const fitted = await sides(scroller(1));
    expect(fitted.left).toBeGreaterThanOrEqual(column.left);
    expect(fitted.right).toBeLessThanOrEqual(column.right);
    expect(await offCentre(scroller(1))).toBeLessThanOrEqual(1);
    expect(await hidden(1)).toBeGreaterThan(50);
    expect(await offCentre(tables.nth(0).locator('table'))).toBeLessThanOrEqual(1);
    // The choice stays with the table while it is edited.
    await page.keyboard.type('x');
    await expect(toggle).toHaveText('Expand');
    await runFromPalette(page, 'Let the table at the cursor use the width of the window');
    await expect(toggle).toHaveText('Fit');
  });
}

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
  await expect(dialog.getByLabel('Rows, with the header')).toBeFocused();
  await dialog.getByLabel('Rows, with the header').fill('2');
  await dialog.getByLabel('Columns').fill('2');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);

  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('Column 1');
  // The name is selected, so typing replaces it.
  await page.keyboard.type('Key');
  await page.keyboard.press('Tab');
  await expect(field(page)).toHaveValue('Column 2');
  expect(await editorText(page)).toBe(
    [
      'First line.',
      '',
      '| Key | Column 2 |',
      '| --- | -------- |',
      '|     |          |',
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
