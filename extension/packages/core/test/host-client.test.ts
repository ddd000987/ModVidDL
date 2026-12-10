import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { HelloResult, HostEvent, HostMethod, HostMethods, Request } from '@modviddl/sdk';
import { HostClient, HostClientError } from '../src/index';
import type { NativePort, NativeRuntime } from '../src/index';
import { fakeJob } from './fake-job';

const hello: HelloResult = { hostVersion: '0.1.0', protocolVersion: 0, os: 'windows', components: [], backends: [] };

function setup() {
  let lastError: NativeRuntime['lastError'];
  function makePort() {
    const sent: Request[] = [];
    let receive: (message: unknown) => void = () => {};
    let disconnect: () => void = () => {};
    const port: NativePort = {
      postMessage: message => { sent.push(message); },
      disconnect: vi.fn(() => disconnect()),
      onMessage: { addListener: listener => { receive = listener; } },
      onDisconnect: { addListener: listener => { disconnect = listener; } },
    };
    return {
      port, sent,
      receive(message: unknown) { receive(message); },
      reply<K extends HostMethod>(type: K, result: HostMethods[K][1]) {
        const request = [...sent].reverse().find(item => item.type === type);
        if (!request) throw new Error('Missing request: ' + type);
        receive({ protocolVersion: 0, id: request.id, type, ok: true, result });
      },
      drop(message?: string) {
        lastError = message ? { message } : undefined;
        try { disconnect(); } finally { lastError = undefined; }
      },
    };
  }
  const ports: ReturnType<typeof makePort>[] = [];
  const runtime: NativeRuntime = {
    get lastError() { return lastError; },
    connectNative: vi.fn(() => {
      const connection = makePort();
      ports.push(connection);
      return connection.port;
    }),
  };
  const client = new HostClient(runtime);
  async function connect() {
    const connecting = client.connect();
    expect(runtime.connectNative).toHaveBeenCalledWith('com.modviddl.host');
    const first = ports[0];
    expect(first.sent).toEqual([{ protocolVersion: 0, id: '1', type: 'hello' }]);
    first.reply('hello', hello);
    await expect(connecting).resolves.toEqual(hello);
    return first;
  }
  return { client, ports, connect };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('matches typed replies in reverse order and checks the existing connection', async () => {
  const { client, connect, ports } = setup();
  const port = await connect();
  const list = client.request('job.list');
  const config = client.request('config.set', { maxConcurrent: 3 });
  await vi.advanceTimersByTimeAsync(0);

  expect(port.sent.slice(1)).toEqual([
    { protocolVersion: 0, id: '2', type: 'job.list' },
    { protocolVersion: 0, id: '3', type: 'config.set', params: { maxConcurrent: 3 } },
  ]);
  const settings = { maxConcurrent: 3, downloadDir: 'C:\\Downloads' };
  port.reply('config.set', settings);
  port.reply('job.list', { jobs: [fakeJob()] });
  await expect(config).resolves.toEqual(settings);
  await expect(list).resolves.toEqual({ jobs: [fakeJob()] });

  const repeated = client.hello();
  await vi.advanceTimersByTimeAsync(0);
  port.reply('hello', { ...hello, hostVersion: '0.2.0' });
  await expect(repeated).resolves.toMatchObject({ hostVersion: '0.2.0' });
  expect(ports).toHaveLength(1);
});

test('validates delivered events and supports unsubscribing', async () => {
  const { client, connect } = setup();
  const port = await connect();
  const listener = vi.fn();
  const unsubscribe = client.onEvent(listener);
  const event: HostEvent = { protocolVersion: 0, event: 'components.progress', data: { id: 'fake', phase: 'verify' } };
  port.receive({ ...event, protocolVersion: 1 });
  port.receive({ ...event, data: { phase: 'bogus' } });
  port.receive(event);
  unsubscribe();
  port.receive(event);
  expect(listener).toHaveBeenCalledExactlyOnceWith(event);
});

test('reconnects with capped backoff, recovers jobs, and does not replay an interrupted mutation', async () => {
  const { client, ports, connect } = setup();
  const first = await connect();
  client.setActiveJobs(true);
  const received: string[] = [];
  client.onRecovery(jobs => { received.push(jobs[0].state); });
  client.onEvent(event => { if (event.event === 'job.updated') received.push(event.data.job.state); });
  const cancel = expect(client.request('job.cancel', { id: 'job-1' })).rejects.toMatchObject({ code: 'host_disconnected' });
  await vi.advanceTimersByTimeAsync(0);
  first.drop();
  await cancel;

  for (const [index, delay] of [1000, 2000, 5000, 10_000, 10_000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(ports).toHaveLength(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(ports).toHaveLength(index + 2);
    if (index < 4) ports.at(-1)!.drop();
  }
  const last = ports.at(-1)!;
  last.reply('hello', hello);
  await vi.advanceTimersByTimeAsync(0);
  expect(last.sent.map(request => request.type)).toEqual(['hello', 'job.list']);
  last.receive({ protocolVersion: 0, event: 'job.updated', data: { job: fakeJob({ state: 'done' }) } });
  expect(received).toEqual([]);
  last.reply('job.list', { jobs: [fakeJob({ state: 'running' })] });
  await vi.advanceTimersByTimeAsync(0);
  expect(received).toEqual(['running', 'done']);
});

const timedRequests: [string, number, (client: HostClient) => Promise<unknown>][] = [
  ['components.status', 900_000, client => client.request('components.status')],
  ['components.ensure', 900_000, client => client.request('components.ensure', { backends: ['fake'] })],
  ['components.update', 900_000, client => client.request('components.update')],
  ['components.prune', 900_000, client => client.request('components.prune', { keepBackends: [] })],
  ['probe', 120_000, client => client.request('probe', { backend: 'fake', url: 'https://example.com/video' })],
  ['job.list', 10_000, client => client.request('job.list')],
];
test.each(timedRequests)('times out %s after %d ms', async (_type, timeout, request) => {
  const { client, connect } = setup();
  await connect();
  const pending = request(client);
  let settled = false;
  void pending.catch(() => { settled = true; });
  const rejected = expect(pending).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(timeout - 1);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await rejected;
});

test('disconnects after one minute idle and stays connected with active jobs', async () => {
  const { client, ports, connect } = setup();
  const first = await connect();
  client.setActiveJobs(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(first.port.disconnect).not.toHaveBeenCalled();
  client.setActiveJobs(false);
  await vi.advanceTimersByTimeAsync(59_999);
  expect(first.port.disconnect).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(first.port.disconnect).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ports).toHaveLength(1);
});

test('maps a missing native host from runtime.lastError', async () => {
  const { client, ports } = setup();
  const pending = client.hello();
  const message = 'Specified native messaging host not found.';
  ports[0].drop(message);
  await expect(pending).rejects.toBeInstanceOf(HostClientError);
  await expect(pending).rejects.toMatchObject({ code: 'host_not_installed', message });
});

test.each(['internal', 'protocol_mismatch'])('propagates host error %s', async code => {
  const { client, ports } = setup();
  const pending = client.hello();
  ports[0].receive({ protocolVersion: 0, id: '1', type: 'hello', ok: false, error: { code, message: 'Host error' } });
  await expect(pending).rejects.toMatchObject({ code, message: 'Host error' });
});

test('rejects malformed replies and incompatible envelope versions', async () => {
  const { client, ports } = setup();
  const malformed = client.hello();
  ports[0].receive({ protocolVersion: 0, id: '1', type: 'hello', ok: true, result: {} });
  await expect(malformed).rejects.toMatchObject({ code: 'invalid_response' });

  const incompatible = client.hello();
  ports[1].receive({ protocolVersion: 1, id: '1', type: 'hello', ok: true, result: hello });
  await expect(incompatible).rejects.toMatchObject({ code: 'protocol_mismatch' });
});
