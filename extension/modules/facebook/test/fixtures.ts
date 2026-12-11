const svgNamespace = 'http://www.w3.org/2000/svg';

/** A Facebook button: a sprite icon in an <i>, or an SVG, with an optional text label. */
export function iconButton(label?: string, svg = false) {
  const button = document.createElement('div');
  button.setAttribute('role', 'button');
  if (svg) button.append(document.createElementNS(svgNamespace, 'svg'));
  else {
    const icon = document.createElement('i');
    icon.setAttribute('data-visualcompletion', 'css-img');
    button.append(icon);
  }
  if (label) {
    const text = document.createElement('span');
    text.textContent = label;
    button.append(text);
  }
  return button;
}

/** The action row under a feed post as rendered in December 2026: like, comment, share and reactions. */
export function actionRow() {
  const row = document.createElement('div');
  const share = iconButton('Share');
  // The feed shows a summary of reactions with their emoji after share.
  const reactions = document.createElement('div');
  reactions.append(iconButton(), document.createElement('img'));
  row.append(iconButton('Like'), iconButton('Comment'), share, reactions);
  return { row, share };
}

/** The player's own controls, laid over the video. */
export function playerControls() {
  const controls = document.createElement('div');
  controls.append(iconButton(undefined, true), iconButton(undefined, true), iconButton(undefined, true));
  return controls;
}

// Mirrors a feed post: a feed unit with the video, the action row and a timestamp link to the video.
export function facebookPost({ id = '1001', link = undefined as string | undefined, videos = ['blob:https://www.facebook.com/v'] } = {}) {
  const post = document.createElement('div');
  post.setAttribute('aria-posinset', '1');
  const media = document.createElement('div');
  for (const src of videos) {
    const video = document.createElement('video');
    if (src) video.src = src;
    media.append(video);
  }
  const { row, share } = actionRow();
  link ??= `/watch/?v=${id}`;
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.textContent = '3h';
    post.append(anchor);
  }
  post.append(media, row);
  document.body.append(post);
  return { post, media, row, share };
}

function columnItem(count: string, reactions = false) {
  const item = document.createElement('div');
  const button = document.createElement('div');
  button.append(iconButton());
  if (reactions) button.append(iconButton(undefined, true));
  const label = document.createElement('span');
  label.textContent = count;
  item.append(button, label);
  return item;
}

/** One reel in the Reels viewer as rendered in December 2026: the video beside a column of buttons. */
export function reelsItem() {
  const item = document.createElement('div');
  const media = document.createElement('div');
  media.append(document.createElement('video'));
  const column = document.createElement('div');
  column.style.display = 'flex';
  column.style.flexDirection = 'column';
  const share = columnItem('648');
  const more = document.createElement('div');
  more.append(iconButton());
  column.append(document.createElement('div'), columnItem('1.7K', true), columnItem('560'), share, more);
  item.append(media, column);
  document.body.append(item);
  return { item, column, share };
}

export function embedData(data: unknown) {
  const script = document.createElement('script');
  script.type = 'application/json';
  script.textContent = JSON.stringify({ require: [['ScheduledServerJS', { __bbox: { result: { data } } }]] });
  document.head.append(script);
  return script;
}
