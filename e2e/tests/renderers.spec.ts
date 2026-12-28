import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { expect, aunBinary, editorText, needsModules, show, test } from '../support/aun';
import { packageArchive, startRegistry, startRenderingServer } from '../support/services';

const run = promisify(execFile);

const diagrams = [
  '# Diagrams',
  '',
  '```mermaid',
  'flowchart LR',
  '  Start --> Finish',
  '```',
  '',
  '```plantuml',
  '@startuml',
  'Alice -> Bob : Hello',
  '@enduml',
  '```',
  '',
  '```dot',
  'digraph { first -> second }',
  '```',
  '',
  'Inline $x^2$ and a block:',
  '',
  '$$',
  '\\int_0^1 x',
  '$$',
  '',
].join('\n');

const broken = [
  '# Broken',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> --> B',
  '```',
  '',
  '```dot',
  'digraph {',
  '  a ->',
  '}',
  '```',
  '',
  '```plantuml',
  '@startuml',
  'Alice -> Bob : Hello',
  'this is not valid',
  '@enduml',
  '```',
  '',
  '$$',
  '\\badcommand{2}',
  '$$',
  '',
].join('\n');

/** A stand-in for a mermaid release: same interface, recognizable picture. */
function fakeMermaid(version: string): Buffer {
  return packageArchive({
    'dist/mermaid.esm.min.mjs': `export default {
      initialize() {},
      render: async (identifier, source) => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="40"><text y="20">mermaid ${version}: ' + source.split('\\n')[0] + '</text></svg>',
      }),
    };`,
    'package.json': JSON.stringify({ name: 'mermaid', version }),
  });
}

async function aun(
  ...parameters: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    return { ...(await run(aunBinary(), parameters)), code: 0 };
  } catch (error) {
    const failed = error as { stdout: string; stderr: string; code: number };
    return { stdout: failed.stdout, stderr: failed.stderr, code: failed.code };
  }
}

test('renders mermaid, PlantUML, Graphviz and mathematics offline', async ({
  page,
  workspace,
  context,
}) => {
  needsModules('plantuml', 'graphviz');
  const document = await workspace.open('diagrams.md', diagrams);
  // Everything has to come from the binary itself.
  await context.route(
    (address) => address.hostname !== '127.0.0.1',
    (route) => route.abort(),
  );
  await show(page, document);

  const rendered = (language: string) => page.locator(`.aun-rendered[data-language="${language}"]`);
  await expect(rendered('mermaid').locator('svg')).toContainText('Start');
  await expect(rendered('plantuml').locator('svg')).toContainText('Alice');
  await expect(rendered('dot').locator('svg')).toContainText('second');
  await expect(rendered('math').locator('.katex')).toHaveCount(2);
  await expect(page.locator('.aun-render-failure')).toHaveCount(0);
});

test('loads a renderer only when the document needs it', async ({ page, workspace }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') {
      scripts.push(new URL(request.url()).pathname);
    }
  });
  const document = await workspace.open('note.md', '# No diagrams\n\nJust text.\n');
  await show(page, document);
  await expect(page.locator('.cm-line.aun-heading-1')).toBeVisible();
  expect(scripts.filter((path) => /mermaid|plantuml|viz|katex/i.test(path))).toEqual([]);

  await page.locator('.cm-line', { hasText: 'Just text.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('\n\n```mermaid\nflowchart LR\n  Lazy --> Loaded\n```\n\nafter');
  await expect(page.locator('.aun-rendered[data-language="mermaid"] svg')).toContainText('Lazy');
  expect(scripts.some((path) => /mermaid/i.test(path))).toBe(true);
  expect(scripts.filter((path) => /plantuml|viz|katex/i.test(path))).toEqual([]);
});

test('shows the error of a renderer at the block with its message and line', async ({
  page,
  workspace,
}) => {
  needsModules('plantuml', 'graphviz');
  const document = await workspace.open('broken.md', broken);
  await show(page, document);

  const failure = (language: string) =>
    page.locator(`.aun-rendered[data-language="${language}"] .aun-render-failure`);
  await expect(failure('mermaid')).toContainText('line 2 of the block (line 5 of the file)');
  await expect(failure('mermaid')).toContainText('Parse error');
  await expect(failure('dot')).toContainText('line 3 of the block (line 11 of the file)');
  await expect(failure('dot')).toContainText('syntax error');
  await expect(failure('plantuml')).toContainText('line 3 of the block (line 17 of the file)');
  await expect(failure('plantuml')).toContainText('Syntax Error?');
  await expect(failure('math')).toContainText('(line 22 of the file)');
  await expect(failure('math')).toContainText('Undefined control sequence');
});

