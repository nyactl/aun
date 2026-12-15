import { pictureSize } from '../../core/rendering/picture-size';
import type { Size } from './viewport';

/** What the viewer shows, and how it is brought to a zoom. */
export interface Picture {
  /** The size at a zoom of 1. */
  readonly size: Size;
  /** The picture itself where it is an SVG, which is what can be exported. */
  readonly svg: SVGSVGElement | null;
  scale(zoom: number): void;
}

/**
 * Prepares the content of the viewer's canvas for zooming. An SVG picture
 * is laid out anew at every zoom, so it is drawn from its shapes each time
 * and stays sharp. Anything else, a formula or a table, is text that the
 * browser scales as text.
 */
export function preparePicture(content: HTMLElement): Picture {
  const svg = content.querySelector(':scope > svg');
  if (svg instanceof SVGSVGElement) {
    const measured = svg.getBoundingClientRect();
    const size = pictureSize(svg) ?? { width: measured.width, height: measured.height };
    if (!svg.hasAttribute('viewBox')) {
      svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    }
    svg.style.maxWidth = 'none';
    return {
      size,
      svg,
      scale(zoom) {
        svg.style.width = `${size.width * zoom}px`;
        svg.style.height = `${size.height * zoom}px`;
      },
    };
  }
  content.style.transformOrigin = '0 0';
  const size = { width: content.offsetWidth, height: content.offsetHeight };
  return {
    size,
    svg: null,
    scale(zoom) {
      content.style.transform = `scale(${zoom})`;
    },
  };
}
