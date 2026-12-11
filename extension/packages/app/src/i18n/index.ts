import { LANGUAGE_KEY } from '@modviddl/sdk';
import type { ModuleTranslations, Substitutions } from '@modviddl/sdk';
import { locales } from '../generated/registry';

export { LANGUAGE_KEY };

interface LanguageEnvironment {
  i18n: Pick<typeof chrome.i18n, 'getUILanguage'>;
  storage: { local: Pick<typeof chrome.storage.local, 'get' | 'set'> };
}

export function systemLanguage(browserLanguage: string): string {
  return /^zh-(?:(?:tw|hk|mo)(?:-|$)|hant)/i.test(browserLanguage) ? 'zh_TW' : 'en';
}

export async function loadI18n(environment: LanguageEnvironment = chrome): Promise<I18n> {
  const settings = await environment.storage.local.get(LANGUAGE_KEY);
  return new I18n(settings[LANGUAGE_KEY], environment.i18n.getUILanguage());
}

export class I18n {
  private setting: string;
  private readonly defaultLanguage: string;

  constructor(setting: unknown, browserLanguage: string, private readonly messages = locales) {
    this.setting = typeof setting === 'string' && Object.hasOwn(messages, setting) ? setting : 'system';
    this.defaultLanguage = systemLanguage(browserLanguage);
  }

  get selection(): string {
    return this.setting;
  }

  get language(): string {
    return this.setting === 'system' ? this.defaultLanguage : this.setting;
  }

  get languageOptions(): { value: string; label: string }[] {
    return Object.keys(this.messages).sort().map(value => ({
      value,
      label: this.messages[value]?.['language.name'] ?? value,
    }));
  }

  async setLanguage(selection: string, environment: LanguageEnvironment = chrome): Promise<void> {
    this.setting = Object.hasOwn(this.messages, selection) ? selection : 'system';
    await environment.storage.local.set({ [LANGUAGE_KEY]: this.setting });
  }

  t(key: string, substitutions: Substitutions = {}): string {
    const selected = this.messages[this.language];
    const english = this.messages.en;
    const message = selected && Object.hasOwn(selected, key) ? selected[key]
      : english && Object.hasOwn(english, key) ? english[key]
      : key;
    return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
      Object.hasOwn(substitutions, name) ? String(substitutions[name]) : placeholder,
    );
  }

  moduleTranslations(moduleId: string): ModuleTranslations {
    const prefix = moduleId + '.';
    const messages = { ...this.messages.en, ...this.messages[this.language] };
    return {
      language: this.language.replaceAll('_', '-'),
      messages: Object.fromEntries(Object.entries(messages)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, message]) => [key.slice(prefix.length), message])),
    };
  }

  applyI18n(root: ParentNode): void {
    for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
      const key = element.dataset.i18n;
      if (key) element.textContent = this.t(key);
    }
  }
}
