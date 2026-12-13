import type { Page } from '@playwright/test';
import { expect, needsModules, show, test } from '../support/aun';

const sample = '# Title\n\nSome *emphasis* and a [link](https://example.com).\n\n- one\n- two\n';

const light = 'rgb(255, 255, 255)';
const dark = 'rgb(13, 17, 23)';

const themeSwitch = (page: Page) => page.locator('[data-role="theme-switch"]');

async function expectTheme(page: Page, mode: string, background: string): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', mode);
  await expect(page.locator('body')).toHaveCSS('background-color', background);
  await expect(page.locator('.cm-editor')).toHaveCSS('background-color', background);
}

test('cycles the theme through auto, light and dark with the toolbar control', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await page.emulateMedia({ colorScheme: 'dark' });
  await show(page, document);

  await expect(page.getByRole('toolbar', { name: 'View' })).toContainText('¶');
  await expectTheme(page, 'auto', dark);
  await expect(themeSwitch(page)).toHaveAccessibleName('Theme: auto, follows the system');
  await expect(themeSwitch(page)).toHaveAttribute('title', /^Theme: auto, follows the system \(/);

  await themeSwitch(page).click();
  await expectTheme(page, 'light', light);
  await expect(themeSwitch(page)).toHaveAccessibleName('Theme: light');

  await themeSwitch(page).click();
  await expectTheme(page, 'dark', dark);
  await expect(themeSwitch(page)).toHaveAccessibleName('Theme: dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expectTheme(page, 'dark', dark);

  await themeSwitch(page).click();
  await expectTheme(page, 'auto', light);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectTheme(page, 'auto', dark);
});

test('switches the theme with its shortcut and from the palette', async ({ page, workspace }) => {
  const document = await workspace.open('note.md', sample);
  await page.emulateMedia({ colorScheme: 'dark' });
  await show(page, document);
  await page.locator('.cm-content').click();

  await page.keyboard.press('Alt+t');
  await expectTheme(page, 'light', light);

  await page.keyboard.press('ControlOrMeta+Shift+p');
  await page.locator('.aun-palette-input').fill('theme');
  await expect(page.locator('.aun-palette-item')).toHaveText(/Switch the theme: auto, light, dark/);
  await page.keyboard.press('Enter');
  await expectTheme(page, 'dark', dark);
});

test('keeps the chosen theme across reloads and across runs', async ({ page, workspace }) => {
  const first = await workspace.open('first.md', sample);
  await page.emulateMedia({ colorScheme: 'light' });
  await show(page, first);
  await themeSwitch(page).click();
  await themeSwitch(page).click();
  await expectTheme(page, 'dark', dark);

  await page.reload();
  await expectTheme(page, 'dark', dark);

  // Another run listens on another port and still finds the choice, and its
  // server writes it into the page, so that no other theme shows first.
  const second = await workspace.open('second.md', sample);
  expect(new URL(second.address).port).not.toBe(new URL(first.address).port);
  await show(page, second);
  await expectTheme(page, 'dark', dark);
  const served = await page.request.get(new URL(second.address).origin + '/');
  expect(await served.text()).toContain('<html data-theme-mode="dark"');
});

test('starts with the configured theme until another is chosen', async ({ page, workspace }) => {
  await workspace.configure('[editor]\ntheme = "dark"\n');
  const document = await workspace.open('note.md', sample);
  await page.emulateMedia({ colorScheme: 'light' });
  const colours: string[] = [];
  await page.exposeFunction('reportBackground', (colour: string) => colours.push(colour));
  // Reads the background at the first frame, before the page's own scripts ran.
  await page.addInitScript(() => {
    requestAnimationFrame(() => {
      const page = window as unknown as { reportBackground: (colour: string) => void };
      page.reportBackground(getComputedStyle(window.document.documentElement).backgroundColor);
      page.reportBackground(getComputedStyle(window.document.body).backgroundColor);
    });
  });
  await show(page, document);
  await expectTheme(page, 'dark', dark);
  expect(colours).toContain(dark);
  expect(colours).not.toContain(light);

  await themeSwitch(page).click();
  await expectTheme(page, 'auto', light);
});

test('draws diagrams, mathematics and code anew in the colours of the theme', async ({
  page,
  workspace,
}) => {
  needsModules('plantuml', 'graphviz');
  const document = await workspace.open(
    'diagrams.md',
    [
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
      'Inline $x^2$ here.',
      '',
      '```js',
      'const answer = 42;',
      '```',
      '',
    ].join('\n'),
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await show(page, document);

  const rendered = (language: string) => page.locator(`.aun-rendered[data-language="${language}"]`);
  const markup = (language: string) =>
    rendered(language)
      .locator('svg')
      .first()
      .evaluate((picture) => picture.outerHTML);
  const languages = ['mermaid', 'plantuml', 'dot'];
  for (const language of languages) {
    await expect(rendered(language).locator('svg').first()).toBeVisible();
  }
  const lightForeground = 'rgb(31, 35, 40)';
  const darkForeground = 'rgb(240, 246, 252)';
  const graphOutline = rendered('dot').locator('svg ellipse').first();
  const keyword = page.locator('.cm-line.aun-code .tok-keyword').first();
  await expect(graphOutline).toHaveAttribute('stroke', '#1f2328');
  await expect(rendered('math').locator('.katex')).toHaveCSS('color', lightForeground);
  await expect(keyword).toHaveCSS('color', 'rgb(207, 34, 46)');
  const before = new Map<string, string>();
  for (const language of languages) {
    before.set(language, await markup(language));
  }

  await themeSwitch(page).click();
  await themeSwitch(page).click();
  await expectTheme(page, 'dark', dark);
  await expect(graphOutline).toHaveAttribute('stroke', '#f0f6fc');
  for (const language of languages) {
    await expect.poll(() => markup(language)).not.toBe(before.get(language));
  }
  await expect(rendered('math').locator('.katex')).toHaveCSS('color', darkForeground);
  await expect(keyword).toHaveCSS('color', 'rgb(255, 123, 114)');
  await expect(page.locator('.aun-render-failure')).toHaveCount(0);

  await themeSwitch(page).click();
  await expectTheme(page, 'auto', light);
  await expect(graphOutline).toHaveAttribute('stroke', '#1f2328');
  for (const language of languages) {
    await expect.poll(() => markup(language)).toBe(before.get(language));
  }
});

test('changes the font size with the toolbar, the shortcuts and keeps it', async ({
  page,
  workspace,
}) => {
  const document = await workspace.open('note.md', sample);
  await show(page, document);
  const text = page.locator('.cm-line', { hasText: 'emphasis' });
  await expect(text).toHaveCSS('font-size', '17px');
  await expect(text).toHaveCSS('line-height', '27.2px');

  await page.locator('[data-role="increase-font-size"]').click();
  await expect(text).toHaveCSS('font-size', '18px');
  await page.locator('[data-role="decrease-font-size"]').click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Alt+Minus');
  await page.keyboard.press('Alt+Minus');
  await expect(text).toHaveCSS('font-size', '15px');
  await page.keyboard.press('Alt+Equal');
  await expect(text).toHaveCSS('font-size', '16px');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'modules');
  await expect(text).toHaveCSS('font-size', '16px');

  await page.keyboard.press('ControlOrMeta+Shift+p');
  await page.locator('.aun-palette-input').fill('font size');
  await expect(page.locator('.aun-palette-item')).toHaveCount(3);
  await page.locator('.aun-palette-input').fill('reset the font');
  await page.keyboard.press('Enter');
  await expect(text).toHaveCSS('font-size', '17px');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Alt+Equal');
  await page.keyboard.press('Alt+0');
  await expect(text).toHaveCSS('font-size', '17px');
});

test('takes font, font size and line width from the configuration', async ({ page, workspace }) => {
  await workspace.configure(
    [
      '[editor]',
      'font_family = "Georgia, serif"',
      'code_font_family = "Courier, monospace"',
      'font_size_pixels = 20',
      'line_width_characters = 50',
      '',
    ].join('\n'),
  );
  const document = await workspace.open('note.md', `${sample}\n\`\`\`\ncode\n\`\`\`\n`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, document);
  const text = page.locator('.cm-line', { hasText: 'emphasis' });
  await expect(text).toHaveCSS('font-size', '20px');
  await expect(text).toHaveCSS('font-family', 'Georgia, serif');
  await expect(page.locator('.cm-line.aun-code').first()).toHaveCSS(
    'font-family',
    'Courier, monospace',
  );
  // 50 characters of 0.48 of the font size each.
  await expect(text).toHaveCSS('width', '480px');
});

test('sets a line of the default view to about 72 characters', async ({ page, workspace }) => {
  const sentence = 'The harbour master keeps a ledger of every arrival and departure. ';
  const document = await workspace.open('note.md', `${sentence.repeat(12)}\n`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, document);
  const charactersPerLine = await page
    .locator('.cm-line')
    .first()
    .evaluate((line) => {
      const range = window.document.createRange();
      range.selectNodeContents(line);
      const rows = new Set([...range.getClientRects()].map((box) => Math.round(box.top)));
      // The last row is on average half full.
      return line.textContent.length / (rows.size - 0.5);
    });
  expect(charactersPerLine).toBeGreaterThan(68);
  expect(charactersPerLine).toBeLessThan(78);
});

for (const fontSizePixels of [16, 17, 19]) {
  test(`keeps every line where it is when the cursor shows its source, at ${fontSizePixels} pixels`, async ({
    page,
    workspace,
  }) => {
    await workspace.configure(`[editor]\nfont_size_pixels = ${fontSizePixels}\n`);
    const lines = [
      '# Title',
      '',
      'Some *emphasis*, **strong**, `code` and a [link](https://example.com).',
      '',
      '## Section',
      '',
      '- one',
      '- [ ] task',
      '',
      '1. first',
      '',
      '> quoted',
      '',
      '---',
      '',
      'Last $x^2$ line with ~~struck~~ text.',
      '',
      '```js',
      'const answer = 42;',
      '```',
      '',
    ];
    const document = await workspace.open('note.md', lines.join('\n'));
    await show(page, document);
    // Measured from the first line, so that scrolling makes no difference.
    const tops = () =>
      page.locator('.cm-line').evaluateAll((all) => {
        const first = all[0]?.getBoundingClientRect().top ?? 0;
        return all.map((line) => Math.round((line.getBoundingClientRect().top - first) * 10));
      });
    await expect(page.locator('.aun-rendered[data-language="math"] .katex')).toBeVisible();
    await page.locator('.aun-status').click();
    const rendered = await tops();
    expect(rendered).toHaveLength(lines.length);

    await page.locator('.cm-line').first().click();
    await page.keyboard.press('ControlOrMeta+Home');
    for (let index = 0; index < lines.length; index++) {
      expect(await tops(), `cursor in line ${index + 1}: ${lines[index]}`).toEqual(rendered);
      await page.keyboard.press('ArrowDown');
    }
  });
}

test('keeps the text of every line where it is sideways when the cursor shows its source', async ({
  page,
  workspace,
}) => {
  const lines = [
    '# Title',
    '',
    'Plain paragraph.',
    '',
    '### Section ###',
    '',
    '- item',
    '- [ ] open task',
    '  - [x] nested done task',
    '',
    '1. first',
    '',
    '> quoted',
    '> > nested quote',
    '> - [ ] quoted task',
    '',
    '> [!NOTE]',
    '> alert body',
    '',
  ];
  const words = ['Title', 'Plain', 'Section', 'item', 'open', 'nested', 'first', 'quoted'];
  const document = await workspace.open('note.md', lines.join('\n'));
  await show(page, document);
  /** The left edge of the first occurrence of every word in the document, and of every checkbox. */
  const lefts = () =>
    page.locator('.cm-content').evaluate((content, wanted) => {
      const page = content.ownerDocument;
      const found: number[] = [];
      for (const word of wanted) {
        const walker = page.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const index = (node.textContent ?? '').indexOf(word);
          if (index !== -1) {
            const range = page.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + word.length);
            found.push(Math.round(range.getBoundingClientRect().left * 10));
            break;
          }
        }
      }
      for (const box of content.querySelectorAll('.aun-task-checkbox')) {
        found.push(Math.round(box.getBoundingClientRect().left * 10));
      }
      return found;
    }, words);
  await page.locator('.aun-status').click();
  const rendered = await lefts();
  expect(rendered).toHaveLength(words.length + 3);

  await page.locator('.cm-line').first().click();
  await page.keyboard.press('ControlOrMeta+Home');
  const shown = new Set<string>();
  for (let index = 0; index < lines.length; index++) {
    expect(await lefts(), `cursor in line ${index + 1}: ${lines[index]}`).toEqual(rendered);
    for (const mark of await page.locator('.aun-hanging-mark').allTextContents()) {
      shown.add(mark);
    }
    await page.keyboard.press('ArrowDown');
  }
  // Every kind of mark did show, to the left of the text it belongs to.
  expect([...shown].sort()).toEqual(
    ['# ', '### ', '- [ ]', '- [x]', '> ', '> > ', '> - [ ]'].sort(),
  );
});

test('gives code files readable line numbers in the dark theme', async ({ page, workspace }) => {
  const document = await workspace.open('script.py', 'print("hello")\n');
  await page.emulateMedia({ colorScheme: 'dark' });
  await show(page, document);
  await expect(page.locator('.cm-gutters')).toHaveCSS('background-color', dark);
  await expect(page.locator('.cm-line').first()).toHaveCSS('font-size', '13.6px');
});
