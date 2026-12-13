import {
  codeFolding,
  foldEffect,
  foldedRanges,
  syntaxTree,
  unfoldEffect,
} from '@codemirror/language';
import type { EditorState, Range, StateEffect } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { alertKind } from '../../core/markdown/live-preview';
import type { ModuleFactory } from '../../core/modules/module';
import './alert-folding.css';

export interface Alert {
  /** Where the alert starts. */
  readonly from: number;
  /** The end of the title line; the body follows. */
  readonly titleEnd: number;
  readonly to: number;
}

/** The alerts of the document that have a body to fold. */
export function collectAlerts(state: EditorState): Alert[] {
  const alerts: Alert[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'Blockquote') {
        return true;
      }
      const title = state.doc.lineAt(node.from);
      if (alertKind(title.text) !== null && node.to > title.to) {
        alerts.push({ from: node.from, titleEnd: title.to, to: node.to });
      }
      return false;
    },
  });
  return alerts;
}

function isFolded(state: EditorState, alert: Alert): boolean {
  let folded = false;
  foldedRanges(state).between(alert.titleEnd, alert.titleEnd, (from) => {
    folded ||= from === alert.titleEnd;
  });
  return folded;
}

function setFolded(view: EditorView, alerts: readonly Alert[], fold: boolean): void {
  const effects: StateEffect<unknown>[] = alerts
    .filter((alert) => isFolded(view.state, alert) !== fold)
    .map((alert) => (fold ? foldEffect : unfoldEffect).of({ from: alert.titleEnd, to: alert.to }));
  if (effects.length > 0) {
    view.dispatch({ effects });
  }
}

class FoldToggle extends WidgetType {
  constructor(private readonly folded: boolean) {
    super();
  }

  override eq(other: FoldToggle): boolean {
    return this.folded === other.folded;
  }

  override toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'aun-alert-fold';
    button.textContent = this.folded ? '▸' : '▾';
    button.title = this.folded ? 'Unfold the alert' : 'Fold the alert';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-expanded', String(!this.folded));
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const position = view.posAtDOM(button);
      const alert = collectAlerts(view.state).find((candidate) => candidate.titleEnd === position);
      if (alert !== undefined) {
        setFolded(view, [alert], !isFolded(view.state, alert));
      }
    });
    return button;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function toggles(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = collectAlerts(state).map((alert) =>
    Decoration.widget({ widget: new FoldToggle(isFolded(state, alert)), side: -1 }).range(
      alert.titleEnd,
    ),
  );
  return Decoration.set(ranges, true);
}

const foldToggles = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = toggles(view.state);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState) ||
        foldedRanges(update.state) !== foldedRanges(update.startState)
      ) {
        this.decorations = toggles(update.state);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const alertFolding: ModuleFactory = (context) => {
  const { view } = context.editor;
  context.editor.addExtension([codeFolding({ placeholderText: '⋯' }), foldToggles]);
  if (context.options.folded === true) {
    setFolded(view, collectAlerts(view.state), true);
  }
  return {
    commands: {
      'alert-folding.toggle': () => {
        const head = view.state.selection.main.head;
        const alert = collectAlerts(view.state).find(
          (candidate) => candidate.from <= head && head <= candidate.to,
        );
        if (alert !== undefined) {
          setFolded(view, [alert], !isFolded(view.state, alert));
        }
      },
      'alert-folding.fold-all': () => {
        setFolded(view, collectAlerts(view.state), true);
      },
    },
  };
};

export default alertFolding;
