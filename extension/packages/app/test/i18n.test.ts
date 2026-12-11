import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { I18n, LANGUAGE_KEY, loadI18n, systemLanguage } from '../src/i18n';

test.each([
  ['zh-TW', 'zh_TW'],
  ['zh-HK', 'zh_TW'],
  ['zh-MO', 'zh_TW'],
  ['zh-Hant', 'zh_TW'],
  ['zh-Hant-TW', 'zh_TW'],
  ['ZH-hant-HK', 'zh_TW'],
  ['zh-CN', 'en'],
  ['zh-Hans', 'en'],
  ['en-US', 'en'],
  ['ja', 'en'],
])('maps browser locale %s to %s', (browserLanguage, expected) => {
  expect(systemLanguage(browserLanguage)).toBe(expected);
  expect(new I18n('system', browserLanguage).language).toBe(expected);
});

test('loads and stores the explicit choice and supports returning to system language', async () => {
  const environment = {
    i18n: { getUILanguage: () => 'zh-HK' },
    storage: {
      local: {
        get: vi.fn(async () => ({ [LANGUAGE_KEY]: 'en' })),
        set: vi.fn(async () => {}),
      },
    },
  };
  const i18n = await loadI18n(environment);
  expect(environment.storage.local.get).toHaveBeenCalledWith('ui.language');
  expect(i18n.language).toBe('en');
  expect(i18n.t('host.title')).toBe('Host');

  const save = i18n.setLanguage('zh_TW', environment);
  expect(i18n.t('host.title')).toBe('主機程式');
  await save;
  expect(environment.storage.local.set).toHaveBeenCalledWith({ 'ui.language': 'zh_TW' });

  await i18n.setLanguage('system', environment);
  expect(i18n.selection).toBe('system');
  expect(i18n.language).toBe('zh_TW');
});

test('falls back from the selected language to English and then to the key', () => {
  const i18n = new I18n('zh_TW', 'en-US', {
    en: { 'popup.empty': 'No downloads yet' },
    zh_TW: { 'modules.empty': '目前沒有模組' },
  });
  expect(i18n.t('modules.empty')).toBe('目前沒有模組');
  expect(i18n.t('popup.empty')).toBe('No downloads yet');
  expect(i18n.t('missing.key')).toBe('missing.key');
  expect(i18n.t('constructor')).toBe('constructor');
});

test('interpolates named placeholders including zero', () => {
  const i18n = new I18n('en', 'en-US');
  expect(i18n.t('host.connected', { hostVersion: '0.1.0', protocolVersion: 0 }))
    .toBe('Connected to host 0.1.0 (protocol 0).');
});

test('preloads only a module namespace with localized messages and English fallbacks', () => {
  const i18n = new I18n('zh_TW', 'en-US', {
    en: { 'youtube.download': 'Download', 'youtube.close': 'Close', 'other.name': 'Other' },
    zh_TW: { 'youtube.download': '下載' },
  });
  expect(i18n.moduleTranslations('youtube')).toEqual({
    language: 'zh-TW', messages: { download: '下載', close: 'Close' },
  });
});

const localeDirectories = ['../../../packages/', '../../../modules/'].flatMap(path => {
  const root = new URL(path, import.meta.url);
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => [entry.name, new URL(entry.name + '/locales/', root)] as const)
    .filter(([, directory]) => existsSync(directory));
});

function keys(file: URL): string[] {
  return Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort();
}

test.each(localeDirectories)('%s has matching English and Traditional Chinese keys', (_name, directory) => {
  expect(keys(new URL('zh_TW.json', directory))).toEqual(keys(new URL('en.json', directory)));
});

test('the Chrome manifest locales have the same keys', () => {
  expect(keys(new URL('../_locales/zh_TW/messages.json', import.meta.url)))
    .toEqual(keys(new URL('../_locales/en/messages.json', import.meta.url)));
});
