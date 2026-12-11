import type { Format, ProbeResult, Subtitle } from '@modviddl/sdk';

export interface SizeEstimate { bytes: number; approximate: boolean }
export interface VideoChoice {
  height: number;
  fps?: number;
  selector: string;
  size?: SizeEstimate;
}

export function videoSelector(height: number, preferMp4: boolean): string {
  const cap = `[height<=${height}]`;
  const any = `bv*${cap}+ba/b${cap}`;
  return preferMp4 ? `bv*${cap}[ext=mp4]+ba[ext=m4a]/b${cap}[ext=mp4]/${any}` : any;
}

function bitrate(format: Format): number {
  return (format.kind === 'audio' ? format.abrKbps ?? format.tbrKbps : format.tbrKbps) ?? 0;
}

export function estimateSize(video: Format, audio: Format | undefined, duration?: number): SizeEstimate | undefined {
  const estimate = (format: Format): SizeEstimate | undefined => {
    if (format.sizeBytes && format.sizeBytes > 0) {
      return { bytes: format.sizeBytes, approximate: format.sizeApprox === true };
    }
    if (duration && duration > 0 && bitrate(format) > 0) {
      return { bytes: Math.round(bitrate(format) * 125 * duration), approximate: true };
    }
  };
  const videoSize = estimate(video);
  if (!videoSize || video.kind === 'av') return videoSize;
  const audioSize = audio && estimate(audio);
  if (!audioSize) return;
  return { bytes: videoSize.bytes + audioSize.bytes, approximate: videoSize.approximate || audioSize.approximate };
}

function bestAudio(formats: Format[]): Format | undefined {
  return [...formats].sort((a, b) => bitrate(b) - bitrate(a) || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0];
}

export function videoChoices(probe: ProbeResult, preferMp4: boolean): VideoChoice[] {
  const heights = new Map<number, Format[]>();
  const audio = probe.formats.filter(format => format.kind === 'audio');
  const best = bestAudio(audio);
  const m4a = preferMp4 ? bestAudio(audio.filter(format => format.ext === 'm4a')) : undefined;

  for (const format of probe.formats) {
    if (format.kind === 'audio' || !format.height || format.height < 1) continue;
    const formats = heights.get(format.height) ?? [];
    formats.push(format);
    heights.set(format.height, formats);
  }
  return [...heights.keys()].sort((a, b) => b - a).map(height => {
    const formats = heights.get(height)!;
    formats.sort((a, b) => (b.fps ?? 0) - (a.fps ?? 0) || bitrate(b) - bitrate(a)
      || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0));
    const compatible = preferMp4 ? formats.find(format => format.ext === 'mp4' && (format.kind === 'av' || m4a)) : undefined;
    const video = compatible ?? formats[0];
    return {
      height, fps: video.fps, selector: videoSelector(height, preferMp4),
      size: estimateSize(video, compatible ? m4a : best, probe.durationSec),
    };
  });
}

export function preferredHeight(choices: VideoChoice[], quality: string): number | undefined {
  if (quality === 'best') return choices[0]?.height;
  return choices.find(choice => choice.height <= Number(quality))?.height ?? choices.at(-1)?.height;
}

export function subtitleChoices(subtitles: Subtitle[]): Subtitle[] {
  const ordered = [...subtitles].sort((a, b) => Number(a.auto) - Number(b.auto));
  const languages = new Map<string, Subtitle>();
  for (const subtitle of ordered) {
    if (!languages.has(subtitle.lang)) languages.set(subtitle.lang, subtitle);
  }
  return [...languages.values()];
}
