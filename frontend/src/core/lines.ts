/**
 * A document as lines, and changes to it as hunks. Text is split on "\n"
 * only, so a carriage return stays part of its line and joining the lines
 * returns the text unchanged.
 */

/** Replaces the lines [startLine, endLine) of a base text with `lines`. */
export interface Hunk {
  readonly startLine: number;
  readonly endLine: number;
  readonly lines: readonly string[];
}

export function splitLines(text: string): string[] {
  return text.split('\n');
}

export function joinLines(lines: readonly string[]): string {
  return lines.join('\n');
}

/** Applies sorted, non-overlapping hunks that all refer to `text`. */
export function applyHunks(text: string, hunks: readonly Hunk[]): string {
  if (hunks.length === 0) {
    return text;
  }
  const base = splitLines(text);
  const result: string[] = [];
  let position = 0;
  for (const hunk of hunks) {
    if (hunk.startLine < position || hunk.endLine < hunk.startLine || hunk.endLine > base.length) {
      throw new RangeError(
        `hunk [${hunk.startLine}, ${hunk.endLine}) does not fit a text of ${base.length} lines`,
      );
    }
    result.push(...base.slice(position, hunk.startLine), ...hunk.lines);
    position = hunk.endLine;
  }
  result.push(...base.slice(position));
  return joinLines(result);
}

/**
 * The one hunk that turns `from` into `to`: everything between the first and
 * the last differing line. Empty when the texts are equal.
 */
export function differenceAsOneHunk(from: string, to: string): Hunk[] {
  if (from === to) {
    return [];
  }
  const fromLines = splitLines(from);
  const toLines = splitLines(to);
  const shorter = Math.min(fromLines.length, toLines.length);
  let prefix = 0;
  while (prefix < shorter && fromLines[prefix] === toLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < shorter - prefix &&
    fromLines[fromLines.length - 1 - suffix] === toLines[toLines.length - 1 - suffix]
  ) {
    suffix++;
  }
  return [
    {
      startLine: prefix,
      endLine: fromLines.length - suffix,
      lines: toLines.slice(prefix, toLines.length - suffix),
    },
  ];
}
