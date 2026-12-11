// Matches X's player controls and menus (December 2026); the shadow root keeps X's styles out.
export const styles = `
  :host {
    all: initial;
    --size: 36px;
    position: relative;
    display: inline-flex;
    align-items: center;
    color: inherit;
    font: 400 15px/20px TwitterChirp, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  }
  :host([data-controls]) { color: #fff; }
  :host([data-overlay]) {
    --size: 32px;
    position: absolute;
    top: 8px;
    inset-inline-end: 8px;
    z-index: 1;
    color: #fff;
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .main {
    width: var(--size);
    height: var(--size);
    border-radius: 9999px;
  }
  .main:hover, .main[aria-expanded="true"] { background: color-mix(in srgb, currentColor 12%, transparent); }
  :host([data-overlay]) .main { background: rgb(0 0 0 / .6); }
  :host([data-overlay]) .main:hover { background: rgb(0 0 0 / .8); }
  .main:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  .main svg { width: 20px; height: 20px; }
  :host([data-controls]) .main svg, :host([data-overlay]) .main svg { width: 18px; height: 18px; }
  .menu {
    position: absolute;
    bottom: calc(100% + 8px);
    inset-inline-end: 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    min-width: 160px;
    padding: 4px;
    overflow-y: auto;
    border-radius: 16px;
    background: rgb(20 20 20);
    box-shadow: 0 8px 24px rgb(0 0 0 / .2), 0 0 0 1px rgb(255 255 255 / .08);
    color: #fff;
  }
  .menu[hidden] { display: none; }
  .menu:focus { outline: none; }
  .menu button {
    flex: none;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 12px;
    border-radius: 12px;
    font-weight: 700;
    text-align: start;
    white-space: nowrap;
  }
  .menu button:hover, .menu button:focus-visible { background: rgb(255 255 255 / .1); outline: none; }
  .badge { color: rgb(255 255 255 / .6); font-size: 13px; font-weight: 400; }
  .note { max-width: 220px; margin: 8px 12px; color: rgb(255 255 255 / .7); font-size: 13px; white-space: normal; }
  button[aria-busy="true"] { cursor: progress; }
  svg { flex: none; overflow: visible; }
  .track { opacity: .25; }
  .meter { transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset .2s linear; }
  .spin { animation: mvd-spin .9s linear infinite; transform-origin: 50% 50%; }
  [data-phase="error"] { color: #ef4444; }
  :host([data-controls]) [data-phase="error"], :host([data-overlay]) [data-phase="error"] { color: #fca5a5; }
  @keyframes mvd-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
    .meter { transition: none; }
  }
`;
