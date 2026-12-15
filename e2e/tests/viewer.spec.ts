import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { expect, show, test } from '../support/aun';
import { startRenderingServer } from '../support/services';

const chain = Array.from(
  { length: 14 },
  (_, index) => `  N${index}[Step number ${index}] --> N${index + 1}[Step number ${index + 1}]`,
).join('\n');

const sample = [
  '# Viewer',
  '',
  'intro',
  '',
  '```mermaid',
  'flowchart LR',
  chain,
  '```',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  '$$',
  'x^2 + y^2',
  '$$',
  '',
  '```mermaid',
  'flowchart TD',
  '  Top --> Bottom',
  '```',
  '',
  'end',
  '',
].join('\n');

const viewer = '.aun-viewer';

async function box(
  locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox();
  if (found === null) {
    throw new Error('the element is not on screen');
  }
  return found;
}

/** The zoom the viewer shows, as a number: 1.25 for "125 %". */
async function zoom(page: Page): Promise<number> {
  const label = (await page.locator('.aun-viewer-zoom').textContent()) ?? '';
  return Number(label.replace(' %', '')) / 100;
}

async function openFirst(page: Page): Promise<Locator> {
  const block = page.locator('.aun-rendered-block[data-language="mermaid"]').first();
  await expect(block.locator('svg')).toBeVisible();
  await block.hover();
  await block.getByRole('button', { name: 'Full screen' }).click();
  const picture = page.locator(`${viewer} .aun-viewer-picture > svg`);
  await expect(picture).toBeVisible();
  return picture;
}

test('offers "Full screen" on a block under the pointer or the cursor', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const diagram = page.locator('.aun-rendered-block[data-language="mermaid"]').first();
  await expect(diagram.locator('svg')).toBeVisible();
  const control = diagram.getByRole('button', { name: 'Full screen' });
  const controls = diagram.locator('.aun-block-actions');
  await page.mouse.move(5, 5);
  await expect(controls).toHaveCSS('opacity', '0');
  await diagram.hover();
  await expect(controls).toHaveCSS('opacity', '1');
  await expect(control).toHaveAttribute('title', /^Show the diagram at the cursor full screen \(/);
  for (const block of ['.aun-table', '.aun-rendered-block[data-language="math"]']) {
    await expect(page.locator(block).getByRole('button', { name: 'Full screen' })).toHaveCount(1);
  }

  // The cursor at the block shows the control as well, and a key opens the viewer.
  await page.mouse.move(5, 5);
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(diagram).toHaveClass(/aun-block-selected/);
  await expect(controls).toHaveCSS('opacity', '1');
  await page.keyboard.press('Alt+Enter');
  await expect(page.locator(`${viewer} .aun-viewer-picture > svg`)).toBeVisible();
  await expect(page.locator('.aun-viewer-position')).toHaveText(/^1 of 4 · mermaid, line 5$/);
});

test('opens a diagram fitted to the window and zooms with keys, buttons and the wheel', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, document);
  const picture = await openFirst(page);
  const stage = await box(page.locator('.aun-viewer-stage'));
  const natural = await picture.evaluate((svg) => {
    const [, , width, height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
    return { width: width ?? 0, height: height ?? 0 };
  });

  // Fitted: the whole picture with 24 pixels to spare on both sides, in the middle.
  const fitted = await box(picture);
  expect(fitted.width).toBeCloseTo(stage.width - 48, 0);
  expect(fitted.x - stage.x).toBeCloseTo(24, 0);
  expect(fitted.y + fitted.height / 2).toBeCloseTo(stage.y + stage.height / 2, 0);
  const fit = fitted.width / natural.width;
  expect(await zoom(page)).toBeCloseTo(fit, 2);

  // The picture stays an SVG that is laid out at the size of the zoom, never a bitmap.
  await page.keyboard.press('1');
  expect(await zoom(page)).toBe(1);
  expect((await box(picture)).width).toBeCloseTo(natural.width, 0);
  expect((await box(picture)).height).toBeCloseTo(natural.height, 0);
  await expect(page.locator(`${viewer} :is(canvas, img)`)).toHaveCount(0);

  await page.keyboard.press('+');
  expect(await zoom(page)).toBe(1.25);
  expect((await box(picture)).width).toBeCloseTo(natural.width * 1.25, 0);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  expect(await zoom(page)).toBe(0.8);
  await page.locator(`${viewer} [data-role="zoom-in"]`).click();
  expect(await zoom(page)).toBe(1);
  await page.locator(`${viewer} [data-role="zoom-out"]`).click();
  expect(await zoom(page)).toBe(0.8);
  await page.locator(`${viewer} [data-role="actual-size"]`).click();
  expect(await zoom(page)).toBe(1);
  await page.keyboard.press('0');
  expect((await box(picture)).width).toBeCloseTo(fitted.width, 0);
  await page.keyboard.press('1');
  await page.locator(`${viewer} [data-role="fit"]`).click();
  expect(await box(picture)).toEqual(fitted);

  // The wheel zooms around the pointer: what is under it stays under it.
  const pointer = { x: fitted.x + fitted.width / 4, y: fitted.y + fitted.height / 2 };
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.wheel(0, -500);
  await expect.poll(() => zoom(page)).toBeGreaterThan(fit * 2);
  const zoomed = await box(picture);
  expect((pointer.x - zoomed.x) / zoomed.width).toBeCloseTo(0.25, 2);
  expect((pointer.y - zoomed.y) / zoomed.height).toBeCloseTo(0.5, 1);
  await page.mouse.wheel(0, 500);
  await expect.poll(async () => (await box(picture)).width).toBeCloseTo(fitted.width, 0);

  // The zoom has limits.
  for (let step = 0; step < 30; step++) {
    await page.keyboard.press('+');
  }
  expect(await zoom(page)).toBe(8);
});

