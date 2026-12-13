import { LanguageDescription, syntaxTree } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import type { EditorState, Range } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { fenceLanguage } from '../../core/markdown/renderables';
import type { ModuleFactory } from '../../core/modules/module';
import './code-blocks.css';

const copiedMilliseconds = 1500;

/** The code of a fenced block, without its fences. */
export function codeOf(state: EditorState, block: SyntaxNode): string {
  const first = state.doc.lineAt(block.from);
  const last = state.doc.lineAt(block.to);
  const closed = last.number > first.number && block.getChildren('CodeMark').length > 1;
  const from = Math.min(first.to + 1, block.to);
  const to = closed ? last.from - 1 : block.to;
  if (to <= from) {
    return '';
  }
  // A block inside a list or a quote carries that markup on every line.
  const prefix = first.text.slice(0, block.from - first.from).replace(/[^\s>]/g, ' ');
  return state
    .sliceDoc(from, to)
    .split('\n')
    .map((line) => {
      let index = 0;
      while (index < prefix.length && index < line.length && /[\s>]/.test(line.charAt(index))) {
        index++;
      }
      return line.slice(index);
    })
    .join('\n');
}

function blockAt(state: EditorState, position: number): SyntaxNode | null {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(position, -1);
    node !== null;
    node = node.parent
  ) {
    if (node.name === 'FencedCode') {
      return node;
    }
  }
  return null;
}

async function copy(view: EditorView, position: number): Promise<boolean> {
  const block = blockAt(view.state, position);
  if (block === null) {
    return false;
  }
  await navigator.clipboard.writeText(codeOf(view.state, block));
  return true;
}

/** The language of the block as a label, and the button that copies its code. */
class CodeTools extends WidgetType {
  constructor(private readonly language: string) {
    super();
  }

  override eq(other: CodeTools): boolean {
    return this.language === other.language;
  }

  override toDOM(view: EditorView): HTMLElement {
    const tools = document.createElement('span');
    tools.className = 'aun-code-tools';
    if (this.language !== '') {
      const label = document.createElement('span');
      label.className = 'aun-code-language';
      label.textContent = this.language;
      tools.append(label);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'aun-code-copy';
    button.textContent = 'Copy';
    button.title = 'Copy the code';
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    button.addEventListener('click', () => {
      void copy(view, view.posAtDOM(button)).then((copied) => {
        button.textContent = copied ? 'Copied' : 'Copy';
        window.setTimeout(() => {
          button.textContent = 'Copy';
        }, copiedMilliseconds);
      });
    });
    tools.append(button);
    return tools;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function tools(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const ranges: Range<Decoration>[] = [];
  for (const visible of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from: visible.from,
      to: visible.to,
      enter(node) {
        if (node.name !== 'FencedCode') {
          return;
        }
        const information = node.node.getChild('CodeInfo');
        const language =
          information === null
            ? ''
            : fenceLanguage(doc.sliceString(information.from, information.to));
        ranges.push(
          Decoration.widget({ widget: new CodeTools(language), side: 1 }).range(
            doc.lineAt(node.from).to,
          ),
        );
      },
    });
  }
  return Decoration.set(ranges, true);
}

const codeTools = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = tools(view);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      ) {
        this.decorations = tools(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const codeBlocks: ModuleFactory = (context) => {
  context.editor.setCodeLanguages((information) =>
    LanguageDescription.matchLanguageName(languages, information.split(/[\s,{]/)[0] ?? '', true),
  );
  context.editor.addExtension(codeTools);
  return {
    commands: {
      'code-blocks.copy': async () => {
        const { view } = context.editor;
        const copied = await copy(view, view.state.selection.main.head);
        context.shell.notify(
          'information',
          copied ? 'Copied the code block.' : 'The cursor is not in a code block.',
        );
      },
    },
  };
};

export default codeBlocks;
