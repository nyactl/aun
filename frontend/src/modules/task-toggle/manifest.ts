import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'task-toggle',
  title: 'Task toggle',
  description: 'Ticks and unticks task list checkboxes with a click or a key.',
  activation: 'startup',
  documentKinds: ['markdown'],
  commands: [
    {
      identifier: 'task-toggle.toggle',
      title: 'Toggle the task on the current line',
      shortcut: 'Mod-Enter',
    },
  ],
  load: () => import('./index'),
});
