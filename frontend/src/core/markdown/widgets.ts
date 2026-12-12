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
}

const progress = new WeakMap<HTMLElement, RenderProgress>();

/** Puts the cursor where the widget's source is, which reveals the source. */
function revealSourceOnClick(element: HTMLElement, view: EditorView): void {
  element.addEventListener('mousedown', (event) => {
    if (event.target instanceof Element && event.target.closest('a, button, input') !== null) {
      return;
    }
    event.preventDefault();
    view.dispatch({ selection: { anchor: view.posAtDOM(element) }, userEvent: 'select.pointer' });
    view.focus();
  });
}

function showOutcome(element: HTMLElement, outcome: RenderOutcome, renderable: Renderable): void {
  element.replaceChildren();
  element.dataset.state = outcome.kind;
  if (outcome.notice !== null) {
    const notice = document.createElement(renderable.inline ? 'span' : 'div');
    notice.className = 'lantern-render-notice';
    notice.textContent = outcome.notice;
    element.append(notice);
  }
  if (outcome.kind === 'rendered') {
    const content = document.createElement(renderable.inline ? 'span' : 'div');
    content.className = 'lantern-rendered-content';
    content.innerHTML = outcome.markup;
    element.append(content);
    return;
  }
  const failure = document.createElement(renderable.inline ? 'span' : 'div');
  failure.className = 'lantern-render-failure';
  const title = document.createElement('strong');
  title.textContent =
    outcome.line === null
      ? `${renderable.language} error`
      : `${renderable.language} error in line ${outcome.line} of the block (line ${renderable.sourceLine + outcome.line - 1} of the file)`;
  const message = document.createElement(renderable.inline ? 'span' : 'pre');
  message.className = 'lantern-render-failure-message';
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
  ) {
    super();
  }

  override eq(other: RenderedWidget): boolean {
    return (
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
    element.className = `lantern-rendered lantern-rendered-${this.renderable.inline ? 'inline' : 'block'}`;
    element.dataset.language = this.renderable.language;
    element.dataset.state = 'rendering';
    revealSourceOnClick(element, view);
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
    this.fill(element, view, renderDelayMilliseconds);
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

  private fill(element: HTMLElement, view: EditorView, delayMilliseconds: number): void {
    const state = progress.get(element) ?? { token: 0, timer: undefined };
    progress.set(element, state);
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
  constructor(private readonly source: string) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return this.source === other.source;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'lantern-table';
    wrapper.append(renderTable(this.source));
    revealSourceOnClick(wrapper, view);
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
    wrapper.className = 'lantern-image';
    if (this.address === null) {
      wrapper.classList.add('lantern-image-blocked');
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
    revealSourceOnClick(wrapper, view);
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
    box.className = 'lantern-task-checkbox';
    box.checked = this.checked;
    return box;
  }

  /** Clicks reach whoever listens for them on the editor, such as the task module. */
  override ignoreEvent(): boolean {
    return false;
  }
}
