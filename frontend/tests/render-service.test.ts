import { describe, expect, it, vi } from 'vitest';
import type { Configuration } from '../src/core/configuration';
import { RenderService, type RendererProvider } from '../src/core/rendering/render-service';
import {
  RenderFailure,
  type CatalogRenderer,
  type RendererImplementation,
} from '../src/core/rendering/renderer';
import { ServerError, type ServerApi } from '../src/core/server-api';
import { defaultConfiguration } from './support';

const catalog: CatalogRenderer[] = [
  { identifier: 'mermaid', package: 'mermaid', entry: 'entry.mjs', languages: ['mermaid'] },
];

const request = { language: 'mermaid', source: 'flowchart LR', inline: false, dark: false };

interface Library {
  readonly name: string;
}

function service(configuration: Configuration, server: Partial<ServerApi> = {}) {
  const loadBundled = vi.fn(() => Promise.resolve({ name: 'bundled' }));
  const implementation: RendererImplementation<Library> = {
    loadBundled,
    create: (library, settings) => ({
      render: ({ source }) =>
        source.includes('broken')
          ? Promise.reject(new RenderFailure('Parse error', 2))
          : Promise.resolve(
              `<svg data-library="${library.name}" data-theme="${settings.theme}"><script>x</script></svg>`,
            ),
    }),
  };
  const load = vi.fn(() => Promise.resolve(implementation as RendererImplementation));
  const provider: RendererProvider = {
    provides: (identifier) => identifier === 'mermaid',
    implementation: load,
  };
  const api: ServerApi = {
    get: () => Promise.reject(new ServerError(404, 'mermaid 9.0.0 is not in the cache')),
    post: () => Promise.reject(new ServerError(404, 'not set up')),
    ...server,
  };
  return {
    rendering: new RenderService({ configuration, catalog, provider, server: api }),
    load,
    loadBundled,
  };
}

function configurationWith(
  renderers: Configuration['renderers'],
  base = defaultConfiguration(),
): Configuration {
  return { ...base, renderers: { ...base.renderers, ...renderers } };
}

describe('RenderService', () => {
  it('maps languages to the renderers that this build provides', () => {
    const { rendering } = service(defaultConfiguration());
    expect(rendering.rendererFor('mermaid')).toBe('mermaid');
    // The catalog of this test build has no Graphviz module.
    expect(rendering.rendererFor('dot')).toBeNull();
    expect(rendering.renderedLanguages()).toEqual(['mermaid']);
  });

  it('maps additional languages to a rendering server', () => {
    const { rendering } = service(
      configurationWith({ d2: { source: 'server', version: '', languages: ['d2'], theme: '' } }),
    );
    expect(rendering.rendererFor('d2')).toBe('d2');
  });

  it('loads the module on first use only and sanitizes its output', async () => {
    const { rendering, load, loadBundled } = service(defaultConfiguration());
    expect(load).not.toHaveBeenCalled();
    const outcome = await rendering.render(request);
    expect(outcome).toEqual({
      kind: 'rendered',
      markup: '<svg data-library="bundled" data-theme="page"></svg>',
      notice: null,
    });
    await rendering.render({ ...request, source: 'flowchart TD' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(loadBundled).toHaveBeenCalledTimes(1);
  });

  it('renders the same source once', async () => {
    const { rendering } = service(defaultConfiguration());
    expect(rendering.render(request)).toBe(rendering.render({ ...request }));
    expect(rendering.render(request)).not.toBe(rendering.render({ ...request, dark: true }));
    await rendering.render(request);
  });

  it("passes on the renderer's message and line", async () => {
    const { rendering } = service(defaultConfiguration());
    expect(await rendering.render({ ...request, source: 'broken' })).toEqual({
      kind: 'failed',
      message: 'Parse error',
      line: 2,
      notice: null,
    });
  });

  it('falls back to the bundled library and says so when a version is not cached', async () => {
    const { rendering } = service(
      configurationWith({
        mermaid: { source: 'cached', version: '9.0.0', languages: ['mermaid'], theme: 'page' },
      }),
    );
    const outcome = await rendering.render(request);
    expect(outcome.kind).toBe('rendered');
    expect(outcome.kind === 'rendered' && outcome.markup).toContain('data-library="bundled"');
    expect(outcome.notice).toContain('mermaid 9.0.0 (cached) could not be loaded');
    expect(outcome.notice).toContain('not in the cache');
  });

  it('renders through the server and reports its complaint', async () => {
    const post = vi.fn((_path: string, body: unknown) =>
      Promise.resolve(
        (body as { source: string }).source === 'bad'
          ? { failure: { message: 'Syntax error', line: 3 } }
          : { markup: '<svg onload="x()"></svg>' },
      ),
    );
    const { rendering } = service(
      configurationWith({ d2: { source: 'server', version: '', languages: ['d2'], theme: '' } }),
      { post: post as ServerApi['post'] },
    );
    const good = await rendering.render({ ...request, language: 'd2', source: 'a -> b' });
    expect(good).toEqual({ kind: 'rendered', markup: '<svg></svg>', notice: null });
    expect(post).toHaveBeenCalledWith('/api/renderers/d2/render', {
      language: 'd2',
      source: 'a -> b',
    });
    const bad = await rendering.render({ ...request, language: 'd2', source: 'bad' });
    expect(bad).toEqual({ kind: 'failed', message: 'Syntax error', line: 3, notice: null });
  });

  it('reports an unreachable rendering server as a failure of the block', async () => {
    const { rendering } = service(
      configurationWith({ d2: { source: 'server', version: '', languages: ['d2'], theme: '' } }),
      {
        post: () => Promise.reject(new ServerError(502, 'the rendering server cannot be reached')),
      },
    );
    const outcome = await rendering.render({ ...request, language: 'd2' });
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.message).toContain('reached');
  });
});
