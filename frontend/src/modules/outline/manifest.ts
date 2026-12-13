import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'outline',
  title: 'Outline',
  description: 'Lists the headings in a sidebar and folds the document by heading.',
  activation: 'command',
  startupOption: 'visible',
  documentKinds: ['markdown'],
  commands: [
    { identifier: 'outline.toggle', title: 'Toggle the outline', shortcut: 'Alt-o' },
    {
      identifier: 'outline.fold',
      title: 'Fold or unfold the section at the cursor',
      shortcut: 'Alt-z',
    },
    { identifier: 'outline.fold-all', title: 'Fold all sections', shortcut: 'Alt-Shift-z' },
    { identifier: 'outline.unfold-all', title: 'Unfold all sections', shortcut: 'Alt-Shift-u' },
  ],
  toolbar: [{ command: 'outline.toggle', label: 'Outline', order: 2 }],
  load: () => import('./index'),
});
