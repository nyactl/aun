import { StateEffect } from '@codemirror/state';
import { WidgetType, type EditorView } from '@codemirror/view';
import { pictureSize } from '../rendering/picture-size';
import type { RenderOutcome, RenderRequest } from '../rendering/renderer';
import { renderTable } from './inline-renderer';
import { mathLanguage, type Renderable } from './renderables';

/** A button on a block; it runs with the cursor at that block. */
export interface BlockAction {
  readonly label: string;
  /** The tooltip, which names the shortcut. */
  readonly title: string;
  run(): void;
}

/** What the live preview needs from the rest of the page. */
export interface PreviewServices {
  rendererFor(language: string): string | null;
  render(request: RenderRequest): Promise<RenderOutcome>;
  /** The address to load an image from, or null if it must not be loaded. */
  imageAddress(source: string): string | null;
  /** The buttons every table, diagram and formula block gets. */
  blockActions(): readonly BlockAction[];
  /** Says that the document shows a table, for the modules that wait for one. */
  tableShown(): void;
}

/** How long typing in a block may pause before the picture is rendered anew. */
const renderDelayMilliseconds = 300;

interface RenderProgress {
  token: number;
  timer: number | undefined;
  /** What the element shows or is about to show: source and theme. */
  shown: string;
}

const progress = new WeakMap<HTMLElement, RenderProgress>();

/**
 * How tall each block was when its picture was last on screen. A block
 * takes that room from the start, so the lines below it do not move when
 * the picture arrives.
 */
const pictureHeights = new Map<string, number>();
const rememberedHeights = 500;

/** The room a block takes before its first picture: a typical diagram, a typical formula. */
const typicalDiagramPixels = 200;
const typicalFormulaPixels = 60;

function heightKey(renderable: Renderable): string {
  return `${renderable.language}\u0000${renderable.source}`;
}

/** The height to keep free for a block whose picture is not there yet. */
export function reservedHeight(renderable: Renderable): number {
  return (
    pictureHeights.get(heightKey(renderable)) ??
    (renderable.language === mathLanguage ? typicalFormulaPixels : typicalDiagramPixels)
  );
}

export function rememberHeight(renderable: Renderable, pixels: number): void {
  const key = heightKey(renderable);
  pictureHeights.delete(key);
  pictureHeights.set(key, pixels);
  if (pictureHeights.size > rememberedHeights) {
    const oldest = pictureHeights.keys().next();
    if (oldest.done !== true) {
      pictureHeights.delete(oldest.value);
    }
  }
}

/**
 * Shows the source of the table, diagram or formula the cursor is at, or
 * puts its rendered form back in the place of the source.
 */
export const openBlock = StateEffect.define<boolean>();

const selectedClass = 'aun-block-selected';

/** Puts the cursor where the widget's source is and shows that source. */
function showSourceOnClick(element: HTMLElement, view: EditorView): void {
  element.addEventListener('mousedown', (event) => {
    if (event.target instanceof Element && event.target.closest('a, button, input') !== null) {
      return;
    }
    event.preventDefault();
    view.dispatch({
      selection: { anchor: view.posAtDOM(element) },
      effects: openBlock.of(true),
      userEvent: 'select.pointer',
    });
    view.focus();
  });
}

const actionsClass = 'aun-block-actions';

/**
 * Adds the block's buttons to its element. They show while the pointer is
 * over the block or the cursor is at it.
 */
export function addBlockActions(
  element: HTMLElement,
  view: EditorView,
  services: PreviewServices,
): void {
  const actions = services.blockActions();
  if (actions.length === 0) {
    return;
  }
  const group = document.createElement('span');
  group.className = actionsClass;
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'aun-block-action';
    button.textContent = action.label;
    button.title = action.title;
    // The click must not take the focus out of the document.
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    button.addEventListener('click', () => {
      view.dispatch({
        selection: { anchor: view.posAtDOM(element) },
        userEvent: 'select.pointer',
      });
      view.focus();
      action.run();
    });
    group.append(button);
  }
  element.append(group);
}