test('keeps the last picture while a diagram is edited into an error and back', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open(
    'note.md',
    '```mermaid\nflowchart LR\n  One --> Two\n```\n\nend\n',
  );
  await show(page, document);
  const block = page.locator('.aun-rendered[data-language="mermaid"]');
  await expect(block.locator('svg')).toContainText('Two');

  await block.click();
  await page.locator('.cm-line', { hasText: 'One --> Two' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' -->');
  await expect(block.locator('.aun-render-failure')).toBeVisible();
  await page.keyboard.type(' Three');
  await expect(block.locator('svg')).toContainText('Three');
  await expect(block.locator('.aun-render-failure')).toHaveCount(0);
});

test('aun check reports failing blocks with file and line', async ({ workspace }) => {
  needsModules('plantuml', 'graphviz');
  const good = await workspace.file('good.md', diagrams);
  const bad = await workspace.file('bad.md', broken);
  const configuration = join(workspace.directory, 'configuration.toml');
  await workspace.configure('');

  const passing = await aun('check', '--configuration', configuration, good);
  expect(passing.code).toBe(0);
  expect(passing.stdout).toBe('');
  expect(passing.stderr).toContain('0 of 5 blocks in 1 files failed');

  const failing = await aun('check', '--configuration', configuration, workspace.directory);
  expect(failing.code).toBe(1);
  const lines = failing.stdout.trim().split('\n');
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain(`${bad}:5: mermaid: Parse error`);
  expect(lines[1]).toContain(`${bad}:11: dot: syntax error`);
  expect(lines[2]).toContain(`${bad}:17: plantuml: Syntax Error?`);
  expect(lines[3]).toContain(`${bad}:22: math: KaTeX parse error`);
  expect(failing.stderr).toContain('4 of 9 blocks in 2 files failed');
});

