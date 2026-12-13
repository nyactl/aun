import { modeName } from '../src/modules/vim-mode/index';
import { hexadecimal, themeVariables } from '../src/modules/mermaid/page-theme';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSupport } from '../src/core/markdown/language';
import { collectAlerts } from '../src/modules/alert-folding/index';
import { findAll } from '../src/modules/character-checks/index';
import {
  countLineEndings,
  describeFile,
  findInvisible,
} from '../src/modules/character-checks/findings';
import { codeOf } from '../src/modules/code-blocks/index';
import { filterTitles } from '../src/modules/command-palette/filter';
import { abbreviations, previewAt } from '../src/modules/hover-preview/lookup';
import { collectHeadings, headingAt } from '../src/modules/outline/headings';
import { htmlToMarkdown } from '../src/modules/paste-markdown/convert';
import { isRichText, linkOver } from '../src/modules/paste-markdown/index';
import { focusedLines } from '../src/modules/reading-mode/index';
import { toggleChange } from '../src/modules/task-toggle/index';
import { countWords, describeCount, readingMinutes } from '../src/modules/word-count/count';

function markdownState(text: string, cursor = 0): EditorState {
  const state = EditorState.create({
    doc: text,
    selection: EditorSelection.cursor(cursor),
    extensions: [EditorState.lineSeparator.of('\n'), markdownSupport(null)],
  });
  ensureSyntaxTree(state, text.length, 5000);
  return state;
}

const nonBreakingSpace = String.fromCharCode(0xa0);
const zeroWidthSpace = String.fromCharCode(0x200b);
const byteOrderMark = String.fromCharCode(0xfeff);
const leftQuote = String.fromCharCode(0x201c);
const rightQuote = String.fromCharCode(0x201d);

describe('the name of the Vim mode', () => {
  it('is the one Vim shows', () => {
    expect(modeName({ mode: 'normal' })).toBe('NORMAL');
    expect(modeName({ mode: 'insert', subMode: '' })).toBe('INSERT');
    expect(modeName({ mode: 'visual', subMode: 'linewise' })).toBe('VISUAL LINE');
    expect(modeName({ mode: 'visual', subMode: 'blockwise' })).toBe('VISUAL BLOCK');
  });
});

describe('the mermaid page theme', () => {
  it('turns the colours the browser reports into the form mermaid reads', () => {
    expect(hexadecimal('rgb(31, 35, 40)')).toBe('#1f2328');
    expect(hexadecimal('rgba(13 17 23 / 0.5)')).toBe('#0d1117');
    expect(hexadecimal('#ffffff')).toBe('#ffffff');
  });

  it('draws nodes, lines and text in the colours of the page', () => {
    const variables = themeVariables(
      {
        foreground: '#1f2328',
        foregroundMuted: '#59636e',
        background: '#ffffff',
        backgroundInset: '#eff2f5',
        border: '#d1d9e0',
      },
      'Inter, sans-serif',
      false,
    );
    expect(variables).toMatchObject({
      darkMode: false,
      fontFamily: 'Inter, sans-serif',
      background: '#ffffff',
      primaryColor: '#eff2f5',
      primaryTextColor: '#1f2328',
      lineColor: '#59636e',
    });
  });
});

describe('word count', () => {
  it('counts words, not markup or punctuation', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('# Title\n\nTwo words, and **three** more - 42.')).toBe(7);
  });

  it('rounds the reading time and never shows zero for some text', () => {
    expect(readingMinutes(0, 200)).toBe(0);
    expect(readingMinutes(20, 200)).toBe(1);
    expect(readingMinutes(500, 200)).toBe(3);
    expect(describeCount(1200, 200, false)).toBe('1,200 words · 6 min read');
    expect(describeCount(1, 200, true)).toBe('1 word selected');
  });
});

describe('task toggle', () => {
  it('flips only the marker character', () => {
    expect(toggleChange({ from: 10, text: '- [ ] open' })).toEqual({
      from: 13,
      to: 14,
      insert: 'x',
    });
    expect(toggleChange({ from: 0, text: '  1. [X] done' })).toEqual({
      from: 6,
      to: 7,
      insert: ' ',
    });
    expect(toggleChange({ from: 0, text: '> * [x] quoted' })).toEqual({
      from: 5,
      to: 6,
      insert: ' ',
    });
  });

  it('leaves other lines alone', () => {
    expect(toggleChange({ from: 0, text: '- plain item' })).toBeNull();
    expect(toggleChange({ from: 0, text: '[ ] no list mark' })).toBeNull();
  });
});

