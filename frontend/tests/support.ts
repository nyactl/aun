import type { Configuration } from '../src/core/configuration';

/** The configuration the server sends when there is no configuration file. */
export function defaultConfiguration(): Configuration {
  return {
    editor: {
      automaticSave: true,
      automaticSaveDelayMilliseconds: 1000,
      theme: 'auto',
      fontFamily: '',
      codeFontFamily: '',
      fontSizePixels: 17,
      lineWidthCharacters: 72,
      diagramMinimumScalePercent: 60,
      followEditorCursor: true,
      followEditorScroll: true,
      remoteImages: false,
    },
    resolver: { cdnUrl: 'https://cdn.jsdelivr.net/npm' },
    modules: {},
    renderers: {
      mermaid: { source: 'bundled', version: '', languages: ['mermaid'], theme: 'page' },
      plantuml: { source: 'bundled', version: '', languages: ['plantuml', 'puml'], theme: '' },
      graphviz: { source: 'bundled', version: '', languages: ['dot', 'graphviz'], theme: '' },
      math: { source: 'bundled', version: '', languages: ['math'], theme: '' },
    },
  };
}
