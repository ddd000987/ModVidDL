import { NOTIFICATIONS_KEY } from '@modviddl/sdk';
import type { ComponentProgress, ComponentStatus, Config, ExtensionEvent, ExtensionMethods, HelloResult, Setting } from '@modviddl/sdk';
import { registry } from '../generated/registry';
import { loadI18n } from '../i18n';
import { bytes, element, errorText, request } from '../ui';
import { disclosure } from './disclosure';
import '../style.css';

const i18n = await loadI18n();
const hostStatus = document.querySelector<HTMLParagraphElement>('#host-status')!;
const testButton = document.querySelector<HTMLButtonElement>('#host-test')!;
const language = document.querySelector<HTMLSelectElement>('#language')!;
const languageStatus = document.querySelector<HTMLParagraphElement>('#language-status')!;
const notifications = document.querySelector<HTMLInputElement>('#notifications')!;
const modulesNode = document.querySelector<HTMLDivElement>('#modules')!;
const modulesStatus = document.querySelector<HTMLParagraphElement>('#modules-status')!;
const componentList = document.querySelector<HTMLUListElement>('#components')!;
const componentStatus = document.querySelector<HTMLParagraphElement>('#components-status')!;
const update = document.querySelector<HTMLButtonElement>('#components-update')!;
const prune = document.querySelector<HTMLButtonElement>('#components-prune')!;
const directory = document.querySelector<HTMLInputElement>('#download-dir')!;
const save = document.querySelector<HTMLButtonElement>('#download-save')!;
const concurrency = document.querySelector<HTMLSelectElement>('#max-concurrent')!;
const generalStatus = document.querySelector<HTMLParagraphElement>('#general-status')!;

let hello: HelloResult | undefined;
let hostError: unknown;
let checking = true;
let config: Config | undefined;
let savingConfig = false;
let moduleStates: ExtensionMethods['modules.list'][1] = {};
const changingModules = new Set<string>();
const expandedModules = new Set<string>();
let components: ComponentStatus[] = [];
const progress = new Map<string, ComponentProgress>();
let changingComponents = false;

function feedback(node: HTMLElement, message = '', failed = false) {
  node.textContent = message;
  node.dataset.error = String(failed);
}

function renderHost() {
  hostStatus.dataset.state = checking ? 'checking' : hello ? 'connected' : 'error';
  hostStatus.textContent = checking ? i18n.t('host.checking')
    : hello ? i18n.t('host.connected', { hostVersion: hello.hostVersion, protocolVersion: hello.protocolVersion })
      : errorText(i18n, hostError, 'host.error');
  testButton.disabled = checking;
}

function setConfig(value: Config) {
  config = value;
  directory.value = config.downloadDir;
  concurrency.value = String(config.maxConcurrent);
}

function renderConfig() {
  directory.disabled = save.disabled = concurrency.disabled = !config || savingConfig;
}

function renderComponents() {
  const statusById = new Map(components.map(item => [item.id, item]));
  componentList.replaceChildren(...[...new Set([...statusById.keys(), ...progress.keys()])].map(id => {
    const item = statusById.get(id);
    const live = progress.get(id);
    const row = element('li');
    row.className = 'component';
    row.append(element('strong', id));
    if (item?.installed) {
      row.append(element('p', i18n.t('components.installed', {
        version: item.version ?? '', size: bytes(i18n, item.sizeBytes ?? 0),
      })));
    } else if (item) {
      row.append(element('p', i18n.t('components.missing')));
    }
    if (live) {
      const label = i18n.t(`components.phase.${live.phase}`);
      row.append(element('p', label));
      const bar = element('progress');
      bar.setAttribute('aria-label', label);
      if (live.phase === 'done') bar.value = 1;
      else if (live.totalBytes && live.receivedBytes !== undefined) {
        bar.max = live.totalBytes;
        bar.value = live.receivedBytes;
      }
      row.append(bar);
    }
    return row;
  }));
  update.disabled = prune.disabled = !hello || changingComponents || changingModules.size > 0;
}

