import type { createModuleApi, ErrorInfo, Job } from '@modviddl/sdk';
import { fileName, hostAttribute, postId, postMedia } from './post';
import type { FacebookPost } from './post';
import type { Strings } from './strings';
import { styles } from './styles';

export type DownloadApi = Pick<ReturnType<typeof createModuleApi>, 'startDownload' | 'cancel' | 'reveal' | 'openSettings'>;
type Phase = 'idle' | 'starting' | 'running' | 'postprocess' | 'done' | 'error';
type Failure = 'noVideo' | 'start' | 'job' | 'reveal' | 'cancel' | 'settings';

const hostErrors = new Set(['host_not_installed', 'protocol_mismatch', 'component_missing', 'host_disconnected',
  'timeout', 'network', 'backend_failed']);
const settingsErrors = new Set(['host_not_installed', 'protocol_mismatch', 'component_missing']);
const active = (job: Job) => job.state === 'queued' || job.state === 'running';
const svgNamespace = 'http://www.w3.org/2000/svg';
const circumference = 2 * Math.PI * 9;
// A direct MP4 link has a single format that already has audio and video.
const directFormat = 'b';
// A post page lists separate video and audio streams as well as combined ones.
const pageFormat = 'bv*+ba/b';

interface View { host: HTMLElement; button: HTMLButtonElement; post: FacebookPost }

/** Download state of one post, shared by every button rendered for it while Facebook re-renders the feed. */
export class PostDownload {
  private readonly jobs = new Map<string, Job>();
  private readonly views = new Set<View>();
  private starting = false;
  private failure?: { kind: Failure; error?: ErrorInfo };

  /** `latest` returns the newest update seen for a job, which can arrive before startDownload returns. */
  constructor(
    private readonly document: Document,
    private readonly api: DownloadApi,
    private readonly strings: Strings,
    private readonly latest: (id: string) => Job | undefined = () => undefined,
  ) {}

  attach(post: FacebookPost): HTMLElement {
    const host = this.document.createElement('span');
    host.setAttribute(hostAttribute, '');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.document.createElement('style');
    style.textContent = styles;
    const button = this.document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void this.activate(view);
    });
    shadow.append(style, button);
    const view = { host, button, post };
    this.views.add(view);
    if (post.column) host.setAttribute('data-column', '');
    const previous = post.after ?? post.row.lastElementChild;
    if (post.after) post.after.after(host);
    else post.row.append(host);
    const page = this.document.defaultView;
    // Facebook tints its sprite icons with filters, so the bar's text color stands in for the icon color.
    const label = [...post.row.querySelectorAll('span, div')]
      .find(element => [...element.childNodes].some(node => node.nodeType === 3 && node.textContent?.trim()));
    host.style.color = page?.getComputedStyle(label ?? post.row).color ?? '';
    // Items in the Reels column are spaced by the bottom margin of all but the last.
    if (post.column && previous) host.style.marginTop = page?.getComputedStyle(post.row.firstElementChild ?? previous).marginBottom ?? '';
    this.render();
    return host;
  }

  updateJob(job: Job): void {
    if (!this.jobs.has(job.id)) return;
    this.jobs.set(job.id, job);
    // A failed cancel no longer matters once the job reports a new state.
    if (this.failure?.kind === 'cancel') this.failure = undefined;
    this.render();
  }

  private phase(): Phase {
    if (this.starting) return 'starting';
    const jobs = [...this.jobs.values()];
    const running = jobs.filter(active);
    if (running.length) {
      return running.every(job => job.state === 'running' && job.progress?.phase === 'postprocess') ? 'postprocess' : 'running';
    }
    if (this.failure || jobs.some(job => job.state === 'error')) return 'error';
    return jobs.some(job => job.state === 'done') ? 'done' : 'idle';
  }

  private percent(): number | undefined {
    const jobs = [...this.jobs.values()].filter(job => job.state !== 'cancelled' && job.state !== 'error');
    const values = jobs.map(job => job.state === 'done' ? 100 : job.progress?.percent);
    if (!values.length || values.some(value => value === undefined)) return undefined;
    return Math.min(100, Math.max(0, (values as number[]).reduce((sum, value) => sum + value, 0) / values.length));
  }

  private async activate(view: View): Promise<void> {
    const phase = this.phase();
    if (phase === 'starting') return;
    if (phase === 'running' || phase === 'postprocess') return this.cancel();
    if (phase === 'done') {
      const done = [...this.jobs.values()].filter(job => job.state === 'done').at(-1);
      this.failure = undefined;
      if (done) await this.api.reveal(done.id, { onError: error => this.fail('reveal', error) });
      return;
    }
    const error = this.failure?.error ?? [...this.jobs.values()].find(job => job.state === 'error')?.error;
    if (phase === 'error' && settingsErrors.has(error?.code ?? '')) {
      await this.api.openSettings({ onError: value => this.fail('settings', value) });
      return;
    }
    await this.start(view.post);
  }

  private async start(found: FacebookPost): Promise<void> {
    const post = { ...found, id: postId(found) };
    this.jobs.clear();
    this.failure = undefined;
    const media = postMedia(this.document, post);
    if (!media.urls.length) return this.fail('noVideo');
    this.starting = true;
    this.render();
    let error: ErrorInfo | undefined;
    // yt-dlp names a post page download after the author; a direct link would otherwise get a hash.
    const jobs = await Promise.all(media.urls.map(url => this.api.startDownload(
      url, media.direct ? directFormat : pageFormat, media.direct ? { fileName: fileName(post, media) } : {},
      { onError: value => { error ??= value; } },
    )));
    this.starting = false;
    for (const job of jobs) {
      if (!job) continue;
      const seen = this.latest(job.id);
      this.jobs.set(job.id, seen && seen.updatedAt >= job.updatedAt ? seen : job);
    }
    if (!this.jobs.size) return this.fail('start', error);
    this.render();
  }

  private async cancel(): Promise<void> {
    const running = [...this.jobs.values()].filter(active);
    const results = await Promise.all(running.map(job => this.api.cancel(job.id, { onError: error => this.fail('cancel', error) })));
    for (const job of results) if (job) this.updateJob(job);
  }

  private fail(kind: Failure, error?: ErrorInfo): void {
    this.failure = { kind, error };
    this.render();
  }

  private message(): string {
    const error = this.failure?.error ?? [...this.jobs.values()].find(job => job.state === 'error')?.error;
    const code = error?.code ?? '';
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
      const text = this.document.createElement('span');
      text.className = 'label';
      text.textContent = phase === 'running' && percent !== undefined ? `${Math.floor(percent)}%` : '';
      button.replaceChildren(this.icon(phase, percent), text);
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
