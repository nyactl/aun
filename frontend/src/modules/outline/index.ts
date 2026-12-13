import { codeFolding, foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language';
import type { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';
import { collectHeadings, headingAt, type Heading } from './headings';
import './outline.css';

const updateDelayMilliseconds = 200;

const outline: ModuleFactory = (context) => {
  const { view } = context.editor;
  const panel = context.shell.addSidebarPanel('Outline');
  const list = document.createElement('ul');
  list.className = 'aun-outline';
  panel.element.append(list);
  let headings: Heading[] = [];

  const isFolded = (heading: Heading): boolean => {
    let folded = false;
    foldedRanges(view.state).between(heading.lineEnd, heading.lineEnd, (from) => {
      folded ||= from === heading.lineEnd;
    });
    return folded;
  };

  const foldable = (heading: Heading): boolean => heading.sectionEnd > heading.lineEnd;

  const setFolded = (targets: readonly Heading[], fold: boolean): void => {
    const effects: StateEffect<unknown>[] = [];
    for (const heading of targets) {
      if (foldable(heading) && isFolded(heading) !== fold) {
        const range = { from: heading.lineEnd, to: heading.sectionEnd };
        effects.push((fold ? foldEffect : unfoldEffect).of(range));
      }
    }
    if (effects.length > 0) {
      view.dispatch({ effects });
    }
  };

  const render = (): void => {
    headings = collectHeadings(view.state);
    const current = headingAt(headings, view.state.selection.main.head);
    if (headings.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'aun-outline-empty';
      empty.textContent = 'No headings';
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(
      ...headings.map((heading, index) => {
        const item = document.createElement('li');
        item.className = 'aun-outline-item';
        item.style.setProperty('--aun-outline-level', String(heading.level));
        if (index === current) {
          item.setAttribute('aria-current', 'location');
        }
        const fold = document.createElement('button');
        fold.type = 'button';
        fold.className = 'aun-outline-fold';
        const folded = isFolded(heading);
        fold.textContent = folded ? '▸' : '▾';
        fold.title = folded ? 'Unfold the section' : 'Fold the section';
        fold.setAttribute('aria-expanded', String(!folded));
        fold.disabled = !foldable(heading);
        fold.addEventListener('click', () => {
          setFolded([heading], !isFolded(heading));
        });
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'aun-outline-link';
        link.textContent = heading.title || '(empty heading)';
        link.addEventListener('click', () => {
          view.dispatch({
            selection: { anchor: heading.from },
            effects: EditorView.scrollIntoView(heading.from, { y: 'start', yMargin: 16 }),
            userEvent: 'select',
          });
          if (panel.overlaid) {
            panel.hide();
          }
          view.focus();
        });
        item.append(fold, link);
        return item;
      }),
    );
  };

  let timer: number | undefined;
  context.editor.addExtension([
    codeFolding({ placeholderText: '⋯' }),
    EditorView.updateListener.of((update) => {
      const foldsChanged = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(foldEffect) || effect.is(unfoldEffect)),
      );
      if (panel.visible && (update.docChanged || update.selectionSet || foldsChanged)) {
        window.clearTimeout(timer);
        timer = window.setTimeout(render, foldsChanged ? 0 : updateDelayMilliseconds);
      }
    }),
  ]);

  const toggle = (): void => {
    panel.toggle();
    if (panel.visible) {
      render();
    }
  };
  if (context.options.visible === true) {
    toggle();
  }

  return {
    commands: {
      'outline.toggle': toggle,
      'outline.fold': () => {
        headings = collectHeadings(view.state);
        const heading = headings[headingAt(headings, view.state.selection.main.head)];
        if (heading !== undefined) {
          setFolded([heading], !isFolded(heading));
        }
      },
      'outline.fold-all': () => {
        headings = collectHeadings(view.state);
        // Folding the outermost sections is enough: a fold hides what is in it.
        const top = Math.min(...headings.map((heading) => heading.level));
        setFolded(
          headings.filter((heading) => heading.level === top),
          true,
        );
      },
      'outline.unfold-all': () => {
        headings = collectHeadings(view.state);
        setFolded(headings, false);
      },
    },
  };
};

export default outline;
