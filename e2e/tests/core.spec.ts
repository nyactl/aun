import { expect, show, test } from '../support/aun';

const sample = '# Title\n\nSome *emphasis* and a [link](https://example.com).\n\n- one\n- two\n';

test('shows a Markdown file rendered and hides the markup', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await page.locator('.aun-status').click();

  const heading = page.locator('.cm-line.aun-heading-1');
  await expect(heading).toHaveText('Title');
  await expect(page.locator('.aun-emphasis')).toHaveText('emphasis');
  await expect(page.locator('.aun-link')).toHaveText('link');
  await expect(page.locator('.aun-bullet')).toHaveCount(2);
  await expect(page.locator('[data-role="document-state"]')).toHaveText('saved');
  await expect(page).toHaveTitle('note.md · aun');
});

test('opens ready for typing but reveals no source before a key or a click', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const heading = page.locator('.cm-line.aun-heading-1');
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(heading).toHaveText('Title');

  // A shortcut is no reason to show source either.
  await page.keyboard.press('Alt+t');
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', 'light');
  await expect(heading).toHaveText('Title');

  await page.keyboard.press('End');
  await expect(heading).toHaveText('# Title');
  await page.keyboard.type('!');
  await expect(heading).toHaveText('# Title!');
});

test('reveals the source of the line the cursor is on', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await page.locator('.cm-line.aun-heading-1').click();
  await expect(page.locator('.cm-line.aun-heading-1')).toHaveText('# Title');
});

test('numbers footnotes in the order of their first reference', async ({ page, workspace }) => {
  const text = [
    'First[^tide], second[^moon] and the first again[^tide].',
    '',
    '[^moon]: About the moon.',
    '[^tide]: About the tide.',
    '[^unused]: Never referenced.',
    '',
  ].join('\n');
  const document = await workspace.open('note.md', text);
  await show(page, document);
  const references = page.locator('.aun-footnote-reference');
  const definitions = page.locator('.cm-line.aun-footnote-definition');
  await expect(references).toHaveText(['1', '2', '1']);
  await expect(definitions).toHaveText([
    '2. About the moon.',
    '1. About the tide.',
    '[^unused]: Never referenced.',
  ]);

  // The label is the source, and it shows where the cursor is.
  await references.nth(1).click();
  await expect(references).toHaveText(['1', '[^moon]', '1']);
  await definitions.first().click();
  await expect(references).toHaveText(['1', '2', '1']);
  await expect(definitions.first()).toHaveText('[^moon]: About the moon.');
  expect(await document.read()).toBe(text);
});

test('says that an empty file is empty', async ({ page, workspace }) => {
  const document = await workspace.open('empty.md', '');
  await show(page, document);
  await expect(page.locator('.cm-placeholder')).toHaveText('Empty file');
  await page.keyboard.type('x');
  await expect(page.locator('.cm-placeholder')).toHaveCount(0);
});

test('frames an image that cannot be loaded and names its address', async ({ page, workspace }) => {
  await workspace.file(
    'present.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>',
  );
  const document = await workspace.open(
    'note.md',
    '![A missing chart](charts/missing.png)\n\n![Present](present.svg)\n',
  );
  await show(page, document);
  const missing = page.locator('.aun-image-missing');
  await expect(missing).toHaveText('A missing chart: charts/missing.png could not be loaded');
  await expect(missing.locator('img')).toHaveCount(0);
  await expect(page.locator('.aun-image img')).toHaveCount(1);
});

