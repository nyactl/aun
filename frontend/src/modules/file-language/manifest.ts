import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'file-language',
  title: 'File language',
  description: 'Syntax highlighting for files that are not Markdown, chosen by file name.',
  activation: 'startup',
  documentKinds: ['text'],
  load: () => import('./index'),
});
