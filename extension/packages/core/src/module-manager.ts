import { enabledKey, settingsKey } from '@modviddl/sdk';
import type { ModuleDefinition, ModuleSettings, Registry, SettingValue } from '@modviddl/sdk';
import { HostClientError } from './host-client';

export interface ModuleChrome {
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
    remove(permissions: { origins: string[] }): Promise<boolean>;
    onRemoved: { addListener(listener: () => void): void };
  };
  scripting: {
    getRegisteredContentScripts(): Promise<chrome.scripting.RegisteredContentScript[]>;
    registerContentScripts(scripts: chrome.scripting.RegisteredContentScript[]): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
    executeScript(injection: { target: { tabId: number }; files: string[] }): Promise<unknown>;
  };
  tabs: { query(query: { url: string[] }): Promise<{ id?: number }[]> };
  storage: { local: {
    get(keys: string | string[]): Promise<Record<string, unknown>>;
    set(values: Record<string, unknown>): Promise<void>;
  } };
}

export class ModuleManager {
  private operations = Promise.resolve();

  constructor(
    private readonly registry: Registry,
    private readonly ensure: (backends: string[]) => Promise<unknown>,
    private readonly api: ModuleChrome = chrome,
    private readonly onError: (error: unknown) => void = console.error,
  ) {
    api.permissions.onRemoved.addListener(() => { void this.reconcile().catch(this.onError); });
  }

  async list() {
    const ids = Object.keys(this.registry);
    const values = await this.api.storage.local.get(ids.flatMap(id => [enabledKey(id), settingsKey(id)]));
    return Object.fromEntries(await Promise.all(ids.map(async id => [id, {
      enabled: values[enabledKey(id)] === true && await this.hasPermissions(this.definition(id)),
      settings: this.readSettings(id, values[settingsKey(id)]),
    }] as const)));
  }

  async isEnabled(id: string): Promise<boolean> {
    const module = this.definition(id);
    const values = await this.api.storage.local.get(enabledKey(id));
    return values[enabledKey(id)] === true && await this.hasPermissions(module);
  }

  async enabledBackends(): Promise<string[]> {
    const entries = Object.entries(await this.list());
    return [...new Set(entries.flatMap(([id, status]) => status.enabled ? this.definition(id).backends : []))];
  }

  withEnabledBackends<T>(operation: (backends: string[]) => Promise<T>): Promise<T> {
    return this.serialize(async () => operation(await this.enabledBackends()));
  }

  definition(id: string): ModuleDefinition {
    if (!Object.hasOwn(this.registry, id)) throw new HostClientError('bad_request', 'Unknown module.');
    return this.registry[id];
  }

  enable(id: string): Promise<void> {
    return this.serialize(async () => {
      const module = this.definition(id);
      if (!await this.hasPermissions(module)) throw new HostClientError('bad_request', 'Host permission is required.');
      const values = await this.api.storage.local.get(enabledKey(id));
      if (values[enabledKey(id)] === true) {
        await this.syncScripts(id, this.scripts(id, module));
        return;
      }
      try {
        const scripts = this.scripts(id, module);
        await this.syncScripts(id, scripts);
        for (const { matches, js } of scripts) {
          const tabs = await this.api.tabs.query({ url: matches });
          await Promise.all(tabs.map(async ({ id: tabId }) => {
            if (tabId === undefined) return;
            try { await this.api.scripting.executeScript({ target: { tabId }, files: js }); }
            catch (error) { this.onError(error); }
          }));
        }
        if (module.backends.length) await this.ensure(module.backends);
        if (!await this.hasPermissions(module)) throw new HostClientError('bad_request', 'Host permission was revoked.');
        await this.api.storage.local.set({ [enabledKey(id)]: true });
      } catch (error) {
        await this.syncScripts(id, []).catch(this.onError);
        await this.releaseHosts(id, module).catch(this.onError);
        throw error;
      }
    });
  }

  disable(id: string): Promise<void> {
    return this.serialize(async () => {
      const module = this.definition(id);
      await this.syncScripts(id, []);
      try { await this.releaseHosts(id, module); }
      finally { await this.api.storage.local.set({ [enabledKey(id)]: false }); }
    });
  }

