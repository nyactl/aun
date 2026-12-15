/**
 * Wires the core together once the server has said what document this is:
 * editor, synchronisation, rendering, commands and the module registry.
 */
import { redo, undo } from '@codemirror/commands';
import catalog from '@catalog/renderers.json';
import {
  addAppearanceControls,
  appearanceCommands,
  commandButton,
  withShortcut,
} from './appearance-controls';
import { CommandRegistry } from './commands';
import type { Configuration } from './configuration';
import { connect, type Connection } from './connection';
import {
  cursorReporting,
  followEditorViewport,
  hideEditorCursor,
  showEditorCursor,
} from './editor-cursor';
import { Editor } from './editor';
import { livePreview, setDarkTheme } from './markdown/live-preview';
import type { BlockAction } from './markdown/widgets';
import type { ModuleContext, ModuleManifest } from './modules/module';
import { ModuleRegistry } from './modules/registry';
import { protocolVersion, type ServerMessage, type SessionState, type Welcome } from './protocol';
import { RenderService } from './rendering/render-service';
import { serverApi } from './server-api';
import { createShell, type BannerAction, type Shell } from './shell/shell';
import { Synchronizer, type SynchronizationStatus } from './synchronizer';
import { Theme } from './theme';
import { Typography } from './typography';

/** The address the page loads an image of the document from. */
export function imageAddress(source: string, remoteImages: boolean): string | null {
  if (/^data:image\//i.test(source)) {
    return source;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) || source.startsWith('//')) {
    return remoteImages && /^https?:/i.test(source) ? source : null;
  }
  if (source.startsWith('/')) {
    return null;
  }
  const path = source.replace(/[?#].*$/, '');
  try {
    return `/files/${decodeURI(path).split('/').map(encodeURIComponent).join('/')}`;
  } catch {
    return null;
  }
}

/**
 * The commands that show the two sides of a conflict. The core does not
 * know who provides them; where no module does, the banners do without.
 */
const differenceCommands = {
  disk: 'diff-view.compare-disk',
  shared: 'diff-view.compare-shared',
};

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class Application {
  private readonly shell: Shell;
  private readonly editor: Editor;
  private readonly synchronizer: Synchronizer;
  private readonly commands: CommandRegistry;
  private readonly registry: ModuleRegistry;
  private readonly rendering: RenderService;
  private readonly configuration: Configuration;
  private readonly theme: Theme;
  private readonly typography: Typography;
  private readonly stateListeners = new Set<(state: SessionState) => void>();
  private state: SessionState;
  private connected = true;
  private removeConflictBanner: (() => void) | null = null;
  private removeDiskBanner: (() => void) | null = null;
  private removeConnectionBanner: (() => void) | null = null;

  /**
   * A banner that asks to choose between two sides offers to look at them
   * first, if a module of the build can show them.
   */
  private showDifference(command: string): BannerAction[] {
    return this.commands.list().some(({ identifier }) => identifier === command)
      ? [
          {
            label: 'Show the difference',
            run: () => {
              void this.commands.run(command);
            },
          },
        ]
      : [];
  }
  private readonly stateItem: HTMLElement;

  private tablesShown = false;

  /** The first table of the document starts the modules that wait for one. */
  private tableShown(): void {
    if (this.tablesShown) {
      return;
    }
    this.tablesShown = true;
    void this.registry.activateTableModules().then((failures) => {
      this.reportFailures(failures);
    });
  }

  private reportFailures(failures: readonly { manifest: ModuleManifest; error: unknown }[]): void {
    for (const failure of failures) {
      this.shell.notify(
        'error',
        `The ${failure.manifest.title} module failed to start: ${describe(failure.error)}`,
      );
    }
  }

  /** The buttons the modules declare for blocks, each running its command. */
  private blockActions(): BlockAction[] {
    return this.registry.blockActions().flatMap((declared) => {
      const command = this.commands.list().find((known) => known.identifier === declared.command);
      return command === undefined
        ? []
        : [
            {
              label: declared.label,
              title: withShortcut(command.title, command),
              run: () => {
                void this.commands.run(command.identifier);
              },
            },
          ];
    });
  }

  constructor(
    shell: Shell,
    private readonly connection: Connection,
    welcome: Welcome,
    manifests: readonly ModuleManifest[],
  ) {
    this.shell = shell;
    this.configuration = welcome.configuration;
    this.state = welcome.state;
    const { document: description } = welcome;
    window.document.title = `${description.name} · aun`;

    this.commands = new CommandRegistry((command, error) => {
      shell.notify('error', `${command.title} failed: ${describe(error)}`);
    });
    this.registry = new ModuleRegistry(
      manifests,
      this.configuration,
      description.kind,
      (manifest) => this.contextFor(manifest, welcome),
    );
    const rendering = new RenderService({
      configuration: this.configuration,
      catalog: catalog,
      provider: this.registry,
      server: serverApi,
    });
    this.rendering = rendering;

    this.typography = new Typography(this.configuration.editor);
    this.theme = new Theme(this.configuration.editor.theme);
    const dark = this.theme.dark;
    this.theme.onChange(() => {
      if (this.theme.dark !== this.editor.isDark()) {
        this.editor.setDark(this.theme.dark);
        this.editor.view.dispatch({ effects: setDarkTheme.of(this.theme.dark) });
      }
    });
    this.typography.onChange(() => {
      this.editor.view.requestMeasure();
    });

    shell.editorParent.dataset.kind = description.kind;
    this.editor = new Editor({
      parent: shell.editorParent,
      kind: description.kind,
      extensions: [
        description.kind === 'markdown'
          ? livePreview(
              {
                rendererFor: (language) => rendering.rendererFor(language),
                render: (request) => rendering.render(request),
                imageAddress: (source) =>
                  imageAddress(source, this.configuration.editor.remoteImages),
                blockActions: () => this.blockActions(),
                tableShown: () => {
                  this.tableShown();
                },
              },
              dark,
            )
          : [],
        cursorReporting((line, column) => {
          connection.send({ type: 'cursor', line, column });
        }),
      ],
      localChange: () => {
        this.synchronizer.localChange();
      },
    });
    this.editor.setDark(dark);

    this.synchronizer = new Synchronizer({
      document: this.editor,
      send: (message) => {
        connection.send(message);
      },
      schedule: (task, milliseconds) => {
        const timer = window.setTimeout(task, milliseconds);
        return () => {
          window.clearTimeout(timer);
        };
      },
      statusChanged: (status) => {
        this.synchronizationChanged(status);
      },
    });

    const name = window.document.createElement('button');
    name.type = 'button';
    name.className = 'aun-status-button aun-status-name';
    name.textContent = description.name;
    name.title = `${description.path} (click to copy the path)`;
    name.addEventListener('click', () => {
      void navigator.clipboard.writeText(description.path).then(
        () => {
          shell.notify('information', 'Copied the path of the file.');
        },
        (error: unknown) => {
          shell.notify('error', `The path could not be copied: ${describe(error)}`);
        },
      );
    });
    shell.addStatusItem('left', 0).element.append(name);
    this.stateItem = shell.addStatusItem('left', 1).element;
    this.stateItem.dataset.role = 'document-state';

    this.registerCoreCommands();
    addAppearanceControls(shell, this.theme, this.typography, (identifier) => {
      void this.commands.run(identifier);
    });
    for (const command of this.registry.commands()) {
      this.commands.register(command);
    }
    for (const declared of this.registry.toolbar()) {
      const command = this.commands.list().find((known) => known.identifier === declared.command);
      if (command !== undefined) {
        shell.addToolbarItem(declared.order).element.append(
          commandButton(declared.label, command, (identifier) => {
            void this.commands.run(identifier);
          }),
        );
      }
    }
    window.addEventListener(
      'keydown',
      (event) => {
        if (this.commands.handleKey(event)) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true,
    );

    this.synchronizer.handle(welcome);
    this.showState();
    this.editor.view.focus();
    performance.mark('aun-document-shown');
    window.document.documentElement.dataset.ready = 'document';

    void this.registry.activateStartupModules().then((failures) => {
      this.reportFailures(failures);
      window.document.documentElement.dataset.ready = 'modules';
    });
  }

  receive(message: ServerMessage): void {
    switch (message.type) {
      case 'welcome':
      case 'changed':
      case 'editAccepted':
      case 'editRejected':
        if (message.type === 'welcome') {
          this.setState(message.state);
        }
        this.synchronizer.handle(message);
        break;
      case 'state':
        this.setState(message);
        break;
      case 'editorCursor':
        showEditorCursor(
          this.editor.view,
          message.line,
          this.configuration.editor.followEditorCursor,
        );
        break;
      case 'editorViewport':
        if (this.configuration.editor.followEditorScroll) {
          followEditorViewport(this.editor.view, message.topLine);
        }
        break;
      case 'notification':
        this.shell.notify(message.level, message.message);
        break;
    }
  }

  /**
   * Without the connection nothing typed would reach the file, so the
   * document cannot be changed until the connection is back.
   */
  setConnected(connected: boolean): void {
    this.connected = connected;
    this.showState();
    this.editor.setReadOnly(!connected);
    if (!connected && this.removeConnectionBanner === null) {
      this.removeConnectionBanner = this.shell.showBanner(
        'The connection to aun is lost, so the document cannot be changed until it is back; the page keeps trying.',
        [],
      );
    } else if (connected && this.removeConnectionBanner !== null) {
      this.removeConnectionBanner();
      this.removeConnectionBanner = null;
    }
  }

  private contextFor(manifest: ModuleManifest, welcome: Welcome): ModuleContext {
    return {
      options: this.configuration.modules[manifest.identifier]?.options ?? {},
      configuration: this.configuration,
      document: {
        path: welcome.document.path,
        name: welcome.document.name,
        kind: welcome.document.kind,
      },
      editor: this.editor,
      shell: this.shell,
      commands: {
        list: () => this.commands.list(),
        run: (identifier) => this.commands.run(identifier),
      },
      rendering: {
        catalog: catalog,
        rendererFor: (language) => this.rendering.rendererFor(language),
        render: (request) => this.rendering.render(request),
        renderWith: (identifier, choice, request) =>
          this.rendering.renderWith(identifier, choice, request),
      },
      session: {
        state: () => this.state,
        onStateChange: (listener) => {
          this.stateListeners.add(listener);
          return () => {
            this.stateListeners.delete(listener);
          };
        },
        sharedText: () => this.synchronizer.sharedText,
      },
      server: serverApi,
    };
  }

  private registerCoreCommands(): void {
    this.commands.register({
      identifier: 'document.save',
      title: 'Save',
      shortcut: 'Mod-s',
      run: () => {
        this.synchronizer.flush();
        this.connection.send({ type: 'save', force: false });
      },
    });
    this.commands.register({
      identifier: 'banner.focus',
      title: 'Go to the message above the document',
      shortcut: 'Alt-b',
      run: () => {
        if (!this.shell.focusBanner()) {
          this.shell.notify('information', 'There is no message above the document.');
        }
      },
    });
    this.commands.register({
      identifier: 'document.undo',
      title: 'Undo',
      shortcut: 'Mod-z',
      run: () => {
        this.undoOrRedo('undo');
      },
    });
    this.commands.register({
      identifier: 'document.redo',
      title: 'Redo',
      shortcut: 'Mod-Shift-z',
      run: () => {
        this.undoOrRedo('redo');
      },
    });
    this.commands.register({
      ...appearanceCommands.cycleTheme,
      run: () => {
        this.theme.cycle();
      },
    });
    this.commands.register({
      ...appearanceCommands.increaseFontSize,
      run: () => {
        this.typography.increase();
      },
    });
    this.commands.register({
      ...appearanceCommands.decreaseFontSize,
      run: () => {
        this.typography.decrease();
      },
    });
    this.commands.register({
      ...appearanceCommands.resetFontSize,
      run: () => {
        this.typography.reset();
      },
    });
  }

  /**
   * With an editor attached, its undo history is the only one that knows
   * every change, so undo and redo happen there and come back as changes.
   */
  private undoOrRedo(direction: 'undo' | 'redo'): void {
    if (this.state.editorAttached) {
      this.synchronizer.flush();
      this.connection.send({ type: direction });
    } else if (direction === 'undo') {
      undo(this.editor.view);
    } else {
      redo(this.editor.view);
    }
  }

  private setState(state: SessionState): void {
    const detached = this.state.editorAttached && !state.editorAttached;
    this.state = state;
    if (detached) {
      hideEditorCursor(this.editor.view);
    }
    this.showState();
    for (const listener of this.stateListeners) {
      listener(state);
    }

    if (state.diskConflict && this.removeDiskBanner === null) {
      this.removeDiskBanner = this.shell.showBanner(
        'The file changed on disk in the same place as the unsaved changes here.',
        [
          ...this.showDifference(differenceCommands.disk),
          {
            label: 'Overwrite the file',
            kind: 'danger',
            run: () => {
              this.connection.send({ type: 'save', force: true });
            },
          },
          {
            label: 'Load the file from disk',
            kind: 'danger',
            run: () => {
              this.connection.send({ type: 'reload' });
            },
          },
        ],
      );
    } else if (!state.diskConflict && this.removeDiskBanner !== null) {
      this.removeDiskBanner();
      this.removeDiskBanner = null;
    }
  }

  private synchronizationChanged(status: SynchronizationStatus): void {
    this.showState();
    if (status === 'conflict' && this.removeConflictBanner === null) {
      const other = this.state.editorAttached ? 'in the editor' : 'outside this page';
      this.removeConflictBanner = this.shell.showBanner(
        `Your changes overlap with a change made ${other}; neither side is lost until you choose.`,
        [
          ...this.showDifference(differenceCommands.shared),
          {
            label: 'Keep my changes',
            kind: 'danger',
            run: () => {
              this.synchronizer.resolveConflict('mine');
            },
          },
          {
            label: 'Discard my changes',
            kind: 'danger',
            run: () => {
              this.synchronizer.resolveConflict('theirs');
            },
          },
        ],
      );
    } else if (status !== 'conflict' && this.removeConflictBanner !== null) {
      this.removeConflictBanner();
      this.removeConflictBanner = null;
    }
  }

  private showState(): void {
    let text: string;
    if (!this.connected) {
      text = 'disconnected';
    } else if (this.synchronizer.status === 'conflict') {
      text = 'conflict';
    } else if (this.synchronizer.status === 'pending' || this.state.modified) {
      text = 'unsaved';
    } else {
      text = 'saved';
    }
    this.stateItem.textContent = text;
    this.stateItem.dataset.state = text;
  }
}

/** Starts the page inside `root` with the modules of the build profile. */
export function startApplication(root: HTMLElement, manifests: readonly ModuleManifest[]): void {
  const shell = createShell(root);
  let application: Application | null = null;
  const connection = connect({
    message(message) {
      if (application !== null) {
        application.receive(message);
        return;
      }
      if (message.type !== 'welcome') {
        return;
      }
      if (message.protocolVersion !== protocolVersion) {
        shell.notify(
          'error',
          `This page speaks protocol version ${protocolVersion}, the server ${message.protocolVersion}. Reload the page.`,
        );
        return;
      }
      application = new Application(shell, connection, message, manifests);
    },
    connectivity(connected) {
      application?.setConnected(connected);
    },
  });
}
