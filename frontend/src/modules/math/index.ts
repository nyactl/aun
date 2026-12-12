import type { ModuleFactory } from '../../core/modules/module';
import {
  RenderFailure,
  type Renderer,
  type RendererImplementation,
} from '../../core/rendering/renderer';

/** The part of KaTeX this driver uses. */
interface KatexLibrary {
  readonly default: {
    renderToString(
      source: string,
      options: { displayMode: boolean; throwOnError: boolean; output: 'htmlAndMathml' },
    ): string;
  };
}

function lineOf(source: string, position: unknown): number | null {
  return typeof position === 'number' ? source.slice(0, position).split('\n').length : null;
}

function create(library: KatexLibrary): Renderer {
  return {
    render(request) {
      try {
        return Promise.resolve(
          library.default.renderToString(request.source, {
            displayMode: !request.inline,
            throwOnError: true,
            output: 'htmlAndMathml',
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const position = (error as { position?: unknown }).position;
        return Promise.reject(new RenderFailure(message, lineOf(request.source, position)));
      }
    },
  };
}

const implementation: RendererImplementation<KatexLibrary> = {
  async loadBundled() {
    await import('katex/dist/katex.min.css');
    return import('katex');
  },
  create,
};

const mathModule: ModuleFactory = () => ({ renderers: { math: implementation } });

export default mathModule;
