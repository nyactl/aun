/**
 * The live preview: the document stays the Markdown source, and this
 * extension only decorates it. Markup is hidden and replaced by its rendered
 * form except where the cursor is, so the text under the cursor is always
 * the real source. Tables, diagrams and formulas are the exception: the
 * cursor passes them as one unit, and their source shows on Enter or a
 * click and goes again on Escape or when the cursor leaves. Nothing here
 * ever changes the document.
 */
import { syntaxTree } from '@codemirror/language';
import {
  EditorSelection,
  Facet,
  Prec,
  countColumn,
  StateEffect,
  StateField,
  Transaction,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  keymap,
  type DecorationSet,
  type WidgetType,
} from '@codemirror/view';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { renderableAt, type Renderable } from './renderables';
import {
  AlertLabelWidget,
  CheckboxWidget,
  ImageWidget,
  RenderedWidget,
  SymbolWidget,
  TableWidget,
  addBlockActions,
  openBlock,
  type PreviewServices,
} from './widgets';

/** Tells the preview that the page switched between the light and the dark theme. */
export const setDarkTheme = StateEffect.define<boolean>();

const setFocused = StateEffect.define<boolean>();

const engage = StateEffect.define();

const revealMarkup = Facet.define<boolean, boolean>({
  combine: (values) => values.every((value) => value),
});

/**
 * While this extension is in the editor the preview shows no markup at all,
 * wherever the cursor is, and no block opens its source. The text can still
 * be edited.
 */
export const neverRevealMarkup: Extension = revealMarkup.of(false);

/**
 * How a module lets tables be edited where they are shown. While one is in
 * the editor, a table is its widget, and a click or Enter at a table goes
 * into its cells instead of showing its source.
 */
export interface TableEditing {
  /**
   * The widget that stands for the table with this source. `addActions`
   * puts the buttons every block has into an element of the widget.
   */
  widget(
    table: { readonly from: number; readonly source: string; readonly selected: boolean },
    addActions: (element: HTMLElement, view: EditorView) => void,
  ): WidgetType;
  /**
   * Moves the keyboard into the table that starts at the position, to its
   * first or its last cell. False if the table cannot be edited right now.
   */
  enter(view: EditorView, position: number, at: 'start' | 'end'): boolean;
}

export const tableEditing = Facet.define<TableEditing>();

/** What the preview lets others do with the block the cursor is at. */
interface BlockControl {
  selected(state: EditorState): Extent | null;
  open(view: EditorView): boolean;
  move(view: EditorView, forward: boolean): boolean;
}

const blockControl = Facet.define<BlockControl>();

/**
 * The table, diagram or formula the cursor is at while its picture stands
 * for it, which is the block that keys such as Enter act on.
 */
export function selectedBlock(state: EditorState): { from: number; to: number } | null {
  return state.facet(blockControl)[0]?.selected(state) ?? null;
}

/** Shows the source of the block the cursor is at; false if there is none or it may not show. */
export function openSelectedBlock(view: EditorView): boolean {
  return view.state.facet(blockControl)[0]?.open(view) ?? false;
}

/**
 * Moves the cursor one line down or up where a block is in the way: onto
 * the block instead of past it, and from the block to the line beyond it.
 * False where no block is involved, so the caller moves as it always does.
 */
export function moveOverBlocks(view: EditorView, forward: boolean): boolean {
  return view.state.facet(blockControl)[0]?.move(view, forward) ?? false;
}

interface PreviewState {
  /** Whether markup shows where the cursor is. */
  readonly revealing: boolean;
  readonly focused: boolean;
  /**
   * Whether a key was pressed, the document was clicked or a place in it
   * was chosen since the page opened. Before that the cursor is where the
   * editor put it, not where the reader did, so it reveals nothing.
   */
  readonly engaged: boolean;
  readonly dark: boolean;
  readonly decorations: DecorationSet;
  /**
   * The tables, diagrams and formulas that stand in the place of their
   * source. The cursor moves over each as one unit.
   */
  readonly closedBlocks: DecorationSet;
  /** The extent of the block whose source is shown, if the cursor is in one. */
  readonly open: Extent | null;
}

interface Extent {
  readonly from: number;
  readonly to: number;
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
  readonly closedBlocks: Range<Decoration>[] = [];
  open: Extent | null = null;
  private readonly hanging: Extent[] = [];
  /** The number of each footnote, by its label: the order of first reference. */
  private readonly footnoteNumbers = new Map<string, number>();
  private readonly footnoteLabels: Extent[] = [];

