import { afterEach, expect, test, vi } from 'vitest';
import type { ExtensionReply, ExtensionRequest, Request } from '@modviddl/sdk';

const url = 'https://example.com/video';
const sender = { url, tab: { id: 42, title: 'Example page' } };
type Listener = (message: ExtensionRequest, source: typeof sender, reply: (result: ExtensionReply<unknown>) => void) => void;

vi.mock('../src/generated/registry', () => ({
  registry: {
    example: { nameKey: 'name', hosts: [], contentScripts: [], backends: ['first', 'second'], settings: [] },
    other: { nameKey: 'name', hosts: [], contentScripts: [], backends: [], settings: [] },
  },
  locales: {},
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the worker selects declared backends, adds tab metadata, and scopes reveal and cancel to the owning module and tab', async () => {
  vi.useFakeTimers();
  let receive: (message: unknown) => void = () => {};
  let listener: Listener | undefined;
  const sent: Request[] = [];
  const openOptionsPage = vi.fn(async () => {});
  const probe = { title: 'Example video', formats: [], subtitles: [] };
  function respond(message: Request): unknown {
    switch (message.type) {
      case 'hello': return { hostVersion: '1.0.0', protocolVersion: 0, os: 'windows', components: [], backends: [] };
      case 'job.list': return { jobs: [] };
      case 'probe': return probe;
      case 'job.reveal': return {};
      case 'job.cancel': return { job: {
        backend: 'second', url, format: 'best', options: {}, meta: { moduleId: 'example', tabId: 42 },
        id: 'job-1', state: 'cancelled', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:01Z',
      } };
      case 'job.start': return { job: {
        ...message.params, id: 'job-1', state: 'queued',
        createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
      } };
      default: throw new Error('Unexpected request ' + message.type);
    }
  }

  vi.stubGlobal('chrome', {
    runtime: {
      getURL: (path: string) => 'chrome-extension://example/' + path,
      openOptionsPage,
      onInstalled: { addListener() {} }, onStartup: { addListener() {} },
      onMessage: { addListener(fn: Listener) { listener = fn; } },
      sendMessage: async () => {},
      connectNative: () => ({
        onMessage: { addListener(fn: typeof receive) { receive = fn; } },
        onDisconnect: { addListener() {} },
        disconnect() {},
        postMessage(message: Request) {
          sent.push(message);
          const { id, type } = message;
          void Promise.resolve().then(() => receive({ protocolVersion: 0, id, type, ok: true, result: respond(message) }));
        },
      }),
    },
    permissions: { onRemoved: { addListener() {} } },
    storage: { local: { get: async () => ({ 'modules.example.enabled': true }) } },
    scripting: { getRegisteredContentScripts: async () => [] },
    action: { setBadgeText: async () => {} },
    tabs: { sendMessage: async () => {} },
    notifications: { onClicked: { addListener() {} } },
  });

  await import('../src/background');
  const request = (message: ExtensionRequest, source = sender) => new Promise<ExtensionReply<unknown>>(resolve => {
    if (!listener) throw new Error('Worker did not register a message listener');
    listener(message, source, resolve);
  });

  await expect(request({ kind: 'module.probe', data: { moduleId: 'example', url } }))
    .resolves.toEqual({ ok: true, result: probe });
  expect(sent.find(message => message.type === 'probe')?.params).toEqual({ backend: 'first', url });
  await request({ kind: 'module.probe', data: { moduleId: 'example', url, playlistItem: 2 } });
  expect(sent.filter(message => message.type === 'probe').at(-1)?.params).toEqual({ backend: 'first', url, playlistItem: 2 });

  await expect(request({ kind: 'module.probe', data: { moduleId: 'example', url, backend: 'undeclared' } }))
    .resolves.toMatchObject({ ok: false, error: { code: 'bad_request' } });
  expect(sent.filter(message => message.type === 'probe')).toHaveLength(2);

  const params = { moduleId: 'example', backend: 'second', url, format: 'best', options: { embedSubtitles: true } };
  const hostParams = {
    backend: 'second', url, format: 'best', options: params.options,
    meta: { moduleId: 'example', tabId: 42, pageTitle: 'Example page' },
  };
  await expect(request({ kind: 'module.download', data: params })).resolves.toMatchObject({
    ok: true, result: { id: 'job-1', state: 'queued', ...hostParams },
  });
  expect(sent.find(message => message.type === 'job.start')?.params).toEqual(hostParams);

  const reveal: ExtensionRequest = { kind: 'module.reveal', data: { moduleId: 'example', id: 'job-1' } };
  await expect(request(reveal, { ...sender, tab: { ...sender.tab, id: 99 } }))
    .resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  await expect(request({ kind: 'module.reveal', data: { moduleId: 'other', id: 'job-1' } }))
    .resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  expect(sent.some(message => message.type === 'job.reveal')).toBe(false);
  await expect(request(reveal)).resolves.toEqual({ ok: true, result: {} });
  expect(sent.find(message => message.type === 'job.reveal')?.params).toEqual({ id: 'job-1' });

  const cancel: ExtensionRequest = { kind: 'module.cancel', data: { moduleId: 'example', id: 'job-1' } };
  await expect(request(cancel, { ...sender, tab: { ...sender.tab, id: 99 } }))
    .resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  await expect(request({ kind: 'module.cancel', data: { moduleId: 'other', id: 'job-1' } }))
    .resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  await expect(request(cancel, { ...sender, url: 'chrome-extension://example/popup.html' }))
    .resolves.toMatchObject({ ok: false, error: { code: 'bad_request' } });
  expect(sent.some(message => message.type === 'job.cancel')).toBe(false);
  await expect(request(cancel)).resolves.toMatchObject({ ok: true, result: { id: 'job-1', state: 'cancelled' } });
  expect(sent.find(message => message.type === 'job.cancel')?.params).toEqual({ id: 'job-1' });
  await expect(request({ kind: 'module.openSettings', data: { moduleId: 'example' } })).resolves.toMatchObject({ ok: true });
  expect(openOptionsPage).toHaveBeenCalledOnce();
});
