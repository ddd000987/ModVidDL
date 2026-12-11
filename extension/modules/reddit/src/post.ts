export const hostAttribute = 'data-modviddl-reddit';
/** Marks the list item that holds a button on old Reddit, since a list item cannot host a shadow root. */
export const itemAttribute = 'data-modviddl-reddit-item';

/** Where a download button goes: over the player (new Reddit) or as an item in the post's link list (old Reddit). */
export interface Placement {
  container: Element;
  before?: Element;
  kind: 'overlay' | 'list';
}

export interface RedditVideo {
  /** The post ID without the `t3_` prefix. */
  id: string;
  title?: string;
  /** Such as `r/videos`. */
  subreddit?: string;
  /** The v.redd.it playlist, when the page shows it. */
  stream?: string;
  place: Placement;
}

const players = 'shreddit-player, shreddit-player-2';
const hosts = /(^|\.)reddit\.com$/i;
const titleLimit = 120;

/** Parses a post link such as `/r/videos/comments/abc123/title/`; other links return undefined. */
export function postId(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href, 'https://www.reddit.com');
  } catch {
    return undefined;
  }
  if (!hosts.test(url.hostname)) return undefined;
  const match = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]{1,16})(?:\/|$)/i.exec(url.pathname);
  return match?.[1].toLowerCase();
}

function fullnameId(value: string | null): string | undefined {
  const match = /^t3_([a-z0-9]{1,16})$/i.exec(value ?? '');
  return match?.[1].toLowerCase();
}

/**
 * A v.redd.it playlist: the player's own URL as is (it may carry an access token), or the HLS playlist of a bare
 * video link. Other URLs return undefined.
 */
export function streamUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'v.redd.it') return undefined;
  const match = /^\/(\w{1,32})(\/[\w.-]+\.(?:m3u8|mpd))?\/?$/.exec(url.pathname);
  if (!match) return undefined;
  return match[2] ? url.href : `https://v.redd.it/${match[1]}/HLSPlaylist.m3u8`;
}

function text(value: string | null | undefined): string | undefined {
  return value?.replace(/\s+/g, ' ').trim() || undefined;
}

/** New Reddit: each post is a `shreddit-post` with its data in attributes and the player in its light DOM. */
export function newRedditVideo(player: Element): RedditVideo | undefined {
  const post = player.closest('shreddit-post');
  const container = player.parentElement;
  if (!post || !container) return undefined;
  const id = postId(post.getAttribute('permalink') ?? '') ?? fullnameId(post.getAttribute('id'));
  if (!id) return undefined;
  return {
    id,
    title: text(post.getAttribute('post-title')),
    subreddit: text(post.getAttribute('subreddit-prefixed-name')),
    stream: streamUrl(player.getAttribute('src')) ?? streamUrl(post.getAttribute('content-href')),
    place: { container, kind: 'overlay' },
  };
}

function isRedditVideo(thing: Element): boolean {
  if (thing.getAttribute('data-domain')?.toLowerCase() === 'v.redd.it') return true;
  try {
    return new URL(thing.getAttribute('data-url') ?? '', 'https://old.reddit.com').hostname.toLowerCase() === 'v.redd.it';
  } catch {
    return false;
  }
}

/** Old Reddit: each post is a `.thing.link` with its data in `data-*` attributes and a list of text links under it. */
export function oldRedditVideo(thing: Element): RedditVideo | undefined {
  if (!isRedditVideo(thing)) return undefined;
  const id = fullnameId(thing.getAttribute('data-fullname')) ?? postId(thing.getAttribute('data-permalink') ?? '');
  const list = [...thing.querySelectorAll('ul.flat-list.buttons')].find(element => element.closest('.thing') === thing);
  if (!id || !list) return undefined;
  const share = [...list.children].find(item => item.classList.contains('share'));
  const subreddit = text(thing.getAttribute('data-subreddit'));
  return {
    id,
    title: text([...thing.querySelectorAll('a.title')].find(link => link.closest('.thing') === thing)?.textContent),
    subreddit: subreddit ? `r/${subreddit}` : undefined,
    stream: streamUrl(thing.getAttribute('data-url')),
    place: { container: list, before: share?.nextElementSibling ?? undefined, kind: 'list' },
  };
}

/** Every video post on the page, new or old Reddit. */
export function findVideos(document: Document): RedditVideo[] {
  const found: RedditVideo[] = [];
  for (const player of document.querySelectorAll(players)) {
    const video = newRedditVideo(player);
    if (video) found.push(video);
  }
  for (const thing of document.querySelectorAll('.thing.link')) {
    const video = oldRedditVideo(thing);
    if (video) found.push(video);
  }
  return found;
}

/**
 * yt-dlp's Reddit extractor reads the post's `.json`, which Reddit refuses without signing in, so the stream goes
 * straight to yt-dlp when the page shows it. Crossposts may not, and fall back to the post.
 */
export function videoUrl(found: Pick<RedditVideo, 'id' | 'stream'>): string {
  return found.stream ?? `https://www.reddit.com/comments/${found.id}/`;
}

/** yt-dlp would name the file after the title alone; the ID keeps names unique. */
export function fileName(found: Pick<RedditVideo, 'id' | 'title' | 'subreddit'>): string {
  const characters = [...(found.title ?? '')];
  const title = characters.length > titleLimit ? `${characters.slice(0, titleLimit).join('').trimEnd()}…` : found.title;
  return `${title || found.subreddit?.replace('/', '_') || 'reddit'} [${found.id}]`;
}
