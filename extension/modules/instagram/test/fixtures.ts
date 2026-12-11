const svgNamespace = 'http://www.w3.org/2000/svg';

function iconButton(name: string) {
  const button = document.createElement('div');
  button.setAttribute('role', 'button');
  const svg = document.createElementNS(svgNamespace, 'svg');
  svg.setAttribute('aria-label', name);
  const title = document.createElementNS(svgNamespace, 'title');
  title.textContent = name;
  svg.append(title);
  button.append(svg);
  return button;
}

/** The action bar as rendered in December 2026: like, comment and share in one group, save on its own. */
export function actionBar() {
  const section = document.createElement('section');
  const row = document.createElement('div');
  const like = document.createElement('span');
  like.append(iconButton('Like'));
  const likes = document.createElement('span');
  likes.setAttribute('role', 'button');
  likes.textContent = '12';
  const comment = document.createElement('span');
  comment.append(iconButton('Comment'));
  row.append(like, likes, comment, iconButton('Share'));
  const save = document.createElement('div');
  save.append(iconButton('Save'));
  section.append(row, save);
  return { section, row };
}

function barItem(name: string, count?: string) {
  const item = document.createElement('div');
  item.append(iconButton(name));
  if (count) {
    const label = document.createElement('span');
    label.textContent = count;
    item.append(label);
  }
  return item;
}

/** One reel in the Reels viewer as rendered in December 2026: the media beside a column of buttons. */
export function reelsItem() {
  const item = document.createElement('div');
  const media = document.createElement('div');
  media.append(document.createElement('video'), iconButton('Muted'));
  const column = document.createElement('div');
  column.style.display = 'flex';
  column.style.flexDirection = 'column';
  const share = barItem('Share', '1.4萬');
  const audio = document.createElement('div');
  audio.append(document.createElement('img'));
  column.append(barItem('Like', '15.1萬'), barItem('Comment', '175'), barItem('Repost', '4986'), share,
    barItem('Save'), barItem('More'), audio);
  item.append(media, column);
  document.body.append(item);
  return { item, column, share };
}

/** A comment with its avatar, profile link and like button. */
export function comment() {
  const element = document.createElement('div');
  const avatar = document.createElement('a');
  avatar.href = '/someone/';
  avatar.append(document.createElement('img'));
  element.append(avatar, iconButton('Like'));
  return element;
}

// Mirrors a feed post: an article with the media, the action bar and a timestamp link to the post.
export function instagramPost({ code = 'ABC123', link = undefined as string | undefined, videos = ['https://cdn.example/v.mp4'] } = {}) {
  const post = document.createElement('article');
  const media = document.createElement('div');
  for (const src of videos) {
    const video = document.createElement('video');
    if (src) video.src = src;
    media.append(video);
  }
  const { section, row } = actionBar();
  post.append(media, section);
  link ??= `/p/${code}/`;
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.append(document.createElement('time'));
    post.append(anchor);
  }
  document.body.append(post);
  return { post, row, section };
}

export function embedData(data: unknown) {
  const script = document.createElement('script');
  script.type = 'application/json';
  script.textContent = JSON.stringify({ require: [['ScheduledServerJS', { __bbox: { result: { data } } }]] });
  document.head.append(script);
  return script;
}
