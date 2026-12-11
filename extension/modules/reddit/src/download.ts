import type { createModuleApi, ErrorInfo, Job } from '@modviddl/sdk';
import { fileName, hostAttribute, itemAttribute, videoUrl } from './post';
import type { RedditVideo } from './post';
import type { Strings } from './strings';
import { styles } from './styles';

export type DownloadApi = Pick<ReturnType<typeof createModuleApi>, 'startDownload' | 'cancel' | 'reveal' | 'openSettings'>;
type Phase = 'idle' | 'starting' | 'running' | 'postprocess' | 'done' | 'error';
type Failure = 'start' | 'job' | 'reveal' | 'cancel' | 'settings';

const hostErrors = new Set(['host_not_installed', 'protocol_mismatch', 'component_missing', 'host_disconnected',
  'timeout', 'network', 'backend_failed']);
const settingsErrors = new Set(['host_not_installed', 'protocol_mismatch', 'component_missing']);
const svgNamespace = 'http://www.w3.org/2000/svg';
const circumference = 2 * Math.PI * 9;
// Reddit serves video and audio as separate DASH streams; some videos have no audio.
const pageFormat = 'bv*+ba/b';

interface View { host: HTMLElement; button: HTMLButtonElement }

/** Download state of one video, shared by every button rendered for it while Reddit re-renders the feed. */
export class VideoDownload {
  private readonly views = new Set<View>();
  private job?: Job;
  private starting = false;
  private failure?: { kind: Failure; error?: ErrorInfo };

  /** `latest` returns the newest update seen for a job, which can arrive before startDownload returns. */
  constructor(
    private readonly document: Document,
    private readonly api: DownloadApi,
    private readonly strings: Strings,
    private readonly video: Omit<RedditVideo, 'place'>,
    private readonly latest: (id: string) => Job | undefined = () => undefined,
  ) {}

