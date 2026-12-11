// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import type { Job, ProbeResult } from '@modviddl/sdk';
import { installYouTube } from '../src/integration';
import type { YouTubeApi } from '../src/integration';

const watchUrl = 'https://www.youtube.com/watch?v=first';
const trigger = '.trigger';
const panel = '.panel';
const host = '[data-modviddl-youtube]';

const probe: ProbeResult = {
  title: 'Video', formats: [
    { id: 'v', ext: 'mp4', kind: 'video', height: 1080, fps: 60, sizeBytes: 5_000_000, sizeApprox: true },
    { id: 'a', ext: 'm4a', kind: 'audio', sizeBytes: 100_000 },
  ],
  subtitles: [
    { lang: 'ja', name: 'Japanese', auto: true },
    { lang: 'en', name: 'English', auto: false },
  ],
};

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'yt-dlp', url: watchUrl, meta: { moduleId: 'youtube', tabId: 1 },
    format: 'best', options: {}, state: 'queued', title: 'Video',
    createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z', ...overrides,
  };
}

function watchAnchor(fallback = false) {
  const metadata = document.createElement('ytd-watch-metadata');
  const anchor = document.createElement('div');
  anchor.id = fallback ? 'actions' : 'top-level-buttons-computed';
  const share = document.createElement('button');
  share.id = 'share-button';
  const more = document.createElement('button');
  anchor.append(share, more);
  metadata.append(anchor);
  document.body.append(metadata);
  return { anchor, share, metadata };
}

function shortsRail() {
  const shorts = document.createElement('ytd-shorts');
  const bar = document.createElement('reel-action-bar-view-model');
  const share = document.createElement('button-view-model');
  const shareButton = document.createElement('button');
  shareButton.setAttribute('aria-label', 'Share');
  share.append(shareButton);
  bar.append(document.createElement('like-button-view-model'), share, document.createElement('button-view-model'));
  shorts.append(bar);
  document.body.append(shorts);
  return { bar, share };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(url = watchUrl, isFrame = false) {
  let location = new URL(url);
  const view = {
    document, MutationObserver, get top(): unknown { return isFrame ? window : view; },
    get location() { return location; },
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    innerHeight: 800, innerWidth: 1200,
  };
  let update: (item: Job) => void = () => {};
  let disabled: () => void | Promise<void> = () => {};
  const api = {
    getTranslations: vi.fn<YouTubeApi['getTranslations']>(async () => undefined),
    getSettings: vi.fn<YouTubeApi['getSettings']>(async () => ({ quality: '1080', subtitleLang: 'en', embedSubtitles: true })),
    probe: vi.fn<YouTubeApi['probe']>(async () => probe),
    startDownload: vi.fn<YouTubeApi['startDownload']>(async () => job()),
    reveal: vi.fn<YouTubeApi['reveal']>(async () => ({})),
    cancel: vi.fn<YouTubeApi['cancel']>(async id => job({ id, state: 'cancelled', updatedAt: '2026-12-10T00:00:09Z' })),
    openSettings: vi.fn<YouTubeApi['openSettings']>(async () => undefined),
    onJobUpdate: vi.fn<YouTubeApi['onJobUpdate']>(callback => { update = callback; return vi.fn(); }),
    onDisabled: vi.fn<YouTubeApi['onDisabled']>(callback => { disabled = callback; return vi.fn(); }),
  } satisfies YouTubeApi;
  const page = view as unknown as Window & typeof globalThis;
  stop = installYouTube(page, api);
  return {
    api, page,
    navigate(path: string, event = 'yt-navigate-finish') {
      location = new URL(path, watchUrl);
      document.dispatchEvent(new Event(event));
    },
    emit: (item: Job) => update(item),
    disable: () => disabled(),
  };
}

async function shadowRoot(): Promise<ShadowRoot> {
  return vi.waitFor(() => {
    const shadow = document.querySelector<HTMLElement>(host)?.shadowRoot;
    if (!shadow) throw new Error('The panel has not been attached');
    return shadow;
  });
}

const click = (shadow: ShadowRoot, selector: string) => shadow.querySelector<HTMLButtonElement>(selector)!.click();
const submit = (shadow: ShadowRoot) => shadow.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));

