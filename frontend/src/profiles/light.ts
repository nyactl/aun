/** The light build: the core, the small modules and the renderers most files need. */
import type { ModuleManifest } from '../core/modules/module';
import fileLanguage from '../modules/file-language/manifest';
import math from '../modules/math/manifest';
import mermaid from '../modules/mermaid/manifest';
import whitespace from '../modules/whitespace/manifest';

const manifests: readonly ModuleManifest[] = [mermaid, math, whitespace, fileLanguage];

export default manifests;
