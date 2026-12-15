import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import {
  editorText,
  expect,
  hasModule,
  needsModules,
  repositoryRoot,
  show,
  test,
} from '../support/aun';

const run = promisify(execFile);
const state = '[data-role="document-state"]';

const sample = [
  '# Guide',
  '',
  'Intro with a [link](https://example.com/page) and a footnote[^one]. HTML helps.',
  '',
  '*[HTML]: Hypertext Markup Language',
  '',
  '## Tasks',
  '',
  '- [ ] open task',
  '- [x] done task',
  '',
  '> [!NOTE]',
  '> The body of the note.',
  '',
  '## Code',
  '',
  '```js',
  'const answer = 42;',
  '```',
  '',
  'The end.',
  '',
  '[^one]: The footnote text.',
  '',
].join('\n');

async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+Shift+p');
  await page.locator('.aun-palette-input').fill(title);
  await expect(page.locator('.aun-palette-item').first()).toContainText(title);
  await page.keyboard.press('Enter');
}

test('ticks a task with a click and changes nothing else in the file', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  await page.locator('.aun-task-checkbox').first().click();
  await expect(page.locator('.aun-task-checkbox').first()).toBeChecked();
  await expect(page.locator(state)).toHaveText('saved');
  await expect
    .poll(() => document.read())
    .toBe(sample.replace('- [ ] open task', '- [x] open task'));

  await page.locator('.cm-line', { hasText: 'done task' }).click();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.locator(state)).toHaveText('saved');
  await expect.poll(() => document.read()).toContain('- [ ] done task');
});

test('highlights code blocks and copies their code', async ({ page, workspace, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  const code = page.locator('.cm-line.aun-code', { hasText: 'const answer' });
  await expect(code.locator('.tok-keyword')).toHaveText('const');
  await expect(page.locator('.aun-code-tools .aun-code-language')).toHaveText('js');
  // The edge of a control stands out 3:1 from the page in both themes.
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.aun-code-copy')).toHaveCSS('border-top-color', 'rgb(129, 139, 152)');
  await expect(page.locator('.aun-code-copy')).toHaveCSS('opacity', '1');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.aun-code-copy')).toHaveCSS('border-top-color', 'rgb(101, 108, 118)');
  await page.locator('.aun-code-copy').click();
  await expect(page.locator('.aun-code-copy')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('const answer = 42;');
});

test('hides the fences of a code block while the cursor is outside it', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open(
    'note.md',
    'before\n\n```go\npackage main\n\nfunc main() {}\n```\n\nafter\n',
  );
  await show(page, document);
  const code = page.locator('.cm-line.aun-code');
  const fences = page.locator('.aun-code-fence-hidden');
  await expect(code).toHaveCount(5);
  await expect(fences).toHaveText(['```go', '```']);
  await expect(fences.first()).toHaveCSS('visibility', 'hidden');
  await expect(page.locator('.aun-code-language')).toBeVisible();
  const tops = () =>
    page
      .locator('.cm-line')
      .evaluateAll((all) => all.map((line) => Math.round(line.getBoundingClientRect().top * 10)));
  const hidden = await tops();

  // The click lands on the line it aims at, because no line moves.
  await page.locator('.cm-line', { hasText: 'func main' }).click();
  await expect(fences).toHaveCount(0);
  await expect(page.locator('.aun-code-fence').first()).toBeVisible();
  expect(await tops()).toEqual(hidden);
  await page.keyboard.press('End');
  await page.keyboard.type(' // edited');
  await expect(code.nth(3)).toHaveText('func main() {} // edited');

  await page.locator('.cm-line', { hasText: 'before' }).click();
  await expect(fences).toHaveCount(2);
  expect(await tops()).toEqual(hidden);
});

test('lets a code block grow into the room beside the text instead of wrapping', async ({
  page,
  workspace,
}) => {
  const long = `const sentence = '${'word '.repeat(12)}';`;
  const document = await workspace.open(
    'note.md',
    `A paragraph of text.\n\n\`\`\`js\nconst short = 1;\n\`\`\`\n\n\`\`\`js\n${long}\nconst next = 2;\nconst last = 3;\n\`\`\`\n`,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, document);
  const box = async (text: string) => {
    const line = page.locator('.cm-line', { hasText: text });
    const bounds = await line.boundingBox();
    if (bounds === null) {
      throw new Error(`the line with "${text}" is not on screen`);
    }
    return { left: bounds.x, right: bounds.x + bounds.width, height: bounds.height };
  };
  const text = await box('A paragraph of text.');
  const short = await box('const short');
  const wide = await box('const sentence');
  const next = await box('const next');
  // A block that fits stays in the column; a long one starts where the
  // text does and is as wide as its longest line on every line.
  expect(short.right).toBeCloseTo(text.right - 32, 0);
  expect(wide.left).toBeCloseTo(short.left, 0);
  expect(wide.right).toBeGreaterThan(short.right + 100);
  expect(wide.right).toBeLessThanOrEqual(1440);
  expect(wide.height).toBeCloseTo(next.height, 0);
  expect(next.right).toBeCloseTo(wide.right, 0);

  // Without room beside the column the long line wraps as before.
  await page.setViewportSize({ width: 600, height: 900 });
  const narrow = await box('const sentence');
  expect(narrow.height).toBeGreaterThan(next.height * 1.5);
  expect(narrow.right).toBeLessThanOrEqual(600);
  expect(
    await page.evaluate(() => window.document.querySelector('.cm-scroller')?.scrollWidth),
  ).toBe(await page.evaluate(() => window.document.querySelector('.cm-scroller')?.clientWidth));
});

test('lists the headings, jumps to them and folds their sections', async ({ page, workspace }) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  await page.keyboard.press('Alt+o');
  const items = page.locator('.aun-outline-item');
  await expect(items).toHaveText([/Guide/, /Tasks/, /Code/]);

  await items.nth(2).locator('.aun-outline-link').click();
  await expect(page.locator('.cm-line.aun-heading-2', { hasText: 'Code' })).toHaveText('## Code');
  await expect(items.nth(2)).toHaveAttribute('aria-current', 'location');

  await items.nth(1).locator('.aun-outline-fold').click();
  await expect(page.locator('.cm-content')).not.toContainText('open task');
  await expect(page.locator('.cm-content')).toContainText('const answer');
  expect(await editorText(page)).toBe(sample);
  await items.nth(1).locator('.aun-outline-fold').click();
  await expect(page.locator('.cm-content')).toContainText('open task');

  await page.keyboard.press('Alt+o');
  await expect(page.locator('.aun-outline')).toBeHidden();
});