test('copies the path of the file with a click on its name', async ({
  page,
  workspace,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const name = page.getByRole('button', { name: 'note.md' });
  await expect(name).toHaveAttribute('title', `${document.path} (click to copy the path)`);
  await name.click();
  await expect(page.locator('.aun-notification')).toHaveText('Copied the path of the file.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(document.path);
});

test('marks the state of the document with a dot in its colour', async ({ page, workspace }) => {
  await workspace.configure('[editor]\nautomatic_save = false\n');
  const document = await workspace.open('note.md', 'one\n');
  await show(page, document);
  const state = page.locator('[data-role="document-state"]');
  const dot = () =>
    state.evaluate((element) => {
      const style = getComputedStyle(element, '::before');
      return `${style.width} ${style.backgroundColor}`;
    });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(state).toHaveText('saved');
  expect(await dot()).toBe('8px rgb(26, 127, 55)');
  await page.locator('.cm-line', { hasText: 'one' }).click();
  await page.keyboard.type('x');
  await expect(state).toHaveText('unsaved');
  expect(await dot()).toBe('8px rgb(154, 103, 0)');
});

test('saves an edit and leaves every other byte of the file alone', async ({ page, workspace }) => {
  const original =
    '# Title\r\n\r\ntrailing spaces  \r\n\ttab line\nmixed ending\n\nlast line without end';
  const document = await workspace.open('note.md', original);
  await show(page, document);

  await page.locator('.cm-line', { hasText: 'mixed ending' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect.poll(() => document.read()).toBe(original.replace('mixed ending', 'mixed ending!'));
  await expect(page.locator('[data-role="document-state"]')).toHaveText('saved');
});

test('saves at once on the save shortcut', async ({ page, workspace }) => {
  await workspace.configure('[editor]\nautomatic_save = false\n');
  const document = await workspace.open('note.md', 'one\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'one' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.type('zero ');
  await expect(page.locator('[data-role="document-state"]')).toHaveText('unsaved');
  expect(await document.read()).toBe('one\n');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('[data-role="document-state"]')).toHaveText('saved');
  await expect.poll(() => document.read()).toBe('zero one\n');
});

test('reloads when the file changes outside and keeps the cursor', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', 'first\nsecond\nthird\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'third' }).click();
  await page.keyboard.press('End');

  await document.write('inserted\nfirst\nsecond\nthird\n');
  await expect(page.locator('.cm-line').first()).toHaveText('inserted');
  await page.keyboard.type('!');
  await expect(page.locator('.cm-line', { hasText: 'third!' })).toBeVisible();
});

test('merges an outside change with unsaved edits and reports a real conflict', async ({
  page,
  workspace,
}) => {
  await workspace.configure('[editor]\nautomatic_save = false\n');
  const document = await workspace.open('note.md', 'alpha\nbeta\ngamma\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'alpha' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' mine');
  await expect(page.locator('[data-role="document-state"]')).toHaveText('unsaved');

  await document.write('alpha\nbeta\ngamma theirs\n');
  await expect(page.locator('.cm-line', { hasText: 'gamma theirs' })).toBeVisible();
  await expect(page.locator('.cm-line', { hasText: 'alpha mine' })).toBeVisible();

  await document.write('alpha theirs\nbeta\ngamma theirs\n');
  const banner = page.locator('.aun-banner');
  await expect(banner).toContainText('changed on disk');
  await expect(page.locator('.cm-line', { hasText: 'alpha mine' })).toBeVisible();

  // Both ways out throw one side away, and say so by their colour.
  await page.emulateMedia({ colorScheme: 'light' });
  for (const name of ['Overwrite the file', 'Load the file from disk']) {
    await expect(banner.getByRole('button', { name })).toHaveCSS('color', 'rgb(209, 36, 47)');
  }
  // A key leads from the document to the banner.
  await page.keyboard.press('Alt+b');
  await expect(banner.getByRole('button').first()).toBeFocused();
  await banner.getByRole('button', { name: 'Overwrite the file' }).click();
  await expect(banner).toHaveCount(0);
  expect(await document.read()).toBe('alpha mine\nbeta\ngamma theirs\n');
});

test('says that the connection is lost and takes no changes until it is back', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', 'alpha\n');
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'alpha' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' kept');
  // The state still says "saved" for a moment after the last key.
  await expect.poll(() => document.read()).toBe('alpha kept\n');
  await expect(page.locator('[data-role="document-state"]')).toHaveText('saved');

  document.stop();
  const banner = page.locator('.aun-banner');
  await expect(banner).toContainText('The connection to aun is lost');
  await expect(page.locator('[data-role="document-state"]')).toHaveText('disconnected');
  await expect(page.locator('.cm-editor')).toHaveClass(/aun-read-only/);
  await page.keyboard.type(' lost');
  await expect(page.locator('.cm-line').first()).toHaveText('alpha kept');
  expect(await document.read()).toBe('alpha kept\n');
});

test('opens other text files with line numbers and syntax colours', async ({ page, workspace }) => {
  const document = await workspace.open('main.go', 'package main\n\nfunc main() {}\n');
  await show(page, document);
  await expect(page.locator('.cm-lineNumbers')).toBeVisible();
  await expect(page.locator('.tok-keyword').first()).toHaveText('package');
  await expect(page.locator('.aun-heading')).toHaveCount(0);
});

test('shows whitespace and line endings on demand', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', 'a b\tc  \r\nnext\n');
  await show(page, document);
  await expect(page.locator('.cm-highlightSpace')).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle whitespace display' }).click();
  await expect(page.locator('.cm-highlightSpace').first()).toBeVisible();
  await expect(page.locator('.cm-highlightTab')).toHaveCount(1);
  await expect(page.locator('.cm-trailingSpace')).toHaveCount(1);
  await expect(page.locator('.cm-line').first().locator('.cm-specialChar')).toHaveText('␍');
  await expect(page.locator('.aun-line-ending')).toHaveCount(2);
  await page.keyboard.press('Alt+w');
  await expect(page.locator('.cm-highlightSpace')).toHaveCount(0);
});

test('follows the system colour scheme', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await page.emulateMedia({ colorScheme: 'dark' });
  await show(page, document);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(13, 17, 23)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('refuses requests without the session token', async ({ page, workspace, request }) => {
  const document = await workspace.open('note.md', sample);
  const origin = new URL(document.address).origin;
  expect((await request.get(`${origin}/`)).status()).toBe(401);
  expect((await request.get(`${origin}/?token=wrong`)).status()).toBe(401);
  expect((await request.get(`${origin}/api/socket`)).status()).toBe(401);
  expect(
    (await request.get(`${origin}/`, { headers: { Host: 'attacker.example' } })).status(),
  ).toBe(403);

  await show(page, document);
  expect(page.url()).toBe(`${origin}/`);
});
