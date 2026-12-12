import type { ServerApi } from '../server-api';
import type { CatalogRenderer, LibraryChoice, RendererImplementation } from './renderer';

export interface LoadedLibrary {
  readonly library: unknown;
  /** Set when the chosen copy could not be loaded and the bundled one stands in. */
  readonly notice: string | null;
}

/** The server's answer about a downloaded renderer version. */
export interface CachedVersion {
  readonly version: string;
  /** The address the version's package files are served under, ending in "/". */
  readonly base: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function addStylesheet(address: string): void {
  if (document.querySelector(`link[href="${CSS.escape(address)}"]`) !== null) {
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = address;
  document.head.append(link);
}

async function baseAddress(
  entry: CatalogRenderer,
  choice: LibraryChoice,
  cdnUrl: string,
  server: ServerApi,
): Promise<string> {
  if (choice.source === 'cdn') {
    return `${cdnUrl.replace(/\/$/, '')}/${entry.package}@${choice.version || 'latest'}/`;
  }
  const query = new URLSearchParams({ version: choice.version || 'latest' });
  const cached = await server.get<CachedVersion>(
    `/api/renderers/${entry.identifier}/cached?${query.toString()}`,
  );
  return cached.base;
}

/**
 * Loads a renderer's library from the chosen source. Any failure of a
 * source other than the bundled one falls back to the bundled copy and
 * says so, because a missing download must not take the preview away.
 */
export async function loadLibrary(
  entry: CatalogRenderer,
  choice: LibraryChoice,
  implementation: RendererImplementation,
  cdnUrl: string,
  server: ServerApi,
): Promise<LoadedLibrary> {
  if (choice.source === 'bundled') {
    return { library: await implementation.loadBundled(), notice: null };
  }
  try {
    const base = await baseAddress(entry, choice, cdnUrl, server);
    const library: unknown = await import(/* @vite-ignore */ base + entry.entry);
    if (entry.stylesheet !== undefined) {
      addStylesheet(base + entry.stylesheet);
    }
    return { library, notice: null };
  } catch (error) {
    const wanted = `${entry.identifier} ${choice.version || 'latest'} (${choice.source})`;
    return {
      library: await implementation.loadBundled(),
      notice: `${wanted} could not be loaded: ${errorMessage(error)}. Showing the bundled version instead.`,
    };
  }
}
