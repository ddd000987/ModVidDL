// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import type { Format, Job } from '@modviddl/sdk';
import { installX } from '../src/integration';
import type { XApi } from '../src/integration';
import { mount, playerControls, quoted, xPost } from './fixtures';

const host = '[data-modviddl-x]';
const url = 'https://x.com/someone/status/1001';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'yt-dlp', url, meta: { moduleId: 'x', tabId: 1 },
    format: 'bv*+ba/b', options: {}, state: 'queued', createdAt: '2026-12-11T00:00:00Z', updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  };
}

const format = (height: number): Format => ({ id: `hls-${height}`, ext: 'mp4', kind: 'video', height });

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup({ isFrame = false, quality = '' } = {}) {
  const view = { document, MutationObserver, get top(): unknown { return isFrame ? window : view; } };
  let update: (item: Job) => void = () => {};
  let disabled: () => void | Promise<void> = () => {};
  let count = 0;
  const api = {
    getTranslations: vi.fn<XApi['getTranslations']>(async () => undefined),
    getSettings: vi.fn<XApi['getSettings']>(async () => (quality ? { quality } : {}) as Record<string, string>),
    probe: vi.fn<XApi['probe']>(async () => ({ title: 'post', formats: [format(1080), format(720), format(320)], subtitles: [] })),
    startDownload: vi.fn<XApi['startDownload']>(async address => job({ id: `job-${++count}`, url: address })),
    reveal: vi.fn<XApi['reveal']>(async () => ({})),
    cancel: vi.fn<XApi['cancel']>(async id => job({ id, state: 'cancelled' })),
    openSettings: vi.fn<XApi['openSettings']>(async () => undefined),
    onJobUpdate: vi.fn<XApi['onJobUpdate']>(callback => { update = callback; return vi.fn(); }),
    onDisabled: vi.fn<XApi['onDisabled']>(callback => { disabled = callback; return vi.fn(); }),
  } satisfies XApi;
  stop = installX(view as unknown as Window & typeof globalThis, api);
  return { api, emit: (item: Job) => update(item), disable: () => disabled() };
}

const shadow = (root: ParentNode = document) => root.querySelector(host)?.shadowRoot ?? undefined;
const button = (root?: ParentNode) => shadow(root)?.querySelector<HTMLButtonElement>('button.main') ?? undefined;
const attached = (root?: ParentNode) => vi.waitFor(() => {
  const found = button(root);
  if (!found) throw new Error('The button has not been attached');
  return found;
});
const items = (root?: ParentNode) => [...shadow(root)?.querySelectorAll<HTMLButtonElement>('.menu [role="menuitem"]') ?? []];
const labels = (root?: ParentNode) => items(root).map(item => item.textContent);
const settle = () => new Promise(resolve => setTimeout(resolve, 200));

test('adds a button after the settings button of each control bar, including bars that appear later, without HTML sinks', async () => {
  function rejectHtml(): never { throw new Error('Trusted Types HTML sink used'); }
  vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(rejectHtml);
  vi.spyOn(Element.prototype, 'insertAdjacentHTML').mockImplementation(rejectHtml);
  const first = xPost();
  const text = xPost({ id: '2', media: [] });
  const hidden = xPost({ id: '3', controls: false });
  mount(first.article, text.article, hidden.article);
  setup();
  const controls = first.players[0].controls!;
  const trigger = await attached(controls.end);
  expect(controls.settings.nextElementSibling?.matches(`${host}[data-controls]`)).toBe(true);
  expect(trigger.getAttribute('aria-label')).toBe('Download video — choose a quality');
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  expect(first.bar.querySelector(host)).toBeNull();
  expect(text.article.querySelector(host)).toBeNull();
  expect(hidden.article.querySelector(host)).toBeNull();

  // X mounts the full control bar when the pointer moves over the video.
  const mounted = playerControls();
  hidden.players[0].box.append(mounted.bar);
  await attached(mounted.end);
  await settle();
  expect(document.querySelectorAll(host)).toHaveLength(2);
});

