/** The full build: every module. */
import type { ModuleManifest } from '../core/modules/module';
import alertFolding from '../modules/alert-folding/manifest';
import characterChecks from '../modules/character-checks/manifest';
import codeBlocks from '../modules/code-blocks/manifest';
import commandPalette from '../modules/command-palette/manifest';
import diagramViewer from '../modules/diagram-viewer/manifest';
import diffView from '../modules/diff-view/manifest';
import fileLanguage from '../modules/file-language/manifest';
import graphviz from '../modules/graphviz/manifest';
import hoverPreview from '../modules/hover-preview/manifest';
import math from '../modules/math/manifest';
import mermaid from '../modules/mermaid/manifest';
import navigation from '../modules/navigation/manifest';
import outline from '../modules/outline/manifest';
import pasteMarkdown from '../modules/paste-markdown/manifest';
import plantuml from '../modules/plantuml/manifest';
import readingMode from '../modules/reading-mode/manifest';
import tableEditing from '../modules/table-editing/manifest';
import taskToggle from '../modules/task-toggle/manifest';
import versionComparison from '../modules/version-comparison/manifest';
import vimMode from '../modules/vim-mode/manifest';
import whitespace from '../modules/whitespace/manifest';
import wordCount from '../modules/word-count/manifest';

const manifests: readonly ModuleManifest[] = [
  mermaid,
  plantuml,
  graphviz,
  math,
  versionComparison,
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
  diffView,
  readingMode,
  vimMode,
  commandPalette,
  wordCount,
];

export default manifests;
