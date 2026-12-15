import type { Size } from './viewport';

/** A PNG has this many pixels per pixel of the picture, so it is sharp on dense screens too. */
export const pngScale = 2;
/** Browsers refuse a canvas with a longer side than this. */
const maximumCanvasPixels = 16000;

/**
 * The picture as an SVG file of its own: at its own size whatever zoom the
 * viewer shows it at, and with the namespaces a file needs.
 */
export function standaloneSvg(svg: SVGSVGElement, size: Size): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.style.removeProperty('width');
  copy.style.removeProperty('height');
  copy.style.removeProperty('max-width');
  if (copy.getAttribute('style') === '') {
    copy.removeAttribute('style');
  }
  copy.setAttribute('width', String(size.width));
  copy.setAttribute('height', String(size.height));
  const text = new XMLSerializer().serializeToString(copy);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${text}\n`;
}

/** The name of an exported file: that of the document, the number of the picture, the format. */
export function exportName(documentName: string, number: number, extension: string): string {
  return `${documentName.replace(/\.[^.]+$/, '')}-diagram-${number}.${extension}`;
}

/** Draws the SVG file as a PNG on the given background. */
export async function png(svgFile: string, size: Size, background: string): Promise<Blob> {
  const scale = Math.min(pngScale, maximumCanvasPixels / Math.max(size.width, size.height));
  const image = new Image();
  // A data address, because a picture from a blob address taints the canvas in some browsers.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgFile)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size.width * scale);
  canvas.height = Math.round(size.height * scale);
  const drawing = canvas.getContext('2d');
  if (drawing === null) {
    throw new Error('the browser gives no canvas to draw on');
  }
  drawing.fillStyle = background;
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('the picture could not be turned into a PNG'));
      } else {
        resolve(blob);
      }
    }, 'image/png');
  });
}

/** Hands a file to the browser to save under the given name. */
export function save(content: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
