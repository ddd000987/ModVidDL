// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test } from 'vitest';
import { fileName, findVideo, pickSource, sources, videoId } from '../src/page';
import { mount, mp4, player } from './fixtures';

const setUrl = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
beforeEach(() => setUrl('https://hanime1.me/watch?v=409710'));
afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
});

test('reads the video number from watch page URLs only', () => {
  expect(videoId('https://hanime1.me/watch?v=409710')).toBe('409710');
  expect(videoId('https://hanime1.me/watch?v=409710&list=1')).toBe('409710');
  expect(videoId('https://hanime1.me/watch?v=abc')).toBeUndefined();
  expect(videoId('https://hanime1.me/download?v=409710')).toBeUndefined();
  expect(videoId('https://example.com/watch?v=409710')).toBeUndefined();
  expect(videoId('not a url')).toBeUndefined();
});

test('lists the MP4 sources over HTTPS, highest first, with their tokens', () => {
  const { video } = player();
  expect(sources(video)).toEqual([1080, 720, 480].map(height => ({ src: mp4('409710', height), height })));

  const unlabelled = player({ sizes: [480, 720] }).video;
  for (const source of unlabelled.querySelectorAll('source')) source.removeAttribute('size');
  expect(sources(unlabelled).map(source => source.height)).toEqual([720, 480]);

  const plain = player({ sizes: [] }).video;
  expect(sources(plain)).toEqual([]);
  plain.setAttribute('src', 'http://vdownload.hembed.com/1-720p.mp4');
  expect(sources(plain)).toEqual([]);
});

test('picks the highest source within the preferred quality, else the lowest', () => {
  const list = sources(player().video);
  expect(pickSource(list, 'best')?.height).toBe(1080);
  expect(pickSource(list, '1080')?.height).toBe(1080);
  expect(pickSource(list, '720')?.height).toBe(720);
  expect(pickSource(list, '360')?.height).toBe(480);
  expect(pickSource(list, 'nonsense')?.height).toBe(1080);
  expect(pickSource([], 'best')).toBeUndefined();
});

test('places the button in the Plyr control bar, or over the player until Plyr has built it', () => {
  const page = player();
  mount(page.heading, page.wrapper);
  expect(findVideo(document)).toMatchObject({ id: '409710', title: '[Studio] A title', player: page.video,
    place: { container: page.bar, before: page.pip, kind: 'bar' } });

  page.pip.remove();
  expect(findVideo(document)?.place.before).toBe(page.bar.querySelector('[data-plyr="fullscreen"]'));

  document.body.replaceChildren();
  const early = player({ controls: false });
  mount(early.wrapper);
  expect(findVideo(document)?.place).toEqual({ container: early.plyrBox, before: null, kind: 'overlay' });

  document.body.replaceChildren();
  const bare = player({ plyr: false });
  mount(bare.wrapper);
  const meta = document.createElement('meta');
  meta.setAttribute('property', 'og:title');
  meta.setAttribute('content', 'From meta - Hanime1.me');
  document.head.append(meta);
  expect(findVideo(document)).toMatchObject({ title: 'From meta', place: { container: bare.wrapper, kind: 'overlay' } });

  setUrl('https://hanime1.me/');
  expect(findVideo(document)).toBeUndefined();
});

test('names files after the title and video number', () => {
  expect(fileName({ id: '1', title: '[Studio]  A\ntitle' })).toBe('[Studio] A title [1]');
  expect(fileName({ id: '1' })).toBe('hanime1 [1]');
  expect(fileName({ id: '1', title: 'T', height: 720 })).toBe('T [1] 720p');
  expect(fileName({ id: '1', height: 480 })).toBe('hanime1 [1] 480p');
  const long = fileName({ id: '1', title: '字'.repeat(130) });
  expect([...long.replace(' [1]', '')]).toHaveLength(120);
  expect(long.endsWith('… [1]')).toBe(true);
});
