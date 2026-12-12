import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import type { Language, LanguageDescription } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { footnotes, mathematics } from './syntax';

/** Finds the language of a fenced code block from its info string. */
export type CodeLanguageResolver = (information: string) => Language | LanguageDescription | null;

/**
 * The Markdown language of the editor and of `lantern check`: CommonMark,
 * GFM, footnotes and mathematics.
 */
export function markdownSupport(codeLanguages: CodeLanguageResolver | null): Extension {
  return markdown({
    base: markdownLanguage,
    extensions: [footnotes, mathematics],
    completeHTMLTags: false,
    ...(codeLanguages === null ? {} : { codeLanguages }),
  });
}