test('folds an alert down to its title', async ({ page, workspace }) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  await expect(page.locator('.cm-content')).toContainText('The body of the note.');
  await page.locator('.aun-alert-fold').click();
  await expect(page.locator('.cm-content')).not.toContainText('The body of the note.');
  await expect(page.locator('.aun-alert-label')).toHaveText('Note');
  await expect(page.locator('.aun-alert-label svg')).toBeVisible();
  const fold = page.getByRole('button', { name: 'Unfold the alert' });
  expect((await fold.boundingBox())?.width).toBeGreaterThanOrEqual(24);
  await fold.hover();
  await expect(fold).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.locator('.aun-alert-fold').click();
  await expect(page.locator('.cm-content')).toContainText('The body of the note.');
});

test('previews links, footnotes and abbreviations on hover', async ({ page, workspace }) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  const preview = page.locator('.aun-hover-preview');
  const definition = page.locator('.cm-line.aun-abbreviation-definition');
  await expect(definition).toHaveText('*[HTML]: Hypertext Markup Language');
  await expect(definition.locator('.aun-abbreviation-label')).toHaveText('*[HTML]:');
  await expect(definition.locator('.aun-link, .tok-link')).toHaveCount(0);

  await page.locator('.aun-link', { hasText: 'link' }).hover();
  await expect(preview).toContainText('https://example.com/page');
  await page.locator('.aun-footnote-reference').hover();
  await expect(preview).toContainText('The footnote text.');
  const abbreviation = await page
    .locator('.cm-line', { hasText: 'HTML helps' })
    .evaluate((line) => {
      const page = line.ownerDocument;
      const walker = page.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const index = (node.textContent ?? '').indexOf('HTML');
        if (index !== -1) {
          const range = page.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 4);
          const box = range.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        }
      }
      throw new Error('the abbreviation is not on screen');
    });
  await page.locator('.aun-status').hover();
  await expect(preview).toHaveCount(0);
  await page.mouse.move(abbreviation.x, abbreviation.y);
  await page.mouse.move(abbreviation.x + 1, abbreviation.y);
  await expect(preview).toContainText('Hypertext Markup Language');
});

