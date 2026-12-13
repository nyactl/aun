/** What a renderer is, to the core and to the modules that provide one. */

export interface RenderRequest {
  /** The fence language in lower case, or "math". */
  readonly language: string;
  readonly source: string;
  /** Inline mathematics, as opposed to a block. */
  readonly inline: boolean;
  /** Whether the page currently uses the dark theme. */
  readonly dark: boolean;
}

/** A renderer's own complaint about a source, with the line if it names one. */
export class RenderFailure extends Error {
  /** The line of the source the renderer points at, counted from 1. */
  readonly line: number | null;

  constructor(message: string, line: number | null = null) {
    super(message);
    this.name = 'RenderFailure';
    this.line = line;
  }
}

export interface Renderer {
  /** Returns SVG or HTML markup, or throws a RenderFailure. */
  render(request: RenderRequest): Promise<string>;
}

/**
 * How a module provides a renderer. The library is loaded separately from
 * the code that drives it, so the same driver can run a bundled, a cached or
 * a CDN copy, and two versions side by side.
 */
export interface RendererImplementation<Library = unknown> {
  /** Loads the copy of the library that ships with aun. */
  loadBundled(): Promise<Library>;
  /** Wraps a loaded library, whichever copy it is, as a renderer. */
  create(library: Library, settings: RendererSettings): Renderer | Promise<Renderer>;
}

/** What the configuration says about how a renderer draws. */
export interface RendererSettings {
  /** One of the themes the catalog lists for the renderer, or empty. */
  readonly theme: string;
}

/** Where a browser renderer's library comes from. */
export interface LibraryChoice {
  readonly source: 'bundled' | 'cached' | 'cdn';
  /** A version, "latest", or empty for the source's default. */
  readonly version: string;
}

export type RenderOutcome =
  | { readonly kind: 'rendered'; readonly markup: string; readonly notice: string | null }
  | {
      readonly kind: 'failed';
      readonly message: string;
      readonly line: number | null;
      readonly notice: string | null;
    };

/** One entry of the renderer catalog shared with the server. */
export interface CatalogRenderer {
  readonly identifier: string;
  readonly package: string;
  readonly entry: string;
  readonly stylesheet?: string;
  readonly languages: readonly string[];
  /** The looks the renderer can draw in; the first is the default. */
  readonly themes?: readonly string[];
}
