/** The full build: every module. */
import type { ModuleManifest } from '../core/modules/module';
import fileLanguage from '../modules/file-language/manifest';
import whitespace from '../modules/whitespace/manifest';

const manifests: readonly ModuleManifest[] = [whitespace, fileLanguage];

export default manifests;
