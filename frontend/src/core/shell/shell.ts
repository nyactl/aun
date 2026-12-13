/**
 * The page around the editor: status bar with its toolbar, sidebar,
 * overlays, banners and notifications. Modules put their user interface into these places and
 * never into each other's elements.
 */

export type NotificationLevel = 'information' | 'warning' | 'error';

export interface StatusItem {
  readonly element: HTMLElement;
  remove(): void;
}

export interface SidebarPanel {
  /** Where the panel's content goes. */
  readonly element: HTMLElement;
  readonly visible: boolean;
  /**
   * Whether the window is so narrow that the panel lies over the document
   * instead of beside it. A panel that leads somewhere closes then.
   */
  readonly overlaid: boolean;
  show(): void;
  hide(): void;
  toggle(): void;
}

export interface Overlay {
  /** Where the overlay's content goes. */
  readonly element: HTMLElement;
  close(): void;
}

export interface OverlayOptions {
  readonly title: string;
  /** "dialog" is a centred box, "full" covers the editor. */
  readonly size: 'dialog' | 'full';
  closed?(): void;
}

/** The status bar while it is out of sight. */
export interface HiddenStatusBar {
  /** Shows the bar for a few seconds. */
  peek(): void;
  /** Puts the bar back for good. */
  restore(): void;
}

export interface BannerAction {
  readonly label: string;
  /** "danger" marks an action that throws something away. */
  readonly kind?: 'default' | 'danger';
  run(): void;
}

export interface Shell {
  /** Where the editor is mounted. */
  readonly editorParent: HTMLElement;
  /** Adds an element to the status bar; lower `order` comes first. */
  addStatusItem(side: 'left' | 'right', order: number): StatusItem;
  /**
   * Adds an element to the toolbar, the group of buttons at the end of the
   * status bar; lower `order` comes first.
   */
  addToolbarItem(order: number): StatusItem;
  /**
   * Takes the status bar out of sight. It comes back while the pointer is
   * at the bottom edge of the window, while one of its controls has the
   * keyboard focus, and for a few seconds after `peek`.
   */
  hideStatusBar(): HiddenStatusBar;
  /** Creates a sidebar panel; only one panel shows at a time. */
  addSidebarPanel(title: string): SidebarPanel;
  /** Opens a layer above the editor that Escape closes. */
  openOverlay(options: OverlayOptions): Overlay;
  /** Shows a message that needs a decision; the result removes it. */
  showBanner(message: string, actions: readonly BannerAction[]): () => void;
  /** Moves the keyboard focus to the first action of the first banner, if there is one. */
  focusBanner(): boolean;
  notify(level: NotificationLevel, message: string): void;
}

const notificationMilliseconds = 6000;
const peekMilliseconds = 4000;
/** The style sheet lays the sidebar over the document up to this window width. */
const overlaidSidebarPixels = 900;

function element<Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  className: string,
  text = '',
): HTMLElementTagNameMap[Name] {
  const created = document.createElement(name);
  created.className = className;
  created.textContent = text;
  return created;
}

class PageSidebarPanel implements SidebarPanel {
  readonly element = element('div', 'aun-sidebar-content');
  readonly section = element('section', 'aun-sidebar-panel');

  constructor(
    title: string,
    private readonly sidebar: HTMLElement,
    private readonly panels: PageSidebarPanel[],
  ) {
    const heading = element('header', 'aun-sidebar-title', title);
    const close = element('button', 'aun-icon-button', '×');
    close.type = 'button';
    close.title = 'Close';
    close.addEventListener('click', () => {
      this.hide();
    });
    heading.append(close);
    this.section.append(heading, this.element);
    this.section.hidden = true;
    sidebar.append(this.section);
  }

  get visible(): boolean {
    return !this.section.hidden;
  }

  get overlaid(): boolean {
    return window.matchMedia(`(max-width: ${overlaidSidebarPixels}px)`).matches;
  }

  show(): void {
    for (const panel of this.panels) {
      panel.section.hidden = panel !== this;
    }
    this.sidebar.hidden = false;
  }

  hide(): void {
    this.section.hidden = true;
    this.sidebar.hidden = this.panels.every((panel) => panel.section.hidden);
  }

  toggle(): void {
    if (this.visible) {
      this.hide();
    } else {
      this.show();
    }
  }
}

