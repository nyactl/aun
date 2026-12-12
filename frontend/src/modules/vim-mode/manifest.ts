import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'vim-mode',
  title: 'Vim mode',
  description: 'Vim key bindings in the editor.',
  activation: 'command',
  startupOption: 'active',
  commands: [
    { identifier: 'vim-mode.toggle', title: 'Toggle Vim key bindings', shortcut: 'Alt-m' },
  ],
  load: () => import('./index'),
});
