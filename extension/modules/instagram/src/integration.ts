import type { createModuleApi, Job } from '@modviddl/sdk';
import { PostDownload } from './download';
import type { DownloadApi } from './download';
import { hostAttribute, postFor } from './post';
import { createStrings } from './strings';
import type { Strings } from './strings';

export type InstagramApi = DownloadApi & Pick<ReturnType<typeof createModuleApi>, 'getTranslations' | 'onDisabled' | 'onJobUpdate'>;
const installation = Symbol.for('modviddl.instagram');
// Instagram changes the DOM constantly while scrolling; scan at most this often.
const scanDelay = 150;
const recentLimit = 50;

export function installInstagram(page: Window & typeof globalThis, api: InstagramApi): () => void {
  if (page.top !== page) return () => {};

  const document = page.document as Document & { [key: symbol]: (() => void) | undefined };
  const existing = document[installation];
  if (existing) return existing;

  let strings: Strings | undefined;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Keyed by post code so a post keeps its state when Instagram re-renders it or the user navigates back.
  const downloads = new Map<string, PostDownload>();
  const unnamed = new WeakMap<HTMLElement, PostDownload>();
  const all = new Set<PostDownload>();
  const recent = new Map<string, Job>();
  const observer = new page.MutationObserver(schedule);

  function schedule() {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      scan();
    }, scanDelay);
  }

  function downloadFor(element: HTMLElement, code?: string): PostDownload {
    const known = code ? downloads.get(code) : unnamed.get(element);
    if (known) return known;
    const created = new PostDownload(document, api, strings!, id => recent.get(id));
    if (code) downloads.set(code, created);
    else unnamed.set(element, created);
    all.add(created);
    return created;
  }

  function scan() {
    if (disposed || !strings) return;
    for (const video of document.querySelectorAll('video')) {
      // Cheap check first: finding the action bar walks up through the post.
      if (video.closest('article')?.querySelector(`[${hostAttribute}]`)) continue;
      const post = postFor(video);
      if (!post || post.row.querySelector(`[${hostAttribute}]`)) continue;
      downloadFor(post.element, post.code).attach(post);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    if (timer !== undefined) clearTimeout(timer);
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
    for (const download of all) download.updateJob(job);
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
