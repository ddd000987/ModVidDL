// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { embeddedMedia, fileName, postFor, postId, postMedia, videoId } from '../src/post';
import { actionRow, embedData, facebookPost, playerControls, reelsItem } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test('reads video IDs from the links Facebook uses for videos', () => {
  expect(videoId('/watch/?v=123')).toBe('123');
  expect(videoId('https://www.facebook.com/watch/live/?v=45&ref=x')).toBe('45');
  expect(videoId('/reel/678/')).toBe('678');
  expect(videoId('https://web.facebook.com/someone/videos/910/')).toBe('910');
  expect(videoId('/someone/videos/a-title/1112/?comment_id=1')).toBe('1112');
  expect(videoId('/videos/1314')).toBe('1314');
  expect(videoId('/watch/?v=abc')).toBeUndefined();
  expect(videoId('/someone/posts/1516')).toBeUndefined();
  expect(videoId('https://example.com/reel/1/')).toBeUndefined();
  expect(videoId(null)).toBeUndefined();
});

test('finds a feed post, its action row and its video ID', () => {
  const { post, row, share } = facebookPost({ id: '777' });
  expect(postFor(post.querySelector('video')!)).toEqual({ element: post, row, after: share, column: false, id: '777' });
});

test('prefers the video ID the player carries to a link', () => {
  const { post } = facebookPost({ id: '777' });
  const video = post.querySelector('video')!;
  const player = document.createElement('div');
  player.setAttribute('data-video-id', '999');
  video.replaceWith(player);
  player.append(video);
  expect(postFor(video)?.id).toBe('999');
  player.setAttribute('data-video-id', 'not-an-id');
  expect(postFor(video)?.id).toBe('777');
});

test('skips the player controls laid over the video but not a row touching its edge', () => {
  const page = document.createElement('div');
  const media = document.createElement('div');
  const video = document.createElement('video');
  const controls = playerControls();
  media.append(video, controls);
  const { row } = actionRow();
  page.append(media, row);
  document.body.append(page);
  const box = (top: number, height: number) => ({ left: 0, right: 800, top, bottom: top + height, width: 800, height } as DOMRect);
  vi.spyOn(video, 'getBoundingClientRect').mockReturnValue(box(0, 450));
  vi.spyOn(controls, 'getBoundingClientRect').mockReturnValue(box(20, 30));
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(box(448, 32));
  expect(postFor(video)?.row).toBe(row);
});

test('finds the button column of the Reels viewer and takes the ID of the reel in view from the URL', () => {
  const { item, column, share } = reelsItem();
  const found = postFor(item.querySelector('video')!)!;
  expect(found).toEqual({ element: item, row: column, after: share, column: true, id: undefined });

  history.replaceState(null, '', '/reel/888/');
  const rect = vi.spyOn(item, 'getBoundingClientRect');
  rect.mockReturnValue({ top: 0, bottom: innerHeight } as DOMRect);
  expect(postId(found)).toBe('888');
  // A reel above or below the one in view must not take its ID.
  rect.mockReturnValue({ top: innerHeight, bottom: innerHeight * 2 } as DOMRect);
  expect(postId(found)).toBeUndefined();
  expect(postId({ ...found, id: 'OWN' })).toBe('OWN');
});

test('does not borrow the action row of another feed post', () => {
  const { post, row } = facebookPost();
  row.remove();
  facebookPost({ id: '2' });
  expect(postFor(post.querySelector('video')!)).toBeUndefined();
});

test('reads the best file and the owner name from the embedded data', () => {
  embedData({ video: { story: { attachments: [{ media: { __typename: 'Video', id: '42', owner: { id: '9' },
    videoDeliveryLegacyFields: { id: '42', browser_native_sd_url: 'https://video.example/sd.mp4',
      browser_native_hd_url: 'https://video.example/hd.mp4' } } }] } } });
  embedData({ owner: { id: '9', name: 'Some Page' } });
  embedData({ id: '43', playable_url: 'https://video.example/old.mp4', owner: { id: '9', name: 'Some Page' } });
  embedData({ id: '44', playable_url: 'http://video.example/insecure.mp4' });
  expect(embeddedMedia(document, '42')).toEqual({ urls: ['https://video.example/hd.mp4'], user: undefined });
  expect(embeddedMedia(document, '43')).toEqual({ urls: ['https://video.example/old.mp4'], user: 'Some Page' });
  expect(embeddedMedia(document, '44')).toBeUndefined();
});

test('reads the HD file from the list signed-in pages embed', () => {
  embedData({ media: { id: '50', owner: { id: '9', name: 'Some Page' }, videoDeliveryResponseFragment: {
    videoDeliveryResponseResult: { id: '50', progressive_urls: [
      { progressive_url: 'https://video.example/sd.mp4', metadata: { quality: 'SD' } },
      { progressive_url: 'https://video.example/hd.mp4', metadata: { quality: 'HD' } },
    ] } } } });
  embedData({ id: '51', progressive_urls: [{ progressive_url: 'https://video.example/only.mp4', metadata: null }] });
  expect(embeddedMedia(document, '50')).toEqual({ urls: ['https://video.example/hd.mp4'], user: 'Some Page' });
  expect(embeddedMedia(document, '51')).toEqual({ urls: ['https://video.example/only.mp4'], user: undefined });
});

test('finds the owner name elsewhere in the same data', () => {
  embedData({ a: { id: '42', owner: { id: '9' }, browser_native_hd_url: 'https://video.example/hd.mp4' },
    b: { video_owner: { id: '9', name: 'Some Page' } } });
  expect(embeddedMedia(document, '42')).toEqual({ urls: ['https://video.example/hd.mp4'], user: 'Some Page' });
});

test('prefers embedded files, then a playable file, then the video page for yt-dlp', () => {
  const post = { element: document.createElement('div'), row: document.createElement('div'), column: false };
  const video = document.createElement('video');
  video.src = 'blob:https://www.facebook.com/v';
  post.element.append(video);
  expect(postMedia(document, post)).toEqual({ urls: [], direct: true });
  expect(postMedia(document, { ...post, id: '5' })).toEqual({ urls: ['https://www.facebook.com/watch/?v=5'], direct: false });
  video.src = 'https://video.example/file.mp4';
  expect(postMedia(document, { ...post, id: '5' })).toEqual({ urls: ['https://video.example/file.mp4'], direct: true });
  embedData({ id: '5', browser_native_sd_url: 'https://video.example/sd.mp4' });
  expect(postMedia(document, { ...post, id: '5' })).toEqual({ urls: ['https://video.example/sd.mp4'], user: undefined, direct: true });
});

test('names files after the owner and the video ID', () => {
  const post = { element: document.createElement('div'), row: document.createElement('div'), column: false, id: '5' };
  expect(fileName(post, { urls: ['x'], direct: true, user: 'Some Page' })).toBe('Some Page [5]');
  expect(fileName({ ...post, id: undefined }, { urls: ['x'], direct: true })).toBe('Facebook video [facebook]');
});
