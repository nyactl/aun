import type { Line } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';

const taskMarker = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** The change that flips the task marker of a line, if the line is a task. */
export function toggleChange(
  line: Pick<Line, 'from' | 'text'>,
): { from: number; to: number; insert: string } | null {
  const match = taskMarker.exec(line.text);
  if (match?.[1] === undefined) {
    return null;
  }
  const position = line.from + match[1].length;
  return { from: position, to: position + 1, insert: match[2] === ' ' ? 'x' : ' ' };
}

const taskToggle: ModuleFactory = (context) => {
  const toggleLine = (view: EditorView, position: number): boolean => {
    const change = toggleChange(view.state.doc.lineAt(position));
    if (change === null) {
      return false;
    }
    view.dispatch({ changes: change, userEvent: 'input.toggle' });
    return true;
  };

  context.editor.addExtension(
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.matches('.lantern-task-checkbox')) {
          return false;
        }
        // The box mirrors the text; the text changes, and the box follows.
        event.preventDefault();
        return toggleLine(view, view.posAtDOM(target));
      },
    }),
  );

  return {
    commands: {
      'task-toggle.toggle': () => {
        const { view } = context.editor;
        toggleLine(view, view.state.selection.main.head);
      },
    },
  };
};

export default taskToggle;
