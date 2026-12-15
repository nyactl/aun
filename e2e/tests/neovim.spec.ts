import { readFile } from 'node:fs/promises';
import { expect, test as base } from '@playwright/test';
import { hasModule } from '../support/aun';
import { Neovim } from '../support/neovim';

const text = 'first line\nsecond line\nthird line\n';
const state = '[data-role="document-state"]';

const test = base.extend<{ start: (content?: string, configuration?: string) => Promise<Neovim> }>({
  start: async ({ page }, use) => {
    const started: Neovim[] = [];
    await use(async (content = text, configuration = '') => {
      const neovim = await Neovim.start('note.md', content, configuration);
      started.push(neovim);
      await page.goto(await neovim.openAun());
      await expect(page.locator('html')).toHaveAttribute('data-ready', 'modules');
      return neovim;
    });
    for (const neovim of started) {
      neovim.stop();
    }
  },
});

test('shows the buffer and follows typing in Neovim without a save', async ({ page, start }) => {
  const neovim = await start();
  await expect(page.locator('.cm-line').first()).toHaveText('first line');

  await neovim.type('ggOtyped in the editor<Esc>');
  await expect(page.locator('.cm-line').first()).toHaveText('typed in the editor');
  await expect(page.locator(state)).toHaveText('unsaved');
  expect(await readFile(neovim.path, 'utf8')).toBe(text);

  await neovim.command('write');
  await expect(page.locator(state)).toHaveText('saved');
});

test('puts an edit from the page into the buffer and saves it', async ({ page, start }) => {
  const neovim = await start();
  await page.locator('.cm-line', { hasText: 'second line' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' changed');

  await expect.poll(() => neovim.buffer()).toBe('first line\nsecond line changed\nthird line');
  await expect(page.locator(state)).toHaveText('saved');
  expect(await readFile(neovim.path, 'utf8')).toBe('first line\nsecond line changed\nthird line\n');
});

test('undoes a page edit through the history of Neovim', async ({ page, start }) => {
  const neovim = await start(text, '[editor]\nautomatic_save = false\n');
  await page.locator('.cm-line', { hasText: 'third line' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect.poll(() => neovim.buffer()).toContain('third line!');

  await neovim.type('u');
  await expect(page.locator('.cm-line', { hasText: 'third line' })).toHaveText('third line');

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => neovim.buffer()).toContain('third line!');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => neovim.buffer()).toBe(text.trimEnd());
  await expect(page.locator('.cm-line', { hasText: 'third line' })).toHaveText('third line');
});

test('merges edits made on both sides at the same time', async ({ page, start }) => {
  const neovim = await start(text, '[editor]\nautomatic_save = false\n');
  await page.locator('.cm-line', { hasText: 'third line' }).click();
  await page.keyboard.press('End');
  // Both sides change the text before either has heard of the other.
  await Promise.all([
    page.keyboard.type(' from the page'),
    neovim.type('ggA from the editor<Esc>'),
  ]);

  const merged = 'first line from the editor\nsecond line\nthird line from the page';
  await expect.poll(() => neovim.buffer()).toBe(merged);
  await expect(page.locator('.cm-line').first()).toHaveText('first line from the editor');
  await expect(page.locator('.cm-line').nth(2)).toHaveText('third line from the page');
});

test('never overwrites the editor when both sides change the same line', async ({
  page,
  start,
}) => {
  const neovim = await start(text, '[editor]\nautomatic_save = false\n');
  // The page's edit is held back so that it reaches the server after the editor's.
  await page.routeWebSocket(/socket/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      setTimeout(() => {
        server.send(message);
      }, 1000);
    });
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'modules');
  await page.locator('.cm-line', { hasText: 'second line' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' PAGE');
  await neovim.type('2GA EDITOR<Esc>');

  const banner = page.locator('.aun-banner');
  await expect(banner).toContainText('overlap');
  expect(await neovim.buffer()).toContain('second line EDITOR');
  expect(await neovim.buffer()).not.toContain('PAGE');

  const showDifference = banner.getByRole('button', { name: 'Show the difference' });
  if (hasModule('diff-view')) {
    await showDifference.click();
    await expect(page.locator('.aun-diff-title')).toHaveText(['In the editor', 'Now']);
    const difference = page.locator('.aun-diff-body');
    await expect(difference.locator('.cm-merge-a .cm-changedLine')).toHaveText(
      'second line EDITOR',
    );
    await expect(difference.locator('.cm-merge-b .cm-changedLine')).toHaveText('second line PAGE');
    await page.keyboard.press('Escape');
  } else {
    await expect(showDifference).toHaveCount(0);
  }

  await banner.getByRole('button', { name: 'Discard my changes' }).click();
  await expect(page.locator('.cm-line').nth(1)).toHaveText('second line EDITOR');
  await expect(banner).toHaveCount(0);
});

test('shows the editor cursor in the page and moves it from the page', async ({ page, start }) => {
  const neovim = await start();
  await neovim.type('3G');
  await expect(page.locator('.aun-editor-cursor-line')).toHaveText('third line');

  await page.locator('.cm-line', { hasText: 'second line' }).click();
  await expect.poll(() => neovim.evaluate('line(".")')).toBe('2');
});

test('follows scrolling in Neovim', async ({ page, start }) => {
  const lines = Array.from({ length: 400 }, (_, index) => `line ${index + 1}`);
  const neovim = await start(`${lines.join('\n')}\n`);
  await expect(page.getByText('line 300', { exact: true })).not.toBeInViewport();
  await neovim.type('300Gzt');
  await expect(page.getByText('line 300', { exact: true })).toBeInViewport();
  await expect(page.locator('.aun-editor-cursor-line')).toHaveText('line 300');
});

test('ends with the plugin and tells the page', async ({ page, start }) => {
  const neovim = await start();
  await neovim.command('AunStop');
  await expect(page.locator(state)).toHaveText('disconnected');
  expect(await neovim.lua("require('aun').address() or 'none'")).toBe('none');
});

test('puts what is typed into a table cell into the buffer, table by table', async ({
  page,
  start,
}) => {
  const lines = ['before', '', '| Name | Count |', '|---|--:|', '| apple | 1 |', '', 'after'];
  const neovim = await start(`${lines.join('\n')}\n`);
  const table = page.locator('.aun-table');
  await table.locator('td', { hasText: 'apple' }).click();
  await page.keyboard.type(' pie');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2');
  const changed = [
    'before',
    '',
    '| Name      | Count |',
    '| --------- | ----: |',
    '| apple pie |    12 |',
    '',
    'after',
  ].join('\n');
  await expect.poll(() => neovim.buffer()).toBe(changed);
  // The keyboard is still in the cell: the buffer following along took nothing away.
  await expect(table.locator('textarea')).toBeFocused();
  await expect(table.locator('textarea')).toHaveValue('12');

  // A change made in Neovim shows in the table, also in the cell that is typed in.
  await neovim.command('5s/12/34/');
  await expect(table.locator('textarea')).toHaveValue('34');
  await neovim.type('u');
  await expect(table.locator('textarea')).toHaveValue('12');
  expect(await page.locator('.cm-line.aun-table-source').count()).toBe(0);
});
