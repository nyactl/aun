import { syntaxTree } from '@codemirror/language';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import { formatShortcut, shortcutMatches } from '../../core/commands';
import { renderTable, renderTableCell } from '../../core/markdown/inline-renderer';
import {
  tableEditing as tableEditingFacet,
  type TableEditing,
} from '../../core/markdown/live-preview';
import { modalKeys } from '../../core/markdown/navigation';
import { openBlock } from '../../core/markdown/widgets';
import type { ModuleContext, ModuleFactory } from '../../core/modules/module';
import { cellsFromText } from './clipboard';
import manifest from './manifest';
import {
  alignColumn,
  cellSource,
  cellText,
  deleteColumn,
  deleteRow,
  newTable,
  fillCells,
  formatTable,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  parseTable,
  setCell,
  sortByColumn,
  type Alignment,
  type Changed,
  type Table,
} from './table';
import './table-editing.css';

const editableClass = 'aun-table-editable';
const editingClass = 'aun-table-cell-editing';
const selectedClass = 'aun-table-cell-selected';

type AddActions = (element: HTMLElement, view: EditorView) => void;

/** The cell the keyboard is in. */
interface ActiveCell {
  readonly wrapper: HTMLElement;
  readonly row: number;
  readonly column: number;
  /** Whether the cell is typed in, or only stood on as in the normal mode of Vim. */
  readonly editing: boolean;
}

/** A change of the table the keyboard is in, or the reason why there is none. */
type Operation = (table: Table, row: number, column: number) => Changed | string;

/** An entry of a menu: a label and the command it runs, or null for a dividing line. */
type MenuItem = readonly [label: string, command: string] | null;

const rowItems: readonly MenuItem[] = [
  ['Insert row above', 'table-editing.insert-row-above'],
  ['Insert row below', 'table-editing.insert-row-below'],
  ['Move row up', 'table-editing.move-row-up'],
  ['Move row down', 'table-editing.move-row-down'],
  ['Delete row', 'table-editing.delete-row'],
];

const columnItems: readonly MenuItem[] = [
  ['Insert column left', 'table-editing.insert-column-left'],
  ['Insert column right', 'table-editing.insert-column-right'],
  ['Move column left', 'table-editing.move-column-left'],
  ['Move column right', 'table-editing.move-column-right'],
  null,
  ['Align left', 'table-editing.align-left'],
  ['Centre', 'table-editing.align-centre'],
  ['Align right', 'table-editing.align-right'],
  ['Sort by this column', 'table-editing.sort'],
  null,
  ['Delete column', 'table-editing.delete-column'],
];

/** The positions of the tables whose width was switched away from the default. */
const toggleWidth = StateEffect.define<number>();
const toggledWidths = StateField.define<readonly number[]>({
  create: () => [],
  update(value, transaction) {
    let positions = value;
    if (transaction.docChanged && value.length > 0) {
      positions = value.map((position) => transaction.changes.mapPos(position, -1));
    }
    for (const effect of transaction.effects) {
      if (effect.is(toggleWidth)) {
        positions = positions.includes(effect.value)
          ? positions.filter((position) => position !== effect.value)
          : [...positions, effect.value];
      }
    }
    return positions.length === value.length &&
      positions.every((position, index) => position === value[index])
      ? value
      : positions;
  },
});

function tableRange(state: EditorState, position: number): { from: number; to: number } | null {
  for (
    let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(
      state,
    ).resolveInner(position, 1);
    node !== null;
    node = node.parent
  ) {
    if (node.name === 'Table') {
      return { from: node.from, to: node.to };
    }
  }
  return null;
}

function button(label: string, title: string, run: (button: HTMLButtonElement) => void) {
  const created = document.createElement('button');
  created.type = 'button';
  created.className = 'aun-block-action';
  created.textContent = label;
  created.title = title;
  // The click must not take the keyboard out of the cell.
  created.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  created.addEventListener('click', () => {
    run(created);
  });
  return created;
}

function showCell(cell: HTMLTableCellElement, source: string): void {
  cell.dataset.source = source;
  cell.replaceChildren(renderTableCell(source));
}

