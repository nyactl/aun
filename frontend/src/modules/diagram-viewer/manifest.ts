import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'diagram-viewer',
  title: 'Diagram viewer',
  description:
    'Shows a diagram, a formula or a table over the whole window, to zoom, move and go through the others.',
  activation: 'command',
  documentKinds: ['markdown'],
  commands: [
    {
      identifier: 'diagram-viewer.open',
      title: 'Show the diagram at the cursor full screen',
      shortcut: 'Alt-Enter',
      vimKeys: 'f',
    },
  ],
  blockActions: [{ command: 'diagram-viewer.open', label: 'Full screen' }],
  load: () => import('./index'),
});
