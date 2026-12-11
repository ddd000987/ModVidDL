import { LANGUAGE_KEY } from '@modviddl/sdk';
import type { ExtensionEvent, Job } from '@modviddl/sdk';
import { loadI18n } from '../i18n';
import { button, bytes, element, errorText, request } from '../ui';
import '../style.css';

let i18n = await loadI18n();
const empty = document.querySelector<HTMLParagraphElement>('#jobs-empty')!;
const list = document.querySelector<HTMLUListElement>('#jobs')!;
const status = document.querySelector<HTMLParagraphElement>('#jobs-status')!;
const clear = document.querySelector<HTMLButtonElement>('#jobs-clear')!;

let jobs: Job[] | undefined;
const busy = new Set<string>();
let clearing = false;

function active(job: Job) {
  return job.state === 'queued' || job.state === 'running';
}

function renderJob(job: Job): HTMLElement {
  const row = element('li');
  row.className = 'job';
  const title = element('strong', job.title || job.url);
  title.className = 'job-title';
  title.title = job.title || job.url;
  row.append(title);
  if (job.error) {
    const error = element('p', job.error.message);
    error.className = 'job-error';
    row.append(error);
  }

  const state = element('span', i18n.t(`jobs.state.${job.state}`));
  state.className = 'job-state';
  state.dataset.state = job.state;
  const meta = element('p');
  meta.className = 'job-meta';
  meta.append(state);
  if (job.state === 'running') {
    const bar = element('progress');
    bar.max = 100;
    bar.setAttribute('aria-label', i18n.t('jobs.progress'));
    const { percent, speedBps, etaSec } = job.progress ?? {};
    const locale = i18n.language.replaceAll('_', '-');
    const details = [];
    if (percent !== undefined) {
      bar.value = percent;
      details.push(new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(percent / 100));
    }
    if (speedBps !== undefined) details.push(bytes(i18n, speedBps, true));
    if (etaSec !== undefined) {
      const duration = new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', maximumFractionDigits: 0 });
      details.push(i18n.t('jobs.eta', { duration: duration.format(etaSec) }));
    }
    row.append(bar);
    if (details.length) meta.append(' · ' + details.join(' · '));
  }

  const action = active(job) ? 'cancel' : job.state === 'done' ? 'reveal' : 'retry';
  const control = button(i18n.t(`jobs.${action}`), node => {
    node.disabled = true;
    busy.add(job.id);
    status.textContent = '';
    void request({ kind: `jobs.${action}`, data: { id: job.id } })
      .catch(error => { status.textContent = errorText(i18n, error); })
      .finally(() => {
        busy.delete(job.id);
        render();
      });
  });
  control.className = action === 'retry' ? 'small primary' : 'small';
  control.disabled = busy.has(job.id);
  const footer = element('div');
  footer.className = 'job-footer';
  footer.append(meta, control);
  row.append(footer);
  return row;
}

function render() {
  document.documentElement.lang = i18n.language.replaceAll('_', '-');
  i18n.applyI18n(document);
  empty.hidden = jobs === undefined || jobs.length !== 0;
  clear.hidden = !jobs?.some(job => !active(job));
  clear.disabled = clearing;
  const focusedIndex = [...list.children].findIndex(row => row.contains(document.activeElement));
  const focusedId = focusedIndex >= 0 ? (list.children[focusedIndex] as HTMLElement).dataset.jobId : undefined;
  list.replaceChildren(...(jobs ?? []).map(job => {
    const row = renderJob(job);
    row.dataset.jobId = job.id;
    if (job.id === focusedId) queueMicrotask(() => row.querySelector('button')?.focus({ preventScroll: true }));
    return row;
  }));
}

clear.addEventListener('click', () => {
  clearing = true;
  status.textContent = '';
  render();
  void request({ kind: 'jobs.clear' }).catch(error => { status.textContent = errorText(i18n, error); })
    .finally(() => {
      clearing = false;
      render();
    });
});
chrome.runtime.onMessage.addListener((message: ExtensionEvent) => {
  if (message.kind !== 'jobs.changed') return;
  if (!jobs) status.textContent = '';
  jobs = message.jobs;
  render();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && LANGUAGE_KEY in changes) {
    void loadI18n().then(current => { i18n = current; render(); }).catch(() => {});
  }
});

render();
void request({ kind: 'jobs.list' }).then(current => {
  jobs ??= current;
  render();
}).catch(error => { status.textContent = errorText(i18n, error); });
