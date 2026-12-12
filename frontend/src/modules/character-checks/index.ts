import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';
import { describeFile, findCurlyQuotes, findInvisible, type Finding } from './findings';
import './character-checks.css';

const updateDelayMilliseconds = 300;
const codeNodes = new Set(['FencedCode', 'CodeBlock', 'InlineCode']);

/** All findings of the document, in document order. */
export function findAll(state: EditorState, markdown: boolean): Finding[] {
  const text = state.doc.toString();
  const findings = findInvisible(text);
  if (markdown) {
    syntaxTree(state).iterate({
      enter(node) {
        if (!codeNodes.has(node.name)) {
          return true;
        }
        findings.push(...findCurlyQuotes(text.slice(node.from, node.to), node.from));
        return false;
      },
    });
  } else {
    findings.push(...findCurlyQuotes(text, 0));
  }
  return findings.sort((a, b) => a.from - b.from);
}

const characterChecks: ModuleFactory = (context) => {
  const markdown = context.document.kind === 'markdown';
  const { view } = context.editor;
  let findings: Finding[] = [];

  const fileItem = context.shell.addStatusItem('right', 60).element;
  fileItem.dataset.role = 'file-format';
  const countItem = context.shell.addStatusItem('right', 61).element;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'lantern-status-button lantern-character-findings';
  button.dataset.role = 'character-findings';
  countItem.append(button);

  const next = (): void => {
    const head = view.state.selection.main.head;
    const target = findings.find((finding) => finding.from > head) ?? findings[0];
    if (target === undefined) {
      context.shell.notify('information', 'No suspicious characters in this document.');
      return;
    }
    view.dispatch({
      selection: { anchor: target.from, head: target.to },
      effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
    });
    view.focus();
    context.shell.notify('warning', target.description);
  };
  button.addEventListener('click', next);

  const showStatus = (): void => {
    const file = describeFile(view.state.doc.toString());
    fileItem.textContent = file.label;
    fileItem.title = file.warning ?? '';
    fileItem.classList.toggle('lantern-status-warning', file.warning !== null);
    button.hidden = findings.length === 0;
    button.textContent = `${findings.length} suspicious ${findings.length === 1 ? 'character' : 'characters'}`;
    button.title = 'Go to the next one';
  };

  const decorate = (state: EditorState): DecorationSet => {
    findings = findAll(state, markdown);
    return Decoration.set(
      findings.map((finding) =>
        Decoration.mark({
          class: 'lantern-suspicious-character',
          attributes: { title: finding.description },
        }).range(finding.from, finding.to),
      ),
    );
  };

  let timer: number | undefined;
  context.editor.addExtension(
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;

        constructor(editor: EditorView) {
          this.decorations = decorate(editor.state);
          showStatus();
        }

        update(update: ViewUpdate): void {
          if (!update.docChanged) {
            return;
          }
          // Marks move with the text at once and are recomputed when typing pauses.
          this.decorations = this.decorations.map(update.changes);
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            this.decorations = decorate(update.view.state);
            showStatus();
            update.view.dispatch({});
          }, updateDelayMilliseconds);
        }
      },
      { decorations: (plugin) => plugin.decorations },
    ),
  );

  return { commands: { 'character-checks.next': next } };
};

export default characterChecks;
