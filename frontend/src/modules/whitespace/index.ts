import type { Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  highlightSpecialChars,
  highlightTrailingWhitespace,
  highlightWhitespace,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';

class LineEndingWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  override toDOM(): HTMLElement {
    const mark = document.createElement('span');
    mark.className = 'lantern-line-ending';
    mark.textContent = '␊';
    mark.title = 'Line feed';
    return mark;
  }
}

const lineFeed = Decoration.widget({ widget: new LineEndingWidget(), side: 1 });

/**
 * Marks the end of every visible line that ends with a line break. A
 * carriage return before it is part of the line's text and is shown by the
 * special character display, so a Windows line ending reads "␍␊".
 */
function lineEndings(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const ranges = [];
  for (const visible of view.visibleRanges) {
    for (let position = visible.from; position <= visible.to;) {
      const line = doc.lineAt(position);
      if (line.number < doc.lines) {
        ranges.push(lineFeed.range(line.to));
      }
      position = line.to + 1;
    }
  }
  return Decoration.set(ranges);
}

const lineEndingMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = lineEndings(view);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = lineEndings(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const whitespaceDisplay: Extension = [
  highlightWhitespace(),
  highlightTrailingWhitespace(),
  highlightSpecialChars(),
  lineEndingMarks,
  EditorView.editorAttributes.of({ class: 'lantern-whitespace-visible' }),
];

const whitespace: ModuleFactory = (context) => {
  let remove: (() => void) | null = null;
  const item = context.shell.addStatusItem('right', 90).element;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'lantern-status-button';
  button.textContent = '¶';
  button.title = 'Toggle whitespace display';
  item.append(button);

  const toggle = (): void => {
    if (remove === null) {
      remove = context.editor.addExtension(whitespaceDisplay);
    } else {
      remove();
      remove = null;
    }
    button.setAttribute('aria-pressed', String(remove !== null));
  };
  button.addEventListener('click', toggle);
  button.setAttribute('aria-pressed', 'false');
  if (context.options.visible === true) {
    toggle();
  }
  return { commands: { 'whitespace.toggle': toggle } };
};

export default whitespace;
