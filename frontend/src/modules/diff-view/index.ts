import { MergeView, unifiedMergeView } from '@codemirror/merge';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';
import './diff-view.css';

interface Revision {
  readonly hash: string;
  readonly date: string;
  readonly subject: string;
}

type Layout = 'side-by-side' | 'unified';

const collapse = { margin: 3, minSize: 6 };

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const readOnly: Extension = [
  EditorState.lineSeparator.of('\n'),
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  EditorView.lineWrapping,
  lineNumbers(),
];

const diffView: ModuleFactory = (context) => {
  let layout: Layout = context.options.layout === 'unified' ? 'unified' : 'side-by-side';
  let isOpen = false;

  const open = (): void => {
    if (isOpen) {
      return;
    }
    isOpen = true;
    let shown: { destroy(): void } | null = null;
    const overlay = context.shell.openOverlay({
      title: `Changes in ${context.document.name}`,
      size: 'full',
      closed: () => {
        shown?.destroy();
        isOpen = false;
      },
    });
    overlay.element.classList.add('lantern-diff');

    const controls = document.createElement('form');
    controls.className = 'lantern-diff-controls';
    const revisionLabel = document.createElement('label');
    revisionLabel.textContent = 'Compare with ';
    const revisionInput = document.createElement('input');
    revisionInput.name = 'revision';
    revisionInput.value = 'HEAD';
    revisionInput.spellcheck = false;
    revisionInput.setAttribute('list', 'lantern-diff-revisions');
    const known = document.createElement('datalist');
    known.id = 'lantern-diff-revisions';
    revisionLabel.append(revisionInput, known);
    const layoutButton = document.createElement('button');
    layoutButton.type = 'button';
    layoutButton.dataset.role = 'diff-layout';
    const status = document.createElement('span');
    status.className = 'lantern-diff-status';
    status.setAttribute('role', 'status');
    controls.append(revisionLabel, layoutButton, status);
    const body = document.createElement('div');
    body.className = 'lantern-diff-body';
    overlay.element.append(controls, body);

    let original: string | null = null;

    const render = (): void => {
      layoutButton.textContent = layout === 'unified' ? 'Side by side' : 'Unified';
      shown?.destroy();
      shown = null;
      body.replaceChildren();
      if (original === null) {
        return;
      }
      const current = context.editor.view.state.doc.toString();
      body.dataset.layout = layout;
      if (original === current) {
        status.textContent = `No differences to ${revisionInput.value}.`;
      }
      if (layout === 'side-by-side') {
        shown = new MergeView({
          a: { doc: original, extensions: readOnly },
          b: { doc: current, extensions: readOnly },
          parent: body,
          collapseUnchanged: collapse,
          gutter: true,
        });
      } else {
        shown = new EditorView({
          doc: current,
          parent: body,
          extensions: [
            readOnly,
            unifiedMergeView({
              original,
              mergeControls: false,
              collapseUnchanged: collapse,
              gutter: true,
            }),
          ],
        });
      }
    };

    let run = 0;
    const load = (): void => {
      const revision = revisionInput.value.trim() || 'HEAD';
      const token = ++run;
      status.textContent = `Reading ${revision}…`;
      const query = new URLSearchParams({ revision });
      context.server
        .get<{ content: string }>(`/api/history/content?${query.toString()}`)
        .then(({ content }) => {
          if (token === run) {
            original = content;
            status.textContent = '';
            render();
          }
        })
        .catch((error: unknown) => {
          if (token === run) {
            original = null;
            render();
            status.textContent = describe(error);
          }
        });
    };

    controls.addEventListener('submit', (event) => {
      event.preventDefault();
      load();
    });
    revisionInput.addEventListener('change', load);
    layoutButton.addEventListener('click', () => {
      layout = layout === 'unified' ? 'side-by-side' : 'unified';
      render();
    });

    void context.server
      .get<{ revisions: Revision[] }>('/api/history/revisions')
      .then(({ revisions }) => {
        known.replaceChildren(
          ...revisions.map((revision) => {
            const option = document.createElement('option');
            option.value = revision.hash.slice(0, 10);
            option.label = `${revision.date} ${revision.subject}`;
            return option;
          }),
        );
      })
      .catch(() => undefined);
    render();
    load();
    revisionInput.focus();
    revisionInput.select();
  };

  return { commands: { 'diff-view.open': open } };
};

export default diffView;
