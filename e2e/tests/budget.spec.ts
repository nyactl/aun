import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, repositoryRoot, show, test } from '../support/lantern';

interface Budget {
  readonly documentShownMilliseconds: number;
}

const paragraph =
  'Plain prose with *emphasis*, a [link](https://example.com) and `code`, long enough to wrap.';

test('shows a plain Markdown file within the time budget and without optional chunks', async ({
  page,
  workspace,
}) => {
  const budget = JSON.parse(
    await readFile(join(repositoryRoot, 'frontend', 'performance-budget.json'), 'utf8'),
  ) as Budget;
  const sections = Array.from(
    { length: 200 },
    (_, index) => `## Section ${index + 1}\n\n${paragraph}\n\n- one\n- two\n`,
  );
  const document = await workspace.open('long.md', `# Long document\n\n${sections.join('\n')}`);

  const beforeDocument: string[] = [];
  let documentShown = false;
  page.on('request', (request) => {
    if (!documentShown && request.resourceType() === 'script') {
      beforeDocument.push(new URL(request.url()).pathname);
    }
  });
  await page.goto(document.address);
  await expect(page.locator('html')).toHaveAttribute('data-ready', /document|modules/);
  documentShown = true;
  await show(page, document);

  const shownAfter = await page.evaluate(
    () => performance.getEntriesByName('lantern-document-shown')[0]?.startTime ?? Infinity,
  );
  expect(shownAfter).toBeLessThan(budget.documentShownMilliseconds);
  // The document is on screen before any module's own code is asked for.
  expect(
    beforeDocument.filter((path) => /mermaid|plantuml|viz|katex|vim|merge|turndown/i.test(path)),
  ).toEqual([]);
});
