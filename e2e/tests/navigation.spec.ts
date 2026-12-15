import { cursorLine, expect, hasModule, show, test } from '../support/aun';

const filler = Array.from({ length: 40 }, (_, index) => `Line ${index + 1} of the long part.\n`);

const sample = [
  '# One',
  '',
  'intro',
  '',
  '```mermaid',
  'flowchart LR',
  '  First --> Second',
  '```',
  '',
  'after the diagram',
  '',
  '## Two',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  'a line to find',
  '',
  '## Three',
  '',
  ...filler,
  '## Four',
  '',
  'the end',
  '',
].join('\n');

test('lists the jumps with their Vim keys in the palette and runs them from there', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('ControlOrMeta+Shift+p');
  const items = page.locator('.aun-palette-item');
  const vimKeys = (title: string) =>
    items.filter({ hasText: title }).locator('.aun-palette-vim-keys');
  await expect(vimKeys('Go to the next heading')).toHaveText(']]');
  await expect(vimKeys('Go to the previous heading')).toHaveText('[[');
  await expect(vimKeys('Go to the next diagram, formula or table')).toHaveText(']d');
  await expect(vimKeys('Go to the previous diagram, formula or table')).toHaveText('[d');
  await expect(vimKeys('Show the diagram at the cursor full screen')).toHaveText('f');
  await expect(vimKeys('Go to the next heading')).toHaveAttribute('title', /reading mode/);
  await expect(vimKeys('Save')).toHaveCount(0);

  await page.locator('.aun-palette-input').fill('next heading');
  await page.keyboard.press('Enter');
  expect(await cursorLine(page)).toBe('12: ## Two');
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+p');
  await page.locator('.aun-palette-input').fill('next diagram');
  await page.keyboard.press('Enter');
  await expect(page.locator('.aun-table')).toHaveClass(/aun-block-selected/);
});

test('lists the keys of reading mode, Vim mode, the viewer and tables', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Alt+k');
  const keys = page.locator('.aun-keys');
  await expect(keys.locator('h3')).toHaveText([
    'In reading mode and in the normal mode of the Vim mode',
    'In the full-screen viewer',
    'In a table',
  ]);
  for (const key of [
    'j',
    'k',
    'Ctrl-d',
    'Ctrl-u',
    'gg',
    'G',
    ']]',
    '[[',
    ']d',
    '[d',
    'Enter',
    'f',
    '/',
  ]) {
    await expect(
      keys.locator('section').first().locator('kbd', { hasText: key }).first(),
    ).toBeVisible();
  }
  for (const key of ['h', 'l', '+', '-', '0', '1', 'n', 'p', 'q', 'Escape']) {
    await expect(
      keys.locator('section').nth(1).locator('kbd', { hasText: key }).first(),
    ).toBeVisible();
  }
  for (const key of ['Tab', 'Shift-Enter', 'Escape', 'h', 'i', 'o']) {
    await expect(
      keys.locator('section').nth(2).locator('kbd', { hasText: key }).first(),
    ).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(keys).toHaveCount(0);
  expect(hasModule('navigation')).toBe(true);
});