test('pastes rich text as Markdown', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', 'start\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'start' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.locator('.cm-content').evaluate((content) => {
    const data = new DataTransfer();
    data.setData(
      'text/html',
      '<h2>Pasted</h2><p>With <b>bold</b> and a <a href="https://example.com/">link</a>.</p>',
    );
    data.setData('text/plain', 'Pasted\nWith bold and a link.');
    content.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.locator(state)).toHaveText('saved');
  await expect
    .poll(() => document.read())
    .toBe('start\n## Pasted\n\nWith **bold** and a [link](https://example.com/).\n');
});

test('flags suspicious characters and shows encoding and line endings', async ({
  page,
  workspace,
}) => {
  const nonBreakingSpace = String.fromCharCode(0xa0);
  const zeroWidthSpace = String.fromCharCode(0x200b);
  const document = await workspace.open(
    'note.md',
    `one${nonBreakingSpace}two\r\nthree${zeroWidthSpace}four\nfive\n`,
  );
  await show(page, document);
  await expect(page.locator('[data-role="file-format"]')).toHaveText('UTF-8 · mixed line endings');
  const findings = page.locator('[data-role="character-findings"]');
  await expect(findings).toHaveText('2 suspicious characters');
  await expect(page.locator('.aun-suspicious-character')).toHaveCount(2);
  await findings.click();
  await expect(page.locator('.aun-notification')).toContainText('Non-breaking space (U+00A0)');
  await page.keyboard.press('Alt+c');
  await expect(page.locator('.aun-notification').last()).toContainText('Zero-width space (U+200B)');
});

