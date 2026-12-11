// Plyr's custom properties reach into the shadow root, so the button and menu follow the site's Plyr theme.
export const styles = `
  :host {
    all: initial;
    --size: 32px;
    --main: var(--plyr-color-main, #00b3ff);
    position: relative;
    display: inline-flex;
    align-items: center;
    color: #fff;
  }
  :host([data-bar]) { margin-inline-start: calc(var(--plyr-control-spacing, 10px) / 4); }
  :host([data-overlay]) {
    position: absolute;
    top: 8px;
    inset-inline-end: 8px;
    z-index: 10;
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
    border-radius: var(--plyr-control-radius, 3px);
  }
  :host([data-bar]) .main:hover, :host([data-bar]) .main:focus-visible,
  :host([data-bar]) .main[aria-expanded="true"] {
    background: var(--plyr-video-control-background-hover, var(--main));
    color: var(--plyr-video-control-color-hover, #fff);
  }
  :host([data-overlay]) .main { border-radius: 50%; background: rgb(0 0 0 / .6); }
  :host([data-overlay]) .main:hover { background: rgb(0 0 0 / .8); }
  .main:focus-visible { outline: none; }
  :host([data-overlay]) .main:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  .main svg { width: var(--plyr-control-icon-size, 18px); height: var(--plyr-control-icon-size, 18px); }
  .menu {
    position: absolute;
    inset-inline-end: 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    min-width: 120px;
    padding: 7px;
    border-radius: var(--plyr-menu-radius, 8px);
    background: var(--plyr-menu-background, rgb(255 255 255 / .9));
    box-shadow: var(--plyr-menu-shadow, 0 1px 2px rgb(0 0 0 / .15));
    color: var(--plyr-menu-color, #4a5464);
    font: 13px/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif;
  }
  :host([data-bar]) .menu { bottom: calc(100% + 10px); }
  :host([data-overlay]) .menu { top: calc(100% + 6px); }
  .menu[hidden] { display: none; }
  .menu button {
    justify-content: space-between;
    gap: 16px;
    padding: 7px 10px;
    border-radius: 4px;
    text-align: start;
    white-space: nowrap;
  }
  .menu button:hover, .menu button:focus-visible { background: var(--main); color: #fff; outline: none; }
  .badge { opacity: .75; font-size: 12px; }
  .note { max-width: 220px; margin: 4px 6px; white-space: normal; }
  button[aria-busy="true"] { cursor: progress; }
  svg { flex: none; overflow: visible; }
  .track { opacity: .25; }
  .meter { transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset .2s linear; }
  .spin { animation: mvd-spin .9s linear infinite; transform-origin: 50% 50%; }
  [data-phase="error"] { color: #fca5a5; }
  @keyframes mvd-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
    .meter { transition: none; }
  }
`;
