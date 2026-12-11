// Facebook renders posts with generated class names and localized labels, so posts are found by structure:
// a video's action bar is a row (feed, video page) or column (Reels viewer) of icon buttons next to it.
export const hostAttribute = 'data-modviddl-facebook';

export interface FacebookPost {
  element: HTMLElement;
  /** The action bar the button joins. */
  row: HTMLElement;
  /** The bar item the button goes after; without one the button goes at the end. */
  after?: Element;
  /** True for the vertical bar of the Reels viewer. */
  column: boolean;
  id?: string;
}

export interface PostMedia {
  urls: string[];
  /** True when the URLs point at video files; otherwise they are video pages for yt-dlp to resolve. */
  direct: boolean;
  user?: string;
}

// Facebook draws most icons as CSS sprites in an <i>; some are SVG.
const iconSelector = 'i[data-visualcompletion="css-img"], svg';
const boundary = '[aria-posinset], [role="article"], [role="main"], [role="dialog"]';

function buttons(element: Element): Element[] {
  const inner = [...element.querySelectorAll('[role="button"]')];
  return element.getAttribute('role') === 'button' ? [element, ...inner] : inner;
}

// A bar item is a button, or a button with its count. The like item of the Reels viewer also holds a
// reactions button. Avatars, links and the player's own controls are not bar items.
const barItem = (element: Element) => !element.hasAttribute(hostAttribute)
  && buttons(element).length >= 1 && buttons(element).length <= 2
  && !!element.querySelector(iconSelector) && !element.querySelector('img, a[href], video');
const barItems = (element: Element) => [...element.children].filter(barItem);

// The player's own controls sit over the video; an action bar sits beside it, though it can overlap the
// video's edge by a pixel or two.
function onVideo(bar: Element, video: Element): boolean {
  const first = bar.getBoundingClientRect();
  const second = video.getBoundingClientRect();
  const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
  const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
  return width > 0 && height > 0 && width * height * 2 >= first.width * first.height;
}

function actionBar(container: HTMLElement, video: HTMLVideoElement): HTMLElement | undefined {
  for (const icon of container.querySelectorAll(iconSelector)) {
    if (icon.closest(`[${hostAttribute}]`)) continue;
    for (let element = icon.parentElement; element && element !== container.parentElement; element = element.parentElement) {
      if (element.querySelector('video')) break;
      if (barItems(element).length >= 3 && !onVideo(element, video)) return element;
    }
  }
  return undefined;
}

/** The ID of the video a Facebook link points at, if it points at one. */
export function videoId(href: string | null): string | undefined {
  if (!href) return undefined;
  let url: URL;
  try { url = new URL(href, 'https://www.facebook.com'); }
  catch { return undefined; }
  if (!/(^|\.)facebook\.com$/.test(url.hostname)) return undefined;
  if (/^\/watch(\/live)?\/?$/.test(url.pathname)) {
    const id = url.searchParams.get('v');
    return id && /^\d+$/.test(id) ? id : undefined;
  }
  const match = /^\/reel\/(\d+)\/?$/.exec(url.pathname) ?? /^\/(?:[^/]+\/)?videos\/(?:[^/]+\/)?(\d+)\/?$/.exec(url.pathname);
  return match?.[1];
}

/** Returns the post that owns this video, if the post has its own action bar. */
export function postFor(video: HTMLVideoElement): FacebookPost | undefined {
  let element = video.parentElement;
  let row: HTMLElement | undefined;
  while (element && element !== element.ownerDocument.body) {
    row = actionBar(element, video);
    // A feed post ends at its feed unit; past it the bars belong to other posts.
    if (row || element.matches(boundary)) break;
    element = element.parentElement;
  }
  if (!element || !row) return undefined;
  const column = element.ownerDocument.defaultView?.getComputedStyle(row).flexDirection === 'column';
  // The Reels viewer shows a count under like, comment and share, but not under more: the button goes after
  // the last counted item. A feed row ends with the reactions summary: the button goes after share.
  const items = barItems(row);
  const after = column ? items.filter(item => /\d/.test(item.textContent ?? '')).at(-1) : items.at(-1);
  // The player names its video; feed posts only fill in their timestamp link when it is hovered.
  const player = video.closest('[data-video-id]')?.getAttribute('data-video-id');
  const link = [...element.querySelectorAll<HTMLAnchorElement>('a[href]')].find(anchor => videoId(anchor.getAttribute('href')));
  const id = player && /^\d+$/.test(player) ? player : videoId(link?.getAttribute('href') ?? null);
  return { element, row, after, column, id };
}

