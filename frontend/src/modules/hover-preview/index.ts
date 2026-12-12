import { hoverTooltip } from '@codemirror/view';
import type { ModuleFactory } from '../../core/modules/module';
import { previewAt } from './lookup';
import './hover-preview.css';

const titles = { link: 'Link', footnote: 'Footnote', abbreviation: 'Abbreviation' } as const;

const hoverPreview: ModuleFactory = (context) => {
  context.editor.addExtension(
    hoverTooltip(
      (view, position) => {
        const preview = previewAt(view.state, position);
        if (preview === null) {
          return null;
        }
        return {
          pos: preview.from,
          end: preview.to,
          create() {
            const dom = document.createElement('div');
            dom.className = 'lantern-hover-preview';
            dom.dataset.kind = preview.kind;
            const title = document.createElement('span');
            title.className = 'lantern-hover-preview-kind';
            title.textContent = titles[preview.kind];
            const text = document.createElement('span');
            text.textContent = preview.text;
            dom.append(title, text);
            return { dom };
          },
        };
      },
      { hoverTime: 300 },
    ),
  );
  return {};
};

export default hoverPreview;