test('counts words and the selection', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', 'one two three\n\nfour five\n');
  await show(page, document);
  const count = page.locator('[data-role="word-count"]');
  await expect(count).toHaveText('5 words · 1 min read');
  await page.locator('.cm-line', { hasText: 'four five' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect(count).toHaveText('2 words selected');
});

test('opens the palette and the outline with their toolbar buttons', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  const toolbar = page.getByRole('toolbar', { name: 'View' });
  const commands = toolbar.getByRole('button', { name: /^Show all commands \(/ });
  const outline = toolbar.getByRole('button', { name: /^Toggle the outline \(/ });
  await expect(commands).toHaveText('Commands');
  await expect(outline).toHaveText('Outline');
  await expect(toolbar.locator('button').first()).toHaveText('Commands');

  await commands.click();
  await expect(page.locator('.aun-palette-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await outline.click();
  await expect(page.locator('.aun-outline-item')).toHaveCount(3);
  await outline.click();
  await expect(page.locator('.aun-outline-item').first()).toBeHidden();
});

test('lays the outline over the document in a narrow window and closes it on a choice', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  const column = async () => (await page.locator('.cm-content').boundingBox())?.x ?? 0;
  const sidebar = page.locator('.aun-sidebar');

  await page.setViewportSize({ width: 800, height: 700 });
  const alone = await column();
  await page.keyboard.press('Alt+o');
  await expect(sidebar).toBeVisible();
  expect(await column()).toBe(alone);
  const fold = page.locator('.aun-outline-fold').first();
  expect((await fold.boundingBox())?.width).toBe(24);
  expect((await fold.boundingBox())?.height).toBe(24);
  await page.locator('.aun-outline-link', { hasText: 'Tasks' }).click();
  await expect(sidebar).toBeHidden();
  await expect(page.locator('.cm-editor')).toHaveClass(/cm-focused/);

  // With room for both, the outline stands beside the document and stays.
  await page.setViewportSize({ width: 1280, height: 700 });
  const wide = await column();
  await page.keyboard.press('Alt+o');
  await expect(sidebar).toBeVisible();
  expect(await column()).toBeGreaterThan(wide);
  await page.locator('.aun-outline-link', { hasText: 'Tasks' }).click();
  await expect(sidebar).toBeVisible();
  const current = page.locator('.aun-outline-item[aria-current]');
  await expect(current).toHaveText(/Tasks/);
  await expect(current).toHaveCSS('box-shadow', /inset/);
});

test('offers every command in the palette and runs the chosen one', async ({ page, workspace }) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  await page.keyboard.press('ControlOrMeta+Shift+p');
  const items = page.locator('.aun-palette-item');
  await expect(items.filter({ hasText: 'Save' })).toHaveCount(1);
  for (const item of await items.all()) {
    await expect(item.locator('kbd').first()).not.toBeEmpty();
  }
  const titles = await items.locator('span:first-child').allTextContents();
  expect(titles).toEqual([...titles].sort((one, other) => one.localeCompare(other)));
  await expect(items.filter({ hasText: 'Save' }).locator('kbd')).toHaveCount(2);
  await expect(items.locator('kbd').first()).toHaveCSS('font-size', '13px');

  // The row under the pointer and the chosen row look different.
  await items.nth(3).hover();
  const background = (index: number) =>
    items.nth(index).evaluate((item) => getComputedStyle(item).backgroundColor);
  expect(await background(3)).not.toBe(await background(0));
  expect(await background(3)).not.toBe(await background(5));
  await expect(items.first()).toHaveAttribute('aria-selected', 'true');

  await page.locator('.aun-palette-input').fill('no such command');
  await expect(page.locator('.aun-palette-none')).toHaveText('No command matches');
  await expect(items).toHaveCount(0);
  await page.locator('.aun-palette-input').fill('outline');
  await expect(page.locator('.aun-palette-none')).toBeHidden();
  await expect(items).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('.aun-palette')).toHaveCount(0);
  await expect(page.locator('.aun-outline-item')).toHaveCount(3);
});

test('switches reading mode and focus mode', async ({ page, workspace }) => {
  // Without its navigation keys reading mode leaves every key to the text.
  await workspace.configure('[modules.reading-mode]\nnavigation_keys = false\n');
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  const editor = page.locator('.cm-editor');
  const width = async () => (await page.locator('.cm-content').boundingBox())?.width ?? 0;
  const before = await width();
  const status = page.locator('.aun-status');
  const heading = page.locator('.cm-line.aun-heading-1');
  await heading.click();
  await expect(heading).toHaveText('# Guide');

  await page.keyboard.press('Alt+r');
  await expect(editor).toHaveClass(/aun-reading-mode/);
  expect(await width()).toBeLessThan(before);
  await expect(page.locator('.cm-content')).toHaveCSS('font-family', /serif/);
  await expect(page.locator('.aun-notification')).toContainText('Reading mode.');

  // No markup shows, wherever the cursor is, and the text can still be edited.
  await expect(heading).toHaveText('Guide');
  await page.keyboard.press('End');
  await page.keyboard.type(' book');
  await expect(heading).toHaveText('Guide book');
  await expect(page.locator(state)).toHaveText('saved');
  await expect.poll(() => document.read()).toContain('# Guide book\n');

  // The status bar is out of sight until Escape or the pointer at the bottom edge asks for it.
  await page.mouse.move(400, 300);
  await expect(status).not.toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(status).toBeInViewport();
  await expect(status.getByRole('button', { name: 'Leave reading mode' })).toBeVisible();
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  await page.mouse.move(viewport.width / 2, viewport.height - 4);
  await status.getByRole('button', { name: 'Leave reading mode' }).click();
  await expect(editor).not.toHaveClass(/aun-reading-mode/);
  await expect(status).toBeInViewport();
  await expect(status.getByRole('button', { name: 'Leave reading mode' })).toHaveCount(0);
  await page.locator('.cm-line', { hasText: 'Guide book' }).click();
  await expect(heading).toHaveText('# Guide book');
  await page.keyboard.press('Alt+r');
  await expect(status).not.toBeInViewport({ timeout: 10_000 });

  await page.locator('.cm-line', { hasText: 'The end.' }).click();
  await page.keyboard.press('Alt+f');
  await expect(page.locator('.cm-line', { hasText: 'The end.' })).toHaveCSS('opacity', '1');
  // Dimmed, but still to be read: about 3:1 against the page.
  await expect(page.locator('.cm-line.aun-heading-1')).toHaveCSS('opacity', '0.45');
  await page.keyboard.press('Alt+f');
  await page.keyboard.press('Alt+r');
  await expect(editor).not.toHaveClass(/aun-reading-mode|aun-focus-mode/);
});

test('edits with Vim key bindings when they are switched on', async ({ page, workspace }) => {
  needsModules('vim-mode');
  const document = await workspace.open('note.md', 'first\nsecond\nthird\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'second' }).click();
  await page.keyboard.press('Alt+m');
  const mode = page.locator('[data-role="vim-mode"]');
  await expect(mode).toHaveText('NORMAL');
  await expect(page.locator('.cm-vim-panel')).toHaveCount(0);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.cm-fat-cursor').first()).toHaveCSS(
    'background-color',
    'rgb(9, 105, 218)',
  );
  await page.keyboard.type('ddk');
  await page.keyboard.type('Azero');
  await expect(mode).toHaveText('INSERT');
  await page.keyboard.press('Escape');
  await expect(mode).toHaveText('NORMAL');
  await expect(page.locator(state)).toHaveText('saved');
  await expect.poll(() => document.read()).toBe('firstzero\nthird\n');

  await page.keyboard.press('Alt+m');
  await page.keyboard.type('x');
  await expect.poll(() => editorText(page)).toContain('x');
});

test('starts modules switched on or leaves them out as the configuration says', async ({
  page,
  workspace,
}) => {
  await workspace.configure(
    '[modules.outline]\nvisible = true\n\n[modules.word-count]\nenabled = false\n\n[modules.vim-mode]\nenabled = false\n',
  );
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') {
      scripts.push(new URL(request.url()).pathname);
    }
  });
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  await expect(page.locator('.aun-outline-item')).toHaveCount(3);
  await expect(page.locator('[data-role="word-count"]')).toHaveCount(0);
  await expect(page.locator('[data-role="file-format"]')).toBeVisible();
  expect(scripts.filter((path) => /word-count|count-/.test(path))).toEqual([]);

  await page.keyboard.press('ControlOrMeta+Shift+p');
  await expect(page.locator('.aun-palette-item', { hasText: 'outline' })).toHaveCount(1);
  await expect(page.locator('.aun-palette-item', { hasText: 'Vim key bindings' })).toHaveCount(0);
});

