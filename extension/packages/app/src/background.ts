import { HostClient, HostClientError, JobStore, ModuleManager } from '@modviddl/core';
import { enabledKey, isObject } from '@modviddl/sdk';
import type { BackendSelection, ExtensionEvent, ExtensionMethod, ExtensionMethods, ExtensionReply } from '@modviddl/sdk';
import { registry } from './generated/registry';
import { loadI18n } from './i18n';

const host = new HostClient();
const modules = new ModuleManager(registry, backends => host.request('components.ensure', { backends }));
const jobs = new JobStore(host, async state => (await loadI18n()).t(`notification.${state}`));

function reconcile() {
  void modules.reconcile().catch(console.error);
}
function recoverJobs() {
  void jobs.refresh().catch(() => {});
}
chrome.runtime.onInstalled.addListener(({ reason }) => {
  reconcile();
  recoverJobs();
  if (reason === 'install') void chrome.runtime.openOptionsPage().catch(console.error);
});
chrome.runtime.onStartup.addListener(() => {
  reconcile();
  recoverJobs();
});
host.onEvent(event => {
  if (event.event !== 'components.progress') return;
  const message: ExtensionEvent = { kind: 'components.progress', progress: event.data };
  void chrome.runtime.sendMessage(message).catch(() => {});
});

function optionsSender(sender: chrome.runtime.MessageSender): boolean {
  return Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));
}

async function moduleBackend(moduleId: string, selection: BackendSelection): Promise<string> {
  const { backends } = modules.definition(moduleId);
  const backend = selection.backend === undefined ? backends[0] : selection.backend;
  if (!backend || !backends.includes(backend)) throw new HostClientError('bad_request', 'Backend is not declared by the module.');
  if (!await modules.isEnabled(moduleId)) throw new HostClientError('bad_request', 'The module is disabled.');
  return backend;
}

function requiredTab(sender: chrome.runtime.MessageSender): chrome.tabs.Tab & { id: number } {
  if (!sender.tab || sender.tab.id === undefined || optionsSender(sender)) {
    throw new HostClientError('bad_request', 'A content-script tab is required.');
  }
  return sender.tab as chrome.tabs.Tab & { id: number };
}

type Routes = {
  [K in ExtensionMethod]: (
    data: ExtensionMethods[K][0], sender: chrome.runtime.MessageSender,
  ) => ExtensionMethods[K][1] | Promise<ExtensionMethods[K][1]>;
};
const routes: Routes = {
  'host.hello': () => host.hello(),
  'config.get': () => host.request('config.get'),
  'config.set': data => host.request('config.set', data),
  'components.status': () => host.request('components.status'),
  'components.update': () => host.request('components.update'),
  'components.prune': () => modules.withEnabledBackends(keepBackends => host.request('components.prune', { keepBackends })),
  'jobs.list': () => jobs.refresh(),
  'jobs.cancel': ({ id }) => jobs.cancel(id),
  'jobs.retry': ({ id }) => jobs.retry(id),
  'jobs.reveal': ({ id }) => jobs.reveal(id),
  'jobs.clear': () => jobs.clearFinished(),
  'modules.list': () => modules.list(),
  'module.enable': async ({ moduleId }) => {
    await modules.enable(moduleId);
    return undefined;
  },
  'module.disable': async ({ moduleId }) => {
    await modules.disable(moduleId);
    return undefined;
  },
  'module.setting': async ({ moduleId, key, value }) => {
    await modules.setSetting(moduleId, key, value);
    return undefined;
  },
  'module.settings': ({ moduleId }) => modules.getSettings(moduleId),
  'module.probe': async (data, sender) => {
    requiredTab(sender);
    const backend = await moduleBackend(data.moduleId, data);
    return host.request('probe', { backend, url: data.url, playlistItem: data.playlistItem });
  },
  'module.download': async (data, sender) => {
    const tab = requiredTab(sender);
    const backend = await moduleBackend(data.moduleId, data);
    const { moduleId, url, format, options } = data;
    return jobs.start({ backend, url, format, options, meta: {
      moduleId, tabId: tab.id, pageTitle: [...(tab.title ?? '')].slice(0, 500).join(''),
    } });
  },
  'module.reveal': ({ id, moduleId }, sender) => {
    modules.definition(moduleId);
    return jobs.revealForModule(id, moduleId, requiredTab(sender).id);
  },
  'module.cancel': ({ id, moduleId }, sender) => {
    modules.definition(moduleId);
    return jobs.cancelForModule(id, moduleId, requiredTab(sender).id);
  },
  'module.openSettings': async ({ moduleId }) => {
    modules.definition(moduleId);
    await chrome.runtime.openOptionsPage();
    return undefined;
  },
  'module.translate': async ({ moduleId, key, params }) => {
    modules.definition(moduleId);
    const qualified = `${moduleId}.${key}`;
    const translation = (await loadI18n()).t(qualified, params);
    return translation === qualified ? key : translation;
  },
  'module.translations': async ({ moduleId }) => {
    modules.definition(moduleId);
    return (await loadI18n()).moduleTranslations(moduleId);
  },
  'module.error': ({ moduleId, message }) => {
    console.error('Module error', { moduleId, message });
    return undefined;
  },
};

const contentRoutes = new Set<ExtensionMethod>([
  'module.settings', 'module.translate', 'module.probe', 'module.download', 'module.error',
  'module.reveal', 'module.cancel', 'module.openSettings', 'module.translations',
]);
chrome.runtime.onMessage.addListener((message: unknown, sender, respond: (reply: ExtensionReply<unknown>) => void) => {
  if (!isObject(message) || typeof message.kind !== 'string' || !Object.hasOwn(routes, message.kind)) return;
  const kind = message.kind as ExtensionMethod;
  void Promise.resolve().then(() => {
    if (contentRoutes.has(kind)) requiredTab(sender);
    else if (!optionsSender(sender)) throw new HostClientError('bad_request', 'An extension page is required.');
    // The route key and its payload are paired by the SDK. The native protocol validates its own payloads.
    return routes[kind](message.data as never, sender);
  }).then(
    result => respond({ ok: true, result }),
    (error: unknown) => respond({
      ok: false,
      error: {
        code: error instanceof HostClientError ? error.code : 'internal',
        message: error instanceof Error ? error.message : String(error),
      },
    }),
  );
  return true;
});

// Restore persisted registrations and the badge when the worker is started independently of browser startup.
void chrome.storage.local.get(Object.keys(registry).map(enabledKey)).then(values => {
  if (Object.values(values).some(value => value === true)) {
    reconcile();
    recoverJobs();
  }
}).catch(console.error);