describe('command palette filter', () => {
  const titles = ['Save', 'Toggle the outline', 'Toggle whitespace display', 'Undo'];

  it('lists everything for an empty query', () => {
    expect(filterTitles(titles, '  ')).toEqual([0, 1, 2, 3]);
  });

  it('needs every word and puts prefix matches first', () => {
    expect(filterTitles(titles, 'toggle out')).toEqual([1]);
    expect(filterTitles(titles, 'o')).toEqual([1, 2, 3]);
    expect(filterTitles(titles, 'white')).toEqual([2]);
    expect(filterTitles(titles, 'nothing')).toEqual([]);
  });
});

describe('outline headings', () => {
  const text =
    '# One\n\ntext\n\n## Two\n\nmore\n\nThree\n=====\n\nend\n\n```\n# not a heading\n```\n';

  it('finds headings with the extent of their sections', () => {
    const state = markdownState(text);
    const headings = collectHeadings(state);
    expect(headings.map(({ level, title }) => [level, title])).toEqual([
      [1, 'One'],
      [2, 'Two'],
      [1, 'Three'],
    ]);
    const [one, two, three] = headings;
    expect(state.sliceDoc(one?.lineEnd, one?.sectionEnd)).toBe('\n\ntext\n\n## Two\n\nmore\n');
    expect(state.sliceDoc(two?.lineEnd, two?.sectionEnd)).toBe('\n\nmore\n');
    expect(three?.sectionEnd).toBe(text.length);
  });

  it('knows which section a position is in', () => {
    const headings = collectHeadings(markdownState(`intro\n\n${text}`));
    expect(headingAt(headings, 0)).toBe(-1);
    expect(headingAt(headings, 10)).toBe(0);
    expect(headingAt(headings, text.length)).toBe(2);
  });
});

describe('character checks', () => {
  it('names invisible characters and the byte order mark', () => {
    const findings = findInvisible(`${byteOrderMark}a${nonBreakingSpace}b${zeroWidthSpace}`);
    expect(findings.map(({ from, description }) => [from, description])).toEqual([
      [0, 'Byte order mark (U+FEFF) at the start of the file'],
      [2, 'Non-breaking space (U+00A0)'],
      [4, 'Zero-width space (U+200B)'],
    ]);
  });

  it('flags curly quotes in code only', () => {
    const text = `${leftQuote}prose${rightQuote} and \`${leftQuote}code${rightQuote}\`\n\n\`\`\`\nx = ${leftQuote}y${rightQuote}\n\`\`\`\n`;
    const markdown = findAll(markdownState(text), true);
    expect(markdown).toHaveLength(4);
    expect(markdown.every((finding) => finding.description.includes('Curly quote'))).toBe(true);
    expect(markdown[0]?.from).toBe(text.indexOf('`') + 1);
    expect(findAll(markdownState(text), false)).toHaveLength(6);
  });

  it('describes encoding and line endings', () => {
    expect(countLineEndings('a\nb\r\nc\n')).toEqual({ lineFeed: 2, carriageReturnLineFeed: 1 });
    expect(describeFile('a\nb\n')).toEqual({ label: 'UTF-8 · LF', warning: null });
    expect(describeFile('a\r\nb\r\n').label).toBe('UTF-8 · CRLF');
    expect(describeFile(`${byteOrderMark}a`).label).toBe('UTF-8 with BOM · LF');
    const mixed = describeFile('a\nb\r\nc\n');
    expect(mixed.label).toBe('UTF-8 · mixed line endings');
    expect(mixed.warning).toBe('2 lines end with LF and 1 with CRLF');
  });
});

describe('paste as Markdown', () => {
  it('converts rich text to clean Markdown', () => {
    const html =
      '<meta charset="utf-8"><h2>Title</h2><p>Some <strong>bold</strong>, <em>italic</em> and a <a href="https://example.com/">link</a>.</p>' +
      '<ul><li>one</li><li>two</li></ul><script>alert(1)</script>';
    expect(htmlToMarkdown(html)).toBe(
      '## Title\n\nSome **bold**, *italic* and a [link](https://example.com/).\n\n- one\n- two',
    );
  });

  it('converts tables, task lists, strikethrough and code blocks', () => {
    expect(
      htmlToMarkdown(
        '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
      ),
    ).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |');
    expect(htmlToMarkdown('<p><del>gone</del></p>')).toMatch(/^~+gone~+$/);
    expect(htmlToMarkdown('<pre><code class="language-go">fmt.Println("```")\n</code></pre>')).toBe(
      '````go\nfmt.Println("```")\n````',
    );
  });

  it('drops styling wrappers and non-breaking spaces', () => {
    expect(
      htmlToMarkdown(
        `<b style="font-weight:normal"><span style="color:red">plain</span>${nonBreakingSpace}text</b>`,
      ),
    ).toBe('plain text');
  });

  it('tells rich text from code that an editor only coloured', () => {
    expect(isRichText('<p>Just <b>bold</b></p>')).toBe(true);
    expect(isRichText('<div><span style="color:#000">const x = 1;</span></div>')).toBe(false);
    expect(isRichText('<div class="monaco-editor"><b>x</b></div>')).toBe(false);
  });

  it('turns selected text into a link when an address is pasted over it', () => {
    expect(linkOver('the manual', 'https://example.com/manual')).toBe(
      '[the manual](https://example.com/manual)',
    );
    expect(linkOver('site', ' www.example.com\n')).toBe('[site](https://www.example.com)');
    expect(linkOver('', 'https://example.com')).toBeNull();
    expect(linkOver('two\nlines', 'https://example.com')).toBeNull();
    expect(linkOver('[linked]', 'https://example.com')).toBeNull();
    expect(linkOver('words', 'not an address')).toBeNull();
  });
});

