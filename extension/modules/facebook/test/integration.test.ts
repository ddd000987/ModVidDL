// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import type { Job } from '@modviddl/sdk';
import { installFacebook } from '../src/integration';
import type { FacebookApi } from '../src/integration';
import { embedData, facebookPost, reelsItem } from './fixtures';

const host = '[data-modviddl-facebook]';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'yt-dlp', url: 'https://video.example/v.mp4', meta: { moduleId: 'facebook', tabId: 1 },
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
    getTranslations: vi.fn<FacebookApi['getTranslations']>(async () => undefined),
    startDownload: vi.fn<FacebookApi['startDownload']>(async url => job({ id: `job-${++count}`, url })),
    reveal: vi.fn<FacebookApi['reveal']>(async () => ({})),
    cancel: vi.fn<FacebookApi['cancel']>(async id => job({ id, state: 'cancelled' })),
    openSettings: vi.fn<FacebookApi['openSettings']>(async () => undefined),
    onJobUpdate: vi.fn<FacebookApi['onJobUpdate']>(callback => { update = callback; return vi.fn(); }),
    onDisabled: vi.fn<FacebookApi['onDisabled']>(callback => { disabled = callback; return vi.fn(); }),
  } satisfies FacebookApi;
  stop = installFacebook(view as unknown as Window & typeof globalThis, api);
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
  const first = facebookPost();
  const photo = facebookPost({ id: '2', videos: [] });
  setup();
  const trigger = await attached(first.row);
  expect(first.share.nextElementSibling?.matches(host)).toBe(true);
  expect(trigger.getAttribute('aria-label')).toBe('Download video');
  expect(photo.row.querySelector(host)).toBeNull();

  const later = facebookPost({ id: '3' });
  await attached(later.row);
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(document.querySelectorAll(host)).toHaveLength(2);
});

test('starts the embedded file with a file name, shows progress, and cancels from the same button', async () => {
  embedData({ id: '1001', owner: { id: '9', name: 'Some Page' }, browser_native_hd_url: 'https://video.example/hd.mp4' });
  const { row } = facebookPost();
  const { api, emit } = setup();
  const trigger = await attached(row);
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://video.example/hd.mp4', 'b', { fileName: 'Some Page [1001]' }, expect.anything(),
  ));

  emit(job({ id: 'job-1', state: 'running', progress: { phase: 'download', percent: 50 } }));
  emit(job({ id: 'other', state: 'running', progress: { phase: 'download', percent: 1 } }));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('running'));
  expect(trigger.textContent).toBe('50%');
  expect(trigger.title).toBe('Downloading 50% — click to cancel');

  trigger.click();
  await vi.waitFor(() => expect(api.cancel).toHaveBeenCalledWith('job-1', expect.anything()));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('idle'));
});

test('lets yt-dlp resolve the video page when the page only plays a blob', async () => {
  const { row } = facebookPost();
  const { api } = setup();
  (await attached(row)).click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://www.facebook.com/watch/?v=1001', 'bv*+ba/b', {}, expect.anything(),
  ));
});

test('joins the Reels viewer column after share and downloads the reel in view', async () => {
  const { item, share } = reelsItem();
  vi.spyOn(item, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: innerHeight } as DOMRect);
  history.replaceState(null, '', '/reel/888/');
  const { api } = setup();
  const trigger = await attached(item);
  expect(share.nextElementSibling?.matches(`${host}[data-column]`)).toBe(true);
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://www.facebook.com/watch/?v=888', 'bv*+ba/b', {}, expect.anything(),
  ));
  history.replaceState(null, '', '/');
});

test('opens the folder when done and keeps the state when Facebook re-renders the post', async () => {
  const first = facebookPost({ videos: ['https://video.example/v.mp4'] });
  const { api, emit } = setup();
  (await attached(first.row)).click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://video.example/v.mp4', 'b', { fileName: 'Facebook video [1001]' }, expect.anything(),
  ));
  emit(job({ id: 'job-1', state: 'done' }));

  first.post.remove();
  const again = facebookPost({ videos: ['https://video.example/v.mp4'] });
  const trigger = await attached(again.row);
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('done'));
  expect(trigger.title).toBe('Downloaded — click to open the folder');
  trigger.click();
  await vi.waitFor(() => expect(api.reveal).toHaveBeenCalledWith('job-1', expect.anything()));
});

test('explains failures and sends setup problems to settings', async () => {
  const { row, post } = facebookPost({ link: '', videos: [''] });
  const { api } = setup();
  const trigger = await attached(row);
  trigger.click();
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('error'));
  expect(trigger.title).toBe('Could not find the video in this post. Open the post and try again. Click to try again.');
  expect(api.startDownload).not.toHaveBeenCalled();

  post.querySelector('video')!.src = 'https://video.example/v.mp4';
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
  const { row } = facebookPost();
  const { disable } = setup();
  await attached(row);
  await disable();
  expect(document.querySelector(host)).toBeNull();

  const framed = setup(true);
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(framed.api.getTranslations).not.toHaveBeenCalled();
  expect(document.querySelector(host)).toBeNull();
});
