import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'character-checks',
  title: 'Character checks',
  description:
    'Flags invisible and suspicious characters, mixed line endings and a byte order mark.',
  activation: 'startup',
  commands: [
    {
      identifier: 'character-checks.next',
      title: 'Go to the next suspicious character',
      shortcut: 'Alt-c',
    },
  ],
  load: () => import('./index'),
});
