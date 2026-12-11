export interface VideoPage { id: string; kind: 'watch' | 'shorts'; url: string }

export function videoPage(url: URL): VideoPage | undefined {
  if (!['http:', 'https:'].includes(url.protocol)
    || (url.hostname !== 'youtube.com' && !url.hostname.endsWith('.youtube.com'))) return;

  const kind = url.pathname === '/watch' ? 'watch' : 'shorts';
  const id = kind === 'watch' ? url.searchParams.get('v') : /^\/shorts\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  if (!id || !/^[\w-]+$/.test(id)) return;
  return { id, kind, url: `https://www.youtube.com/watch?v=${id}` };
}
