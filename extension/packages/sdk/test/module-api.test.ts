import { expect, test, vi } from 'vitest';
import { createModuleApi } from '../src/index';
import type { ExtensionRuntime, Job } from '../src/index';

const moduleId = 'example';
const url = 'https://example.com/video';
const job: Job = {
  id: 'job-1', backend: 'fake', url, format: 'best', options: {}, meta: { moduleId, tabId: 1 },
  state: 'running', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
};

function setup() {
  const listeners = new Set<(message: unknown) => void>();
  const sendMessage = vi.fn<ExtensionRuntime['sendMessage']>(async () => ({ ok: true }));
  const runtime = {
    sendMessage,
    onMessage: {
      addListener: vi.fn((fn: (message: unknown) => void) => { listeners.add(fn); }),
      removeListener: vi.fn((fn: (message: unknown) => void) => { listeners.delete(fn); }),
    },
  };
  return {
    runtime, api: createModuleApi(moduleId, runtime), sendMessage,
    dispatch: (message: unknown) => listeners.forEach(listener => listener(message)),
  };
}

test('routes operations and returns typed results from the worker', async () => {
  const { api, sendMessage } = setup();
  const probe = { title: 'Video', formats: [], subtitles: [] };
  sendMessage.mockResolvedValueOnce({ ok: true, result: probe })
    .mockResolvedValueOnce({ ok: true, result: job })
    .mockResolvedValueOnce({ ok: true, result: { captions: true } })
    .mockResolvedValueOnce({ ok: true, result: 'Translated' });

  expect(await api.probe(url, { backend: 'fake' })).toBe(probe);
  expect(await api.startDownload(url, 'best', { embedSubtitles: true }, { backend: 'fake' })).toBe(job);
  expect(await api.getSettings()).toEqual({ captions: true });
  expect(await api.t('label', { count: 2 })).toBe('Translated');
  expect(sendMessage.mock.calls.map(([message]) => message)).toEqual([
    { kind: 'module.probe', data: { moduleId, url, backend: 'fake' } },
    { kind: 'module.download', data: { moduleId, url, format: 'best', options: { embedSubtitles: true }, backend: 'fake' } },
    { kind: 'module.settings', data: { moduleId } },
    { kind: 'module.translate', data: { moduleId, key: 'label', params: { count: 2 } } },
  ]);
});

test('reports failed calls and falls back even when error reporting itself fails', async () => {
  const { api, sendMessage } = setup();
  sendMessage.mockImplementation(async message => {
    if (message.kind === 'module.error') throw new Error('Worker unavailable');
    if (message.kind === 'module.download') return { ok: false, error: { code: 'internal', message: 'Download failed' } };
    throw new Error('Extension context invalidated');
  });

  await expect(api.probe(url)).resolves.toBeUndefined();
  await expect(api.startDownload(url, 'best')).resolves.toBeUndefined();
  await expect(api.getSettings()).resolves.toEqual({});
  await expect(api.t('label')).resolves.toBe('label');
  const reports = sendMessage.mock.calls.map(([message]) => message)
    .filter(message => message.kind === 'module.error').map(message => message.data);
  expect(reports).toEqual([
    { moduleId, message: 'Extension context invalidated' },
    { moduleId, message: 'Download failed' },
    { moduleId, message: 'Extension context invalidated' },
    { moduleId, message: 'Extension context invalidated' },
  ]);
});

test('filters updates by module, supports unsubscribe, and reports callback failures', async () => {
  const { api, dispatch, sendMessage } = setup();
  const callback = vi.fn(async () => { throw new Error('Callback failed'); });
  const unsubscribe = api.onJobUpdate(callback);
  dispatch({ kind: 'module.jobUpdated', job: { ...job, meta: { moduleId: 'other' } } });
  dispatch({ kind: 'jobs.changed', jobs: [job] });
  dispatch({ kind: 'module.jobUpdated', job });
  unsubscribe();
  dispatch({ kind: 'module.jobUpdated', job });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
    kind: 'module.error', data: { moduleId, message: 'Callback failed' },
  }));
  expect(callback).toHaveBeenCalledExactlyOnceWith(job);
});

test('isolates synchronous listener installation and cleanup errors', () => {
  const { api, runtime, sendMessage } = setup();
  runtime.onMessage.addListener.mockImplementationOnce(() => { throw new Error('Cannot add listener'); });
  runtime.onMessage.removeListener.mockImplementationOnce(() => { throw new Error('Cannot remove listener'); });
  const unsubscribe = api.onJobUpdate(() => {});
  expect(unsubscribe).not.toThrow();
  expect(sendMessage).toHaveBeenNthCalledWith(1, {
    kind: 'module.error', data: { moduleId, message: 'Cannot add listener' },
  });
  expect(sendMessage).toHaveBeenNthCalledWith(2, {
    kind: 'module.error', data: { moduleId, message: 'Cannot remove listener' },
  });
});
