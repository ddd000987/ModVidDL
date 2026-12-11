// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import type { Job } from '@modviddl/sdk';
import { installReddit } from '../src/integration';
import type { RedditApi } from '../src/integration';
import { mount, newPost, oldPost } from './fixtures';

const host = 'span[data-modviddl-reddit]';
const format = 'bv*+ba/b';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'yt-dlp', url: 'https://www.reddit.com/comments/abc123/', meta: { moduleId: 'reddit', tabId: 1 },
    format, options: {}, state: 'queued', createdAt: '2026-12-11T00:00:00Z', updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(isFrame = false) {
  const view = { document, MutationObserver, getComputedStyle, get top(): unknown { return isFrame ? window : view; } };
  let update: (item: Job) => void = () => {};
  let disabled: () => void | Promise<void> = () => {};
  let count = 0;
  const api = {
    getTranslations: vi.fn<RedditApi['getTranslations']>(async () => undefined),
    startDownload: vi.fn<RedditApi['startDownload']>(async url => job({ id: `job-${++count}`, url })),
    reveal: vi.fn<RedditApi['reveal']>(async () => ({})),
    cancel: vi.fn<RedditApi['cancel']>(async id => job({ id, state: 'cancelled' })),
    openSettings: vi.fn<RedditApi['openSettings']>(async () => undefined),
    onJobUpdate: vi.fn<RedditApi['onJobUpdate']>(callback => { update = callback; return vi.fn(); }),
    onDisabled: vi.fn<RedditApi['onDisabled']>(callback => { disabled = callback; return vi.fn(); }),
  } satisfies RedditApi;
  stop = installReddit(view as unknown as Window & typeof globalThis, api);
  return { api, emit: (item: Job) => update(item), disable: () => disabled() };
}

const button = (root: ParentNode = document) =>
  root.querySelector(host)?.shadowRoot?.querySelector('button') ?? undefined;
const attached = (root?: ParentNode) => vi.waitFor(() => {
  const found = button(root);
  if (!found) throw new Error('The button has not been attached');
  return found;
});
const settle = () => new Promise(resolve => setTimeout(resolve, 200));

test('puts an overlay over each new Reddit player, including posts that appear later, without HTML sinks', async () => {
  function rejectHtml(): never { throw new Error('Trusted Types HTML sink used'); }
  vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(rejectHtml);
  vi.spyOn(Element.prototype, 'insertAdjacentHTML').mockImplementation(rejectHtml);
  const first = newPost();
  const image = newPost({ id: 'img1', video: false });
  mount(first.post, image.post);
  setup();
  const trigger = await attached(first.media);
  expect(first.media.querySelector(`:scope > ${host}[data-overlay]`)).not.toBeNull();
  expect(first.media.style.position).toBe('relative');
  expect(trigger.getAttribute('aria-label')).toBe('Download video');
  expect(image.post.querySelector(host)).toBeNull();

  const later = newPost({ id: 'later1' });
  mount(later.post);
  await attached(later.media);
  await settle();
  expect(document.querySelectorAll(host)).toHaveLength(2);
});

test('starts the post through yt-dlp with a file name, shows progress, and cancels from the same button', async () => {
  const { post, media } = newPost();
  mount(post);
  const { api, emit } = setup();
  const trigger = await attached(media);
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://v.redd.it/vabc123/HLSPlaylist.m3u8?a=token&f=sd', format, { fileName: 'A funny cat [abc123]' }, expect.anything(),
  ));

  emit(job({ id: 'job-1', state: 'running', progress: { phase: 'download', percent: 50 } }));
  emit(job({ id: 'other', state: 'running', progress: { phase: 'download', percent: 1 } }));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('running'));
  expect(trigger.title).toBe('Downloading 50% — click to cancel');

  trigger.click();
  await vi.waitFor(() => expect(api.cancel).toHaveBeenCalledWith('job-1', expect.anything()));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('idle'));
});

test('adds a list item after share on old Reddit', async () => {
  const { thing, buttons } = oldPost();
  mount(thing);
  const { api } = setup();
  const trigger = await attached(buttons);
  const item = buttons.querySelector('li[data-modviddl-reddit-item]');
  expect(item?.previousElementSibling?.classList.contains('share')).toBe(true);
  expect(item?.querySelector(`${host}[data-list]`)).not.toBeNull();
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    'https://v.redd.it/vdef456/HLSPlaylist.m3u8', format, { fileName: 'Old school clip [def456]' }, expect.anything(),
  ));
  await settle();
  expect(buttons.querySelectorAll('li[data-modviddl-reddit-item]')).toHaveLength(1);
});

test('keeps clicks on the button away from the post', async () => {
  const { post, media } = newPost();
  mount(post);
  const opened = vi.fn();
  post.addEventListener('click', opened);
  post.addEventListener('pointerdown', opened);
  const { api } = setup();
  const trigger = await attached(media);
  trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalled());
  expect(opened).not.toHaveBeenCalled();
});

test('opens the folder when done and keeps the state when Reddit re-renders the post', async () => {
  const first = newPost();
  mount(first.post);
  const { api, emit } = setup();
  (await attached(first.media)).click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalled());
  emit(job({ id: 'job-1', state: 'done' }));

  first.post.remove();
  const again = newPost();
  mount(again.post);
  const trigger = await attached(again.media);
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('done'));
  expect(trigger.title).toBe('Downloaded — click to open the folder');
  trigger.click();
  await vi.waitFor(() => expect(api.reveal).toHaveBeenCalledWith('job-1', expect.anything()));
});

test('explains failures and sends setup problems to settings', async () => {
  const { post, media } = newPost();
  mount(post);
  const { api, emit } = setup();
  const trigger = await attached(media);
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(1));
  emit(job({ id: 'job-1', state: 'error', error: { code: 'backend_failed', message: 'login required' } }));
  await vi.waitFor(() => expect(trigger.title).toBe('Reddit did not provide this video. Videos that need you to sign in to '
    + 'Reddit, such as NSFW posts, cannot be downloaded yet. Click to try again.'));

  api.startDownload.mockImplementationOnce(async (_url, _format, _options, selection) => {
    selection?.onError?.({ code: 'host_not_installed', message: 'missing' });
    return undefined;
  });
  trigger.click();
  await vi.waitFor(() => expect(trigger.title).toBe('Install the ModVidDL host to download videos. Click to open ModVidDL settings.'));
  trigger.click();
  await vi.waitFor(() => expect(api.openSettings).toHaveBeenCalled());
});

test('removes its buttons and list items when the module is disabled and ignores frames', async () => {
  const fresh = newPost();
  const old = oldPost();
  mount(fresh.post, old.thing);
  const { disable } = setup();
  await attached(fresh.media);
  await attached(old.buttons);
  await disable();
  expect(document.querySelector(host)).toBeNull();
  expect(document.querySelector('[data-modviddl-reddit-item]')).toBeNull();

  const framed = setup(true);
  await settle();
  expect(framed.api.getTranslations).not.toHaveBeenCalled();
  expect(document.querySelector(host)).toBeNull();
});
