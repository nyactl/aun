import { EditorView } from '@codemirror/view';
import { blockIndexAt, collectBlocks, type Block } from '../../core/markdown/blocks';
import { renderTable } from '../../core/markdown/inline-renderer';
import { setDarkTheme } from '../../core/markdown/live-preview';
import type { ModuleContext, ModuleFactory } from '../../core/modules/module';
import { exportName, png, save, standaloneSvg } from './export';
import { preparePicture, type Picture } from './picture';
import {
  centred,
  fitZoom,
  keptInSight,
  limitZoom,
  moved,
  zoomAround,
  zoomLabel,
  type Point,
  type Viewport,
} from './viewport';
import './diagram-viewer.css';

const defaults = { zoomStepPercent: 25, panStepPixels: 80, maximumFitPercent: 200 };

/** How long the document may keep changing before the viewer draws it anew. */
const refreshDelayMilliseconds = 300;
/** How much one unit of the wheel changes the zoom; a pinch reports far smaller units. */
const wheelZoomRate = 0.002;
const pinchZoomRate = 0.01;
/** A wheel that counts in lines reports about this many pixels per line. */
const wheelLinePixels = 20;

function option(context: ModuleContext, name: keyof typeof defaults): number {
  const value = context.options[name];
  return typeof value === 'number' && value > 0 ? value : defaults[name];
}

function button(label: string, title: string, role: string): HTMLButtonElement {
  const created = document.createElement('button');
  created.type = 'button';
  created.className = 'aun-button';
  created.textContent = label;
  created.title = title;
  created.dataset.role = role;
  return created;
}