test('moves the picture by dragging and with keys', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, document);
  const picture = await openFirst(page);
  await page.keyboard.press('1');
  const start = await box(picture);

  const moves: [string, number, number][] = [
    ['l', -80, 0],
    ['h', 80, 0],
    ['j', 0, -80],
    ['k', 0, 80],
    ['ArrowRight', -80, 0],
    ['ArrowLeft', 80, 0],
    ['ArrowDown', 0, -80],
    ['ArrowUp', 0, 80],
  ];
  for (const [key, horizontally, vertically] of moves) {
    const before = await box(picture);
    await page.keyboard.press(key);
    const after = await box(picture);
    expect([after.x - before.x, after.y - before.y]).toEqual([horizontally, vertically]);
  }
  expect(await box(picture)).toEqual(start);

  const stage = await box(page.locator('.aun-viewer-stage'));
  const from = { x: stage.x + 300, y: stage.y + 200 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 120, from.y + 60, { steps: 4 });
  await expect(page.locator('.aun-viewer-stage')).toHaveCSS('cursor', 'grabbing');
  await page.mouse.up();
  const dragged = await box(picture);
  expect([dragged.x - start.x, dragged.y - start.y]).toEqual([120, 60]);
  expect(await zoom(page)).toBe(1);

  // However far it is moved, a part of the picture stays in sight.
  for (let step = 0; step < 60; step++) {
    await page.keyboard.press('j');
  }
  const pushed = await box(picture);
  expect(pushed.y + pushed.height).toBeGreaterThan(stage.y);
});

test('goes through the diagrams, formulas and tables of the document', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await openFirst(page);
  const position = page.locator('.aun-viewer-position');
  const previous = page.locator(`${viewer} [data-role="previous"]`);
  const next = page.locator(`${viewer} [data-role="next"]`);
  await expect(position).toHaveText('1 of 4 · mermaid, line 5');
  await expect(previous).toBeDisabled();

  await page.keyboard.press('n');
  await expect(position).toHaveText('2 of 4 · table, line 23');
  await expect(page.locator(`${viewer} .aun-viewer-picture th`).first()).toHaveText('a');
  // A small picture is enlarged to twice its size at most.
  expect(await zoom(page)).toBe(2);
  await next.click();
  await expect(position).toHaveText('3 of 4 · formula, line 27');
  await expect(page.locator(`${viewer} .aun-viewer-picture .katex`).first()).toBeVisible();
  await page.keyboard.press('n');
  await expect(position).toHaveText('4 of 4 · mermaid, line 31');
  await expect(page.locator(`${viewer} .aun-viewer-picture > svg`)).toContainText('Bottom');
  await expect(next).toBeDisabled();
  await page.keyboard.press('n');
  await expect(position).toHaveText('4 of 4 · mermaid, line 31');
  await page.keyboard.press('p');
  await previous.click();
  await expect(position).toHaveText('2 of 4 · table, line 23');

  // Closing leads to the block that was in view last.
  await page.keyboard.press('q');
  await expect(page.locator(viewer)).toHaveCount(0);
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(page.locator('.aun-table')).toHaveClass(/aun-block-selected/);
});

test('returns to the block on Escape and on q', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const diagram = page.locator('.aun-rendered-block[data-language="mermaid"]').first();
  for (const key of ['Escape', 'q']) {
    await openFirst(page);
    await expect(page.locator('.aun-viewer-stage')).toBeFocused();
    await page.keyboard.press(key);
    await expect(page.locator(viewer)).toHaveCount(0);
    await expect(page.locator('.cm-content')).toBeFocused();
    await expect(diagram).toHaveClass(/aun-block-selected/);
    await expect(page.locator('.cm-line.aun-code')).toHaveCount(0);
  }
  expect(await document.read()).toBe(sample);
});

