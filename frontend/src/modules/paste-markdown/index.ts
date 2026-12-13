import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';

function inCode(state: EditorState): boolean {
  for (
    let node = syntaxTree(state).resolveInner(state.selection.main.head, -1);
    node.parent !== null;
    node = node.parent
  ) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'InlineCode') {
      return true;
    }
  }
  return false;
}

/**
 * Whether the HTML on the clipboard says more than the plain text next to
 * it. Editors put code on the clipboard as HTML that only colours it;
 * converting that would spoil the code.
 */
export function isRichText(html: string): boolean {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  if (body.querySelector('[class*="monaco"], [class*="vscode"]') !== null) {
    return false;
  }
  return (
    body.querySelector(
      'a, b, strong, i, em, h1, h2, h3, h4, h5, h6, ul, ol, table, img, code, pre, blockquote, del, s',
    ) !== null
  );
}

/**
 * The link an address pasted over selected text turns that text into, or
 * null if the clipboard holds no address or the selection is not plain text
 * of one line.
 */
export function linkOver(selected: string, pasted: string): string | null {
  const address = pasted.trim();
  if (!/^(?:https?:\/\/|mailto:|www\.)\S+$/.test(address) || !/^[^\n[\]`]+$/.test(selected)) {
    return null;
  }
  return `[${selected}](${address.startsWith('www.') ? `https://${address}` : address})`;
}

const pasteMarkdown: ModuleFactory = (context) => {
  context.editor.addExtension(
    EditorView.domEventHandlers({
      paste(event, view) {
        const { main } = view.state.selection;
        const link = linkOver(
          view.state.sliceDoc(main.from, main.to),
          event.clipboardData?.getData('text/plain') ?? '',
        );
        if (link !== null && !inCode(view.state)) {
          view.dispatch(view.state.replaceSelection(link), {
            userEvent: 'input.paste',
            scrollIntoView: true,
          });
          return true;
        }
        const html = event.clipboardData?.getData('text/html') ?? '';
        if (html === '' || inCode(view.state) || !isRichText(html)) {
          return false;
        }
        const plain = event.clipboardData?.getData('text/plain') ?? '';
        event.preventDefault();
        // The converter is only loaded when rich text is pasted for the first time.
        void import('./convert')
          .then(({ htmlToMarkdown }) => htmlToMarkdown(html))
          .catch((error: unknown) => {
            context.shell.notify(
              'warning',
              `Pasted as plain text; the conversion failed: ${error instanceof Error ? error.message : String(error)}`,
            );
            return plain;
          })
          .then((markdown) => {
            view.dispatch(view.state.replaceSelection(markdown), {
              userEvent: 'input.paste',
              scrollIntoView: true,
            });
          });
        return true;
      },
    }),
  );
  return {};
};

export default pasteMarkdown;
