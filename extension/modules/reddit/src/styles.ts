export const styles = `
  :host {
    all: initial;
    --size: 36px;
    display: inline-flex;
    align-items: center;
    color: inherit;
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--size);
    height: var(--size);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
  :host([data-overlay]) {
    --size: 32px;
    position: absolute;
    top: 8px;
    inset-inline-end: 8px;
    z-index: 1;
    color: #fff;
  }
  :host([data-overlay]) button { background: rgb(0 0 0 / .6); }
  :host([data-overlay]) button:hover { background: rgb(0 0 0 / .8); }
  :host([data-overlay]) svg { width: 18px; height: 18px; }
  :host([data-list]) { --size: 18px; vertical-align: middle; }
  :host([data-list]) button { border-radius: 3px; }
  :host([data-list]) svg { width: 14px; height: 14px; }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  button[aria-busy="true"] { cursor: progress; }
  svg { width: 20px; height: 20px; flex: none; overflow: visible; }
  .track { opacity: .25; }
  .meter { transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset .2s linear; }
  .spin { animation: mvd-spin .9s linear infinite; transform-origin: 50% 50%; }
  [data-phase="error"] { color: #ef4444; }
  :host([data-overlay]) [data-phase="error"] { color: #fca5a5; }
  @keyframes mvd-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
    .meter { transition: none; }
  }
`;
