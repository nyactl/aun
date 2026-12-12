import type { Text } from '@codemirror/state';
import { EditorState } from '@codemirror/state';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Editor, hunksToChanges } from '../src/core/editor';
import { applyHunks, joinLines, splitLines, type Hunk } from '../src/core/lines';

const line = fc.constantFrom('', 'a', 'b', '  ', 'x\r', '\t', '# h', '\r');
const text = fc.array(line, { minLength: 1, maxLength: 12 }).map(joinLines);

/** A text together with sorted hunks that fit it and do not touch each other. */
const textWithHunks = text.chain((base) => {
  const lineCount = splitLines(base).length;
  return fc
    .array(
      fc.record({
        start: fc.integer({ min: 0, max: lineCount }),
        length: fc.integer({ min: 0, max: 3 }),
        lines: fc.array(line, { maxLength: 3 }),
      }),
      { maxLength: 4 },
    )
    .map((candidates) => {
      const hunks: Hunk[] = [];
      let position = 0;
      for (const candidate of candidates.sort((a, b) => a.start - b.start)) {
        const startLine = Math.max(candidate.start, position);
        const endLine = Math.min(startLine + candidate.length, lineCount);
        if (startLine > lineCount || (startLine === endLine && candidate.lines.length === 0)) {
          continue;
        }
        hunks.push({ startLine, endLine, lines: candidate.lines });
        position = endLine + 1;
      }
      return { base, hunks };
    })
    .filter(({ hunks }) => splitLines(applyHunks(base, hunks)).length > 0);
});

function documentOf(value: string): Text {
  return EditorState.create({ doc: value, extensions: EditorState.lineSeparator.of('\n') }).doc;
}

function mount(): Editor {
  return new Editor({
    parent: document.body,
    kind: 'markdown',
    extensions: [],
    localChange: () => undefined,
  });
}

describe('the editor document', () => {
  it('holds any text unchanged, carriage returns and byte order mark included', async () => {
    const editor = mount();
    await fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (value) => {
        editor.replace(value);
        expect(editor.text()).toBe(value);
      }),
    );
    const withMark = `${String.fromCharCode(0xfeff)}a\r\nb\rc\n`;
    editor.replace(withMark);
    expect(editor.text()).toBe(withMark);
    expect(editor.view.state.doc.lines).toBe(3);
  });

  it('applies hunks exactly as the line model does', async () => {
    await fc.assert(
      fc.property(textWithHunks, ({ base, hunks }) => {
        const before = documentOf(base);
        const state = EditorState.create({
          doc: before,
          extensions: EditorState.lineSeparator.of('\n'),
        });
        const after = state.update({ changes: hunksToChanges(before, hunks) }).state.doc;
        expect(after.toString()).toBe(applyHunks(base, hunks));
      }),
    );
  });

  it('keeps what was typed after an edit was sent when the answer brings changes', () => {
    const editor = mount();
    editor.replace('a\nb\nc');
    editor.markSent();
    editor.view.dispatch({ changes: { from: 1, insert: '!' } });
    editor.applyToSent([{ startLine: 2, endLine: 3, lines: ['C', 'd'] }]);
    expect(editor.text()).toBe('a!\nb\nC\nd');
  });

  it('reports typing but not changes from the server', () => {
    let reported = 0;
    const editor = new Editor({
      parent: document.body,
      kind: 'text',
      extensions: [],
      localChange: () => reported++,
    });
    editor.replace('one');
    editor.applyToCurrent([{ startLine: 0, endLine: 1, lines: ['two'] }]);
    expect(reported).toBe(0);
    editor.view.dispatch({ changes: { from: 0, insert: 'x' } });
    expect(reported).toBe(1);
  });
});
