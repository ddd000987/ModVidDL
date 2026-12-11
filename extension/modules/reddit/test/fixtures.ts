/**
 * Builds Reddit posts shaped like the live markup: new Reddit keeps post data in `shreddit-post` attributes with the
 * player slotted in its light DOM; old Reddit keeps it in `data-*` attributes of a `.thing.link`.
 */

function element(tag: string, attributes: Record<string, string> = {}, ...children: (Node | string)[]) {
  const created = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  created.append(...children);
  return created;
}

export interface NewPostOptions { id?: string; title?: string; subreddit?: string; video?: boolean; permalink?: string; player?: string; src?: string }

export function newPost({ id = 'abc123', title = 'A funny cat', subreddit = 'videos', video = true,
  permalink = `/r/${subreddit}/comments/${id}/a_funny_cat/`, player = 'shreddit-player-2', src = `https://v.redd.it/v${id}/HLSPlaylist.m3u8?a=token&f=sd` }: NewPostOptions = {}) {
  const media = element('div', { slot: 'post-media-container' },
    video ? element(player, src ? { src } : {}) : element('img', { src: 'https://i.redd.it/x.jpg' }));
  const post = element('shreddit-post', {
    id: `t3_${id}`, permalink, 'post-title': title, 'subreddit-prefixed-name': `r/${subreddit}`,
    'post-type': video ? 'video' : 'image',
  }, element('a', { slot: 'full-post-link', href: permalink }), media);
  return { post, media };
}

export interface OldPostOptions { id?: string; title?: string; subreddit?: string; domain?: string; share?: boolean }

export function oldPost({ id = 'def456', title = 'Old school clip', subreddit = 'videos', domain = 'v.redd.it', share = true }: OldPostOptions = {}) {
  const item = (name: string, label: string) => element('li', { class: name }, element('a', { href: '#' }, label));
  const buttons = element('ul', { class: 'flat-list buttons' }, item('first', '12 comments'),
    ...(share ? [item('share', 'share')] : []), item('link-save-button', 'save'), item('', 'hide'));
  const thing = element('div', {
    class: 'thing link', 'data-fullname': `t3_${id}`, 'data-subreddit': subreddit, 'data-domain': domain,
    'data-url': domain === 'v.redd.it' ? `https://v.redd.it/v${id}` : 'https://example.com/a.html',
    'data-permalink': `/r/${subreddit}/comments/${id}/old_school_clip/`,
  }, element('div', { class: 'entry' }, element('p', { class: 'title' }, element('a', { class: 'title', href: '#' }, title)), buttons));
  return { thing, buttons };
}

export function mount(...nodes: Node[]) {
  document.body.append(...nodes);
}
