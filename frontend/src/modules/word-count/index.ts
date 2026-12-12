import { EditorView } from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';
import { countWords, describeCount } from './count';

const defaultWordsPerMinute = 200;
const updateDelayMilliseconds = 300;

const wordCount: ModuleFactory = (context) => {
  const wordsPerMinute =
    typeof context.options.wordsPerMinute === 'number' && context.options.wordsPerMinute > 0
      ? context.options.wordsPerMinute
      : defaultWordsPerMinute;
  const item = context.shell.addStatusItem('right', 50).element;
  item.dataset.role = 'word-count';

  const show = (): void => {
    const { state } = context.editor.view;
    const selected = state.selection.ranges
      .filter((range) => !range.empty)
      .map((range) => state.sliceDoc(range.from, range.to));
    const text = selected.length > 0 ? selected.join('\n') : state.doc.toString();
    item.textContent = describeCount(countWords(text), wordsPerMinute, selected.length > 0);
  };

  let timer: number | undefined;
  context.editor.addExtension(
    EditorView.updateListener.of((update) => {
      if (update.docChanged || update.selectionSet) {
        window.clearTimeout(timer);
        timer = window.setTimeout(show, updateDelayMilliseconds);
      }
    }),
  );
  show();
  return {};
};

export default wordCount;
