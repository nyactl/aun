import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { blockIndexAt, collectBlocks } from '../src/core/markdown/blocks';
import { markdownSupport } from '../src/core/markdown/language';
import { exportName, standaloneSvg } from '../src/modules/diagram-viewer/export';
import { preparePicture } from '../src/modules/diagram-viewer/picture';
import {
  centred,
  fitZoom,
  keptInSight,
  limitZoom,
  moved,
  zoomAround,
  zoomLabel,
} from '../src/modules/diagram-viewer/viewport';

function markdownState(text: string): EditorState {
  const state = EditorState.create({
    doc: text,
    extensions: [EditorState.lineSeparator.of('\n'), markdownSupport(null)],
  });
  ensureSyntaxTree(state, text.length, 5000);
  return state;
}

const text = [
  'intro',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  '```mermaid',
  'flowchart LR',
  '```',
  '',
  'Inline $x$ and',
  '',
  '$$',
  'x^2',
  '$$',
  '',
  '```js',
  'code',
  '```',
  '',
].join('\n');

describe('the blocks of a document', () => {
  const rendererFor = (language: string): string | null =>
    ['mermaid', 'math'].includes(language) ? language : null;
  const blocks = collectBlocks(markdownState(text), rendererFor);

  it('are its tables, diagrams and formula blocks, in order', () => {
    expect(blocks.map(({ language, line }) => ({ language, line }))).toEqual([
      { language: null, line: 3 },
      { language: 'mermaid', line: 7 },
      { language: 'math', line: 13 },
    ]);
    expect(blocks[0]?.source).toBe('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(blocks[1]?.source).toBe('flowchart LR');
    expect(text.slice(blocks[1]?.from, blocks[1]?.to)).toBe('```mermaid\nflowchart LR\n```');
  });

  it('leave out what no renderer draws', () => {
    expect(collectBlocks(markdownState(text), () => null).map(({ language }) => language)).toEqual([
      null,
    ]);
  });

  it('are found from the cursor: the one it is in, else the next, else the last', () => {
    expect(blockIndexAt(blocks, 0)).toBe(0);
    expect(blockIndexAt(blocks, text.indexOf('flowchart'))).toBe(1);
    expect(blockIndexAt(blocks, text.indexOf('Inline'))).toBe(2);
    expect(blockIndexAt(blocks, text.length)).toBe(2);
    expect(blockIndexAt([], 0)).toBe(-1);
  });
});

describe('the viewport of the viewer', () => {
  const stage = { width: 1048, height: 648 };

  it('fits a large picture into the stage with a margin', () => {
    expect(fitZoom({ width: 2000, height: 500 }, stage, 2)).toBe(0.5);
    expect(fitZoom({ width: 500, height: 2400 }, stage, 2)).toBe(0.25);
  });

  it('enlarges a small picture only up to the limit', () => {
    expect(fitZoom({ width: 100, height: 50 }, stage, 2)).toBe(2);
    expect(fitZoom({ width: 100, height: 50 }, stage, 1)).toBe(1);
  });

  it('centres the picture', () => {
    expect(centred({ width: 2000, height: 500 }, stage, 0.5)).toEqual({ zoom: 0.5, x: 24, y: 199 });
  });

  it('keeps the place under the pointer where it is while zooming', () => {
    const before = { zoom: 0.5, x: 24, y: 199 };
    const point = { x: 400, y: 300 };
    const after = zoomAround(before, 2, point);
    const inPicture = (viewport: typeof before) => ({
      x: (point.x - viewport.x) / viewport.zoom,
      y: (point.y - viewport.y) / viewport.zoom,
    });
    expect(after.zoom).toBe(2);
    expect(inPicture(after)).toEqual(inPicture(before));
  });

  it('keeps the zoom within its limits but always allows the fitted one', () => {
    expect(limitZoom(20, 0.5)).toBe(8);
    expect(limitZoom(0.01, 0.5)).toBe(0.1);
    expect(limitZoom(0.01, 0.05)).toBe(0.05);
    expect(limitZoom(1.25, 0.5)).toBe(1.25);
  });

  it('moves the picture, but never out of sight', () => {
    const picture = { width: 400, height: 200 };
    expect(moved({ zoom: 1, x: 10, y: 20 }, 80, -80)).toEqual({ zoom: 1, x: 90, y: -60 });
    expect(keptInSight({ zoom: 1, x: 5000, y: -5000 }, picture, stage)).toEqual({
      zoom: 1,
      x: 1000,
      y: -152,
    });
    expect(keptInSight({ zoom: 1, x: 100, y: 100 }, picture, stage)).toEqual({
      zoom: 1,
      x: 100,
      y: 100,
    });
  });

  it('writes the zoom as a percentage', () => {
    expect(zoomLabel(1)).toBe('100 %');
    expect(zoomLabel(0.4826)).toBe('48 %');
  });
});

describe('a picture in the viewer', () => {
  it('is laid out at the size the zoom asks for when it is an SVG', () => {
    const content = document.createElement('div');
    content.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 400px" viewBox="0 0 400 100"></svg>';
    const picture = preparePicture(content);
    expect(picture.size).toEqual({ width: 400, height: 100 });
    picture.scale(2.5);
    expect(picture.svg?.style.width).toBe('1000px');
    expect(picture.svg?.style.height).toBe('250px');
    expect(picture.svg?.style.maxWidth).toBe('none');
  });

  it('gets a view box when it has none, so that it can be scaled', () => {
    const content = document.createElement('div');
    content.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"></svg>';
    expect(preparePicture(content).svg?.getAttribute('viewBox')).toBe('0 0 200 40');
  });

  it('is scaled as text when it is a formula or a table', () => {
    const content = document.createElement('div');
    content.innerHTML = '<table><tbody><tr><td>1</td></tr></tbody></table>';
    const picture = preparePicture(content);
    picture.scale(1.5);
    expect(picture.svg).toBeNull();
    expect(content.style.transform).toBe('scale(1.5)');
  });
});

describe('an exported diagram', () => {
  it('is an SVG file of its own, at its own size whatever the zoom', () => {
    const content = document.createElement('div');
    content.innerHTML =
      '<svg width="100%" style="max-width: 400px" viewBox="0 0 400 100"><text y="20">A &amp; B</text></svg>';
    const picture = preparePicture(content);
    picture.scale(3);
    if (picture.svg === null) {
      throw new Error('the picture is no SVG');
    }
    const file = standaloneSvg(picture.svg, picture.size);
    expect(file.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg ')).toBe(true);
    const root = new DOMParser().parseFromString(file, 'image/svg+xml').documentElement;
    expect(root.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(root.getAttribute('width')).toBe('400');
    expect(root.getAttribute('height')).toBe('100');
    expect(root.getAttribute('viewBox')).toBe('0 0 400 100');
    expect(root.hasAttribute('style')).toBe(false);
    expect(root.textContent).toBe('A & B');
    // The picture in the viewer is left as it was.
    expect(picture.svg.style.width).toBe('1200px');
  });

  it('is named after the document and its place in it', () => {
    expect(exportName('design.md', 2, 'svg')).toBe('design-diagram-2.svg');
    expect(exportName('notes', 1, 'png')).toBe('notes-diagram-1.png');
  });
});
