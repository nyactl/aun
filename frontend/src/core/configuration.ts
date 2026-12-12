/** The part of the configuration file the server passes on to the page. */

export type RendererSource = 'bundled' | 'cached' | 'cdn' | 'server';

export interface RendererConfiguration {
  readonly source: RendererSource;
  /** A pinned version, "latest", or empty for whatever the source offers. */
  readonly version: string;
  readonly languages: readonly string[];
}

export interface ModuleConfiguration {
  readonly enabled: boolean;
  readonly options: Readonly<Record<string, unknown>>;
}

export interface Configuration {
  readonly editor: {
    readonly automaticSave: boolean;
    readonly automaticSaveDelayMilliseconds: number;
    readonly theme: 'system' | 'light' | 'dark';
    readonly followEditorCursor: boolean;
    readonly followEditorScroll: boolean;
    readonly remoteImages: boolean;
  };
  readonly resolver: { readonly cdnUrl: string };
  readonly modules: Readonly<Record<string, ModuleConfiguration>>;
  readonly renderers: Readonly<Record<string, RendererConfiguration>>;
}
