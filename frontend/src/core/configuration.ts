/** The part of the configuration file the server passes on to the page. */
import type { ThemeMode } from './theme';

export type RendererSource = 'bundled' | 'cached' | 'cdn' | 'server';

export interface RendererConfiguration {
  readonly source: RendererSource;
  /** A pinned version, "latest", or empty for whatever the source offers. */
  readonly version: string;
  readonly languages: readonly string[];
  /** One of the looks the catalog lists for the renderer, or empty if it has none. */
  readonly theme: string;
}

export interface ModuleConfiguration {
  readonly enabled: boolean;
  readonly options: Readonly<Record<string, unknown>>;
}

export interface Configuration {
  readonly editor: {
    readonly automaticSave: boolean;
    readonly automaticSaveDelayMilliseconds: number;
    readonly theme: ThemeMode;
    /** A CSS font family list, or empty for the built-in one. */
    readonly fontFamily: string;
    readonly codeFontFamily: string;
    readonly fontSizePixels: number;
    readonly lineWidthCharacters: number;
    /** How far a diagram that is too wide is scaled down before it scrolls instead. */
    readonly diagramMinimumScalePercent: number;
    readonly followEditorCursor: boolean;
    readonly followEditorScroll: boolean;
    readonly remoteImages: boolean;
  };
  readonly resolver: { readonly cdnUrl: string };
  readonly modules: Readonly<Record<string, ModuleConfiguration>>;
  readonly renderers: Readonly<Record<string, RendererConfiguration>>;
}
