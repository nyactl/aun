import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'math',
  title: 'Mathematics',
  description: 'Renders mathematics with KaTeX.',
  activation: 'renderer',
  documentKinds: ['markdown'],
  renderers: ['math'],
  load: () => import('./index'),
});
