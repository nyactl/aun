import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'navigation',
  title: 'Navigation',
  description:
    'Jumps from heading to heading and from block to block, and lists the keys of reading mode, Vim mode, the viewer and tables.',
  activation: 'command',
  documentKinds: ['markdown'],
  commands: [
    {
      identifier: 'navigation.next-heading',
      title: 'Go to the next heading',
      shortcut: '',
      vimKeys: ']]',
    },
    {
      identifier: 'navigation.previous-heading',
      title: 'Go to the previous heading',
      shortcut: '',
      vimKeys: '[[',
    },
    {
      identifier: 'navigation.next-block',
      title: 'Go to the next diagram, formula or table',
      shortcut: '',
      vimKeys: ']d',
    },
    {
      identifier: 'navigation.previous-block',
      title: 'Go to the previous diagram, formula or table',
      shortcut: '',
      vimKeys: '[d',
    },
    {
      identifier: 'navigation.keys',
      title: 'Show the keys of reading mode, Vim mode, the viewer and tables',
      shortcut: 'Alt-k',
    },
  ],
  load: () => import('./index'),
});