test('lists the qualities from the host, marks the preferred one and downloads the picked one', async () => {
  const { article, players } = xPost();
  mount(article);
  const opened = vi.fn();
  article.addEventListener('click', opened);
  article.addEventListener('pointerdown', opened);
  const { api, emit } = setup({ quality: '720' });
  const end = players[0].controls!.end;
  const trigger = await attached(end);
  trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  trigger.click();
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  await vi.waitFor(() => expect(labels(end)).toEqual(['1080p', '720pDefault', '320p']));
  expect(api.probe).toHaveBeenCalledTimes(1);
  expect(api.probe).toHaveBeenCalledWith(url, expect.objectContaining({ playlistItem: 1 }));
  await vi.waitFor(() => expect(shadow(end)!.activeElement).toBe(items(end)[1]));
  expect(items(end)[1].getAttribute('aria-label')).toBe('Download 720p');

  items(end)[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(shadow(end)!.activeElement).toBe(items(end)[2]);
  items(end)[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(shadow(end)!.activeElement).toBe(items(end)[0]);

  items(end)[1].click();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(url, 'bv*[height<=720]+ba/b[height<=720]/bv*+ba/b',
    { fileName: 'Some One [1001] 720p', playlistItem: 1 }, expect.anything()));
  expect(opened).not.toHaveBeenCalled();

  // The list is kept for the next time.
  emit(job({ id: 'job-1', state: 'done' }));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('done'));
  trigger.click();
  await vi.waitFor(() => expect(labels(end)).toEqual(['Open folder', '1080p', '720pDefault', '320p']));
  expect(api.probe).toHaveBeenCalledTimes(1);
});

test('shows that it is checking, then offers common qualities when the host cannot list them', async () => {
  const { article, players } = xPost();
  mount(article);
  const { api, emit } = setup();
  let finish: (value: undefined) => void = () => {};
  api.probe.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const end = players[0].controls!.end;
  const trigger = await attached(end);
  trigger.click();
  expect(shadow(end)!.querySelector('.note')?.textContent).toBe('Checking the available qualities…');
  expect(shadow(end)!.querySelector('.menu')!.getAttribute('aria-busy')).toBe('true');
  finish(undefined);
  await vi.waitFor(() => expect(labels(end)).toEqual(['Best available', '1080p', '720p', '480p']));
  expect(shadow(end)!.querySelector('.note')?.textContent).toContain('common ones');
  items(end)[0].click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(url, 'bv*+ba/b',
    { fileName: 'Some One [1001]', playlistItem: 1 }, expect.anything()));

  // A failed check is tried again.
  emit(job({ id: 'job-1', state: 'done' }));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('done'));
  trigger.click();
  await vi.waitFor(() => expect(api.probe).toHaveBeenCalledTimes(2));
});

test('asks for each video of a multi-media post separately', async () => {
  const { article, players } = xPost({ media: ['video', 'photo', 'video'] });
  mount(article);
  const { api } = setup();
  const second = await attached(players[1].controls!.end);
  second.click();
  await vi.waitFor(() => expect(api.probe).toHaveBeenCalledWith(url, expect.objectContaining({ playlistItem: 2 })));
  await vi.waitFor(() => expect(items(players[1].controls!.end)).toHaveLength(3));
  items(players[1].controls!.end)[2].click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(url, expect.any(String),
    { fileName: 'Some One [1001] 2 320p', playlistItem: 2 }, expect.anything()));
});

test('closes the menu on Escape, an outside click or a second click', async () => {
  const { article, players } = xPost();
  mount(article);
  setup();
  const end = players[0].controls!.end;
  const trigger = await attached(end);
  const menu = shadow(end)!.querySelector<HTMLElement>('.menu')!;
  trigger.click();
  expect(menu.hidden).toBe(false);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(menu.hidden).toBe(true);
  trigger.click();
  document.body.click();
  expect(menu.hidden).toBe(true);
  trigger.click();
  trigger.click();
  expect(menu.hidden).toBe(true);
});

