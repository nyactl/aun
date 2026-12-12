import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'whitespace',
  title: 'Whitespace',
  description: 'Shows spaces, tabs, trailing whitespace and line endings.',
  activation: 'startup',
  commands: [
    { identifier: 'whitespace.toggle', title: 'Toggle whitespace display', shortcut: 'Alt-w' },
  ],
  load: () => import('./index'),
});
