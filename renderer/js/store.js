// Everything Bants knows right now (chats, messages, who's typing), plus the actions
// that change it. The UI listens with B.store.on(...) and redraws.
B.store = {
  me: null,
  conversations: new Map(), // id -> conversation
  messages: new Map(), // convId -> [message] sorted by id
  hasMore: new Map(), // convId -> bool (older messages to load)
  typing: new Map(), // convId -> Map(userId -> expiry)
  contacts: [],
  stickers: [],
  serverInfo: {},
  activeId: null,
  uploads: new Map(), // clientId -> { progress, convId, name }
  pending: new Map(), // convId -> [pending text messages]
  listeners: new Set(),

  on(fn) {
    B.store.listeners.add(fn);
  },
  changed(what, data) {
    for (const fn of B.store.listeners) {
      try { fn(what, data); } catch (e) { console.error(e); }
    }
  },

  // ───────────── loading ─────────────

  async boot() {
    const [me, convs, info] = await Promise.all([B.api.get('/api/me'), B.api.get('/api/conversations'), B.api.get('/api/server').catch(() => ({}))]);
    B.store.me = me;
    B.store.serverInfo = info || {};
    B.store.conversations = new Map(convs.map((c) => [c.id, c]));
    B.store.changed('me');
    B.store.changed('conversations');
    B.api.get('/api/contacts').then((c) => { B.store.contacts = c; B.store.changed('contacts'); }).catch(() => {});
    B.store.loadStickers();
  },

  async refreshConversations() {
    const convs = await B.api.get('/api/conversations');
    B.store.conversations = new Map(convs.map((c) => [c.id, c]));
    B.store.changed('conversations');
  },

  async refreshConversation(id) {
    const c = await B.api.get(`/api/conversations/${id}`);
    B.store.conversations.set(c.id, c);
    B.store.changed('conversations');
    B.store.changed('conversation', c.id);
  },

  async loadStickers() {
    B.store.stickers = await B.api.get('/api/stickers').catch(() => []);
    B.store.changed('stickers');
  },

  /** Newest page when a chat opens; older pages as you scroll up. */
  async loadMessages(convId, older = false) {
    const have = B.store.messages.get(convId) || [];
    const q = older && have.length ? `?before=${have[0].id}&limit=50` : '?limit=50';
    const page = await B.api.get(`/api/conversations/${convId}/messages${q}`);
    B.store.put(convId, page.messages, !older);
    if (older || !have.length) B.store.hasMore.set(convId, page.hasMore);
    B.store.changed('messages', convId);
    return page;
  },

  /** Catches up on anything missed while the connection was down. */
  async catchUp() {
    for (const [convId, list] of B.store.messages) {
      const last = list.filter((m) => m.id > 0).at(-1);
      if (!last) continue;
      const page = await B.api.get(`/api/conversations/${convId}/messages?after=${last.id}&limit=200&knownFrom=${list[0].id}`).catch(() => null);
      if (!page) continue;
      if (page.removed?.length) B.store.remove(convId, page.removed);
      B.store.put(convId, page.messages);
      B.store.changed('messages', convId);
    }
    await B.store.refreshConversations().catch(() => {});
  },

  put(convId, incoming, replace = false) {
    const map = new Map((B.store.messages.get(convId) || []).map((m) => [m.id, m]));
    for (const m of incoming) { map.set(m.id, m); B.cemoji?.remember(m.emojis); }
    let list = [...map.values()].sort((a, b) => a.id - b.id);
    // A fresh first page replaces what we had if there's a gap.
    if (replace && incoming.length && list.length > incoming.length + 400) list = incoming.slice();
    B.store.messages.set(convId, list);
  },

  remove(convId, ids) {
    const set = new Set(ids);
    const list = B.store.messages.get(convId);
    if (list) B.store.messages.set(convId, list.filter((m) => !set.has(m.id)));
    const c = B.store.conversations.get(convId);
    if (c?.lastMessage && set.has(c.lastMessage.id)) B.store.refreshConversation(convId).catch(() => {});
    B.store.changed('messages', convId);
  },

  // ───────────── helpers ─────────────

  title(c) {
    if (!c) return '';
    if (c.type === 'group') return c.name || 'Group';
    return B.store.peer(c)?.displayName || 'Chat';
  },
  peer(c) {
    if (!c || c.type === 'group') return null;
    return c.members.find((m) => m.user.id !== B.store.me?.id)?.user || null;
  },
  avatarOf(c) {
    return c.type === 'group' ? c.avatar : B.store.peer(c)?.avatar;
  },
  user(c, id) {
    return c?.members.find((m) => m.user.id === id)?.user || B.store.contacts.find((u) => u.id === id) || null;
  },
  nameOf(c, id) {
    if (id === B.store.me?.id) return 'You';
    return B.store.user(c, id)?.displayName || 'Someone';
  },
  preview(m) {
    if (!m) return '';
    if (m.deleted) return 'Message deleted';
    const gif = m.mediaInfo?.mime === 'image/gif';
    switch (m.kind) {
      case 'image': return gif ? 'GIF' : '📷 Photo' + (m.body ? ' · ' + m.body : '');
      case 'video': return '🎥 Video' + (m.body ? ' · ' + m.body : '');
      case 'audio': return '🎤 Voice note';
      case 'file': return '📎 ' + (m.mediaInfo?.filename || 'File');
      case 'sticker': return 'Sticker';
      case 'poll': return '📊 ' + (m.meta?.poll?.question || m.body);
      case 'location': return m.meta?.location?.liveUntil ? '📍 Live location' : '📍 Location';
      default: return m.body;
    }
  },
  sortedConversations() {
    return [...B.store.conversations.values()].sort((a, b) => (b.pinned - a.pinned) || ((b.lastMessage?.createdAt || b.updatedAt) - (a.lastMessage?.createdAt || a.updatedAt)));
  },
  totalUnread() {
    let n = 0;
    for (const c of B.store.conversations.values()) if (!c.muted && !c.archived) n += c.unreadCount || 0;
    return n;
  },

  // ───────────── live events ─────────────

  handle(ev) {
    const s = B.store;
    switch (ev.type) {
      case '_connected':
        s.catchUp().catch(() => {});
        break;
      case 'message.new':
      case 'message.ack': {
        const m = ev.message;
        if (!m) return;
        // Our own message coming back: swap the pending copy for the real one.
        if (m.clientId) {
          const p = s.pending.get(m.conversationId);
          if (p) s.pending.set(m.conversationId, p.filter((x) => x.clientId !== m.clientId));
        }
        s.put(m.conversationId, [m]);
        const c = s.conversations.get(m.conversationId);
        if (c) {
          if (!c.lastMessage || m.id >= c.lastMessage.id) c.lastMessage = m;
          const mine = m.senderId === s.me?.id;
          if (!mine && ev.type === 'message.new') {
            const looking = s.activeId === m.conversationId && document.hasFocus();
            if (!looking) c.unreadCount = (c.unreadCount || 0) + 1;
            if (c.archived && !c.muted) c.archived = false;
            B.notify?.message(c, m, looking);
            // Delivered.
            B.realtime.send({ type: 'receipt', conversationId: m.conversationId, delivered: m.id, ...(looking ? { read: m.id } : {}) });
          }
          s.changed('conversations');
        } else {
          s.refreshConversation(m.conversationId).catch(() => {});
        }
        s.typing.get(m.conversationId)?.delete(m.senderId);
        s.changed('messages', m.conversationId);
        break;
      }
      case 'message.updated': {
        const m = ev.message;
        s.put(m.conversationId, [m]);
        const c = s.conversations.get(m.conversationId);
        if (c?.lastMessage?.id === m.id) c.lastMessage = m;
        s.changed('messages', m.conversationId);
        s.changed('conversations');
        break;
      }
      case 'message.removed':
        s.remove(ev.conversationId, ev.ids || []);
        break;
      case 'conversation.updated':
        if (ev.conversation) {
          s.conversations.set(ev.conversation.id, ev.conversation);
          s.changed('conversations');
          s.changed('conversation', ev.conversation.id);
        } else if (ev.conversationId) {
          s.refreshConversation(ev.conversationId).catch(() => {});
        }
        break;
      case 'conversation.removed':
        s.conversations.delete(ev.conversationId);
        s.messages.delete(ev.conversationId);
        if (s.activeId === ev.conversationId) B.ui?.openChat(null);
        s.changed('conversations');
        break;
      case 'receipt': {
        const c = s.conversations.get(ev.conversationId);
        const mem = c?.members.find((m) => m.user.id === ev.userId);
        if (mem) {
          mem.lastRead = ev.lastRead;
          mem.lastDelivered = ev.lastDelivered;
          if (ev.userId === s.me?.id && ev.lastRead >= (c.lastMessage?.id || 0)) c.unreadCount = 0;
          s.changed('messages', ev.conversationId);
          s.changed('conversations');
        }
        break;
      }
      case 'typing': {
        if (!s.typing.has(ev.conversationId)) s.typing.set(ev.conversationId, new Map());
        const t = s.typing.get(ev.conversationId);
        if (ev.typing) t.set(ev.userId, Date.now() + 6000);
        else t.delete(ev.userId);
        s.changed('typing', ev.conversationId);
        break;
      }
      case 'presence':
      case 'user.updated': {
        const u = ev.user || { id: ev.userId, online: ev.online, lastSeen: ev.lastSeen };
        for (const c of s.conversations.values()) {
          for (const mem of c.members) if (mem.user.id === u.id) Object.assign(mem.user, u);
        }
        for (const ct of s.contacts) if (ct.id === u.id) Object.assign(ct, u);
        if (s.me && u.id === s.me.id && ev.user) Object.assign(s.me, ev.user);
        s.changed('conversations');
        s.changed('presence', u.id);
        break;
      }
      case 'contact.added':
      case 'contact.request':
        B.api.get('/api/contacts').then((c) => { s.contacts = c; s.changed('contacts'); }).catch(() => {});
        if (ev.type === 'contact.request') B.notify?.plain('New contact request', `${ev.from?.displayName || 'Someone'} wants to add you. Accept it in the Bants phone app.`);
        break;
    }
    if (ev.type?.startsWith('call.') || (ev.type === 'error' && ev.clientId === 'call')) B.calls?.onEvent(ev);
  },

  // ───────────── actions ─────────────

  sendText(convId, text, replyTo = null) {
    text = B.cemoji.expand(text); // :name: for one of your emojis
    const clientId = B.uuid();
    const pending = { id: -Date.now(), clientId, conversationId: convId, senderId: B.store.me.id, kind: 'text', body: text, replyTo, createdAt: Date.now(), reactions: [], pending: true };
    const list = B.store.pending.get(convId) || [];
    B.store.pending.set(convId, [...list, pending]);
    B.store.changed('messages', convId);
    B.sounds?.play('sent');
    const ok = B.realtime.send({ type: 'message.send', conversationId: convId, clientId, body: text, replyTo });
    if (!ok) {
      // No live connection: fall back to a normal request.
      B.api.post(`/api/conversations/${convId}/messages`, { clientId, body: text, replyTo })
        .then((m) => B.store.handle({ type: 'message.ack', message: m }))
        .catch((e) => {
          pending.failed = true;
          B.store.changed('messages', convId);
          B.toast(e.message);
        });
    }
  },

  async sendFiles(convId, files, caption = '', replyTo = null) {
    for (const file of files) {
      if (file.size > (B.store.serverInfo.maxUploadBytes || Infinity)) {
        B.toast(`${file.name} is too big to send`);
        continue;
      }
      const clientId = B.uuid();
      B.store.uploads.set(clientId, { progress: 0, convId, name: file.name });
      B.store.changed('uploads', convId);
      try {
        const media = await B.api.upload(file, (p) => {
          B.store.uploads.get(clientId).progress = p;
          B.store.changed('uploads', convId);
        });
        const m = await B.api.post(`/api/conversations/${convId}/messages`, { clientId, media: media.id, body: files.length === 1 ? caption : '', replyTo });
        B.store.handle({ type: 'message.ack', message: m });
        B.sounds?.play('sent');
      } catch (e) {
        B.toast(e.message);
      } finally {
        B.store.uploads.delete(clientId);
        B.store.changed('uploads', convId);
      }
    }
  },

  async sendGif(convId, gif, caption = '', replyTo = null) {
    const m = await B.api.post(`/api/conversations/${convId}/gif`, { clientId: B.uuid(), url: gif.url, body: caption, replyTo });
    B.store.handle({ type: 'message.ack', message: m });
    B.sounds?.play('sent');
  },

  async sendSticker(convId, mediaId) {
    const m = await B.api.post(`/api/conversations/${convId}/messages`, { clientId: B.uuid(), media: mediaId, kind: 'sticker' });
    B.store.handle({ type: 'message.ack', message: m });
    B.sounds?.play('sent');
  },

  async sendPoll(convId, question, options, multi) {
    const m = await B.api.post(`/api/conversations/${convId}/messages`, { clientId: B.uuid(), poll: { question, options, multi } });
    B.store.handle({ type: 'message.ack', message: m });
  },

  async react(m, emoji, isSuper = false) {
    const recent = JSON.parse(localStorage.getItem('recentReactions') || '[]');
    localStorage.setItem('recentReactions', JSON.stringify([emoji, ...recent.filter((e) => e !== emoji)].slice(0, 12)));
    const out = await B.api.post(`/api/messages/${m.id}/react`, { emoji, super: isSuper });
    B.store.handle({ type: 'message.updated', message: out });
    if (isSuper) setTimeout(() => B.flair.burst(document.querySelector(`.reaction[data-mid="${m.id}"][data-emoji="${CSS.escape(emoji)}"]`), emoji), 50);
  },

  async edit(m, text) {
    const out = await B.api.patch(`/api/messages/${m.id}`, { body: B.cemoji.expand(text) });
    B.store.handle({ type: 'message.updated', message: out });
  },

  async unsend(m) {
    B.store.remove(m.conversationId, [m.id]);
    try {
      await B.api.del(`/api/messages/${m.id}`);
    } catch (e) {
      B.store.put(m.conversationId, [m]);
      B.store.changed('messages', m.conversationId);
      throw e;
    }
  },

  async vote(m, optionIds) {
    const out = await B.api.post(`/api/messages/${m.id}/vote`, { optionIds });
    B.store.handle({ type: 'message.updated', message: out });
  },

  async forward(m, conversationIds) {
    const r = await B.api.post(`/api/messages/${m.id}/forward`, { conversationIds });
    for (const x of r.messages) B.store.handle({ type: 'message.ack', message: x });
    return r.messages.length;
  },

  markRead(convId) {
    const c = B.store.conversations.get(convId);
    const list = B.store.messages.get(convId) || [];
    const last = list.filter((m) => m.id > 0).at(-1);
    if (!c || !last) return;
    const mine = c.members.find((m) => m.user.id === B.store.me.id);
    if (mine && mine.lastRead >= last.id && !c.unreadCount) return;
    B.realtime.send({ type: 'receipt', conversationId: convId, read: last.id, delivered: last.id }) ||
      B.api.post(`/api/conversations/${convId}/receipts`, { read: last.id, delivered: last.id }).catch(() => {});
    if (mine) mine.lastRead = last.id;
    c.unreadCount = 0;
    B.store.changed('conversations');
  },

  typingSent: 0,
  sendTyping(convId) {
    if (Date.now() - B.store.typingSent < 3000) return;
    B.store.typingSent = Date.now();
    B.realtime.send({ type: 'typing', conversationId: convId, typing: true });
  },

  async startDirect(userId) {
    const c = await B.api.post('/api/conversations', { type: 'direct', userId });
    B.store.conversations.set(c.id, c);
    B.store.changed('conversations');
    return c;
  },

  async createGroup(name, memberIds) {
    const c = await B.api.post('/api/conversations', { type: 'group', name, memberIds });
    B.store.conversations.set(c.id, c);
    B.store.changed('conversations');
    return c;
  },

  async setFlag(c, field, value) {
    const out = await B.api.patch(`/api/conversations/${c.id}`, { [field]: value });
    B.store.conversations.set(out.id, out);
    B.store.changed('conversations');
  },
};

// Typing indicators fade out on their own.
setInterval(() => {
  const now = Date.now();
  for (const [convId, t] of B.store.typing) {
    let changed = false;
    for (const [u, exp] of t) if (exp < now) { t.delete(u); changed = true; }
    if (changed) B.store.changed('typing', convId);
  }
}, 2000);
