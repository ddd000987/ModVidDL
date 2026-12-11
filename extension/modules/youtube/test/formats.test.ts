import { expect, test } from 'vitest';
import type { Format, ProbeResult } from '@modviddl/sdk';
import { estimateSize, preferredHeight, subtitleChoices, videoChoices, videoSelector } from '../src/formats';
import { formatBytes, formatEta, formatPercent, videoLabel } from '../src/formatting';

const mp4: Format = { id: 'mp4', ext: 'mp4', kind: 'video', height: 1080, fps: 59.94, tbrKbps: 650, sizeBytes: 10_000 };
const m4a: Format = { id: 'm4a', ext: 'm4a', kind: 'audio', abrKbps: 128, sizeBytes: 2_000 };
const webm: Format = { id: 'webm', ext: 'webm', kind: 'video', height: 1080, fps: 60, tbrKbps: 900, sizeBytes: 20_000 };
const opus: Format = { id: 'opus', ext: 'webm', kind: 'audio', abrKbps: 192, sizeBytes: 3_000, sizeApprox: true };
const av: Format = { id: 'av', ext: 'mp4', kind: 'av', height: 720, fps: 30, sizeBytes: 5_000 };
const probe: ProbeResult = { title: 'Example', durationSec: 10, formats: [av, webm, mp4, m4a, opus], subtitles: [] };

test('uses the requested selectors and builds one row per height in descending order', () => {
  const compatible = 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]';
  expect(videoSelector(1080, true)).toBe(compatible);
  expect(videoSelector(1080, false)).toBe('bv*[height<=1080]+ba/b[height<=1080]');
  expect(videoChoices(probe, true)).toMatchObject([
    { height: 1080, fps: 59.94, selector: compatible, size: { bytes: 12_000, approximate: false } },
    { height: 720, size: { bytes: 5_000, approximate: false } },
  ]);
  expect(videoChoices(probe, false)[0]).toMatchObject({ fps: 60, size: { bytes: 23_000, approximate: true } });
  expect(probe.formats.map(format => format.id)).toEqual(['av', 'webm', 'mp4', 'm4a', 'opus']);
});

test('uses bitrate when file size is missing and avoids counting audio twice', () => {
  expect(estimateSize({ ...mp4, sizeBytes: undefined }, m4a, 10))
    .toEqual({ bytes: 814_500, approximate: true });
  expect(estimateSize(av, m4a, 10)).toEqual({ bytes: 5_000, approximate: false });
  expect(estimateSize(mp4, undefined, 10)).toBeUndefined();
});

test('preselects best or the preferred height and falls back to the closest lower choice', () => {
  const choices = videoChoices(probe, true);
  expect(preferredHeight(choices, 'best')).toBe(1080);
  expect(preferredHeight(choices, '1080')).toBe(1080);
  expect(preferredHeight(choices, '900')).toBe(720);
  expect(preferredHeight(choices, '360')).toBe(720);
  expect(preferredHeight([], 'best')).toBeUndefined();
});

test('orders manual subtitles before automatic ones and keeps the manual version of duplicate languages', () => {
  const english = { lang: 'en', name: 'English', auto: false };
  const chinese = { lang: 'zh-TW', name: 'Chinese', auto: true };
  expect(subtitleChoices([{ ...english, auto: true }, chinese, english])).toEqual([english, chinese]);
});

test('formats bytes, speed, ETA, progress, and high frame rates', () => {
  expect(formatBytes(1_500_000, 'en')).toBe('1.5 MB');
  expect(formatBytes(2_000_000, 'en', true)).toBe('2 MB/s');
  expect(formatEta(65, 'en')).toBe('1 min 5 sec');
  expect(formatPercent(42.5, 'en')).toBe('42.5%');
  expect(videoLabel(1080, 59.94)).toBe('1080p60');
  expect(videoLabel(720, 30)).toBe('720p');
});