test('waits for the anchor, inserts after Share once, and reattaches on navigation without HTML sinks', async () => {
  function rejectHtml(): never { throw new Error('Trusted Types HTML sink used'); }
  const markup = vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(rejectHtml);
  const outer = vi.spyOn(Element.prototype, 'outerHTML', 'set').mockImplementation(rejectHtml);
  const adjacent = vi.spyOn(Element.prototype, 'insertAdjacentHTML').mockImplementation(rejectHtml);
  const { api, page, navigate } = setup();
  await Promise.resolve();
  expect(document.querySelector(host)).toBeNull();
  const first = watchAnchor();
  const shadow = await shadowRoot();
  expect(first.share.nextElementSibling).toBe(shadow.host);

  installYouTube(page, api);
  document.dispatchEvent(new Event('yt-page-data-updated'));
  expect(document.querySelectorAll(host)).toHaveLength(1);
  click(shadow, trigger);
  expect(shadow.querySelector<HTMLElement>(panel)?.hidden).toBe(false);

  first.metadata.remove();
  navigate('/watch?v=second');
  const second = watchAnchor(true);
  const nextShadow = await shadowRoot();
  expect(nextShadow.host).not.toBe(shadow.host);
  expect(second.share.nextElementSibling).toBe(nextShadow.host);
  expect(nextShadow.querySelector<HTMLElement>(panel)?.hidden).toBe(true);
  click(nextShadow, trigger);
  await vi.waitFor(() => expect(api.probe).toHaveBeenLastCalledWith(
    'https://www.youtube.com/watch?v=second', expect.anything(),
  ));

  document.body.click();
  expect(nextShadow.querySelector<HTMLElement>(panel)?.hidden).toBe(true);
  click(nextShadow, trigger);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(nextShadow.querySelector<HTMLElement>(panel)?.hidden).toBe(true);
  expect(api.getTranslations).toHaveBeenCalledTimes(1);
  expect(markup).not.toHaveBeenCalled();
  expect(outer).not.toHaveBeenCalled();
  expect(adjacent).not.toHaveBeenCalled();
});

test('moves after Share when its button renders later inside an existing wrapper', async () => {
  setup();
  const metadata = document.createElement('ytd-watch-metadata');
  const anchor = document.createElement('div');
  anchor.id = 'top-level-buttons-computed';
  const like = document.createElement('segmented-like-dislike-button-view-model');
  anchor.append(like);
  metadata.append(anchor);
  document.body.append(metadata);
  const shadow = await shadowRoot();
  expect(like.nextElementSibling).toBe(shadow.host);

  const wrapper = document.createElement('yt-button-view-model');
  anchor.append(wrapper);
  await Promise.resolve();
  const share = document.createElement('button');
  share.setAttribute('aria-label', 'Share');
  wrapper.append(share);
  await vi.waitFor(() => expect(wrapper.nextElementSibling).toBe(shadow.host));
  expect(document.querySelectorAll(host)).toHaveLength(1);
});

test('switches to the Shorts rail and ignores non-watch pages', async () => {
  const { navigate } = setup();
  watchAnchor();
  await shadowRoot();
  navigate('/feed/subscriptions');
  expect(document.querySelector(host)).toBeNull();
  navigate('/shorts/short-id', 'yt-page-data-updated');
  const { share } = shortsRail();
  const rail = await shadowRoot();
  expect(share.nextElementSibling).toBe(rail.host);
  expect((rail.host as HTMLElement).dataset.layout).toBe('rail');

  // The rail is reused for the next Short; the button is rebuilt for the new video in the same place.
  navigate('/shorts/next-id');
  await vi.waitFor(() => expect(document.querySelector(host)).not.toBe(rail.host));
  expect(share.nextElementSibling).toBe(document.querySelector(host));
  expect(document.querySelectorAll(host)).toHaveLength(1);
});

