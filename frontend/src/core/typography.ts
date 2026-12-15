import type { Configuration } from './configuration';
import { readPreference, writePreference } from './preferences';

/** The limits of the font size, the same as for the configuration file. */
export const minimumFontSizePixels = 12;
export const maximumFontSizePixels = 28;

const preference = 'font-size';

function withinLimits(pixels: number): number {
  return Math.min(maximumFontSizePixels, Math.max(minimumFontSizePixels, Math.round(pixels)));
}

/**
 * Font, font size and line width of the document. The configuration gives
 * the defaults; the font size can be changed in the page and is remembered.
 * The values reach the style sheets as custom properties.
 */
export class Typography {
  private pixels: number;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly configured: Configuration['editor']) {
    const { style } = document.documentElement;
    if (configured.fontFamily !== '') {
      style.setProperty('--font-prose', configured.fontFamily);
    }
    if (configured.codeFontFamily !== '') {
      style.setProperty('--font-code', configured.codeFontFamily);
    }
    style.setProperty('--line-width-characters', String(configured.lineWidthCharacters));
    style.setProperty(
      '--diagram-minimum-scale',
      String(configured.diagramMinimumScalePercent / 100),
    );
    const stored = Number(readPreference(preference) ?? Number.NaN);
    this.pixels = withinLimits(Number.isFinite(stored) ? stored : configured.fontSizePixels);
    this.apply();
  }

  get fontSizePixels(): number {
    return this.pixels;
  }

  increase(): void {
    this.choose(this.pixels + 1);
  }

  decrease(): void {
    this.choose(this.pixels - 1);
  }

  /** Goes back to the configured font size and forgets the one chosen here. */
  reset(): void {
    writePreference(preference, null);
    this.pixels = withinLimits(this.configured.fontSizePixels);
    this.changed();
  }

  /** Calls the listener when the font size changes; the result stops that. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private choose(pixels: number): void {
    this.pixels = withinLimits(pixels);
    writePreference(preference, String(this.pixels));
    this.changed();
  }

  private apply(): void {
    document.documentElement.style.setProperty('--font-size', `${this.pixels}px`);
  }

  private changed(): void {
    this.apply();
    for (const listener of this.listeners) {
      listener();
    }
  }
}