function group(...children: HTMLElement[]): HTMLElement {
  const created = document.createElement('div');
  created.className = 'aun-viewer-group';
  created.append(...children);
  return created;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describe(block: Block): string {
  const kind = block.language === null ? 'table' : block.language === 'math' ? 'formula' : null;
  return `${kind ?? block.language ?? ''}, line ${block.line}`;
}

const diagramViewer: ModuleFactory = (context) => {
  const zoomStep = 1 + option(context, 'zoomStepPercent') / 100;
  const panStep = option(context, 'panStepPixels');
  const maximumFit = option(context, 'maximumFitPercent') / 100;
  let isOpen = false;

  const blocksOf = (view: EditorView): Block[] =>
    collectBlocks(view.state, (language) => context.rendering.rendererFor(language));

  const open = (): void => {
    if (isOpen) {
      return;
    }
    const { view } = context.editor;
    let blocks = blocksOf(view);
    let index = blockIndexAt(blocks, view.state.selection.main.head);
    if (blocks[index] === undefined) {
      context.shell.notify(
        'information',
        'This document has no diagram, formula or table to show.',
      );
      return;
    }
    isOpen = true;

    const previous = button('Previous', 'Previous diagram (p)', 'previous');
    const next = button('Next', 'Next diagram (n)', 'next');
    const position = document.createElement('span');
    position.className = 'aun-viewer-position';
    position.setAttribute('role', 'status');
    const zoomOut = button('−', 'Zoom out (-)', 'zoom-out');
    const zoomIn = button('+', 'Zoom in (+)', 'zoom-in');
    const level = document.createElement('output');
    level.className = 'aun-viewer-zoom';
    const fitButton = button('Fit', 'Fit to the window (0)', 'fit');
    const actualSize = button('100 %', 'Actual size (1)', 'actual-size');
    const copySvg = button('Copy SVG', 'Copy the diagram as SVG', 'copy-svg');
    const saveSvg = button('Save SVG', 'Save the diagram as an SVG file', 'save-svg');
    const savePng = button(
      'Save PNG',
      'Save the diagram as a PNG file, twice its size',
      'save-png',
    );
    const exports = [copySvg, saveSvg, savePng];
    const toolbar = document.createElement('div');
    toolbar.className = 'aun-viewer-toolbar';
    toolbar.append(
      group(previous, position, next),
      group(zoomOut, level, zoomIn, fitButton, actualSize),
      group(...exports),
    );
    const canvas = document.createElement('div');
    canvas.className = 'aun-viewer-canvas';
    const stage = document.createElement('div');
    stage.className = 'aun-viewer-stage';
    stage.tabIndex = 0;
    stage.setAttribute(
      'aria-label',
      'The diagram. Drag or use h, j, k and l to move it; the wheel, + and - zoom.',
    );
    stage.append(canvas);

    let picture: Picture | null = null;
    let viewport: Viewport = { zoom: 1, x: 0, y: 0 };
    /** Whether the picture is as the viewer fitted it, so that a new window size fits it again. */
    let fitted = true;
    let drawing = 0;
    let refreshTimer: number | undefined;

    const stageSize = (): { width: number; height: number } => ({
      width: stage.clientWidth,
      height: stage.clientHeight,
    });
    const stageCentre = (): Point => ({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
    const fit = (): number =>
      picture === null ? 1 : fitZoom(picture.size, stageSize(), maximumFit);

    const place = (wanted: Viewport, byFit = false): void => {
      if (picture === null) {
        return;
      }
      fitted = byFit;
      viewport = keptInSight(wanted, picture.size, stageSize());
      picture.scale(viewport.zoom);
      canvas.style.transform = `translate(${Math.round(viewport.x)}px, ${Math.round(viewport.y)}px)`;
      level.textContent = zoomLabel(viewport.zoom);
    };
    const fitToStage = (): void => {
      if (picture !== null) {
        place(centred(picture.size, stageSize(), fit()), true);
      }
    };
    const zoomTo = (zoom: number, around: Point): void => {
      place(zoomAround(viewport, limitZoom(zoom, fit()), around));
    };
    const moveBy = (horizontally: number, vertically: number): void => {
      place(moved(viewport, horizontally, vertically));
    };

    /** Draws the block at `index`; `keep` leaves zoom and place as they are if the size allows. */
    const draw = async (keep: boolean): Promise<void> => {
      const block = blocks[index];
      if (block === undefined) {
        return;
      }
      const token = ++drawing;
      const content = document.createElement('div');
      content.className = 'aun-viewer-picture';
      if (block.language === null) {
        content.classList.add('aun-table');
        content.append(renderTable(block.source));
      } else {
        const outcome = await context.rendering.render({
          language: block.language,
          source: block.source,
          inline: false,
          dark: context.editor.isDark(),
        });
        if (token !== drawing) {
          return;
        }
        if (outcome.kind === 'rendered') {
          // The render service has sanitized the markup.
          content.innerHTML = outcome.markup;
        } else {
          content.classList.add('aun-viewer-failure');
          content.textContent = outcome.message;
        }
      }
      const before = picture?.size;
      canvas.replaceChildren(content);
      picture = preparePicture(content);
      position.textContent = `${index + 1} of ${blocks.length} · ${describe(block)}`;
      for (const control of exports) {
        control.disabled = picture.svg === null;
      }
      previous.disabled = index === 0;
      next.disabled = index === blocks.length - 1;
      const sameSize =
        before?.width === picture.size.width && before.height === picture.size.height;
      if (keep && sameSize && !fitted) {
        place(viewport);
      } else {
        fitToStage();
      }
    };
    const go = (step: number): void => {
      if (blocks[index + step] !== undefined) {
        index += step;
        void draw(false);
      }
    };

    /** The document changed: the blocks are found again and the one in view is drawn anew. */
    const refresh = (): void => {
      blocks = blocksOf(view);
      if (blocks.length === 0) {
        overlay.close();
        return;
      }
      index = Math.min(index, blocks.length - 1);
      void draw(true);
    };
    const removeListener = context.editor.addExtension(
      EditorView.updateListener.of((update) => {
        const themeChanged = update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(setDarkTheme)),
        );
        if (themeChanged) {
          void draw(true);
        }
        if (update.docChanged) {
          window.clearTimeout(refreshTimer);
          refreshTimer = window.setTimeout(refresh, refreshDelayMilliseconds);
        }
      }),
    );
    const resizes = new ResizeObserver(() => {
      if (fitted) {
        fitToStage();
      } else {
        place(viewport);
      }
    });

    const overlay = context.shell.openOverlay({
      title: 'Full screen',
      size: 'full',
      closed: () => {
        isOpen = false;
        drawing++;
        window.clearTimeout(refreshTimer);
        resizes.disconnect();
        removeListener();
        // The cursor goes to the block that was in view last, so the page shows where it is.
        // It is set also when it is there already: the page only frames the
        // block once it has heard that the keyboard is back in the document.
        const block = blocks[index];
        const cursor = view.state.selection.main.head;
        if (block !== undefined) {
          view.focus();
          view.dispatch({
            selection: { anchor: cursor < block.from || cursor > block.to ? block.from : cursor },
            scrollIntoView: true,
            userEvent: 'select',
          });
        }
      },
    });
    overlay.element.classList.add('aun-viewer');
    overlay.element.append(toolbar, stage);

    previous.addEventListener('click', () => {
      go(-1);
    });
    next.addEventListener('click', () => {
      go(1);
    });
    zoomIn.addEventListener('click', () => {
      zoomTo(viewport.zoom * zoomStep, stageCentre());
    });
    zoomOut.addEventListener('click', () => {
      zoomTo(viewport.zoom / zoomStep, stageCentre());
    });
    fitButton.addEventListener('click', fitToStage);
    actualSize.addEventListener('click', () => {
      zoomTo(1, stageCentre());
    });

    /** Runs an export with the picture as an SVG file; a formula or a table has none. */
    const withSvgFile = (
      what: string,
      run: (file: string, name: (extension: string) => string) => void | Promise<void>,
    ): void => {
      const svg = picture?.svg ?? null;
      if (picture === null || svg === null) {
        return;
      }
      const file = standaloneSvg(svg, picture.size);
      const number = index + 1;
      Promise.resolve(
        run(file, (extension) => exportName(context.document.name, number, extension)),
      )
        .then(() => {
          context.shell.notify('information', `${what}.`);
        })
        .catch((error: unknown) => {
          context.shell.notify('error', `The diagram could not be exported: ${reason(error)}`);
        });
    };
    copySvg.addEventListener('click', () => {
      withSvgFile('Copied the diagram as SVG', (file) => navigator.clipboard.writeText(file));
    });
    saveSvg.addEventListener('click', () => {
      withSvgFile('Saved the diagram as SVG', (file, name) => {
        save(new Blob([file], { type: 'image/svg+xml' }), name('svg'));
      });
    });
    savePng.addEventListener('click', () => {
      const size = picture?.size;
      const background = getComputedStyle(stage).backgroundColor;
      withSvgFile('Saved the diagram as PNG', async (file, name) => {
        if (size !== undefined) {
          save(await png(file, size, background), name('png'));
        }
      });
    });

    // A button that was clicked may be disabled next, and a disabled button swallows keys.
    toolbar.addEventListener('click', () => {
      stage.focus();
    });

    const keys: Readonly<Record<string, () => void>> = {
      '+': () => {
        zoomTo(viewport.zoom * zoomStep, stageCentre());
      },
      '=': () => {
        zoomTo(viewport.zoom * zoomStep, stageCentre());
      },
      '-': () => {
        zoomTo(viewport.zoom / zoomStep, stageCentre());
      },
      '0': fitToStage,
      '1': () => {
        zoomTo(1, stageCentre());
      },
      // The keys move the view, so the picture goes the other way.
      h: () => {
        moveBy(panStep, 0);
      },
      l: () => {
        moveBy(-panStep, 0);
      },
      k: () => {
        moveBy(0, panStep);
      },
      j: () => {
        moveBy(0, -panStep);
      },
      n: () => {
        go(1);
      },
      p: () => {
        go(-1);
      },
      q: () => {
        overlay.close();
      },
    };
    const arrows: Readonly<Record<string, string>> = {
      ArrowLeft: 'h',
      ArrowRight: 'l',
      ArrowUp: 'k',
      ArrowDown: 'j',
    };
    overlay.element.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const run = keys[arrows[event.key] ?? event.key];
      if (run !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        run();
      }
    });

    const pointIn = (event: MouseEvent): Point => {
      const box = stage.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    stage.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? wheelLinePixels : 1;
        const rate = event.ctrlKey ? pinchZoomRate : wheelZoomRate;
        zoomTo(viewport.zoom * Math.exp(-event.deltaY * pixels * rate), pointIn(event));
      },
      { passive: false },
    );

    const pointers = new Map<number, Point>();
    const middle = (points: readonly Point[]): Point => ({
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
    });
    const spread = ([one, other]: readonly Point[]): number =>
      one === undefined || other === undefined ? 0 : Math.hypot(one.x - other.x, one.y - other.y);
    stage.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      stage.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, pointIn(event));
      stage.classList.add('aun-viewer-dragging');
    });
    stage.addEventListener('pointermove', (event) => {
      if (!pointers.has(event.pointerId)) {
        return;
      }
      const before = [...pointers.values()];
      pointers.set(event.pointerId, pointIn(event));
      const after = [...pointers.values()];
      const from = middle(before);
      const to = middle(after);
      // Two fingers that move apart zoom around the place between them.
      const zoom =
        spread(before) > 0 && spread(after) > 0
          ? limitZoom((viewport.zoom * spread(after)) / spread(before), fit())
          : viewport.zoom;
      place(moved(zoomAround(viewport, zoom, from), to.x - from.x, to.y - from.y));
    });
    const release = (event: PointerEvent): void => {
      pointers.delete(event.pointerId);
      stage.classList.toggle('aun-viewer-dragging', pointers.size > 0);
    };
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);

    resizes.observe(stage);
    stage.focus();
    void draw(false);
  };

  return { commands: { 'diagram-viewer.open': open } };
};

export default diagramViewer;