test('offers a plain text file only the modules that fit it', async ({ page, workspace }) => {
  const document = await workspace.open('script.py', 'print("hello")\n');
  await show(page, document);
  await expect(page.locator('[data-role="word-count"]')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+p');
  const items = page.locator('.aun-palette-item');
  await expect(items.filter({ hasText: 'Toggle whitespace display' })).toHaveCount(1);
  await expect(items.filter({ hasText: 'Toggle Vim key bindings' })).toHaveCount(
    hasModule('vim-mode') ? 1 : 0,
  );
  await expect(items.filter({ hasText: 'outline' })).toHaveCount(0);
  await expect(items.filter({ hasText: 'reading mode' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const toolbar = page.getByRole('toolbar', { name: 'View' });
  await expect(toolbar.getByRole('button', { name: /^Show all commands/ })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: /^Toggle the outline/ })).toHaveCount(0);
});

test.describe('diff view', () => {
  test.beforeEach(() => {
    needsModules('diff-view');
  });

  const committed = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n';

  async function git(directory: string, ...parameters: string[]): Promise<void> {
    await run('git', [
      '-C',
      directory,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...parameters,
    ]);
  }

  test('compares the document with the last commit and with an older one', async ({
    page,
    workspace,
  }) => {
    await git(workspace.directory, 'init', '--quiet');
    await workspace.file('note.md', 'one\n');
    await git(workspace.directory, 'add', 'note.md');
    await git(workspace.directory, 'commit', '--quiet', '-m', 'start the note');
    await workspace.file('note.md', committed);
    await git(workspace.directory, 'commit', '--quiet', '-am', 'write the note');
    const document = await workspace.open('note.md', committed.replace('two', 'TWO'));
    await show(page, document);

    await page.keyboard.press('Alt+d');
    const body = page.locator('.aun-diff-body');
    await expect(body.locator('.cm-merge-a .cm-changedLine')).toHaveText('two');
    await expect(body.locator('.cm-merge-b .cm-changedLine')).toHaveText('TWO');
    await expect(body.locator('.cm-collapsedLines').first()).toBeVisible();
    await expect(page.locator('#aun-diff-revisions option')).toHaveCount(2);
    await expect(page.locator('.aun-diff-title')).toHaveText(['HEAD', 'Now']);
    await expect(body.locator('.cm-scroller').first()).toHaveCSS('font-family', /ui-monospace/);
    const input = page.locator('.aun-diff-controls input');
    await expect(input).toHaveCSS('border-top-left-radius', '6px');
    await expect(page.locator('[data-role="diff-layout"]')).toHaveClass(/aun-button/);
    expect((await input.boundingBox())?.x).toBeGreaterThanOrEqual(100);

    await page.locator('[data-role="diff-layout"]').click();
    await expect(body).toHaveAttribute('data-layout', 'unified');
    await expect(body.locator('.cm-deletedChunk')).toContainText('two');
    await expect(body.locator('.cm-changedLine')).toHaveText('TWO');

    await page.locator('.aun-diff-controls input').fill('HEAD~1');
    await page.keyboard.press('Enter');
    await expect(body.locator('.cm-changedLine')).toHaveCount(9);

    await page.locator('.aun-diff-controls input').fill('no-such-revision');
    await page.keyboard.press('Enter');
    await expect(page.locator('.aun-diff-status')).toContainText('does not exist');
    await page.keyboard.press('Escape');
    await expect(page.locator('.aun-diff')).toHaveCount(0);
  });

  test('follows the document while it is open', async ({ page, workspace }) => {
    await git(workspace.directory, 'init', '--quiet');
    await workspace.file('note.md', committed);
    await git(workspace.directory, 'add', 'note.md');
    await git(workspace.directory, 'commit', '--quiet', '-m', 'write the note');
    const document = await workspace.open('note.md', committed);
    await show(page, document);

    await page.keyboard.press('Alt+d');
    const body = page.locator('.aun-diff-body');
    await expect(page.locator('.aun-diff-status')).toHaveText('No differences to HEAD.');

    // A change from outside the page, as an attached editor or the disk makes it.
    await document.write(committed.replace('nine', 'NINE'));
    await expect(body.locator('.cm-merge-b .cm-changedLine')).toHaveText('NINE');
    await expect(body.locator('.cm-merge-a .cm-changedLine')).toHaveText('nine');
    await expect(page.locator('.aun-diff-status')).toHaveText('');

    await page.locator('[data-role="diff-layout"]').click();
    await document.write(committed.replace('nine', 'NINE').replace('two', 'TWO'));
    await expect(body.locator('.cm-changedLine')).toHaveText(['TWO', 'NINE']);
    await document.write(committed);
    await expect(page.locator('.aun-diff-status')).toHaveText('No differences to HEAD.');
    await expect(body.locator('.cm-changedLine')).toHaveCount(0);
  });

  test('shows both sides of a conflict with the file on disk before one is chosen', async ({
    page,
    workspace,
  }) => {
    await workspace.configure('[editor]\nautomatic_save = false\n');
    const document = await workspace.open('note.md', 'alpha\nbeta\ngamma\n');
    await show(page, document);
    await page.locator('.cm-line', { hasText: 'alpha' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' mine');
    await expect(page.locator(state)).toHaveText('unsaved');
    // The page reads "unsaved" before the server has the change, and only
    // then is a change on disk a conflict with the file.
    await page.waitForTimeout(500);
    await document.write('alpha theirs\nbeta\ngamma\n');

    const banner = page.locator('.aun-banner');
    await banner.getByRole('button', { name: 'Show the difference' }).click();
    const body = page.locator('.aun-diff-body');
    await expect(page.locator('.aun-diff-title')).toHaveText(['On disk', 'Now']);
    await expect(page.locator('.aun-diff-revision')).toBeHidden();
    await expect(body.locator('.cm-merge-a .cm-changedLine')).toHaveText('alpha theirs');
    await expect(body.locator('.cm-merge-b .cm-changedLine')).toHaveText('alpha mine');
    await page.keyboard.press('Escape');
    await expect(banner).toBeVisible();
    expect(await document.read()).toBe('alpha theirs\nbeta\ngamma\n');
  });

  test('says so when the file is not in a repository', async ({ page, workspace }) => {
    const document = await workspace.open('note.md', committed);
    await show(page, document);
    await page.keyboard.press('Alt+d');
    await expect(page.locator('.aun-diff-status')).toContainText('not in a git repository');
  });
});

test.describe('light build', () => {
  test('renders what it ships and shows the rest as code', async ({ page, workspace }) => {
    const path = await workspace.file(
      'note.md',
      '```mermaid\nflowchart LR\n  A --> B\n```\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n',
    );
    const { stderr } = await run(join(repositoryRoot, 'bin', 'aun-light'), [
      'check',
      '--configuration',
      join(workspace.directory, 'none.toml'),
      path,
    ]);
    expect(stderr).toContain('0 of 1 blocks in 1 files failed');
    expect(await readFile(path, 'utf8')).toContain('plantuml');
    await page.goto('about:blank');
  });
});

test('runs a command by its title from the palette', async ({ page, workspace }) => {
  const document = await workspace.open('guide.md', sample);
  await show(page, document);
  await runCommand(page, 'Fold all alerts');
  await expect(page.locator('.cm-content')).not.toContainText('The body of the note.');
});