function showOutcome(element: HTMLElement, outcome: RenderOutcome, renderable: Renderable): void {
  const actions = element.querySelector(`:scope > .${actionsClass}`);
  element.replaceChildren(...(actions === null ? [] : [actions]));
  element.dataset.state = outcome.kind;
  if (outcome.notice !== null) {
    const notice = document.createElement(renderable.inline ? 'span' : 'div');
    notice.className = 'aun-render-notice';
    notice.textContent = outcome.notice;
    element.append(notice);
  }
  if (outcome.kind === 'rendered') {
    const content = document.createElement(renderable.inline ? 'span' : 'div');
    content.className = 'aun-rendered-content';
    content.innerHTML = outcome.markup;
    const picture = renderable.inline ? null : content.querySelector(':scope > svg');
    const size = picture instanceof SVGElement ? pictureSize(picture) : null;
    if (picture instanceof SVGElement && size !== null) {
      // The style sheet scales a picture that is too wide, but not below a
      // share of this width.
      picture.style.setProperty('--picture-width', `${size.width}px`);
    }
    element.append(content);
    return;
  }
  const failure = document.createElement(renderable.inline ? 'span' : 'div');
  failure.className = 'aun-render-failure';
  const title = document.createElement('strong');
  title.textContent =
    outcome.line === null
      ? `${renderable.language} error`
      : `${renderable.language} error in line ${outcome.line} of the block (line ${renderable.sourceLine + outcome.line - 1} of the file)`;
  const message = document.createElement(renderable.inline ? 'span' : 'pre');
  message.className = 'aun-render-failure-message';
  message.textContent = outcome.message;
  failure.append(title, message);
  element.append(failure);
}

/** The rendered form of a fenced block or of mathematics. */
export class RenderedWidget extends WidgetType {
  constructor(
    private readonly renderable: Renderable,
    private readonly dark: boolean,
    private readonly services: PreviewServices,
    /** Whether the cursor is at the block, so that Enter shows its source. */
    private readonly selected = false,
  ) {
    super();
  }

  override eq(other: RenderedWidget): boolean {
    return (
      this.selected === other.selected &&
      this.renderable.language === other.renderable.language &&
      this.renderable.source === other.renderable.source &&
      this.renderable.inline === other.renderable.inline &&
      this.renderable.sourceLine === other.renderable.sourceLine &&
      this.dark === other.dark
    );
  }

  private get elementName(): 'span' | 'div' {
    return this.renderable.inline ? 'span' : 'div';
  }

  override toDOM(view: EditorView): HTMLElement {
    const element = document.createElement(this.elementName);
    element.className = `aun-rendered aun-rendered-${this.renderable.inline ? 'inline' : 'block'}`;
    element.dataset.language = this.renderable.language;
    element.dataset.state = 'rendering';
    element.classList.toggle(selectedClass, this.selected);
    if (!this.renderable.inline) {
      element.style.minHeight = `${reservedHeight(this.renderable)}px`;
    }
    showSourceOnClick(element, view);
    if (!this.renderable.inline) {
      addBlockActions(element, view, this.services);
    }
    this.fill(element, view, 0);
    return element;
  }

  override get estimatedHeight(): number {
    return this.renderable.inline ? -1 : reservedHeight(this.renderable);
  }

  /** Keeps the previous picture on screen until the new one is ready. */
  override updateDOM(element: HTMLElement, view: EditorView): boolean {
    if (
      element.dataset.language !== this.renderable.language ||
      element.localName !== this.elementName
    ) {
      return false;
    }
    element.classList.toggle(selectedClass, this.selected);
    if (progress.get(element)?.shown !== this.shown) {
      this.fill(element, view, renderDelayMilliseconds);
    }
    return true;
  }

  override destroy(element: HTMLElement): void {
    const state = progress.get(element);
    if (state !== undefined) {
      state.token++;
      window.clearTimeout(state.timer);
    }
  }

  override ignoreEvent(): boolean {
    return true;
  }

  private get shown(): string {
    return `${this.dark ? 'dark' : 'light'}\u0000${this.renderable.source}`;
  }

  private fill(element: HTMLElement, view: EditorView, delayMilliseconds: number): void {
    const state = progress.get(element) ?? { token: 0, timer: undefined, shown: '' };
    progress.set(element, state);
    state.shown = this.shown;
    const token = ++state.token;
    window.clearTimeout(state.timer);
    const render = (): void => {
      void this.services
        .render({
          language: this.renderable.language,
          source: this.renderable.source,
          inline: this.renderable.inline,
          dark: this.dark,
        })
        .then((outcome) => {
          if (state.token !== token) {
            return;
          }
          showOutcome(element, outcome, this.renderable);
          if (this.renderable.inline) {
            view.requestMeasure();
            return;
          }
          element.style.minHeight = '';
          view.requestMeasure({
            read: () => element.getBoundingClientRect().height,
            write: (pixels) => {
              if (pixels > 0) {
                rememberHeight(this.renderable, pixels);
              }
            },
          });
        });
    };
    if (delayMilliseconds === 0) {
      render();
    } else {
      state.timer = window.setTimeout(render, delayMilliseconds);
    }
  }
}

