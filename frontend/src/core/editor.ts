import { defaultKeymap, history, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import {
  Annotation,
  ChangeSet,
  Compartment,
  EditorState,
  Transaction,
  type Extension,
  type Text,
} from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import type { Hunk } from './lines';
import { markdownSupport, type CodeLanguageResolver } from './markdown/language';
import type { EditorAccess } from './modules/module';
import type { DocumentKind } from './protocol';
import type { SynchronizedDocument } from './synchronizer';

interface Change {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** Converts hunks, which count lines, into changes, which count characters. */
export function hunksToChanges(document: Text, hunks: readonly Hunk[]): Change[] {
  const lineCount = document.lines;
  const lineStart = (index: number): number => document.line(index + 1).from;
  return hunks.map((hunk) => {
    if (hunk.endLine < lineCount) {
      return {
        from: lineStart(hunk.startLine),
        to: lineStart(hunk.endLine),
        insert: hunk.lines.map((line) => `${line}\n`).join(''),
      };
    }
    if (hunk.startLine === 0) {
      return { from: 0, to: document.length, insert: hunk.lines.join('\n') };
    }
    // The hunk reaches the end of the text: the line break to replace is the
    // one before its first line, because none follows its last.
    return {
      from: hunk.startLine < lineCount ? lineStart(hunk.startLine) - 1 : document.length,
      to: document.length,
      insert: hunk.lines.map((line) => `\n${line}`).join(''),
    };
  });
}

/** Marks a transaction that brings in a change from the server. */
const fromServer = Annotation.define<boolean>();

export interface EditorOptions {
  readonly parent: HTMLElement;
  readonly kind: DocumentKind;
  /** Extensions of the core, such as the live preview. */
  readonly extensions: Extension;
  /** Called after the user changed the text. */
  localChange(): void;
}

/**
 * The CodeMirror editor. Its document is the file's text, character for
 * character: only "\n" separates lines, so nothing is normalised on the way
 * in or out.
 */
export class Editor implements EditorAccess, SynchronizedDocument {
  readonly view: EditorView;
  private readonly kind: DocumentKind;
  private readonly moduleCompartment = new Compartment();
  private readonly languageCompartment = new Compartment();
  private readonly readOnlyCompartment = new Compartment();
  private readonly moduleExtensions = new Map<symbol, Extension>();
  private sentDocument: Text;
  private sinceSent: ChangeSet;
  private dark = false;

  constructor(options: EditorOptions) {
    this.kind = options.kind;
    const markdown = options.kind === 'markdown';
    const state = EditorState.create({
      doc: '',
      extensions: [
        EditorState.lineSeparator.of('\n'),
        EditorState.allowMultipleSelections.of(true),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        highlightSelectionMatches(),
        search({ top: true }),
        // Says that the file loaded and has nothing in it.
        placeholder('Empty file'),
        syntaxHighlighting(classHighlighter),
        keymap.of([...defaultKeymap, ...searchKeymap, indentWithTab]),
        EditorView.contentAttributes.of({ spellcheck: markdown ? 'true' : 'false' }),
        markdown
          ? [EditorView.lineWrapping, this.languageCompartment.of(markdownSupport(null))]
          : [lineNumbers(), highlightActiveLineGutter(), this.languageCompartment.of([])],
        options.extensions,
        this.moduleCompartment.of([]),
        this.readOnlyCompartment.of([]),
        EditorView.updateListener.of((update) => {
          let changedLocally = false;
          for (const transaction of update.transactions) {
            if (!transaction.docChanged) {
              continue;
            }
            if (transaction.annotation(fromServer) === true) {
              this.forgetSent(transaction.newDoc);
            } else {
              this.sinceSent = this.sinceSent.compose(transaction.changes);
              changedLocally = true;
            }
          }
          if (changedLocally) {
            options.localChange();
          }
        }),
      ],
    });
    this.sentDocument = state.doc;
    this.sinceSent = ChangeSet.empty(state.doc.length);
    this.view = new EditorView({ state, parent: options.parent });
  }

  /** While read-only the text can be read, selected and copied, but not changed by the user. */
  setReadOnly(readOnly: boolean): void {
    this.view.dispatch({
      effects: this.readOnlyCompartment.reconfigure(
        readOnly
          ? [
              EditorState.readOnly.of(true),
              EditorView.editorAttributes.of({ class: 'aun-read-only' }),
            ]
          : [],
      ),
    });
  }

  addExtension(extension: Extension): () => void {
    const key = Symbol('module extension');
    this.moduleExtensions.set(key, extension);
    this.applyModuleExtensions();
    return () => {
      if (this.moduleExtensions.delete(key)) {
        this.applyModuleExtensions();
      }
    };
  }

  setCodeLanguages(resolver: CodeLanguageResolver): void {
    if (this.kind === 'markdown') {
      this.view.dispatch({
        effects: this.languageCompartment.reconfigure(markdownSupport(resolver)),
      });
    }
  }

  isDark(): boolean {
    return this.dark;
  }

  setDark(dark: boolean): void {
    this.dark = dark;
  }

  text(): string {
    return this.view.state.doc.toString();
  }

  replace(text: string): void {
    this.dispatchFromServer({ from: 0, to: this.view.state.doc.length, insert: text });
  }

  applyToCurrent(hunks: readonly Hunk[]): void {
    this.dispatchFromServer(hunksToChanges(this.view.state.doc, hunks));
  }

  markSent(): void {
    this.forgetSent(this.view.state.doc);
  }

  applyToSent(hunks: readonly Hunk[]): void {
    const changes = ChangeSet.of(
      hunksToChanges(this.sentDocument, hunks),
      this.sentDocument.length,
      '\n',
    );
    this.dispatchFromServer(changes.map(this.sinceSent));
  }

  private forgetSent(document: Text): void {
    this.sentDocument = document;
    this.sinceSent = ChangeSet.empty(document.length);
  }

  private dispatchFromServer(changes: Change | readonly Change[] | ChangeSet): void {
    this.view.dispatch({
      changes,
      annotations: [fromServer.of(true), Transaction.addToHistory.of(false)],
    });
  }

  private applyModuleExtensions(): void {
    this.view.dispatch({
      effects: this.moduleCompartment.reconfigure([...this.moduleExtensions.values()]),
    });
  }
}
