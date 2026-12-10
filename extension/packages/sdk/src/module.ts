export type SettingValue = boolean | string;
export type ModuleSettings = Record<string, SettingValue>;
interface BaseSetting { key: string; labelKey: string }
export type Setting = BaseSetting & (
  | { type: 'boolean'; default: boolean }
  | { type: 'string'; default: string }
  | { type: 'select'; default: string; options: { value: string; labelKey: string }[] }
);
export interface ContentScript {
  matches: string[];
  js: string[];
  runAt: 'document_start' | 'document_end' | 'document_idle';
}
export interface ModuleDefinition {
  nameKey: string;
  hosts: string[];
  contentScripts: ContentScript[];
  backends: string[];
  settings: Setting[];
}
export interface ModuleManifest extends ModuleDefinition { id: string; apiVersion: 0 }
export type Registry = Record<string, ModuleDefinition>;

export const enabledKey = (id: string): string => `modules.${id}.enabled`;
export const settingsKey = (id: string): string => `modules.${id}.settings`;
export const LANGUAGE_KEY = 'ui.language';
export const NOTIFICATIONS_KEY = 'ui.notifications';
