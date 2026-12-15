/**
 * The light build: the core, the small modules and the renderers most files
 * need. It leaves out PlantUML and Graphviz, which are the largest parts of
 * the full build, the version comparison, the diff view and the Vim mode.
 */
import type { ModuleManifest } from '../core/modules/module';
import alertFolding from '../modules/alert-folding/manifest';
import characterChecks from '../modules/character-checks/manifest';
import codeBlocks from '../modules/code-blocks/manifest';
import commandPalette from '../modules/command-palette/manifest';
import diagramViewer from '../modules/diagram-viewer/manifest';
import fileLanguage from '../modules/file-language/manifest';
import hoverPreview from '../modules/hover-preview/manifest';
import math from '../modules/math/manifest';
import mermaid from '../modules/mermaid/manifest';
import navigation from '../modules/navigation/manifest';
import outline from '../modules/outline/manifest';
import pasteMarkdown from '../modules/paste-markdown/manifest';
import readingMode from '../modules/reading-mode/manifest';
import tableEditing from '../modules/table-editing/manifest';
import taskToggle from '../modules/task-toggle/manifest';
import whitespace from '../modules/whitespace/manifest';
import wordCount from '../modules/word-count/manifest';

const manifests: readonly ModuleManifest[] = [
  mermaid,
  math,
  whitespace,
  characterChecks,
  fileLanguage,
  codeBlocks,
  diagramViewer,
  tableEditing,
  taskToggle,
  alertFolding,
  hoverPreview,
  pasteMarkdown,
  outline,
  navigation,
  readingMode,
  commandPalette,
  wordCount,
];

export default manifests;
