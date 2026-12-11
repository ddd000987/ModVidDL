import type { createModuleApi, Job } from '@modviddl/sdk';
import { VideoDownload } from './download';
import type { DownloadApi } from './download';
import { findVideos, hostAttribute, itemAttribute } from './post';
import type { RedditVideo } from './post';
import { createStrings } from './strings';
import type { Strings } from './strings';

export type RedditApi = DownloadApi & Pick<ReturnType<typeof createModuleApi>, 'getTranslations' | 'onDisabled' | 'onJobUpdate'>;
const installation = Symbol.for('modviddl.reddit');
// Reddit adds posts while scrolling; scan at most this often.
const scanDelay = 150;
const recentLimit = 50;

function placed(video: RedditVideo): boolean {
  const { container, kind } = video.place;
  return Boolean(container.querySelector(kind === 'overlay' ? `:scope > [${hostAttribute}]` : `:scope > [${itemAttribute}]`));
}

export function installReddit(page: Window & typeof globalThis, api: RedditApi): () => void {
  if (page.top !== page) return () => {};

  const document = page.document as Document & { [key: symbol]: (() => void) | undefined };
  const existing = document[installation];
  if (existing) return existing;

  let strings: Strings | undefined;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Keyed by post so a video keeps its state when Reddit re-renders it or the user navigates back.
  const downloads = new Map<string, VideoDownload>();
  const recent = new Map<string, Job>();
  const observer = new page.MutationObserver(schedule);

  function schedule() {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      scan();
    }, scanDelay);
  }

  function scan() {
    if (disposed || !strings) return;
    for (const found of findVideos(document)) {
      if (placed(found)) continue;
      let download = downloads.get(found.id);
      if (!download) {
        const { id, title, subreddit, stream } = found;
        download = new VideoDownload(document, api, strings, { id, title, subreddit, stream }, id => recent.get(id));
        downloads.set(found.id, download);
      }
      download.attach(found.place);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    if (timer !== undefined) clearTimeout(timer);
    for (const element of document.querySelectorAll(`[${itemAttribute}], [${hostAttribute}]`)) element.remove();
    unsubscribeJobs();
    unsubscribeDisabled();
    delete document[installation];
  }

  document[installation] = dispose;
  const unsubscribeJobs = api.onJobUpdate(job => {
    recent.delete(job.id);
    recent.set(job.id, job);
    if (recent.size > recentLimit) recent.delete(recent.keys().next().value!);
    for (const download of downloads.values()) download.updateJob(job);
  });
  const unsubscribeDisabled = api.onDisabled(dispose);
  void api.getTranslations().then(translations => {
    if (disposed) return;
    strings = createStrings(translations);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    scan();
  });
  return dispose;
}
