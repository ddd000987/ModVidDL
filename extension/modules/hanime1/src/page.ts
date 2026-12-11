export const hostAttribute = 'data-modviddl-hanime1';

export interface Hanime1Video {
  id: string;
  title?: string;
  player: HTMLVideoElement;
  place: Placement;
}

/** In Plyr's control bar before `before`, or as an overlay on the player until Plyr has built its controls. */
export interface Placement { container: Element; before: Element | null; kind: 'bar' | 'overlay' }

const titleLimit = 120;
const siteSuffix = / - Hanime1\.me$/;

/** Returns the video number of a watch page URL, such as `409710` for `https://hanime1.me/watch?v=409710`. */
export function videoId(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.hostname !== 'hanime1.me' || url.pathname !== '/watch') return undefined;
  const id = url.searchParams.get('v') ?? '';
  return /^\d{1,12}$/.test(id) ? id : undefined;
}

export interface Source { src: string; height: number }

function height(source: Element, src: URL): number {
  const size = Number(source.getAttribute('size'));
  if (Number.isFinite(size) && size > 0) return size;
  const match = /-(\d{3,4})p\.mp4$/.exec(src.pathname);
  return match ? Number(match[1]) : 0;
}

/**
 * Lists the MP4 files the player offers over HTTPS, highest quality first, one per height. The URLs carry a signed
 * `secure` token that expires, so this is read when a download starts rather than when the button is placed.
 */
export function sources(player: HTMLVideoElement): Source[] {
  const found = new Map<number, string>();
  for (const candidate of [...player.querySelectorAll('source'), player]) {
    const value = candidate.getAttribute('src');
    if (!value) continue;
    let url: URL;
    try {
      url = new URL(value, player.ownerDocument.baseURI);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:') continue;
    const key = height(candidate, url);
    if (!found.has(key)) found.set(key, url.href);
  }
  return [...found].map(([key, src]) => ({ src, height: key })).sort((a, b) => b.height - a.height);
}

/** Picks the highest source at or below the preferred height, else the lowest; `best` picks the highest. */
export function pickSource(list: Source[], quality: string): Source | undefined {
  const limit = Number(quality);
  if (quality === 'best' || !Number.isFinite(limit)) return list[0];
  return list.find(source => source.height <= limit) ?? list.at(-1);
}

export function findVideo(document: Document): Hanime1Video | undefined {
  const id = videoId(document.location?.href ?? '');
  const player = document.querySelector<HTMLVideoElement>('video#player');
  if (!id || !player) return undefined;
  const place = placement(player);
  if (!place) return undefined;
  const heading = document.querySelector('#shareBtn-title')?.textContent?.trim();
  const meta = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.replace(siteSuffix, '').trim();
  return { id, title: heading || meta || undefined, player, place };
}

/** Names the file after the title, the video number and, when known, the height of the chosen source. */
function placement(player: HTMLVideoElement): Placement | undefined {
  // Plyr wraps the video once it starts; the wrapper is also what it shows in full screen.
  const plyr = player.closest('.plyr');
  const controls = plyr?.querySelector(':scope > .plyr__controls');
  if (controls) {
    // After the settings menu, before picture-in-picture and full screen.
    const before = controls.querySelector(':scope > [data-plyr="pip"], :scope > [data-plyr="fullscreen"]');
    return { container: controls, before, kind: 'bar' };
  }
  const container = plyr ?? player.parentElement;
  return container ? { container, before: null, kind: 'overlay' } : undefined;
}

export function fileName({ id, title, height }: Pick<Hanime1Video, 'id' | 'title'> & { height?: number }): string {
  const tag = height ? `[${id}] ${height}p` : `[${id}]`;
  if (!title) return `hanime1 ${tag}`;
  const points = [...title.replace(/\s+/g, ' ')];
  const short = points.length > titleLimit ? `${points.slice(0, titleLimit - 1).join('').trimEnd()}…` : points.join('');
  return `${short} ${tag}`;
}
