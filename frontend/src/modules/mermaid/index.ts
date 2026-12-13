import type { ModuleFactory } from '../../core/modules/module';
import {
  RenderFailure,
  type RenderRequest,
  type Renderer,
  type RendererImplementation,
  type RendererSettings,
} from '../../core/rendering/renderer';
import { pageTheme } from './page-theme';

/** The part of mermaid's interface this driver uses; versions 10 to 13 share it. */
interface MermaidLibrary {
  readonly default: {
    initialize(configuration: Record<string, unknown>): void;
    render(identifier: string, source: string): Promise<{ readonly svg: string }>;
  };
}

let renderCount = 0;

function failure(error: unknown): RenderFailure {
  const message = error instanceof Error ? error.message : String(error);
  const line = /\bline (\d+)/i.exec(message)?.[1];
  return new RenderFailure(message, line === undefined ? null : Number(line));
}

function create(library: MermaidLibrary, settings: RendererSettings): Renderer {
  const mermaid = library.default;
  // mermaid keeps the diagram being drawn in module state, so one render
  // has to finish before the next starts.
  let previous: Promise<unknown> = Promise.resolve();

  const draw = async (request: RenderRequest): Promise<string> => {
    const identifier = `aun-mermaid-${renderCount++}`;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      ...(settings.theme === 'page'
        ? pageTheme(request.dark)
        : { theme: request.dark ? 'dark' : 'default' }),
    });
    try {
      return (await mermaid.render(identifier, request.source)).svg;
    } catch (error) {
      throw failure(error);
    } finally {
      // Versions without suppressErrorRendering leave an error picture behind.
      document.getElementById(identifier)?.remove();
      document.getElementById(`d${identifier}`)?.remove();
    }
  };

  return {
    render(request) {
      const result = previous.then(
        () => draw(request),
        () => draw(request),
      );
      previous = result;
      return result;
    },
  };
}

const implementation: RendererImplementation<MermaidLibrary> = {
  loadBundled: () => import('mermaid'),
  create,
};

const mermaidModule: ModuleFactory = () => ({ renderers: { mermaid: implementation } });

export default mermaidModule;
