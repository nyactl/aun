import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'paste-markdown',
  title: 'Paste as Markdown',
  description: 'Turns rich text and HTML from the clipboard into clean Markdown when pasted.',
  activation: 'startup',
  documentKinds: ['markdown'],
  load: () => import('./index'),
});
