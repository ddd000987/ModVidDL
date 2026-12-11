/** Creates a button that shows and hides `panel`, which must already have an id. */
export function disclosure(label: string, panel: HTMLElement, open: boolean, onToggle: (open: boolean) => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'small disclosure';
  button.textContent = label;
  button.setAttribute('aria-controls', panel.id);
  const set = (value: boolean) => {
    button.setAttribute('aria-expanded', String(value));
    panel.hidden = !value;
  };
  set(open);
  button.addEventListener('click', () => {
    const value = button.getAttribute('aria-expanded') !== 'true';
    set(value);
    onToggle(value);
  });
  return button;
}
