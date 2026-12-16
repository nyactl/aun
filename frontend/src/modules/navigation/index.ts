import { goToBlock, goToHeading } from '../../core/markdown/navigation';
import type { ModuleFactory } from '../../core/modules/module';
import './navigation.css';

interface KeyGroup {
  readonly title: string;
  /** The keys, and what they do. */
  readonly keys: readonly (readonly [string, string])[];
}

const documentKeys: KeyGroup = {
  title: 'In reading mode and in the normal mode of the Vim mode',
  keys: [
    ['j  k', 'One line down, up'],
    ['Ctrl-d  Ctrl-u', 'Half a page down, up'],
    ['gg  G', 'To the start, the end of the document'],
    [']]  [[', 'To the next, the previous heading'],
    [']d  [d', 'To the next, the previous diagram, formula or table'],
    [
      'Enter',
      'Go into the table at the cursor, or show the source of the diagram or formula; in reading mode, show the block full screen',
    ],
    ['f', 'Show the block at the cursor full screen'],
    ['/', 'Find'],
  ],
};

const viewerKeys: KeyGroup = {
  title: 'In the full-screen viewer',
  keys: [
    ['h  j  k  l', 'Move the view left, down, up, right; so do the arrow keys'],
    ['+  -', 'Zoom in, out'],
    ['0  1', 'Fit to the window, actual size'],
    ['n  p', 'The next, the previous diagram'],
    ['q  Escape', 'Close'],
  ],
};

const tableKeys: KeyGroup = {
  title: 'In a table',
  keys: [
    ['Tab  Shift-Tab', 'The next, the previous cell; Tab in the last cell adds a row'],
    ['Enter', 'The cell below; from the last row, on to the line after the table'],
    ['Shift-Enter', 'A line break inside the cell'],
    ['←  →  ↑  ↓', 'The cell beside, above or below, from the edge of the text'],
    ['Escape', 'Back to the document'],
    ['h  j  k  l', 'With the Vim mode: the cell to the left, below, above, to the right'],
    ['i  a', 'With the Vim mode: type at the start, the end of the cell; Escape stops typing'],
    ['o  O', 'With the Vim mode: a new row below, above'],
  ],
};

function table(group: KeyGroup): HTMLElement {
  const section = document.createElement('section');
  const heading = document.createElement('h3');
  heading.textContent = group.title;
  const list = document.createElement('dl');
  for (const [keys, meaning] of group.keys) {
    const term = document.createElement('dt');
    for (const key of keys.split('  ')) {
      const cap = document.createElement('kbd');
      cap.textContent = key;
      term.append(cap);
    }
    const description = document.createElement('dd');
    description.textContent = meaning;
    list.append(term, description);
  }
  section.append(heading, list);
  return section;
}

const navigation: ModuleFactory = (context) => {
  const { view } = context.editor;
  const rendererFor = (language: string): string | null => context.rendering.rendererFor(language);
  const has = (command: string): boolean =>
    context.commands.list().some(({ identifier }) => identifier === command);

  const showKeys = (): void => {
    const overlay = context.shell.openOverlay({ title: 'Keys', size: 'dialog' });
    overlay.element.classList.add('aun-keys');
    // The viewer and the tables are modules of their own and may be left out or switched off.
    overlay.element.append(
      table(documentKeys),
      ...(has('diagram-viewer.open') ? [table(viewerKeys)] : []),
      ...(has('table-editing.insert-table') ? [table(tableKeys)] : []),
    );
  };

  const moving = (move: () => void) => (): void => {
    move();
    view.focus();
  };
  return {
    commands: {
      'navigation.next-heading': moving(() => {
        goToHeading(view, true);
      }),
      'navigation.previous-heading': moving(() => {
        goToHeading(view, false);
      }),
      'navigation.next-block': moving(() => {
        goToBlock(view, rendererFor, true);
      }),
      'navigation.previous-block': moving(() => {
        goToBlock(view, rendererFor, false);
      }),
      'navigation.keys': showKeys,
    },
  };
};

export default navigation;