/**
 * The post's video ID. Videos that name themselves nowhere take it from the page URL, which names the video
 * in the middle of the screen on a video page and in the Reels viewer.
 */
export function postId(post: FacebookPost): string | undefined {
  if (post.id) return post.id;
  const view = post.element.ownerDocument.defaultView;
  if (!view) return undefined;
  const rect = post.element.getBoundingClientRect();
  const middle = view.innerHeight / 2;
  return rect.top <= middle && rect.bottom >= middle ? videoId(view.location.pathname + view.location.search) : undefined;
}

function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try { return new URL(value).protocol === 'https:' ? value : undefined; }
  catch { return undefined; }
}

type Data = Record<string, unknown>;
// Progressive MP4 files with sound, best first. Signed-in pages list them in `progressive_urls` instead.
const urlFields = ['browser_native_hd_url', 'playable_url_quality_hd', 'browser_native_sd_url', 'playable_url'];
const listField = 'progressive_urls';

function progressiveUrl(source: Data): string | undefined {
  const list = Array.isArray(source[listField]) ? source[listField] as Data[] : [];
  const hd = (item: Data) => Number((item.metadata as Data | undefined)?.quality === 'HD');
  const best = [...list].sort((a, b) => hd(b) - hd(a)).find(item => httpsUrl(item.progressive_url));
  return httpsUrl(best?.progressive_url);
}

function fileUrl(record: Data): string | undefined {
  const response = (record.videoDeliveryResponseFragment as Data | undefined)?.videoDeliveryResponseResult;
  for (const source of [record, record.videoDeliveryLegacyFields, response]) {
    if (!source || typeof source !== 'object') continue;
    for (const field of urlFields) {
      const url = httpsUrl((source as Data)[field]);
      if (url) return url;
    }
    const url = progressiveUrl(source as Data);
    if (url) return url;
  }
  return undefined;
}

function find(value: unknown, test: (record: Data) => boolean, depth = 0): Data | undefined {
  if (!value || typeof value !== 'object' || depth > 96) return undefined;
  const record = value as Data;
  if (!Array.isArray(record) && test(record)) return record;
  for (const child of Object.values(record)) {
    const found = find(child, test, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function ownerName(data: unknown, id: string): string | undefined {
  const owner = find(data, record => record.id === id && !!record.owner && typeof record.owner === 'object')?.owner as Data | undefined;
  if (typeof owner?.name === 'string') return owner.name;
  if (typeof owner?.id !== 'string') return undefined;
  const ownerId = owner.id;
  const named = find(data, record => record.id === ownerId && typeof record.name === 'string');
  return named?.name as string | undefined;
}

/** Reads a video's file URL from the data Facebook embeds in the page when it is first loaded. */
export function embeddedMedia(document: Document, id: string): Omit<PostMedia, 'direct'> | undefined {
  const quoted = JSON.stringify(id);
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    const text = script.textContent ?? '';
    if (!text.includes(quoted) || ![...urlFields, listField].some(field => text.includes(field))) continue;
    let data: unknown;
    try { data = JSON.parse(text); }
    catch { continue; }
    const media = find(data, record => record.id === id && !!fileUrl(record));
    const url = media && fileUrl(media);
    if (url) return { urls: [url], user: ownerName(data, id) };
  }
  return undefined;
}

/**
 * Video URLs for a post. Videos in the page's embedded data download directly; videos loaded later by
 * scrolling play from blob URLs, so yt-dlp resolves the video page instead.
 */
export function postMedia(document: Document, post: FacebookPost): PostMedia {
  const embedded = post.id ? embeddedMedia(document, post.id) : undefined;
  if (embedded) return { ...embedded, direct: true };
  const urls = [...post.element.querySelectorAll('video')].map(video => httpsUrl(video.currentSrc || video.src))
    .filter((url): url is string => !!url).slice(0, 1);
  if (urls.length) return { urls, direct: true };
  if (post.id) return { urls: [`https://www.facebook.com/watch/?v=${post.id}`], direct: false };
  return { urls: [], direct: true };
}

/** Base file name without extension; the host makes it safe for Windows. */
export function fileName(post: FacebookPost, media: PostMedia): string {
  return `${media.user || 'Facebook video'} [${post.id ?? 'facebook'}]`;
}
