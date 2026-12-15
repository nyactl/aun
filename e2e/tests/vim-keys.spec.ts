import type { Page } from '@playwright/test';
import { cursorLine, editorText, expect, needsModules, show, test } from '../support/aun';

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

const selected = '.aun-block-selected';
const viewer = '.aun-viewer';

/** The steps both reading mode and the Vim mode take with the same keys. */
async function walk(page: Page): Promise<void> {
  const diagram = page.locator('.aun-rendered-block[data-language="mermaid"]');
  const table = page.locator('.aun-table');
  const source = page.locator('.cm-line.aun-code, .cm-line.aun-table-source');

  // j and k go line by line and take a block as one line.
  const stops: string[] = [];
  for (const key of ['j', 'j', 'j', 'k', 'k', 'k']) {
    await page.keyboard.press(key);
    stops.push((await page.locator(selected).count()) > 0 ? 'the diagram' : await cursorLine(page));
    await expect(source).toHaveCount(0);
  }
  expect(stops).toEqual(['4: ', 'the diagram', '9: ', 'the diagram', '4: ', '3: intro']);

  // From heading to heading and from block to block.
  await page.keyboard.type(']]');
  expect(await cursorLine(page)).toBe('12: ## Two');
  await page.keyboard.type(']]');
  expect(await cursorLine(page)).toBe('20: ## Three');
  await page.keyboard.type('[[');
  expect(await cursorLine(page)).toBe('12: ## Two');
  await page.keyboard.type(']d');
  await expect(table).toHaveClass(/aun-block-selected/);
  await page.keyboard.type(']d');
  await expect(table).toHaveClass(/aun-block-selected/);
  await page.keyboard.type('[d');
  await expect(diagram).toHaveClass(/aun-block-selected/);

  // f shows the block at the cursor full screen, and the viewer leads back to it.
  await page.keyboard.press('f');
  await expect(page.locator(`${viewer} .aun-viewer-picture > svg`)).toBeVisible();
  await page.keyboard.press('q');
  await expect(page.locator(viewer)).toHaveCount(0);
  await expect(diagram).toHaveClass(/aun-block-selected/);

  // To the end and the start, and by half pages.
  await page.keyboard.press('G');
  expect(await cursorLine(page)).toMatch(/^10[45]: /);
  await page.keyboard.type('gg');
  expect(await cursorLine(page)).toBe('1: # One');
  const scroller = page.locator('.cm-scroller');
  const top = () => scroller.evaluate((element) => element.scrollTop);
  const line = async () => Number((await cursorLine(page)).split(':')[0]);
  await page.keyboard.press('Control+d');
  await expect.poll(top).toBeGreaterThan(100);
  const down = await line();
  expect(down).toBeGreaterThan(8);
  await page.keyboard.press('Control+d');
  await expect.poll(line).toBeGreaterThan(down);
  await page.keyboard.press('Control+u');
  await page.keyboard.press('Control+u');
  await expect.poll(line).toBeLessThan(down);
  await page.keyboard.type('gg');
}

test('moves through the document with the keys of Vim in reading mode', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await page.setViewportSize({ width: 1280, height: 720 });
  await show(page, document);
  const diagram = page.locator('.aun-rendered-block[data-language="mermaid"]');
  await expect(diagram.locator('svg')).toBeVisible();
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('Alt+r');
  await expect(page.locator('.cm-editor')).toHaveClass(/aun-reading-mode/);
  await expect(page.locator('.aun-notification')).toContainText(
    'j, k and the other keys of Vim move through the text',
  );

  await walk(page);

  // No source shows in reading mode, so Enter at a block shows it full screen as well.
  await page.keyboard.type(']d');
  await expect(diagram).toHaveClass(/aun-block-selected/);
  await page.keyboard.press('Enter');
  await expect(page.locator(`${viewer} .aun-viewer-picture > svg`)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator(viewer)).toHaveCount(0);

  // "/" finds, and Enter in the field goes to the match.
  await page.keyboard.press('/');
  const field = page.locator('.cm-search input[name="search"]');
  await expect(field).toBeFocused();
  await page.keyboard.type('to find');
  await page.keyboard.press('Enter');
  expect(await cursorLine(page)).toBe('18: a line to find');
  await page.keyboard.press('Escape');

  // Nothing that was pressed or is typed now changes the text.
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.type('xyz jkl 123');
  await page.keyboard.press('Backspace');
  expect(await editorText(page)).toBe(sample);
  expect(await document.read()).toBe(sample);

  // Outside reading mode every key is a letter again.
  await page.keyboard.press('Alt+r');
  await expect(page.locator('.cm-editor')).not.toHaveClass(/aun-reading-mode/);
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' jkf]]/G');
  expect(await editorText(page)).toBe(sample.replace('intro', 'intro jkf]]/G'));
});

test('moves through the document with the same keys in the normal mode of Vim', async ({
  page,
  workspace,
}) => {
  needsModules('vim-mode');
  const document = await workspace.open('note.md', sample);
  await page.setViewportSize({ width: 1280, height: 720 });
  await show(page, document);
  const diagram = page.locator('.aun-rendered-block[data-language="mermaid"]');
  const code = page.locator('.cm-line.aun-code');
  await expect(diagram.locator('svg')).toBeVisible();
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Alt+m');
  const mode = page.locator('[data-role="vim-mode"]');
  await expect(mode).toHaveText('NORMAL');

  await walk(page);

  // Vim's own cursor is out of the way while the frame of a block shows where it is.
  await page.keyboard.type(']d');
  await expect(diagram).toHaveClass(/aun-block-selected/);
  await expect(page.locator('.cm-vimCursorLayer')).toBeHidden();

  // Enter shows the source of the block, where Vim edits it; leaving closes it.
  await page.keyboard.press('Enter');
  await expect(code).toHaveCount(4);
  expect(await cursorLine(page)).toBe('6: flowchart LR');
  await page.keyboard.type('j');
  expect(await cursorLine(page)).toBe('7:   First --> Second');
  await page.keyboard.type('wcwStart');
  await page.keyboard.press('Escape');
  await page.keyboard.type('jj');
  await expect(code).toHaveCount(0);
  await expect(diagram.locator('svg')).toContainText('Start');

  // Where no block is, the keys are Vim's own: f finds a character, / searches.
  await page.keyboard.type('gg');
  await page.keyboard.type('fex');
  await page.keyboard.type('/to find');
  await page.keyboard.press('Enter');
  expect(await cursorLine(page)).toBe('18: a line to find');
  // A count and an operator go to Vim as well.
  await page.keyboard.type('2k');
  expect(await cursorLine(page)).toMatch(/^1[2-6]: /);

  // In insert mode the keys are letters.
  await page.keyboard.type('gg');
  await page.keyboard.type('A jkf]]');
  await expect(mode).toHaveText('INSERT');
  await page.keyboard.press('Escape');
  expect(await editorText(page)).toBe(
    sample.replace('# One', '# On jkf]]').replace('First', 'Start'),
  );
});
