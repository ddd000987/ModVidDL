import type { createModuleApi, ErrorInfo, Job } from '@modviddl/sdk';
import { fileName, formatFor, heights, hostAttribute, playlistItem, preferredHeight, videoUrl } from './post';
import type { Placement, XVideo } from './post';
import type { Strings } from './strings';
import { styles } from './styles';

export type DownloadApi = Pick<ReturnType<typeof createModuleApi>, 'startDownload' | 'cancel' | 'reveal' | 'openSettings'
  | 'probe' | 'getSettings'>;
type Phase = 'idle' | 'starting' | 'running' | 'postprocess' | 'done' | 'error';
type Failure = 'start' | 'job' | 'reveal' | 'cancel' | 'settings';

const hostErrors = new Set(['host_not_installed', 'protocol_mismatch', 'component_missing', 'host_disconnected',
  'timeout', 'network', 'backend_failed']);
const settingsErrors = new Set(['host_not_installed', 'protocol_mismatch', 'component_missing']);
const svgNamespace = 'http://www.w3.org/2000/svg';
const circumference = 2 * Math.PI * 9;
// Offered when the host cannot list the qualities; `undefined` stands for the best one.
const commonHeights = [undefined, 1080, 720, 480];

interface View { host: HTMLElement; button: HTMLButtonElement; menu?: HTMLElement; video?: Element }
type Qualities = { state: 'loading' } | { state: 'ready'; heights: number[] } | { state: 'failed' };

/** Download state of one video, shared by every button rendered for it while X re-renders the timeline. */
export class VideoDownload {
  private readonly views = new Set<View>();
  private job?: Job;
  private starting = false;
  private failure?: { kind: Failure; error?: ErrorInfo };
  /** The view whose quality menu is open. */
  private open?: View;
  private qualities?: Qualities;

  /** `latest` returns the newest update seen for a job, which can arrive before startDownload returns. */
  constructor(
    private readonly document: Document,
    private readonly api: DownloadApi,
    private readonly strings: Strings,
    private readonly video: Omit<XVideo, 'article' | 'video' | 'place'>,
    private readonly latest: (id: string) => Job | undefined = () => undefined,
  ) {}

