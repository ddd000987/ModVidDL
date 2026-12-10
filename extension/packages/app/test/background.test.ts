import { afterEach, expect, test, vi } from 'vitest';
import type { ExtensionReply, ExtensionRequest, Request } from '@modviddl/sdk';

const url = 'https://example.com/video';
const sender = { url, tab: { id: 42, title: 'Example page' } };
type Listener = (message: ExtensionRequest, source: typeof sender, reply: (result: ExtensionReply<unknown>) => void) => void;

vi.mock('../src/generated/registry', () => ({
  registry: { example: { nameKey: 'name', hosts: [], contentScripts: [], backends: ['first', 'second'], settings: [] } },
  locales: {},
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the worker defaults to the first backend, rejects undeclared choices, and adds tab metadata', async () => {
  vi.useFakeTimers();
  let receive: (message: unknown) => void = () => {};
  let listener: Listener | undefined;
  const sent: Request[] = [];
  const probe = { title: 'Example video', formats: [], subtitles: [] };
  function respond(message: Request): unknown {
    switch (message.type) {
      case 'hello': return { hostVersion: '1.0.0', protocolVersion: 0, os: 'windows', components: [], backends: [] };
      case 'job.list': return { jobs: [] };
      case 'probe': return probe;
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
    notifications: { onClicked: { addListener() {} } },
  });

  await import('../src/background');
  const request = (message: ExtensionRequest) => new Promise<ExtensionReply<unknown>>(resolve => {
    if (!listener) throw new Error('Worker did not register a message listener');
    listener(message, sender, resolve);
  });

  await expect(request({ kind: 'module.probe', data: { moduleId: 'example', url } }))
    .resolves.toEqual({ ok: true, result: probe });
  expect(sent.find(message => message.type === 'probe')?.params).toEqual({ backend: 'first', url });

  await expect(request({ kind: 'module.probe', data: { moduleId: 'example', url, backend: 'undeclared' } }))
    .resolves.toMatchObject({ ok: false, error: { code: 'bad_request' } });
  expect(sent.filter(message => message.type === 'probe')).toHaveLength(1);

  const params = { moduleId: 'example', backend: 'second', url, format: 'best', options: { embedSubtitles: true } };
  const hostParams = {
    backend: 'second', url, format: 'best', options: params.options,
    meta: { moduleId: 'example', tabId: 42, pageTitle: 'Example page' },
  };
  await expect(request({ kind: 'module.download', data: params })).resolves.toMatchObject({
    ok: true, result: { id: 'job-1', state: 'queued', ...hostParams },
  });
  expect(sent.find(message => message.type === 'job.start')?.params).toEqual(hostParams);
});
