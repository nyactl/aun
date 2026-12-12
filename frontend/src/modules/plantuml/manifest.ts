import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'plantuml',
  title: 'PlantUML',
  description: 'Renders PlantUML diagrams in the browser, without Java or a server.',
  activation: 'renderer',
  documentKinds: ['markdown'],
  renderers: ['plantuml'],
  load: () => import('./index'),
});
