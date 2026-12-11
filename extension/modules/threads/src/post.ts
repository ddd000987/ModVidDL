// Threads renders posts with generated class names and localized labels, so posts are found by structure:
// each post sits in a `data-pressable-container` element that holds its timestamp link and one action row.
export const postSelector = '[data-pressable-container]';
export const hostAttribute = 'data-modviddl-threads';

export interface ThreadsPost {
  element: HTMLElement;
  row: HTMLElement;
  code?: string;
  user?: string;
}

export interface PostMedia {
  urls: string[];
  user?: string;
  caption?: string;
}

const ownPost = (element: Element, post: Element) => element.closest(postSelector) === post;

function isActionRow(element: Element): boolean {
  const children = [...element.children].filter(child => !child.hasAttribute(hostAttribute));
  return children.length >= 3 && !element.querySelector('video')
    && children.every(child => child.querySelector('[role="button"] svg'));
}

function actionRow(post: HTMLElement): HTMLElement | undefined {
  const rows = [...post.querySelectorAll<HTMLElement>('div')].filter(element => ownPost(element, post) && isActionRow(element));
  // Wrappers around the row also pass the test; the innermost one holds the buttons themselves.
  return rows.find(row => !rows.some(other => other !== row && row.contains(other)));
}

/** Returns the post that owns this video, if the post has its own action row. */
export function postFor(video: HTMLVideoElement): ThreadsPost | undefined {
  const element = video.closest<HTMLElement>(postSelector);
  const row = element && actionRow(element);
  if (!element || !row) return undefined;
  const link = [...element.querySelectorAll<HTMLAnchorElement>('a[href*="/post/"]')]
    .find(anchor => anchor.querySelector('time') && ownPost(anchor, element));
  const match = /\/@([^/]+)\/post\/([^/?#]+)/.exec(link?.getAttribute('href') ?? '');
  return { element, row, user: match?.[1] && decodeURIComponent(match[1]), code: match?.[2] };
}

export function postVideos(post: ThreadsPost): HTMLVideoElement[] {
  return [...post.element.querySelectorAll('video')].filter(video => ownPost(video, post.element));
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

/** Reads a post's video URLs from the data Threads embeds in the page when it is first loaded. */
export function embeddedMedia(document: Document, code: string): PostMedia | undefined {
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

/** Video URLs for a post: the embedded data covers every carousel item; otherwise use what the page plays. */
export function postMedia(document: Document, post: ThreadsPost): PostMedia {
  const embedded = post.code ? embeddedMedia(document, post.code) : undefined;
  const caption = embedded?.caption ?? captionText(post);
  if (embedded) return { ...embedded, user: embedded.user ?? post.user, caption };
  const urls = postVideos(post).map(video => httpsUrl(video.currentSrc || video.src)).filter((url): url is string => !!url);
  return { urls, user: post.user, caption };
}

function captionText(post: ThreadsPost): string | undefined {
  const span = [...post.element.querySelectorAll('span[dir="auto"]')]
    .find(element => ownPost(element, post.element) && !element.closest('a') && element.textContent?.trim());
  return span?.textContent ?? undefined;
}

const maxCaption = 80;

/** Base file name without extension; the host makes it safe for Windows. */
export function fileName(post: ThreadsPost, media: PostMedia, index: number): string {
  const caption = [...(media.caption ?? '').replace(/\s+/g, ' ').trim()];
  const text = caption.length > maxCaption ? `${caption.slice(0, maxCaption).join('').trimEnd()}…` : caption.join('');
  const name = [media.user ?? post.user, text].filter(Boolean).join(' - ') || 'Threads video';
  const id = post.code ?? 'threads';
  return `${name} [${media.urls.length > 1 ? `${id}-${index + 1}` : id}]`;
}
