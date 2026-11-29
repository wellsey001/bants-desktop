// The message box: typing, replying, editing, attaching, and the emoji/GIF/sticker picker.
B.composer = {
  el: null,
  convId: null,
  replyTo: null,
  editing: null,
  pendingGif: null,
  drafts: new Map(),

  build(convId) {
    const c = B.composer;
    if (c.convId && c.el) c.drafts.set(c.convId, c.input?.value || '');
    c.convId = convId;
    c.replyTo = null;
    c.editing = null;
    c.pendingGif = null;
    c.top = B.h('div');
    c.input = B.h('textarea', { rows: 1, placeholder: 'Say something cheeky…', spellcheck: true });
    c.input.value = c.drafts.get(convId) || '';
    c.input.addEventListener('input', () => {
      c.autosize();
      if (c.input.value.trim()) B.store.sendTyping(convId);
    });
    c.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        c.send();
      } else if (e.key === 'Escape') {
        c.cancelBanner();
      } else if (e.key === 'ArrowUp' && !c.input.value) {
        // Up arrow edits your last message, like most desktop chat apps.
        const mine = (B.store.messages.get(convId) || []).filter((m) => m.senderId === B.store.me.id && m.kind === 'text' && !m.deleted && Date.now() - m.createdAt < 15 * 60_000).at(-1);
        if (mine) { e.preventDefault(); c.edit(mine); }
      }
    });
    c.input.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) {
        e.preventDefault();
        B.store.sendFiles(convId, files, '', c.replyTo?.id).catch(() => {});
      }
    });
    const fileInput = B.h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
      B.store.sendFiles(convId, [...fileInput.files], c.input.value.trim(), c.replyTo?.id);
      if ([...fileInput.files].length === 1) c.input.value = '';
      fileInput.value = '';
      c.clearReply();
    } });
    const pickerBtn = B.h('button.icon-btn', { title: 'Emoji, GIFs and stickers', onclick: (e) => c.togglePicker(e.currentTarget) }, '😀');
    c.el = B.h('div.composer',
      B.sched.banner({ conversationId: convId }),
      c.top,
      B.h('div.row-in',
        B.h('button.icon-btn', { title: 'Attach', onclick: (e) => c.attachMenu(e.currentTarget, fileInput) }, '📎'),
        pickerBtn,
        B.sched.button({ conversationId: convId, name: B.store.title(B.store.conversations.get(convId)) }, () => c.input.value, () => { c.input.value = ''; c.autosize(); }),
        c.input,
        fileInput,
        B.h('button.btn.send', { title: 'Send (Enter)', onclick: () => c.send() }, 'Send'),
      ));
    setTimeout(() => { c.autosize(); c.input.focus(); }, 0);
    return c.el;
  },

  autosize() {
    const t = B.composer.input;
    t.style.height = 'auto';
    t.style.height = Math.min(180, t.scrollHeight + 4) + 'px';
  },

  focus() {
    B.composer.input?.focus();
  },

  async send() {
    const c = B.composer;
    const text = c.input.value.trim();
    const convId = c.convId;
    if (c.editing) {
      const m = c.editing;
      if (!text || text === m.body) return c.cancelBanner();
      c.cancelBanner();
      c.input.value = '';
      c.autosize();
      try { await B.store.edit(m, text); } catch (e) { B.toast(e.message); }
      return;
    }
    if (c.pendingGif) {
      const gif = c.pendingGif;
      const reply = c.replyTo?.id;
      c.pendingGif = null;
      c.input.value = '';
      c.clearReply();
      c.autosize();
      try { await B.store.sendGif(convId, gif, text, reply); } catch (e) { B.toast(e.message); }
      return;
    }
    if (!text) return;
    B.store.sendText(convId, text, c.replyTo?.id || null);
    c.input.value = '';
    c.drafts.delete(convId);
    c.clearReply();
    c.autosize();
  },

  reply(m) {
    const c = B.composer;
    c.editing = null;
    c.replyTo = m;
    c.renderTop();
    c.focus();
  },

  edit(m) {
    const c = B.composer;
    c.replyTo = null;
    c.editing = m;
    c.input.value = m.body;
    c.renderTop();
    c.autosize();
    c.focus();
  },

  clearReply() {
    B.composer.replyTo = null;
    B.composer.renderTop();
  },

  cancelBanner() {
    const c = B.composer;
    if (c.editing) c.input.value = '';
    c.editing = null;
    c.replyTo = null;
    c.pendingGif = null;
    c.renderTop();
    c.autosize();
  },

  renderTop() {
    const c = B.composer;
    const conv = B.store.conversations.get(c.convId);
    const parts = [];
    if (c.editing) parts.push(c.banner('✏️', 'Editing message', c.editing.body));
    else if (c.replyTo) parts.push(c.banner('↩', `Replying to ${B.store.nameOf(conv, c.replyTo.senderId)}`, B.store.preview(c.replyTo)));
    if (c.pendingGif) {
      parts.push(B.h('div.pending-gif', B.h('img', { src: c.pendingGif.preview || c.pendingGif.url, alt: 'GIF' }),
        B.h('button.icon-btn', { title: 'Remove GIF', onclick: () => { c.pendingGif = null; c.renderTop(); } }, '✕')));
      c.input.placeholder = 'Add a message, or just send it…';
    } else {
      c.input.placeholder = 'Say something cheeky…';
    }
    c.top.replaceChildren(...parts);
  },

  banner(icon, title, text) {
    return B.h('div.banner.chunky', { style: { boxShadow: 'none' } }, B.h('div', icon), B.h('div.what', B.h('b', title), B.h('span', text)),
      B.h('button.icon-btn.flat', { title: 'Cancel (Esc)', onclick: () => B.composer.cancelBanner() }, '✕'));
  },

  attachMenu(anchor, fileInput) {
    const r = anchor.getBoundingClientRect();
    B.ui.menu(r.left, r.top - 8, [
      ['📎', 'Photo, video or file', () => fileInput.click()],
      ['📊', 'Poll', () => B.ui.pollDialog(B.composer.convId)],
    ], { above: true });
  },

  // ───────────── picker: emoji / GIFs / stickers ─────────────

  togglePicker(anchor) {
    if (B.composer.pickerEl) return B.composer.closePicker();
    const r = anchor.getBoundingClientRect();
    const pop = B.h('div.popover.chunky.picker', { style: { left: r.left + 'px', bottom: window.innerHeight - r.top + 10 + 'px' } });
    B.composer.pickerEl = pop;
    document.body.append(pop);
    setTimeout(() => document.addEventListener('mousedown', B.composer.outside), 0);
    B.composer.pickerTab('emoji');
  },

  outside(e) {
    if (B.composer.pickerEl && !B.composer.pickerEl.contains(e.target)) B.composer.closePicker();
  },

  closePicker() {
    B.composer.pickerEl?.remove();
    B.composer.pickerEl = null;
    document.removeEventListener('mousedown', B.composer.outside);
  },

  pickerTab(tab) {
    const pop = B.composer.pickerEl;
    if (!pop) return;
    const tabs = B.h('div.tabs', ['emoji', 'gifs', 'stickers'].map((t) =>
      B.h('button.chip' + (t === tab ? '.on' : ''), { onclick: () => B.composer.pickerTab(t) }, t === 'emoji' ? '😀 Emoji' : t === 'gifs' ? 'GIF' : '✨ Stickers')));
    const search = B.h('input.field', { placeholder: tab === 'gifs' ? 'Search GIFs' : 'Search', style: { marginBottom: '8px' } });
    const grid = B.h('div.grid.' + tab);
    pop.replaceChildren(tabs, tab === 'stickers' ? '' : search, grid);
    if (tab === 'emoji') {
      const draw = () => B.composer.emojiGrid(grid, search.value.trim().toLowerCase(), (e) => {
        const t = B.composer.input;
        const ce = B.cemoji.parse(e);
        const ins = ce ? `:${ce.name}: ` : e; // your own emojis go in as :name:
        const at = t.selectionStart ?? t.value.length;
        t.value = t.value.slice(0, at) + ins + t.value.slice(t.selectionEnd ?? at);
        t.selectionStart = t.selectionEnd = at + ins.length;
        t.focus();
      }, { custom: true });
      search.oninput = draw;
      draw();
      search.focus();
    } else if (tab === 'gifs') {
      let timer;
      const load = async () => {
        grid.replaceChildren(B.h('div.cat', 'Loading…'));
        try {
          const r = await B.api.get('/api/gifs?q=' + encodeURIComponent(search.value.trim()));
          grid.replaceChildren(...r.gifs.map((g) => B.h('img', { src: g.preview, alt: 'GIF', loading: 'lazy', onclick: () => {
            B.composer.pendingGif = g;
            B.composer.closePicker();
            B.composer.renderTop();
            B.composer.focus();
          } })));
          if (!r.gifs.length) grid.replaceChildren(B.h('div.cat', 'No GIFs found'));
        } catch (e) {
          grid.replaceChildren(B.h('div.cat', e.message));
        }
      };
      search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 350); };
      load();
      search.focus();
    } else {
      const st = B.store.stickers;
      if (!st.length) grid.replaceChildren(B.h('div.cat', 'No stickers yet. Make some in the Bants phone app.'));
      else grid.replaceChildren(...st.map((x) => B.h('img', { src: B.api.mediaUrl(x.media), alt: 'Sticker', loading: 'lazy', onclick: () => {
        B.composer.closePicker();
        B.store.sendSticker(B.composer.convId, x.media).catch((e) => B.toast(e.message));
      } })));
    }
  },

  /** Emoji grid with categories (or search results). Recent picks come first.
   *  With { custom: true } (servers), your own emojis come first and picks are the <:name:id> text. */
  emojiGrid(grid, query, onPick, { custom = false } = {}) {
    const cells = [];
    const recentKey = custom ? 'recentEmojiSrv' : 'recentEmoji';
    const btn = ([e, name]) => B.h('button', { title: name, dataset: { e }, onclick: () => onPick(e) }, e);
    const cbtn = (ce) => B.h('button.custom', { title: `:${ce.name}:`, dataset: { e: B.cemoji.token(ce) }, onclick: () => onPick(B.cemoji.token(ce)) }, B.cemoji.img(ce, 26));
    const mine = custom ? B.cemoji.mine : [];
    if (query) {
      for (const ce of [...(custom ? B.community?.serverEmojis() || [] : []), ...mine]) if (ce.name.toLowerCase().includes(query)) cells.push(cbtn(ce));
      for (const [, items] of B.EMOJI) for (const it of items) if (it[1].includes(query)) cells.push(btn(it));
      if (!cells.length) cells.push(B.h('div.cat', 'Nothing found'));
    } else {
      const recent = JSON.parse(localStorage.getItem(recentKey) || '[]');
      const recentCells = recent.map((e) => {
        const t = B.cemoji.parse(e);
        if (!t) return btn([e, '']);
        const ce = mine.find((x) => x.id === t.id) || (custom ? B.community?.serverEmojis() || [] : []).find((x) => x.id === t.id);
        return ce ? cbtn(ce) : null;
      }).filter(Boolean);
      if (recentCells.length) cells.push(B.h('div.cat', 'RECENT'), ...recentCells);
      const server = custom ? B.community?.serverEmojis() || [] : [];
      if (server.length) {
        cells.push(B.h('div.cat', 'THIS SERVER'));
        server.forEach((ce) => cells.push(cbtn(ce)));
      }
      if (custom) {
        cells.push(B.h('div.cat.with-link', 'YOUR EMOJIS', B.h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); B.ui.closeMenu?.(); B.composer.closePicker?.(); B.servers.closePicker?.(); B.cemoji.manage(); } }, mine.length ? 'Manage' : '＋ Add some')));
        mine.forEach((ce) => cells.push(cbtn(ce)));
      }
      for (const [cat, items] of B.EMOJI) {
        cells.push(B.h('div.cat', cat.toUpperCase()));
        items.forEach((it) => cells.push(btn(it)));
      }
    }
    grid.replaceChildren(...cells);
    grid.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b?.dataset.e) return;
      const recent = JSON.parse(localStorage.getItem(recentKey) || '[]');
      localStorage.setItem(recentKey, JSON.stringify([b.dataset.e, ...recent.filter((x) => x !== b.dataset.e)].slice(0, 18)));
    };
  },
};
