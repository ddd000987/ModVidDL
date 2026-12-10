import type { ContentScript, ModuleManifest, Setting } from '@modviddl/sdk';

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fields(value: Record<string, unknown>, ...keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function list<T>(value: unknown, item: (entry: unknown) => entry is T): value is T[] {
  return Array.isArray(value) && value.every(item);
}

function match(value: unknown): value is string {
  return nonempty(value)
    && /^(?:<all_urls>|file:\/\/\/\S*|(?:\*|https?|ftp):\/\/(?:\*|(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)\/\S*)$/.test(value);
}

function source(value: unknown): value is string {
  return nonempty(value) && /^(?:[\w.-]+\/)*[\w-][\w.-]*\.[cm]?[jt]sx?$/.test(value);
}

function script(value: unknown): value is ContentScript {
  return object(value) && fields(value, 'matches', 'js', 'runAt')
    && list(value.matches, match) && value.matches.length > 0 && list(value.js, source) && value.js.length > 0
    && (value.runAt === 'document_start' || value.runAt === 'document_end' || value.runAt === 'document_idle');
}

function option(value: unknown): value is { value: string; labelKey: string } {
  return object(value) && fields(value, 'value', 'labelKey') && typeof value.value === 'string' && nonempty(value.labelKey);
}

function setting(value: unknown): value is Setting {
  if (!object(value) || !nonempty(value.key) || !/^[\w-]+$/.test(value.key) || !nonempty(value.labelKey)) return false;
  const base = ['key', 'type', 'default', 'labelKey'];
  switch (value.type) {
    case 'boolean': return fields(value, ...base) && typeof value.default === 'boolean';
    case 'string': return fields(value, ...base) && typeof value.default === 'string';
    case 'select':
      return fields(value, ...base, 'options') && typeof value.default === 'string'
        && list(value.options, option) && value.options.length > 0;
    default: return false;
  }
}

export function isModuleManifest(value: unknown): value is ModuleManifest {
  return object(value) && fields(value, 'id', 'apiVersion', 'nameKey', 'hosts', 'contentScripts', 'backends', 'settings')
    && nonempty(value.id) && /^[a-z][a-z0-9-]*$/.test(value.id) && value.apiVersion === 0
    && nonempty(value.nameKey) && list(value.hosts, match) && list(value.contentScripts, script)
    && list(value.backends, nonempty) && list(value.settings, setting);
}
