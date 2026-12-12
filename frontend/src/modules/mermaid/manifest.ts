import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'mermaid',
  title: 'Mermaid',
  description: 'Renders mermaid diagrams.',
  activation: 'renderer',
  documentKinds: ['markdown'],
  renderers: ['mermaid'],
  load: () => import('./index'),
});
