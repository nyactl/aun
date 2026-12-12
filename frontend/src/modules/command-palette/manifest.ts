import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'command-palette',
  title: 'Command palette',
  description: 'Lists every action with its keyboard shortcut and runs the chosen one.',
  activation: 'command',
  commands: [
    { identifier: 'command-palette.open', title: 'Show all commands', shortcut: 'Mod-Shift-p' },
  ],
  load: () => import('./index'),
});