export class TableWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly services: PreviewServices,
    private readonly selected = false,
  ) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return this.source === other.source && this.selected === other.selected;
  }

  override toDOM(view: EditorView): HTMLElement {
    this.services.tableShown();
    const wrapper = document.createElement('div');
    wrapper.className = 'aun-table';
    wrapper.classList.toggle(selectedClass, this.selected);
    // The table scrolls in an element of its own, so the buttons stay in their corner.
    const scroller = document.createElement('div');
    scroller.className = 'aun-table-scroller';
    scroller.append(renderTable(this.source));
    wrapper.append(scroller);
    showSourceOnClick(wrapper, view);
    addBlockActions(wrapper, view, this.services);
    return wrapper;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    /** The address as the document writes it. */
    private readonly source: string,
    private readonly address: string | null,
    private readonly alternative: string,
  ) {
    super();
  }

  override eq(other: ImageWidget): boolean {
    return (
      this.source === other.source &&
      this.address === other.address &&
      this.alternative === other.alternative
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('span');
    wrapper.className = 'aun-image';
    if (this.address === null) {
      wrapper.classList.add('aun-image-blocked');
      wrapper.textContent = `${this.alternative || 'image'} (remote images are switched off)`;
    } else {
      const image = document.createElement('img');
      image.src = this.address;
      image.alt = this.alternative;
      image.addEventListener('load', () => {
        view.requestMeasure();
      });
      // A frame with the address says what is wrong; the browser's own
      // broken-image mark does not.
      image.addEventListener('error', () => {
        wrapper.classList.add('aun-image-missing');
        const address = document.createElement('code');
        address.textContent = this.source;
        wrapper.replaceChildren(
          `${this.alternative || 'Image'}: `,
          address,
          ' could not be loaded',
        );
        view.requestMeasure();
      });
      wrapper.append(image);
    }
    showSourceOnClick(wrapper, view);
    return wrapper;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

/** A small fixed piece of rendered output that stands in for markup. */
export class SymbolWidget extends WidgetType {
  constructor(
    private readonly className: string,
    private readonly text: string,
    /** Whether a click on it puts the cursor there, which shows the markup. */
    private readonly clickable = false,
  ) {
    super();
  }

  override eq(other: SymbolWidget): boolean {
    return this.className === other.className && this.text === other.text;
  }

  override toDOM(): HTMLElement {
    const element = document.createElement('span');
    element.className = this.className;
    element.textContent = this.text;
    return element;
  }

  override ignoreEvent(): boolean {
    return !this.clickable;
  }
}

const iconFrame =
  'viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';
const iconDot = 'r="0.9" fill="currentColor" stroke="none"';

/** One icon per kind of alert, drawn like the toolbar's icons. */
const alertIcons: Readonly<Record<string, string>> = {
  note: `<svg ${iconFrame}><circle cx="8" cy="8" r="6.25"/><path d="M8 7.5v3.75"/><circle cx="8" cy="4.9" ${iconDot}/></svg>`,
  tip: `<svg ${iconFrame}><path d="M5.75 10.75C4.5 9.9 3.75 8.6 3.75 7a4.25 4.25 0 0 1 8.5 0c0 1.6-.75 2.9-2 3.75v.75h-4.5zM6.5 14.25h3"/></svg>`,
  important: `<svg ${iconFrame}><path d="M2.75 2.75h10.5v8h-5.5l-2.5 2.5v-2.5h-2.5zM8 5v2.5"/><circle cx="8" cy="9" ${iconDot}/></svg>`,
  warning: `<svg ${iconFrame}><path d="M8 2.25 14.25 13.25H1.75zM8 6.75v2.75"/><circle cx="8" cy="11.25" ${iconDot}/></svg>`,
  caution: `<svg ${iconFrame}><path d="M5.6 1.75h4.8l3.85 3.85v4.8l-3.85 3.85H5.6L1.75 10.4V5.6zM8 4.75v3.75"/><circle cx="8" cy="10.9" ${iconDot}/></svg>`,
};

/** The title of an alert with its icon, in the place of "[!NOTE]". */
export class AlertLabelWidget extends WidgetType {
  constructor(
    private readonly kind: string,
    private readonly title: string,
  ) {
    super();
  }

  override eq(other: AlertLabelWidget): boolean {
    return this.kind === other.kind && this.title === other.title;
  }

  override toDOM(): HTMLElement {
    const label = document.createElement('span');
    label.className = 'aun-alert-label';
    label.innerHTML = alertIcons[this.kind] ?? '';
    label.append(this.title);
    return label;
  }
}

export class CheckboxWidget extends WidgetType {
  constructor(private readonly checked: boolean) {
    super();
  }

  override eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked;
  }

  override toDOM(): HTMLElement {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'aun-task-checkbox';
    box.checked = this.checked;
    return box;
  }

  /** Clicks reach whoever listens for them on the editor, such as the task module. */
  override ignoreEvent(): boolean {
    return false;
  }
}
