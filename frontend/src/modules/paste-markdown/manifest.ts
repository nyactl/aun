import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'paste-markdown',
  title: 'Paste as Markdown',
  description:
    'Turns rich text and HTML from the clipboard into clean Markdown when pasted, and an address pasted over selected text into a link.',
  activation: 'startup',
  documentKinds: ['markdown'],
  load: () => import('./index'),
});
