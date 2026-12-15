/**
 * The one interface every feature and every renderer plugs in through.
 *
 * A module has two parts. Its manifest is small, static and part of the
 * page's first script: it says what the module is called, when to load it
 * and which commands and renderers it offers. Its implementation is a
 * separate chunk that the registry imports when the module is first needed.
 * A build profile is nothing but a list of manifests.
 */
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { CommandDeclaration, CommandHandler } from '../commands';
import type { Configuration } from '../configuration';
import type { CodeLanguageResolver } from '../markdown/language';
import type { DocumentKind, SessionState } from '../protocol';
import type {
  CatalogRenderer,
  LibraryChoice,
  RenderOutcome,
  RenderRequest,
} from '../rendering/renderer';
import type { RendererImplementation } from '../rendering/renderer';
import type { ServerApi } from '../server-api';
import type { Shell } from '../shell/shell';

/**
 * When the registry loads a module:
 * - "startup": right after the page has shown the document;
 * - "command": when one of its commands runs for the first time;
 * - "renderer": when the document first needs one of its renderers;
 * - "table": when the document first shows a table.
 */
export type Activation = 'startup' | 'command' | 'renderer' | 'table';

/**
 * A button in the toolbar that runs one of the module's commands. It is
 * declared in the manifest, so the button is there before the module's code
 * is loaded, and the first click loads it.
 */
export interface ToolbarDeclaration {
  /** The identifier of the command the button runs. */
  readonly command: string;
  /** The text on the button. */
  readonly label: string;
  /** Lower comes first; the core's own controls start at 10. */
  readonly order: number;
}

/**
 * A button on every table, diagram and formula block of the document. It
 * runs one of the module's commands with the cursor at that block. Like a
 * toolbar button it is there before the module's code is loaded.
 */
export interface BlockActionDeclaration {
  /** The identifier of the command the button runs. */
  readonly command: string;
  /** The text on the button. */
  readonly label: string;
}

export interface ModuleManifest {
  /** Unique name; also the key of the module's table in the configuration. */
  readonly identifier: string;
  readonly title: string;
  readonly description: string;
  readonly activation: Activation;
  /** The kinds of document the module makes sense for. */
  readonly documentKinds: readonly DocumentKind[];
  /** Whether the module is on unless the configuration says otherwise. */
  readonly enabledByDefault: boolean;
  readonly commands: readonly CommandDeclaration[];
  readonly toolbar: readonly ToolbarDeclaration[];
  readonly blockActions: readonly BlockActionDeclaration[];
  /**
   * The name of a boolean option of the module. When the configuration sets
   * it, the module is loaded at startup whatever its activation, so that a
   * module that normally waits for its command can start switched on.
   */
  readonly startupOption?: string;
  /** Identifiers of the catalog renderers the module implements. */
  readonly renderers: readonly string[];
  /** Imports the implementation chunk. */
  load(): Promise<{ readonly default: ModuleFactory }>;
}

type ManifestDefaults =
  'documentKinds' | 'enabledByDefault' | 'commands' | 'toolbar' | 'blockActions' | 'renderers';

/** Fills in what most manifests leave at the default. */
export function defineManifest(
  manifest: Omit<ModuleManifest, ManifestDefaults> &
    Partial<Pick<ModuleManifest, ManifestDefaults>>,
): ModuleManifest {
  return {
    documentKinds: ['markdown', 'text'],
    enabledByDefault: true,
    commands: [],
    toolbar: [],
    blockActions: [],
    renderers: [],
    ...manifest,
  };
}

export type ModuleFactory = (context: ModuleContext) => ModuleInstance | Promise<ModuleInstance>;

/** What an activated module hands back to the registry. */
export interface ModuleInstance {
  /** A handler for every command the manifest declares. */
  readonly commands?: Readonly<Record<string, CommandHandler>>;
  /** An implementation for every renderer the manifest declares. */
  readonly renderers?: Readonly<Record<string, RendererImplementation>>;
}

export interface DocumentInformation {
  readonly path: string;
  readonly name: string;
  readonly kind: DocumentKind;
}

/** The editor, as far as modules may touch it. */
export interface EditorAccess {
  readonly view: EditorView;
  /** Adds an editor extension; the result removes it again. */
  addExtension(extension: Extension): () => void;
  /** Sets how fenced code blocks find the language to highlight them with. */
  setCodeLanguages(resolver: CodeLanguageResolver): void;
  /** Whether the page currently uses the dark theme. */
  isDark(): boolean;
}

/** Rendering, as far as modules may use it. */
export interface RenderingAccess {
  readonly catalog: readonly CatalogRenderer[];
  rendererFor(language: string): string | null;
  render(request: RenderRequest): Promise<RenderOutcome>;
  renderWith(
    identifier: string,
    choice: LibraryChoice,
    request: RenderRequest,
  ): Promise<RenderOutcome>;
}

export interface SessionAccess {
  state(): SessionState;
  /** Calls the listener on every change of the state; the result stops that. */
  onStateChange(listener: (state: SessionState) => void): () => void;
  /**
   * The text as the server last had it. It differs from the text on the
   * page while changes here wait or conflict with a change made elsewhere.
   */
  sharedText(): string;
}

export interface CommandAccess {
  list(): readonly (CommandDeclaration & { readonly run: CommandHandler })[];
  run(identifier: string): Promise<void>;
}

/** Everything a module can reach. Modules never import each other. */
export interface ModuleContext {
  /** The module's own options from the configuration file. */
  readonly options: Readonly<Record<string, unknown>>;
  readonly configuration: Configuration;
  readonly document: DocumentInformation;
  readonly editor: EditorAccess;
  readonly shell: Shell;
  readonly commands: CommandAccess;
  readonly rendering: RenderingAccess;
  readonly session: SessionAccess;
  readonly server: ServerApi;
}
