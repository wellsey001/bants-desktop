// The main window: chat list on the left, the open chat on the right, plus menus and dialogs.
B.ui = {
  filter: 'all',
  query: '',
  showArchived: false,

  mount() {
    const app = B.$('#app');
    B.ui.updateBar = B.h('div.update-bar.hidden');
    B.ui.offlineBar = B.h('div.offline.hidden', 'Reconnecting…');
    B.ui.list = B.h('div.chat-list');
    B.ui.main = B.h('div.main');
    const search = B.h('input.field.search', { placeholder: 'Search chats', oninput: (e) => { B.ui.query = e.target.value.toLowerCase(); B.ui.renderList(); } });
    B.ui.filters = B.h('div.filters');
    B.ui.meBtn = B.h('div', { style: { cursor: 'pointer' }, title: 'Settings', onclick: () => B.ui.settings() });
    const sidebar = B.h('div.sidebar',
      B.h('div.side-head',
        B.ui.meBtn,
        B.h('h1.brico', 'Bants'),
        B.h('button.icon-btn', { title: 'New chat', onclick: () => { if (B.servers.mode === 'servers') B.servers.setMode('chats'); B.ui.newChat(); } }, '✏️'),
      ),
      B.ui.switchEl = B.h('div.home-switch.chunky'),
      B.ui.chatSide = B.h('div.side-part', search, B.ui.filters, B.ui.list),
      B.ui.serverSide = B.h('div.side-part.server-side.hidden'));
    app.replaceChildren(B.h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%' } },
      B.ui.updateBar, B.ui.offlineBar,
      B.h('div.shell', { style: { flex: 1, minHeight: 0 } }, sidebar, B.ui.main)));
    B.ui.renderMe();
    B.ui.renderList();
    B.ui.openChat(null);
    B.servers.init();
    B.cemoji.init();
    B.speaking.start();
    B.ptt.init();
    B.community.init();
    B.vx.init();
    B.ui.applyMode();

    B.store.on((what, id) => {
      if (what === 'conversations' || what === 'typing' || what === 'presence') B.ui.renderList();
      if (what === 'me') B.ui.renderMe();
      if (!B.store.activeId) return;
      if ((what === 'messages' || what === 'uploads') && id === B.store.activeId) B.ui.renderMessages();
      if (what === 'typing' && id === B.store.activeId) B.ui.renderTyping();
      if (what === 'conversation' && id === B.store.activeId) B.ui.renderHead();
      if (what === 'presence') B.ui.renderHead();
      if (what === 'uploads' && id === B.store.activeId) B.ui.renderUploads();
    });
    B.realtime.on((ev) => {
      if (ev.type === '_connected') B.ui.offlineBar.classList.add('hidden');
      if (ev.type === '_disconnected') B.ui.offlineBar.classList.remove('hidden');
    });
    // Coming back to the window marks the open chat as read.
    window.addEventListener('focus', () => B.store.activeId && B.store.markRead(B.store.activeId));
  },

  /** The Chats / Servers switch. Hidden until the server supports servers. */
  renderSwitch() {
    const S = B.servers;
    B.ui.switchEl.classList.toggle('hidden', !S.available);
    if (!S.available) return;
    const chatUnread = B.store.totalUnread();
    const pings = S.totalPings();
    const half = (mode, label, count, dot) => B.h('button' + (S.mode === mode ? '.on' : ''), { onclick: () => S.setMode(mode) },
      label, count ? B.h('span.badge', count > 99 ? '99+' : count) : dot && S.mode !== mode ? B.h('span.unread-dot') : null);
    B.ui.switchEl.replaceChildren(half('chats', '💬 Chats', chatUnread, false), half('servers', '👥 Servers', pings, S.anyUnread()));
  },

  applyMode() {
    const S = B.servers;
    const servers = S.available && S.mode === 'servers';
    B.ui.chatSide.classList.toggle('hidden', servers);
    B.ui.serverSide.classList.toggle('hidden', !servers);
    B.ui.renderSwitch();
    if (servers) {
      B.store.activeId = null;
      B.ui.renderList();
      S.renderSide();
      S.openChannel(S.activeChannel);
    } else {
      S.activeChannel = null;
      B.ui.openChat(B.store.activeId);
    }
  },

  renderMe() {
    const me = B.store.me;
    if (me) B.ui.meBtn.replaceChildren(B.avatar(me.displayName, me.avatar, 38));
  },

  // ───────────── chat list ─────────────

  renderList() {
    const s = B.store;
    const all = s.sortedConversations();
    const archivedCount = all.filter((c) => c.archived).length;
    B.ui.filters.replaceChildren(...[['all', 'All'], ['unread', 'Unread'], ['groups', 'Groups']].map(([k, label]) =>
      B.h('button.chip' + (B.ui.filter === k ? '.on' : ''), { onclick: () => { B.ui.filter = k; B.ui.renderList(); } }, label)));
    const rows = all.filter((c) => {
      if (B.ui.showArchived !== !!c.archived) return false;
      if (B.ui.filter === 'unread' && !c.unreadCount) return false;
      if (B.ui.filter === 'groups' && c.type !== 'group') return false;
      if (B.ui.query && !s.title(c).toLowerCase().includes(B.ui.query)) return false;
      return true;
    }).map((c) => B.ui.chatRow(c));
    const extra = [];
    if (B.ui.showArchived) extra.push(B.h('div.archived-link', { onclick: () => { B.ui.showArchived = false; B.ui.renderList(); } }, '← Back to chats'));
    else if (archivedCount) extra.push(B.h('div.archived-link', { onclick: () => { B.ui.showArchived = true; B.ui.renderList(); } }, `🗄 Archived (${archivedCount})`));
    if (!rows.length) rows.push(B.h('div.system', B.ui.query ? 'No chats match' : 'No chats yet. Start one with ✏️'));
    B.ui.list.replaceChildren(...extra, ...rows);
    window.desktop?.setUnread(s.totalUnread() + (B.servers?.totalPings?.() || 0));
    B.ui.renderSwitch?.();
  },

  chatRow(c) {
    const s = B.store;
    const peer = s.peer(c);
    const typers = [...(s.typing.get(c.id)?.keys() || [])];
    const last = c.lastMessage;
    const av = B.avatar(s.title(c), s.avatarOf(c), 46, c.type === 'group');
    if (peer?.online) av.append(B.h('div.dot'));
    let lastText;
    if (typers.length) lastText = B.h('span.typing', c.type === 'group' ? `${s.nameOf(c, typers[0])} is typing…` : 'typing…');
    else if (last) lastText = (last.senderId === s.me.id ? 'You: ' : c.type === 'group' && last.senderId ? s.nameOf(c, last.senderId) + ': ' : '') + s.preview(last);
    else lastText = '';
    const row = B.h('div.chat-row.chunky' + (c.id === s.activeId ? '.active' : '') + (c.unreadCount ? '.unread' : ''), {
      onclick: () => B.ui.openChat(c.id),
      oncontextmenu: (e) => {
        e.preventDefault();
        B.ui.chatMenu(e.clientX, e.clientY, c);
      },
    },
    av,
    B.h('div.meta',
      B.h('div.top',
        B.h('div.name', s.title(c)),
        c.streak >= 2 ? B.h('span', { title: `${c.streak}-day streak` }, `🔥${c.streak}`) : null,
        c.pinned ? B.h('span', { title: 'Pinned' }, '📌') : null,
        B.h('div.time', B.shortTime(last?.createdAt || c.updatedAt))),
      B.h('div.bottom',
        B.h('div.last', lastText),
        c.muted ? B.h('span', { title: 'Muted' }, '🔕') : null,
        c.unreadCount ? B.h('div.badge' + (c.muted ? '.muted' : ''), c.unreadCount > 99 ? '99+' : c.unreadCount) : null)));
    return row;
  },

  chatMenu(x, y, c) {
    const s = B.store;
    B.ui.menu(x, y, [
      [c.pinned ? '📌' : '📌', c.pinned ? 'Unpin' : 'Pin to top', () => s.setFlag(c, 'pinned', !c.pinned).catch((e) => B.toast(e.message))],
      [c.muted ? '🔔' : '🔕', c.muted ? 'Unmute' : 'Mute', () => s.setFlag(c, 'muted', !c.muted).catch((e) => B.toast(e.message))],
      ['🗄', c.archived ? 'Unarchive' : 'Archive', () => s.setFlag(c, 'archived', !c.archived).catch((e) => B.toast(e.message))],
      ['✓', 'Mark as read', () => { B.store.markRead(c.id); }],
    ]);
  },

  // ───────────── open chat ─────────────

  async openChat(id) {
    const s = B.store;
    s.activeId = id;
    B.composer.closePicker?.();
    B.ui.renderList();
    if (!id) {
      B.ui.main.replaceChildren(B.h('div.empty', B.h('div',
        B.h('img', { src: 'img/logo.png', alt: '' }),
        B.h('h2.brico', { style: { color: 'var(--text)' } }, 'Pick a chat'),
        B.h('div', 'Or start a new one with ✏️'))));
      return;
    }
    const c = s.conversations.get(id);
    if (!c) return;
    B.ui.head = B.h('div.chat-head');
    B.ui.msgEl = B.h('div.messages');
    B.ui.typingEl = B.h('div.typing-line');
    B.ui.uploadsEl = B.h('div.upload-line');
    const composer = B.composer.build(id);
    B.ui.main.replaceChildren(B.ui.head, B.ui.msgEl, B.ui.typingEl, B.ui.uploadsEl, composer);
    B.ui.renderHead();
    B.ui.renderTyping();
    B.ui.renderUploads();

    // Load older messages when you scroll to the top.
    let loading = false;
    B.ui.msgEl.addEventListener('scroll', async () => {
      if (loading || B.ui.msgEl.scrollTop > 60 || !s.hasMore.get(id)) return;
      loading = true;
      try { await s.loadMessages(id, true); } catch {}
      loading = false;
    });

    // Drag files in to send them.
    let overlay = null;
    let depth = 0;
    B.ui.main.ondragenter = (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      depth++;
      if (!overlay) {
        overlay = B.h('div.drop-overlay', 'Drop to send 📎');
        B.ui.main.append(overlay);
      }
    };
    B.ui.main.ondragover = (e) => e.preventDefault();
    B.ui.main.ondragleave = () => {
      if (--depth <= 0) { overlay?.remove(); overlay = null; depth = 0; }
    };
    B.ui.main.ondrop = (e) => {
      e.preventDefault();
      overlay?.remove(); overlay = null; depth = 0;
      const files = [...(e.dataTransfer?.files || [])];
      if (files.length) B.store.sendFiles(id, files, '', B.composer.replyTo?.id);
    };

    if (s.messages.has(id)) B.ui.renderMessages();
    else B.ui.msgEl.replaceChildren(B.h('div.system', 'Loading…'));
    try {
      await s.loadMessages(id);
    } catch (e) {
      B.toast(e.message);
    }
    if (s.activeId === id) s.markRead(id);
  },

  renderHead() {
    const s = B.store;
    const c = s.conversations.get(s.activeId);
    if (!c || !B.ui.head) return;
    const peer = s.peer(c);
    let sub = '';
    if (c.type === 'group') sub = c.members.map((m) => (m.user.id === s.me.id ? 'You' : m.user.displayName)).join(', ');
    else if (peer?.online) sub = B.activity.line(B.activity.of(peer.id, peer.activity)) || 'Online';
    else if (peer?.lastSeen) sub = 'Last seen ' + B.dayLabel(peer.lastSeen).toLowerCase() + ' at ' + B.clock(peer.lastSeen);
    B.ui.head.replaceChildren(
      B.avatar(s.title(c), s.avatarOf(c), 42, c.type === 'group'),
      B.h('div.who', { onclick: () => B.ui.chatInfo(c) }, B.h('div.title', s.title(c)), B.h('div.sub', sub)),
      B.ai.catchUpButton('c', c.id, s.title(c)),
      B.h('button.icon-btn', { title: 'Voice call', onclick: () => B.calls.start(c, false) }, '📞'),
      B.h('button.icon-btn', { title: 'Video call', onclick: () => B.calls.start(c, true) }, '🎥'),
      B.h('button.icon-btn', { title: 'Chat info', onclick: () => B.ui.chatInfo(c) }, 'ℹ️'),
    );
  },

  renderMessages() {
    const c = B.store.conversations.get(B.store.activeId);
    if (!c || !B.ui.msgEl) return;
    B.msgs.render(B.ui.msgEl, c);
    if (document.hasFocus()) B.store.markRead(c.id);
  },

  renderTyping() {
    const s = B.store;
    const c = s.conversations.get(s.activeId);
    const typers = [...(s.typing.get(s.activeId)?.keys() || [])];
    if (!B.ui.typingEl) return;
    B.ui.typingEl.textContent = !typers.length ? '' : typers.length === 1 ? `${s.nameOf(c, typers[0])} is typing…` : 'Several people are typing…';
  },

  renderUploads() {
    if (!B.ui.uploadsEl) return;
    const ups = [...B.store.uploads.values()].filter((u) => u.convId === B.store.activeId);
    B.ui.uploadsEl.textContent = ups.map((u) => `Sending ${u.name}… ${Math.round(u.progress * 100)}%`).join('   ');
  },

  // ───────────── menus ─────────────

  /** A small menu at x,y. items: [icon, label, action] or null for a divider. */
  menu(x, y, items, { above = false, header = null } = {}) {
    B.ui.closeMenu();
    const el = B.h('div.menu.chunky', header, items.filter(Boolean).map(([icon, label, fn]) =>
      B.h('button', { onclick: () => { B.ui.closeMenu(); fn(); } }, B.h('span', icon), label)));
    document.body.append(el);
    const r = el.getBoundingClientRect();
    el.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
    el.style.top = Math.max(8, Math.min(above ? y - r.height : y, window.innerHeight - r.height - 8)) + 'px';
    B.ui.menuEl = el;
    setTimeout(() => document.addEventListener('mousedown', B.ui.menuOutside), 0);
    return el;
  },
  menuOutside(e) {
    if (B.ui.menuEl && !B.ui.menuEl.contains(e.target)) B.ui.closeMenu();
  },
  closeMenu() {
    B.ui.menuEl?.remove();
    B.ui.menuEl = null;
    document.removeEventListener('mousedown', B.ui.menuOutside);
  },

  messageMenu(x, y, conv, m, reactOnly = false) {
    const s = B.store;
    const mine = m.senderId === s.me.id;
    const recent = JSON.parse(localStorage.getItem('recentReactions') || '[]');
    const quick = [...new Set([...recent.filter((e) => !B.cemoji.parse(e) || B.cemoji.byId.has(B.cemoji.parse(e).id)), '👍', '❤️', '😂', '😮', '😢', '🔥'])].slice(0, 6);
    const header = B.h('div.quick', quick.map((e) => B.h('button', { title: B.cemoji.plain(e), onclick: () => { B.ui.closeMenu(); s.react(m, e).catch((err) => B.toast(err.message)); } }, B.cemoji.label(e, 22))),
      B.h('button', { title: 'More emojis', onclick: () => { B.ui.closeMenu(); B.ui.emojiPopup(x, y, (e) => s.react(m, e).catch((err) => B.toast(err.message)), { custom: true }); } }, '➕'),
      B.h('button', { title: 'Super reaction (it bursts!)', onclick: () => { B.ui.closeMenu(); B.ui.emojiPopup(x, y, (e) => s.react(m, e, true).catch((err) => B.toast(err.message)), { custom: true }); } }, '✨'));
    if (m.failed) {
      return B.ui.menu(x, y, [
        ['↻', 'Try again', () => { s.pending.set(conv.id, (s.pending.get(conv.id) || []).filter((p) => p !== m)); s.sendText(conv.id, m.body, m.replyTo); }],
        ['🗑', 'Discard', () => { s.pending.set(conv.id, (s.pending.get(conv.id) || []).filter((p) => p !== m)); s.changed('messages', conv.id); }],
      ]);
    }
    if (reactOnly) return B.ui.menu(x, y, [], { header });
    B.ui.menu(x, y, [
      ['↩', 'Reply', () => B.composer.reply(m)],
      m.body && m.kind !== 'poll' && m.kind !== 'location' ? ['📋', 'Copy', () => navigator.clipboard.writeText(m.body)] : null,
      ['↪', 'Forward', () => B.ui.forwardDialog(m)],
      mine && m.kind === 'text' && Date.now() - m.createdAt < 15 * 60_000 ? ['✏️', 'Edit', () => B.composer.edit(m)] : null,
      m.reactions?.length ? ['😀', 'View reactions', () => B.reactors.chat(m)] : null,
      m.body && m.kind === 'text' && B.ai.features().translate ? ['🌐', B.ai.translations.get('c' + m.id)?.open ? 'Hide translation' : 'Translate', () => B.ai.translate('c', m)] : null,
      mine ? ['ℹ️', 'Info', () => B.ui.messageInfo(conv, m)] : null,
      mine ? ['↶', 'Unsend', () => B.ui.confirm('Unsend this message?', "It'll disappear from everyone's phone in this chat.", 'Unsend', () => s.unsend(m).catch((e) => B.toast(e.message)))] : null,
    ], { header });
  },

  emojiPopup(x, y, onPick, opts = {}) {
    B.ui.closeMenu();
    const search = B.h('input.field', { placeholder: 'Search emoji', style: { marginBottom: '8px' } });
    const grid = B.h('div.grid.emoji');
    const el = B.h('div.menu.chunky.picker', search, grid);
    const pick = (e) => { B.ui.closeMenu(); onPick(e); };
    const draw = () => B.composer.emojiGrid(grid, search.value.trim().toLowerCase(), pick, opts);
    search.oninput = draw;
    draw();
    document.body.append(el);
    el.style.left = Math.min(x, window.innerWidth - 400) + 'px';
    el.style.top = Math.max(8, Math.min(y, window.innerHeight - 420)) + 'px';
    B.ui.menuEl = el;
    setTimeout(() => { document.addEventListener('mousedown', B.ui.menuOutside); search.focus(); }, 0);
  },

  lightbox(url) {
    const el = B.h('div.lightbox', { onclick: () => el.remove() }, B.h('img', { src: url, alt: '' }));
    document.body.append(el);
    const esc = (e) => { if (e.key === 'Escape') { el.remove(); document.removeEventListener('keydown', esc); } };
    document.addEventListener('keydown', esc);
  },

  // ───────────── dialogs ─────────────

  modal(title, body, actions) {
    const bg = B.h('div.modal-bg');
    const close = () => bg.remove();
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    const box = B.h('div.modal.chunky', B.h('h2', title), body,
      B.h('div.actions', actions.map(([label, cls, fn]) => B.h('button.btn' + (cls ? '.' + cls : ''), { onclick: async () => { if ((await fn?.()) !== false) close(); } }, label))));
    bg.append(box);
    document.body.append(bg);
    const esc = (e) => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } };
    document.addEventListener('keydown', esc);
    return { close, box };
  },

  confirm(title, text, ok, fn) {
    B.ui.modal(title, B.h('p', text), [['Cancel', 'white', null], [ok, 'pink', fn]]);
  },

  pollDialog(convId) {
    const q = B.h('input.field', { placeholder: 'Pub or takeaway?', maxLength: 200 });
    const opts = B.h('div');
    const addOpt = () => {
      if (opts.children.length >= 12) return;
      const i = B.h('input.field', { placeholder: `Option ${opts.children.length + 1}`, maxLength: 100, style: { marginBottom: '6px' } });
      i.addEventListener('input', () => { if (i === opts.lastElementChild && i.value.trim()) addOpt(); });
      opts.append(i);
    };
    addOpt(); addOpt();
    const multi = B.h('input', { type: 'checkbox' });
    B.ui.modal('New poll', B.h('div', B.h('label', 'Question'), q, B.h('label', 'Options'), opts,
      B.h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, multi, 'Let people pick more than one')), [
      ['Cancel', 'white', null],
      ['Send poll', '', async () => {
        const options = [...opts.children].map((i) => i.value.trim()).filter(Boolean);
        if (!q.value.trim() || options.length < 2) { B.toast('Add a question and at least 2 options'); return false; }
        try { await B.store.sendPoll(convId, q.value.trim(), options, multi.checked); } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => q.focus(), 0);
  },

  forwardDialog(m) {
    const s = B.store;
    const picked = new Set();
    const rows = s.sortedConversations().filter((c) => !c.archived).map((c) => {
      const box = B.h('input', { type: 'checkbox', onchange: () => (box.checked ? picked.add(c.id) : picked.delete(c.id)) });
      return B.h('label.pick-row', box, B.avatar(s.title(c), s.avatarOf(c), 34, c.type === 'group'), s.title(c));
    });
    B.ui.modal('Forward to…', B.h('div', rows), [
      ['Cancel', 'white', null],
      ['Forward', '', async () => {
        if (!picked.size) { B.toast('Pick a chat'); return false; }
        try { const n = await s.forward(m, [...picked]); B.toast(n === 1 ? 'Forwarded' : `Forwarded to ${n} chats`); } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
  },

  async messageInfo(conv, m) {
    const body = B.h('div', 'Loading…');
    B.ui.modal('Message info', body, [['Done', '', null]]);
    try {
      const info = await B.api.get(`/api/messages/${m.id}/info`);
      const when = (ts) => (ts ? `${B.dayLabel(ts)}, ${B.clock(ts)}` : 'Earlier');
      const section = (title, rows, time) => rows.length ? [B.h('label', title), ...rows.map((r) => {
        const u = B.store.user(conv, r.userId);
        return B.h('div.pick-row', B.avatar(u?.displayName, u?.avatar, 30), B.h('div', B.h('b', u?.displayName || 'Someone'), time ? B.h('div', { style: { fontSize: '12px', color: 'var(--muted)' } }, time(r)) : null));
      })] : [];
      body.replaceChildren(
        B.h('div', { style: { color: 'var(--muted)' } }, 'Sent ' + when(info.sentAt)),
        ...section('READ BY', info.members.filter((x) => x.read), (r) => when(r.readAt)),
        ...section('DELIVERED TO', info.members.filter((x) => x.delivered && !x.read), (r) => when(r.deliveredAt)),
        ...section('NOT DELIVERED YET', info.members.filter((x) => !x.delivered), null));
    } catch (e) {
      body.textContent = e.message;
    }
  },

  newChat() {
    const s = B.store;
    const list = B.h('div');
    const draw = (q = '') => list.replaceChildren(...s.contacts.filter((u) => u.displayName.toLowerCase().includes(q) || u.username.includes(q)).map((u) =>
      B.h('div.pick-row', { onclick: async () => {
        dlg.close();
        try { const c = await s.startDirect(u.id); B.ui.openChat(c.id); } catch (e) { B.toast(e.message); }
      } }, B.avatar(u.displayName, u.avatar, 36), B.h('div', B.h('b', u.displayName), B.h('div', { style: { fontSize: '12px', color: 'var(--muted)' } }, '@' + u.username)))));
    const search = B.h('input.field', { placeholder: 'Search your contacts', oninput: (e) => draw(e.target.value.toLowerCase()) });
    draw();
    const dlg = B.ui.modal('New chat', B.h('div', search,
      B.h('div.pick-row', { onclick: () => { dlg.close(); B.ui.newGroup(); } }, B.h('div.avatar.group', { style: { width: '36px', height: '36px', background: 'var(--purple)' } }, '👥'), B.h('b', 'New group')),
      list,
      B.h('p', { style: { fontSize: '12.5px', color: 'var(--muted)' } }, 'To add new contacts, use your friend code in the Bants phone app.')), [['Close', 'white', null]]);
    setTimeout(() => search.focus(), 0);
  },

  newGroup() {
    const s = B.store;
    const name = B.h('input.field', { placeholder: 'Group name', maxLength: 60 });
    const picked = new Set();
    const rows = s.contacts.map((u) => {
      const box = B.h('input', { type: 'checkbox', onchange: () => (box.checked ? picked.add(u.id) : picked.delete(u.id)) });
      return B.h('label.pick-row', box, B.avatar(u.displayName, u.avatar, 32), u.displayName);
    });
    B.ui.modal('New group', B.h('div', B.h('label', 'Name'), name, B.h('label', 'Who’s in it?'), rows), [
      ['Cancel', 'white', null],
      ['Create', '', async () => {
        if (!name.value.trim()) { B.toast('Give the group a name'); return false; }
        try { const c = await s.createGroup(name.value.trim(), [...picked]); B.ui.openChat(c.id); } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => name.focus(), 0);
  },

  chatInfo(c) {
    const s = B.store;
    const members = c.members.map((m) => B.h('div.pick-row', B.avatar(m.user.displayName, m.user.avatar, 34),
      B.h('div', { style: { flex: 1 } }, B.h('b', m.user.id === s.me.id ? 'You' : m.user.displayName), B.h('div', { style: { fontSize: '12px', color: 'var(--muted)' } }, '@' + m.user.username)),
      m.role === 'admin' ? B.h('span.chip', 'Admin') : null));
    const toggle = (label, field) => {
      const box = B.h('input', { type: 'checkbox', checked: !!c[field], onchange: () => s.setFlag(c, field, box.checked).catch((e) => B.toast(e.message)) });
      return B.h('label.pick-row', box, label);
    };
    B.ui.modal(s.title(c), B.h('div',
      B.h('div', { style: { display: 'flex', justifyContent: 'center', margin: '4px 0 10px' } }, B.avatar(s.title(c), s.avatarOf(c), 90, c.type === 'group')),
      toggle('Mute notifications', 'muted'), toggle('Pin to top', 'pinned'), toggle('Archive', 'archived'),
      c.type === 'group' ? B.h('label', `${c.members.length} members`) : null,
      c.type === 'group' ? members : null,
      B.h('p', { style: { fontSize: '12.5px', color: 'var(--muted)' } }, 'Group settings, wallpapers and blocking live in the phone app.')), [['Done', '', null]]);
  },

  async settings() {
    const s = B.store;
    const version = await window.desktop?.version?.().catch(() => '') || '';
    const startup = await window.desktop?.loginItem?.().catch(() => false);
    const notif = B.h('input', { type: 'checkbox', checked: localStorage.getItem('notify') !== 'off', onchange: () => localStorage.setItem('notify', notif.checked ? 'on' : 'off') });
    const sounds = B.h('input', { type: 'checkbox', checked: localStorage.getItem('sounds') !== 'off', onchange: () => localStorage.setItem('sounds', sounds.checked ? 'on' : 'off') });
    const boot = B.h('input', { type: 'checkbox', checked: !!startup, onchange: () => window.desktop?.loginItem(boot.checked) });
    const updateLine = B.h('span');
    B.ui.modal('Settings', B.h('div',
      B.h('div.pick-row', { title: 'Edit your profile', onclick: () => B.profiles.editMain() }, B.avatar(s.me.displayName, s.me.avatar, 48),
        B.h('div', { style: { flex: 1 } }, B.h('b', s.me.displayName), B.h('div', { style: { color: 'var(--muted)' } }, '@' + s.me.username + (s.me.friendCode ? ' · friend code ' + s.me.friendCode : ''))),
        B.h('button.btn.white', { onclick: (e) => { e.stopPropagation(); B.profiles.editMain(); } }, 'Edit profile')),
      B.h('label.pick-row', notif, 'Show notifications'),
      B.h('label.pick-row', sounds, 'Play sounds'),
      B.activity.settingsSection(),
      B.store.serverInfo?.servers ? [
        B.h('label', 'Servers'),
        B.h('label.pick-row', B.h('input', { type: 'checkbox', checked: !B.servers.hidden(), onchange: (e) => B.servers.setHidden(!e.target.checked) }), 'Show Servers'),
        B.h('div.hint', 'Turn this off to use Bants just for chats on this device. You stay in your servers and can turn it back on any time.'),
      ] : null,
      B.isWeb ? null : B.h('label.pick-row', boot, `Start Bants when ${B.isLinux ? 'you log in' : 'Windows starts'} (in the tray)`),
      B.looks.settingsSection(),
      B.h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '6px 0 10px' } },
        B.h('button.btn.white', { onclick: () => B.devices.openSettings() }, '🎙 Voice & video…'),
        B.h('button.btn.white', { onclick: () => B.cemoji.manage() }, '😎 Your emojis…')),
      B.h('p', { style: { fontSize: '12.5px', color: 'var(--muted)' } }, B.isWeb ? `Bants on the web · ${location.host}` : `Bants for ${B.osName} ${version} · ${B.api.server.replace(/^https?:\/\//, '')}`),
      B.isWeb ? null : B.h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
        B.h('button.btn.white', { onclick: async () => {
          updateLine.textContent = 'Checking…';
          const v = await window.desktop?.checkUpdates();
          updateLine.textContent = v ? `Downloading ${v}. It'll install when you restart Bants.` : "You're on the newest version";
        } }, 'Check for updates'), updateLine)), [
      ['Sign out', 'pink', () => B.app.signOut()],
      ['Done', '', null],
    ]);
  },

  showUpdate(version) {
    B.ui.updateBar.replaceChildren(B.h('span', `Bants ${version} is ready.`), B.h('button.btn.white', { onclick: () => window.desktop?.installUpdate() }, 'Restart to update'));
    B.ui.updateBar.classList.remove('hidden');
  },
};
