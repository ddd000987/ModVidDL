import { NOTIFICATIONS_KEY } from '@modviddl/sdk';
import type { ExtensionEvent, Job, JobStart } from '@modviddl/sdk';
import { HostClientError } from './host-client';
import type { HostClient } from './host-client';

export interface JobChrome {
  action: { setBadgeText(details: { text: string }): Promise<void> };
  runtime: { sendMessage(message: ExtensionEvent): Promise<unknown>; getURL(path: string): string };
  tabs: { sendMessage(tabId: number, message: ExtensionEvent): Promise<unknown> };
  storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
  notifications: {
    create(id: string, options: chrome.notifications.NotificationOptions): Promise<string>;
    onClicked: { addListener(listener: (id: string) => void): void };
  };
}
type JobHost = Pick<HostClient, 'request' | 'onEvent' | 'onRecovery' | 'setActiveJobs'>;
type NotificationTitle = (state: 'done' | 'error') => Promise<string>;
const DONE = 'mvdl-done:';
const FAILED = 'mvdl-error:';

export function isActiveJob(job: Job): boolean {
  return job.state === 'queued' || job.state === 'running';
}

export class JobStore {
  private readonly jobs = new Map<string, Job>();
  private readonly changes = new Map<string, number>();
  private revision = 0;
  private effects = Promise.resolve();
  private refreshing?: Promise<Job[]>;

  constructor(
    private readonly host: JobHost,
    private readonly title: NotificationTitle,
    private readonly api: JobChrome = chrome,
    private readonly onError: (error: unknown) => void = console.error,
  ) {
    host.onEvent(event => {
      if (event.event === 'job.updated') this.update(event.data.job, true);
    });
    host.onRecovery(jobs => this.replace(jobs, this.revision));
    api.notifications.onClicked.addListener(id => {
      if (id.startsWith(DONE)) void this.reveal(id.slice(DONE.length)).catch(this.onError);
    });
  }

  list(): Job[] {
    return [...this.jobs.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  refresh(): Promise<Job[]> {
    if (this.refreshing) return this.refreshing;
    const revision = this.revision;
    this.refreshing = this.host.request('job.list').then(({ jobs }) => {
      this.replace(jobs, revision);
      return this.list();
    }).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  async start(params: JobStart): Promise<Job> {
    const { job } = await this.host.request('job.start', params);
    this.update(job);
    return this.jobs.get(job.id) ?? job;
  }

  async retry(id: string): Promise<Job> {
    const job = this.jobs.get(id) ?? (await this.refresh()).find(item => item.id === id);
    if (!job) throw new HostClientError('not_found', 'Unknown job.');
    if (job.state !== 'error' && job.state !== 'cancelled') {
      throw new HostClientError('bad_request', 'Only failed or cancelled jobs can be retried.');
    }
    const { backend, url, format, options, meta } = job;
    return this.start({ backend, url, format, options, meta });
  }

  async cancel(id: string): Promise<Job> {
    const { job } = await this.host.request('job.cancel', { id });
    this.update(job);
    return this.jobs.get(job.id) ?? job;
  }

  reveal(id: string) {
    return this.host.request('job.reveal', { id });
  }

  async revealForModule(id: string, moduleId: string, tabId: number): Promise<Record<string, never>> {
    await this.ownedJob(id, moduleId, tabId);
    return this.reveal(id);
  }

  async cancelForModule(id: string, moduleId: string, tabId: number): Promise<Job> {
    await this.ownedJob(id, moduleId, tabId);
    return this.cancel(id);
  }

  // A content script may act only on jobs its own module started from its own tab.
  private async ownedJob(id: string, moduleId: string, tabId: number): Promise<Job> {
    const job = this.jobs.get(id) ?? (await this.refresh()).find(item => item.id === id);
    if (!job || job.meta.moduleId !== moduleId || job.meta.tabId !== tabId) {
      throw new HostClientError('not_found', 'Unknown job for this module and tab.');
    }
    return job;
  }

  async clearFinished(): Promise<{ removed: string[] }> {
    const result = await this.host.request('job.remove');
    for (const id of result.removed) {
      this.changes.set(id, ++this.revision);
      this.jobs.delete(id);
    }
    this.publish();
    return result;
  }

  private replace(jobs: Job[], revision: number): void {
    const ids = new Set(jobs.map(job => job.id));
    for (const id of this.jobs.keys()) {
      if (!ids.has(id) && (this.changes.get(id) ?? 0) <= revision) this.jobs.delete(id);
    }
    for (const job of jobs) {
      if ((this.changes.get(job.id) ?? 0) <= revision) this.update(job, false, false);
    }
    this.publish();
  }

  private update(job: Job, event = false, publish = true): void {
    const previous = this.jobs.get(job.id);
    if (event && !previous && this.changes.has(job.id)) return;
    if (previous) {
      const delta = Date.parse(job.updatedAt) - Date.parse(previous.updatedAt);
      if (delta < 0 || (delta === 0 && (!isActiveJob(previous) && previous.state !== job.state
        || previous.state === 'running' && job.state === 'queued'))) return;
      if (!event && delta === 0 && previous.state === job.state) return;
    }
    this.jobs.set(job.id, job);
    this.changes.set(job.id, ++this.revision);
    if (event || previous && previous.state !== job.state) this.forward(job, previous);
    if (publish) this.publish();
  }

  private forward(job: Job, previous?: Job): void {
    const tabId = job.meta.tabId;
    if (typeof tabId === 'number' && Number.isInteger(tabId) && tabId >= 0) {
      const message: ExtensionEvent = { kind: 'module.jobUpdated', job };
      void this.api.tabs.sendMessage(tabId, message).catch(() => {});
    }
    if ((job.state === 'done' || job.state === 'error') && job.state !== previous?.state) {
      void this.notify(job, job.state).catch(this.onError);
    }
  }

  private publish(): void {
    const jobs = this.list();
    const count = jobs.filter(isActiveJob).length;
    this.host.setActiveJobs(count > 0);
    this.effects = this.effects.then(async () => {
      const message: ExtensionEvent = { kind: 'jobs.changed', jobs };
      await Promise.all([
        this.api.action.setBadgeText({ text: count ? String(count) : '' }).catch(this.onError),
        this.api.runtime.sendMessage(message).catch(() => {}),
      ]);
    });
  }

  private async notify(job: Job, state: 'done' | 'error'): Promise<void> {
    const settings = await this.api.storage.local.get(NOTIFICATIONS_KEY);
    if (settings[NOTIFICATIONS_KEY] === false) return;

    await this.api.notifications.create((state === 'done' ? DONE : FAILED) + job.id, {
      type: 'basic',
      iconUrl: this.api.runtime.getURL('notification.png'),
      title: await this.title(state),
      message: job.title || job.url,
    });
  }
}
