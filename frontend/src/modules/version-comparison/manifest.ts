import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'version-comparison',
  title: 'Version comparison',
  description: 'Renders a diagram with a second version of its renderer, side by side.',
  activation: 'command',
  documentKinds: ['markdown'],
  commands: [
    {
      identifier: 'version-comparison.compare',
      title: 'Compare renderer versions for the diagram at the cursor',
      shortcut: 'Alt-v',
    },
  ],
  load: () => import('./index'),
});