function renderModuleSetting(id: string, setting: Setting): HTMLElement {
  const label = element('label');
  label.className = 'row';
  label.append(element('span', i18n.t(`${id}.${setting.labelKey}`)));
  const current = moduleStates[id]?.settings[setting.key] ?? setting.default;
  let control: HTMLInputElement | HTMLSelectElement;
  if (setting.type === 'select') {
    const select = element('select');
    select.append(...setting.options.map(option => new Option(i18n.t(`${id}.${option.labelKey}`), option.value)));
    control = select;
  } else {
    const input = element('input');
    input.type = setting.type === 'boolean' ? 'checkbox' : 'text';
    if (setting.type === 'boolean') input.className = 'switch';
    input.checked = current === true;
    control = input;
  }
  control.value = String(current);
  control.disabled = changingModules.has(id);
  control.addEventListener('change', () => {
    const value = control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : control.value;
    control.disabled = true;
    feedback(modulesStatus);
    void request({ kind: 'module.setting', data: { moduleId: id, key: setting.key, value } }).then(() => {
      const state = moduleStates[id];
      if (state) state.settings[setting.key] = value;
    }).catch(error => {
      control.value = String(current);
      if (control instanceof HTMLInputElement) control.checked = current === true;
      feedback(modulesStatus, errorText(i18n, error), true);
    }).finally(() => { control.disabled = false; });
  });
  label.append(control);
  return label;
}

function renderModules() {
  const entries = Object.entries(registry);
  if (!entries.length) {
    modulesNode.replaceChildren(element('p', i18n.t('modules.empty')));
    return;
  }
  modulesNode.replaceChildren(...entries.map(([id, module]) => {
    const row = element('div');
    row.className = 'module';
    const toggle = element('input');
    toggle.type = 'checkbox';
    toggle.className = 'switch';
    toggle.checked = moduleStates[id]?.enabled === true;
    toggle.disabled = !moduleStates[id] || changingModules.has(id);
    toggle.addEventListener('click', () => {
      const enabling = toggle.checked;
      // Chrome requires permissions.request to run during the click.
      const grant = enabling && module.hosts.length
        ? chrome.permissions.request({ origins: module.hosts }) : Promise.resolve(true);
      changingModules.add(id);
      toggle.disabled = true;
      feedback(modulesStatus);
      renderComponents();
      void changeModule(id, enabling, grant);
    });
    toggle.id = `module-${id}`;
    const header = element('div');
    header.className = 'module-header';
    const label = element('label');
    label.htmlFor = toggle.id;
    label.append(element('strong', i18n.t(`${id}.${module.nameKey}`)));
    header.append(label);
    row.append(header);
    if (module.settings.length) {
      const settings = element('div');
      settings.className = 'module-settings';
      settings.id = `module-${id}-settings`;
      settings.append(...module.settings.map(setting => renderModuleSetting(id, setting)));
      header.append(disclosure(i18n.t('modules.options'), settings, expandedModules.has(id), open => {
        if (open) expandedModules.add(id);
        else expandedModules.delete(id);
      }));
      row.append(settings);
    }
    header.append(toggle);
    return row;
  }));
}

async function loadModules() {
  moduleStates = await request({ kind: 'modules.list' });
  renderModules();
}

async function changeModule(id: string, enable: boolean, grant: Promise<boolean>) {
  try {
    if (!await grant) {
      feedback(modulesStatus, i18n.t('modules.permissionDenied'), true);
      return;
    }
    await request({ kind: enable ? 'module.enable' : 'module.disable', data: { moduleId: id } });
    await loadModules();
    if (enable && registry[id].backends.length) {
      components = (await request({ kind: 'components.status' })).components;
    }
  } catch (error) {
    feedback(modulesStatus, errorText(i18n, error), true);
    await loadModules().catch(() => {});
  } finally {
    changingModules.delete(id);
    if (!changingModules.size && !changingComponents) progress.clear();
    renderModules();
    renderComponents();
  }
}

async function testConnection() {
  checking = true;
  hostError = undefined;
  feedback(generalStatus);
  feedback(componentStatus);
  renderHost();
  try {
    hello = await request({ kind: 'host.hello' });
    components = hello.components;
    try { setConfig(await request({ kind: 'config.get' })); }
    catch (error) { feedback(generalStatus, errorText(i18n, error), true); }
  } catch (error) {
    hello = config = undefined;
    hostError = error;
    components = [];
  } finally {
    checking = false;
    renderHost();
    renderConfig();
    renderComponents();
  }
}

