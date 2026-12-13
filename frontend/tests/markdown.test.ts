import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { renderInlineMarkdown, renderTable } from '../src/core/markdown/inline-renderer';
import { markdownSupport } from '../src/core/markdown/language';
import { alertKind } from '../src/core/markdown/live-preview';
import {
  collectRenderables,
  fenceLanguage,
  type Renderable,
} from '../src/core/markdown/renderables';
import { rememberHeight, reservedHeight } from '../src/core/markdown/widgets';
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

  it('parses footnote texts in consecutive lines as one each', () => {
    const state = parse('[^one]: First\n  goes on.\n[^two]: Second.\n');
    const definitions: string[] = [];
    syntaxTree(state).iterate({
      enter(node) {
        if (node.name === 'FootnoteDefinition') {
          definitions.push(state.sliceDoc(node.from, node.to));
        }
      },
    });
    expect(definitions).toEqual(['[^one]: First\n  goes on.', '[^two]: Second.']);
    expect(nodeNames('[^one]: First\n[^two]: Second.\n')).not.toContain('FootnoteReference');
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

  it('parses each abbreviation definition as one line of its own', () => {
    const state = parse(
      '*[HTML]: Hypertext Markup Language\n*[CSS]: Cascading Style Sheets\n\nText.\n',
    );
    const definitions: string[] = [];
    syntaxTree(state).iterate({
      enter(node) {
        if (node.name === 'AbbreviationDefinition') {
          definitions.push(state.sliceDoc(node.from, node.to));
        }
      },
    });
    expect(definitions).toEqual([
      '*[HTML]: Hypertext Markup Language',
      '*[CSS]: Cascading Style Sheets',
    ]);
    const names = nodeNames('*[HTML]: Hypertext Markup Language\n');
    expect(names).toContain('AbbreviationLabel');
    expect(names).not.toContain('LinkReference');
    expect(names).not.toContain('Link');
    expect(nodeNames('*[not] an abbreviation*\n')).not.toContain('AbbreviationDefinition');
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

describe('the Markdown language', () => {
  /** The text after the key was pressed with the cursor at its end, or null if the key is not handled. */
  function press(key: 'Enter' | 'Backspace', text: string): string | null {
    const view = new EditorView({
      state: EditorState.create({
        doc: text,
        selection: EditorSelection.cursor(text.length),
        extensions: markdownSupport(null),
      }),
    });
    ensureSyntaxTree(view.state, text.length, 5000);
    const bindings = view.state.facet(keymap).flat();
    const handled = bindings.some((binding) => binding.key === key && binding.run?.(view));
    const result = handled ? view.state.doc.toString() : null;
    view.destroy();
    return result;
  }

  it('continues lists, tasks and quotes on Enter', () => {
    expect(press('Enter', '- one')).toBe('- one\n- ');
    expect(press('Enter', 'text\n\n  * nested')).toBe('text\n\n  * nested\n  * ');
    expect(press('Enter', '9. ninth')).toBe('9. ninth\n10. ');
    expect(press('Enter', '- [x] done')).toBe('- [x] done\n- [ ] ');
    expect(press('Enter', '> quoted')).toBe('> quoted\n> ');
    expect(press('Enter', '> - item')).toBe('> - item\n> - ');
  });

  it('ends a list or a quote on Enter in an empty line of it', () => {
    expect(press('Enter', '- one\n- ')).toBe('- one\n');
    expect(press('Enter', '> quoted\n> ')).toBe('> quoted\n');
    expect(press('Enter', '> - item\n> - ')).toBe('> - item\n> ');
  });

  it('leaves Enter alone in plain text, in code and in a rule', () => {
    expect(press('Enter', 'plain')).toBeNull();
    expect(press('Enter', '```\n- not a list')).toBeNull();
    expect(press('Enter', 'text\n\n* * *')).toBeNull();
  });

  it('removes the markup before the cursor in one step on Backspace', () => {
    expect(press('Backspace', '- one\n- ')).toBe('- one\n');
    expect(press('Backspace', '- [ ] ')).toBe('');
    expect(press('Backspace', '> > ')).toBe('> ');
    expect(press('Backspace', '- one')).toBeNull();
  });

  it('asks for the language of a fenced block only when one appears', () => {
    const asked: string[] = [];
    const resolver = (information: string): null => {
      asked.push(information);
      return null;
    };
    const plain = EditorState.create({ doc: '# Title\n', extensions: markdownSupport(resolver) });
    ensureSyntaxTree(plain, plain.doc.length, 5000);
    expect(asked).toEqual([]);
    const withCode = EditorState.create({
      doc: '```go title\npackage main\n```\n',
      extensions: markdownSupport(resolver),
    });
    ensureSyntaxTree(withCode, withCode.doc.length, 5000);
    expect(asked).toEqual(['go']);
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
      { language: 'math', source: '\ny\n', inline: false, sourceLine: 10 },
    ]);
  });
});

describe('the room kept for a picture', () => {
  const block = (language: string, source: string): Renderable => ({
    language,
    source,
    inline: false,
    from: 0,
    to: source.length,
    sourceLine: 1,
  });

  it('is a typical height first and the height the picture had from then on', () => {
    const diagram = block('mermaid', 'flowchart LR\n  A --> B');
    expect(reservedHeight(diagram)).toBe(200);
    expect(reservedHeight(block('math', 'x^2'))).toBe(60);
    rememberHeight(diagram, 312.5);
    expect(reservedHeight(diagram)).toBe(312.5);
    expect(reservedHeight(block('mermaid', 'flowchart LR\n  A --> C'))).toBe(200);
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
