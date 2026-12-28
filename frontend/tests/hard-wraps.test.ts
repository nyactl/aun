import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { applyHunks, type Hunk } from '../src/core/lines';
import { hardWraps } from '../src/core/markdown/hard-wraps';
import { markdownSupport } from '../src/core/markdown/language';

function wraps(text: string): Hunk[] {
  const state = EditorState.create({
    doc: text,
    extensions: [EditorState.lineSeparator.of('\n'), markdownSupport(null)],
  });
  const tree = ensureSyntaxTree(state, text.length, 5000);
  if (tree === null) {
    throw new Error('the text was not parsed');
  }
  return hardWraps(state.doc, tree);
}

function joined(text: string): string {
  const result = applyHunks(text, wraps(text));
  expect(wraps(result)).toEqual([]);
  return result;
}

describe('Hard-wrapped text', () => {
  it('names the lines of each wrapped paragraph', () => {
    expect(wraps('# Title\n\nOne\ntwo\nthree.\n\nShort.\n\nFour\nfive.\n')).toEqual([
      { startLine: 2, endLine: 5, lines: ['One two three.'] },
      { startLine: 8, endLine: 10, lines: ['Four five.'] },
    ]);
  });

  it.each([
    ['list items', '- One\n  two\n- Three\nfour\n', '- One two\n- Three four\n'],
    ['nested items', '1. One\n   two\n   - Three\n     four\n', '1. One two\n   - Three four\n'],
    ['a second paragraph of an item', '- One\n\n  Two\n  three\n', '- One\n\n  Two three\n'],
    ['tasks', '- [ ] One\n  two\n- [x] Three\n', '- [ ] One two\n- [x] Three\n'],
    ['quotes', '> One\n> two\nthree\n', '> One two three\n'],
    ['nested quotes', '> > *One\n> > two*\n', '> > *One two*\n'],
    ['quotes in lists', '- > One\n  > two\n', '- > One two\n'],
    ['a text that ends with the file', 'One\ntwo', 'One two'],
    ['lines with a space at the end', 'One \n two\n', 'One two\n'],
    ['Windows line endings', 'One\r\ntwo\r\n\r\nThree\r\n', 'One two\r\n\r\nThree\r\n'],
    ['code and links in the text', 'A `b\nc` [d\ne](f)\n', 'A `b c` [d e](f)\n'],
    ['the lines around a break', 'One\ntwo  \nthree\nfour\n', 'One two  \nthree four\n'],
    [
      'a text before a table',
      'One\ntwo\n\n| a |\n| - |\n| b |\n',
      'One two\n\n| a |\n| - |\n| b |\n',
    ],
    ['an alert', '> [!NOTE]\n> One\n> two\n', '> [!NOTE]\n> One two\n'],
    ['the text after metadata', '---\na: b\n---\n\nOne\ntwo\n', '---\na: b\n---\n\nOne two\n'],
  ])('joins %s', (_name, text, want) => {
    expect(joined(text)).toBe(want);
  });

  it.each([
    ['fenced code', '```text\none\ntwo\n```\n'],
    ['indented code', '    one\n    two\n'],
    ['fenced code in a list', '- One\n\n  ```\n  one\n  two\n  ```\n'],
    ['tables', '| a | b |\n| - | - |\n| c | d |\n'],
    ['tables without edges', 'a | b\n- | -\nc | d\n'],
    ['rows without a delimiter row', '| a | b |\n| c | d |\n'],
    ['headings', '# One\n## Two\nThree\n=====\n'],
    ['headings of two lines', 'One\ntwo\n===\n'],
    ['two spaces at the end', 'One  \ntwo\n'],
    ['two spaces before a Windows line ending', 'One  \r\ntwo\r\n'],
    ['a backslash at the end', 'One\\\ntwo\n'],
    ['a break tag at the end', 'One<br>\ntwo<br />\nthree\n'],
    ['short list items', '- One\n- Two\n  - Three\n'],
    ['formulas', '$$\na\nb\n$$\n'],
    ['HTML', '<p>\none\ntwo\n</p>\n'],
    ['link references', '[a]: https://a.example\n[b]: https://b.example\n'],
    ['footnotes and abbreviations', '[^1]: One\n[^2]: Two\n\n*[A]: One\n*[B]: Two\n'],
    ['metadata', '---\na: b\nc:\n  - d\n\ne: f\ng:\n  - h\n---\n'],
    ['containers of other tools', ':::note\nOne\n:::\n\n!!! note\n    One\n\nTerm\n: Text\n'],
    ['an empty file', ''],
  ])('leaves %s alone', (_name, text) => {
    expect(wraps(text)).toEqual([]);
  });
});