async function changeComponents(kind: 'components.update' | 'components.prune') {
  changingComponents = true;
  feedback(componentStatus);
  renderComponents();
  try {
    components = (await request({ kind })).components;
    feedback(componentStatus, i18n.t(kind === 'components.update' ? 'components.updated' : 'components.pruned'));
  } catch (error) {
    feedback(componentStatus, errorText(i18n, error), true);
    await request({ kind: 'components.status' }).then(result => { components = result.components; }).catch(() => {});
  } finally {
    changingComponents = false;
    if (!changingModules.size) progress.clear();
    renderComponents();
  }
}

async function saveConfig(values: Partial<Config>) {
  savingConfig = true;
  renderConfig();
  feedback(generalStatus);
  try {
    const result = await request({ kind: 'config.set', data: values });
    if (values.downloadDir === undefined) {
      config = result;
      concurrency.value = String(result.maxConcurrent);
    } else {
      setConfig(result);
    }
    feedback(generalStatus, i18n.t('general.saved'));
  } catch (error) {
    if (config) concurrency.value = String(config.maxConcurrent);
    feedback(generalStatus, errorText(i18n, error), true);
  } finally {
    savingConfig = false;
    renderConfig();
  }
}

function renderLanguage() {
  document.documentElement.lang = i18n.language.replaceAll('_', '-');
  i18n.applyI18n(document);
  language.replaceChildren(new Option(i18n.t('language.system'), 'system'),
    ...i18n.languageOptions.map(({ value, label }) => new Option(label, value)));
  language.value = i18n.selection;
  languageStatus.textContent = i18n.t('language.saveError');
  renderHost();
  renderModules();
  renderComponents();
}

for (let value = 1; value <= 5; value++) concurrency.add(new Option(String(value), String(value)));
language.addEventListener('change', () => {
  const pending = i18n.setLanguage(language.value);
  languageStatus.hidden = true;
  renderLanguage();
  void pending.catch(() => { languageStatus.hidden = false; });
});
testButton.addEventListener('click', () => { void testConnection(); });
update.addEventListener('click', () => { void changeComponents('components.update'); });
prune.addEventListener('click', () => { void changeComponents('components.prune'); });
document.querySelector('#download-form')!.addEventListener('submit', event => {
  event.preventDefault();
  if (config && !savingConfig) void saveConfig({ downloadDir: directory.value });
});
concurrency.addEventListener('change', () => { void saveConfig({ maxConcurrent: Number(concurrency.value) }); });
notifications.addEventListener('change', () => {
  const checked = notifications.checked;
  notifications.disabled = true;
  feedback(generalStatus);
  void chrome.storage.local.set({ [NOTIFICATIONS_KEY]: checked }).catch(() => {
    notifications.checked = !checked;
    feedback(generalStatus, i18n.t('general.actionError'), true);
  }).finally(() => { notifications.disabled = false; });
});
chrome.runtime.onMessage.addListener((message: ExtensionEvent) => {
  if (message.kind !== 'components.progress') return;
  progress.set(message.progress.id, message.progress);
  renderComponents();
  if (message.progress.phase === 'done' && !changingComponents && !changingModules.size) {
    void request({ kind: 'components.status' }).then(({ components: current }) => {
      components = current;
      progress.delete(message.progress.id);
      renderComponents();
    }).catch(() => {});
  }
});
chrome.permissions.onRemoved.addListener(() => {
  void loadModules().catch(error => feedback(modulesStatus, errorText(i18n, error), true));
});
void chrome.storage.local.get(NOTIFICATIONS_KEY).then(values => {
  notifications.checked = values[NOTIFICATIONS_KEY] !== false;
  notifications.disabled = false;
}).catch(() => feedback(generalStatus, i18n.t('general.actionError'), true));

renderLanguage();
void loadModules().catch(error => feedback(modulesStatus, errorText(i18n, error), true));
void testConnection();