  attach(place: RedditVideo['place']): HTMLElement {
    const host = this.document.createElement('span');
    host.setAttribute(hostAttribute, '');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.document.createElement('style');
    style.textContent = styles;
    const button = this.document.createElement('button');
    button.type = 'button';
    // Reddit opens the post or toggles the player on clicks inside it.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) button.addEventListener(type, event => event.stopPropagation());
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void this.activate();
    });
    shadow.append(style, button);
    this.views.add({ host, button });
    if (place.kind === 'overlay') {
      host.setAttribute('data-overlay', '');
      const page = this.document.defaultView;
      const box = place.container as HTMLElement;
      // The overlay is positioned against the player's wrapper.
      if (page && ['', 'static'].includes(page.getComputedStyle(box).position)) box.style.position = 'relative';
      place.container.append(host);
    } else {
      const item = this.document.createElement('li');
      item.setAttribute(itemAttribute, '');
      item.append(host);
      place.container.insertBefore(item, place.before ?? null);
      const link = place.container.querySelector('a');
      const page = this.document.defaultView;
      if (link && page) host.style.color = page.getComputedStyle(link).color;
      host.setAttribute('data-list', '');
    }
    this.render();
    return host;
  }

  updateJob(job: Job): void {
    if (job.id !== this.job?.id) return;
    this.job = job;
    // A failed cancel no longer matters once the job reports a new state.
    if (this.failure?.kind === 'cancel') this.failure = undefined;
    this.render();
  }

  private phase(): Phase {
    if (this.starting) return 'starting';
    const job = this.job;
    if (job && (job.state === 'queued' || job.state === 'running')) {
      return job.state === 'running' && job.progress?.phase === 'postprocess' ? 'postprocess' : 'running';
    }
    if (this.failure || job?.state === 'error') return 'error';
    return job?.state === 'done' ? 'done' : 'idle';
  }

  private percent(): number | undefined {
    const value = this.job?.state === 'done' ? 100 : this.job?.progress?.percent;
    return value === undefined ? undefined : Math.min(100, Math.max(0, value));
  }

  private error(): ErrorInfo | undefined {
    return this.failure?.error ?? (this.job?.state === 'error' ? this.job.error : undefined);
  }

  private async activate(): Promise<void> {
    const phase = this.phase();
    if (phase === 'starting') return;
    if (phase === 'running' || phase === 'postprocess') {
      const job = await this.api.cancel(this.job!.id, { onError: error => this.fail('cancel', error) });
      if (job) this.updateJob(job);
      return;
    }
    if (phase === 'done') {
      this.failure = undefined;
      await this.api.reveal(this.job!.id, { onError: error => this.fail('reveal', error) });
      return;
    }
    if (phase === 'error' && settingsErrors.has(this.error()?.code ?? '')) {
      await this.api.openSettings({ onError: value => this.fail('settings', value) });
      return;
    }
    await this.start();
  }

  private async start(): Promise<void> {
    this.job = undefined;
    this.failure = undefined;
    this.starting = true;
    this.render();
    let error: ErrorInfo | undefined;
    const job = await this.api.startDownload(videoUrl(this.video), pageFormat, { fileName: fileName(this.video) },
      { onError: value => { error = value; } });
    this.starting = false;
    if (!job) return this.fail('start', error);
    const seen = this.latest(job.id);
    this.job = seen && seen.updatedAt >= job.updatedAt ? seen : job;
    this.render();
  }

  private fail(kind: Failure, error?: ErrorInfo): void {
    this.failure = { kind, error };
    this.render();
  }

  private message(): string {
    const code = this.error()?.code ?? '';
    const text = this.strings.t(hostErrors.has(code) ? `error.${code}` as 'error.network' : `error.${this.failure?.kind ?? 'job'}`);
    return this.strings.t(settingsErrors.has(code) ? 'openSettings' : 'failed', { message: text });
  }

  private render(): void {
    const phase = this.phase();
    const percent = this.percent();
    const label = {
      idle: this.strings.t('download'),
      starting: this.strings.t('starting'),
      running: percent === undefined ? this.strings.t('progressUnknown') : this.strings.t('progress', { percent: Math.floor(percent) }),
      postprocess: this.strings.t('postprocess'),
      done: this.strings.t('done'),
      error: '',
    }[phase] || this.message();
    for (const view of this.views) {
      if (!view.host.isConnected) {
        this.views.delete(view);
        continue;
      }
      const { button } = view;
      button.dataset.phase = phase;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-busy', String(phase === 'starting' || phase === 'postprocess'));
      button.replaceChildren(this.icon(phase, percent));
    }
  }

  private icon(phase: Phase, percent?: number): SVGSVGElement {
    const svg = this.svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    const add = (tag: string, attributes: Record<string, string>) => svg.append(this.svg(tag, attributes));
    if (phase === 'idle') {
      add('path', { d: 'M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 19.5h15' });
    } else if (phase === 'done') {
      add('path', { d: 'M5 12.5l4.5 4.5L19 7.5' });
    } else if (phase === 'error') {
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('path', { d: 'M12 7.5v5.5M12 16.5v.01' });
    } else if (phase === 'running' && percent !== undefined) {
      add('circle', { cx: '12', cy: '12', r: '9', class: 'track' });
      add('circle', { cx: '12', cy: '12', r: '9', class: 'meter', 'stroke-dasharray': String(circumference),
        'stroke-dashoffset': String(circumference * (1 - percent / 100)) });
      add('rect', { x: '9', y: '9', width: '6', height: '6', rx: '1', fill: 'currentColor', stroke: 'none' });
    } else {
      add('circle', { cx: '12', cy: '12', r: '9', class: 'track' });
      add('path', { d: 'M21 12a9 9 0 0 0-9-9', class: 'spin' });
      if (phase === 'running') add('rect', { x: '9', y: '9', width: '6', height: '6', rx: '1', fill: 'currentColor', stroke: 'none' });
    }
    return svg;
  }

  private svg<K extends keyof SVGElementTagNameMap>(tag: K | string, attributes: Record<string, string>): SVGElementTagNameMap[K] {
    const element = this.document.createElementNS(svgNamespace, tag) as SVGElementTagNameMap[K];
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }
}
