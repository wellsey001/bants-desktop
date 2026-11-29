// Custom emojis: your own uploads (up to 50, static or animated), usable in any server.
// In a message they're <:name:id> or <a:name:id>. Anything we can't find shows as :name:.
B.cemoji = {
  mine: [],
  max: 50,
  byId: (() => {
    // Lookups also check every server you're in, so server emojis always draw.
    const m = new Map();
    m.get = (id) => B.cemoji.find(id);
    m.has = (id) => !!B.cemoji.find(id);
    return m;
  })(),
  TOKEN: /<(a?):([A-Za-z0-9_]{2,32}):(\d{1,12})>/g,

  init() {
    const C = B.cemoji;
    B.realtime.on((ev) => {
      if (ev.type === 'emojis.updated') C.setMine(ev.emojis);
      if (ev.emojis && ev.type === 'channel.reaction') C.remember(ev.emojis);
    });
    C.load().catch(() => {});
  },

  async load() {
    const r = await B.api.get('/api/emojis');
    B.cemoji.max = r.max || 50;
    B.cemoji.setMine(r.emojis);
  },

  setMine(list) {
    const C = B.cemoji;
    C.mine = list || [];
    C.remember(C.mine);
    C.onChange?.();
  },

  remember(list) {
    for (const e of list || []) B.cemoji.byId.set(e.id, e);
  },

  /** Any emoji we know: yours, ones seen in messages, or one of your servers'. */
  find(id) {
    const hit = Map.prototype.get.call(B.cemoji.byId, id);
    if (hit) return hit;
    for (const s of B.servers?.servers?.values() || []) {
      const e = s.emojis?.find((x) => x.id === id) || s.listEmojis?.find((x) => x.id === id);
      if (e) return e;
    }
    return undefined;
  },

  token: (e) => `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`,

  /** A custom emoji as a picture, or null if the text isn't one. */
  parse(text) {
    const m = /^<(a?):([A-Za-z0-9_]{2,32}):(\d{1,12})>$/.exec(text || '');
    return m ? { animated: !!m[1], name: m[2], id: Number(m[3]) } : null;
  },

  img(e, size = 22) {
    return B.h('img.cemoji', { src: B.api.mediaUrl(e.media), alt: `:${e.name}:`, title: `:${e.name}:`, draggable: false, style: { width: size + 'px', height: size + 'px' } });
  },

  /** For reactions and buttons: a picture for custom ones, the character for normal ones. */
  label(emoji, size = 18) {
    const C = B.cemoji;
    const t = C.parse(emoji);
    if (!t) return emoji;
    const e = C.byId.get(t.id);
    return e ? C.img(e, size) : `:${t.name}:`;
  },

  plain: (text) => String(text || '').replace(B.cemoji.TOKEN, (_, a, name) => `:${name}:`),

  /** Typing :name: for one of your own turns it into the real thing when you send. */
  expand(text, serverId = null) {
    const C = B.cemoji;
    const server = serverId ? B.servers.servers.get(serverId)?.emojis || [] : [];
    if ((!C.mine.length && !server.length) || !text.includes(':')) return text;
    // The server's own emojis first, then yours.
    const byName = new Map([...C.mine, ...server].map((e) => [e.name.toLowerCase(), e]));
    // Leave existing <:name:id> tokens alone.
    return text.replace(/(<a?)?:([A-Za-z0-9_]{2,32}):(\d{1,12}>)?/g, (all, pre, name, post) => {
      if (pre || post) return all;
      const e = byName.get(name.toLowerCase());
      return e ? C.token(e) : all;
    });
  },

  /** Message text with only emojis in it gets them big, like Discord. */
  onlyEmojis(text) {
    const rest = String(text || '').replace(B.cemoji.TOKEN, '').replace(/\s+/g, '');
    const count = (String(text).match(B.cemoji.TOKEN) || []).length;
    return count > 0 && count <= 27 && !rest.replace(/\p{Extended_Pictographic}|‍|️|[\u{1F3FB}-\u{1F3FF}]/gu, '');
  },

  // ───────────── managing yours ─────────────

  /** Shrinks a still picture to 128px (PNG). GIFs go up untouched so they keep moving. */
  async prepare(file) {
    if (file.type === 'image/gif') {
      if (file.size > 1024 * 1024) throw new Error(`${file.name} is over 1 MB. Try a smaller GIF.`);
      return file;
    }
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 128 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.png', { type: 'image/png' });
  },

  nameFrom(filename) {
    const C = B.cemoji;
    let base = filename.replace(/\.\w+$/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || 'emoji';
    if (base.length < 2) base += '_1';
    const taken = new Set(C.mine.map((e) => e.name.toLowerCase()));
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
    return name;
  },

  async upload(files, status) {
    const C = B.cemoji;
    for (const f of files) {
      if (C.mine.length >= C.max) { B.toast(`You've got ${C.max} emojis. Delete one to add another.`); break; }
      status?.(`Adding ${f.name}…`);
      try {
        const ready = await C.prepare(f);
        const m = await B.api.upload(ready);
        const e = await B.api.post('/api/emojis', { name: C.nameFrom(f.name), media: m.id });
        if (!C.mine.some((x) => x.id === e.id)) C.setMine([...C.mine, e]);
      } catch (e) {
        B.toast(e.message);
      }
    }
    status?.('');
  },

  manage() {
    const C = B.cemoji;
    const count = B.h('div.ce-count');
    const status = B.h('div.ce-status');
    const grid = B.h('div.ce-grid');
    const input = B.h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, style: { display: 'none' } });
    input.onchange = async () => {
      const files = [...input.files];
      input.value = '';
      await C.upload(files, (t) => { status.textContent = t; });
    };
    const draw = () => {
      count.textContent = `${C.mine.length} / ${C.max} · ${C.mine.filter((e) => e.animated).length} animated`;
      if (!C.mine.length) {
        grid.replaceChildren(B.h('div.ce-empty', 'No emojis yet. Add PNGs, JPEGs or WebPs for still ones, or GIFs for animated ones. They work in every server.'));
        return;
      }
      grid.replaceChildren(...C.mine.map((e) => {
        const name = B.h('input.field.ce-name', { value: e.name, maxLength: 32, title: 'Rename' });
        const save = async () => {
          const v = name.value.trim();
          if (!v || v === e.name) { name.value = e.name; return; }
          try { await B.api.patch(`/api/emojis/${e.id}`, { name: v }); } catch (err) { B.toast(err.message); name.value = e.name; }
        };
        name.onblur = save;
        name.onkeydown = (ev) => { if (ev.key === 'Enter') name.blur(); if (ev.key === 'Escape') { name.value = e.name; name.blur(); } };
        return B.h('div.ce-item.chunky',
          C.img(e, 48),
          name,
          e.animated ? B.h('span.ce-badge', 'GIF') : null,
          B.h('button.icon-btn.flat.ce-del', {
            title: 'Delete',
            onclick: () => B.ui.confirm(`Delete :${e.name}:?`, 'Messages that used it will show :' + e.name + ': instead.', 'Delete', async () => {
              try { await B.api.del(`/api/emojis/${e.id}`); C.setMine(C.mine.filter((x) => x.id !== e.id)); } catch (err) { B.toast(err.message); }
            }),
          }, '✕'));
    }));
    };
    const prev = C.onChange;
    C.onChange = () => { prev?.(); if (grid.isConnected) draw(); else C.onChange = prev; };
    draw();
    const dlg = B.ui.modal('Your emojis', B.h('div.ce-manage',
      B.h('p.ce-help', 'Upload up to ' + C.max + ' of your own, still or animated, and use them in any server. Type :name: or pick them from the 😀 menu.'),
      B.h('div.ce-top', count, B.h('button.btn', { onclick: () => input.click() }, '＋ Add emojis')),
      status, grid, input), [['Done', 'white', () => { C.onChange = prev; }]]);
    dlg.box.classList.add('wide');
  },
};
