import {
  Language,
  LanguageDescription,
  LanguageSupport,
  ParseContext,
  defineLanguageFacet,
  foldNodeProp,
  indentNodeProp,
  languageDataProp,
} from '@codemirror/language';
import { Prec, type Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import type { Parser } from '@lezer/common';
import { GFM, Subscript, Superscript, parseCode, parser as commonMark } from '@lezer/markdown';
import { continueMarkup, deleteMarkupBackward } from './continuation';
import { abbreviations, footnotes, mathematics } from './syntax';

/** Finds the language of a fenced code block from its info string. */
export type CodeLanguageResolver = (information: string) => Language | LanguageDescription | null;

const languageData = defineLanguageFacet({
  commentTokens: { block: { open: '<!--', close: '-->' } },
});

const unfoldable = /^(?:Document|(?:ATX|Setext)Heading\d|OrderedList|BulletList)$/;

const baseParser = commonMark.configure([
  {
    props: [
      foldNodeProp.add((type) =>
        !type.is('Block') || unfoldable.test(type.name)
          ? undefined
          : (tree, state) => ({ from: state.doc.lineAt(tree.from).to, to: tree.to }),
      ),
      // Without this a new line would start in column 0 instead of under the line before it.
      indentNodeProp.add({ Document: () => null }),
      languageDataProp.add({ Document: languageData }),
    ],
  },
  GFM,
  Subscript,
  Superscript,
  footnotes,
  abbreviations,
  mathematics,
]);

/**
 * The parser for the code of a fenced block. A language that is not loaded
 * yet is fetched when the first block in it appears; until it is there the
 * block is left unparsed, and it is parsed again once the language arrived.
 */
function codeParser(resolve: CodeLanguageResolver): (information: string) => Parser | null {
  return (information) => {
    const found = resolve(/\S*/.exec(information)?.[0] ?? '');
    if (found instanceof LanguageDescription) {
      return found.support?.language.parser ?? ParseContext.getSkippingParser(found.load());
    }
    return found?.parser ?? null;
  };
}

/**
 * The Markdown language of the editor and of `aun check`: CommonMark, the
 * GitHub extensions, subscript and superscript, footnotes, abbreviations and
 * mathematics.
 *
 * It is put together here from the parser alone. The ready-made language
 * package brings the HTML, CSS and JavaScript languages with it, which would
 * more than double the script the page loads before it shows a document.
 */
export function markdownSupport(codeLanguages: CodeLanguageResolver | null): Extension {
  const parser =
    codeLanguages === null
      ? baseParser
      : baseParser.configure(parseCode({ codeParser: codeParser(codeLanguages) }));
  return new LanguageSupport(new Language(languageData, parser, [], 'markdown'), [
    Prec.high(
      keymap.of([
        { key: 'Enter', run: continueMarkup },
        { key: 'Backspace', run: deleteMarkupBackward },
      ]),
    ),
  ]);
}
