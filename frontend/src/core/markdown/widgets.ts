import { StateEffect } from '@codemirror/state';
import { WidgetType, type EditorView } from '@codemirror/view';
import type { RenderOutcome, RenderRequest } from '../rendering/renderer';
import { renderTable } from './inline-renderer';
import type { Renderable } from './renderables';

/** What the live preview needs from the rest of the page. */
export interface PreviewServices {
  rendererFor(language: string): string | null;
  render(request: RenderRequest): Promise<RenderOutcome>;
  /** The address to load an image from, or null if it must not be loaded. */
  imageAddress(source: string): string | null;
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

function showOutcome(element: HTMLElement, outcome: RenderOutcome, renderable: Renderable): void {
  element.replaceChildren();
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
    showSourceOnClick(element, view);
    this.fill(element, view, 0);
    return element;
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
          if (state.token === token) {
            showOutcome(element, outcome, this.renderable);
            view.requestMeasure();
          }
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
    private readonly selected = false,
  ) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return this.source === other.source && this.selected === other.selected;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'aun-table';
    wrapper.classList.toggle(selectedClass, this.selected);
    wrapper.append(renderTable(this.source));
    showSourceOnClick(wrapper, view);
    return wrapper;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    private readonly address: string | null,
    private readonly alternative: string,
  ) {
    super();
  }

  override eq(other: ImageWidget): boolean {
    return this.address === other.address && this.alternative === other.alternative;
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
