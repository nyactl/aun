import { collectRenderables, type Renderable } from '../../core/markdown/renderables';
import type { CachedVersion } from '../../core/rendering/library-loader';
import type { ModuleContext, ModuleFactory } from '../../core/modules/module';
import type { LibraryChoice, RenderOutcome } from '../../core/rendering/renderer';
import './version-comparison.css';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The block the cursor is in, or else the next one, or else the last. */
function blockAtCursor(context: ModuleContext): Renderable | null {
  const { state } = context.editor.view;
  const cursor = state.selection.main.head;
  const candidates = collectRenderables(state).filter((renderable) => {
    const identifier = context.rendering.rendererFor(renderable.language);
    return identifier !== null && context.configuration.renderers[identifier]?.source !== 'server';
  });
  return candidates.find((renderable) => renderable.to >= cursor) ?? candidates.at(-1) ?? null;
}

function show(pane: HTMLElement, outcome: RenderOutcome): void {
  const body = document.createElement('div');
  if (outcome.kind === 'rendered') {
    body.className = 'lantern-comparison-picture';
    // The render service has sanitized the markup.
    body.innerHTML = outcome.markup;
  } else {
    body.className = 'lantern-comparison-failure';
    body.textContent =
      outcome.line === null ? outcome.message : `Line ${outcome.line}: ${outcome.message}`;
  }
  pane.replaceChildren(body);
  if (outcome.notice !== null) {
    const notice = document.createElement('p');
    notice.className = 'lantern-comparison-notice';
    notice.textContent = outcome.notice;
    pane.prepend(notice);
  }
}

function pane(parent: HTMLElement, side: string, title: string): HTMLElement {
  const section = document.createElement('section');
  section.className = 'lantern-comparison-pane';
  section.dataset.side = side;
  const heading = document.createElement('h3');
  heading.textContent = title;
  const body = document.createElement('div');
  body.className = 'lantern-comparison-body';
  section.append(heading, body);
  parent.append(section);
  return body;
}

const versionComparison: ModuleFactory = (context) => {
  const source = context.options.source === 'cdn' ? 'cdn' : 'cached';
  const defaultVersion =
    typeof context.options.version === 'string' ? context.options.version : 'latest';

  /** Makes sure the version can be loaded and returns the choice to render with. */
  const resolve = async (identifier: string, version: string): Promise<LibraryChoice> => {
    if (source === 'cdn') {
      return { source, version };
    }
    const cached = await context.server.post<CachedVersion>(
      `/api/renderers/${identifier}/versions`,
      { version },
    );
    return { source, version: cached.version };
  };

  const compare = (): void => {
    const block = blockAtCursor(context);
    if (block === null) {
      context.shell.notify('information', 'This document has no diagram to compare versions for.');
      return;
    }
    const identifier = context.rendering.rendererFor(block.language);
    if (identifier === null) {
      return;
    }
    const configured = context.configuration.renderers[identifier];
    const request = {
      language: block.language,
      source: block.source,
      inline: false,
      dark: context.editor.isDark(),
    };

    const overlay = context.shell.openOverlay({
      title: `Compare ${identifier} versions (line ${block.sourceLine})`,
      size: 'full',
    });
    overlay.element.classList.add('lantern-comparison');

    const form = document.createElement('form');
    form.className = 'lantern-comparison-form';
    const label = document.createElement('label');
    label.textContent = 'Version to compare with ';
    const input = document.createElement('input');
    input.name = 'version';
    input.value = defaultVersion;
    input.placeholder = 'latest';
    input.spellcheck = false;
    label.append(input);
    const button = document.createElement('button');
    button.type = 'submit';
    button.textContent = 'Compare';
    const status = document.createElement('span');
    status.className = 'lantern-comparison-status';
    status.setAttribute('role', 'status');
    form.append(label, button, status);

    const panes = document.createElement('div');
    panes.className = 'lantern-comparison-panes';
    const current = pane(
      panes,
      'current',
      `In use: ${configured?.source ?? 'bundled'}${configured?.version ? ` ${configured.version}` : ''}`,
    );
    const otherSection = pane(panes, 'other', 'Compared version');
    const otherHeading = otherSection.previousElementSibling;
    overlay.element.append(form, panes);

    void context.rendering.render(request).then((outcome) => {
      show(current, outcome);
    });

    let run = 0;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const wanted = input.value.trim() || 'latest';
      const token = ++run;
      button.disabled = true;
      status.textContent =
        source === 'cached'
          ? `Getting ${identifier} ${wanted}…`
          : `Loading ${identifier} ${wanted}…`;
      resolve(identifier, wanted)
        .then(async (choice) => {
          const outcome = await context.rendering.renderWith(identifier, choice, request);
          if (token === run) {
            if (otherHeading !== null) {
              otherHeading.textContent = `${choice.source} ${choice.version}`;
            }
            show(otherSection, outcome);
            status.textContent = '';
          }
        })
        .catch((error: unknown) => {
          if (token === run) {
            status.textContent = `${identifier} ${wanted} is not available: ${describe(error)}`;
          }
        })
        .finally(() => {
          if (token === run) {
            button.disabled = false;
          }
        });
    });
    input.focus();
    input.select();
  };

  return { commands: { 'version-comparison.compare': compare } };
};

export default versionComparison;
