import { MergeView, unifiedMergeView } from '@codemirror/merge';
import { EditorState, type ChangeSet, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import type { ModuleContext, ModuleFactory } from '../../core/modules/module';
import './diff-view.css';

interface Revision {
  readonly hash: string;
  readonly date: string;
  readonly subject: string;
}

type Layout = 'side-by-side' | 'unified';

/** What the document is compared with. */
type Other = 'revision' | 'disk' | 'shared';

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

function element<Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  className: string,
  text = '',
): HTMLElementTagNameMap[Name] {
  const created = document.createElement(name);
  created.className = className;
  created.textContent = text;
  return created;
}

/** The comparison on screen: the view and the editor in it that holds the document. */
interface Shown {
  readonly current: EditorView;
  destroy(): void;
}

function show(parent: HTMLElement, layout: Layout, original: string, current: string): Shown {
  if (layout === 'side-by-side') {
    const view = new MergeView({
      a: { doc: original, extensions: readOnly },
      b: { doc: current, extensions: readOnly },
      parent,
      collapseUnchanged: collapse,
      gutter: true,
    });
    return {
      current: view.b,
      destroy: () => {
        view.destroy();
      },
    };
  }
  const view = new EditorView({
    doc: current,
    parent,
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
  return {
    current: view,
    destroy: () => {
      view.destroy();
    },
  };
}

function otherTitle(other: Other, context: ModuleContext): string {
  switch (other) {
    case 'revision':
      return '';
    case 'disk':
      return 'On disk';
    case 'shared':
      return context.session.state().editorAttached ? 'In the editor' : 'Outside this page';
  }
}

const diffView: ModuleFactory = (context) => {
  let layout: Layout = context.options.layout === 'unified' ? 'unified' : 'side-by-side';
  let close: (() => void) | null = null;

  const open = (other: Other): void => {
    close?.();
    let shown: Shown | null = null;
    let stopFollowing = (): void => undefined;
    const overlay = context.shell.openOverlay({
      title: `Changes in ${context.document.name}`,
      size: 'full',
      closed: () => {
        stopFollowing();
        shown?.destroy();
        close = null;
      },
    });
    close = () => {
      overlay.close();
    };
    overlay.element.classList.add('aun-diff');

    const controls = element('form', 'aun-diff-controls');
    const revisionLabel = element('label', 'aun-diff-revision', 'Compare with ');
    const revisionInput = element('input', 'aun-field');
    revisionInput.name = 'revision';
    revisionInput.value = 'HEAD';
    revisionInput.spellcheck = false;
    revisionInput.setAttribute('list', 'aun-diff-revisions');
    const known = element('datalist', '');
    known.id = 'aun-diff-revisions';
    revisionLabel.append(revisionInput, known);
    revisionLabel.hidden = other !== 'revision';
    const layoutButton = element('button', 'aun-button');
    layoutButton.type = 'button';
    layoutButton.dataset.role = 'diff-layout';
    const status = element('span', 'aun-diff-status');
    status.setAttribute('role', 'status');
    controls.append(revisionLabel, layoutButton, status);

    const titles = element('div', 'aun-diff-titles');
    const originalTitle = element('span', 'aun-diff-title');
    originalTitle.dataset.side = 'original';
    const currentTitle = element('span', 'aun-diff-title', 'Now');
    currentTitle.dataset.side = 'current';
    titles.append(originalTitle, currentTitle);
    const body = element('div', 'aun-diff-body');
    overlay.element.append(controls, titles, body);

    let original: string | null = null;
    let name = otherTitle(other, context);

    const compare = (): void => {
      if (original !== null && shown !== null) {
        status.textContent =
          original === shown.current.state.doc.toString() ? `No differences to ${name}.` : '';
      }
    };

    const render = (): void => {
      layoutButton.textContent = layout === 'unified' ? 'Side by side' : 'Unified';
      shown?.destroy();
      shown = null;
      body.replaceChildren();
      titles.hidden = original === null;
      if (original === null) {
        return;
      }
      originalTitle.textContent = name;
      titles.dataset.layout = layout;
      body.dataset.layout = layout;
      shown = show(body, layout, original, context.editor.view.state.doc.toString());
      compare();
    };

    // The comparison stays one with the document: every change made to it
    // while the view is open goes into the view's copy as well.
    const follow = (changes: ChangeSet): void => {
      if (shown !== null) {
        shown.current.dispatch({ changes });
        compare();
      }
    };
    stopFollowing = context.editor.addExtension(
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          follow(update.changes);
        }
      }),
    );

    let run = 0;
    const read = async (): Promise<string> => {
      if (other === 'shared') {
        return context.session.sharedText();
      }
      if (other === 'disk') {
        return (await context.server.get<{ content: string }>('/api/history/disk')).content;
      }
      const query = new URLSearchParams({ revision: name });
      return (
        await context.server.get<{ content: string }>(`/api/history/content?${query.toString()}`)
      ).content;
    };
    const load = (): void => {
      if (other === 'revision') {
        name = revisionInput.value.trim() || 'HEAD';
      }
      const token = ++run;
      status.textContent = `Reading ${name}…`;
      read()
        .then((content) => {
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

    render();
    load();
    if (other !== 'revision') {
      layoutButton.focus();
      return;
    }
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
    revisionInput.focus();
    revisionInput.select();
  };

  return {
    commands: {
      'diff-view.open': () => {
        open('revision');
      },
      'diff-view.compare-disk': () => {
        open('disk');
      },
      'diff-view.compare-shared': () => {
        open('shared');
      },
    },
  };
};

export default diffView;