describe('hover preview', () => {
  const text = [
    'A [link](https://example.com/a) and a [reference][ref] and <https://example.org>.',
    '',
    'A footnote[^note] and a missing one[^none]. HTML and XHTML.',
    '',
    '*[HTML]: Hypertext Markup Language',
    '',
    '[ref]: https://example.net/ref',
    '[^note]: The footnote text.',
    '',
    '`[code](not-a-link)`',
  ].join('\n');
  const state = markdownState(text);
  const at = (needle: string, offset = 1) => previewAt(state, text.indexOf(needle) + offset);

  it('shows where links go', () => {
    expect(at('[link]')).toMatchObject({ kind: 'link', text: 'https://example.com/a' });
    expect(at('[reference]')).toMatchObject({ kind: 'link', text: 'https://example.net/ref' });
    expect(at('<https://example.org>', 3)).toMatchObject({ text: 'https://example.org' });
  });

  it('shows the text of a footnote', () => {
    expect(at('[^note]', 2)).toMatchObject({ kind: 'footnote', text: 'The footnote text.' });
    expect(at('[^none]', 2)?.text).toContain('not defined');
  });

  it('explains abbreviations as whole words', () => {
    expect(abbreviations(text)).toEqual(new Map([['HTML', 'Hypertext Markup Language']]));
    expect(at('HTML and')).toMatchObject({
      kind: 'abbreviation',
      text: 'Hypertext Markup Language',
    });
    expect(at('XHTML', 2)).toBeNull();
  });

  it('shows nothing in code or plain text', () => {
    expect(at('[code]', 2)).toBeNull();
    expect(at('A footnote')).toBeNull();
  });
});

describe('alert folding', () => {
  it('finds alerts that have a body', () => {
    const text =
      '> [!NOTE]\n> body\n> more\n\n> plain quote\n\n> [!TIP]\n\n- item\n  > [!WARNING]\n  > nested\n';
    const state = markdownState(text);
    const alerts = collectAlerts(state);
    expect(alerts.map((alert) => state.sliceDoc(alert.titleEnd, alert.to))).toEqual([
      '\n> body\n> more',
      '\n  > nested',
    ]);
  });
});

describe('code blocks', () => {
  function code(text: string): string {
    const state = markdownState(text);
    const results: string[] = [];
    syntaxTree(state).iterate({
      enter(node) {
        if (node.name === 'FencedCode') {
          results.push(codeOf(state, node.node));
        }
      },
    });
    return results[0] ?? 'no code block';
  }

  it('returns the code without its fences', () => {
    expect(code('```js\nconst a = 1;\n\nlog(a);\n```\n')).toBe('const a = 1;\n\nlog(a);');
    expect(code('```\n```\n')).toBe('');
    expect(code('~~~\nunclosed\nblock')).toBe('unclosed\nblock');
  });

  it('strips the markup of the list or quote the block is in', () => {
    expect(code('- item\n\n  ```sh\n  ls -l\n    indented\n  ```\n')).toBe('ls -l\n  indented');
    expect(code('> ```\n> quoted\n> ```\n')).toBe('quoted');
  });
});

describe('focus mode', () => {
  const text = 'first paragraph\nstill first\n\n- one\n- two\n\n```\ncode\n\nmore\n```\n\nlast';

  it('takes the whole block the cursor is in', () => {
    expect(focusedLines(markdownState(text, 20))).toEqual({ from: 1, to: 2 });
    expect(focusedLines(markdownState(text, text.indexOf('- two') + 3))).toEqual({
      from: 4,
      to: 5,
    });
    expect(focusedLines(markdownState(text, text.indexOf('more')))).toEqual({ from: 7, to: 11 });
    expect(focusedLines(markdownState(text, text.length))).toEqual({ from: 13, to: 13 });
  });

  it('takes an empty line on its own', () => {
    expect(focusedLines(markdownState(text, text.indexOf('\n\n') + 1))).toEqual({ from: 3, to: 3 });
  });
});