test('shows progress, cancels, and offers the folder and other qualities when done', async () => {
  const first = xPost();
  mount(first.article);
  const { api, emit } = setup();
  const end = first.players[0].controls!.end;
  const trigger = await attached(end);
  trigger.click();
  await vi.waitFor(() => expect(items(end)).toHaveLength(3));
  items(end)[0].click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(1));
  emit(job({ id: 'job-1', state: 'running', progress: { phase: 'download', percent: 50 } }));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('running'));
  expect(trigger.title).toBe('Downloading 50% — click to cancel');
  trigger.click();
  await vi.waitFor(() => expect(api.cancel).toHaveBeenCalledWith('job-1', expect.anything()));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('idle'));

  trigger.click();
  await vi.waitFor(() => expect(items(end)).toHaveLength(3));
  items(end)[1].click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(2));
  emit(job({ id: 'job-2', state: 'done' }));

  // X re-renders the post; the state stays with the video.
  first.article.remove();
  const again = xPost();
  mount(again.article);
  const againEnd = again.players[0].controls!.end;
  const next = await attached(againEnd);
  await vi.waitFor(() => expect(next.dataset.phase).toBe('done'));
  expect(next.title).toBe('Downloaded — click to open the folder or download another quality');
  next.click();
  await vi.waitFor(() => expect(labels(againEnd)).toEqual(['Open folder', '1080p', '720p', '320p']));
  items(againEnd)[0].click();
  await vi.waitFor(() => expect(api.reveal).toHaveBeenCalledWith('job-2', expect.anything()));
});

test('downloads a GIF at once and opens the folder when done', async () => {
  const single = xPost({ media: ['gif'] });
  const inner = quoted({ media: ['gif'] });
  const outer = xPost({ id: '5', media: [], quote: inner.wrapper });
  mount(single.article, outer.article);
  const { api, emit } = setup();
  const trigger = await attached(single.bar);
  expect(single.share.previousElementSibling?.matches(`${host}[data-actions]`)).toBe(true);
  expect(trigger.getAttribute('aria-label')).toBe('Download video');
  expect(trigger.hasAttribute('aria-haspopup')).toBe(false);
  trigger.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(url, 'bv*+ba/b',
    { fileName: 'Some One [1001]', playlistItem: 1 }, expect.anything()));
  expect(api.probe).not.toHaveBeenCalled();
  emit(job({ id: 'job-1', state: 'done' }));
  await vi.waitFor(() => expect(trigger.title).toBe('Downloaded — click to open the folder'));
  trigger.click();
  await vi.waitFor(() => expect(api.reveal).toHaveBeenCalledWith('job-1', expect.anything()));

  const overlay = await attached(inner.videos[0].parentElement!);
  expect(inner.videos[0].parentElement!.querySelector(`${host}[data-overlay]`)).not.toBeNull();
  overlay.click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith('https://x.com/quoted/status/2002', 'bv*+ba/b',
    { fileName: 'Quoted Name [2002]', playlistItem: 1 }, expect.anything()));
});

test('explains failures and sends setup problems to settings', async () => {
  const { article, players } = xPost();
  mount(article);
  const { api, emit } = setup();
  const end = players[0].controls!.end;
  const trigger = await attached(end);
  trigger.click();
  await vi.waitFor(() => expect(items(end)).toHaveLength(3));
  items(end)[0].click();
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(1));
  emit(job({ id: 'job-1', state: 'error', error: { code: 'backend_failed', message: 'login required' } }));
  await vi.waitFor(() => expect(trigger.title).toBe(
    'X did not provide this video. Videos that need you to sign in to X cannot be downloaded yet. Click to try again.'));

  api.startDownload.mockImplementationOnce(async (_url, _format, _options, selection) => {
    selection?.onError?.({ code: 'host_not_installed', message: 'missing' });
    return undefined;
  });
  trigger.click();
  await vi.waitFor(() => expect(items(end)).toHaveLength(3));
  items(end)[0].click();
  await vi.waitFor(() => expect(trigger.title).toBe('Install the ModVidDL host to download videos. Click to open ModVidDL settings.'));
  trigger.click();
  await vi.waitFor(() => expect(api.openSettings).toHaveBeenCalled());
});

test('removes its buttons when the module is disabled and ignores frames', async () => {
  const { article, players } = xPost();
  mount(article);
  const { disable } = setup();
  const trigger = await attached(players[0].controls!.end);
  trigger.click();
  await disable();
  expect(document.querySelector(host)).toBeNull();

  const framed = setup({ isFrame: true });
  await settle();
  expect(framed.api.getTranslations).not.toHaveBeenCalled();
  expect(document.querySelector(host)).toBeNull();
});
