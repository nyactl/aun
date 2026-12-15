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
    ['Enter', 'Show the source of the block at the cursor; in reading mode, show it full screen'],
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
    // The viewer is a module of its own and may be left out or switched off.
    overlay.element.append(
      table(documentKeys),
      ...(has('diagram-viewer.open') ? [table(viewerKeys)] : []),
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
