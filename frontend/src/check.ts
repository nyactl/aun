/**
 * The page `aun check` drives in a headless browser. It sets up the
 * same module registry and render service as the editor page, so a block
 * renders here exactly as it does there.
 */
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import catalog from '@catalog/renderers.json';
import manifests from 'virtual:aun-profile';
import type { Configuration } from './core/configuration';
import { Editor } from './core/editor';
import type { Hunk } from './core/lines';
import { hardWraps } from './core/markdown/hard-wraps';
import { markdownSupport } from './core/markdown/language';
import { collectRenderables } from './core/markdown/renderables';
import { ModuleRegistry } from './core/modules/registry';
import { RenderService } from './core/rendering/render-service';
import { serverApi } from './core/server-api';
import { createShell } from './core/shell/shell';

interface Finding {
  /** The line of the file the renderer complains about, counted from 1. */
  readonly line: number;
  readonly language: string;
  readonly message: string;
}

interface Report {
  /** How many blocks had a renderer and were rendered. */
  readonly blocks: number;
  readonly findings: readonly Finding[];
  /** Join the lines of hard-wrapped text. */
  readonly hardWraps: readonly Hunk[];
}

declare global {
  interface Window {
    /** Resolves when `aunCheck` can be called. */
    aunCheckReady: Promise<void>;
    aunCheck(text: string): Promise<Report>;
  }
}

const parseTimeoutMilliseconds = 60_000;

async function prepare(): Promise<void> {
  const configuration = await serverApi.get<Configuration>('/api/configuration');
  const document = { path: '', name: 'check.md', kind: 'markdown' } as const;
  // Renderer modules get a context like any module; here its editor and
  // shell exist but are not on screen.
  const detached = window.document.createElement('div');
  const shell = createShell(detached);
  const editor = new Editor({
    parent: shell.editorParent,
    kind: document.kind,
    extensions: [],
    localChange: () => undefined,
  });
  const registry: ModuleRegistry = new ModuleRegistry(
    manifests.filter((manifest) => manifest.activation === 'renderer'),
    configuration,
    document.kind,
    (manifest) => ({
      options: configuration.modules[manifest.identifier]?.options ?? {},
      configuration,
      document,
      editor,
      shell,
      commands: { list: () => [], run: () => Promise.resolve() },
      rendering: {
        catalog,
        rendererFor: (language) => rendering.rendererFor(language),
        render: (request) => rendering.render(request),
        renderWith: (identifier, choice, request) =>
          rendering.renderWith(identifier, choice, request),
      },
      session: {
        state: () => ({
          type: 'state',
          modified: false,
          editorAttached: false,
          diskConflict: false,
        }),
        onStateChange: () => () => undefined,
        sharedText: () => '',
      },
      server: serverApi,
    }),
  );
  const rendering = new RenderService({
    configuration,
    catalog,
    provider: registry,
    server: serverApi,
  });

  window.aunCheck = async (text) => {
    const state = EditorState.create({
      doc: text,
      extensions: [EditorState.lineSeparator.of('\n'), markdownSupport(null)],
    });
    const tree = ensureSyntaxTree(state, text.length, parseTimeoutMilliseconds);
    if (tree === null) {
      throw new Error('parsing the file took too long');
    }
    const findings: Finding[] = [];
    let blocks = 0;
    for (const renderable of collectRenderables(state, tree)) {
      if (rendering.rendererFor(renderable.language) === null) {
        continue;
      }
      blocks++;
      const outcome = await rendering.render({
        language: renderable.language,
        source: renderable.source,
        inline: renderable.inline,
        dark: false,
      });
      const complaint =
        outcome.kind === 'failed'
          ? { message: outcome.message, line: outcome.line }
          : outcome.notice === null
            ? null
            : { message: outcome.notice, line: null };
      if (complaint !== null) {
        findings.push({
          line: renderable.sourceLine + (complaint.line ?? 1) - 1,
          language: renderable.language,
          message: complaint.message,
        });
      }
    }
    return { blocks, findings, hardWraps: hardWraps(state.doc, tree) };
  };
}

window.aunCheckReady = prepare();
