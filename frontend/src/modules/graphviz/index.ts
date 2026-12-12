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
    render(source: string, options: { format: string; engine: string }): GraphvizResult;
  }>;
}

async function create(library: VizLibrary): Promise<Renderer> {
  const viz = await library.instance();
  return {
    render(request) {
      const result = viz.render(request.source, { format: 'svg', engine: 'dot' });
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
