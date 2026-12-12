import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, lanternBinary, show, test } from '../support/lantern';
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

async function lantern(
  ...parameters: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    return { ...(await run(lanternBinary, parameters)), code: 0 };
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
  const document = await workspace.open('diagrams.md', diagrams);
  // Everything has to come from the binary itself.
  await context.route(
    (address) => address.hostname !== '127.0.0.1',
    (route) => route.abort(),
  );
  await show(page, document);

  const rendered = (language: string) =>
    page.locator(`.lantern-rendered[data-language="${language}"]`);
  await expect(rendered('mermaid').locator('svg')).toContainText('Start');
  await expect(rendered('plantuml').locator('svg')).toContainText('Alice');
  await expect(rendered('dot').locator('svg')).toContainText('second');
  await expect(rendered('math').locator('.katex')).toHaveCount(2);
  await expect(page.locator('.lantern-render-failure')).toHaveCount(0);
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
  await expect(page.locator('.cm-line.lantern-heading-1')).toBeVisible();
  expect(scripts.filter((path) => /mermaid|plantuml|viz|katex/i.test(path))).toEqual([]);

  await page.locator('.cm-line', { hasText: 'Just text.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('\n\n```mermaid\nflowchart LR\n  Lazy --> Loaded\n```\n\nafter');
  await expect(page.locator('.lantern-rendered[data-language="mermaid"] svg')).toContainText(
    'Lazy',
  );
  expect(scripts.some((path) => /mermaid/i.test(path))).toBe(true);
  expect(scripts.filter((path) => /plantuml|viz|katex/i.test(path))).toEqual([]);
});

test('shows the error of a renderer at the block with its message and line', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('broken.md', broken);
  await show(page, document);

  const failure = (language: string) =>
    page.locator(`.lantern-rendered[data-language="${language}"] .lantern-render-failure`);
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
  const block = page.locator('.lantern-rendered[data-language="mermaid"]');
  await expect(block.locator('svg')).toContainText('Two');

  await block.click();
  await page.locator('.cm-line', { hasText: 'One --> Two' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' -->');
  await expect(block.locator('.lantern-render-failure')).toBeVisible();
  await page.keyboard.type(' Three');
  await expect(block.locator('svg')).toContainText('Three');
  await expect(block.locator('.lantern-render-failure')).toHaveCount(0);
});

test('lantern check reports failing blocks with file and line', async ({ workspace }) => {
  const good = await workspace.file('good.md', diagrams);
  const bad = await workspace.file('bad.md', broken);
  const configuration = join(workspace.directory, 'configuration.toml');
  await workspace.configure('');

  const passing = await lantern('check', '--configuration', configuration, good);
  expect(passing.code).toBe(0);
  expect(passing.stdout).toBe('');
  expect(passing.stderr).toContain('0 of 5 blocks in 1 files failed');

  const failing = await lantern('check', '--configuration', configuration, workspace.directory);
  expect(failing.code).toBe(1);
  const lines = failing.stdout.trim().split('\n');
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain(`${bad}:5: mermaid: Parse error`);
  expect(lines[1]).toContain(`${bad}:11: dot: syntax error`);
  expect(lines[2]).toContain(`${bad}:17: plantuml: Syntax Error?`);
  expect(lines[3]).toContain(`${bad}:22: math: KaTeX parse error`);
  expect(failing.stderr).toContain('4 of 9 blocks in 2 files failed');
});

test('lantern update downloads a version that the page then renders with', async ({
  page,
  workspace,
}) => {
  const registry = await startRegistry('mermaid', { '13.0.0': fakeMermaid('13.0.0') });
  const configuration = join(workspace.directory, 'configuration.toml');
  const resolver = `[resolver]\nregistry_url = "${registry.address}"\ncache_directory = "${join(workspace.directory, 'cache')}"\n`;
  await workspace.configure(resolver);

  const updated = await lantern('update', '--configuration', configuration, 'mermaid', '13.0.0');
  await registry.close();
  expect(updated.code).toBe(0);
  expect(updated.stdout).toContain('mermaid 13.0.0 is in');
  const unknown = await lantern('update', '--configuration', configuration, 'nonsense', '1.0.0');
  expect(unknown.code).toBe(2);

  await workspace.configure(
    `${resolver}\n[renderers.mermaid]\nsource = "cached"\nversion = "13.0.0"\n`,
  );
  const document = await workspace.open('note.md', '```mermaid\nflowchart LR\n  A --> B\n```\n');
  await show(page, document);
  await expect(page.locator('.lantern-rendered[data-language="mermaid"] svg')).toHaveText(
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
  const block = page.locator('.lantern-rendered[data-language="mermaid"]');
  await expect(block.locator('svg')).toContainText('A');
  await expect(block.locator('.lantern-render-notice')).toContainText(
    'lantern update mermaid 9.9.9',
  );
});

test('compares the renderer in use with another version side by side', async ({
  page,
  workspace,
}) => {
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

  const current = page.locator('.lantern-comparison-pane[data-side="current"]');
  const other = page.locator('.lantern-comparison-pane[data-side="other"]');
  await expect(current.locator('svg')).toContainText('Old');
  await page.locator('.lantern-comparison-form input').fill('10.9.1');
  await page.keyboard.press('Enter');
  await expect(other.locator('svg')).toHaveText('mermaid 10.9.1: flowchart LR');
  await expect(other.locator('h3')).toHaveText('cached 10.9.1');

  await page.locator('.lantern-comparison-form input').fill('1.2.3');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lantern-comparison-status')).toContainText(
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
  const blocks = page.locator('.lantern-rendered[data-language="d2"]');
  await expect(blocks.first().locator('svg')).toHaveText('server drew left -> right');
  await expect(blocks.nth(1).locator('.lantern-render-failure')).toContainText(
    'line 2 of the block (line 7 of the file)',
  );
  await server.close();
});