test('aun check renders the blocks at the end of a long file', async ({ workspace }) => {
  const prose = Array.from({ length: 300 }, (_, index) => `Paragraph ${index + 1} of the prose.\n`);
  const lines = [
    ...prose.join('\n').split('\n'),
    '```mermaid',
    'flowchart LR',
    '  A --> --> B',
    '```',
    '',
  ];
  const text = lines.join('\n');
  expect(text.indexOf('```mermaid')).toBeGreaterThan(6000);
  const file = await workspace.file('long.md', text);
  const configuration = join(workspace.directory, 'configuration.toml');
  await workspace.configure('');

  const result = await aun('check', '--configuration', configuration, file);
  expect(result.code).toBe(1);
  expect(result.stdout).toContain(`${file}:${lines.indexOf('```mermaid') + 3}: mermaid: `);
  expect(result.stderr).toContain('1 of 1 blocks in 1 files failed');
});

test('aun check warns about hard-wrapped text and joins it with --fix', async ({ workspace }) => {
  const text = [
    '# Wrapped',
    '',
    'One',
    'two.',
    '',
    '- Three',
    '  four',
    '',
    '```text',
    'five',
    'six',
    '```',
    '',
  ].join('\n');
  const file = await workspace.file('wrapped.md', text);
  const configuration = join(workspace.directory, 'configuration.toml');
  await workspace.configure('');

  const warned = await aun('check', '--configuration', configuration, file);
  expect(warned.code).toBe(0);
  expect(warned.stdout).toBe(
    `${file}:3: warning: hard-wrapped over 2 lines\n${file}:6: warning: hard-wrapped over 2 lines\n`,
  );
  expect(warned.stderr).toContain('2 hard-wrapped texts (--fix joins them)');
  expect(await readFile(file, 'utf8')).toBe(text);

  const fixed = await aun('check', '--fix', '--configuration', configuration, file);
  expect(fixed.code).toBe(0);
  expect(fixed.stdout).toBe('');
  expect(fixed.stderr).toContain('2 hard-wrapped texts joined');
  expect(await readFile(file, 'utf8')).toBe(
    text.replace('One\ntwo.', 'One two.').replace('- Three\n  four', '- Three four'),
  );
});

test('aun update downloads a version that the page then renders with', async ({
  page,
  workspace,
}) => {
  const registry = await startRegistry('mermaid', { '13.0.0': fakeMermaid('13.0.0') });
  const configuration = join(workspace.directory, 'configuration.toml');
  const resolver = `[resolver]\nregistry_url = "${registry.address}"\ncache_directory = "${join(workspace.directory, 'cache')}"\n`;
  await workspace.configure(resolver);

  const updated = await aun('update', '--configuration', configuration, 'mermaid', '13.0.0');
  await registry.close();
  expect(updated.code).toBe(0);
  expect(updated.stdout).toContain('mermaid 13.0.0 is in');
  const unknown = await aun('update', '--configuration', configuration, 'nonsense', '1.0.0');
  expect(unknown.code).toBe(2);

  await workspace.configure(
    `${resolver}\n[renderers.mermaid]\nsource = "cached"\nversion = "13.0.0"\n`,
  );
  const document = await workspace.open('note.md', '```mermaid\nflowchart LR\n  A --> B\n```\n');
  await show(page, document);
  await expect(page.locator('.aun-rendered[data-language="mermaid"] svg')).toHaveText(
    'mermaid 13.0.0: flowchart LR',
  );
});

test('falls back to the bundled renderer when the wanted version is missing', async ({
  page,
  workspace,
}) => {
  await workspace.configure(
    `[resolver]\ncache_directory = "${join(workspace.directory, 'cache')}"\n\n[renderers.mermaid]\nsource = "cached"\nversion = "9.9.9"\n`,
  );
  const document = await workspace.open('note.md', '```mermaid\nflowchart LR\n  A --> B\n```\n');
  await show(page, document);
  const block = page.locator('.aun-rendered[data-language="mermaid"]');
  await expect(block.locator('svg')).toContainText('A');
  await expect(block.locator('.aun-render-notice')).toContainText('aun update mermaid 9.9.9');
});

test('compares the renderer in use with another version side by side', async ({
  page,
  workspace,
}) => {
  needsModules('version-comparison');
  const registry = await startRegistry('mermaid', { '10.9.1': fakeMermaid('10.9.1') });
  await workspace.configure(
    `[resolver]\nregistry_url = "${registry.address}"\ncache_directory = "${join(workspace.directory, 'cache')}"\n`,
  );
  const document = await workspace.open(
    'note.md',
    'intro\n\n```mermaid\nflowchart LR\n  Old --> New\n```\n',
  );
  await show(page, document);
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('Alt+v');

  const current = page.locator('.aun-comparison-pane[data-side="current"]');
  const other = page.locator('.aun-comparison-pane[data-side="other"]');
  await expect(current.locator('svg')).toContainText('Old');
  await page.locator('.aun-comparison-form input').fill('10.9.1');
  await page.keyboard.press('Enter');
  await expect(other.locator('svg')).toHaveText('mermaid 10.9.1: flowchart LR');
  await expect(other.locator('h3')).toHaveText('cached 10.9.1');

  await page.locator('.aun-comparison-form input').fill('1.2.3');
  await page.keyboard.press('Enter');
  await expect(page.locator('.aun-comparison-status')).toContainText(
    'mermaid 1.2.3 is not available',
  );
  await registry.close();
});

test('renders other diagram languages through a rendering server', async ({ page, workspace }) => {
  const server = await startRenderingServer('d2');
  await workspace.configure(
    `[renderers.d2]\nsource = "server"\nurl = "${server.address}"\nlanguages = ["d2"]\n`,
  );
  const document = await workspace.open(
    'note.md',
    '```d2\nleft -> right\n```\n\n```d2\nfine\nbroken\n```\n',
  );
  await show(page, document);
  const blocks = page.locator('.aun-rendered[data-language="d2"]');
  await expect(blocks.first().locator('svg')).toHaveText('server drew left -> right');
  await expect(blocks.nth(1).locator('.aun-render-failure')).toContainText(
    'line 2 of the block (line 7 of the file)',
  );
  await server.close();
});

const blocks = [
  'intro',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  '```mermaid',
  'flowchart LR',
  '  One --> Two',
  '```',
  '',
  '$$',
  'x^2',
  '$$',
  '',
  'end',
  '',
].join('\n');

test('moves the cursor over tables, diagrams and formulas without showing their source', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', blocks);
  await show(page, document);
  const table = page.locator('.aun-table');
  const diagram = page.locator('.aun-rendered[data-language="mermaid"]');
  const formula = page.locator('.aun-rendered-block[data-language="math"]');
  const source = page.locator('.cm-line.aun-table-source, .cm-line.aun-code');
  const selected = page.locator('.aun-block-selected');
  await expect(diagram.locator('svg')).toBeVisible();
  await expect(formula.locator('.katex')).toBeVisible();
  const tops = () =>
    page
      .locator('.aun-table, .aun-rendered-block')
      .evaluateAll((all) => all.map((block) => Math.round(block.getBoundingClientRect().top)));
  const before = await tops();

  await page.locator('.cm-line', { hasText: 'intro' }).click();
  const stops: string[] = [];
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press('ArrowDown');
    await expect(source).toHaveCount(0);
    expect(await tops()).toEqual(before);
    stops.push(
      (await selected.count()) === 0
        ? 'text'
        : await selected.evaluate((block) => block.dataset.language ?? 'table'),
    );
  }
  expect(stops).toEqual(['text', 'table', 'text', 'mermaid', 'text', 'math', 'text', 'text']);
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(page.locator('.cm-line', { hasText: 'end!' })).toBeVisible();

  for (let step = 0; step < 6; step++) {
    await page.keyboard.press('ArrowUp');
    await expect(source).toHaveCount(0);
  }
  await expect(table).toHaveClass(/aun-block-selected/);
  await expect(page.locator('.cm-cursorLayer')).toBeHidden();
  await page.keyboard.press('ArrowLeft');
  await expect(selected).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(table).toHaveClass(/aun-block-selected/);
  await page.keyboard.press('ArrowRight');
  await expect(selected).toHaveCount(0);
  await page.keyboard.type('x');
  expect(await editorText(page)).toBe(
    blocks.replace('| 1 | 2 |\n\n', '| 1 | 2 |\nx\n').replace('end', 'end!'),
  );
});

