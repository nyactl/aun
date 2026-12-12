import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'word-count',
  title: 'Word count',
  description: 'Shows the word count and the reading time in the status bar.',
  activation: 'startup',
  load: () => import('./index'),
});
