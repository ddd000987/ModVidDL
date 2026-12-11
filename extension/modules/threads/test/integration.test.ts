// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import type { Job } from '@modviddl/sdk';
import { installThreads } from '../src/integration';
import type { ThreadsApi } from '../src/integration';
import { embedData, threadsPost } from './fixtures';

const host = '[data-modviddl-threads]';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'yt-dlp', url: 'https://cdn.example/v.mp4', meta: { moduleId: 'threads', tabId: 1 },
    format: 'b', options: {}, state: 'queued', createdAt: '2026-12-11T00:00:00Z', updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

function setup(isFrame = false) {
  const view = { document, MutationObserver, get top(): unknown { return isFrame ? window : view; } };
  let update: (item: Job) => void = () => {};
  let disabled: () => void | Promise<void> = () => {};
  let count = 0;
  const api = {
    getTranslations: vi.fn<ThreadsApi['getTranslations']>(async () => undefined),
    startDownload: vi.fn<ThreadsApi['startDownload']>(async url => job({ id: `job-${++count}`, url })),
    reveal: vi.fn<ThreadsApi['reveal']>(async () => ({})),
    cancel: vi.fn<ThreadsApi['cancel']>(async id => job({ id, state: 'cancelled' })),
    openSettings: vi.fn<ThreadsApi['openSettings']>(async () => undefined),
    onJobUpdate: vi.fn<ThreadsApi['onJobUpdate']>(callback => { update = callback; return vi.fn(); }),
    onDisabled: vi.fn<ThreadsApi['onDisabled']>(callback => { disabled = callback; return vi.fn(); }),
  } satisfies ThreadsApi;
  stop = installThreads(view as unknown as Window & typeof globalThis, api);
  return { api, emit: (item: Job) => update(item), disable: () => disabled() };
}

const button = (root: ParentNode = document) =>
  root.querySelector(host)?.shadowRoot?.querySelector('button') ?? undefined;
const attached = (root?: ParentNode) => vi.waitFor(() => {
  const found = button(root);
  if (!found) throw new Error('The button has not been attached');
  return found;
});

test('adds one button to each video post, including posts that appear later, without HTML sinks', async () => {
  function rejectHtml(): never { throw new Error('Trusted Types HTML sink used'); }
  vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(rejectHtml);
  vi.spyOn(Element.prototype, 'insertAdjacentHTML').mockImplementation(rejectHtml);
  const first = threadsPost();
  const textOnly = threadsPost({ code: 'TEXT', videos: [] });
  setup();
  const trigger = await attached(first.row);
  expect(first.row.lastElementChild?.matches(host)).toBe(true);
  expect(trigger.getAttribute('aria-label')).toBe('Download video');
  expect(textOnly.row.querySelector(host)).toBeNull();

  const later = threadsPost({ code: 'LATER' });
  await attached(later.row);
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(document.querySelectorAll(host)).toHaveLength(2);
});

test('starts every carousel video with a file name, shows progress, and cancels from the same button', async () => {
  embedData({ media: { code: 'ABC123', user: { username: 'alice' }, caption: { text: 'Cats' }, carousel_media: [
    { video_versions: [{ url: 'https://cdn.example/1.mp4' }] }, { video_versions: [{ url: 'https://cdn.example/2.mp4' }] },
  ] } });
  const { row } = threadsPost();
  const { api, emit } = setup();
  const trigger = await attached(row);
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(2));
  expect(api.startDownload).toHaveBeenNthCalledWith(1, 'https://cdn.example/1.mp4', 'b', { fileName: 'alice - Cats [ABC123-1]' }, expect.anything());
  expect(api.startDownload).toHaveBeenNthCalledWith(2, 'https://cdn.example/2.mp4', 'b', { fileName: 'alice - Cats [ABC123-2]' }, expect.anything());

  emit(job({ id: 'job-1', state: 'running', progress: { phase: 'download', percent: 50 } }));
  emit(job({ id: 'job-2', state: 'done' }));
  emit(job({ id: 'other', state: 'running', progress: { phase: 'download', percent: 1 } }));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('running'));
  expect(trigger.textContent).toBe('75%');
  expect(trigger.title).toBe('Downloading 75% — click to cancel');

  trigger.click();
  await vi.waitFor(() => expect(api.cancel).toHaveBeenCalledWith('job-1', expect.anything()));
  expect(api.cancel).toHaveBeenCalledTimes(1);
  // One video finished before the cancel, so its folder can still be opened.
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('done'));
});

test('opens the folder when done and keeps the state when Threads re-renders the post', async () => {
  const first = threadsPost();
  const { api, emit } = setup();
  (await attached(first.row)).click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://cdn.example/v.mp4', 'b', { fileName: 'alice - Funny cat [ABC123]' }, expect.anything(),
  ));
  emit(job({ id: 'job-1', state: 'done' }));

  first.post.remove();
  const again = threadsPost();
  const trigger = await attached(again.row);
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('done'));
  expect(trigger.title).toBe('Downloaded — click to open the folder');
  trigger.click();
  await vi.waitFor(() => expect(api.reveal).toHaveBeenCalledWith('job-1', expect.anything()));
});

test('explains failures and sends setup problems to settings', async () => {
  const { row } = threadsPost({ videos: [''] });
  const { api } = setup();
  const trigger = await attached(row);
  trigger.click();
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('error'));
  expect(trigger.title).toBe('Could not find the video in this post. Open the post and try again. Click to try again.');
  expect(api.startDownload).not.toHaveBeenCalled();

  row.closest('[data-pressable-container]')!.querySelector('video')!.src = 'https://cdn.example/v.mp4';
  api.startDownload.mockImplementationOnce(async (_url, _format, _options, selection) => {
    selection?.onError?.({ code: 'host_not_installed', message: 'missing' });
    return undefined;
  });
  trigger.click();
  await vi.waitFor(() => expect(trigger.title).toBe('Install the ModVidDL host to download videos. Click to open ModVidDL settings.'));
  trigger.click();
  await vi.waitFor(() => expect(api.openSettings).toHaveBeenCalled());
});

test('removes its buttons when the module is disabled and ignores frames', async () => {
  const { row } = threadsPost();
  const { disable } = setup();
  await attached(row);
  await disable();
  expect(document.querySelector(host)).toBeNull();

  const framed = setup(true);
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(framed.api.getTranslations).not.toHaveBeenCalled();
  expect(document.querySelector(host)).toBeNull();
});
