import type { createModuleApi } from '@modviddl/sdk';
import { DownloadPanel } from './panel';
import type { PanelApi, PanelLayout } from './panel';
import { createStrings } from './strings';
import type { Strings } from './strings';
import { videoPage } from './video-url';
import type { VideoPage } from './video-url';

export type YouTubeApi = PanelApi & Pick<ReturnType<typeof createModuleApi>, 'getTranslations' | 'onDisabled' | 'onJobUpdate'>;
const installation = Symbol.for('modviddl.youtube');
const navigationEvents = ['yt-navigate-finish', 'yt-page-data-updated'];
const watchControls = 'ytd-watch-metadata #top-level-buttons-computed';
const watchActions = 'ytd-watch-metadata #actions';
// The Shorts player keeps one action rail and updates it in place when the next Short plays.
const shortsRail = 'ytd-shorts reel-action-bar-view-model';
const legacyShortsActions = 'ytd-reel-video-renderer[is-active] #actions, ytd-reel-video-renderer[is-active] #actions-container';
const shareControl = '#share-button, [id^="share-button-"], [icon="yt-icons:share"], [icon="share"],'
  + ' button[aria-label="Share" i], button[aria-label="分享"], button[aria-label="共享"]';

function anchorFor(document: Document, kind: VideoPage['kind']): HTMLElement | null {
  if (kind === 'shorts') {
    return document.querySelector<HTMLElement>(shortsRail) ?? document.querySelector<HTMLElement>(legacyShortsActions);
  }
  return document.querySelector<HTMLElement>(watchControls) ?? document.querySelector<HTMLElement>(watchActions);
}

export function installYouTube(page: Window & typeof globalThis, api: YouTubeApi): () => void {
  if (page.top !== page) return () => {};

  const document = page.document as Document & { [key: symbol]: (() => void) | undefined };
  const existing = document[installation];
  if (existing) return existing;

  let strings: Strings | undefined;
  let video: VideoPage | undefined;
  let panel: DownloadPanel | undefined;
  let disposed = false;
  const observer = new page.MutationObserver(sync);

  function sync() {
    if (disposed) return;
    observer.disconnect();
    const next = videoPage(new URL(page.location.href));
    if (next?.id !== video?.id || next?.kind !== video?.kind) {
      panel?.dispose();
      panel = undefined;
    }
    video = next;
    if (!video || !strings) return;
    const anchor = anchorFor(document, video.kind);
    if (!anchor) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      return;
    }
    const layout: PanelLayout = video.kind === 'shorts' ? 'rail' : 'row';
    panel ??= new DownloadPanel(page, video.url, api, strings, layout);
    const share = [...anchor.children].find(child => child.matches(shareControl) || child.querySelector(shareControl));
    panel.attach(anchor, share);
    // Watch the whole button row: YouTube can render Share inside a wrapper that is already there (for
    // example when another extension re-renders the like buttons), and can add the preferred row inside
    // the fallback anchor. Ancestors are watched only for replacement, not their unrelated subtrees.
    observer.observe(anchor, { childList: true, subtree: true });
    for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
      observer.observe(parent, { childList: true });
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    panel?.dispose();
    for (const event of navigationEvents) {
      document.removeEventListener(event, sync, true);
      page.removeEventListener(event, windowNavigation);
    }
    unsubscribeJobs();
    unsubscribeDisabled();
    delete document[installation];
  }

  function windowNavigation(event: Event) {
    if (event.target === page) sync();
  }

  document[installation] = dispose;
  const unsubscribeJobs = api.onJobUpdate(job => panel?.updateJob(job));
  const unsubscribeDisabled = api.onDisabled(dispose);
  for (const event of navigationEvents) {
    document.addEventListener(event, sync, true);
    page.addEventListener(event, windowNavigation);
  }
  void api.getTranslations().then(translations => {
    if (disposed) return;
    strings = createStrings(translations);
    sync();
  });
  return dispose;
}
