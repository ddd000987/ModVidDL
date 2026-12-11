// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Job } from '@modviddl/sdk';
import { installHanime1 } from '../src/integration';
import type { Hanime1Api } from '../src/integration';
import { mount, mp4, player } from './fixtures';

const host = 'span[data-modviddl-hanime1]';
const format = 'b';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'yt-dlp', url: mp4('409710', 1080), meta: { moduleId: 'hanime1', tabId: 1 },
    format, options: {}, state: 'queued', createdAt: '2026-12-11T00:00:00Z', updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  };
}

let stop: (() => void) | undefined;
beforeEach(() => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://hanime1.me/watch?v=409710'));
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(isFrame = false, quality: string | undefined = undefined) {
  const view = { document, MutationObserver, getComputedStyle, get top(): unknown { return isFrame ? window : view; } };
  let update: (item: Job) => void = () => {};
  let disabled: () => void | Promise<void> = () => {};
  let count = 0;
  const api = {
    getTranslations: vi.fn<Hanime1Api['getTranslations']>(async () => undefined),
    startDownload: vi.fn<Hanime1Api['startDownload']>(async url => job({ id: `job-${++count}`, url })),
    reveal: vi.fn<Hanime1Api['reveal']>(async () => ({})),
    cancel: vi.fn<Hanime1Api['cancel']>(async id => job({ id, state: 'cancelled' })),
    openSettings: vi.fn<Hanime1Api['openSettings']>(async () => undefined),
    getSettings: vi.fn<Hanime1Api['getSettings']>(async () => (quality ? { quality } : {}) as Record<string, string>),
    onJobUpdate: vi.fn<Hanime1Api['onJobUpdate']>(callback => { update = callback; return vi.fn(); }),
    onDisabled: vi.fn<Hanime1Api['onDisabled']>(callback => { disabled = callback; return vi.fn(); }),
  } satisfies Hanime1Api;
  stop = installHanime1(view as unknown as Window & typeof globalThis, api);
  return { api, emit: (item: Job) => update(item), disable: () => disabled() };
}

const button = (root: ParentNode = document) =>
  root.querySelector(host)?.shadowRoot?.querySelector<HTMLButtonElement>('button.main') ?? undefined;
const shadow = () => document.querySelector(host)!.shadowRoot!;
const items = () => [...shadow().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const attached = (root?: ParentNode) => vi.waitFor(() => {
  const found = button(root);
  if (!found) throw new Error('The button has not been attached');
  return found;
});
const settle = () => new Promise(resolve => setTimeout(resolve, 200));

const menu = () => shadow().querySelector<HTMLElement>('[role="menu"]')!;
const labels = () => items().map(item => item.textContent);
async function choose(trigger: HTMLButtonElement, text: string) {
  trigger.click();
  await vi.waitFor(() => expect(menu().hidden).toBe(false));
  items().find(item => item.textContent?.startsWith(text))!.click();
}

test('puts one button in the Plyr control bar before picture-in-picture without HTML sinks', async () => {
  function rejectHtml(): never { throw new Error('Trusted Types HTML sink used'); }
  vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(rejectHtml);
  vi.spyOn(Element.prototype, 'insertAdjacentHTML').mockImplementation(rejectHtml);
  const page = player();
  mount(page.heading, page.wrapper);
  setup();
  const trigger = await attached(page.bar);
  expect(page.pip.previousElementSibling?.matches(`${host}[data-bar]`)).toBe(true);
  expect(trigger.getAttribute('aria-label')).toBe('Download video — choose a quality');
  await settle();
  expect(document.querySelectorAll(host)).toHaveLength(1);
});

test('starts as an overlay and moves into the control bar once Plyr builds it', async () => {
  const page = player({ controls: false });
  mount(page.wrapper);
  setup();
  await attached(page.plyrBox);
  expect(page.plyrBox.querySelector(`:scope > ${host}[data-overlay]`)).not.toBeNull();
  expect(page.plyrBox.style.position).toBe('relative');
  page.plyrBox.append(page.bar);
  await vi.waitFor(() => expect(page.bar.querySelector(`:scope > ${host}[data-bar]`)).not.toBeNull());
  expect(document.querySelectorAll(host)).toHaveLength(1);
});

test('opens a menu of qualities, marks and focuses the preferred one, and downloads only when one is chosen', async () => {
  const page = player();
  mount(page.heading, page.wrapper);
  const toggled = vi.fn();
  page.plyrBox.addEventListener('click', toggled);
  page.plyrBox.addEventListener('pointerdown', toggled);
  const { api } = setup(false, '720');
  const trigger = await attached(page.bar);
  expect(menu().hidden).toBe(true);

  trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  trigger.click();
  expect(menu().hidden).toBe(false);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(api.startDownload).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(labels()).toEqual(['1080p', '720pDefault', '480p']));
  expect(items()[0]!.getAttribute('aria-label')).toBe('Download 1080p');
  expect(shadow().activeElement).toBe(items()[1]);

  items()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
  expect(shadow().activeElement).toBe(items()[2]);
  items()[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
  expect(shadow().activeElement).toBe(items()[0]);

  // The signed token can change after the menu opens.
  page.video.querySelector('source[size="480"]')!.setAttribute('src', `${mp4('409710', 480)}2`);
  items()[2]!.click();
  expect(menu().hidden).toBe(true);
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledWith(
    `${mp4('409710', 480)}2`, format, { fileName: '[Studio] A title [409710] 480p' }, expect.anything(),
  ));
  expect(toggled).not.toHaveBeenCalled();
});

test('shows progress, cancels from the button, and offers the folder and other qualities when done', async () => {
  const page = player();
  mount(page.wrapper);
  const { api, emit } = setup();
  const trigger = await attached(page.bar);
  await choose(trigger, '1080p');
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(1));
  emit(job({ id: 'job-1', state: 'running', progress: { phase: 'download', percent: 50 } }));
  await vi.waitFor(() => expect(trigger.title).toBe('Downloading 50% — click to cancel'));
  trigger.click();
  expect(menu().hidden).toBe(true);
  await vi.waitFor(() => expect(api.cancel).toHaveBeenCalledWith('job-1', expect.anything()));
  await vi.waitFor(() => expect(trigger.dataset.phase).toBe('idle'));

  await choose(trigger, '720p');
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(2));
  emit(job({ id: 'job-2', state: 'done' }));
  await vi.waitFor(() => expect(trigger.title).toBe('Downloaded — click to open the folder or download another quality'));
  await choose(trigger, 'Open folder');
  await vi.waitFor(() => expect(api.reveal).toHaveBeenCalledWith('job-2', expect.anything()));
  expect(labels()).toEqual([]);
  trigger.click();
  await vi.waitFor(() => expect(labels()).toEqual(['Open folder', '1080pDefault', '720p', '480p']));
});

