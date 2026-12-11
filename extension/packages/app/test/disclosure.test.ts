// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import { disclosure } from '../src/options/disclosure';

function panel() {
  const node = document.createElement('div');
  node.id = 'panel';
  return node;
}

test('starts collapsed and toggles the panel', () => {
  const settings = panel();
  const onToggle = vi.fn();
  const button = disclosure('Options', settings, false, onToggle);
  expect(button.type).toBe('button');
  expect(button.textContent).toBe('Options');
  expect(button.getAttribute('aria-controls')).toBe('panel');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(settings.hidden).toBe(true);

  button.click();
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(settings.hidden).toBe(false);
  button.click();
  expect(settings.hidden).toBe(true);
  expect(onToggle.mock.calls).toEqual([[true], [false]]);
});

test('keeps an expanded panel open when rendered again', () => {
  const settings = panel();
  const button = disclosure('Options', settings, true, () => {});
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(settings.hidden).toBe(false);
});
