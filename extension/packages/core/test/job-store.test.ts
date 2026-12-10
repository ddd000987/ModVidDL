import { expect, test, vi } from 'vitest';
import { NOTIFICATIONS_KEY } from '@modviddl/sdk';
import type { HostArgs, HostEvent, HostMethod, HostMethods, Job } from '@modviddl/sdk';
import { JobStore } from '../src/index';
import type { JobChrome } from '../src/index';
import { fakeJob } from './fake-job';

function setup(initial: Job[] = []) {
  const settings: Record<string, unknown> = {};
  let listener: (event: HostEvent) => void = () => {};
  let recovery: (jobs: Job[]) => void = () => {};
  let clicked: (id: string) => void = () => {};
  const request = vi.fn<(type: HostMethod, ...params: unknown[]) => Promise<unknown>>(async type => {
    switch (type) {
      case 'job.list': return { jobs: initial };
      case 'job.start': return { job: fakeJob({ id: 'retry-1' }) };
      case 'job.cancel': return { job: fakeJob({ state: 'cancelled' }) };
      case 'job.remove': return { removed: ['job-1'] };
      case 'job.reveal': return {};
      default: throw new Error('Unexpected request ' + type);
    }
  });
  const host = {
    request<K extends HostMethod>(type: K, ...params: HostArgs<K>): Promise<HostMethods[K][1]> {
      return request(type, ...params) as Promise<HostMethods[K][1]>;
    },
    onEvent(fn: typeof listener) {
      listener = fn;
      return () => {};
    },
    onRecovery(fn: typeof recovery) {
      recovery = fn;
      return () => {};
    },
    setActiveJobs: vi.fn(),
  };
  const chrome = {
    action: { setBadgeText: vi.fn(async () => {}) },
    runtime: { sendMessage: vi.fn(async () => {}), getURL: (path: string) => 'chrome-extension://extension/' + path },
    tabs: { sendMessage: vi.fn(async () => {}) },
    notifications: {
      create: vi.fn(async (id: string) => id),
      onClicked: { addListener(fn: typeof clicked) { clicked = fn; } },
    },
    storage: { local: { get: async () => settings } },
  } satisfies JobChrome;
  const store = new JobStore(host, async state => `title.${state}`, chrome);
  return {
    store, chrome, host, request, settings,
    emit(job: Job) { listener({ protocolVersion: 0, event: 'job.updated', data: { job } }); },
    recover(jobs: Job[]) { recovery(jobs); },
    click(id: string) { clicked(id); },
  };
}

test('hydrates newest first, counts queued and running jobs, and broadcasts changes', async () => {
  const queued = fakeJob();
  const running = fakeJob({
    id: 'job-2', state: 'running', createdAt: '2026-12-10T00:00:10Z', updatedAt: '2026-12-10T00:00:10Z',
  });
  const done = fakeJob({ id: 'job-3', state: 'done' });
  const { store, chrome, host, emit } = setup([queued, running, done]);

  expect(await store.refresh()).toEqual([running, queued, done]);
  await vi.waitFor(() => expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '2' }));
  expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({ kind: 'jobs.changed', jobs: [running, queued, done] });
  expect(host.setActiveJobs).toHaveBeenLastCalledWith(true);
  expect(chrome.notifications.create).not.toHaveBeenCalled();

  emit({ ...queued, state: 'cancelled' });
  emit({ ...running, state: 'cancelled' });
  await vi.waitFor(() => expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' }));
  expect(host.setActiveJobs).toHaveBeenLastCalledWith(false);
});

test('forwards to the originating tab and opens the folder from a done notification', async () => {
  const { chrome, emit, click, request } = setup();
  const done = fakeJob({ state: 'done', title: 'Example video' });
  emit(done);
  emit(done);
  expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(42, { kind: 'module.jobUpdated', job: done });
  await vi.waitFor(() => expect(chrome.notifications.create).toHaveBeenCalledExactlyOnceWith(
    'mvdl-done:job-1', expect.objectContaining({ title: 'title.done', message: 'Example video' }),
  ));
  click('mvdl-done:job-1');
  expect(request).toHaveBeenCalledWith('job.reveal', { id: 'job-1' });
  click('mvdl-error:job-2');
  expect(request).toHaveBeenCalledTimes(1);
});

test('only notifies terminal success or failure when notifications are enabled', async () => {
  const { chrome, emit, settings } = setup();
  emit(fakeJob({ state: 'running', meta: {} }));
  const failed = fakeJob({ state: 'error', error: { code: 'backend_failed', message: 'Download failed' } });
  emit(failed);
  await vi.waitFor(() => expect(chrome.notifications.create).toHaveBeenCalledWith(
    'mvdl-error:job-1', expect.objectContaining({ title: 'title.error' }),
  ));
  settings[NOTIFICATIONS_KEY] = false;
  emit(fakeJob({ id: 'job-2', state: 'done' }));
  await Promise.resolve();
  expect(chrome.notifications.create).toHaveBeenCalledTimes(1);
});

test('retries with the original request, and clearing removes only returned IDs', async () => {
  const failed = fakeJob({
    state: 'error', error: { code: 'network', message: 'No connection' }, options: { audioOnly: 'm4a' },
  });
  const { store, request, emit } = setup([failed]);
  await store.refresh();
  await store.retry(failed.id);
  expect(request).toHaveBeenCalledWith('job.start', {
    backend: failed.backend, url: failed.url, format: failed.format, options: failed.options, meta: failed.meta,
  });
  expect(await store.clearFinished()).toEqual({ removed: ['job-1'] });
  emit(failed);
  expect(store.list().map(job => job.id)).toEqual(['retry-1']);
});

test('merges live updates that arrive while refreshing and catches up after reconnect', async () => {
  const older = fakeJob();
  const newer = fakeJob({ state: 'running', updatedAt: '2026-12-10T00:00:01Z' });
  const { store, emit, recover } = setup([older]);
  const refresh = store.refresh();
  emit(newer);
  await refresh;
  expect(store.list()).toEqual([newer]);
  const done = fakeJob({ state: 'done', updatedAt: '2026-12-10T00:00:02Z' });
  recover([done]);
  emit(newer);
  expect(store.list()).toEqual([done]);
});
