// Instagram renders posts with generated class names and localized labels, so posts are found by structure:
// a post's action bar is a row (feed, post page) or column (Reels viewer) of SVG buttons next to its media.
export const hostAttribute = 'data-modviddl-instagram';

export interface InstagramPost {
  element: HTMLElement;
  /** The action bar the button joins. */
  row: HTMLElement;
  /** The bar item the button goes after; without one the button goes at the end. */
  after?: Element;
  /** True for the vertical bar of the Reels viewer. */
  column: boolean;
  code?: string;
  user?: string;
}

export interface PostMedia {
  urls: string[];
  /** True when the URLs point at video files; otherwise they are post pages for yt-dlp to resolve. */
  direct: boolean;
  user?: string;
  caption?: string;
}

const buttonIcons = (element: Element) => [...element.querySelectorAll('[role="button"] svg')]
  .filter(svg => !svg.closest(`[${hostAttribute}]`));
const postPath = /^\/(?:([^/]+)\/)?(?:p|reels?|tv)\/([\w-]+)\/?$/;

// A bar item holds one button and maybe a count. Comments also have a like button each, but they hold an
// avatar and a profile link too.
const barItem = (element: Element) => !element.hasAttribute(hostAttribute) && buttonIcons(element).length === 1
  && !element.querySelector('img, a[href]');
const barItems = (element: Element) => [...element.children].filter(barItem);

function actionBar(container: HTMLElement): HTMLElement | undefined {
  for (const icon of buttonIcons(container)) {
    for (let element = icon.parentElement; element && element !== container.parentElement; element = element.parentElement) {
      if (element.querySelector('video')) break;
      if (barItems(element).length >= 3) return element;
    }
  }
  return undefined;
}

function parsePath(href: string | null): { user?: string; code: string } | undefined {
  if (!href) return undefined;
  let path: string;
  try { path = new URL(href, 'https://www.instagram.com').pathname; }
  catch { return undefined; }
  const match = postPath.exec(path);
  return match ? { user: match[1] && decodeURIComponent(match[1]), code: match[2] } : undefined;
}

/** Returns the post that owns this video, if the post has its own action bar. */
export function postFor(video: HTMLVideoElement): InstagramPost | undefined {
  let element = video.parentElement;
  let row: HTMLElement | undefined;
  while (element && element !== element.ownerDocument.body) {
    row = actionBar(element);
    // A feed post is an article; past it the bars belong to other posts.
    if (row || element.tagName === 'ARTICLE' || element.tagName === 'MAIN') break;
    element = element.parentElement;
  }
  if (!element || !row) return undefined;
  const view = element.ownerDocument.defaultView;
  const column = view?.getComputedStyle(row).flexDirection === 'column';
  // The Reels viewer shows a count under like, comment, repost and share, but not under save and more:
  // the button goes after the last counted item. In a row the counts sit apart and the button goes last.
  const after = column ? barItems(row).filter(item => /\d/.test(item.textContent ?? '')).at(-1) : undefined;
  const link = [...element.querySelectorAll<HTMLAnchorElement>('a[href]')]
    .find(anchor => anchor.querySelector('time') && parsePath(anchor.getAttribute('href')));
  const found = parsePath(link?.getAttribute('href') ?? null);
  return { element, row, after, column, code: found?.code, user: found?.user };
}

/**
 * The post's code. Posts without a timestamp link (a post page, the Reels viewer) take it from the page URL,
 * which names the post in the middle of the screen.
 */
export function postCode(post: InstagramPost): string | undefined {
  if (post.code) return post.code;
  const view = post.element.ownerDocument.defaultView;
  if (!view) return undefined;
  const rect = post.element.getBoundingClientRect();
  const middle = view.innerHeight / 2;
  return rect.top <= middle && rect.bottom >= middle ? parsePath(view.location.pathname)?.code : undefined;
}

export function postVideos(post: InstagramPost): HTMLVideoElement[] {
  return [...post.element.querySelectorAll('video')];
}

function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try { return new URL(value).protocol === 'https:' ? value : undefined; }
  catch { return undefined; }
}

interface VideoVersion { url?: unknown; width?: unknown; height?: unknown }
type Media = Record<string, unknown>;

function bestVersion(media: Media): string | undefined {
  const versions = Array.isArray(media.video_versions) ? media.video_versions as VideoVersion[] : [];
  const area = (version: VideoVersion) => Number(version.width) * Number(version.height) || 0;
  const best = [...versions].sort((a, b) => area(b) - area(a)).find(version => httpsUrl(version.url));
  return httpsUrl(best?.url);
}

function findMedia(value: unknown, code: string, depth = 0): Media | undefined {
  if (!value || typeof value !== 'object' || depth > 64) return undefined;
  const record = value as Media;
  if (record.code === code && (Array.isArray(record.video_versions) || Array.isArray(record.carousel_media))) return record;
  for (const child of Object.values(record)) {
    const found = findMedia(child, code, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Reads a post's video URLs from the data Instagram embeds in the page when it is first loaded. */
export function embeddedMedia(document: Document, code: string): Omit<PostMedia, 'direct'> | undefined {
  const quoted = JSON.stringify(code);
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    const text = script.textContent ?? '';
    if (!text.includes(quoted) || !text.includes('video_versions')) continue;
    let data: unknown;
    try { data = JSON.parse(text); }
    catch { continue; }
    const media = findMedia(data, code);
    if (!media) continue;
    const items = Array.isArray(media.carousel_media) && media.carousel_media.length
      ? media.carousel_media as Media[] : [media];
    const urls = items.map(bestVersion).filter((url): url is string => !!url);
    if (!urls.length) continue;
    const user = (media.user as Media | undefined)?.username;
    const caption = (media.caption as Media | undefined)?.text;
    return { urls, user: typeof user === 'string' ? user : undefined, caption: typeof caption === 'string' ? caption : undefined };
  }
  return undefined;
}

/**
 * Video URLs for a post. The embedded data covers every carousel item; posts loaded later by scrolling
 * are not in it and play from blob URLs, so yt-dlp resolves the post page instead.
 */
export function postMedia(document: Document, post: InstagramPost): PostMedia {
  const embedded = post.code ? embeddedMedia(document, post.code) : undefined;
  if (embedded) return { ...embedded, user: embedded.user ?? post.user, direct: true };
  const urls = postVideos(post).map(video => httpsUrl(video.currentSrc || video.src)).filter((url): url is string => !!url);
  if (urls.length) return { urls, user: post.user, direct: true };
  if (post.code) return { urls: [`https://www.instagram.com/p/${post.code}/`], user: post.user, direct: false };
  return { urls: [], user: post.user, direct: true };
}

const maxCaption = 80;

/** Base file name without extension; the host makes it safe for Windows. */
export function fileName(post: InstagramPost, media: PostMedia, index: number): string {
  const caption = [...(media.caption ?? '').replace(/\s+/g, ' ').trim()];
  const text = caption.length > maxCaption ? `${caption.slice(0, maxCaption).join('').trimEnd()}…` : caption.join('');
  const name = [media.user ?? post.user, text].filter(Boolean).join(' - ') || 'Instagram video';
  const id = post.code ?? 'instagram';
  return `${name} [${media.urls.length > 1 ? `${id}-${index + 1}` : id}]`;
}
