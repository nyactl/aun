import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'alert-folding',
  title: 'Alert folding',
  description: 'Folds alerts and callouts down to their title.',
  activation: 'startup',
  documentKinds: ['markdown'],
  commands: [
    {
      identifier: 'alert-folding.toggle',
      title: 'Fold or unfold the alert at the cursor',
      shortcut: 'Alt-a',
    },
    { identifier: 'alert-folding.fold-all', title: 'Fold all alerts', shortcut: 'Alt-Shift-a' },
  ],
  load: () => import('./index'),
});
