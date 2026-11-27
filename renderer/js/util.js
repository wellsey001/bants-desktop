// Small helpers shared by everything else. Plain scripts, loaded in order, sharing window.B.
window.B = window.B || {};

B.$ = (sel, root = document) => root.querySelector(sel);
B.$$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Builds an element: h('div.card', { onclick }, child, 'text', …). */
B.h = function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
};

B.clock = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

B.dayLabel = (ts) => {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  const sameYear = d.getFullYear() === today.getFullYear();
  return d.toLocaleDateString('en-GB', { weekday: sameYear ? 'long' : undefined, day: 'numeric', month: 'long', year: sameYear ? undefined : 'numeric' });
};

B.shortTime = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return B.clock(ts);
  if (now - d < 6 * 86_400_000) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

B.size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);

B.duration = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

B.uuid = () => crypto.randomUUID();

/** Little toast at the bottom of the window. */
B.toast = (text) => {
  if (!text) return;
  const t = B.h('div.toast', text);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3200);
};

/** Avatar: their photo, or initials on a colour picked from their name. */
B.avatar = (name, mediaId, size = 40, group = false) => {
  const el = B.h('div.avatar' + (group ? '.group' : ''), { style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.38) + 'px' } });
  if (mediaId) {
    el.append(B.h('img', { src: B.api.mediaUrl(mediaId), alt: '', loading: 'lazy', draggable: false }));
  } else {
    const colours = ['#5B4BFF', '#FF4D8D', '#16A36F', '#2D7FF9', '#FF7A1A', '#9B51E0'];
    let hsh = 0;
    for (const ch of name || '?') hsh = (hsh * 31 + ch.charCodeAt(0)) | 0;
    el.style.background = colours[Math.abs(hsh) % colours.length];
    const words = (name || '?').trim().split(/\s+/);
    el.textContent = ((words[0]?.[0] || '?') + (words[1]?.[0] || '')).toUpperCase();
  }
  return el;
};

/** Turns links in text into clickable links (safely: text is never treated as HTML). */
B.linkify = (text, mentions = [], conv = null) => {
  const out = [];
  const re = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])|(@[\p{L}\p{N}_.]{2,32})|<(a?):([A-Za-z0-9_]{2,32}):(\d{1,12})>/gu;
  const big = B.cemoji?.onlyEmojis(text);
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(B.h('a', { href: m[1], target: '_blank', rel: 'noreferrer' }, m[1]));
    else if (m[5]) {
      // Custom emoji: a picture if we know it, :name: if it's gone.
      const e = B.cemoji?.byId.get(Number(m[5]));
      out.push(e ? B.cemoji.img(e, big ? 48 : 22) : `:${m[4]}:`);
    }
    else out.push(B.h('span.mention', m[2]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};

B.isOnlyEmoji = (text) => text.length <= 12 && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(text);
