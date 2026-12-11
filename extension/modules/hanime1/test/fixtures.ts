/**
 * Builds a watch page player shaped like the live markup: a `video#player` with one MP4 `source` per quality, which
 * Plyr later moves into a `.plyr` wrapper next to its `.plyr__controls` bar, and the title in `#shareBtn-title`.
 */

function element(tag: string, attributes: Record<string, string> = {}, ...children: (Node | string)[]) {
  const created = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  created.append(...children);
  return created;
}

export const mp4 = (id: string, size: number) => `https://vdownload.hembed.com/${id}-${size}p.mp4?secure=token`;

export interface PlayerOptions { id?: string; sizes?: number[]; plyr?: boolean; controls?: boolean; title?: string }

export function player({ id = '409710', sizes = [720, 480, 1080], plyr = true, controls = true,
  title = '[Studio] A title' }: PlayerOptions = {}) {
  const video = element('video', { id: 'player', src: sizes.length ? mp4(id, sizes.at(-1)!) : '' },
    ...sizes.map(size => element('source', { src: mp4(id, size), type: 'video/mp4', size: String(size) }))) as HTMLVideoElement;
  const wrapper = element('div', { id: 'player-div-wrapper' });
  const control = (name: string) => element('button', { class: 'plyr__controls__item plyr__control', 'data-plyr': name });
  const pip = control('pip');
  const bar = element('div', { class: 'plyr__controls' }, control('play'),
    element('div', { class: 'plyr__controls__item plyr__menu' }, control('settings')), pip, control('fullscreen'));
  const plyrBox = element('div', { class: 'plyr' }, element('div', { class: 'plyr__video-wrapper' }, video),
    ...(controls ? [bar] : []));
  wrapper.append(plyr ? plyrBox : video);
  const heading = element('h3', { id: 'shareBtn-title' }, title);
  return { video, wrapper, plyrBox, bar, pip, heading };
}

export function mount(...nodes: Node[]) {
  document.body.append(...nodes);
}
