/**
 * The live preview: the document stays the Markdown source, and this
 * extension only decorates it. Markup is hidden and replaced by its rendered
 * form except where the cursor is, so the text under the cursor is always
 * the real source. Nothing here ever changes the document.
 */
import { syntaxTree } from '@codemirror/language';
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { renderableAt, type Renderable } from './renderables';
import {
  CheckboxWidget,
  ImageWidget,
  RenderedWidget,
  SymbolWidget,
  TableWidget,
  type PreviewServices,
} from './widgets';

/** Tells the preview that the page switched between the light and the dark theme. */
export const setDarkTheme = StateEffect.define<boolean>();

const setFocused = StateEffect.define<boolean>();

interface PreviewState {
  readonly focused: boolean;
  readonly dark: boolean;
  readonly decorations: DecorationSet;
}

const alertTitles: Readonly<Record<string, string>> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

const alertMarker = /^\s*>\s*\[!(note|tip|important|warning|caution)\][ \t]*$/i;

/** The alert kind a block quote starting with this line declares, if any. */
export function alertKind(firstLine: string): string | null {
  return alertMarker.exec(firstLine)?.[1]?.toLowerCase() ?? null;
}

const inlineClasses: Readonly<Record<string, string>> = {
  Emphasis: 'aun-emphasis',
  StrongEmphasis: 'aun-strong',
  Strikethrough: 'aun-strikethrough',
  InlineCode: 'aun-inline-code',
  Subscript: 'aun-subscript',
  Superscript: 'aun-superscript',
};

const inlineMarks = new Set([
  'EmphasisMark',
  'StrikethroughMark',
  'CodeMark',
  'SubscriptMark',
  'SuperscriptMark',
]);

const hidden = Decoration.replace({});

class Builder {
  readonly ranges: Range<Decoration>[] = [];

  constructor(
    private readonly state: EditorState,
    private readonly focused: boolean,
    private readonly dark: boolean,
    private readonly services: PreviewServices,
  ) {}

  /** Whether the cursor or a selection is within or next to the range. */
  private touched(from: number, to: number): boolean {
    return (
      this.focused &&
      this.state.selection.ranges.some((range) => range.from <= to && range.to >= from)
    );
  }

  private lineTouched(position: number): boolean {
    const line = this.state.doc.lineAt(position);
    return this.touched(line.from, line.to);
  }

  private onOneLine(from: number, to: number): boolean {
    return this.state.doc.lineAt(from).to >= to;
  }

  private hide(from: number, to: number): void {
    if (to > from && this.onOneLine(from, to)) {
      this.ranges.push(hidden.range(from, to));
    }
  }

  private mark(
    from: number,
    to: number,
    className: string,
    attributes?: Record<string, string>,
  ): void {
    if (to > from) {
      this.ranges.push(
        Decoration.mark({ class: className, ...(attributes ? { attributes } : {}) }).range(
          from,
          to,
        ),
      );
    }
  }

  private lineClass(position: number, className: string): void {
    this.ranges.push(
      Decoration.line({ class: className }).range(this.state.doc.lineAt(position).from),
    );
  }

  private eachLine(
    from: number,
    to: number,
    visit: (lineStart: number, index: number) => void,
  ): void {
    const { doc } = this.state;
    const last = doc.lineAt(to).number;
    for (let number = doc.lineAt(from).number, index = 0; number <= last; number++, index++) {
      visit(doc.line(number).from, index);
    }
  }

  private slice(node: SyntaxNodeRef | SyntaxNode): string {
    return this.state.doc.sliceString(node.from, node.to);
  }

  /** The position after the spaces that follow `position` on its line. */
  private afterSpaces(position: number): number {
    const line = this.state.doc.lineAt(position);
    let end = position;
    while (end < line.to && /[ \t]/.test(line.text.charAt(end - line.from))) {
      end++;
    }
    return end;
  }

