import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'code-blocks',
  title: 'Code blocks',
  description: 'Highlights the syntax of fenced code blocks and adds a copy button.',
  activation: 'startup',
  documentKinds: ['markdown'],
  commands: [
    {
      identifier: 'code-blocks.copy',
      title: 'Copy the code block at the cursor',
      shortcut: 'Alt-Shift-c',
    },
  ],
  load: () => import('./index'),
});
