/** Builds X posts shaped like the live markup (December 2026): no test IDs, so only roles, labels, links and data-slot. */

type Media = 'video' | 'gif' | 'photo';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {}, ...children: (Node | string)[]) {
  const created = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  created.append(...children);
  return created;
}

function button(label: string, attributes: Record<string, string> = {}) {
  return element('button', { 'aria-label': label, ...attributes }, document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
}

export function actionBar() {
  const share = button('Share');
  const end = element('div', {}, button('Bookmark'), share);
  const bar = element('div', { role: 'group', 'aria-label': '1 reply, 2 reposts' },
    element('div', {}, button('Reply')), element('div', {}, button('Repost')), element('div', {}, button('Like')),
    element('div', {}, element('a', { href: '/user/status/1/analytics' }, '10')), end);
  return { bar, end, share };
}

/** The player's full control bar, which X mounts only while the pointer is over the video. */
export function playerControls() {
  const settings = button('Settings', { 'data-slot': 'xds-menu-trigger', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const pip = element('div', {}, button('Picture in picture', { 'data-slot': 'xds-button' }));
  const end = element('div', {}, element('div', {}, button('Mute', { 'aria-haspopup': 'dialog' })), settings, pip,
    button('Full screen', { 'data-slot': 'xds-button' }));
  const bar = element('div', { dir: 'ltr' }, element('div', {}, button('Pause', { 'data-slot': 'xds-button' })),
    element('div', {}, element('div', {}, '0:06'), end));
  return { bar, end, settings, pip };
}

export interface Player { video: HTMLVideoElement; box: HTMLElement; controls?: ReturnType<typeof playerControls> }

function mediaBlock(user: string, id: string, media: Media[], controls: boolean) {
  const players: Player[] = [];
  const item = (kind: Media, position: number) => {
    if (kind === 'photo') return element('div', {}, element('a', { href: `/${user}/status/${id}/photo/${position}` }, element('img')));
    const gif = kind === 'gif';
    const video = gif
      ? element('video', { src: `https://video.twimg.com/tweet_video/G${position}.mp4`,
        poster: `https://pbs.twimg.com/tweet_video_thumb/G${position}.jpg`, loop: '' })
      : element('video', { src: 'blob:https://x.com/1', poster: `https://pbs.twimg.com/amplify_video_thumb/${position}/img/a.jpg` });
    const player: Player = { video, box: element('div', {}), controls: controls && !gif ? playerControls() : undefined };
    players.push(player);
    player.box.append(element('div', { style: 'position: relative' }, video, element('div', {}, button('Play'))),
      ...(player.controls ? [player.controls.bar] : []));
    return element('div', { role: 'group', 'aria-label': 'Video' }, player.box);
  };
  if (media.length === 1) {
    const block = element('div', {}, item(media[0], 1));
    return { block, players };
  }
  const carousel = element('div', {}, ...media.map((kind, position) => item(kind, position + 1)));
  return { block: element('div', {}, element('div', {}, carousel)), players };
}

function header(user: string, id: string, name?: string) {
  return element('div', {},
    element('a', { href: `/${user}` }, element('img')),
    ...(name ? [element('a', { href: `/${user}` }, element('div', {}, name))] : []),
    element('a', { href: `/${user}` }, element('span', {}, `@${user}`)),
    element('a', { href: `/${user}/status/${id}` }, '2h'));
}

export interface PostOptions {
  user?: string; id?: string; name?: string; media?: Media[]; quote?: HTMLElement; bar?: boolean; controls?: boolean;
}

export function xPost({ user = 'someone', id = '1001', name = 'Some One', media = ['video'], quote, bar = true, controls = true }: PostOptions = {}) {
  const { block, players } = mediaBlock(user, id, media, controls);
  const videos = players.map(player => player.video);
  const actions = actionBar();
  const article = element('article', { role: 'none' }, header(user, id, name), element('span', {}, 'Post text'),
    ...(media.length ? [block] : []), ...(quote ? [quote] : []), ...(bar ? [actions.bar] : []));
  return { article, videos, players, ...actions };
}

/** A quoted post: a cover link over a nested article that has no action bar. */
export function quoted(options: PostOptions = {}) {
  const inner = xPost({ user: 'quoted', id: '2002', name: 'Quoted Name', bar: false, ...options });
  const wrapper = element('div', { role: 'link' },
    element('a', { href: `/${options.user ?? 'quoted'}/status/${options.id ?? '2002'}` }), inner.article);
  return { wrapper, ...inner };
}

export function mount(...nodes: Node[]) {
  document.body.append(...nodes);
}
