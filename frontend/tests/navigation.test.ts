import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSupport } from '../src/core/markdown/language';
import { KeySequences, headingStarts, nearest } from '../src/core/markdown/navigation';

function markdownState(text: string): EditorState {
  const state = EditorState.create({
    doc: text,
    extensions: [EditorState.lineSeparator.of('\n'), markdownSupport(null)],
  });
  ensureSyntaxTree(state, text.length, 5000);
  return state;
}

describe('moving from heading to heading', () => {
  const text = '# One\n\ntext\n\nTwo\n===\n\n```md\n# no heading\n```\n\n  ## Three\n';

  it('knows where the lines of the headings start', () => {
    expect(headingStarts(markdownState(text))).toEqual([
      0,
      text.indexOf('Two'),
      text.indexOf('  ## Three'),
    ]);
  });

  it('finds the nearest one after or before the cursor, and none beyond the last', () => {
    const starts = [0, 13, 40];
    expect(nearest(starts, 0, true)).toBe(13);
    expect(nearest(starts, 20, true)).toBe(40);
    expect(nearest(starts, 40, true)).toBeNull();
    expect(nearest(starts, 20, false)).toBe(13);
    expect(nearest(starts, 13, false)).toBe(0);
    expect(nearest(starts, 0, false)).toBeNull();
  });
});

describe('keys pressed one after the other', () => {
  const keys = (): KeySequences => new KeySequences(['j', 'g g', 'G', '] ]', '] d', 'Ctrl-d']);

  it('run a sequence when its last key is pressed', () => {
    const sequences = keys();
    expect(sequences.press('j')).toBe('j');
    expect(sequences.press('g')).toBe('pending');
    expect(sequences.press('g')).toBe('g g');
    expect(sequences.press(']')).toBe('pending');
    expect(sequences.press('d')).toBe('] d');
    expect(sequences.press('Ctrl-d')).toBe('Ctrl-d');
    expect(sequences.press('G')).toBe('G');
  });

  it('forget a sequence that another key breaks off', () => {
    const sequences = keys();
    expect(sequences.press('g')).toBe('pending');
    expect(sequences.press('x')).toBeNull();
    expect(sequences.press('g')).toBe('pending');
    expect(sequences.press('g')).toBe('g g');
  });

  it('leave every other key alone', () => {
    const sequences = keys();
    expect(sequences.press('a')).toBeNull();
    expect(sequences.press('d')).toBeNull();
    expect(sequences.press('Ctrl-j')).toBeNull();
  });
});
