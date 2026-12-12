/** The full build: every module. */
import type { ModuleManifest } from '../core/modules/module';
import fileLanguage from '../modules/file-language/manifest';
import graphviz from '../modules/graphviz/manifest';
import math from '../modules/math/manifest';
import mermaid from '../modules/mermaid/manifest';
import plantuml from '../modules/plantuml/manifest';
import versionComparison from '../modules/version-comparison/manifest';
import whitespace from '../modules/whitespace/manifest';

const manifests: readonly ModuleManifest[] = [
  mermaid,
  plantuml,
  graphviz,
  math,
  versionComparison,
  whitespace,
  fileLanguage,
];

export default manifests;
