// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { fileName, findVideos, postId, streamUrl, videoUrl } from '../src/post';
import { mount, newPost, oldPost } from './fixtures';

afterEach(() => document.body.replaceChildren());

test('reads post IDs from Reddit post links only', () => {
  expect(postId('/r/videos/comments/AbC123/some_title/')).toBe('abc123');
  expect(postId('https://old.reddit.com/r/videos/comments/abc123')).toBe('abc123');
  expect(postId('/user/someone/comments/xyz9/')).toBe('xyz9');
  expect(postId('/comments/xyz9/')).toBe('xyz9');
  expect(postId('/r/videos/')).toBeUndefined();
  expect(postId('/r/videos/s/AbCdEf')).toBeUndefined();
  expect(postId('https://example.com/r/videos/comments/abc123/')).toBeUndefined();
  expect(postId('http://[')).toBeUndefined();
});

test('keeps v.redd.it playlists as they are and turns bare video links into the HLS playlist', () => {
  expect(streamUrl('https://v.redd.it/abc1/HLSPlaylist.m3u8?a=token&f=sd')).toBe('https://v.redd.it/abc1/HLSPlaylist.m3u8?a=token&f=sd');
  expect(streamUrl('https://v.redd.it/abc1/DASHPlaylist.mpd')).toBe('https://v.redd.it/abc1/DASHPlaylist.mpd');
  expect(streamUrl('https://v.redd.it/abc1')).toBe('https://v.redd.it/abc1/HLSPlaylist.m3u8');
  expect(streamUrl('https://v.redd.it/abc1/DASH_720.mp4')).toBeUndefined();
  expect(streamUrl('http://v.redd.it/abc1')).toBeUndefined();
  expect(streamUrl('https://example.com/abc1/HLSPlaylist.m3u8')).toBeUndefined();
  expect(streamUrl('/r/videos/comments/abc1/')).toBeUndefined();
  expect(streamUrl(null)).toBeUndefined();
});

test('finds new Reddit video posts by their player and skips other posts', () => {
  const video = newPost();
  const older = newPost({ id: 'ghi789', player: 'shreddit-player', permalink: '' });
  const image = newPost({ id: 'img1', video: false });
  const ad = document.createElement('shreddit-ad-post');
  ad.append(document.createElement('shreddit-player-2'));
  mount(video.post, older.post, image.post, ad);
  const found = findVideos(document);
  expect(found.map(item => item.id)).toEqual(['abc123', 'ghi789']);
  expect(found[0]).toMatchObject({ title: 'A funny cat', subreddit: 'r/videos', place: { container: video.media, kind: 'overlay' },
    stream: 'https://v.redd.it/vabc123/HLSPlaylist.m3u8?a=token&f=sd' });
});

test('finds old Reddit posts hosted on v.redd.it and places the button after share', () => {
  const video = oldPost();
  const link = oldPost({ id: 'ext1', domain: 'example.com' });
  const noShare = oldPost({ id: 'plain', share: false });
  mount(video.thing, link.thing, noShare.thing);
  const found = findVideos(document);
  expect(found.map(item => item.id)).toEqual(['def456', 'plain']);
  expect(found[0]).toMatchObject({ title: 'Old school clip', subreddit: 'r/videos', place: { container: video.buttons, kind: 'list' } });
  expect(found[0].place.before?.textContent).toBe('save');
  expect(found[1].place.before).toBeUndefined();
});

test('falls back to the content link, then the post, when the player has no stream', () => {
  const linked = newPost({ id: 'cl1', src: '' });
  linked.post.setAttribute('content-href', 'https://v.redd.it/vcl1');
  const crosspost = newPost({ id: 'cp1', src: '' });
  crosspost.post.setAttribute('content-href', '/r/other/comments/orig1/');
  mount(linked.post, crosspost.post);
  expect(findVideos(document).map(videoUrl)).toEqual(['https://v.redd.it/vcl1/HLSPlaylist.m3u8', 'https://www.reddit.com/comments/cp1/']);
});

test('builds the download URL and a file name from the title, or the subreddit without one', () => {
  expect(videoUrl({ id: 'abc123' })).toBe('https://www.reddit.com/comments/abc123/');
  expect(videoUrl({ id: 'abc123', stream: 'https://v.redd.it/x/HLSPlaylist.m3u8' })).toBe('https://v.redd.it/x/HLSPlaylist.m3u8');
  expect(fileName({ id: 'abc123', title: 'A funny cat', subreddit: 'r/videos' })).toBe('A funny cat [abc123]');
  expect(fileName({ id: 'abc123', subreddit: 'r/videos' })).toBe('r_videos [abc123]');
  expect(fileName({ id: 'abc123' })).toBe('reddit [abc123]');
  const long = fileName({ id: 'a1', title: `${'貓'.repeat(119)} ${'x'.repeat(10)}` });
  expect(long).toBe(`${'貓'.repeat(119)}… [a1]`);
});