  /** `video` bounds the quality menu, which opens upward inside the player. */
  attach(place: Placement, video?: Element): HTMLElement {
    const host = this.document.createElement('span');
    host.setAttribute(hostAttribute, '');
    host.setAttribute(`data-${place.kind}`, '');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.document.createElement('style');
    style.textContent = styles;
    const button = this.document.createElement('button');
    button.type = 'button';
    button.className = 'main';
    const view: View = { host, button, video };
    // X opens the post or the media viewer, toggles playback and handles shortcuts on events inside it.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'keydown']) {
      host.addEventListener(type, event => event.stopPropagation());
    }
    button.addEventListener('click', event => {
      event.preventDefault();
      if (this.open === view) this.close(true);
      else void this.activate(view);
    });
    shadow.append(style, button);
    if (!this.video.gif) {
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      // Ask the host early, so the list is usually ready when the menu opens.
      button.addEventListener('pointerenter', () => this.load());
      const menu = this.document.createElement('div');
      menu.className = 'menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', this.strings.t('chooseQuality'));
      menu.tabIndex = -1;
      menu.hidden = true;
      menu.addEventListener('keydown', event => this.navigate(event));
      shadow.append(menu);
      view.menu = menu;
    }
    // X removes the control bar when the pointer leaves the video, taking an open menu with it.
    if (this.open && !this.open.host.isConnected) this.close();
    this.views.add(view);
    if (place.kind === 'overlay') place.container.append(host);
    else place.container.insertBefore(host, place.before ?? null);
    if (place.kind === 'actions') {
      const sibling = place.before ?? place.container.querySelector('button');
      const page = this.document.defaultView;
      if (sibling && page) {
        host.style.color = page.getComputedStyle(sibling).color;
        const height = sibling.getBoundingClientRect().height;
        if (height) host.style.setProperty('--size', `${height}px`);
      }
    }
    this.render();
    return host;
  }

  /** Closes the menu and stops listening to the page; used when the module is disabled. */
  dispose(): void {
    this.close();
  }

  updateJob(job: Job): void {
    if (job.id !== this.job?.id) return;
    this.job = job;
    // A failed cancel no longer matters once the job reports a new state.
    if (this.failure?.kind === 'cancel') this.failure = undefined;
    this.render();
  }

  /** Lists the qualities through the host once; a failed attempt is tried again the next time. */
  private load(): void {
    if (this.qualities && this.qualities.state !== 'failed') return;
    this.qualities = { state: 'loading' };
    void this.api.probe(videoUrl(this.video), { playlistItem: playlistItem(this.video), onError: () => {} })
      .catch(() => undefined)
      .then(result => {
        const list = result ? heights(result.formats) : [];
        this.qualities = list.length ? { state: 'ready', heights: list } : { state: 'failed' };
        if (this.open) this.fill(this.open);
      });
  }

  private show(view: View): void {
    this.close();
    this.load();
    const menu = view.menu!;
    menu.hidden = false;
    view.button.setAttribute('aria-expanded', 'true');
    this.open = view;
    this.document.addEventListener('click', this.outside, true);
    this.document.addEventListener('keydown', this.escape, true);
    // The player hides anything past its top edge.
    const room = view.video ? view.host.getBoundingClientRect().top - view.video.getBoundingClientRect().top - 12 : 0;
    menu.style.maxHeight = room > 0 ? `${room}px` : '';
    this.fill(view);
  }

  private fill(view: View): void {
    const menu = view.menu!;
    const active = view.host.shadowRoot!.activeElement;
    const items: HTMLElement[] = [];
    if (this.phase() === 'done') items.push(this.action(this.strings.t('openFolder'), () => void this.reveal()));
    const qualities = this.qualities!;
    if (qualities.state === 'loading') {
      items.push(this.note(this.strings.t('loadingQualities')));
      menu.setAttribute('aria-busy', 'true');
    } else {
      menu.removeAttribute('aria-busy');
      const list = qualities.state === 'ready' ? qualities.heights : commonHeights;
      items.push(...list.map(height => this.item(height)));
      if (qualities.state === 'failed') items.push(this.note(this.strings.t('qualitiesUnavailable')));
    }
    menu.replaceChildren(...items);
    // Keep the focus on an item the user moved to; it is gone only if the list was replaced.
    if (!active || active === menu || !active.isConnected) {
      (menu.querySelector<HTMLElement>('[role="menuitem"]') ?? menu).focus();
    }
    if (qualities.state === 'ready') void this.markPreferred(view, qualities.heights);
  }

  private close(restoreFocus = false): void {
    const view = this.open;
    if (!view) return;
    this.open = undefined;
    view.menu!.hidden = true;
    view.menu!.replaceChildren();
    view.button.setAttribute('aria-expanded', 'false');
    this.document.removeEventListener('click', this.outside, true);
    this.document.removeEventListener('keydown', this.escape, true);
    if (restoreFocus && view.button.isConnected) view.button.focus();
  }

  private readonly outside = (event: MouseEvent) => {
    if (this.open && (!this.open.host.isConnected || !event.composedPath().includes(this.open.host))) this.close();
  };

  private readonly escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.close(true);
  };

  private navigate(event: KeyboardEvent): void {
    const items = [...this.open?.menu!.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []];
    if (!items.length) return;
    const index = items.indexOf(this.open!.host.shadowRoot!.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length]!.focus();
  }

  private item(height: number | undefined): HTMLButtonElement {
    const quality = height ? `${height}p` : this.strings.t('quality.best');
    const item = this.action(quality, () => void this.start(height));
    item.dataset.height = String(height ?? 'best');
    item.setAttribute('aria-label', this.strings.t('downloadQuality', { quality }));
    return item;
  }

  private action(text: string, run: () => void): HTMLButtonElement {
    const item = this.document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    const label = this.document.createElement('span');
    label.textContent = text;
    item.append(label);
    item.addEventListener('click', event => {
      event.preventDefault();
      this.close(true);
      if (['idle', 'done', 'error'].includes(this.phase())) run();
    });
    return item;
  }

  private note(text: string): HTMLElement {
    const note = this.document.createElement('p');
    note.className = 'note';
    note.textContent = text;
    return note;
  }

  /** Marks the quality the setting prefers and moves the focus to it, unless the user has moved it already. */
  private async markPreferred(view: View, list: number[]): Promise<void> {
    const preferred = preferredHeight(list, await this.preferredQuality());
    if (this.open !== view || preferred === undefined) return;
    const menu = view.menu!;
    const item = menu.querySelector<HTMLElement>(`[data-height="${preferred}"]`);
    if (!item || item.querySelector('.badge')) return;
    const badge = this.document.createElement('span');
    badge.className = 'badge';
    badge.textContent = this.strings.t('preferred');
    item.append(badge);
    if (view.host.shadowRoot?.activeElement === menu.querySelector('[role="menuitem"]')) item.focus();
  }

  private async preferredQuality(): Promise<string> {
    try {
      const value = (await this.api.getSettings()).quality;
      return typeof value === 'string' ? value : 'best';
    } catch {
      return 'best';
    }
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

  private async activate(view: View): Promise<void> {
    const phase = this.phase();
    if (phase === 'starting') return;
    if (phase === 'running' || phase === 'postprocess') {
      const job = await this.api.cancel(this.job!.id, { onError: error => this.fail('cancel', error) });
      if (job) this.updateJob(job);
      return;
    }
    if (phase === 'error' && settingsErrors.has(this.error()?.code ?? '')) {
      await this.api.openSettings({ onError: value => this.fail('settings', value) });
      return;
    }
    if (view.menu) return this.show(view);
    if (phase === 'done') return this.reveal();
    await this.start();
  }

  private async reveal(): Promise<void> {
    this.failure = undefined;
    await this.api.reveal(this.job!.id, { onError: error => this.fail('reveal', error) });
  }

  private async start(height?: number): Promise<void> {
    this.job = undefined;
    this.failure = undefined;
    this.starting = true;
    this.render();
    let error: ErrorInfo | undefined;
    // yt-dlp would name the file after the whole post text.
    const job = await this.api.startDownload(videoUrl(this.video), formatFor(height),
      { fileName: fileName(this.video, height), playlistItem: playlistItem(this.video) },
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
    const menu = !this.video.gif;
    const label = {
      idle: this.strings.t(menu ? 'chooseDownload' : 'download'),
      starting: this.strings.t('starting'),
      running: percent === undefined ? this.strings.t('progressUnknown') : this.strings.t('progress', { percent: Math.floor(percent) }),
      postprocess: this.strings.t('postprocess'),
      done: this.strings.t(menu ? 'doneMenu' : 'done'),
      error: '',
    }[phase] || this.message();
    for (const view of this.views) {
      if (!view.host.isConnected) {
        this.views.delete(view);
        continue;
      }
      const { button } = view;
      // The menu only offers downloads, so it closes once one is in progress.
      if (this.open === view && !['idle', 'done', 'error'].includes(phase)) this.close();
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