test('draws the diagram anew when the theme or the document changes', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await page.emulateMedia({ colorScheme: 'light' });
  await show(page, document);
  const picture = await openFirst(page);
  const fill = () =>
    picture
      .locator('.node rect')
      .first()
      .evaluate((node) => getComputedStyle(node).fill);
  const light = await fill();
  await page.keyboard.press('+');
  const before = await box(picture);

  await page.keyboard.press('Alt+t');
  await page.keyboard.press('Alt+t');
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', 'dark');
  await expect.poll(fill).not.toBe(light);
  // Zoom and place are kept.
  expect(await box(picture)).toEqual(before);

  await document.write(sample.replace('Step number 0', 'Changed outside'));
  await expect(picture).toContainText('Changed outside');
});

test('opens the diagram at the cursor from the palette and says when there is none', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'end' }).click();
  await page.keyboard.press('ControlOrMeta+Shift+p');
  await page.locator('.aun-palette-input').fill('full screen');
  await page.keyboard.press('Enter');
  await expect(page.locator('.aun-viewer-position')).toHaveText('4 of 4 · mermaid, line 31');
  await page.keyboard.press('Escape');

  const empty = await workspace.open('plain.md', 'No picture here.\n');
  await show(page, empty);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Alt+Enter');
  await expect(page.locator('.aun-notification')).toContainText('has no diagram');
  await expect(page.locator(viewer)).toHaveCount(0);
});

test('shows a diagram that a rendering server drew', async ({ page, workspace }) => {
  const server = await startRenderingServer('d2');
  await workspace.configure(
    `[renderers.d2]\nsource = "server"\nurl = "${server.address}"\nlanguages = ["d2"]\n`,
  );
  const document = await workspace.open('note.md', '```d2\nwidth 3000\n```\n');
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, document);
  const block = page.locator('.aun-rendered-block[data-language="d2"]');
  await expect(block.locator('svg')).toBeVisible();
  await block.hover();
  await block.getByRole('button', { name: 'Full screen' }).click();
  const picture = page.locator(`${viewer} .aun-viewer-picture > svg`);
  await expect(picture).toHaveText('server drew width 3000');
  await page.keyboard.press('1');
  expect((await box(picture)).width).toBe(3000);
  await server.close();
});

test('exports the diagram as SVG to the clipboard and as SVG and PNG files', async ({
  page,
  workspace,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const document = await workspace.open('design.md', sample);
  await page.emulateMedia({ colorScheme: 'light' });
  await show(page, document);
  const picture = await openFirst(page);
  const natural = await picture.evaluate((svg) => {
    const [, , width, height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
    return { width: width ?? 0, height: height ?? 0 };
  });
  // The files have the size of the picture, not of what the zoom shows.
  await page.keyboard.press('+');

  /** The root element of an SVG file and its text, read the way a browser reads the file. */
  const parse = (file: string) =>
    page.evaluate((text) => {
      const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      return {
        name: root.nodeName,
        namespace: root.namespaceURI,
        width: Number(root.getAttribute('width')),
        height: Number(root.getAttribute('height')),
        text: root.textContent,
      };
    }, file);
  const expected = {
    name: 'svg',
    namespace: 'http://www.w3.org/2000/svg',
    width: natural.width,
    height: natural.height,
  };

  await page.locator(`${viewer} [data-role="copy-svg"]`).click();
  await expect(page.locator('.aun-notification')).toContainText('Copied the diagram as SVG.');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  expect(await parse(copied)).toMatchObject(expected);
  expect((await parse(copied)).text).toContain('Step number 14');

  const [svgDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`${viewer} [data-role="save-svg"]`).click(),
  ]);
  expect(svgDownload.suggestedFilename()).toBe('design-diagram-1.svg');
  expect(await readFile(await svgDownload.path(), 'utf8')).toBe(copied);

  const [pngDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`${viewer} [data-role="save-png"]`).click(),
  ]);
  expect(pngDownload.suggestedFilename()).toBe('design-diagram-1.png');
  const image = await readFile(await pngDownload.path());
  expect(image.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  // Twice the size of the picture: width and height open the first chunk of the file.
  expect(image.readUInt32BE(16)).toBe(Math.round(natural.width * 2));
  expect(image.readUInt32BE(20)).toBe(Math.round(natural.height * 2));
  // Drawn, not blank: the file is far larger than an empty picture of that size would be.
  expect(image.length).toBeGreaterThan(20_000);

  // A table is no picture, so there is nothing to export.
  await page.keyboard.press('n');
  await expect(page.locator('.aun-viewer-position')).toHaveText(/table/);
  for (const role of ['copy-svg', 'save-svg', 'save-png']) {
    await expect(page.locator(`${viewer} [data-role="${role}"]`)).toBeDisabled();
  }
});

test('loads the viewer only when it is asked for', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') {
      scripts.push(new URL(request.url()).pathname);
    }
  });
  await show(page, document);
  await expect(page.locator('.aun-rendered-block svg').first()).toBeVisible();
  expect(scripts.filter((path) => path.includes('diagram-viewer'))).toEqual([]);
  await openFirst(page);
  expect(scripts.filter((path) => path.includes('diagram-viewer'))).toHaveLength(1);
});