  reconcile(): Promise<void> {
    return this.serialize(async () => {
      const ids = Object.keys(this.registry);
      const enabled = await this.api.storage.local.get(ids.map(enabledKey));
      const expected: chrome.scripting.RegisteredContentScript[] = [];
      for (const id of ids) {
        if (enabled[enabledKey(id)] !== true) continue;
        const module = this.definition(id);
        if (await this.hasPermissions(module)) expected.push(...this.scripts(id, module));
        else await this.api.storage.local.set({ [enabledKey(id)]: false });
      }
      await this.syncScripts(undefined, expected);
    });
  }

  async getSettings(id: string): Promise<ModuleSettings> {
    this.definition(id);
    const key = settingsKey(id);
    return this.readSettings(id, (await this.api.storage.local.get(key))[key]);
  }

  setSetting(id: string, key: string, value: SettingValue): Promise<void> {
    return this.serialize(async () => {
      const setting = this.definition(id).settings.find(item => item.key === key);
      if (!setting || !this.validSetting(setting, value)) {
        throw new HostClientError('bad_request', 'Invalid module setting.');
      }
      const settings = await this.getSettings(id);
      await this.api.storage.local.set({ [settingsKey(id)]: { ...settings, [key]: value } });
    });
  }

  private readSettings(id: string, values: unknown): ModuleSettings {
    const saved = values && typeof values === 'object' ? values as Record<string, unknown> : {};
    return Object.fromEntries(this.definition(id).settings.map(setting => {
      const value = Object.hasOwn(saved, setting.key) ? saved[setting.key] : undefined;
      return [setting.key, this.validSetting(setting, value) ? value : setting.default];
    }));
  }

  private validSetting(setting: ModuleDefinition['settings'][number], value: unknown): value is SettingValue {
    if (setting.type === 'select') return setting.options.some(option => option.value === value);
    return typeof value === setting.type;
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.operations.then(operation);
    this.operations = next.then(() => {}, () => {});
    return next;
  }

  private hasPermissions(module: ModuleDefinition): Promise<boolean> {
    return module.hosts.length ? this.api.permissions.contains({ origins: module.hosts }) : Promise.resolve(true);
  }

  private async releaseHosts(id: string, module: ModuleDefinition): Promise<void> {
    const others = Object.keys(this.registry).filter(other => other !== id);
    const enabled = await this.api.storage.local.get(others.map(enabledKey));
    const retained = new Set(others.flatMap(other => enabled[enabledKey(other)] === true ? this.definition(other).hosts : []));
    const origins = module.hosts.filter(host => !retained.has(host));
    if (origins.length) await this.api.permissions.remove({ origins });
  }

  private scripts(id: string, module: ModuleDefinition) {
    return module.contentScripts.map((script, index) => ({
      ...script, id: `mvdl-${id}-${index}`, persistAcrossSessions: true,
    }));
  }

  private async syncScripts(id: string | undefined, expected: chrome.scripting.RegisteredContentScript[]): Promise<void> {
    const registered = await this.api.scripting.getRegisteredContentScripts();
    const managed = registered.filter(script => id === undefined
      ? /^mvdl-.+-\d+$/.test(script.id) : /^\d+$/.test(script.id.slice(`mvdl-${id}-`.length)) && script.id.startsWith(`mvdl-${id}-`));
    const unchanged = new Set(managed.filter(script => expected.some(target => this.sameScript(script, target)))
      .map(script => script.id));
    const remove = managed.filter(script => !unchanged.has(script.id)).map(script => script.id);
    if (remove.length) await this.api.scripting.unregisterContentScripts({ ids: remove });
    const add = expected.filter(script => !unchanged.has(script.id));
    if (add.length) await this.api.scripting.registerContentScripts(add);
  }

  private sameScript(current: chrome.scripting.RegisteredContentScript, expected: chrome.scripting.RegisteredContentScript): boolean {
    return current.id === expected.id && current.runAt === expected.runAt && current.persistAcrossSessions !== false
      && JSON.stringify(current.matches) === JSON.stringify(expected.matches)
      && JSON.stringify(current.js) === JSON.stringify(expected.js);
  }
}
