import { describe, expect, it } from 'vitest';
import { lengthPixels, pictureSize } from '../src/core/rendering/picture-size';

function svg(attributes: string): Element {
  const holder = document.createElement('div');
  holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}></svg>`;
  const element = holder.firstElementChild;
  if (element === null) {
    throw new Error('the markup has no element');
  }
  return element;
}

describe('a length of a picture', () => {
  it('is converted to pixels when it is absolute', () => {
    expect(lengthPixels('300')).toBe(300);
    expect(lengthPixels('300px')).toBe(300);
    expect(lengthPixels('72pt')).toBe(96);
    expect(lengthPixels('1in')).toBe(96);
    expect(lengthPixels(' 12.5px ')).toBe(12.5);
  });

  it('is unknown when it depends on where the picture stands', () => {
    expect(lengthPixels('100%')).toBeNull();
    expect(lengthPixels('12em')).toBeNull();
    expect(lengthPixels('')).toBeNull();
    expect(lengthPixels(null)).toBeNull();
  });
});

describe('the size of a picture', () => {
  it('is its width and height where they are absolute', () => {
    expect(pictureSize(svg('width="150pt" height="75pt" viewBox="0 0 150 75"'))).toEqual({
      width: 200,
      height: 100,
    });
    expect(pictureSize(svg('style="width:320px;height:120px" viewBox="0 0 640 240"'))).toEqual({
      width: 320,
      height: 120,
    });
  });

  it('is its view box where the width is relative, as mermaid writes it', () => {
    expect(
      pictureSize(svg('width="100%" style="max-width: 812.5px" viewBox="0 0 812.5 240"')),
    ).toEqual({ width: 812.5, height: 240 });
    expect(pictureSize(svg('viewBox="0,0,400,300"'))).toEqual({ width: 400, height: 300 });
  });

  it('keeps the proportions of the view box when only one side is given', () => {
    expect(pictureSize(svg('width="200" viewBox="0 0 400 300"'))).toEqual({
      width: 200,
      height: 150,
    });
  });

  it('is unknown without a size and a view box', () => {
    expect(pictureSize(svg(''))).toBeNull();
    expect(pictureSize(svg('viewBox="0 0 0 0"'))).toBeNull();
  });
});
