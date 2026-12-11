import type { createModuleApi, Job } from '@modviddl/sdk';
import { VideoDownload } from './download';
import type { DownloadApi } from './download';
import { hostAttribute, videoFor, videoKey } from './post';
import { createStrings } from './strings';
import type { Strings } from './strings';

export type XApi = DownloadApi & Pick<ReturnType<typeof createModuleApi>, 'getTranslations' | 'onDisabled' | 'onJobUpdate'>;
const installation = Symbol.for('modviddl.x');
// X changes the DOM constantly while scrolling; scan at most this often.
const scanDelay = 150;
const recentLimit = 50;

export function installX(page: Window & typeof globalThis, api: XApi): () => void {
  if (page.top !== page) return () => {};

  const document = page.document as Document & { [key: symbol]: (() => void) | undefined };
  const existing = document[installation];
  if (existing) return existing;

  let strings: Strings | undefined;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Keyed by post and media position so a video keeps its state when X re-renders it or the user navigates back.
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
    for (const video of document.querySelectorAll('video')) {
      // Cheap check first: an overlay button sits next to the video.
      if (video.parentElement?.querySelector(`:scope > [${hostAttribute}]`)) continue;
      const found = videoFor(video);
      if (!found || found.place.container.querySelector(`:scope > [${hostAttribute}]`)) continue;
      const key = videoKey(found);
      let download = downloads.get(key);
      if (!download) {
        const { user, id, index, name, gif } = found;
        download = new VideoDownload(document, api, strings, { user, id, index, name, gif }, id => recent.get(id));
        downloads.set(key, download);
      }
      download.attach(found.place, found.video);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    if (timer !== undefined) clearTimeout(timer);
    for (const download of downloads.values()) download.dispose();
    for (const host of document.querySelectorAll(`[${hostAttribute}]`)) host.remove();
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
