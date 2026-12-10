import { expect, test, vi } from 'vitest';
import { enabledKey, settingsKey } from '@modviddl/sdk';
import type { ModuleDefinition, Registry } from '@modviddl/sdk';
import { ModuleManager } from '../src/index';
import type { ModuleChrome } from '../src/index';

const host = 'https://*.example.com/*';
const feature: ModuleDefinition = {
  nameKey: 'name', hosts: [host], backends: ['fake'],
  contentScripts: [{ matches: [host], js: ['modules/example/content.js'], runAt: 'document_idle' }],
  settings: [
    { key: 'captions', type: 'boolean', default: true, labelKey: 'captions' },
    { key: 'quality', type: 'select', default: 'best', labelKey: 'quality', options: [{ value: 'best', labelKey: 'best' }] },
    { key: 'suffix', type: 'string', default: '', labelKey: 'suffix' },
  ],
};

function setup(registry: Registry = { example: feature }) {
  const storage: Record<string, unknown> = {};
  const grants = new Set<string>([host]);
  const scripts: chrome.scripting.RegisteredContentScript[] = [];
  const order: string[] = [];
  let removed = () => {};
  const api = {
    permissions: {
      contains: vi.fn(async ({ origins }: { origins: string[] }) => origins.every(origin => grants.has(origin))),
      remove: vi.fn(async ({ origins }: { origins: string[] }) => {
        order.push('remove');
        origins.forEach(origin => grants.delete(origin));
        removed();
        return true;
      }),
      onRemoved: { addListener(listener: () => void) { removed = listener; } },
    },
    scripting: {
      getRegisteredContentScripts: async () => [...scripts],
      registerContentScripts: vi.fn(async (entries: chrome.scripting.RegisteredContentScript[]) => {
        order.push('register');
        scripts.push(...entries);
      }),
      unregisterContentScripts: vi.fn(async ({ ids }: { ids: string[] }) => {
        order.push('unregister');
        for (const id of ids) {
          const index = scripts.findIndex(script => script.id === id);
          if (index !== -1) scripts.splice(index, 1);
        }
      }),
      executeScript: vi.fn(async () => { order.push('inject'); }),
    },
    tabs: { query: vi.fn(async () => [{ id: 42 }, {}]) },
    storage: { local: {
      get: async (keys: string | string[]) => Object.fromEntries([keys].flat().map(key => [key, storage[key]])),
      set: vi.fn(async (values: Record<string, unknown>) => {
        order.push('save');
        Object.assign(storage, values);
      }),
    } },
  } satisfies ModuleChrome;
  const ensure = vi.fn<(backends: string[]) => Promise<void>>(async () => { order.push('ensure'); });
  const onError = vi.fn();
  const manager = new ModuleManager(registry, ensure, api, onError);
  return { manager, api, storage, grants, scripts, order, ensure, onError, removed: () => removed() };
}

test('registers persisted scripts, injects matching tabs, ensures components, and saves enabled', async () => {
  const { manager, api, storage, order, ensure } = setup();
  await manager.enable('example');
  expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([
    { ...feature.contentScripts[0], id: 'mvdl-example-0', persistAcrossSessions: true },
  ]);
  expect(api.tabs.query).toHaveBeenCalledWith({ url: [host] });
  expect(api.scripting.executeScript).toHaveBeenCalledExactlyOnceWith({
    target: { tabId: 42 }, files: ['modules/example/content.js'],
  });
  expect(ensure).toHaveBeenCalledWith(['fake']);
  expect(order).toEqual(['register', 'inject', 'ensure', 'save']);
  expect(storage[enabledKey('example')]).toBe(true);
});

test('disables in order and removes unused permission', async () => {
  const { manager, storage, order, grants, scripts } = setup();
  await manager.enable('example');
  order.length = 0;
  await manager.disable('example');
  expect(order).toEqual(['unregister', 'remove', 'save']);
  expect(storage[enabledKey('example')]).toBe(false);
  expect(grants.size).toBe(0);
  expect(scripts).toEqual([]);
});

test('keeps shared grants while any enabled module needs them', async () => {
  const { manager, api, storage, grants } = setup({ example: feature, 'example-plus': feature });
  await manager.enable('example');
  await manager.enable('example-plus');
  await manager.disable('example');
  await manager.reconcile();
  expect(api.permissions.remove).not.toHaveBeenCalled();
  expect(storage[enabledKey('example')]).toBe(false);
  expect(await manager.isEnabled('example-plus')).toBe(true);
  expect(await manager.enabledBackends()).toEqual(['fake']);
  await manager.disable('example-plus');
  expect(grants.size).toBe(0);
});

test('reconcile disables revoked modules and registers only stored enabled modules', async () => {
  const { manager, storage, grants, scripts } = setup({ example: feature, other: feature });
  storage[enabledKey('example')] = true;
  await manager.reconcile();
  expect(scripts.map(script => script.id)).toEqual(['mvdl-example-0']);
  expect(storage[enabledKey('other')]).toBeUndefined();
  grants.clear();
  await manager.reconcile();
  expect(storage[enabledKey('example')]).toBe(false);
  expect(scripts).toEqual([]);
  grants.add(host);
  await manager.reconcile();
  expect(scripts).toEqual([]);
});

test('handles permission revocation through the browser onRemoved event', async () => {
  const { manager, storage, grants, scripts, removed } = setup();
  await manager.enable('example');
  grants.clear();
  removed();
  await vi.waitFor(() => {
    expect(storage[enabledKey('example')]).toBe(false);
    expect(scripts).toEqual([]);
  });
});

test('rolls back an enable when ensuring components fails', async () => {
  const { manager, storage, grants, scripts, ensure } = setup();
  ensure.mockRejectedValueOnce(new Error('component unavailable'));
  await expect(manager.enable('example')).rejects.toThrow('component unavailable');
  expect(storage[enabledKey('example')]).toBeUndefined();
  expect(grants.size).toBe(0);
  expect(scripts).toEqual([]);
});

test('merges defaults and validates saved and incoming module settings', async () => {
  const { manager, storage } = setup();
  storage[settingsKey('example')] = { captions: false, quality: 'unknown', unrelated: true };
  expect(await manager.getSettings('example')).toEqual({ captions: false, quality: 'best', suffix: '' });
  await expect(manager.setSetting('example', 'quality', 'unknown')).rejects.toMatchObject({ code: 'bad_request' });
  await manager.setSetting('example', 'suffix', 'clip');
  expect(storage[settingsKey('example')]).toEqual({ captions: false, quality: 'best', suffix: 'clip' });
});
