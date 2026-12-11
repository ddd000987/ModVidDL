// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { fileName, formatFor, heights, isGif, playlistItem, preferredHeight, statusOf, videoFor, videoIndex, videoKey, videoUrl }
  from '../src/post';
import { mount, quoted, xPost } from './fixtures';

afterEach(() => document.body.replaceChildren());

test('parses post links on x.com and twitter.com only', () => {
  expect(statusOf('/someone/status/123')).toEqual({ user: 'someone', id: '123' });
  expect(statusOf('https://twitter.com/a_b/status/9/')).toEqual({ user: 'a_b', id: '9' });
  expect(statusOf('https://mobile.x.com/a/status/9')).toEqual({ user: 'a', id: '9' });
  expect(statusOf('/someone/status/123/photo/1')).toBeUndefined();
  expect(statusOf('/someone/status/123/analytics')).toBeUndefined();
  expect(statusOf('/i/status/123')).toBeUndefined();
  expect(statusOf('https://example.com/a/status/1')).toBeUndefined();
});

test('puts the button of a video after the settings button in its control bar', () => {
  const { article, videos, players } = xPost();
  mount(article);
  const found = videoFor(videos[0])!;
  const controls = players[0].controls!;
  expect(found).toMatchObject({ user: 'someone', id: '1001', name: 'Some One', index: undefined, gif: false });
  expect(found.place).toEqual({ container: controls.end, before: controls.pip, kind: 'controls' });
  expect(videoUrl(found)).toBe('https://x.com/someone/status/1001');
  expect(fileName(found)).toBe('Some One [1001]');
  expect(fileName(found, 720)).toBe('Some One [1001] 720p');
  expect(playlistItem(found)).toBe(1);
});

test('waits for the control bar, which X mounts while the pointer is over the video', () => {
  const { article, videos } = xPost({ controls: false });
  // The post's More button is also a menu trigger, outside the player.
  const more = document.createElement('button');
  more.setAttribute('data-slot', 'xds-menu-trigger');
  more.setAttribute('aria-haspopup', 'menu');
  article.prepend(document.createElement('div'));
  article.firstElementChild!.append(more);
  mount(article);
  expect(videoFor(videos[0])).toBeUndefined();
});

test('gives each video of a multi-media post its own control bar and its position among the videos', () => {
  const { article, videos, players } = xPost({ media: ['photo', 'video', 'photo', 'video'] });
  mount(article);
  const [first, second] = videos.map(video => videoFor(video)!);
  expect(first.index).toBe(1);
  expect(second.index).toBe(2);
  expect(first.place.container).toBe(players[0].controls!.end);
  expect(second.place.container).toBe(players[1].controls!.end);
  expect(playlistItem(second)).toBe(2);
  expect(videoKey(second)).toBe('1001/2');
  expect(fileName(second, 480)).toBe('Some One [1001] 2 480p');
});

test('puts a single GIF in the action bar and other GIFs over the video', () => {
  const single = xPost({ media: ['gif'] });
  mount(single.article);
  const found = videoFor(single.videos[0])!;
  expect(isGif(single.videos[0])).toBe(true);
  expect(found).toMatchObject({ gif: true, place: { container: single.end, before: single.share, kind: 'actions' } });

  const mixed = xPost({ id: '2', media: ['photo', 'gif'] });
  mount(mixed.article);
  const gif = videoFor(mixed.videos[0])!;
  expect(gif.place).toEqual({ container: mixed.videos[0].parentElement, kind: 'overlay' });
  expect(videoIndex(mixed.article, mixed.videos[0])).toBeUndefined();
  expect(playlistItem(gif)).toBe(1);
});

test('downloads a quoted video from the quoted post', () => {
  const inner = quoted();
  const outer = xPost({ media: ['video'], quote: inner.wrapper });
  mount(outer.article);
  expect(videoFor(outer.videos[0])).toMatchObject({ user: 'someone', id: '1001', place: { kind: 'controls' } });
  const quote = videoFor(inner.videos[0])!;
  expect(quote).toMatchObject({ user: 'quoted', id: '2002', name: 'Quoted Name', index: undefined });
  expect(quote.place.container).toBe(inner.players[0].controls!.end);
});

test('does not count a quoted GIF toward the outer post media', () => {
  const inner = quoted({ media: ['gif'] });
  const outer = xPost({ media: [], quote: inner.wrapper });
  mount(outer.article);
  expect(videoFor(inner.videos[0])!.place.kind).toBe('overlay');
});

test('falls back to the handle and skips videos outside posts', () => {
  const { article, videos } = xPost({ name: '' });
  mount(article);
  expect(fileName(videoFor(videos[0])!)).toBe('@someone [1001]');
  const stray = document.createElement('video');
  mount(stray);
  expect(videoFor(stray)).toBeUndefined();
});

test('lists heights and picks formats and the preferred height', () => {
  expect(heights([
    { kind: 'audio' }, { kind: 'video', height: 720 }, { kind: 'video', height: 1080 }, { kind: 'av', height: 720 },
    { kind: 'video', height: 320 }, { kind: 'video' },
  ])).toEqual([1080, 720, 320]);
  expect(formatFor()).toBe('bv*+ba/b');
  expect(formatFor(720)).toBe('bv*[height<=720]+ba/b[height<=720]/bv*+ba/b');
  expect(preferredHeight([1080, 720, 320], 'best')).toBe(1080);
  expect(preferredHeight([1080, 720, 320], '480')).toBe(320);
  expect(preferredHeight([1080, 720], '360')).toBe(720);
  expect(preferredHeight([], '720')).toBeUndefined();
});
