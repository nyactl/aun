import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'diff-view',
  title: 'Diff view',
  description: 'Compares the document with the last commit or any other, side by side or unified.',
  activation: 'command',
  commands: [
    { identifier: 'diff-view.open', title: 'Compare with a git revision', shortcut: 'Alt-d' },
  ],
  load: () => import('./index'),
});