  /** Visits a node; returns false to skip its children. */
  enter(node: SyntaxNodeRef): boolean {
    const renderable = renderableAt(this.state, node);
    if (renderable !== null) {
      return this.renderable(node, renderable);
    }
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name);
    if (heading !== null) {
      this.heading(node, Number(heading[1]));
      return true;
    }
    const inlineClass = inlineClasses[node.name];
    if (inlineClass !== undefined) {
      this.mark(node.from, node.to, inlineClass);
      return true;
    }
    if (inlineMarks.has(node.name)) {
      const parent = node.node.parent;
      if (
        parent !== null &&
        parent.name in inlineClasses &&
        !this.touched(parent.from, parent.to)
      ) {
        this.hide(node.from, node.to);
      }
      return false;
    }
    switch (node.name) {
      case 'FencedCode':
      case 'CodeBlock':
        this.codeBlock(node);
        return true;
      case 'Blockquote':
        this.blockquote(node);
        return true;
      case 'QuoteMark':
        if (!this.lineTouched(node.from)) {
          this.hide(node.from, Math.min(node.to + 1, this.afterSpaces(node.to)));
        }
        return false;
      case 'ListMark':
        this.listMark(node);
        return false;
      case 'TaskMarker':
        this.taskMarker(node);
        return false;
      case 'HorizontalRule':
        if (!this.lineTouched(node.from)) {
          this.ranges.push(
            Decoration.replace({ widget: new SymbolWidget('aun-rule', '') }).range(
              node.from,
              node.to,
            ),
          );
        }
        return false;
      case 'Table':
        return this.table(node);
      case 'Link':
        this.link(node);
        return true;
      case 'Image':
        this.image(node);
        return false;
      case 'Autolink':
      case 'URL':
        this.bareAddress(node);
        return false;
      case 'FootnoteReference':
        this.mark(node.from, node.to, 'aun-footnote-reference', {
          'data-footnote': this.slice(node).slice(2, -1),
        });
        return false;
      case 'FootnoteDefinition':
        this.lineClass(node.from, 'aun-footnote-definition');
        return true;
      case 'FootnoteLabel':
        this.mark(node.from, node.to, 'aun-footnote-label');
        return false;
      case 'AbbreviationDefinition':
        this.lineClass(node.from, 'aun-abbreviation-definition');
        return true;
      case 'AbbreviationLabel':
        this.mark(node.from, node.to, 'aun-abbreviation-label');
        return false;
      case 'Escape':
        if (!this.lineTouched(node.from)) {
          this.hide(node.from, node.from + 1);
        }
        return false;
      default:
        return true;
    }
  }

  private heading(node: SyntaxNodeRef, level: number): void {
    this.eachLine(node.from, node.to, (lineStart) => {
      this.lineClass(lineStart, `aun-heading aun-heading-${level}`);
    });
    if (node.name.startsWith('Setext') || this.lineTouched(node.from)) {
      return;
    }
    const marks = node.node.getChildren('HeaderMark');
    const [opening, closing] = marks;
    if (opening !== undefined) {
      this.hide(opening.from, this.afterSpaces(opening.to));
    }
    if (closing !== undefined) {
      this.hide(closing.from, closing.to);
    }
  }

  private codeBlock(node: SyntaxNodeRef): void {
    this.eachLine(node.from, node.to, (lineStart, index) => {
      this.lineClass(lineStart, index === 0 ? 'aun-code aun-code-first' : 'aun-code');
    });
    this.lineClass(node.to, 'aun-code-last');
    const information = node.node.getChild('CodeInfo');
    if (information !== null) {
      this.mark(information.from, information.to, 'aun-code-information');
    }
    for (const mark of node.node.getChildren('CodeMark')) {
      this.mark(mark.from, mark.to, 'aun-code-fence');
    }
  }

  private blockquote(node: SyntaxNodeRef): void {
    if (node.node.parent?.name === 'Blockquote') {
      return;
    }
    const firstLine = this.state.doc.lineAt(node.from);
    const kind = alertKind(firstLine.text);
    const className = kind === null ? 'aun-quote' : `aun-alert aun-alert-${kind}`;
    this.eachLine(node.from, node.to, (lineStart, index) => {
      this.lineClass(
        lineStart,
        index === 0 && kind !== null ? `${className} aun-alert-title` : className,
      );
    });
    if (kind !== null && !this.touched(firstLine.from, firstLine.to)) {
      const marker = firstLine.text.indexOf('[');
      this.ranges.push(
        Decoration.replace({
          widget: new SymbolWidget('aun-alert-label', alertTitles[kind] ?? kind),
        }).range(firstLine.from + marker, firstLine.to),
      );
    }
  }

  private listMark(node: SyntaxNodeRef): void {
    const item = node.node.parent;
    const ordered = item?.parent?.name === 'OrderedList';
    this.mark(node.from, node.to, 'aun-list-mark');
    if (ordered || this.lineTouched(node.from)) {
      return;
    }
    const isTask = item?.getChild('Task') !== null && item?.getChild('Task') !== undefined;
    if (isTask) {
      this.hide(node.from, this.afterSpaces(node.to));
    } else {
      this.ranges.push(
        Decoration.replace({ widget: new SymbolWidget('aun-bullet', '•') }).range(
          node.from,
          node.to,
        ),
      );
    }
  }

  private taskMarker(node: SyntaxNodeRef): void {
    const checked = /x/i.test(this.slice(node));
    if (checked) {
      const task = node.node.parent;
      if (task !== null) {
        this.mark(node.to, task.to, 'aun-task-done');
      }
    }
    if (!this.touched(node.from, node.to)) {
      this.ranges.push(
        Decoration.replace({ widget: new CheckboxWidget(checked) }).range(node.from, node.to),
      );
    }
  }

  /**
   * Adds a block widget for a construct that is shown rendered. A construct
   * that fills whole lines is replaced while the cursor is elsewhere; one
   * that shares its lines with other markup (inside a list or a quote) or
   * that the cursor is in keeps its source and gets the widget below it.
   */
  private block(
    node: SyntaxNodeRef,
    widget: RenderedWidget | TableWidget,
    sourceClass: string,
  ): void {
    const { doc } = this.state;
    const firstLine = doc.lineAt(node.from);
    const lastLine = doc.lineAt(node.to);
    const wholeLines =
      firstLine.text.slice(0, node.from - firstLine.from).trim() === '' && lastLine.to === node.to;
    if (wholeLines && !this.touched(firstLine.from, lastLine.to)) {
      this.ranges.push(
        Decoration.replace({ widget, block: true }).range(firstLine.from, lastLine.to),
      );
      return;
    }
    this.eachLine(node.from, node.to, (lineStart) => {
      this.lineClass(lineStart, sourceClass);
    });
    this.ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(lastLine.to));
  }

  private renderable(node: SyntaxNodeRef, renderable: Renderable): boolean {
    if (this.services.rendererFor(renderable.language) === null) {
      return node.name === 'FencedCode' ? (this.codeBlock(node), true) : false;
    }
    const widget = new RenderedWidget(renderable, this.dark, this.services);
    if (!renderable.inline) {
      this.block(node, widget, 'aun-code');
      return false;
    }
    if (this.touched(node.from, node.to) || !this.onOneLine(node.from, node.to)) {
      this.mark(node.from, node.to, 'aun-inline-code');
      this.ranges.push(Decoration.widget({ widget, side: 1 }).range(node.to));
    } else {
      this.ranges.push(Decoration.replace({ widget }).range(node.from, node.to));
    }
    return false;
  }

  private table(node: SyntaxNodeRef): boolean {
    this.block(node, new TableWidget(this.slice(node)), 'aun-table-source');
    return false;
  }

  private link(node: SyntaxNodeRef): void {
    const marks = node.node.getChildren('LinkMark');
    const [opening, closing] = marks;
    if (opening === undefined || closing === undefined) {
      return;
    }
    const address = node.node.getChild('URL');
    this.mark(opening.to, closing.from, 'aun-link', {
      'data-address': address === null ? '' : this.slice(address),
    });
    if (!this.touched(node.from, node.to)) {
      this.hide(opening.from, opening.to);
      this.hide(closing.from, node.to);
    }
  }

  private image(node: SyntaxNodeRef): void {
    const address = node.node.getChild('URL');
    if (address === null) {
      return;
    }
    const marks = node.node.getChildren('LinkMark');
    const [opening, closing] = marks;
    const alternative =
      opening === undefined || closing === undefined
        ? ''
        : this.state.doc.sliceString(opening.to, closing.from);
    const widget = new ImageWidget(this.services.imageAddress(this.slice(address)), alternative);
    if (this.touched(node.from, node.to) || !this.onOneLine(node.from, node.to)) {
      this.ranges.push(Decoration.widget({ widget, side: 1 }).range(node.to));
    } else {
      this.ranges.push(Decoration.replace({ widget }).range(node.from, node.to));
    }
  }

  private bareAddress(node: SyntaxNodeRef): void {
    const parent = node.node.parent?.name;
    if (parent === 'Link' || parent === 'Image' || parent === 'LinkReference') {
      return;
    }
    const address = this.slice(node).replace(/^<|>$/g, '');
    this.mark(node.from, node.to, 'aun-link', { 'data-address': address });
  }
}

