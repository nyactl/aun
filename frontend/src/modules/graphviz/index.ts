import type { ModuleFactory } from '../../core/modules/module';
import {
  RenderFailure,
  type Renderer,
  type RendererImplementation,
} from '../../core/rendering/renderer';

interface GraphvizResult {
  readonly status: 'success' | 'failure';
  readonly output?: string | undefined;
  readonly errors: readonly { readonly message: string }[];
}

/** The part of @viz-js/viz this driver uses. */
interface VizLibrary {
  instance(): Promise<{
    render(
      source: string,
      options: {
        format: string;
        engine: string;
        graphAttributes: Record<string, string>;
        nodeAttributes: Record<string, string>;
        edgeAttributes: Record<string, string>;
      },
    ): GraphvizResult;
  }>;
}

/**
 * Graphviz draws black on white unless the graph says otherwise. These
 * defaults make it draw in the page's text colour on the page's background;
 * whatever a graph sets itself still wins.
 */
function defaultAttributes(dark: boolean): Record<string, string> {
  const colour = dark ? '#f0f6fc' : '#1f2328';
  return { color: colour, fontcolor: colour, fontname: 'Helvetica,Arial,sans-serif' };
}

async function create(library: VizLibrary): Promise<Renderer> {
  const viz = await library.instance();
  return {
    render(request) {
      const drawn = defaultAttributes(request.dark);
      const result = viz.render(request.source, {
        format: 'svg',
        engine: 'dot',
        graphAttributes: { bgcolor: 'transparent', ...drawn },
        nodeAttributes: drawn,
        edgeAttributes: drawn,
      });
      if (result.status === 'success' && result.output !== undefined) {
        return Promise.resolve(result.output);
      }
      const message = result.errors.map((error) => error.message.trim()).join('\n');
      const line = /\bline (\d+)/.exec(message)?.[1];
      return Promise.reject(
        new RenderFailure(
          message || 'Graphviz could not draw the graph.',
          line === undefined ? null : Number(line),
        ),
      );
    },
  };
}

const implementation: RendererImplementation<VizLibrary> = {
  loadBundled: () => import('@viz-js/viz'),
  create,
};

const graphvizModule: ModuleFactory = () => ({ renderers: { graphviz: implementation } });

export default graphvizModule;
