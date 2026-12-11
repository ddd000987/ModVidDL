export const styles = `
  :host {
    all: initial;
    display: inline-flex;
    align-items: center;
    color: inherit;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 40px;
    min-width: 40px;
    margin: 0;
    padding: 0 8px;
    border: 0;
    border-radius: 20px;
    background: transparent;
    color: inherit;
    font: 500 13px/1 inherit;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
  :host([data-column]) { align-self: center; }
  :host([data-column]) button {
    flex-direction: column;
    height: auto;
    min-height: 40px;
    padding: 8px 0;
    font-size: 12px;
  }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  button[aria-busy="true"] { cursor: progress; }
  svg { width: 24px; height: 24px; flex: none; overflow: visible; }
  .label:empty { display: none; }
  .track { opacity: .25; }
  .meter { transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset .2s linear; }
  .spin { animation: mvd-spin .9s linear infinite; transform-origin: 50% 50%; }
  [data-phase="error"] { color: #ef4444; }
  @keyframes mvd-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
    .meter { transition: none; }
  }
`;
