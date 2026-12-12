export interface Finding {
  readonly from: number;
  readonly to: number;
  readonly description: string;
}

const byteOrderMark = String.fromCharCode(0xfeff);

const invisible: Readonly<Record<number, string>> = {
  0x00a0: 'Non-breaking space',
  0x00ad: 'Soft hyphen',
  0x2007: 'Figure space',
  0x200b: 'Zero-width space',
  0x200c: 'Zero-width non-joiner',
  0x200d: 'Zero-width joiner',
  0x200e: 'Left-to-right mark',
  0x200f: 'Right-to-left mark',
  0x202a: 'Left-to-right embedding',
  0x202b: 'Right-to-left embedding',
  0x202c: 'Pop directional formatting',
  0x202d: 'Left-to-right override',
  0x202e: 'Right-to-left override',
  0x202f: 'Narrow non-breaking space',
  0x2060: 'Word joiner',
  0x2066: 'Left-to-right isolate',
  0x2067: 'Right-to-left isolate',
  0x2068: 'First strong isolate',
  0x2069: 'Pop directional isolate',
  0xfeff: 'Zero-width non-breaking space',
};

const invisiblePattern = new RegExp(
  `[${Object.keys(invisible)
    .map((code) => `\\u{${Number(code).toString(16)}}`)
    .join('')}]`,
  'gu',
);

const curlyQuotes = /[\u2018\u2019\u201c\u201d]/gu;

function codePoint(character: string): string {
  return `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Invisible and direction-changing characters anywhere in the text. */
export function findInvisible(text: string, offset = 0): Finding[] {
  const findings: Finding[] = [];
  for (const match of text.matchAll(invisiblePattern)) {
    const position = offset + match.index;
    const atStart = position === 0 && match[0] === byteOrderMark;
    findings.push({
      from: position,
      to: position + 1,
      description: atStart
        ? 'Byte order mark (U+FEFF) at the start of the file'
        : `${invisible[match[0].codePointAt(0) ?? 0] ?? 'Invisible character'} (${codePoint(match[0])})`,
    });
  }
  return findings;
}

/** Typographic quotes, which break code that was meant to have straight ones. */
export function findCurlyQuotes(text: string, offset: number): Finding[] {
  return [...text.matchAll(curlyQuotes)].map((match) => ({
    from: offset + match.index,
    to: offset + match.index + 1,
    description: `Curly quote (${codePoint(match[0])}) in code`,
  }));
}

export interface LineEndings {
  readonly lineFeed: number;
  readonly carriageReturnLineFeed: number;
}

/** Counts the two kinds of line ending; the text's lines are split at "\n". */
export function countLineEndings(text: string): LineEndings {
  const total = text.split('\n').length - 1;
  const carriageReturnLineFeed = text.split('\r\n').length - 1;
  return { lineFeed: total - carriageReturnLineFeed, carriageReturnLineFeed };
}

/** How the file is encoded and which line endings it has, for the status bar. */
export function describeFile(text: string): { label: string; warning: string | null } {
  const endings = countLineEndings(text);
  const encoding = text.startsWith(byteOrderMark) ? 'UTF-8 with BOM' : 'UTF-8';
  if (endings.lineFeed > 0 && endings.carriageReturnLineFeed > 0) {
    return {
      label: `${encoding} · mixed line endings`,
      warning: `${endings.lineFeed} lines end with LF and ${endings.carriageReturnLineFeed} with CRLF`,
    };
  }
  return {
    label: `${encoding} · ${endings.carriageReturnLineFeed > 0 ? 'CRLF' : 'LF'}`,
    warning: null,
  };
}