test('shows the source of a block when asked to and hides it on Escape or on leaving', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', blocks);
  await show(page, document);
  const table = page.locator('.aun-table');
  const diagram = page.locator('.aun-rendered[data-language="mermaid"]');
  const tableSource = page.locator('.cm-line.aun-table-source');
  const code = page.locator('.cm-line.aun-code');
  await expect(diagram.locator('svg')).toBeVisible();

  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(table).toHaveClass(/aun-block-selected/);
  // Enter at a table goes into its cells; its source is behind a button of its own.
  await page.keyboard.press('Enter');
  await expect(table.locator('th textarea')).toBeFocused();
  await expect(tableSource).toHaveCount(0);
  await table.getByRole('button', { name: 'Source' }).click();
  await expect(tableSource).toHaveCount(3);
  await expect(table).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('X');
  await expect(table.locator('th').first()).toHaveText('Xa');
  await page.keyboard.press('Escape');
  await expect(tableSource).toHaveCount(0);
  await expect(table).toHaveClass(/aun-block-selected/);

  // Backspace at a block must not take the whole block away.
  await page.keyboard.press('Backspace');
  await expect(table.locator('td textarea')).toBeFocused();
  expect(await editorText(page)).toBe(blocks.replace('| a |', '| Xa |'));

  await diagram.click();
  await expect(tableSource).toHaveCount(0);
  await expect(code).toHaveCount(4);
  await page.locator('.cm-line', { hasText: 'One --> Two' }).click();
  await expect(code).toHaveCount(4);
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await expect(code).toHaveCount(0);
  await expect(diagram.locator('svg')).toBeVisible();
});

test('keeps room for a diagram until its picture is there', async ({ page, workspace }) => {
  const document = await workspace.open(
    'note.md',
    'before\n\n```mermaid\nflowchart LR\n  One --> Two\n```\n\nafter\n',
  );
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/mermaid/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(document.address);
  const block = page.locator('.aun-rendered-block[data-language="mermaid"]');
  await expect(block).toHaveAttribute('data-state', 'rendering');
  expect((await block.boundingBox())?.height).toBe(200);

  release();
  await expect(block.locator('svg')).toBeVisible();
  await expect(block).toHaveCSS('min-height', '0px');
});