function build(
  state: EditorState,
  focused: boolean,
  dark: boolean,
  services: PreviewServices,
): DecorationSet {
  const builder = new Builder(state, focused, dark, services);
  syntaxTree(state).iterate({
    enter: (node) => builder.enter(node),
  });
  return Decoration.set(builder.ranges, true);
}

/** The live preview extension for Markdown documents. */
export function livePreview(services: PreviewServices, dark: boolean): Extension {
  const field = StateField.define<PreviewState>({
    create(state) {
      return { focused: false, dark, decorations: build(state, false, dark, services) };
    },
    update(value, transaction) {
      let { focused, dark: isDark } = value;
      for (const effect of transaction.effects) {
        if (effect.is(setFocused)) {
          focused = effect.value;
        } else if (effect.is(setDarkTheme)) {
          isDark = effect.value;
        }
      }
      const unchanged =
        focused === value.focused &&
        isDark === value.dark &&
        !transaction.docChanged &&
        (!focused || transaction.selection === undefined) &&
        syntaxTree(transaction.state) === syntaxTree(transaction.startState);
      if (unchanged) {
        return value;
      }
      return {
        focused,
        dark: isDark,
        decorations: build(transaction.state, focused, isDark, services),
      };
    },
    provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
  });
  // The field follows the view's focus by asking the view after every
  // update. A focus change effect is not enough: when focus leaves and
  // returns within one task, the editor reports the stale value.
  const followFocus = EditorView.updateListener.of(({ view }) => {
    if (view.state.field(field).focused === view.hasFocus) {
      return;
    }
    queueMicrotask(() => {
      if (view.state.field(field, false)?.focused === !view.hasFocus) {
        view.dispatch({ effects: setFocused.of(view.hasFocus) });
      }
    });
  });
  return [field, followFocus];
}
