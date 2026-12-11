import type { ModuleTranslations, Substitutions } from '@modviddl/sdk';
import english from '../locales/en.json';

type StringKey = keyof typeof english;
export interface Strings {
  language: string;
  t(key: StringKey, params?: Substitutions): string;
}

export function createStrings(translations?: ModuleTranslations): Strings {
  return {
    language: translations?.language ?? 'en',
    t(key, params = {}) {
      return (translations?.messages[key] ?? english[key]).replace(/\{(\w+)\}/g, (placeholder, name: string) =>
        Object.hasOwn(params, name) ? String(params[name]) : placeholder,
      );
    },
  };
}
