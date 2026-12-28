/**
 * Finds hard-wrapped text: paragraphs and list items whose source goes on
 * over several lines although Markdown shows them as one. The page shows
 * source lines, so such text breaks in the middle of a sentence there.
 */
import type { Text } from '@codemirror/state';
import type { Tree } from '@lezer/common';
import type { Hunk } from '../lines';

/** Two spaces, a backslash or a `<br>` at the end of a line break it on purpose. */
const breaksOnPurpose = /(?: {2}|\\|<br\s*\/?>)$/i;

/**
 * Lines other tools read one by one although CommonMark takes them for text:
 * alert titles, rows of a table without a delimiter row, `:::` containers,
 * definitions (`: text`) and `!!!` admonitions.
 */
const standsAlone = /^(?:\[![\w-]+\]|\||:|!!!)/;

/** The number of lines of the metadata between `---` or `+++` at the start of a file. */
function frontMatterLines(document: Text): number {
  const fence = document.line(1).text.trimEnd();
  if (fence !== '---' && fence !== '+++') {
    return 0;
  }
  for (let number = 2; number <= document.lines; number++) {
    const text = document.line(number).text.trimEnd();
    if (text === fence || (fence === '---' && text === '...')) {
      return number;
    }
  }
  return 0;
}

/** One hunk for every run of lines that belong together, which joins them. */
export function hardWraps(document: Text, tree: Tree): Hunk[] {
  const hunks: Hunk[] = [];
  const metadata = frontMatterLines(document);

  const collect = (from: number, to: number): void => {
    const first = document.lineAt(from).number;
    const last = document.lineAt(to).number;
    if (first === last || first <= metadata) {
      return;
    }
    // Where the text of a line starts, after the marks of the quotes around it.
    const starts = new Map<number, number>();
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name === 'QuoteMark' && node.from >= from) {
          starts.set(document.lineAt(node.from).number, node.to);
        }
      },
    });

    let start = first;
    let joined = document.line(first).text;
    let previous = document.sliceString(from, document.line(first).to);
    const finish = (end: number): void => {
      if (end > start) {
        hunks.push({ startLine: start - 1, endLine: end, lines: [joined] });
      }
    };
    for (let number = first + 1; number <= last; number++) {
      const line = document.line(number);
      const text = document.sliceString(starts.get(number) ?? line.from, line.to).trimStart();
      if (
        breaksOnPurpose.test(previous.replace(/\r$/, '')) ||
        standsAlone.test(previous) ||
        standsAlone.test(text)
      ) {
        finish(number - 1);
        start = number;
        joined = line.text;
      } else {
        joined = `${joined.trimEnd()} ${text}`;
      }
      previous = text;
    }
    finish(last);
  };

  tree.iterate({
    enter(node) {
      if (node.name === 'Paragraph' || node.name === 'Task') {
        collect(node.from, node.to);
        return false;
      }
      return undefined;
    },
  });
  return hunks;
}
