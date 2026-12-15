/** Where a picture stands in the viewer and how large, as plain arithmetic. */

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The zoom, 1 being the picture's own size, and where its top left corner is in the stage. */
export interface Viewport {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

export const minimumZoom = 0.1;
export const maximumZoom = 8;
/** The room that stays free around a picture that is fitted to the stage. */
export const fitMarginPixels = 24;
/** This much of the picture stays in sight however far it is moved. */
const keptInSightPixels = 48;

function between(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * The zoom at which the whole picture is in sight. A small picture is
 * enlarged, but not beyond `maximumFit`, where it would only look coarse.
 */
export function fitZoom(picture: Size, stage: Size, maximumFit: number): number {
  const zoom = Math.min(
    (stage.width - 2 * fitMarginPixels) / picture.width,
    (stage.height - 2 * fitMarginPixels) / picture.height,
  );
  return between(zoom, 0.01, maximumFit);
}

/** Keeps a zoom within the limits; the fitted zoom is always allowed. */
export function limitZoom(zoom: number, fit: number): number {
  return between(zoom, Math.min(minimumZoom, fit), Math.max(maximumZoom, fit));
}

/** The picture at this zoom in the middle of the stage. */
export function centred(picture: Size, stage: Size, zoom: number): Viewport {
  return {
    zoom,
    x: (stage.width - picture.width * zoom) / 2,
    y: (stage.height - picture.height * zoom) / 2,
  };
}

/** Changes the zoom so that the place of the picture under `point` stays under it. */
export function zoomAround(viewport: Viewport, zoom: number, point: Point): Viewport {
  const ratio = zoom / viewport.zoom;
  return {
    zoom,
    x: point.x - (point.x - viewport.x) * ratio,
    y: point.y - (point.y - viewport.y) * ratio,
  };
}

export function moved(viewport: Viewport, horizontally: number, vertically: number): Viewport {
  return { zoom: viewport.zoom, x: viewport.x + horizontally, y: viewport.y + vertically };
}

/** Moves the picture back far enough that a part of it is in the stage. */
export function keptInSight(viewport: Viewport, picture: Size, stage: Size): Viewport {
  const width = picture.width * viewport.zoom;
  const height = picture.height * viewport.zoom;
  const horizontal = Math.min(keptInSightPixels, width);
  const vertical = Math.min(keptInSightPixels, height);
  return {
    zoom: viewport.zoom,
    x: between(viewport.x, horizontal - width, stage.width - horizontal),
    y: between(viewport.y, vertical - height, stage.height - vertical),
  };
}

/** The zoom as the viewer writes it: "125 %". */
export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)} %`;
}
