import type { ModuleFactory } from '../../core/modules/module';
import {
  RenderFailure,
  type Renderer,
  type RendererImplementation,
} from '../../core/rendering/renderer';

/** The part of @plantuml/core this driver uses. */
interface PlantumlLibrary {
  renderToString(
    lines: string[],
    onSuccess: (svg: string) => void,
    onError: (message: string) => void,
    options?: { dark?: boolean },
  ): void;
}

declare global {
  /** Where the PlantUML engine looks for the Graphviz layout engine. */
  var PLANTUML_VIZ: unknown;
}

/**
 * PlantUML reports a syntax error as a picture of the error. The picture's
 * text says which line is wrong, so the error is read back out of it.
 */
function failureIn(svg: string): RenderFailure | null {
  if (!/Syntax Error\?|\[From string \(line \d+\)/.test(svg)) {
    return null;
  }
  const picture = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const texts = [...picture.querySelectorAll('text')]
    .map((text) => text.textContent.trim())
    .filter((text) => text !== '');
  const line = /\(line (\d+)\)/.exec(texts.join(' '))?.[1];
  // The picture repeats the source and names the engine's version; only
  // what follows the source says what is wrong.
  const complaint = texts.findLast((text) => /error/i.test(text));
  return new RenderFailure(
    complaint ?? texts.at(-1) ?? 'Syntax error',
    line === undefined ? null : Number(line),
  );
}

async function create(library: PlantumlLibrary): Promise<Renderer> {
  // The engine lays out most diagram types with Graphviz and expects it as
  // a global. It is the same library the Graphviz renderer uses.
  globalThis.PLANTUML_VIZ ??= await import('@viz-js/viz');
  return {
    render(request) {
      return new Promise((resolve, reject) => {
        library.renderToString(
          request.source.split(/\r\n|\r|\n/),
          (svg) => {
            const failure = failureIn(svg);
            if (failure === null) {
              resolve(svg);
            } else {
              reject(failure);
            }
          },
          (message) => {
            const line = /\bline (\d+)/i.exec(message)?.[1];
            reject(new RenderFailure(message, line === undefined ? null : Number(line)));
          },
          { dark: request.dark },
        );
      });
    },
  };
}

const implementation: RendererImplementation<PlantumlLibrary> = {
  loadBundled: () => import('@plantuml/core'),
  create,
};

const plantumlModule: ModuleFactory = () => ({ renderers: { plantuml: implementation } });

export default plantumlModule;
