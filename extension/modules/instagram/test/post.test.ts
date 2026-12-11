// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { vi } from 'vitest';
import { embeddedMedia, fileName, postCode, postFor, postMedia } from '../src/post';
import { actionBar, comment, embedData, instagramPost, reelsItem } from './fixtures';

afterEach(() => {
  history.replaceState(null, '', '/');
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test('finds a feed post, its button group and its code', () => {
  const { post, row } = instagramPost({ code: 'Dgx_1' });
  const found = postFor(post.querySelector('video')!);
  expect(found?.element).toBe(post);
  expect(found?.row).toBe(row);
  expect(found?.code).toBe('Dgx_1');
  expect(found?.user).toBeUndefined();
  expect(found?.after).toBeUndefined();
  expect(found?.column).toBe(false);
});

test('finds a post page whose action bar sits beside the media, with the author in the link', () => {
  const main = document.createElement('main');
  const media = document.createElement('div');
  const video = document.createElement('video');
  media.append(video);
  const side = document.createElement('div');
  const { section, row } = actionBar();
  const link = document.createElement('a');
  link.href = '/b%C3%B8b/reel/XYZ_9/';
  link.append(document.createElement('time'));
  // Comments carry their own timestamp links, which point below the post.
  const reply = document.createElement('a');
  reply.href = '/p/XYZ_9/c/1234/';
  reply.append(document.createElement('time'));
  // Each comment has a like button; the list must not pass for the action bar.
  const comments = document.createElement('div');
  comments.append(comment(), comment(), comment());
  side.append(comments, reply, section, link);
  main.append(media, side);
  document.body.append(main);
  expect(postFor(video)).toEqual({ element: main, row, after: undefined, column: false, code: 'XYZ_9', user: 'bøb' });
});

test('finds the button column of the Reels viewer and takes the code of the reel in view from the URL', () => {
  const { item, column, share } = reelsItem();
  const found = postFor(item.querySelector('video')!)!;
  expect(found).toMatchObject({ element: item, row: column, after: share, column: true, code: undefined });

  history.replaceState(null, '', '/reels/FROM_URL/');
  const rect = vi.spyOn(item, 'getBoundingClientRect');
  rect.mockReturnValue({ top: 0, bottom: innerHeight } as DOMRect);
  expect(postCode(found)).toBe('FROM_URL');
  // A reel above or below the one in view must not take its code.
  rect.mockReturnValue({ top: innerHeight, bottom: innerHeight * 2 } as DOMRect);
  expect(postCode(found)).toBeUndefined();
  expect(postCode({ ...found, code: 'OWN' })).toBe('OWN');
});

test('does not borrow the action bar of another feed post', () => {
  const { section, post } = instagramPost();
  section.remove();
  instagramPost({ code: 'OTHER' });
  expect(postFor(post.querySelector('video')!)).toBeUndefined();
});

test('reads the best embedded version of every carousel video and skips images', () => {
  embedData({ other: { code: 'ZZZ', video_versions: [{ url: 'https://cdn.example/other.mp4' }] } });
  embedData({
    media: {
      code: 'ABC123', user: { username: 'alice' }, caption: { text: 'Embedded caption' },
      carousel_media: [
        { video_versions: [{ url: 'https://cdn.example/small.mp4', width: 360, height: 640 },
          { url: 'https://cdn.example/large.mp4', width: 720, height: 1280 }] },
        { image_versions2: {}, video_versions: null },
        { video_versions: [{ url: 'blob:https://www.instagram.com/x' }, { url: 'https://cdn.example/second.mp4' }] },
      ],
    },
  });
  expect(embeddedMedia(document, 'ABC123')).toEqual({
    urls: ['https://cdn.example/large.mp4', 'https://cdn.example/second.mp4'], user: 'alice', caption: 'Embedded caption',
  });
  expect(embeddedMedia(document, 'missing')).toBeUndefined();
});

test('falls back to HTTPS sources the page plays, then to the post page', () => {
  const direct = instagramPost({ videos: ['https://cdn.example/a.mp4', 'blob:https://www.instagram.com/b'] });
  expect(postMedia(document, postFor(direct.post.querySelector('video')!)!))
    .toEqual({ urls: ['https://cdn.example/a.mp4'], direct: true, user: undefined });
  const blob = instagramPost({ code: 'BLOB', videos: ['blob:https://www.instagram.com/c'] });
  expect(postMedia(document, postFor(blob.post.querySelector('video')!)!))
    .toEqual({ urls: ['https://www.instagram.com/p/BLOB/'], direct: false, user: undefined });
  const unknown = instagramPost({ link: '', videos: ['blob:https://www.instagram.com/d'] });
  expect(postMedia(document, postFor(unknown.post.querySelector('video')!)!).urls).toEqual([]);
});

test('names files after the author, a shortened caption and the post code', () => {
  const { post } = instagramPost();
  const found = postFor(post.querySelector('video')!)!;
  const long = `${'貓'.repeat(85)}\n\n#cat`;
  const media = { direct: true };
  expect(fileName(found, { ...media, urls: ['u'], user: 'alice', caption: ' Funny\n cat ' }, 0)).toBe('alice - Funny cat [ABC123]');
  expect(fileName(found, { ...media, urls: ['u'], user: 'alice', caption: long }, 0)).toBe(`alice - ${'貓'.repeat(80)}… [ABC123]`);
  expect(fileName(found, { ...media, urls: ['u', 'v'], user: 'alice' }, 1)).toBe('alice [ABC123-2]');
  expect(fileName({ ...found, code: undefined }, { ...media, urls: ['u'] }, 0)).toBe('Instagram video [instagram]');
});