test('opens the Shorts panel beside the rail instead of over it', async () => {
  const { navigate } = setup();
  navigate('/shorts/short-id');
  shortsRail();
  const shadow = await shadowRoot();
  const button = shadow.querySelector(trigger)!;
  const panelElement = shadow.querySelector<HTMLElement>(panel)!;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this === button) return DOMRect.fromRect({ x: 1000, y: 600, width: 48, height: 70 });
    if (this === panelElement) return DOMRect.fromRect({ width: 340, height: 300 });
    return DOMRect.fromRect();
  });
  click(shadow, trigger);
  expect(panelElement.style.left).toBe('652px');
  expect(panelElement.style.top).toBe('600px');
  expect(panelElement.style.bottom).toBe('auto');
});

test('falls back to the older Shorts renderer and ignores frames', async () => {
  const { navigate } = setup();
  navigate('/shorts/short-id', 'yt-page-data-updated');
  const reel = document.createElement('ytd-reel-video-renderer');
  reel.setAttribute('is-active', '');
  const rail = document.createElement('div');
  rail.id = 'actions';
  reel.append(rail);
  document.body.append(reel);
  expect((await shadowRoot()).host.parentElement).toBe(rail);
  stop?.();
  const { api } = setup(watchUrl, true);
  watchAnchor();
  expect(api.getTranslations).not.toHaveBeenCalled();
  expect(document.querySelector(host)).toBeNull();
});

test('cleans up on disable and re-injects without a page reload', async () => {
  const { page, api, disable } = setup();
  watchAnchor();
  const shadow = await shadowRoot();
  await disable();
  expect(document.querySelector(host)).toBeNull();
  stop = installYouTube(page, api);
  const reattached = await shadowRoot();
  expect(reattached.host).not.toBe(shadow.host);
  expect(document.querySelectorAll(host)).toHaveLength(1);
});

test('starts video and audio jobs with the selected options and shows updates and reveal', async () => {
  const { api, emit } = setup();
  watchAnchor();
  const shadow = await shadowRoot();
  click(shadow, trigger);
  await vi.waitFor(() => expect(shadow.querySelector('input:checked')).toHaveProperty('value', '1080'));
  expect(shadow.querySelector('.estimate')?.textContent).toMatch(/^~/);
  expect([...shadow.querySelectorAll('select option')].map(option => option.textContent))
    .toEqual(['English', 'Japanese (auto)']);
  submit(shadow);
  expect(api.startDownload).toHaveBeenCalledWith(watchUrl, expect.stringContaining('[ext=mp4]'),
    { subtitles: ['en'], embedSubtitles: true }, expect.anything());
  await vi.waitFor(() => expect(shadow.querySelector('.job')?.textContent).toContain('Queued'));

  emit(job({ state: 'running', progress: { phase: 'download', percent: 42.5, speedBps: 2_000_000, etaSec: 5 } }));
  expect(shadow.querySelector('.job')?.textContent).toContain('42.5% · 2 MB/s · 5 sec remaining');
  emit(job({ state: 'running', progress: { phase: 'postprocess' } }));
  expect(shadow.querySelector('.job')?.textContent).toContain('Processing…');
  emit(job({ state: 'done', outputFile: 'C:\\Downloads\\video.mp4' }));
  click(shadow, '.job button');
  expect(api.reveal).toHaveBeenCalledWith('job-1', expect.anything());

  api.startDownload.mockResolvedValueOnce(job({ id: 'job-2' }));
  const mp3 = shadow.querySelector<HTMLInputElement>('input[value=mp3]')!;
  mp3.checked = true;
  mp3.dispatchEvent(new Event('change', { bubbles: true }));
  expect(shadow.querySelector<HTMLSelectElement>('select')?.closest('fieldset')?.hidden).toBe(true);
  submit(shadow);
  expect(api.startDownload).toHaveBeenLastCalledWith(watchUrl, 'ba/b', { audioOnly: 'mp3' }, expect.anything());
  await vi.waitFor(() => expect(shadow.querySelectorAll('.job')).toHaveLength(2));
});