test.describe('a diagram that is wider than the room', () => {
  const pictures = '```d2\nwidth 1200\n```\n\n```d2\nwidth 3000\n```\n\n```d2\nwidth 300\n```\n';

  /** The width of each picture and whether its block scrolls sideways. */
  const measure = (page: Page) =>
    page.locator('.aun-rendered-block .aun-rendered-content').evaluateAll((contents) =>
      contents.map((content) => ({
        room: content.clientWidth,
        width: Math.round(content.querySelector('svg')?.getBoundingClientRect().width ?? 0),
        height: Math.round(content.querySelector('svg')?.getBoundingClientRect().height ?? 0),
        scrolls: content.scrollWidth > content.clientWidth,
        left: Math.round(
          (content.querySelector('svg')?.getBoundingClientRect().left ?? 0) -
            content.getBoundingClientRect().left,
        ),
      })),
    );

  test('is scaled down to fit, but not below the minimum, and scrolls from there', async ({
    page,
    workspace,
  }) => {
    const server = await startRenderingServer('d2');
    await workspace.configure(
      `[renderers.d2]\nsource = "server"\nurl = "${server.address}"\nlanguages = ["d2"]\n`,
    );
    const document = await workspace.open('note.md', pictures);
    await page.setViewportSize({ width: 1440, height: 900 });
    await show(page, document);
    await expect(page.locator('.aun-rendered-block svg')).toHaveCount(3);
    const [fitted, scrolling, small] = await measure(page);
    // A block may take 1000 pixels, 64 of which are its padding.
    expect(fitted).toEqual({ room: 936, width: 936, height: 31, scrolls: false, left: 0 });
    // 60 % of 3000 pixels, starting at the left edge.
    expect(scrolling).toEqual({ room: 936, width: 1800, height: 24, scrolls: true, left: 0 });
    expect(small).toEqual({ room: 936, width: 300, height: 40, scrolls: false, left: 318 });
    await server.close();
  });

  test('keeps the scale the configuration asks for', async ({ page, workspace }) => {
    const server = await startRenderingServer('d2');
    await workspace.configure(
      `[editor]\ndiagram_minimum_scale_percent = 100\n\n[renderers.d2]\nsource = "server"\nurl = "${server.address}"\nlanguages = ["d2"]\n`,
    );
    const document = await workspace.open('note.md', pictures);
    await page.setViewportSize({ width: 1440, height: 900 });
    await show(page, document);
    await expect(page.locator('.aun-rendered-block svg')).toHaveCount(3);
    expect((await measure(page)).map(({ width, scrolls }) => ({ width, scrolls }))).toEqual([
      { width: 1200, scrolls: true },
      { width: 3000, scrolls: true },
      { width: 300, scrolls: false },
    ]);
    await server.close();
  });
});

test.describe('the look of mermaid diagrams', () => {
  const diagram = '```mermaid\nflowchart LR\n  One --> Two\n```\n';

  async function nodeColours(page: Page): Promise<{ fill: string; text: string; font: string }> {
    const block = page.locator('.aun-rendered[data-language="mermaid"]');
    await expect(block.locator('svg')).toContainText('One');
    return block.locator('svg').evaluate((picture) => {
      const node = picture.querySelector('.node rect, .node polygon, .node path');
      const label = picture.querySelector('.nodeLabel, .node text');
      if (node === null || label === null) {
        throw new Error('the diagram has no node');
      }
      return {
        fill: getComputedStyle(node).fill,
        text: getComputedStyle(label).color,
        font: getComputedStyle(label).fontFamily,
      };
    });
  }

  test('is that of the page in both themes', async ({ page, workspace }) => {
    const document = await workspace.open('note.md', diagram);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(document.address);
    const prose = await page
      .locator('.cm-content')
      .evaluate((content) => getComputedStyle(content).fontFamily);
    expect(await nodeColours(page)).toEqual({
      fill: 'rgb(239, 242, 245)',
      text: 'rgb(31, 35, 40)',
      font: prose,
    });

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(async () => (await nodeColours(page)).text).toBe('rgb(240, 246, 252)');
    expect((await nodeColours(page)).fill).toBe('rgb(1, 4, 9)');
  });

  test("is mermaid's own when the configuration asks for it", async ({ page, workspace }) => {
    await workspace.configure('[renderers.mermaid]\ntheme = "default"\n');
    const document = await workspace.open('note.md', diagram);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(document.address);
    expect((await nodeColours(page)).fill).toBe('rgb(236, 236, 255)');
  });
});
