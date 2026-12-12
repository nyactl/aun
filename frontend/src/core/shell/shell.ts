/**
 * The page around the editor: status bar, sidebar, overlays, banners and
 * notifications. Modules put their user interface into these places and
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

export interface BannerAction {
  readonly label: string;
  run(): void;
}

export interface Shell {
  /** Where the editor is mounted. */
  readonly editorParent: HTMLElement;
  /** Adds an element to the status bar; lower `order` comes first. */
  addStatusItem(side: 'left' | 'right', order: number): StatusItem;
  /** Creates a sidebar panel; only one panel shows at a time. */
  addSidebarPanel(title: string): SidebarPanel;
  /** Opens a layer above the editor that Escape closes. */
  openOverlay(options: OverlayOptions): Overlay;
  /** Shows a message that needs a decision; the result removes it. */
  showBanner(message: string, actions: readonly BannerAction[]): () => void;
  notify(level: NotificationLevel, message: string): void;
}

const notificationMilliseconds = 6000;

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
  readonly element = element('div', 'lantern-sidebar-content');
  readonly section = element('section', 'lantern-sidebar-panel');

  constructor(
    title: string,
    private readonly sidebar: HTMLElement,
    private readonly panels: PageSidebarPanel[],
  ) {
    const heading = element('header', 'lantern-sidebar-title', title);
    const close = element('button', 'lantern-icon-button', '×');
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

/** Builds the page's frame inside `root`. */
export function createShell(root: HTMLElement): Shell {
  const banners = element('div', 'lantern-banners');
  const sidebar = element('aside', 'lantern-sidebar');
  sidebar.hidden = true;
  const editorParent = element('main', 'lantern-editor');
  const body = element('div', 'lantern-body');
  body.append(sidebar, editorParent);
  const statusLeft = element('div', 'lantern-status-group');
  const statusRight = element('div', 'lantern-status-group');
  const status = element('footer', 'lantern-status');
  status.append(statusLeft, statusRight);
  const notifications = element('div', 'lantern-notifications');
  notifications.setAttribute('role', 'status');
  root.append(banners, body, status, notifications);

  const panels: PageSidebarPanel[] = [];

  return {
    editorParent,

    addStatusItem(side, order) {
      const item = element('span', 'lantern-status-item');
      item.style.order = String(order);
      (side === 'left' ? statusLeft : statusRight).append(item);
      return {
        element: item,
        remove() {
          item.remove();
        },
      };
    },

    addSidebarPanel(title) {
      const panel = new PageSidebarPanel(title, sidebar, panels);
      panels.push(panel);
      return panel;
    },

    openOverlay(options) {
      const backdrop = element('div', 'lantern-overlay');
      const box = element('section', `lantern-overlay-box lantern-overlay-${options.size}`);
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', options.title);
      const content = element('div', 'lantern-overlay-content');
      const heading = element('header', 'lantern-overlay-title', options.title);
      const closeButton = element('button', 'lantern-icon-button', '×');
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
      const banner = element('div', 'lantern-banner');
      banner.setAttribute('role', 'alert');
      banner.append(element('span', 'lantern-banner-message', message));
      for (const action of actions) {
        const button = element('button', 'lantern-button', action.label);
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

    notify(level, message) {
      const notification = element(
        'div',
        `lantern-notification lantern-notification-${level}`,
        message,
      );
      notifications.append(notification);
      window.setTimeout(() => {
        notification.remove();
      }, notificationMilliseconds);
    },
  };
}