test('closes the menu on Escape, on clicks outside it, and from the button', async () => {
  const page = player();
  mount(page.wrapper);
  setup();
  const trigger = await attached(page.bar);
  trigger.click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(menu().hidden).toBe(true);
  expect(shadow().activeElement).toBe(trigger);

  trigger.click();
  document.body.click();
  expect(menu().hidden).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  trigger.click();
  trigger.click();
  expect(menu().hidden).toBe(true);
});

test('explains a missing source, job failures and setup problems', async () => {
  const page = player();
  mount(page.wrapper);
  const { api, emit } = setup();
  const trigger = await attached(page.bar);
  for (const source of page.video.querySelectorAll('source')) source.remove();
  page.video.removeAttribute('src');
  trigger.click();
  expect(items()).toEqual([]);
  expect(menu().textContent).toBe('This page has no video to download. Reload the page and try again.');
  document.body.click();

  page.video.setAttribute('src', mp4('409710', 720));
  await choose(trigger, '720p');
  await vi.waitFor(() => expect(api.startDownload).toHaveBeenCalledTimes(1));
  emit(job({ id: 'job-1', state: 'error', error: { code: 'backend_failed', message: '403' } }));
  await vi.waitFor(() => expect(trigger.title).toBe('Hanime1 did not provide this video. Reload the page and try again. Click to try again.'));

  api.startDownload.mockImplementationOnce(async (_url, _format, _options, selection) => {
    selection?.onError?.({ code: 'host_not_installed', message: 'missing' });
    return undefined;
  });
  await choose(trigger, '720p');
  await vi.waitFor(() => expect(trigger.title).toBe('Install the ModVidDL host to download videos. Click to open ModVidDL settings.'));
  trigger.click();
  await vi.waitFor(() => expect(api.openSettings).toHaveBeenCalled());
  expect(menu().hidden).toBe(true);
});

test('removes its button when the module is disabled and ignores frames', async () => {
  const page = player();
  mount(page.wrapper);
  const { disable } = setup();
  const trigger = await attached(page.bar);
  trigger.click();
  await disable();
  expect(document.querySelector(host)).toBeNull();

  const framed = setup(true);
  await settle();
  expect(framed.api.getTranslations).not.toHaveBeenCalled();
  expect(document.querySelector(host)).toBeNull();
});
