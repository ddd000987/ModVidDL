// Mirrors the structure of a Threads post as rendered in December 2026: generated class names, a
// pressable container per post, a timestamp link with the post code, and an action row of SVG buttons.
export function threadsPost({ code = 'ABC123', user = 'alice', caption = 'Funny cat', videos = ['https://cdn.example/v.mp4'] } = {}) {
  const post = document.createElement('div');
  post.setAttribute('data-pressable-container', 'true');
  const header = document.createElement('div');
  const author = document.createElement('a');
  author.href = `/@${user}`;
  author.textContent = user;
  const link = document.createElement('a');
  link.href = `/@${user}/post/${code}`;
  link.append(document.createElement('time'));
  header.append(author, link);
  const text = document.createElement('span');
  text.dir = 'auto';
  text.textContent = caption;
  const media = document.createElement('div');
  for (const src of videos) {
    const video = document.createElement('video');
    if (src) video.src = src;
    media.append(video);
  }
  const outer = document.createElement('div');
  const row = document.createElement('div');
  for (const name of ['Like', 'Comment', 'Repost', 'Share']) {
    const wrapper = document.createElement('div');
    const button = document.createElement('div');
    button.setAttribute('role', 'button');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = name;
    svg.append(title);
    button.append(svg);
    wrapper.append(button);
    row.append(wrapper);
  }
  outer.append(row);
  post.append(header, text, media, outer);
  document.body.append(post);
  return { post, row, link };
}

export function embedData(data: unknown) {
  const script = document.createElement('script');
  script.type = 'application/json';
  script.textContent = JSON.stringify({ require: [['ScheduledServerJS', { __bbox: { result: { data } } }]] });
  document.head.append(script);
  return script;
}
