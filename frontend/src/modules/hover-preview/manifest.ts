import { defineManifest } from '../../core/modules/module';

export default defineManifest({
  identifier: 'hover-preview',
  title: 'Hover preview',
  description: 'Shows where a link goes, what a footnote says and what an abbreviation means.',
  activation: 'startup',
  documentKinds: ['markdown'],
  load: () => import('./index'),
});