/** A button for the toolbar; `label` is its tooltip and its accessible name. */
export function toolbarButton(label: string): HTMLButtonElement {
  const button = element('button', 'aun-toolbar-button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

/** Builds the page's frame inside `root`. */
export function createShell(root: HTMLElement): Shell {
  const banners = element('div', 'aun-banners');
  const sidebar = element('aside', 'aun-sidebar');
  sidebar.hidden = true;
  const editorParent = element('main', 'aun-editor');
  const body = element('div', 'aun-body');
  body.append(sidebar, editorParent);
  const statusLeft = element('div', 'aun-status-group');
  const statusRight = element('div', 'aun-status-group');
  const toolbar = element('div', 'aun-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'View');
  const status = element('footer', 'aun-status');
  status.append(statusLeft, statusRight, toolbar);
  const notifications = element('div', 'aun-notifications');
  notifications.setAttribute('role', 'status');
  root.append(banners, body, status, notifications);

  const panels: PageSidebarPanel[] = [];

  return {
    editorParent,

    addStatusItem(side, order) {
      const item = element('span', 'aun-status-item');
      item.style.order = String(order);
      (side === 'left' ? statusLeft : statusRight).append(item);
      return {
        element: item,
        remove() {
          item.remove();
        },
      };
    },

    addToolbarItem(order) {
      const item = element('span', 'aun-toolbar-item');
      item.style.order = String(order);
      // Also in this order in the document, so the Tab key walks the
      // buttons as they stand.
      const next = [...toolbar.children].find(
        (other) => other instanceof HTMLElement && Number(other.style.order) > order,
      );
      toolbar.insertBefore(item, next ?? null);
      return {
        element: item,
        remove() {
          item.remove();
        },
      };
    },

    hideStatusBar() {
      let timer: number | undefined;
      status.classList.add('aun-status-hidden');
      return {
        peek() {
          window.clearTimeout(timer);
          status.classList.add('aun-status-peek');
          timer = window.setTimeout(() => {
            status.classList.remove('aun-status-peek');
          }, peekMilliseconds);
        },
        restore() {
          window.clearTimeout(timer);
          status.classList.remove('aun-status-hidden', 'aun-status-peek');
        },
      };
    },

    addSidebarPanel(title) {
      const panel = new PageSidebarPanel(title, sidebar, panels);
      panels.push(panel);
      return panel;
    },

    openOverlay(options) {
      const backdrop = element('div', 'aun-overlay');
      const box = element('section', `aun-overlay-box aun-overlay-${options.size}`);
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', options.title);
      const content = element('div', 'aun-overlay-content');
      const heading = element('header', 'aun-overlay-title', options.title);
      const closeButton = element('button', 'aun-icon-button', '×');
      closeButton.type = 'button';
      closeButton.title = 'Close (Escape)';
      heading.append(closeButton);
      box.append(heading, content);
      backdrop.append(box);

      const previousFocus = document.activeElement;
      const close = (): void => {
        if (!backdrop.isConnected) {
          return;
        }
        backdrop.remove();
        window.removeEventListener('keydown', onKey, true);
        if (previousFocus instanceof HTMLElement) {
          previousFocus.focus();
        }
        options.closed?.();
      };
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      };
      window.addEventListener('keydown', onKey, true);
      closeButton.addEventListener('click', close);
      backdrop.addEventListener('mousedown', (event) => {
        if (event.target === backdrop) {
          close();
        }
      });
      root.append(backdrop);
      return { element: content, close };
    },

    showBanner(message, actions) {
      const banner = element('div', 'aun-banner');
      banner.setAttribute('role', 'alert');
      banner.append(element('span', 'aun-banner-message', message));
      for (const action of actions) {
        const button = element(
          'button',
          action.kind === 'danger' ? 'aun-button aun-button-danger' : 'aun-button',
          action.label,
        );
        button.type = 'button';
        button.addEventListener('click', () => {
          action.run();
        });
        banner.append(button);
      }
      banners.append(banner);
      return () => {
        banner.remove();
      };
    },

    focusBanner() {
      const first = banners.querySelector('button');
      first?.focus();
      return first !== null;
    },

    notify(level, message) {
      const notification = element('div', `aun-notification aun-notification-${level}`, message);
      notifications.append(notification);
      window.setTimeout(() => {
        notification.remove();
      }, notificationMilliseconds);
    },
  };
}
