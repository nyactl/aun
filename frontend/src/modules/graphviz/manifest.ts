import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'graphviz',
  title: 'Graphviz',
  description: 'Renders Graphviz (dot) graphs.',
  activation: 'renderer',
  documentKinds: ['markdown'],
  renderers: ['graphviz'],
  load: () => import('./index'),
});
