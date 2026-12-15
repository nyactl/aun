/** How large a renderer meant its picture to be, in CSS pixels. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

const pixelsPerUnit: Readonly<Record<string, number>> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

/** An absolute length as pixels; null for a relative one such as "100%" or "12em". */
export function lengthPixels(length: string | null): number | null {
  const match = /^\s*(\d*\.?\d+)\s*([a-z]*)\s*$/i.exec(length ?? '');
  const factor = pixelsPerUnit[match?.[2]?.toLowerCase() ?? '%'];
  return match?.[1] === undefined || factor === undefined ? null : Number(match[1]) * factor;
}

/**
 * The size an SVG picture has when nothing scales it: its width and height
 * where they are absolute lengths, otherwise its view box. mermaid, for
 * one, sets the width to "100%" and says the size only in the view box.
 */
export function pictureSize(svg: Element): PictureSize | null {
  const style = svg instanceof SVGElement ? svg.style : null;
  const width = lengthPixels(svg.getAttribute('width')) ?? lengthPixels(style?.width ?? null);
  const height = lengthPixels(svg.getAttribute('height')) ?? lengthPixels(style?.height ?? null);
  if (width !== null && height !== null && width > 0 && height > 0) {
    return { width, height };
  }
  const box = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , boxWidth, boxHeight] = box;
  if (
    box.length !== 4 ||
    boxWidth === undefined ||
    boxHeight === undefined ||
    !(boxWidth > 0) ||
    !(boxHeight > 0)
  ) {
    return null;
  }
  if (width !== null && width > 0) {
    return { width, height: (width * boxHeight) / boxWidth };
  }
  if (height !== null && height > 0) {
    return { width: (height * boxWidth) / boxHeight, height };
  }
  return { width: boxWidth, height: boxHeight };
}
