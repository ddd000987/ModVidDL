// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { embeddedMedia, fileName, postFor, postMedia } from '../src/post';
import { embedData, threadsPost } from './fixtures';

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test('finds the post, its innermost action row and its code', () => {
  const { post, row } = threadsPost({ code: 'Dgx_1', user: 'b%C3%B8b' });
  const found = postFor(post.querySelector('video')!);
  expect(found?.element).toBe(post);
  expect(found?.row).toBe(row);
  expect(found?.code).toBe('Dgx_1');
  expect(found?.user).toBe('bøb');
});

test('ignores videos whose post has no action row of its own', () => {
  const { post, row } = threadsPost();
  row.remove();
  // A quoted post nests its own container inside the outer post.
  const outer = threadsPost();
  const quoted = document.createElement('div');
  quoted.setAttribute('data-pressable-container', 'true');
  const video = document.createElement('video');
  quoted.append(video);
  outer.post.append(quoted);
  expect(postFor(post.querySelector('video')!)).toBeUndefined();
  expect(postFor(video)).toBeUndefined();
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
        { video_versions: [{ url: 'blob:https://www.threads.com/x' }, { url: 'https://cdn.example/second.mp4' }] },
      ],
    },
  });
  expect(embeddedMedia(document, 'ABC123')).toEqual({
    urls: ['https://cdn.example/large.mp4', 'https://cdn.example/second.mp4'], user: 'alice', caption: 'Embedded caption',
  });
  expect(embeddedMedia(document, 'missing')).toBeUndefined();
});

test('falls back to the HTTPS sources the page plays', () => {
  const { post } = threadsPost({ videos: ['https://cdn.example/a.mp4', 'blob:https://www.threads.com/b', ''] });
  const media = postMedia(document, postFor(post.querySelector('video')!)!);
  expect(media).toEqual({ urls: ['https://cdn.example/a.mp4'], user: 'alice', caption: 'Funny cat' });
});

test('names files after the author, a shortened caption and the post code', () => {
  const { post } = threadsPost();
  const found = postFor(post.querySelector('video')!)!;
  const long = `${'貓'.repeat(85)}\n\n#cat`;
  expect(fileName(found, { urls: ['u'], user: 'alice', caption: ' Funny\n cat ' }, 0)).toBe('alice - Funny cat [ABC123]');
  expect(fileName(found, { urls: ['u'], user: 'alice', caption: long }, 0)).toBe(`alice - ${'貓'.repeat(80)}… [ABC123]`);
  expect(fileName(found, { urls: ['u', 'v'], caption: '' }, 1)).toBe('alice [ABC123-2]');
  expect(fileName({ ...found, user: undefined, code: undefined }, { urls: ['u'] }, 0)).toBe('Threads video [threads]');
});
