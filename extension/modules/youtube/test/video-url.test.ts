import { expect, test } from 'vitest';
import { videoPage } from '../src/video-url';

test('normalizes watch and Shorts URLs to a watch URL for the backend', () => {
  expect(videoPage(new URL('https://www.youtube.com/watch?v=a-b_C&t=30&list=abc')))
    .toEqual({ id: 'a-b_C', kind: 'watch', url: 'https://www.youtube.com/watch?v=a-b_C' });
  expect(videoPage(new URL('https://www.youtube.com/shorts/a-b_C?feature=share')))
    .toEqual({ id: 'a-b_C', kind: 'shorts', url: 'https://www.youtube.com/watch?v=a-b_C' });
});

test.each([
  'https://www.youtube.com/',
  'https://www.youtube.com/watch',
  'https://www.youtube.com/watch?v=',
  'https://www.youtube.com/watch?v=bad%2Fid',
  'https://www.youtube.com/shorts/id/extra',
  'https://www.youtube.com/embed/id',
  'https://www.youtube.com/live_chat?v=id',
  'https://bad-youtube.com/watch?v=id',
])('skips unsupported page %s', url => {
  expect(videoPage(new URL(url))).toBeUndefined();
});