  constructor(
    private readonly state: EditorState,
    /** Whether markup at the cursor is shown as source at all right now. */
    private readonly revealing: boolean,
    private readonly dark: boolean,
    private readonly services: PreviewServices,
    /** Whether the block at the cursor shows its source. */
    private readonly showBlockSource: boolean,
    /** Whether the reader put the cursor where it is, so that a block there is framed. */
    private readonly selecting: boolean,
  ) {}

  /** Whether the cursor or a selection is within or next to the range. */
  private touched(from: number, to: number): boolean {
    return (
      this.revealing &&
      this.state.selection.ranges.some((range) => range.from <= to && range.to >= from)
    );
  }

  /** Whether an end of a selection lies between the two positions. */
  private endInside(from: number, to: number): boolean {
    const inside = (position: number): boolean => position > from && position < to;
    return (
      this.revealing &&
      this.state.selection.ranges.some((range) => inside(range.head) || inside(range.anchor))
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

  /**
   * Shows the markup at the start of a line the cursor is in without moving
   * the text of the line: it hangs in the margin to the left of the text.
   */
  private hang(from: number, to: number): void {
    if (to > from) {
      this.hanging.push({ from, to });
    }
  }

  /** A reference shows as the footnote's number; its label shows with the cursor there. */
  private footnoteReference(node: SyntaxNodeRef): void {
    const label = this.slice(node).slice(2, -1);
    const number = this.footnoteNumbers.get(label) ?? this.footnoteNumbers.size + 1;
    this.footnoteNumbers.set(label, number);
    if (this.touched(node.from, node.to)) {
      this.mark(node.from, node.to, 'aun-footnote-reference');
    } else {
      this.ranges.push(
        Decoration.replace({
          widget: new SymbolWidget('aun-footnote-reference', String(number), true),
        }).range(node.from, node.to),
      );
    }
  }

  /**
   * Adds what is only known once the whole document was seen: the numbers
   * in front of footnote texts, which may stand before their reference, and
   * the hanging marks, where markup that follows other markup directly
   * hangs as one piece.
   */
  finish(): void {
    for (const label of this.footnoteLabels) {
      const number = this.footnoteNumbers.get(
        this.state.doc.sliceString(label.from + 2, label.to - 2),
      );
      if (number !== undefined && !this.lineTouched(label.from)) {
        this.ranges.push(
          Decoration.replace({
            widget: new SymbolWidget('aun-footnote-label', `${number}.`),
          }).range(label.from, label.to),
        );
      }
    }
    this.hanging.sort((a, b) => a.from - b.from);
    let piece: { from: number; to: number } | null = null;
    const add = (extent: Extent): void => {
      this.ranges.push(
        Decoration.mark({
          class: 'aun-hanging-mark',
          attributes: { style: `--characters: ${extent.to - extent.from}` },
        }).range(extent.from, extent.to),
      );
    };
    for (const extent of this.hanging) {
      if (piece !== null && extent.from <= piece.to) {
        piece.to = Math.max(piece.to, extent.to);
        continue;
      }
      if (piece !== null) {
        add(piece);
      }
      piece = { ...extent };
    }
    if (piece !== null) {
      add(piece);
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
      case 'QuoteMark': {
        const end = Math.min(node.to + 1, this.afterSpaces(node.to));
        if (this.lineTouched(node.from)) {
          this.hang(node.from, end);
        } else {
          this.hide(node.from, end);
        }
        return false;
      }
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
        this.footnoteReference(node);
        return false;
      case 'FootnoteDefinition':
        this.lineClass(node.from, 'aun-footnote-definition');
        return true;
      case 'FootnoteLabel':
        this.mark(node.from, node.to, 'aun-footnote-label');
        this.footnoteLabels.push({ from: node.from, to: node.to });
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
    if (node.name.startsWith('Setext')) {
      return;
    }
    const marks = node.node.getChildren('HeaderMark');
    const [opening, closing] = marks;
    if (this.lineTouched(node.from)) {
      if (opening !== undefined) {
        this.hang(opening.from, this.afterSpaces(opening.to));
      }
      return;
    }
    if (opening !== undefined) {
      this.hide(opening.from, this.afterSpaces(opening.to));
    }
    if (closing !== undefined) {
      this.hide(closing.from, closing.to);
    }
  }

  /**
   * Styles the lines of a code block. The fences of a block that fills
   * whole lines are invisible while the cursor is outside it. Their lines
   * stay, so that nothing moves when the cursor comes: a click into the code
   * lands on the line it aimed at. Every line says how many columns the
   * longest one has, so the style sheet can let the block grow into the
   * room beside the text instead of wrapping.
   */
  private codeBlock(node: SyntaxNodeRef): void {
    const { doc } = this.state;
    const first = doc.lineAt(node.from);
    const last = doc.lineAt(node.to);
    const closing = node.node.getChildren('CodeMark')[1];
    const fencesHidden =
      node.name === 'FencedCode' &&
      first.text.slice(0, node.from - first.from).trim() === '' &&
      closing !== undefined &&
      closing.from >= last.from &&
      !this.touched(first.from, last.to);
    let columns = 0;
    for (let number = first.number; number <= last.number; number++) {
      columns = Math.max(columns, countColumn(doc.line(number).text, this.state.tabSize));
    }
    for (let number = first.number; number <= last.number; number++) {
      this.ranges.push(
        Decoration.line({
          class: `aun-code${number === first.number ? ' aun-code-first' : ''}${number === last.number ? ' aun-code-last' : ''}`,
          attributes: { style: `--code-columns: ${columns}` },
        }).range(doc.line(number).from),
      );
    }
    if (fencesHidden) {
      this.mark(first.from, first.to, 'aun-code-fence-hidden');
      this.mark(last.from, last.to, 'aun-code-fence-hidden');
    }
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
          widget: new AlertLabelWidget(kind, alertTitles[kind] ?? kind),
        }).range(firstLine.from + marker, firstLine.to),
      );
    }
  }

  private listMark(node: SyntaxNodeRef): void {
    const item = node.node.parent;
    const ordered = item?.parent?.name === 'OrderedList';
    const task = item?.getChild('Task') ?? null;
    const touched = this.lineTouched(node.from);
    if (task !== null && !ordered) {
      // The box stands for the mark and the marker; with the cursor in the
      // line both hang in the margin and the box stays where it is.
      if (touched) {
        this.hang(node.from, this.afterSpaces(node.to));
      } else {
        this.hide(node.from, this.afterSpaces(node.to));
      }
      return;
    }
    this.mark(
      node.from,
      node.to,
      ordered ? 'aun-list-mark' : 'aun-list-mark aun-list-mark-unordered',
    );
    if (!ordered && !touched) {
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
    const box = new CheckboxWidget(checked);
    // After a number there is no margin to hang in: the number stays in the line.
    const numbered = node.node.parent?.parent?.parent?.name === 'OrderedList';
    if (numbered ? this.touched(node.from, node.to) : this.lineTouched(node.from)) {
      if (!numbered) {
        this.hang(node.from, node.to);
        this.ranges.push(Decoration.widget({ widget: box, side: 1 }).range(node.to));
      }
    } else {
      this.ranges.push(Decoration.replace({ widget: box }).range(node.from, node.to));
    }
  }

  /**
   * Adds a block widget for a construct that is shown rendered. A construct
   * that fills whole lines stands in the place of its source, also while the
   * cursor is at it, until the source is asked for. One that shares its
   * lines with other markup (inside a list or a quote) or whose source was
   * asked for keeps the source and gets the widget below it.
   */
  private block(
    node: SyntaxNodeRef,
    widget: (selected: boolean) => WidgetType,
    sourceClass: string,
  ): void {
    const { doc } = this.state;
    const firstLine = doc.lineAt(node.from);
    const lastLine = doc.lineAt(node.to);
    const wholeLines =
      firstLine.text.slice(0, node.from - firstLine.from).trim() === '' && lastLine.to === node.to;
    const touched = this.touched(firstLine.from, lastLine.to);
    // A cursor that got into the block some other way is in its source too.
    const showSource =
      touched && (this.showBlockSource || this.endInside(firstLine.from, lastLine.to));
    if (wholeLines && !showSource) {
      // The frame shows also where no markup is revealed, as in reading mode.
      const selected =
        this.selecting &&
        this.state.selection.ranges.some(
          (range) => range.from <= lastLine.to && range.to >= firstLine.from,
        );
      const closed = Decoration.replace({ widget: widget(selected), block: true }).range(
        firstLine.from,
        lastLine.to,
      );
      this.ranges.push(closed);
      this.closedBlocks.push(closed);
      return;
    }
    if (wholeLines) {
      this.open = { from: firstLine.from, to: lastLine.to };
    }
    this.eachLine(node.from, node.to, (lineStart) => {
      this.lineClass(lineStart, sourceClass);
    });
    this.ranges.push(
      Decoration.widget({ widget: widget(false), block: true, side: 1 }).range(lastLine.to),
    );
  }

  private renderable(node: SyntaxNodeRef, renderable: Renderable): boolean {
    if (this.services.rendererFor(renderable.language) === null) {
      return node.name === 'FencedCode' ? (this.codeBlock(node), true) : false;
    }
    if (!renderable.inline) {
      this.block(
        node,
        (selected) => new RenderedWidget(renderable, this.dark, this.services, selected),
        'aun-code',
      );
      return false;
    }
    const widget = new RenderedWidget(renderable, this.dark, this.services);
    if (this.touched(node.from, node.to) || !this.onOneLine(node.from, node.to)) {
      this.mark(node.from, node.to, 'aun-inline-code');
      this.ranges.push(Decoration.widget({ widget, side: 1 }).range(node.to));
    } else {
      this.ranges.push(Decoration.replace({ widget }).range(node.from, node.to));
    }
    return false;
  }

  private table(node: SyntaxNodeRef): boolean {
    const source = this.slice(node);
    const editing = this.state.facet(tableEditing)[0];
    const { from } = node;
    const { services } = this;
    this.block(
      node,
      (selected) =>
        editing === undefined
          ? new TableWidget(source, services, selected)
          : editing.widget({ from, source, selected }, (element, view) => {
              addBlockActions(element, view, services);
            }),
      'aun-table-source',
    );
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
    const source = this.slice(address);
    const widget = new ImageWidget(source, this.services.imageAddress(source), alternative);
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
  revealing: boolean,
  dark: boolean,
  services: PreviewServices,
  showBlockSource: boolean,
  selecting: boolean,
): Pick<PreviewState, 'decorations' | 'closedBlocks' | 'open'> {
  const builder = new Builder(state, revealing, dark, services, showBlockSource, selecting);
  syntaxTree(state).iterate({
    enter: (node) => builder.enter(node),
  });
  builder.finish();
  return {
    decorations: Decoration.set(builder.ranges, true),
    closedBlocks: Decoration.set(builder.closedBlocks, true),
    open: builder.open,
  };
}

/** The closed block the position is at the start or the end of, if any. */
function closedBlockAt(blocks: DecorationSet, position: number): Extent | null {
  let found: Extent | null = null;
  blocks.between(position, position, (from, to) => {
    if (from === position || to === position) {
      found = { from, to };
    }
  });
  return found;
}

/** The live preview extension for Markdown documents. */
export function livePreview(services: PreviewServices, dark: boolean): Extension {
  const field = StateField.define<PreviewState>({
    create(state) {
      return {
        revealing: false,
        focused: false,
        engaged: false,
        dark,
        ...build(state, false, dark, services, false, false),
      };
    },
    update(value, transaction) {
      let { focused, engaged, dark: isDark } = value;
      const byUser = transaction.annotation(Transaction.userEvent) !== undefined;
      engaged ||= byUser;
      // An edit at a block goes into its source, which has to show then.
      const allowed = transaction.state.facet(revealMarkup);
      let showBlockSource = value.open !== null || (byUser && transaction.docChanged);
      for (const effect of transaction.effects) {
        if (effect.is(openBlock)) {
          showBlockSource = effect.value;
          // Whoever asks for a source is at the document, also when the
          // focus only arrives there within the same task.
          focused ||= effect.value;
        } else if (effect.is(setFocused)) {
          focused = effect.value;
        } else if (effect.is(engage)) {
          engaged = true;
        } else if (effect.is(setDarkTheme)) {
          isDark = effect.value;
        }
      }
      showBlockSource &&= allowed;
      const selecting = focused && engaged;
      const revealing = selecting && allowed;
      const unchanged =
        revealing === value.revealing &&
        selecting === (value.focused && value.engaged) &&
        showBlockSource === (value.open !== null) &&
        isDark === value.dark &&
        !transaction.docChanged &&
        (!selecting || transaction.selection === undefined) &&
        transaction.state.facet(tableEditing) === transaction.startState.facet(tableEditing) &&
        syntaxTree(transaction.state) === syntaxTree(transaction.startState);
      if (unchanged) {
        return focused === value.focused && engaged === value.engaged
          ? value
          : { ...value, focused, engaged };
      }
      return {
        revealing,
        focused,
        engaged,
        dark: isDark,
        ...build(transaction.state, revealing, isDark, services, showBlockSource, selecting),
      };
    },
    provide: (self) => [
      EditorView.decorations.from(self, (value) => value.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(self).closedBlocks),
    ],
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
  const engageOnce = (view: EditorView): void => {
    if (!view.state.field(field).engaged) {
      view.dispatch({ effects: engage.of(null) });
    }
  };
  const followEngagement = EditorView.domEventObservers({
    keydown(event, view) {
      // A modifier on its own is the start of a shortcut, not of an edit.
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
        engageOnce(view);
      }
    },
    mousedown(_event, view) {
      engageOnce(view);
    },
  });

  /** The closed block the cursor is at, which is what the block keys act on. */
  const blockAt = (state: EditorState): Extent | null => {
    const value = state.field(field);
    const { main } = state.selection;
    return value.focused && value.engaged && main.empty
      ? closedBlockAt(value.closedBlocks, main.head)
      : null;
  };
  const blockAtCursor = (view: EditorView): Extent | null => blockAt(view.state);
  const showSource = (view: EditorView, cursor: number): boolean => {
    view.dispatch({
      selection: { anchor: cursor },
      effects: openBlock.of(true),
      scrollIntoView: true,
      userEvent: 'select',
    });
    return true;
  };
  /** Moves the cursor from a block to what is before or after it, never into it. */
  const leave = (view: EditorView, forward: boolean, vertically: boolean): boolean => {
    const block = blockAtCursor(view);
    if (block === null) {
      return false;
    }
    const { doc } = view.state;
    const edge = EditorSelection.cursor(forward ? block.to : block.from);
    const target = vertically
      ? view.moveVertically(edge, forward)
      : EditorSelection.cursor(
          forward ? Math.min(block.to + 1, doc.length) : Math.max(block.from - 1, 0),
        );
    view.dispatch({ selection: target, scrollIntoView: true, userEvent: 'select' });
    return true;
  };
  /**
   * The editor's own vertical movement goes from the line before a block
   * straight to the line after it. This stops at the block instead, so that
   * it can be opened from the keyboard.
   */
  const moveVertically = (view: EditorView, forward: boolean): boolean => {
    if (leave(view, forward, true)) {
      return true;
    }
    const value = view.state.field(field);
    const { main } = view.state.selection;
    if (!(value.focused && value.engaged) || !main.empty) {
      return false;
    }
    let target = view.moveVertically(main, forward).head;
    if (target === main.head) {
      target = forward ? view.state.doc.length : 0;
    }
    let block = null as Extent | null;
    value.closedBlocks.between(
      Math.min(main.head, target),
      Math.max(main.head, target),
      (from, to) => {
        if (forward ? from > main.head && block === null : to < main.head) {
          block = { from, to };
        }
      },
    );
    if (block === null) {
      return false;
    }
    view.dispatch({
      selection: { anchor: forward ? block.from : block.to },
      scrollIntoView: true,
      userEvent: 'select',
    });
    return true;
  };
  const enterTable = (view: EditorView, block: Extent, at: 'start' | 'end'): boolean =>
    view.state.facet(tableEditing)[0]?.enter(view, block.from, at) ?? false;
  const openAtCursor = (view: EditorView): boolean => {
    const block = blockAtCursor(view);
    if (block === null) {
      return false;
    }
    if (enterTable(view, block, 'start')) {
      return true;
    }
    // In a fenced block the cursor goes to the first line of the content.
    const first = view.state.doc.lineAt(block.from);
    const fenced = /^\s*(?:`{3,}|~{3,}|\$\$\s*$)/.test(first.text);
    return showSource(view, fenced ? Math.min(first.to + 1, block.to) : block.from);
  };
  const control = blockControl.of({
    selected: blockAt,
    open: (view) => view.state.facet(revealMarkup) && openAtCursor(view),
    move: moveVertically,
  });
  const blockKeys = Prec.high(
    keymap.of([
      { key: 'Enter', run: openAtCursor },
      {
        // Deleting at a block would take all of it away at once, unseen.
        key: 'Backspace',
        run(view) {
          const block = blockAtCursor(view);
          return block?.to === view.state.selection.main.head
            ? enterTable(view, block, 'end') || showSource(view, block.to)
            : false;
        },
      },
      {
        key: 'Delete',
        run(view) {
          const block = blockAtCursor(view);
          return block?.from === view.state.selection.main.head
            ? enterTable(view, block, 'start') || showSource(view, block.from)
            : false;
        },
      },
      {
        key: 'Escape',
        run(view) {
          const { open } = view.state.field(field);
          if (open === null) {
            return false;
          }
          view.dispatch({
            selection: { anchor: open.to },
            effects: openBlock.of(false),
            scrollIntoView: true,
            userEvent: 'select',
          });
          return true;
        },
      },
      { key: 'ArrowDown', run: (view) => moveVertically(view, true) },
      { key: 'ArrowUp', run: (view) => moveVertically(view, false) },
      { key: 'ArrowRight', run: (view) => leave(view, true, false) },
      { key: 'ArrowLeft', run: (view) => leave(view, false, false) },
    ]),
  );
  return [field, followFocus, followEngagement, blockKeys, control];
}
