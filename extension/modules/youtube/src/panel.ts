import type { createModuleApi, ErrorInfo, Job, JobOptions, ModuleSettings, ProbeResult } from '@modviddl/sdk';
import { preferredHeight, subtitleChoices, videoChoices } from './formats';
import { formatBytes, formatEta, formatPercent, videoLabel } from './formatting';
import type { Strings } from './strings';
import { styles } from './styles';

export type PanelApi = Pick<ReturnType<typeof createModuleApi>, 'probe' | 'startDownload'
  | 'getSettings' | 'reveal' | 'cancel' | 'openSettings'>;
/** `row`: a pill beside the watch page buttons. `rail`: an icon over a label in the vertical Shorts rail. */
export type PanelLayout = 'row' | 'rail';
type Choice = { selector: string; audioOnly?: JobOptions['audioOnly'] };
type Failure = 'probe' | 'start' | 'job' | 'reveal' | 'cancel' | 'settings';
// Stroke paths on a 24 × 24 grid, drawn with currentColor.
const icons = {
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 19.5h14'],
  // Fills the 24px box like YouTube's own watch page icons (drawn with a 2px stroke in styles.ts).
  downloadRow: ['M12 3v13', 'M6 10l6 6 6-6', 'M4 21h16'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
} as const;
const hostErrors = {
  host_not_installed: 'error.host_not_installed',
  protocol_mismatch: 'error.protocol_mismatch',
  component_missing: 'error.component_missing',
  host_disconnected: 'error.host_disconnected',
  timeout: 'error.timeout',
  network: 'error.network',
  backend_failed: 'error.backend_failed',
  checksum_mismatch: 'error.checksum_mismatch',
} as const;

export class DownloadPanel {
  readonly host: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  // The watch page row names its icon-only button in a tooltip styled like YouTube's own.
  private readonly tooltip?: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly subtitle: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly fields: HTMLElement;
  private readonly subtitleFields: HTMLFieldSetElement;
  private readonly subtitles: HTMLInputElement;
  private readonly language: HTMLSelectElement;
  private readonly embed: HTMLInputElement;
  private readonly submit: HTMLButtonElement;
  private readonly jobList: HTMLElement;
  private readonly choices = new Map<string, Choice>();
  // Tracked explicitly instead of reading `input:checked`, so the choice never
  // depends on how the page or a DOM implementation groups radio buttons.
  private selectedValue?: string;
  private readonly jobs = new Map<string, { job: Job; row: HTMLElement }>();
  // Jobs whose cancel request is in flight; rows are rebuilt on every progress update.
  private readonly cancelling = new Set<string>();
  private probeVersion = 0;
  private starting = false;
  private disposed = false;

  constructor(
    private readonly page: Window,
    private readonly url: string,
    private readonly api: PanelApi,
    private readonly strings: Strings,
    private readonly layout: PanelLayout = 'row',
  ) {
    this.host = this.element('span');
    this.host.dataset.modviddlYoutube = '';
    this.host.dataset.layout = layout;
    const shadow = this.host.attachShadow({ mode: 'open' });
    const style = this.element('style', styles);
    // The Shorts rail labels its icons like YouTube's own; the watch page row shows the icon alone.
    const label = this.strings.t('download');
    this.trigger = this.button(layout === 'rail' ? label : '', () => this.isOpen ? this.close(true) : this.open(), 'trigger');
    this.trigger.prepend(this.icon(layout === 'rail' ? 'download' : 'downloadRow'));
    if (layout === 'row') {
      this.trigger.setAttribute('aria-label', label);
      const spot = this.element('span', undefined, 'spot');
      this.trigger.prepend(this.element('span', undefined, 'glow'), spot);
      // YouTube's hover light follows the pointer.
      this.trigger.addEventListener('pointermove', event => {
        const rect = this.trigger.getBoundingClientRect();
        spot.style.left = `${event.clientX - rect.left}px`;
        spot.style.top = `${event.clientY - rect.top}px`;
      });
      this.tooltip = this.element('div', label, 'tooltip');
      this.tooltip.hidden = true;
      this.tooltip.setAttribute('aria-hidden', 'true');
      if (typeof this.tooltip.showPopover === 'function') this.tooltip.setAttribute('popover', 'manual');
      this.trigger.addEventListener('pointerenter', this.showTooltip);
      this.trigger.addEventListener('pointerleave', this.hideTooltip);
      this.trigger.addEventListener('focus', () => { if (this.trigger.matches(':focus-visible')) this.showTooltip(); });
      this.trigger.addEventListener('blur', this.hideTooltip);
      this.trigger.addEventListener('click', this.hideTooltip);
    }
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('aria-controls', 'download-panel');
    this.trigger.setAttribute('aria-haspopup', 'dialog');

    this.panel = this.element('section', undefined, 'panel');
    this.panel.id = 'download-panel';
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', this.strings.t('download'));
    if (typeof this.panel.showPopover === 'function') this.panel.setAttribute('popover', 'manual');

    const header = this.element('header', undefined, 'header');
    this.closeButton = this.button('', () => this.close(true), 'icon-button');
    this.closeButton.setAttribute('aria-label', this.strings.t('close'));
    this.closeButton.title = this.strings.t('close');
    this.closeButton.append(this.icon('close'));
    const heading = this.element('div', undefined, 'heading');
    this.subtitle = this.element('p', undefined, 'subtitle');
    this.subtitle.hidden = true;
    heading.append(this.element('h2', this.strings.t('download')), this.subtitle);
    header.append(heading, this.closeButton);
    this.notice = this.element('div', undefined, 'notice');
    this.notice.setAttribute('role', 'status');

    this.form = this.element('form');
    this.fields = this.element('div');
    this.subtitleFields = this.group('subtitles');
    this.subtitles = this.checkbox();
    this.language = this.element('select');
    this.embed = this.checkbox();
    this.subtitles.addEventListener('change', () => this.updateSubtitles());
    const subtitleLabel = this.label(this.strings.t('subtitles'), this.subtitles);
    const languageLabel = this.label(this.strings.t('subtitleLanguage'), this.language);
    const embedLabel = this.label(this.strings.t('subtitles.embed'), this.embed);
    this.subtitleFields.append(subtitleLabel, languageLabel, embedLabel);
    this.submit = this.element('button', this.strings.t('download'), 'submit');
    this.submit.type = 'submit';
    const actions = this.element('div', undefined, 'actions');
    actions.append(this.submit);
    this.form.append(this.fields, this.subtitleFields, actions);
    this.fields.addEventListener('change', event => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === 'radio' && target.checked) {
        this.selectedValue = target.value;
        for (const radio of this.fields.querySelectorAll<HTMLInputElement>('input[type=radio]')) {
          if (radio !== target) radio.checked = false;
        }
      }
      this.updateSubtitles();
    });
    this.form.addEventListener('submit', event => {
      event.preventDefault();
      void this.start();
    });

    this.jobList = this.element('ul', undefined, 'jobs');
    this.panel.append(header, this.notice, this.form, this.jobList);
    shadow.append(style, this.trigger, this.panel);
    if (this.tooltip) shadow.append(this.tooltip);
  }

  private get isOpen(): boolean { return !this.panel.hidden; }

  attach(anchor: HTMLElement, share?: Element): void {
    const before = share?.nextSibling ?? null;
    if (this.host.parentElement === anchor && (!share || before === this.host)) return;
    const wasOpen = this.isOpen;
    if (wasOpen) this.close();
    anchor.insertBefore(this.host, before);
  }

  dispose(): void {
    this.disposed = true;
    this.hideTooltip();
    this.close();
    this.host.remove();
  }

  updateJob(job: Job): void {
    const previous = this.jobs.get(job.id);
    if (!previous && (!this.starting || this.url !== job.url)) return;
    if (previous && Date.parse(job.updatedAt) < Date.parse(previous.job.updatedAt)) return;
    this.showJob(job);
  }

  private open(): void {
    this.panel.hidden = false;
    this.trigger.setAttribute('aria-expanded', 'true');
    this.form.hidden = true;
    this.message(this.strings.t('loading'), 'loading');
    if (this.panel.hasAttribute('popover')) {
      try { this.panel.showPopover(); }
      catch { this.panel.removeAttribute('popover'); }
    }
    this.position();
    this.closeButton.focus();
    this.page.document.addEventListener('click', this.outside, true);
    this.page.document.addEventListener('keydown', this.escape, true);
    this.page.addEventListener('resize', this.position);
    this.page.addEventListener('scroll', this.position, true);
    void this.loadFormats(++this.probeVersion);
  }

  private close(restoreFocus = false): void {
    if (!this.isOpen) return;
    if (this.panel.isConnected && this.panel.hasAttribute('popover')) this.panel.hidePopover();
    this.panel.hidden = true;
    this.trigger.setAttribute('aria-expanded', 'false');
    this.probeVersion++;
    this.page.document.removeEventListener('click', this.outside, true);
    this.page.document.removeEventListener('keydown', this.escape, true);
    this.page.removeEventListener('resize', this.position);
    this.page.removeEventListener('scroll', this.position, true);
    if (restoreFocus) this.trigger.focus();
  }

  // Centred 16px above the button like YouTube's tooltips, or below it when there is no room above.
  private readonly showTooltip = () => {
    const tooltip = this.tooltip;
    if (!tooltip || this.isOpen || !this.host.isConnected) return;
    tooltip.hidden = false;
    if (tooltip.hasAttribute('popover')) {
      try { tooltip.showPopover(); }
      catch { tooltip.removeAttribute('popover'); }
    }
    const rect = this.trigger.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const gap = 16;
    const padding = 8;
    const top = rect.top - gap - box.height;
    tooltip.style.top = `${top >= padding ? top : rect.bottom + gap}px`;
    const left = rect.left + rect.width / 2 - box.width / 2;
    tooltip.style.left = `${Math.max(padding, Math.min(left, this.page.innerWidth - box.width - padding))}px`;
  };

  private readonly hideTooltip = () => {
    const tooltip = this.tooltip;
    if (!tooltip || tooltip.hidden) return;
    if (tooltip.isConnected && tooltip.hasAttribute('popover')) tooltip.hidePopover();
    tooltip.hidden = true;
  };

  private readonly outside = (event: MouseEvent) => {
    if (!event.composedPath().includes(this.host)) this.close();
  };

  private readonly escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.close(true);
  };

  private readonly position = () => {
    if (!this.isOpen) return;
    const rect = this.trigger.getBoundingClientRect();
    const padding = 8;
    const width = this.panel.getBoundingClientRect().width;
    if (this.layout === 'rail') {
      // Beside the rail, on the side of the video, so the panel never covers the other rail buttons.
      const maxHeight = Math.min(480, Math.max(0, this.page.innerHeight - padding * 2));
      const height = Math.min(this.panel.scrollHeight, maxHeight);
      this.panel.style.left = `${Math.max(padding, rect.left - width - padding)}px`;
      this.panel.style.maxHeight = `${maxHeight}px`;
      this.panel.style.top = `${Math.max(padding, Math.min(rect.top, this.page.innerHeight - height - padding))}px`;
      this.panel.style.bottom = 'auto';
      return;
    }
    const below = this.page.innerHeight - rect.bottom - padding;
    const above = rect.top - padding;
    const height = this.panel.scrollHeight;
    const placeAbove = below < height && above > below;
    this.panel.style.left = `${Math.max(padding, Math.min(rect.left, this.page.innerWidth - width - padding))}px`;
    this.panel.style.maxHeight = `${Math.min(480, Math.max(0, (placeAbove ? above : below) - padding))}px`;
    this.panel.style.top = placeAbove ? 'auto' : `${rect.bottom + padding}px`;
    this.panel.style.bottom = placeAbove ? `${this.page.innerHeight - rect.top + padding}px` : 'auto';
  };

  private async loadFormats(version: number): Promise<void> {
    let error: ErrorInfo | undefined;
    const [probe, settings] = await Promise.all([
      this.api.probe(this.url, { onError: value => { error = value; } }),
      this.api.getSettings(),
    ]);
    if (version !== this.probeVersion || this.disposed) return;
    if (!probe) this.failure('probe', error);
    else if (!probe.formats.length) this.message(this.strings.t('noFormats'));
    else {
      this.configureForm(probe, settings);
      this.form.hidden = false;
      this.message('');
    }
    this.position();
  }

  private configureForm(probe: ProbeResult, settings: ModuleSettings): void {
    this.fields.replaceChildren();
    this.choices.clear();
    this.selectedValue = undefined;
    this.subtitle.textContent = probe.title;
    this.subtitle.title = probe.title;
    this.subtitle.hidden = !probe.title;
    const video = videoChoices(probe, settings.preferMp4 !== false);
    const selected = preferredHeight(video, typeof settings.quality === 'string' ? settings.quality : '1080');

    if (video.length) {
      const group = this.group('video');
      for (const choice of video) {
        const value = String(choice.height);
        const label = this.formatChoice(value, videoLabel(choice.height, choice.fps), choice, choice.height === selected);
        if (choice.size) {
          const bytes = formatBytes(choice.size.bytes, this.strings.language);
          const size = (choice.size.approximate ? '~' : '') + bytes;
          const estimate = this.element('span', size, 'estimate');
          estimate.setAttribute('aria-label', this.strings.t('size', { value: size }));
          label.append(estimate);
        }
        group.append(label);
      }
      this.fields.append(group);
    }
    const audio = this.group('audio');
    for (const audioOnly of ['mp3', 'm4a'] as const) {
      audio.append(this.formatChoice(audioOnly, this.strings.t(`audio.${audioOnly}`),
        { selector: 'ba/b', audioOnly }, selected === undefined && audioOnly === 'mp3'));
    }
    this.fields.append(audio);

    const languages = subtitleChoices(probe.subtitles);
    this.language.replaceChildren(...languages.map(({ lang, name, auto }) => {
      const option = this.element('option', auto ? this.strings.t('subtitles.auto', { name }) : name);
      option.value = lang;
      return option;
    }));
    const preferred = languages.find(({ lang }) =>
      typeof settings.subtitleLang === 'string' && lang.toLowerCase() === settings.subtitleLang.toLowerCase());
    this.subtitles.checked = preferred !== undefined;
    if (preferred) this.language.value = preferred.lang;
    this.embed.checked = settings.embedSubtitles !== false;
    this.submit.disabled = this.starting;
    this.updateSubtitles();
  }

  private updateSubtitles(): void {
    const choice = this.selectedChoice();
    this.subtitleFields.hidden = !choice || Boolean(choice.audioOnly) || !this.language.options.length;
    this.language.disabled = this.embed.disabled = !this.subtitles.checked;
  }

  private selectedChoice(): Choice | undefined {
    return this.selectedValue === undefined ? undefined : this.choices.get(this.selectedValue);
  }

  private async start(): Promise<void> {
    const choice = this.selectedChoice();
    if (!choice || this.starting || this.form.hidden) return;
    const version = this.probeVersion;
    const options: JobOptions = {};
    if (choice.audioOnly) options.audioOnly = choice.audioOnly;
    else if (this.subtitles.checked && !this.subtitleFields.hidden && this.language.value) {
      options.subtitles = [this.language.value];
      options.embedSubtitles = this.embed.checked;
    }
    this.setStarting(true);
    let error: ErrorInfo | undefined;
    const job = await this.api.startDownload(this.url, choice.selector, options, { onError: value => { error = value; } });
    if (this.disposed) return;
    this.setStarting(false);
    if (job && !this.jobs.has(job.id)) this.showJob(job);
    if (version === this.probeVersion) {
      if (job) this.message('');
      else this.failure('start', error);
    }
    this.position();
    const row = job && this.jobs.get(job.id)?.row;
    if (row && this.isOpen) this.highlight(row);
  }

  // The starting state shows on the button that was just pressed, where the user is looking.
  private setStarting(starting: boolean): void {
    this.starting = this.submit.disabled = starting;
    this.submit.classList.toggle('busy', starting);
    this.submit.toggleAttribute('aria-busy', starting);
    this.submit.textContent = this.strings.t(starting ? 'starting' : 'download');
  }

  // Scrolls the new download into view at the bottom of the panel and flashes it once, so starting a
  // download never looks like nothing happened.
  private highlight(row: HTMLElement): void {
    row.classList.remove('new');
    void row.offsetWidth;
    row.classList.add('new');
    row.addEventListener('animationend', () => row.classList.remove('new'), { once: true });
    const bottom = row.offsetTop + row.offsetHeight + 8;
    if (bottom <= this.panel.scrollTop + this.panel.clientHeight) return;
    const reduced = this.page.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.panel.scrollTo({ top: bottom - this.panel.clientHeight, behavior: reduced ? 'auto' : 'smooth' });
  }

  private async cancel(id: string): Promise<void> {
    if (this.cancelling.has(id)) return;
    this.cancelling.add(id);
    const current = this.jobs.get(id);
    if (current) this.showJob(current.job);
    let error: ErrorInfo | undefined;
    const job = await this.api.cancel(id, { onError: value => { error = value; } });
    if (this.disposed) return;
    if (job) {
      this.updateJob(job);
      if (!this.form.hidden) this.message('');
      return;
    }
    this.cancelling.delete(id);
    const latest = this.jobs.get(id);
    if (latest) this.showJob(latest.job);
    this.failure('cancel', error);
  }

  private showJob(job: Job): void {
    const previous = this.jobs.get(job.id);
    const row = previous?.row ?? this.element('li', undefined, 'job');
    const title = this.element('strong', job.title || job.url);
    const progress = job.progress;
    const postprocess = job.state === 'running' && progress?.phase === 'postprocess';
    const status = job.state === 'error'
      ? this.failureMessage('job', job.error)
      : this.strings.t(postprocess ? 'job.postprocess' : `job.${job.state}`);
    row.replaceChildren(title, this.element('p', status, job.state === 'error' ? 'error' : undefined));
    if (job.state === 'running') {
      const bar = this.element('progress');
      bar.max = 100;
      if (progress?.percent !== undefined) bar.value = progress.percent;
      bar.setAttribute('aria-label', this.strings.t('progress'));
      row.append(bar);

      const locale = this.strings.language;
      const details = [];
      if (progress?.percent !== undefined) details.push(formatPercent(progress.percent, locale));
      if (progress?.speedBps !== undefined) details.push(formatBytes(progress.speedBps, locale, true));
      if (progress?.etaSec !== undefined) details.push(this.strings.t('eta', { time: formatEta(progress.etaSec, locale) }));
      if (details.length) row.append(this.element('p', details.join(' · ')));
    }
    if (job.state === 'queued' || job.state === 'running') {
      const cancel = this.button(this.strings.t('cancel'), () => void this.cancel(job.id), 'secondary');
      cancel.disabled = this.cancelling.has(job.id);
      row.append(cancel);
    } else this.cancelling.delete(job.id);
    if (job.state === 'done') row.append(this.button(this.strings.t('openFolder'), () => {
      void this.api.reveal(job.id, { onError: error => this.failure('reveal', error) });
    }, 'secondary'));
    if (job.state === 'error' && this.needsSettings(job.error?.code)) row.append(this.settingsButton());
    this.jobs.set(job.id, { job, row });
    if (!previous) this.jobList.prepend(row);
    this.position();
  }

  private message(content: string, className?: string): void {
    this.notice.replaceChildren();
    if (content) this.notice.append(this.element('p', content, className));
  }

  private icon(name: keyof typeof icons): SVGSVGElement {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = this.page.document.createElementNS(namespace, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const data of icons[name]) {
      const path = this.page.document.createElementNS(namespace, 'path');
      path.setAttribute('d', data);
      svg.append(path);
    }
    return svg;
  }

  private needsSettings(code?: string): boolean {
    return code === 'host_not_installed' || code === 'protocol_mismatch' || code === 'component_missing';
  }

  private settingsButton(): HTMLButtonElement {
    return this.button(this.strings.t('openSettings'), () => {
      void this.api.openSettings({ onError: error => this.failure('settings', error) });
    }, 'secondary');
  }

  private failureMessage(fallback: Failure, error?: ErrorInfo): string {
    const code = error?.code;
    return this.strings.t(code && Object.hasOwn(hostErrors, code)
      ? hostErrors[code as keyof typeof hostErrors] : `error.${fallback}`);
  }

  private failure(fallback: Failure, error?: ErrorInfo): void {
    this.notice.replaceChildren(this.element('p', this.failureMessage(fallback, error), 'error'));
    if (fallback !== 'settings' && this.needsSettings(error?.code)) this.notice.append(this.settingsButton());
    this.position();
  }

  private element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
    const node = this.page.document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  private button(text: string, click: () => void, className?: string): HTMLButtonElement {
    const node = this.element('button', text, className);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  }

  private group(key: 'video' | 'audio' | 'subtitles'): HTMLFieldSetElement {
    const group = this.element('fieldset');
    group.append(this.element('legend', this.strings.t(key)));
    return group;
  }

  private checkbox(): HTMLInputElement {
    const node = this.element('input');
    node.type = 'checkbox';
    return node;
  }

  private label(text: string, control: HTMLElement): HTMLLabelElement {
    const label = this.element('label');
    label.append(control, this.element('span', text));
    return label;
  }

  private formatChoice(value: string, text: string, choice: Choice, checked: boolean): HTMLLabelElement {
    const input = this.element('input');
    input.type = 'radio';
    input.name = 'format';
    input.value = value;
    input.checked = checked;
    if (checked) this.selectedValue = value;
    this.choices.set(value, choice);
    return this.label(text, input);
  }
}
