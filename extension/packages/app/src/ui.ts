import { ExtensionError, sendExtensionMessage } from '@modviddl/sdk';
import type { ExtensionMethod, ExtensionRequest } from '@modviddl/sdk';
import type { I18n } from './i18n';

export function request<K extends ExtensionMethod>(message: ExtensionRequest<K> & { kind: K }) {
  return sendExtensionMessage(chrome.runtime, message);
}

const errorKeys = new Map([
  ['host_not_installed', 'host.notInstalled'],
  ['protocol_mismatch', 'host.protocolMismatch'],
  ['host_disconnected', 'host.disconnected'],
  ['invalid_response', 'host.invalidResponse'],
  ['timeout', 'host.timeout'],
]);
export function errorText(i18n: I18n, error: unknown, fallback = 'general.actionError'): string {
  if (error instanceof ExtensionError) {
    const key = errorKeys.get(error.code);
    if (key) return i18n.t(key);
    if (error.message) return error.message;
  }
  return i18n.t(fallback);
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(text: string, onclick: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', () => onclick(node));
  return node;
}

export function bytes(i18n: I18n, value: number, speed = false): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
  const unit = Math.min(Math.floor(Math.log10(Math.max(1, value)) / 3), units.length - 1);
  const formatter = new Intl.NumberFormat(i18n.language.replaceAll('_', '-'), {
    style: 'unit', unit: units[unit] + (speed ? '-per-second' : ''), maximumFractionDigits: 1,
  });
  return formatter.format(value / 1000 ** unit);
}
