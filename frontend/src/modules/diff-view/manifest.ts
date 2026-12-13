import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'diff-view',
  title: 'Diff view',
  description:
    'Compares the document with a commit, with the file on disk or with the other side of a conflict, side by side or unified.',
  activation: 'command',
  commands: [
    { identifier: 'diff-view.open', title: 'Compare with a git revision', shortcut: 'Alt-d' },
    {
      identifier: 'diff-view.compare-disk',
      title: 'Compare with the file on disk',
      shortcut: 'Alt-Shift-d',
    },
    {
      identifier: 'diff-view.compare-shared',
      title: 'Compare with the other side of a conflict',
      shortcut: 'Alt-Shift-o',
    },
  ],
  load: () => import('./index'),
});