test('shows the starting state on the button, then scrolls to and flashes the new download', async () => {
  const { api } = setup();
  watchAnchor();
  const shadow = await shadowRoot();
  click(shadow, trigger);
  await vi.waitFor(() => expect(shadow.querySelector('input:checked')).toHaveProperty('value', '1080'));
  let resolve: (value: Job) => void = () => {};
  api.startDownload.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const panelElement = shadow.querySelector<HTMLElement>(panel)!;
  const scrollTo = vi.fn();
  panelElement.scrollTo = scrollTo;
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60);
  Object.defineProperty(panelElement, 'clientHeight', { configurable: true, value: 300 });

  submit(shadow);
  const button = shadow.querySelector<HTMLButtonElement>('.submit')!;
  expect(button.disabled).toBe(true);
  expect(button.classList.contains('busy')).toBe(true);
  expect(button.textContent).toBe('Starting download…');
  expect(shadow.querySelector('.notice')?.textContent).toBe('');

  resolve(job());
  await vi.waitFor(() => expect(shadow.querySelector('.job')?.classList.contains('new')).toBe(true));
  expect(scrollTo).toHaveBeenCalledWith({ top: 168, behavior: 'smooth' });
  expect(button.disabled).toBe(false);
  expect(button.classList.contains('busy')).toBe(false);
  expect(button.textContent).toBe('Download');
});

test('cancels an active download from its row and reports a failed cancel', async () => {
  const { api, emit } = setup();
  watchAnchor();
  const shadow = await shadowRoot();
  click(shadow, trigger);
  await vi.waitFor(() => expect(shadow.querySelector('input:checked')).not.toBeNull());
  submit(shadow);
  await vi.waitFor(() => expect(shadow.querySelector('.job')?.textContent).toContain('Queued'));
  const cancelButton = () => shadow.querySelector<HTMLButtonElement>('.job button');

  api.cancel.mockImplementationOnce(async (_id, options) => {
    options?.onError?.({ code: 'not_found', message: 'Unknown job' });
    return undefined;
  });
  cancelButton()!.click();
  await vi.waitFor(() => expect(shadow.querySelector('.notice')?.textContent).toBe('Could not cancel the download.'));
  expect(cancelButton()?.disabled).toBe(false);

  let finish: (value: Job) => void = () => {};
  api.cancel.mockReturnValueOnce(new Promise(done => { finish = done; }));
  cancelButton()!.click();
  expect(api.cancel).toHaveBeenLastCalledWith('job-1', expect.anything());
  expect(cancelButton()?.disabled).toBe(true);
  // A progress update while the request is in flight must not re-enable the button.
  emit(job({ state: 'running', progress: { phase: 'download', percent: 10 }, updatedAt: '2026-12-10T00:00:05Z' }));
  expect(cancelButton()?.disabled).toBe(true);
  cancelButton()!.click();
  expect(api.cancel).toHaveBeenCalledTimes(2);

  finish(job({ state: 'cancelled', updatedAt: '2026-12-10T00:00:09Z' }));
  await vi.waitFor(() => expect(shadow.querySelector('.job')?.textContent).toContain('Download cancelled'));
  expect(cancelButton()).toBeNull();
});

test('shows localized setup errors and routes the Settings action', async () => {
  const { api } = setup();
  api.probe.mockImplementationOnce(async (_url, options) => {
    options?.onError?.({ code: 'component_missing', message: 'Private native details' });
    return undefined;
  });
  watchAnchor();
  const shadow = await shadowRoot();
  click(shadow, trigger);
  await vi.waitFor(() => expect(shadow.querySelector('.notice')?.textContent).toContain('A required download component is missing'));
  expect(shadow.querySelector('.notice')?.textContent).not.toContain('Private native details');
  click(shadow, '.notice button');
  expect(api.openSettings).toHaveBeenCalledOnce();
});
