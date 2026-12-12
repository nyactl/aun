import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyHunks, differenceAsOneHunk, joinLines, splitLines } from '../src/core/lines';

const text = fc
  .array(fc.constantFrom('', 'a', 'b', '  ', 'x\r', '\t'), { minLength: 1, maxLength: 20 })
  .map(joinLines);

describe('lines', () => {
  it('splits and joins without changing a byte', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (value) => {
        expect(joinLines(splitLines(value))).toBe(value);
      }),
    );
  });

  it('finds no difference between equal texts', () => {
    expect(differenceAsOneHunk('a\nb', 'a\nb')).toEqual([]);
  });

  it('covers only the differing lines', () => {
    expect(differenceAsOneHunk('a\nb\nc\nd', 'a\nB\nC\nd')).toEqual([
      { startLine: 1, endLine: 3, lines: ['B', 'C'] },
    ]);
    expect(differenceAsOneHunk('a\n', 'a\nb\n')).toEqual([
      { startLine: 1, endLine: 1, lines: ['b'] },
    ]);
  });

  it('applies a difference back to the target for any two texts', async () => {
    await fc.assert(
      fc.property(text, text, (from, to) => {
        expect(applyHunks(from, differenceAsOneHunk(from, to))).toBe(to);
      }),
    );
  });

  it('refuses hunks that do not fit', () => {
    expect(() => applyHunks('a', [{ startLine: 1, endLine: 3, lines: [] }])).toThrow(RangeError);
  });
});
