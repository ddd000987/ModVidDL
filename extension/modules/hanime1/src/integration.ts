import type { createModuleApi, Job } from '@modviddl/sdk';
import { VideoDownload } from './download';
import type { DownloadApi } from './download';
import { findVideo } from './page';
import { createStrings } from './strings';
import type { Strings } from './strings';

export type Hanime1Api = DownloadApi & Pick<ReturnType<typeof createModuleApi>, 'getTranslations' | 'onDisabled' | 'onJobUpdate'>;
const installation = Symbol.for('modviddl.hanime1');
// Plyr wraps the player after the page loads; scan at most this often.
const scanDelay = 150;
const recentLimit = 50;


export function installHanime1(page: Window & typeof globalThis, api: Hanime1Api): () => void {
  if (page.top !== page) return () => {};

  const document = page.document as Document & { [key: symbol]: (() => void) | undefined };
  const existing = document[installation];
  if (existing) return existing;

  let strings: Strings | undefined;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Keyed by video so a video keeps its state if the page replaces the player.
  const downloads = new Map<string, VideoDownload>();
  const recent = new Map<string, Job>();
  // Only the buttons this installation placed; another copy of the script must not lose its own.
  const hosts = new Set<HTMLElement>();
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
    const found = findVideo(document);
    if (!found || [...hosts].some(host => host.parentElement === found.place.container)) return;
    let download = downloads.get(found.id);
    if (!download) {
      const { id, title, player } = found;
      download = new VideoDownload(document, api, strings, { id, title, player }, id => recent.get(id));
      downloads.set(found.id, download);
    }
    // Plyr builds its controls after the page loads, which leaves an earlier overlay behind.
    for (const host of hosts) host.remove();
    hosts.clear();
    hosts.add(download.attach(found.place));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    if (timer !== undefined) clearTimeout(timer);
    for (const download of downloads.values()) download.dispose();
    for (const host of hosts) host.remove();
    hosts.clear();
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
