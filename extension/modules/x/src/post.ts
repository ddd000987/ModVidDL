export const hostAttribute = 'data-modviddl-x';

/**
 * Where a download button goes: in the player's control bar after its settings button, before an item in the
 * post's action bar, or over the video itself.
 */
export interface Placement {
  container: Element;
  before?: Element;
  kind: 'controls' | 'actions' | 'overlay';
}

export interface XVideo {
  article: Element;
  video: HTMLVideoElement;
  user: string;
  id: string;
  /** 1-based position among the post's videos and GIFs, when it has more than one. */
  index?: number;
  name?: string;
  /** GIFs have one quality and no control bar, so their button downloads at once. */
  gif: boolean;
  place: Placement;
}

const hosts = /(^|\.)(x|twitter)\.com$/i;

/** Parses a post link such as `/user/status/123`; other X links (photos, analytics, quotes) return undefined. */
export function statusOf(href: string): { user: string; id: string } | undefined {
  let url: URL;
  try {
    url = new URL(href, 'https://x.com');
  } catch {
    return undefined;
  }
  if (!hosts.test(url.hostname)) return undefined;
  const match = /^\/(\w{1,50})\/status\/(\d+)\/?$/.exec(url.pathname);
  return match && match[1] !== 'i' ? { user: match[1], id: match[2] } : undefined;
}

/** Elements that belong to this post and not to a post it quotes. */
function own<E extends Element>(article: Element, selector: string): E[] {
  return [...article.querySelectorAll<E>(selector)].filter(element => element.closest('article') === article);
}

function actionBar(article: Element): Element | undefined {
  return own(article, '[role="group"]').find(group =>
    !group.querySelector('video') && group.children.length >= 3 && group.querySelectorAll('button').length >= 3);
}

/** The bar's last item holds the bookmark and share buttons; the download button goes before share. */
function barPlacement(bar: Element): Placement | undefined {
  const last = bar.lastElementChild;
  if (!last) return undefined;
  const share = [...last.querySelectorAll('button')].at(-1);
  const before = [...last.children].find(child => share && child.contains(share));
  return { container: last, before, kind: 'actions' };
}

/** X shows GIFs as looping MP4 files served from tweet_video paths. */
export function isGif(video: HTMLVideoElement): boolean {
  return /\/tweet_video_thumb\//.test(video.poster) || /^https:\/\/video\.twimg\.com\/tweet_video\//.test(video.currentSrc || video.src);
}

/**
 * X mounts the player's full control bar only while the pointer is over the video, so this returns undefined
 * until then. The player is the video's `role="group"`; its settings button is the only menu trigger in it (the
 * post's More button is one too, outside the player). Labels are localized, so they are not used.
 */
function controlsPlacement(article: Element, video: Element): Placement | undefined {
  const player = video.closest('[role="group"]');
  if (!player || !article.contains(player) || player.querySelectorAll('video').length !== 1) return undefined;
  const settings = player.querySelector('button[data-slot="xds-menu-trigger"][aria-haspopup="menu"]');
  if (!settings?.parentElement) return undefined;
  return { container: settings.parentElement, before: settings.nextElementSibling ?? undefined, kind: 'controls' };
}

/**
 * yt-dlp lists a post's videos and GIFs (not photos) as playlist entries in media order, which is also their
 * order in the page; a quoted post's videos come after them.
 */
export function videoIndex(article: Element, video: Element): number | undefined {
  const videos = own(article, 'video');
  return videos.length > 1 ? videos.indexOf(video) + 1 : undefined;
}

function displayName(article: Element, user: string): string | undefined {
  const lower = `/${user}`.toLowerCase();
  for (const link of own<HTMLAnchorElement>(article, 'a[href]')) {
    if (link.getAttribute('href')?.toLowerCase() !== lower) continue;
    const text = link.textContent?.trim();
    if (text && !text.startsWith('@')) return text;
  }
  return undefined;
}

export function videoFor(video: HTMLVideoElement): XVideo | undefined {
  const article = video.closest('article');
  if (!article) return undefined;
  const links = own<HTMLAnchorElement>(article, 'a[href*="/status/"]');
  // The timestamp link comes first; a quoted post's cover link has no text.
  const status = links.filter(link => link.textContent?.trim()).concat(links)
    .map(link => statusOf(link.getAttribute('href') ?? '')).find(Boolean);
  if (!status) return undefined;
  const index = videoIndex(article, video);
  const gif = isGif(video);
  let place: Placement | undefined;
  if (!gif) {
    place = controlsPlacement(article, video);
  } else {
    const bar = actionBar(article);
    const single = own(article, 'video').length + own(article, 'a[href*="/photo/"]').length === 1;
    place = single && bar ? barPlacement(bar)
      : video.parentElement ? { container: video.parentElement, kind: 'overlay' } : undefined;
  }
  if (!place) return undefined;
  return { article, video, ...status, index, name: displayName(article, status.user), gif, place };
}

export function videoKey(found: Pick<XVideo, 'id' | 'index'>): string {
  return found.index ? `${found.id}/${found.index}` : found.id;
}

export function videoUrl(found: Pick<XVideo, 'user' | 'id'>): string {
  return `https://x.com/${found.user}/status/${found.id}`;
}

/** Always set, so a single video does not also download the videos of the post it quotes. */
export function playlistItem(found: Pick<XVideo, 'index'>): number {
  return found.index ?? 1;
}

/** `height` is the quality the user picked, so two qualities of one video get different names. */
export function fileName(found: Pick<XVideo, 'user' | 'id' | 'index' | 'name'>, height?: number): string {
  let name = `${found.name || `@${found.user}`} [${found.id}]`;
  if (found.index) name += ` ${found.index}`;
  return height ? `${name} ${height}p` : name;
}

/** yt-dlp format selector for a picked height; it falls back to the best stream when nothing is that small. */
export function formatFor(height?: number): string {
  return height ? `bv*[height<=${height}]+ba/b[height<=${height}]/bv*+ba/b` : 'bv*+ba/b';
}

/** Video heights a probe offers, highest first. */
export function heights(formats: readonly { kind: string; height?: number }[]): number[] {
  const found = formats.filter(format => format.kind !== 'audio' && format.height && format.height > 0)
    .map(format => format.height!);
  return [...new Set(found)].sort((a, b) => b - a);
}

/** The height a quality setting prefers: the highest one within the limit, or the lowest when all exceed it. */
export function preferredHeight(list: readonly number[], quality: string): number | undefined {
  const limit = Number(quality);
  if (quality === 'best' || !Number.isFinite(limit)) return list[0];
  return list.find(height => height <= limit) ?? list.at(-1);
}
