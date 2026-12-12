import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import type { ModuleFactory } from '../../core/modules/module';

const fileLanguage: ModuleFactory = async (context) => {
  const description = LanguageDescription.matchFilename(languages, context.document.name);
  if (description !== null) {
    context.editor.addExtension(await description.load());
  }
  return {};
};

export default fileLanguage;
