import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { renderInlineMarkdown, renderTable } from '../src/core/markdown/inline-renderer';
import { markdownSupport } from '../src/core/markdown/language';
import { alertKind } from '../src/core/markdown/live-preview';
import { collectRenderables, fenceLanguage } from '../src/core/markdown/renderables';
import { mathSource } from '../src/core/markdown/syntax';

function parse(text: string): EditorState {
  const state = EditorState.create({ doc: text, extensions: markdownSupport(null) });
  ensureSyntaxTree(state, text.length, 5000);
  return state;
}

function nodeNames(text: string): string[] {
  const names: string[] = [];
  syntaxTree(parse(text)).iterate({
    enter(node) {
      names.push(node.name);
    },
  });
  return names;
}

describe('Markdown syntax', () => {
  it('parses footnote references and definitions', () => {
    const names = nodeNames('Text[^1] here.\n\n[^1]: The *note*.\n');
    expect(names).toContain('FootnoteReference');
    expect(names).toContain('FootnoteDefinition');
    expect(names).toContain('FootnoteLabel');
    expect(names).toContain('Emphasis');
    expect(names).not.toContain('LinkReference');
  });

  it('parses inline mathematics but leaves prices alone', () => {
    expect(nodeNames('Energy $E = mc^2$ here.')).toContain('InlineMath');
    expect(nodeNames('It costs $5 and $10.')).not.toContain('InlineMath');
    expect(nodeNames('Spaces $ x $ do not count.')).not.toContain('InlineMath');
  });

  it('parses block mathematics on one and on several lines', () => {
    expect(nodeNames('$$\nx^2\n$$\n')).toContain('BlockMath');
    expect(nodeNames('Text\n$$ x^2 $$\nmore')).toContain('BlockMath');
  });

  it('keeps GFM tables, task lists and strikethrough', () => {
    const names = nodeNames('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n\n~~gone~~\n');
    expect(names).toEqual(expect.arrayContaining(['Table', 'TaskMarker', 'Strikethrough']));
  });

  it('recognises GitHub alerts by their first line', () => {
    expect(alertKind('> [!NOTE]')).toBe('note');
    expect(alertKind('> [!warning]  ')).toBe('warning');
    expect(alertKind('> [!NOTE] with text')).toBeNull();
    expect(alertKind('> plain quote')).toBeNull();
  });

  it('extracts the source of mathematics', () => {
    expect(mathSource('$a+b$', false)).toBe('a+b');
    expect(mathSource('$$\na+b\n$$', true)).toBe('\na+b\n');
    expect(mathSource('$$\nunclosed', true)).toBe('\nunclosed');
  });
});

describe('renderables', () => {
  it('reads the language from a fence information string', () => {
    expect(fenceLanguage('Mermaid')).toBe('mermaid');
    expect(fenceLanguage('plantuml title="x"')).toBe('plantuml');
    expect(fenceLanguage('dot{engine=neato}')).toBe('dot');
    expect(fenceLanguage('')).toBe('');
  });

  it('finds fences and mathematics with the line their source starts on', () => {
    const text = [
      '# Title',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      'Inline $x$ here.',
      '',
      '$$',
      'y',
      '$$',
      '',
      '```',
      'no language',
      '```',
    ].join('\n');
    const renderables = collectRenderables(parse(text));
    expect(
      renderables.map(({ language, source, inline, sourceLine }) => ({
        language,
        source,
        inline,
        sourceLine,
      })),
    ).toEqual([
      { language: 'mermaid', source: 'flowchart LR\n  A --> B', inline: false, sourceLine: 4 },
      { language: 'math', source: 'x', inline: true, sourceLine: 8 },
      { language: 'math', source: '\ny\n', inline: false, sourceLine: 11 },
    ]);
  });
});

describe('the inline renderer', () => {
  function html(fragment: Node): string {
    const holder = document.createElement('div');
    holder.append(fragment);
    return holder.innerHTML;
  }

  it('renders inline markup as elements', () => {
    expect(html(renderInlineMarkdown('a *b* **c** `d` ~~e~~ \\*f'))).toBe(
      'a <em>b</em> <strong>c</strong> <code>d</code> <del>e</del> *f',
    );
  });

  it('keeps script addresses out of links', () => {
    const rendered = html(
      renderInlineMarkdown('[x](javascript:alert(1)) [y](https://example.com)'),
    );
    expect(rendered).not.toContain('javascript:');
    expect(rendered).toContain('href="https://example.com"');
  });

  it('renders a table with alignment', () => {
    const table = renderTable('| a | b |\n|:--|--:|\n| **1** | 2 |');
    expect(table.querySelectorAll('th')).toHaveLength(2);
    expect(table.querySelector('td')?.innerHTML).toBe('<strong>1</strong>');
    expect(table.querySelectorAll('td')[1]?.style.textAlign).toBe('right');
  });
});
