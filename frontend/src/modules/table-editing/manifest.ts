import { defineManifest } from '../../core/modules/module';

const inTable = (identifier: string, title: string, shortcut: string) =>
  ({ identifier: `table-editing.${identifier}`, title, shortcut, within: 'table' }) as const;

export default defineManifest({
  identifier: 'table-editing',
  title: 'Table editing',
  description:
    'Lets a table be edited where it is shown: typing in its cells, and adding, moving, aligning and sorting rows and columns.',
  activation: 'table',
  documentKinds: ['markdown'],
  commands: [
    { identifier: 'table-editing.insert-table', title: 'Insert a table', shortcut: 'Alt-Shift-t' },
    {
      identifier: 'table-editing.show-source',
      title: 'Show the source of the table at the cursor',
      shortcut: 'Alt-Shift-e',
    },
    {
      identifier: 'table-editing.toggle-width',
      title: 'Let the table at the cursor use the width of the window, or fit it to the text',
      shortcut: 'Alt-Shift-w',
    },
    inTable('insert-row-above', 'Table: insert a row above', 'Alt-Shift-b'),
    inTable('insert-row-below', 'Table: insert a row below', 'Alt-Shift-Enter'),
    inTable('move-row-up', 'Table: move the row up', 'Alt-Shift-ArrowUp'),
    inTable('move-row-down', 'Table: move the row down', 'Alt-Shift-ArrowDown'),
    inTable('delete-row', 'Table: delete the row', 'Alt-Shift-Backspace'),
    inTable('insert-column-left', 'Table: insert a column to the left', 'Alt-Shift-Comma'),
    inTable('insert-column-right', 'Table: insert a column to the right', 'Alt-Shift-Period'),
    inTable('move-column-left', 'Table: move the column to the left', 'Alt-Shift-ArrowLeft'),
    inTable('move-column-right', 'Table: move the column to the right', 'Alt-Shift-ArrowRight'),
    inTable('delete-column', 'Table: delete the column', 'Alt-Shift-x'),
    inTable('align-left', 'Table: align the column to the left', 'Alt-Shift-l'),
    inTable('align-centre', 'Table: centre the column', 'Alt-Shift-m'),
    inTable('align-right', 'Table: align the column to the right', 'Alt-Shift-r'),
    inTable('sort', 'Table: sort the rows by the column', 'Alt-Shift-s'),
  ],
  load: () => import('./index'),
});
