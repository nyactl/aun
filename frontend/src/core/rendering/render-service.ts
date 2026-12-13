import type { Configuration } from '../configuration';
import type { ServerApi } from '../server-api';
import { ServerError } from '../server-api';
import { loadLibrary } from './library-loader';
import {
  RenderFailure,
  type CatalogRenderer,
  type LibraryChoice,
  type RenderOutcome,
  type RenderRequest,
  type Renderer,
  type RendererImplementation,
} from './renderer';
import { sanitizeMarkup } from './sanitize';

/** Gives the service the implementations that enabled modules provide. */
export interface RendererProvider {
  /** Whether an enabled module of this build implements the renderer. */
  provides(identifier: string): boolean;
  /** Loads the module if needed and returns its implementation. */
  implementation(identifier: string): Promise<RendererImplementation>;
}

export interface RenderServiceOptions {
  readonly configuration: Configuration;
  readonly catalog: readonly CatalogRenderer[];
  readonly provider: RendererProvider;
  readonly server: ServerApi;
}

interface PreparedRenderer {
  readonly renderer: Renderer;
  readonly notice: string | null;
}

interface ServerRendering {
  readonly markup?: string;
  readonly failure?: { readonly message: string; readonly line?: number };
}

const outcomeCacheSize = 200;

/**
 * Renders fenced blocks and mathematics. It decides which renderer a
 * language belongs to, loads renderer modules and libraries on first use,
 * and remembers outcomes so that scrolling and unrelated edits render
 * nothing twice.
 */
export class RenderService {
  private readonly languages = new Map<string, string>();
  private readonly prepared = new Map<string, Promise<PreparedRenderer>>();
  private readonly outcomes = new Map<string, Promise<RenderOutcome>>();

  constructor(private readonly options: RenderServiceOptions) {
    for (const [identifier, renderer] of Object.entries(options.configuration.renderers)) {
      if (renderer.source !== 'server' && !options.provider.provides(identifier)) {
        continue;
      }
      for (const language of renderer.languages) {
        this.languages.set(language.toLowerCase(), identifier);
      }
    }
  }

  /** The identifier of the renderer for a language, or null if none is set up. */
  rendererFor(language: string): string | null {
    return this.languages.get(language) ?? null;
  }

  /** The languages that have a renderer. */
  renderedLanguages(): string[] {
    return [...this.languages.keys()];
  }

  /** Renders with the renderer and source the configuration names. */
  render(request: RenderRequest): Promise<RenderOutcome> {
    const identifier = this.rendererFor(request.language);
    if (identifier === null) {
      return Promise.resolve({
        kind: 'failed',
        message: `No renderer is set up for "${request.language}".`,
        line: null,
        notice: null,
      });
    }
    const configured = this.options.configuration.renderers[identifier];
    if (configured?.source === 'server') {
      return this.remember(`server:${identifier}`, request, () =>
        this.renderOnServer(identifier, request),
      );
    }
    return this.renderWith(
      identifier,
      {
        source: configured?.source ?? 'bundled',
        version: configured?.version ?? '',
      },
      request,
    );
  }

  /** Renders with an explicitly chosen copy of a browser renderer's library. */
  renderWith(
    identifier: string,
    choice: LibraryChoice,
    request: RenderRequest,
  ): Promise<RenderOutcome> {
    const key = `${identifier}:${choice.source}:${choice.version}`;
    return this.remember(key, request, async () => {
      let prepared: PreparedRenderer;
      try {
        prepared = await this.prepare(key, identifier, choice);
      } catch (error) {
        this.prepared.delete(key);
        return {
          kind: 'failed',
          message: `The ${identifier} renderer could not be loaded: ${describe(error)}`,
          line: null,
          notice: null,
        };
      }
      return run(prepared.renderer, request, prepared.notice);
    });
  }

  private prepare(
    key: string,
    identifier: string,
    choice: LibraryChoice,
  ): Promise<PreparedRenderer> {
    let prepared = this.prepared.get(key);
    if (prepared === undefined) {
      prepared = this.load(identifier, choice);
      this.prepared.set(key, prepared);
    }
    return prepared;
  }

  private async load(identifier: string, choice: LibraryChoice): Promise<PreparedRenderer> {
    const entry = this.options.catalog.find((candidate) => candidate.identifier === identifier);
    if (entry === undefined || !this.options.provider.provides(identifier)) {
      throw new Error(`this build has no ${identifier} renderer`);
    }
    const implementation = await this.options.provider.implementation(identifier);
    const loaded = await loadLibrary(
      entry,
      choice,
      implementation,
      this.options.configuration.resolver.cdnUrl,
      this.options.server,
    );
    const settings = {
      theme: this.options.configuration.renderers[identifier]?.theme ?? entry.themes?.[0] ?? '',
    };
    return {
      renderer: await implementation.create(loaded.library, settings),
      notice: loaded.notice,
    };
  }

  private async renderOnServer(identifier: string, request: RenderRequest): Promise<RenderOutcome> {
    try {
      const result = await this.options.server.post<ServerRendering>(
        `/api/renderers/${identifier}/render`,
        { language: request.language, source: request.source },
      );
      if (result.markup !== undefined) {
        return { kind: 'rendered', markup: sanitizeMarkup(result.markup), notice: null };
      }
      return {
        kind: 'failed',
        message: result.failure?.message ?? 'The renderer server sent no picture.',
        line: result.failure?.line ?? null,
        notice: null,
      };
    } catch (error) {
      const reason = error instanceof ServerError ? error.message : describe(error);
      return { kind: 'failed', message: reason, line: null, notice: null };
    }
  }

  private remember(
    rendererKey: string,
    request: RenderRequest,
    render: () => Promise<RenderOutcome>,
  ): Promise<RenderOutcome> {
    const key = [rendererKey, request.language, request.inline, request.dark, request.source].join(
      '\u0000',
    );
    const known = this.outcomes.get(key);
    if (known !== undefined) {
      this.outcomes.delete(key);
      this.outcomes.set(key, known);
      return known;
    }
    const outcome = render();
    this.outcomes.set(key, outcome);
    if (this.outcomes.size > outcomeCacheSize) {
      const oldest = this.outcomes.keys().next();
      if (oldest.done !== true) {
        this.outcomes.delete(oldest.value);
      }
    }
    return outcome;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function run(
  renderer: Renderer,
  request: RenderRequest,
  notice: string | null,
): Promise<RenderOutcome> {
  try {
    return { kind: 'rendered', markup: sanitizeMarkup(await renderer.render(request)), notice };
  } catch (error) {
    return {
      kind: 'failed',
      message: describe(error),
      line: error instanceof RenderFailure ? error.line : null,
      notice,
    };
  }
}