function alignCell(cell: HTMLTableCellElement, alignment: Alignment | undefined): void {
  cell.style.textAlign =
    alignment === undefined || alignment === 'none'
      ? ''
      : alignment === 'centre'
        ? 'center'
        : alignment;
}

function setField(field: HTMLTextAreaElement, text: string): void {
  field.value = text;
  if (field.parentElement !== null) {
    field.parentElement.dataset.value = text;
  }
}

class EditableTable extends WidgetType {
  constructor(
    private readonly tables: Tables,
    readonly source: string,
    readonly selected: boolean,
    readonly expanded: boolean,
    readonly addActions: AddActions,
  ) {
    super();
  }

  override eq(other: EditableTable): boolean {
    return (
      this.source === other.source &&
      this.selected === other.selected &&
      this.expanded === other.expanded
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    return this.tables.create(this, view);
  }

  override updateDOM(element: HTMLElement): boolean {
    return this.tables.update(element, this);
  }

  override destroy(element: HTMLElement): void {
    this.tables.destroyed(element);
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

/** Everything the tables of the document share: the cell the keyboard is in, and what changes them. */
class Tables {
  active: ActiveCell | null = null;
  /** Where the keyboard goes once the table shows a change of its rows and columns. */
  private pending: { readonly row: number; readonly column: number } | null = null;
  private closeMenu: (() => void) | null = null;

  constructor(private readonly context: ModuleContext) {}

  private get view(): EditorView {
    return this.context.editor.view;
  }

  private get modal(): boolean {
    return this.view.state.facet(modalKeys);
  }

  create(widget: EditableTable, view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'aun-table';
    const scroller = document.createElement('div');
    scroller.className = 'aun-table-scroller';
    const table = parseTable(widget.source);
    if (table === null) {
      scroller.append(renderTable(widget.source));
      wrapper.append(scroller);
      wrapper.addEventListener('mousedown', (event) => {
        if (!(event.target instanceof Element) || event.target.closest('a, button') === null) {
          event.preventDefault();
          this.showSource(wrapper);
        }
      });
      widget.addActions(wrapper, view);
      return wrapper;
    }
    wrapper.classList.add(editableClass);
    wrapper.dataset.commandsWithin = 'table';
    scroller.append(document.createElement('table'));
    const toolbar = this.toolbar(wrapper);
    const frame = document.createElement('div');
    frame.className = 'aun-table-frame';
    frame.append(toolbar, scroller);
    wrapper.append(frame);
    // The buttons every block has stand with the table's own, above it, where they cover no cell.
    widget.addActions(wrapper, view);
    const actions = wrapper.querySelector(':scope > .aun-block-actions');
    if (actions !== null) {
      toolbar.append(...actions.children);
      actions.remove();
    }
    this.fill(wrapper, table);
    this.mark(wrapper, widget);
    this.listen(wrapper);
    return wrapper;
  }

  /** Shows the widget's table in an element that showed another state of it. */
  update(wrapper: HTMLElement, widget: EditableTable): boolean {
    const table = wrapper.classList.contains(editableClass) ? parseTable(widget.source) : null;
    const element = wrapper.querySelector('table');
    if (table === null || element === null) {
      return false;
    }
    this.mark(wrapper, widget);
    const mine = this.active?.wrapper === wrapper;
    const sameShape =
      element.rows.length === table.rows.length &&
      element.rows[0]?.cells.length === table.alignments.length;
    if (sameShape) {
      table.rows.forEach((cells, row) => {
        cells.forEach((source, column) => {
          const cell = element.rows[row]?.cells[column];
          if (cell === undefined) {
            return;
          }
          alignCell(cell, table.alignments[column]);
          const field = cell.querySelector('textarea');
          if (field === null) {
            if (cell.dataset.source !== source) {
              showCell(cell, source);
            }
          } else {
            cell.dataset.source = source;
            // The text came from elsewhere, as after an undo.
            if (cellSource(field.value) !== source) {
              setField(field, cellText(source));
            }
          }
        });
      });
    } else {
      const focused = wrapper.contains(document.activeElement);
      this.fill(wrapper, table);
      if (mine && this.pending === null && this.active !== null) {
        const { row, column } = this.active;
        if (focused) {
          this.pending = {
            row: Math.min(row, table.rows.length - 1),
            column: Math.min(column, table.alignments.length - 1),
          };
        } else {
          this.active = null;
        }
      }
    }
    if (mine && this.pending !== null) {
      // Moving the focus has to wait until the editor is done with its update.
      queueMicrotask(() => {
        this.settle(wrapper);
      });
    }
    return true;
  }

  destroyed(wrapper: HTMLElement): void {
    if (this.active?.wrapper === wrapper) {
      this.active = null;
    }
  }

  /** Called after every update of the editor: the cell is left when the cursor went elsewhere. */
  followSelection(): void {
    const { active } = this;
    if (active === null) {
      return;
    }
    if (!active.wrapper.isConnected) {
      this.active = null;
    } else if (this.view.state.selection.main.head !== this.view.posAtDOM(active.wrapper)) {
      this.release();
    }
  }

  /** Moves the keyboard into the table that starts at the position. */
  enter(position: number, at: 'start' | 'end', caret: 'end' | 'all' = 'end'): boolean {
    const wrapper = this.wrapperAt(position);
    const element = wrapper?.querySelector('table');
    if (
      wrapper === null ||
      element === null ||
      element === undefined ||
      !wrapper.classList.contains(editableClass) ||
      this.view.state.readOnly
    ) {
      return false;
    }
    const row = at === 'start' ? 0 : element.rows.length - 1;
    const column = at === 'start' ? 0 : (element.rows[row]?.cells.length ?? 1) - 1;
    this.place(wrapper, row, column, !this.modal, caret);
    return true;
  }

  commands(): Record<string, () => void> {
    const change = (operation: Operation) => (): void => {
      this.change(operation);
    };
    const align = (alignment: Alignment): (() => void) =>
      change((table, row, column) => ({
        table: alignColumn(table, column, alignment),
        row,
        column,
      }));
    return {
      'table-editing.insert-table': () => {
        this.askForTable();
      },
      'table-editing.show-source': () => {
        const wrapper = this.target();
        if (wrapper !== null) {
          this.showSource(wrapper);
        }
      },
      'table-editing.toggle-width': () => {
        const wrapper = this.target();
        if (wrapper !== null) {
          this.view.dispatch({ effects: toggleWidth.of(this.view.posAtDOM(wrapper)) });
        }
      },
      'table-editing.insert-row-above': change((table, row, column) =>
        insertRow(table, row, column),
      ),
      'table-editing.insert-row-below': change((table, row, column) =>
        insertRow(table, row + 1, column),
      ),
      'table-editing.move-row-up': change(
        (table, row, column) => moveRow(table, row, column, -1) ?? 'The row cannot go further up.',
      ),
      'table-editing.move-row-down': change(
        (table, row, column) => moveRow(table, row, column, 1) ?? 'The row cannot go further down.',
      ),
      'table-editing.delete-row': change(
        (table, row, column) =>
          deleteRow(table, row, column) ?? 'A table cannot be without its header row.',
      ),
      'table-editing.insert-column-left': change((table, row, column) =>
        insertColumn(table, column, row),
      ),
      'table-editing.insert-column-right': change((table, row, column) =>
        insertColumn(table, column + 1, row),
      ),
      'table-editing.move-column-left': change(
        (table, row, column) =>
          moveColumn(table, row, column, -1) ?? 'The column cannot go further left.',
      ),
      'table-editing.move-column-right': change(
        (table, row, column) =>
          moveColumn(table, row, column, 1) ?? 'The column cannot go further right.',
      ),
      'table-editing.delete-column': change(
        (table, row, column) =>
          deleteColumn(table, row, column) ?? 'A table cannot be without a column.',
      ),
      'table-editing.align-left': align('left'),
      'table-editing.align-centre': align('centre'),
      'table-editing.align-right': align('right'),
      'table-editing.sort': change(sortByColumn),
    };
  }

  private wrapperAt(position: number): HTMLElement | null {
    for (const wrapper of this.view.contentDOM.querySelectorAll<HTMLElement>('.aun-table')) {
      if (this.view.posAtDOM(wrapper) === position) {
        return wrapper;
      }
    }
    return null;
  }

  /** The table a command is about: the one the keyboard is in, or the one the cursor is at. */
  private target(): HTMLElement | null {
    const wrapper =
      this.active?.wrapper.isConnected === true
        ? this.active.wrapper
        : this.wrapperAt(this.view.state.selection.main.head);
    if (wrapper === null) {
      this.context.shell.notify('information', 'The cursor is not at a table.');
    }
    return wrapper;
  }

  private toolbar(wrapper: HTMLElement): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'aun-table-toolbar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Table');
    const menu = (items: readonly MenuItem[]) => (opener: HTMLButtonElement) => {
      if (this.active?.wrapper !== wrapper) {
        this.place(wrapper, 0, 0, !this.modal);
      }
      const box = opener.getBoundingClientRect();
      this.openMenu(items, box.left, box.bottom + 4);
    };
    const rows = button('Row', 'Insert, move or delete the row of the cursor', menu(rowItems));
    const columns = button(
      'Column',
      'Insert, move, align, sort by or delete the column of the cursor',
      menu(columnItems),
    );
    const source = button('Source', 'Show the source of the table', () => {
      this.showSource(wrapper);
    });
    for (const changing of [rows, columns, source]) {
      changing.dataset.changes = 'true';
    }
    const width = button('', '', () => {
      this.view.dispatch({ effects: toggleWidth.of(this.view.posAtDOM(wrapper)) });
    });
    width.dataset.role = 'table-width';
    bar.append(rows, columns, width, source);
    return bar;
  }

  private mark(wrapper: HTMLElement, widget: EditableTable): void {
    wrapper.classList.toggle('aun-block-selected', widget.selected);
    wrapper.classList.toggle('aun-table-expanded', widget.expanded);
    wrapper.classList.toggle('aun-table-read-only', this.view.state.readOnly);
    const width = wrapper.querySelector<HTMLElement>('[data-role="table-width"]');
    if (width !== null) {
      width.textContent = widget.expanded ? 'Fit' : 'Expand';
      width.title = widget.expanded
        ? 'Keep the table as wide as the text'
        : 'Let the table use the width of the window';
    }
  }

  private fill(wrapper: HTMLElement, table: Table): void {
    const element = wrapper.querySelector('table');
    if (element === null) {
      return;
    }
    const head = document.createElement('thead');
    const body = document.createElement('tbody');
    table.rows.forEach((cells, row) => {
      const line = document.createElement('tr');
      cells.forEach((source, column) => {
        const cell = document.createElement(row === 0 ? 'th' : 'td');
        alignCell(cell, table.alignments[column]);
        showCell(cell, source);
        line.append(cell);
      });
      (row === 0 ? head : body).append(line);
    });
    element.replaceChildren(head, body);
  }

  private cellAt(wrapper: HTMLElement, row: number, column: number): HTMLTableCellElement | null {
    return wrapper.querySelector('table')?.rows[row]?.cells[column] ?? null;
  }

  private located(wrapper: HTMLElement): { from: number; to: number; table: Table } | null {
    const range = tableRange(this.view.state, this.view.posAtDOM(wrapper));
    const table =
      range === null ? null : parseTable(this.view.state.sliceDoc(range.from, range.to));
    return range === null || table === null ? null : { ...range, table };
  }

  /** Writes the table into the document; false if that changes nothing. */
  private write(wrapper: HTMLElement, table: Table, userEvent: string): boolean {
    const range = tableRange(this.view.state, this.view.posAtDOM(wrapper));
    if (range === null) {
      return false;
    }
    const before = this.view.state.sliceDoc(range.from, range.to);
    const after = formatTable(table);
    if (before === after) {
      return false;
    }
    // Only what differs is replaced, so that an attached editor gets a small patch.
    const shorter = Math.min(before.length, after.length);
    let same = 0;
    while (same < shorter && before[same] === after[same]) {
      same += 1;
    }
    let sameAtEnd = 0;
    while (
      sameAtEnd < shorter - same &&
      before[before.length - 1 - sameAtEnd] === after[after.length - 1 - sameAtEnd]
    ) {
      sameAtEnd += 1;
    }
    this.view.dispatch({
      changes: {
        from: range.from + same,
        to: range.to - sameAtEnd,
        insert: after.slice(same, after.length - sameAtEnd),
      },
      selection: { anchor: range.from },
      userEvent,
    });
    return true;
  }

  private change(operation: Operation): void {
    const { active } = this;
    const found = active?.wrapper.isConnected === true ? this.located(active.wrapper) : null;
    if (active === null || found === null || this.view.state.readOnly) {
      this.context.shell.notify('information', 'Put the cursor into a cell of a table first.');
      return;
    }
    const changed = operation(found.table, active.row, active.column);
    if (typeof changed === 'string') {
      this.context.shell.notify('information', changed);
      return;
    }
    this.pending = { row: changed.row, column: changed.column };
    if (!this.write(active.wrapper, changed.table, 'input')) {
      this.settle(active.wrapper);
    }
  }

  /** Puts the keyboard where the last change of the table wants it. */
  private settle(wrapper: HTMLElement): void {
    const { pending, active } = this;
    this.pending = null;
    if (pending !== null && wrapper.isConnected) {
      this.place(wrapper, pending.row, pending.column, active?.editing ?? !this.modal);
    }
  }

  /** Shows the cell the keyboard was in the way the other cells are shown. */
  private release(): void {
    const { active } = this;
    this.active = null;
    const cell = active === null ? null : this.cellAt(active.wrapper, active.row, active.column);
    if (cell !== null) {
      cell.classList.remove(editingClass, selectedClass);
      cell.removeAttribute('tabindex');
      showCell(cell, cell.dataset.source ?? '');
    }
  }

  private place(
    wrapper: HTMLElement,
    row: number,
    column: number,
    editing: boolean,
    caret: 'start' | 'end' | 'all' = 'end',
  ): void {
    this.release();
    const cell = this.cellAt(wrapper, row, column);
    if (cell === null) {
      return;
    }
    this.active = { wrapper, row, column, editing };
    const position = this.view.posAtDOM(wrapper);
    const { main } = this.view.state.selection;
    if (main.head !== position || !main.empty) {
      this.view.dispatch({ selection: { anchor: position }, userEvent: 'select' });
    }
    if (editing) {
      const field = document.createElement('textarea');
      field.className = 'aun-table-field';
      field.rows = 1;
      field.setAttribute('aria-label', `Row ${row + 1}, column ${column + 1}`);
      const holder = document.createElement('div');
      holder.className = 'aun-table-field-holder';
      holder.append(field);
      setField(field, cellText(cell.dataset.source ?? ''));
      cell.classList.add(editingClass);
      cell.replaceChildren(holder);
      field.focus();
      const end = caret === 'start' ? 0 : field.value.length;
      field.setSelectionRange(caret === 'all' ? 0 : end, end);
    } else {
      cell.classList.add(selectedClass);
      cell.tabIndex = -1;
      cell.focus();
    }
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Gives the keyboard back to the document, with the cursor at the table. */
  private leave(): void {
    this.release();
    this.view.focus();
  }

  /** Gives the keyboard back to the document, with the cursor on the line after the table. */
  private leaveBelow(wrapper: HTMLElement): void {
    const range = tableRange(this.view.state, this.view.posAtDOM(wrapper));
    this.release();
    this.view.focus();
    if (range !== null) {
      this.view.dispatch({
        selection: { anchor: Math.min(range.to + 1, this.view.state.doc.length) },
        scrollIntoView: true,
        userEvent: 'select',
      });
    }
  }

  private showSource(wrapper: HTMLElement): void {
    this.release();
    this.view.focus();
    this.view.dispatch({
      selection: { anchor: this.view.posAtDOM(wrapper) },
      effects: openBlock.of(true),
      userEvent: 'select',
    });
  }

  private listen(wrapper: HTMLElement): void {
    wrapper.addEventListener('mousedown', (event) => {
      const { target } = event;
      if (!(target instanceof Element) || target.closest('a, button') !== null) {
        return;
      }
      const cell = target.closest('th, td');
      if (cell?.classList.contains(editingClass) === true) {
        return;
      }
      event.preventDefault();
      if (!(cell instanceof HTMLTableCellElement) || this.view.state.readOnly) {
        this.release();
        this.view.dispatch({
          selection: { anchor: this.view.posAtDOM(wrapper) },
          userEvent: 'select.pointer',
        });
        this.view.focus();
        return;
      }
      const row = cell.parentElement instanceof HTMLTableRowElement ? cell.parentElement : null;
      this.place(wrapper, row?.rowIndex ?? 0, cell.cellIndex, !this.modal);
    });
    wrapper.addEventListener('contextmenu', (event) => {
      const cell = event.target instanceof Element ? event.target.closest('th, td') : null;
      if (!(cell instanceof HTMLTableCellElement) || this.view.state.readOnly) {
        return;
      }
      event.preventDefault();
      if (!cell.classList.contains(editingClass) && !cell.classList.contains(selectedClass)) {
        const row = cell.parentElement instanceof HTMLTableRowElement ? cell.parentElement : null;
        this.place(wrapper, row?.rowIndex ?? 0, cell.cellIndex, !this.modal);
      }
      this.openMenu([...rowItems, null, ...columnItems], event.clientX, event.clientY);
    });
    wrapper.addEventListener('input', (event) => {
      const { active } = this;
      const field = event.target;
      if (!(field instanceof HTMLTextAreaElement) || active?.wrapper !== wrapper) {
        return;
      }
      setField(field, field.value);
      const found = this.located(wrapper);
      if (found !== null) {
        this.write(
          wrapper,
          setCell(found.table, active.row, active.column, cellSource(field.value)),
          'input.type',
        );
      }
    });
    wrapper.addEventListener('paste', (event) => {
      const { active } = this;
      const cells = cellsFromText(event.clipboardData?.getData('text/plain') ?? '');
      if (cells === null || active?.wrapper !== wrapper) {
        return;
      }
      event.preventDefault();
      this.change((table, row, column) =>
        fillCells(
          table,
          row,
          column,
          cells.map((line) => line.map(cellSource)),
        ),
      );
    });
    wrapper.addEventListener('keydown', (event) => {
      const { active } = this;
      if (event.isComposing || active?.wrapper !== wrapper) {
        return;
      }
      const command = manifest.commands.find(
        (declared) => declared.within === 'table' && shortcutMatches(declared.shortcut, event),
      );
      if (command !== undefined) {
        event.preventDefault();
        void this.context.commands.run(command.identifier);
      } else if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      } else if (
        active.editing && event.target instanceof HTMLTextAreaElement
          ? this.editingKey(event, active, event.target)
          : this.standingKey(event, active)
      ) {
        event.preventDefault();
      }
    });
  }

  private size(wrapper: HTMLElement): { rows: number; columns: number } {
    const element = wrapper.querySelector('table');
    return { rows: element?.rows.length ?? 0, columns: element?.rows[0]?.cells.length ?? 0 };
  }

  /** Goes to the cell beside, above or below; false at the edge of the table. */
  private step(
    active: ActiveCell,
    rows: number,
    columns: number,
    caret?: 'start' | 'end',
  ): boolean {
    const size = this.size(active.wrapper);
    const row = active.row + rows;
    const column = active.column + columns;
    if (row < 0 || row >= size.rows || column < 0 || column >= size.columns) {
      return false;
    }
    this.place(active.wrapper, row, column, active.editing, caret);
    return true;
  }

  /** Goes to the next or the previous cell in reading order; a row is added after the last cell. */
  private tab(active: ActiveCell, forward: boolean): void {
    const size = this.size(active.wrapper);
    const index = active.row * size.columns + active.column + (forward ? 1 : -1);
    if (index < 0) {
      return;
    }
    if (index < size.rows * size.columns) {
      this.place(
        active.wrapper,
        Math.floor(index / size.columns),
        index % size.columns,
        active.editing,
      );
    } else {
      this.change((table) => insertRow(table, table.rows.length, 0));
    }
  }

  /** A key in a cell that is typed in; true if it was used. */
  private editingKey(
    event: KeyboardEvent,
    active: ActiveCell,
    field: HTMLTextAreaElement,
  ): boolean {
    const collapsed = field.selectionStart === field.selectionEnd;
    const before = field.value.slice(0, field.selectionStart);
    const after = field.value.slice(field.selectionEnd);
    switch (event.key) {
      case 'Tab':
        this.tab(active, !event.shiftKey);
        return true;
      case 'Enter':
        if (event.shiftKey) {
          return false;
        }
        if (!this.step(active, 1, 0)) {
          this.leaveBelow(active.wrapper);
        }
        return true;
      case 'Escape':
        if (this.modal) {
          this.place(active.wrapper, active.row, active.column, false);
        } else {
          this.leave();
        }
        return true;
      case 'ArrowLeft':
        return !event.shiftKey && collapsed && before === '' && this.step(active, 0, -1, 'end');
      case 'ArrowRight':
        return !event.shiftKey && collapsed && after === '' && this.step(active, 0, 1, 'start');
      case 'ArrowUp':
        if (event.shiftKey || !collapsed || before.includes('\n')) {
          return false;
        }
        if (!this.step(active, -1, 0)) {
          this.leave();
        }
        return true;
      case 'ArrowDown':
        if (event.shiftKey || !collapsed || after.includes('\n')) {
          return false;
        }
        if (!this.step(active, 1, 0)) {
          this.leave();
        }
        return true;
      default:
        return false;
    }
  }

  /** A key in a cell that is stood on, as in the normal mode of Vim; true if it was used. */
  private standingKey(event: KeyboardEvent, active: ActiveCell): boolean {
    const edit = (caret: 'start' | 'end'): void => {
      this.place(active.wrapper, active.row, active.column, true, caret);
    };
    switch (event.key) {
      case 'h':
      case 'ArrowLeft':
        this.step(active, 0, -1);
        return true;
      case 'l':
      case 'ArrowRight':
        this.step(active, 0, 1);
        return true;
      case 'j':
      case 'ArrowDown':
        if (!this.step(active, 1, 0)) {
          this.leave();
        }
        return true;
      case 'k':
      case 'ArrowUp':
        if (!this.step(active, -1, 0)) {
          this.leave();
        }
        return true;
      case 'Tab':
        this.tab(active, !event.shiftKey);
        return true;
      case 'i':
        edit('start');
        return true;
      case 'a':
      case 'Enter':
        edit('end');
        return true;
      case 'o':
      case 'O':
        this.active = { ...active, editing: true };
        this.change((table, row, column) =>
          insertRow(table, event.key === 'o' ? row + 1 : row, column),
        );
        return true;
      case 'u':
        void this.context.commands.run('document.undo');
        return true;
      case 'Escape':
        this.leave();
        return true;
      default:
        // Nothing is typed into a cell that is only stood on.
        return event.key.length === 1;
    }
  }

  private openMenu(items: readonly MenuItem[], left: number, top: number): void {
    this.closeMenu?.();
    const menu = document.createElement('div');
    menu.className = 'aun-table-menu';
    menu.setAttribute('role', 'menu');
    const before = document.activeElement;
    const close = (): void => {
      menu.remove();
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      this.closeMenu = null;
      if (before instanceof HTMLElement && before.isConnected) {
        before.focus();
      }
    };
    const outside = (event: MouseEvent): void => {
      if (!(event.target instanceof Node) || !menu.contains(event.target)) {
        close();
      }
    };
    for (const item of items) {
      if (item === null) {
        menu.append(document.createElement('hr'));
        continue;
      }
      const [label, identifier] = item;
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.setAttribute('role', 'menuitem');
      entry.dataset.command = identifier;
      entry.append(label);
      const shortcut = manifest.commands.find(
        (declared) => declared.identifier === identifier,
      )?.shortcut;
      if (shortcut !== undefined && shortcut !== '') {
        const keys = document.createElement('kbd');
        keys.textContent = formatShortcut(shortcut);
        entry.append(keys);
      }
      entry.addEventListener('click', () => {
        close();
        void this.context.commands.run(identifier);
      });
      menu.append(entry);
    }
    menu.addEventListener('keydown', (event) => {
      const entries = [...menu.querySelectorAll('button')];
      const index = entries.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        entries[(index + step + entries.length) % entries.length]?.focus();
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        close();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
    document.body.append(menu);
    // The menu stays inside the window.
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(top, window.innerHeight - box.height - 8))}px`;
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    this.closeMenu = close;
    menu.querySelector('button')?.focus();
  }

  private askForTable(): void {
    if (this.view.state.readOnly) {
      this.context.shell.notify('information', 'The document cannot be changed in reading mode.');
      return;
    }
    const overlay = this.context.shell.openOverlay({ title: 'Insert a table', size: 'dialog' });
    const form = document.createElement('form');
    form.className = 'aun-table-size';
    const number = (label: string, name: string, value: number, most: number) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.name = name;
      input.min = '1';
      input.max = String(most);
      input.value = String(value);
      input.required = true;
      const line = document.createElement('label');
      line.append(label, input);
      form.append(line);
      return input;
    };
    const rows = number('Rows, with the header', 'rows', 3, 100);
    const columns = number('Columns', 'columns', 3, 20);
    const insert = document.createElement('button');
    insert.type = 'submit';
    insert.className = 'aun-button';
    insert.textContent = 'Insert';
    form.append(insert);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      overlay.close();
      this.insertTable(rows.valueAsNumber, columns.valueAsNumber);
    });
    overlay.element.append(form);
    rows.focus();
    rows.select();
  }

  /** Puts a table with named columns below the line of the cursor, as a block of its own. */
  private insertTable(rows: number, columns: number): void {
    const { state } = this.view;
    const line = state.doc.lineAt(state.selection.main.head);
    const blank = (number: number): boolean =>
      number < 1 || number > state.doc.lines || state.doc.line(number).text.trim() === '';
    const empty = line.text.trim() === '';
    const before = empty ? (blank(line.number - 1) ? '' : '\n') : '\n\n';
    const after = blank(line.number + 1) ? '' : '\n';
    const from = line.to + before.length;
    this.view.dispatch({
      changes: {
        from: line.to,
        insert: `${before}${formatTable(newTable(rows, columns))}${after}`,
      },
      selection: { anchor: from },
      effects: openBlock.of(false),
      userEvent: 'input',
      scrollIntoView: true,
    });
    this.view.focus();
    // The table is on the page once the editor has drawn the change.
    requestAnimationFrame(() => {
      this.enter(from, 'start', 'all');
    });
  }
}

const tableEditing: ModuleFactory = (context) => {
  const tables = new Tables(context);
  const expandedByDefault = context.options.fullWidth !== false;
  const editing = (toggled: readonly number[]): TableEditing => ({
    widget: (table, addActions) =>
      new EditableTable(
        tables,
        table.source,
        table.selected,
        toggled.includes(table.from) !== expandedByDefault,
        addActions,
      ),
    enter: (_, position, at) => tables.enter(position, at),
  });
  context.editor.addExtension([
    toggledWidths,
    tableEditingFacet.compute([toggledWidths], (state) => editing(state.field(toggledWidths))),
    EditorView.updateListener.of(() => {
      tables.followSelection();
    }),
    // A change made from a cell leaves the table as it is shown; the source stays away.
    EditorState.transactionExtender.of((transaction) =>
      tables.active !== null && transaction.docChanged ? { effects: openBlock.of(false) } : null,
    ),
  ]);
  return { commands: tables.commands() };
};

export default tableEditing;
