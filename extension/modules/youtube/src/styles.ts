// Colours come from YouTube's own theme variables where the page defines them,
// so the button and panel follow the light and dark themes like native controls.
export const styles = `
  :host {
    display: inline-flex;
    align-items: center;
    flex: none;
    --mvd-text: var(--yt-spec-text-primary, #0f0f0f);
    --mvd-muted: var(--yt-spec-text-secondary, #606060);
    --mvd-chip: var(--yt-spec-badge-chip-background, rgb(0 0 0 / 5%));
    --mvd-chip-hover: var(--yt-spec-button-chip-background-hover, rgb(0 0 0 / 10%));
    --mvd-surface: var(--yt-spec-menu-background, #fff);
    --mvd-line: var(--yt-spec-10-percent-layer, rgb(0 0 0 / 10%));
    --mvd-accent: var(--yt-spec-call-to-action, #065fd4);
    --mvd-inverse: var(--yt-spec-text-primary-inverse, #fff);
    --mvd-error: #c00;
    --mvd-shadow: 0 4px 32px rgb(0 0 0 / 10%), 0 1px 4px rgb(0 0 0 / 6%);
    --mvd-rim: none;
    --mvd-glow: none;
    --mvd-spot: none;
    --mvd-hover-layer: rgb(0 0 0 / 5%);
    color: var(--mvd-text);
    color-scheme: light;
    font: 400 14px / 20px Roboto, Arial, sans-serif;
  }
  :host-context(html[dark]) {
    --mvd-text: var(--yt-spec-text-primary, #f1f1f1);
    --mvd-muted: var(--yt-spec-text-secondary, #aaa);
    --mvd-chip: var(--yt-spec-badge-chip-background, rgb(255 255 255 / 10%));
    --mvd-chip-hover: var(--yt-spec-button-chip-background-hover, rgb(255 255 255 / 20%));
    --mvd-surface: var(--yt-spec-menu-background, #282828);
    --mvd-line: var(--yt-spec-10-percent-layer, rgb(255 255 255 / 20%));
    --mvd-accent: var(--yt-spec-call-to-action, #3ea6ff);
    --mvd-inverse: var(--yt-spec-text-primary-inverse, #0f0f0f);
    --mvd-error: #ff8a80;
    --mvd-shadow: 0 4px 32px rgb(0 0 0 / 50%);
    /* Measured from YouTube's dark theme. */
    --mvd-rim: linear-gradient(rgb(255 255 255 / 10%), transparent 75%);
    --mvd-glow: rgb(255 255 255 / 5%);
    --mvd-spot: radial-gradient(circle, #fff 0, rgb(255 255 255 / 50%) 50%, rgb(255 255 255 / 15%) 80%, transparent 100%);
    --mvd-hover-layer: rgb(255 255 255 / 5%);
    color-scheme: dark;
  }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  button, select { font: inherit; color: inherit; }
  button {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    height: 36px; padding: 0 16px; border: 0; border-radius: 18px;
    background: var(--mvd-chip); cursor: pointer; font-weight: 500; white-space: nowrap;
  }
  button:hover:not(:disabled) { background: var(--mvd-chip-hover); }
  button:disabled { opacity: .5; cursor: default; }
  :focus-visible { outline: 2px solid var(--mvd-accent); outline-offset: 2px; }
  svg { flex: none; width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.6;
    stroke-linecap: round; stroke-linejoin: round; }

  /* The gap sits on the button, not on :host: YouTube's reset (span { margin: 0 }) overrides :host rules. */
  .trigger { margin-inline-start: 8px; }
  /* Watch page row: a round icon-only button; the label is in aria-label and the tooltip. */
  :host([data-layout="row"]) .trigger {
    position: relative; overflow: hidden; width: 40px; height: 40px; padding: 0; border-radius: 50%;
  }
  :host([data-layout="row"]) .trigger svg { position: relative; z-index: 1; stroke-width: 2; }
  /* Copied from YouTube's own buttons: a hairline rim lit from above, a faint glow from the top edge,
     and a flat wash on hover. */
  :host([data-layout="row"]) .trigger::before,
  :host([data-layout="row"]) .trigger::after,
  :host([data-layout="row"]) .glow {
    content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
  }
  :host([data-layout="row"]) .trigger::before {
    padding: .5px; background: var(--mvd-rim);
    mask: linear-gradient(#fff 0 0) content-box exclude, linear-gradient(#fff 0 0);
  }
  :host([data-layout="row"]) .glow { inset: -20px 0 20px; background: var(--mvd-glow); filter: blur(10px); }
  :host([data-layout="row"]) .trigger::after {
    background: var(--mvd-hover-layer); opacity: 0; transition: opacity .45s cubic-bezier(.25, 1, .8, 1);
  }
  :host([data-layout="row"]) .spot {
    position: absolute; left: 50%; top: 50%; width: 100px; height: 100px; border-radius: 50%;
    transform: translate(-50%, -50%); background: var(--mvd-spot); filter: blur(32px);
    opacity: 0; transition: opacity .3s; pointer-events: none;
  }
  /* YouTube uses .2, but the same layers render dimmer here; .4 matched it side by side in Chrome. */
  :host([data-layout="row"]) .trigger:hover:not(:disabled) .spot { opacity: .4; }
  :host([data-layout="row"]) .trigger:hover:not(:disabled),
  :host([data-layout="row"]) .trigger[aria-expanded="true"] { background: var(--mvd-chip); }
  :host([data-layout="row"]) .trigger:hover:not(:disabled)::after,
  :host([data-layout="row"]) .trigger[aria-expanded="true"]::after { opacity: 1; }

  .tooltip {
    position: fixed; inset: auto; z-index: 2147483647; margin: 0; padding: 8px; border: 0; border-radius: 4px;
    overflow: visible; color: #fff; background: rgb(96 96 96); opacity: .9; pointer-events: none;
    font: 400 12px / 18px Roboto, Arial, sans-serif; white-space: nowrap; animation: mvd-fade .15s ease-in;
  }
  .trigger[aria-expanded="true"] { background: var(--mvd-chip-hover); }
  /* Shorts rail: a round icon over a small label, like the like, comment and share buttons. */
  :host([data-layout="rail"]) { display: flex; justify-content: center; }
  :host([data-layout="rail"]) .trigger {
    flex-direction: column; gap: 4px; width: 48px; height: auto; margin: 0 0 8px; padding: 0;
    background: none; font-size: 12px; line-height: 18px; font-weight: 400;
  }
  :host([data-layout="rail"]) .trigger svg {
    width: 48px; height: 48px; padding: 12px; border-radius: 50%; background: var(--mvd-chip);
  }
  :host([data-layout="rail"]) .trigger:hover svg,
  :host([data-layout="rail"]) .trigger[aria-expanded="true"] svg { background: var(--mvd-chip-hover); }
  :host([data-layout="rail"]) .trigger:focus-visible { outline: 0; }
  :host([data-layout="rail"]) .trigger:focus-visible svg { outline: 2px solid var(--mvd-accent); outline-offset: 2px; }
  .icon-button { width: 36px; padding: 0; border-radius: 50%; background: transparent; }

  .panel {
    position: fixed; inset: auto; z-index: 2147483647; margin: 0;
    width: min(340px, calc(100vw - 16px)); max-height: min(30rem, calc(100vh - 16px));
    padding: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin;
    scrollbar-color: var(--mvd-line) transparent;
    border: 0; border-radius: 12px; color: var(--mvd-text); background: var(--mvd-surface);
    box-shadow: var(--mvd-shadow); text-align: start; font: inherit;
  }
  .header {
    position: sticky; top: 0; z-index: 1; display: flex; align-items: flex-start; gap: 8px;
    padding: 12px 8px 8px 16px; background: var(--mvd-surface);
  }
  .heading { flex: 1; min-width: 0; padding-top: 7px; }
  h2 { margin: 0; font-size: 16px; line-height: 22px; font-weight: 500; }
  .subtitle {
    margin-top: 2px; color: var(--mvd-muted); font-size: 12px; line-height: 18px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  p { margin: 0; overflow-wrap: anywhere; }

  .notice:not(:empty) { display: grid; justify-items: start; gap: 8px; padding: 4px 16px 16px; }
  .loading { display: flex; align-items: center; gap: 10px; color: var(--mvd-muted); }
  .loading::before {
    content: ""; flex: none; width: 16px; height: 16px; border-radius: 50%;
    border: 2px solid var(--mvd-line); border-top-color: var(--mvd-accent);
    animation: mvd-spin .8s linear infinite;
  }

  fieldset { margin: 0; padding: 0 0 4px; border: 0; min-width: 0; }
  fieldset + fieldset, form > fieldset { box-shadow: inset 0 1px var(--mvd-line); }
  /* A floated legend is laid out as ordinary content, so the separator above stays clear of it. */
  legend {
    float: left; width: 100%; padding: 10px 16px 4px;
    color: var(--mvd-muted); font-size: 12px; line-height: 18px; font-weight: 500;
  }
  legend + * { clear: both; }
  label { display: flex; align-items: center; gap: 12px; min-height: 36px; padding: 0 16px; cursor: pointer; }
  label:hover { background: var(--mvd-chip); }
  label:has(:disabled) { cursor: default; opacity: .5; }
  label:has(:disabled):hover { background: none; }
  label:has(input[type="radio"]:checked) { font-weight: 500; }
  input[type="radio"], input[type="checkbox"] {
    flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--mvd-accent); cursor: inherit;
  }
  label > select { order: 2; margin-inline-start: auto; }
  select {
    max-width: 60%; height: 32px; padding: 0 8px; border: 1px solid var(--mvd-line); border-radius: 8px;
    background: var(--mvd-surface); cursor: pointer;
  }
  .estimate {
    margin-inline-start: auto; color: var(--mvd-muted); font-size: 12px; font-weight: 400;
    font-variant-numeric: tabular-nums; white-space: nowrap;
  }

  .actions { position: sticky; bottom: 0; padding: 8px 16px 16px; background: var(--mvd-surface); }
  .submit { width: 100%; background: var(--mvd-text); color: var(--mvd-inverse); }
  .submit:hover:not(:disabled) { background: var(--mvd-text); opacity: .85; }
  .submit.busy { opacity: .85; cursor: progress; }
  .submit.busy::before {
    content: ""; flex: none; width: 16px; height: 16px; border-radius: 50%;
    border: 2px solid currentColor; border-top-color: transparent; animation: mvd-spin .8s linear infinite;
  }

  .secondary { height: 32px; padding: 0 12px; font-size: 13px; }
  .error { color: var(--mvd-error); }

  .jobs { margin: 0; padding: 0; list-style: none; }
  .jobs:not(:empty) { padding: 4px 0 8px; box-shadow: inset 0 1px var(--mvd-line); }
  .job { display: grid; justify-items: start; gap: 4px; padding: 8px 16px; }
  .job > * { max-width: 100%; }
  .job.new { animation: mvd-flash 1.6s ease-out; }
  .job strong {
    font-weight: 500; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
    overflow: hidden; overflow-wrap: anywhere;
  }
  .job p { color: var(--mvd-muted); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
  .job p.error { color: var(--mvd-error); }
  .job .secondary { margin-top: 4px; }
  progress {
    appearance: none; display: block; width: 100%; height: 4px; margin: 4px 0 2px;
    border: 0; border-radius: 2px; overflow: hidden; background: var(--mvd-line);
  }
  progress::-webkit-progress-bar { background: var(--mvd-line); }
  progress::-webkit-progress-value { background: var(--mvd-accent); transition: width .3s; }
  progress:indeterminate {
    background: linear-gradient(90deg, transparent, var(--mvd-accent), transparent) var(--mvd-line) no-repeat;
    background-size: 40% 100%; animation: mvd-slide 1.2s ease-in-out infinite;
  }
  progress:indeterminate::-webkit-progress-bar { background: transparent; }

  @keyframes mvd-spin { to { transform: rotate(360deg); } }
  @keyframes mvd-fade { from { opacity: 0; } }
  @keyframes mvd-flash {
    from, 30% { background: color-mix(in srgb, var(--mvd-accent) 18%, transparent); }
    to { background: transparent; }
  }
  @keyframes mvd-slide { from { background-position: -70% 0; } to { background-position: 170% 0; } }
  @media (prefers-reduced-motion: reduce) {
    .loading::before, .submit.busy::before, progress:indeterminate, .tooltip { animation: none; }
    progress::-webkit-progress-value { transition: none; }
  }
`;
