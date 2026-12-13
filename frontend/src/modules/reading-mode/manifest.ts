import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'reading-mode',
  title: 'Reading mode',
  description:
    'Reading mode shows the page as a reader sees it: a serif font, short lines, no markup and no status bar. Focus mode dims all but the current block.',
  activation: 'command',
  startupOption: 'active',
  documentKinds: ['markdown'],
  commands: [
    { identifier: 'reading-mode.toggle', title: 'Toggle reading mode', shortcut: 'Alt-r' },
    { identifier: 'reading-mode.focus', title: 'Toggle focus mode', shortcut: 'Alt-f' },
  ],
  load: () => import('./index'),
});
