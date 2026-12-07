// Servers: Discord-style communities next to your chats. The switch at the top of the sidebar
// flips between Chats and Servers. Talks to bants-server's /api/servers routes.
const P = {
  VIEW_CHANNEL: 1 << 0, SEND_MESSAGES: 1 << 1, READ_HISTORY: 1 << 2, ATTACH_FILES: 1 << 3, EMBED_LINKS: 1 << 4,
  ADD_REACTIONS: 1 << 5, MENTION_EVERYONE: 1 << 7, MANAGE_MESSAGES: 1 << 8, CREATE_THREADS: 1 << 9,
  SEND_IN_THREADS: 1 << 10, MANAGE_THREADS: 1 << 11, CONNECT: 1 << 12, SPEAK: 1 << 13, VIDEO: 1 << 14,
  MUTE_MEMBERS: 1 << 15, MOVE_MEMBERS: 1 << 17, CREATE_INVITE: 1 << 18, CHANGE_NICKNAME: 1 << 19,
  MANAGE_NICKNAMES: 1 << 20, MANAGE_CHANNELS: 1 << 22, MANAGE_ROLES: 1 << 23, KICK_MEMBERS: 1 << 24,
  BAN_MEMBERS: 1 << 25, TIMEOUT_MEMBERS: 1 << 26, VIEW_AUDIT_LOG: 1 << 27, MANAGE_SERVER: 1 << 28, ADMINISTRATOR: 1 << 29,
};
const has = (perms, bit) => (perms & bit) === bit;

const PERM_GROUPS = [
  ['General', [[P.VIEW_CHANNEL, 'See channels'], [P.CREATE_INVITE, 'Create invites'], [P.CHANGE_NICKNAME, 'Change own nickname']]],
  ['Messages', [[P.SEND_MESSAGES, 'Send messages'], [P.READ_HISTORY, 'Read message history'], [P.ATTACH_FILES, 'Attach files'], [P.EMBED_LINKS, 'Link previews'],
    [P.ADD_REACTIONS, 'Add reactions'], [P.MENTION_EVERYONE, 'Ping @everyone and any role'], [P.CREATE_THREADS, 'Start threads'], [P.SEND_IN_THREADS, 'Talk in threads']]],
  ['Voice', [[P.CONNECT, 'Join voice channels'], [P.SPEAK, 'Speak'], [P.VIDEO, 'Camera and screen share']]],
  ['Moderation', [[P.MANAGE_MESSAGES, 'Delete and pin messages'], [P.MANAGE_THREADS, 'Manage threads'], [P.MANAGE_NICKNAMES, "Change other people's nicknames"],
    [P.TIMEOUT_MEMBERS, 'Time people out'], [P.KICK_MEMBERS, 'Kick people'], [P.BAN_MEMBERS, 'Ban people'], [P.MUTE_MEMBERS, 'Mute people in voice'],
    [P.MOVE_MEMBERS, 'Move people between voice channels'], [P.VIEW_AUDIT_LOG, 'See the audit log']]],
  ['Admin', [[P.MANAGE_CHANNELS, 'Manage channels'], [P.MANAGE_ROLES, 'Manage roles'], [P.MANAGE_SERVER, 'Manage server'], [P.ADMINISTRATOR, 'Administrator (can do everything)']]],
];
const PALETTE = [0x5B4BFF, 0xFF4D8D, 0x00A88F, 0xFF8A00, 0x2D8CFF, 0x9B51E0, 0xE5484D, 0x3D9A50, 0xFFD23F];
/** replaceChildren that accepts nested lists and skips nulls. */
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

B.servers = {
  available: false,
  mode: localStorage.getItem('homeMode') === 'servers' ? 'servers' : 'chats',
  servers: new Map(), // id -> server
  messages: new Map(), // channelId -> [message]
  hasMore: new Map(),
  members: new Map(), // serverId -> [member]
  /** The mark next to whoever made the server. */
  OWNER_MARK: '😛',
  threads: new Map(), // threadId -> channel
  typing: new Map(), // channelId -> Map(userId -> expiry)
  openServer: null,
  activeChannel: null,
  replyTo: null,
  editing: null,
  lastTyping: 0,

  // ───────────── start-up ─────────────

  /** "Just chats, please": the person has switched Servers off on this device (Settings). */
  hidden: () => { try { return localStorage.getItem('serversOff') === 'on'; } catch { return false; } },

  setHidden(off) {
    const S = B.servers;
    try { localStorage.setItem('serversOff', off ? 'on' : 'off'); } catch {}
    S.available = !!B.store.serverInfo?.servers && !off;
    if (!S.available) { S.mode = 'chats'; S.servers.clear(); }
    else S.load().catch(() => {});
    B.ui.applyMode();
    S.changed();
  },

  init() {
    const S = B.servers;
    S.available = !!B.store.serverInfo?.servers && !S.hidden();
    if (!S.available) S.mode = 'chats';
    B.realtime.on((ev) => S.handle(ev));
    if (S.available) S.load().catch(() => {});
    setInterval(() => {
      const now = Date.now();
      for (const [cid, m] of S.typing) {
        let changed = false;
        for (const [uid, exp] of m) if (exp < now) { m.delete(uid); changed = true; }
        if (changed && cid === S.activeChannel) S.renderTyping();
      }
    }, 2000);
  },

  async load() {
    const list = await B.api.get('/api/servers');
    B.servers.servers = new Map(list.map((s) => [s.id, s]));
    B.servers.changed();
  },

  /** Something changed: redraw whatever's on screen. */
  changed() {
    const S = B.servers;
    B.ui.renderSwitch?.();
    // Taskbar badge: unread chats plus server pings.
    window.desktop?.setUnread((B.store.totalUnread?.() || 0) + S.totalPings());
    if (S.mode === 'servers') S.renderSide();
  },

  setMode(mode) {
    const S = B.servers;
    S.mode = mode;
    localStorage.setItem('homeMode', mode);
    B.ui.applyMode();
  },

  // ───────────── helpers ─────────────

  channel(id) {
    for (const s of B.servers.servers.values()) {
      const c = s.channels.find((x) => x.id === id);
      if (c) return c;
    }
    return B.servers.threads.get(id) || null;
  },
  serverOf(c) {
    return c ? B.servers.servers.get(c.serverId) : null;
  },
  member(serverId, userId) {
    return (B.servers.members.get(serverId) || []).find((m) => m.user.id === userId) || null;
  },
  /** Someone's picture in a server: their server avatar if they've set one. */
  avatarOf(m) {
    return m?.serverProfile?.avatar || m?.user?.avatar || null;
  },
  shown(a) {
    return a?.nickname || a?.displayName || a?.user?.displayName || 'Someone';
  },
  /** The icon of someone's most senior role that has one (shown after their name). */
  roleIcon(serverId, userId) {
    const s = B.servers.servers.get(serverId);
    const m = B.servers.member(serverId, userId);
    if (!s || !m) return null;
    const r = s.roles.filter((x) => m.roleIds.includes(x.id) && (x.iconEmoji || x.iconMedia)).sort((a, b) => b.position - a.position)[0];
    if (!r) return null;
    return r.iconMedia ? B.h('img.role-icon', { src: B.api.mediaUrl(r.iconMedia), alt: r.name, title: r.name }) : B.h('span.role-icon', { title: r.name }, r.iconEmoji);
  },

  nameColour(serverId, userId) {
    const s = B.servers.servers.get(serverId);
    const m = B.servers.member(serverId, userId);
    if (!s || !m) return null;
    const r = s.roles.filter((x) => m.roleIds.includes(x.id) && x.colour != null).sort((a, b) => b.position - a.position)[0];
    return r ? hex(r.colour) : null;
  },
  topPosition(s, userId, roleIds) {
    if (s.ownerId === userId) return Infinity;
    return Math.max(0, ...s.roles.filter((r) => roleIds.includes(r.id)).map((r) => r.position));
  },
  totalPings() {
    let n = 0;
    for (const s of B.servers.servers.values()) n += s.mentionCount || 0;
    return n;
  },
  anyUnread() {
    for (const s of B.servers.servers.values()) if (s.unread && !s.me?.muted) return true;
    return false;
  },
  updateChannel(id, change) {
    const S = B.servers;
    const t = S.threads.get(id);
    if (t) S.threads.set(id, change(t));
    for (const s of S.servers.values()) {
      const i = s.channels.findIndex((c) => c.id === id);
      if (i < 0) continue;
      s.channels[i] = change(s.channels[i]);
      s.unread = s.channels.some((c) => c.unread);
      s.mentionCount = s.channels.reduce((n, c) => n + (c.mentionCount || 0), 0);
    }
  },
  put(channelId, incoming) {
    const S = B.servers;
    const map = new Map((S.messages.get(channelId) || []).map((m) => [m.id, m]));
    for (const m of incoming) {
      B.cemoji?.remember(m.emojis);
      if (m.clientId) for (const [k, v] of map) if (v.pending && v.clientId === m.clientId) map.delete(k);
      map.set(m.id, m);
    }
    const all = [...map.values()];
    const real = all.filter((m) => !m.pending && !m.failed).sort((a, b) => a.id - b.id);
    const local = all.filter((m) => m.pending || m.failed).sort((a, b) => a.createdAt - b.createdAt);
    S.messages.set(channelId, [...real, ...local]);
  },

  // ───────────── live events ─────────────

  handle(ev) {
    const S = B.servers;
    // Servers switched off: ignore everything about them (no unread dots, no notifications).
    if (S.hidden() && ev.type !== '_connected') return;
    switch (ev.type) {
      case '_connected':
        B.api.get('/api/server').then((info) => {
          const was = S.available;
          S.available = !!info?.servers && !S.hidden();
          B.store.serverInfo = info || B.store.serverInfo;
          if (S.available) S.load().catch(() => {});
          if (was !== S.available) B.ui.applyMode();
        }).catch(() => {});
        if (S.activeChannel) S.loadMessages(S.activeChannel).catch(() => {});
        break;
      case 'server.add':
      case 'server.update':
        S.servers.set(ev.server.id, ev.server);
        S.changed();
        S.renderMembers();
        if (S.activeChannel && S.channel(S.activeChannel)?.serverId === ev.server.id) S.renderHead();
        break;
      case 'server.remove': {
        S.servers.delete(ev.serverId);
        if (S.openServer === ev.serverId) {
          S.openServer = null;
          S.openChannel(null);
        }
        S.changed();
        break;
      }
      case 'server.member.add':
      case 'server.member.update': {
        const list = S.members.get(ev.serverId);
        if (list) S.members.set(ev.serverId, [...list.filter((m) => m.user.id !== ev.member.user.id), ev.member]);
        if (ev.type === 'server.member.add') { const s = S.servers.get(ev.serverId); if (s) s.memberCount++; }
        S.renderMembers();
        break;
      }
      case 'server.member.remove': {
        const list = S.members.get(ev.serverId);
        if (list) S.members.set(ev.serverId, list.filter((m) => m.user.id !== ev.userId));
        const s = S.servers.get(ev.serverId);
        if (s) s.memberCount = Math.max(0, s.memberCount - 1);
        S.renderMembers();
        break;
      }
      case 'user.updated':
        if (ev.user) for (const list of S.members.values()) for (const m of list) if (m.user.id === ev.user.id) Object.assign(m.user, ev.user);
        if (S.activeChannel) S.renderMessages();
        S.renderMembers();
        break;
      case 'server.presence':

        for (const list of S.members.values()) for (const m of list) if (m.user.id === ev.userId) m.online = ev.online;
        S.renderMembers();
        break;
      case 'channel.message': {
        const m = ev.message;
        S.put(m.channelId, [m]);
        S.typing.get(m.channelId)?.delete(m.author?.id);
        const mine = m.author?.id === B.store.me?.id;
        const looking = S.mode === 'servers' && S.activeChannel === m.channelId && document.hasFocus();
        if (mine || looking) {
          S.updateChannel(m.channelId, (c) => ({ ...c, lastMessageId: m.id }));
          if (looking && !mine) S.markRead(m.channelId, true);
        } else {
          S.updateChannel(m.channelId, (c) => ({ ...c, lastMessageId: m.id, unread: true, mentionCount: (c.mentionCount || 0) + (ev.mentioned ? 1 : 0) }));
          const s = S.servers.get(m.serverId);
          const c = S.channel(m.channelId);
          const level = S.notifyLevel(c);
          if (ev.mentioned ? level !== 'none' : level === 'all') {
            B.sounds.play(ev.mentioned ? 'mention' : 'message');
            B.notify.plain(`${S.shown(m.author)} in ${s?.name || 'a server'}`, `#${c?.name || ''}: ${m.poll ? '📊 ' + m.poll.question : m.attachments?.some((a) => a.mime.startsWith('audio/')) ? '🎤 Voice message' : S.plain(m.body, m.serverId)}`.slice(0, 200), true, 'ch' + m.channelId);
          }
        }
        if (m.channelId === S.activeChannel) { S.renderMessages(); S.renderTyping(); }
        S.changed();
        break;
      }
      case 'channel.message.update':
        if (S.messages.has(ev.message.channelId)) {
          S.put(ev.message.channelId, [ev.message]);
          if (ev.message.channelId === S.activeChannel) S.renderMessages();
        }
        break;
      case 'channel.message.delete': {
        const list = S.messages.get(ev.channelId);
        if (list) S.messages.set(ev.channelId, list.filter((m) => m.id !== ev.messageId));
        if (ev.channelId === S.activeChannel) S.renderMessages();
        break;
      }
      case 'channel.reaction': {
        if (ev.userId === B.store.me?.id) break;
        S.applyReaction(ev.channelId, ev.messageId, ev.userId, ev.emoji, ev.added, ev.super);
        if (ev.channelId === S.activeChannel) {
          S.renderMessages();
          if (ev.super && ev.added) B.flair.burst(document.querySelector(`.reaction[data-mid="${ev.messageId}"][data-emoji="${CSS.escape(ev.emoji)}"]`), ev.emoji);
        }
        break;
      }
      case 'channel.typing': {
        if (!S.typing.has(ev.channelId)) S.typing.set(ev.channelId, new Map());
        S.typing.get(ev.channelId).set(ev.userId, Date.now() + 8000);
        if (ev.channelId === S.activeChannel) S.renderTyping();
        break;
      }
      case 'channel.read':
        S.updateChannel(ev.channelId, (c) => (ev.lastRead >= c.lastMessageId ? { ...c, unread: false, mentionCount: 0 } : c));
        S.changed();
        break;
      case 'voice.state':
        S.updateChannel(ev.channelId, (c) => ({ ...c, voiceMembers: ev.members }));
        if (S.mode === 'servers') S.renderSide();
        if (ev.channelId === S.activeChannel) { S.renderStage(); S.renderHead(); }
        break;
      case 'channel.thread.create':

      case 'channel.thread.update':
        S.threads.set(ev.thread.id, ev.thread);
        break;
      case 'channel.thread.delete':
        S.threads.delete(ev.threadId);
        if (S.activeChannel === ev.threadId) S.openChannel(ev.parentId);
        break;
    }
  },

  applyReaction(channelId, messageId, userId, emoji, added, isSuper = false) {
    const m = (B.servers.messages.get(channelId) || []).find((x) => x.id === messageId);
    if (!m) return;
    let r = m.reactions.find((x) => x.emoji === emoji);
    if (added) {
      if (!r) m.reactions.push((r = { emoji, userIds: [], superIds: [] }));
      if (!r.userIds.includes(userId)) r.userIds.push(userId);
      if (isSuper && !(r.superIds ||= []).includes(userId)) r.superIds.push(userId);
    } else if (r) {
      r.userIds = r.userIds.filter((u) => u !== userId);
      r.superIds = (r.superIds || []).filter((u) => u !== userId);
      if (!r.userIds.length) m.reactions = m.reactions.filter((x) => x !== r);
    }
  },

  // ───────────── actions ─────────────

  async loadMessages(channelId, older = false) {
    const S = B.servers;
    const have = (S.messages.get(channelId) || []).filter((m) => !m.pending && !m.failed);
    const q = older && have.length ? `?limit=50&before=${have[0].id}` : '?limit=50';
    const page = await B.api.get(`/api/channels/${channelId}/messages${q}`);
    if (!older) {
      const local = (S.messages.get(channelId) || []).filter((m) => m.pending || m.failed);
      S.messages.set(channelId, []);
      S.put(channelId, [...page, ...local]);
    } else S.put(channelId, page);
    S.hasMore.set(channelId, page.length >= 50);
    if (channelId === S.activeChannel) S.renderMessages(older);
  },

  async loadMembers(serverId) {
    B.servers.members.set(serverId, await B.api.get(`/api/servers/${serverId}/members`));
  },

  /** "@username" becomes a proper mention for anyone in the server. */
  withMentions(serverId, text) {
    const people = new Map((B.servers.members.get(serverId) || []).map((m) => [m.user.username.toLowerCase(), m]));
    return text.replace(/(^|\s)@([A-Za-z0-9_.]{3,24})/g, (all, pre, name) => {
      const m = people.get(name.toLowerCase());
      return m ? `${pre}<@${m.user.id}>` : all;
    });
  },

  /** Mention tokens back to readable names. */
  plain(body, serverId) {
    return B.cemoji.plain(body).replace(/<@(\d+)>/g, (_, id) => '@' + (B.servers.member(serverId, Number(id))?.user.username || 'someone'));
  },

  async send(channelId, text, replyTo) {
    const S = B.servers;
    const c = S.channel(channelId);
    const body = B.cemoji.expand(S.withMentions(c.serverId, text.trim()), c.serverId);
    if (!body) return;
    const me = B.store.me;
    const local = {
      id: -Date.now(), channelId, serverId: c.serverId, clientId: B.uuid(), kind: 'default',
      author: { id: me.id, username: me.username, displayName: me.displayName, avatar: me.avatar, nickname: S.servers.get(c.serverId)?.me?.nickname },
      body, replyTo: replyTo || null, createdAt: Date.now(), reactions: [], attachments: [], pending: true,
    };
    S.put(channelId, [local]);
    S.renderMessages();
    S.deliver(local);
  },

  async deliver(local) {
    const S = B.servers;
    try {
      const m = await B.api.post(`/api/channels/${local.channelId}/messages`, { body: local.body, clientId: local.clientId, replyTo: local.replyTo || undefined });
      S.put(local.channelId, [m]);
      B.sounds.play('sent');
    } catch (e) {
      local.pending = false;
      local.failed = true;
      B.toast(e.message);
    }
    if (local.channelId === S.activeChannel) S.renderMessages();
  },

  markRead(channelId, force = false) {
    const S = B.servers;
    const c = S.channel(channelId);
    if (!c || (!force && !c.unread && !c.mentionCount)) return;
    S.updateChannel(channelId, (x) => ({ ...x, unread: false, mentionCount: 0 }));
    if (!B.realtime.send({ type: 'channel.read', channelId })) B.api.post(`/api/channels/${channelId}/read`).catch(() => {});
    S.changed();
  },

  async react(m, emoji, isSuper = false) {
    const r0 = m.reactions.find((r) => r.emoji === emoji);
    const mine = r0?.userIds.includes(B.store.me.id);
    // A super reaction on one you've already added upgrades it rather than removing it.
    const remove = mine && !(isSuper && !r0.superIds?.includes(B.store.me.id));
    const path = `/api/channel-messages/${m.id}/reactions/${encodeURIComponent(emoji)}`;
    if (remove) await B.api.del(path);
    else await B.api.request('PUT', path + (isSuper ? '?super=1' : ''), {});
    B.servers.applyReaction(m.channelId, m.id, B.store.me.id, emoji, !remove, isSuper);
    const mine2 = !remove;
    if (mine2 && isSuper) setTimeout(() => B.flair.burst(document.querySelector(`.reaction[data-mid="${m.id}"][data-emoji="${CSS.escape(emoji)}"]`), emoji), 50);
    if (!mine) {
      const recent = JSON.parse(localStorage.getItem('recentReactions') || '[]').filter((e) => e !== emoji);
      localStorage.setItem('recentReactions', JSON.stringify([emoji, ...recent].slice(0, 12)));
    }
    B.servers.renderMessages();
  },

  // ───────────── sidebar ─────────────

  renderSide() {
    const S = B.servers;
    const el = B.ui.serverSide;
    if (!el) return;
    const s = S.openServer ? S.servers.get(S.openServer) : null;
    if (!s) {
      const list = [...S.servers.values()].sort((a, b) => (a.me?.position || 0) - (b.me?.position || 0) || a.id - b.id);
      fill(el,
        B.h('div.srv-actions',
          B.h('button.btn', { onclick: () => S.createDialog() }, '＋ Start a server'),
          B.h('button.btn.white', { onclick: () => S.joinDialog() }, 'Join one')),
        list.length ? list.map((x) => S.serverRow(x)) : B.h('div.system', 'No servers yet. Start one for the lads, or join with an invite code.'),
      );
      return;
    }
    const perms = s.permissions;
    const top = s.channels.filter((c) => !c.parentId && c.type !== 'category').sort((a, b) => a.position - b.position);
    const cats = s.channels.filter((c) => c.type === 'category').sort((a, b) => a.position - b.position);
    const collapsed = JSON.parse(localStorage.getItem('collapsedCats') || '[]');
    const catBlocks = cats.map((cat) => {
      const shut = collapsed.includes(cat.id);
      const kids = s.channels.filter((c) => c.parentId === cat.id).sort((a, b) => a.position - b.position);
      return [
        B.h('div.cat', {
          onclick: () => {
            const now = shut ? collapsed.filter((x) => x !== cat.id) : [...collapsed, cat.id];
            localStorage.setItem('collapsedCats', JSON.stringify(now));
            S.renderSide();
          },
          oncontextmenu: (e) => { e.preventDefault(); if (has(perms, P.MANAGE_CHANNELS)) S.channelMenu(e.clientX, e.clientY, cat); },
        }, B.h('span', shut ? '▸' : '▾'), B.h('span.cat-name', cat.name.toUpperCase()),
        has(perms, P.MANAGE_CHANNELS) ? B.h('button.icon-btn.flat.tiny', { title: 'New channel', onclick: (e) => { e.stopPropagation(); S.channelDialog(s, cat.id); } }, '＋') : null),
        shut ? null : kids.map((c) => S.channelRow(s, c)),
      ];
    });
    fill(el,
      B.h('div.srv-head.chunky',
        B.h('button.icon-btn.flat', { title: 'All servers', onclick: () => { S.openServer = null; S.openChannel(null); S.renderSide(); } }, '←'),
        S.icon(s, 34),
        B.h('div.srv-name', { title: s.name }, s.name),
        B.h('button.icon-btn.flat', { title: 'Server menu', onclick: (e) => S.serverMenu(e.clientX, e.clientY, s) }, '⋯')),
      s.banner ? B.h('div.srv-banner.chunky', { style: { backgroundImage: `url("${B.api.mediaUrl(s.banner)}")` } }) : null,
      s.description ? B.h('div.srv-desc', s.description) : null,
      top.map((c) => S.channelRow(s, c)),
      catBlocks,
    );
  },

  icon(s, size) {
    if (s.icon) return B.avatar(s.name, s.icon, size, true);
    const el = B.avatar(s.name, null, size, true);
    return el;
  },

  serverRow(s) {
    const S = B.servers;
    const muted = s.me?.muted;
    return B.h('div.chat-row.chunky' + (s.unread && !muted ? '.unread' : ''), {
      onclick: () => S.open(s.id),
      oncontextmenu: (e) => { e.preventDefault(); S.serverMenu(e.clientX, e.clientY, s); },
    },
    S.icon(s, 46),
    B.h('div.meta',
      B.h('div.top', B.h('div.name', s.name)),
      B.h('div.bottom',
        B.h('div.last', s.memberCount === 1 ? 'Just you so far' : `${s.memberCount} members`),
        muted ? B.h('span', { title: 'Muted' }, '🔕') : null,
        s.mentionCount ? B.h('div.badge', s.mentionCount > 99 ? '99+' : s.mentionCount) : s.unread && !muted ? B.h('div.unread-dot') : null)));
  },

  channelRow(s, c) {
    const S = B.servers;
    const icon = c.type === 'voice' ? (c.stage ? '🎙' : '🔊') : c.type === 'announcement' ? '📣' : c.type === 'forum' ? '💬' : '#';
    const unread = c.unread || c.mentionCount;
    const inVoice = c.type === 'voice' && B.calls.state?.voice === c.id;
    const row = B.h('div.ch-row' + (c.id === S.activeChannel || inVoice ? '.active' : '') + (unread ? '.unread' : ''), {
      onclick: () => {
        if (c.type !== 'voice') return S.openChannel(c.id);
        // Voice: join (if you're not already in it) and open its screen with the text chat.
        S.openChannel(c.id);
        if (B.calls.state?.voice === c.id) return;
        if (!has(c.permissions, P.CONNECT)) return B.toast("You can't join this voice channel");
        B.calls.joinVoice(c, `${c.name} · ${s.name}`);
      },
      oncontextmenu: (e) => { e.preventDefault(); if (c.type !== 'category' || has(s.permissions, P.MANAGE_CHANNELS)) S.channelMenu(e.clientX, e.clientY, c); },
    },
    B.h('span.ch-ico', icon),
    B.h('span.ch-name', c.name),
    !c.syncPerms ? B.h('span', { title: 'Private' }, '🔒') : null,
    c.mentionCount ? B.h('div.badge', c.mentionCount) : null);
    if (c.type !== 'voice' || !c.voiceMembers?.length) return row;
    // Who's in the voice channel, under its name.
    return [row, c.voiceMembers.map((v) => {
      const m = S.member(s.id, v.id);
      const mine = v.id === B.store.me?.id;
      return B.h('div.vc-person', {
        dataset: { speak: v.id },
        className: B.speaking.set.has(v.id) ? 'vc-person speaking' : 'vc-person',
        onclick: (e) => { e.stopPropagation(); B.profiles.open(s.id, v.id, e); },
        // Right-click someone in the call you're in to turn them up or down.
        oncontextmenu: (e) => { if (!mine && B.calls.peers.has(v.id)) { e.preventDefault(); e.stopPropagation(); B.calls.volumePopup(v.id, S.shown(m) || 'Them', e.clientX, e.clientY); } },
      }, B.avatar(m?.user.displayName || '?', S.avatarOf(m), 22), B.h('span', S.shown(m) || 'Someone'),
        v.screen ? B.h('span.live-badge', 'LIVE') : null,
        v.video ? B.h('span', { title: 'Camera on' }, '📷') : null,
        v.muted ? B.h('span', { title: 'Muted' }, '🔇') : null);
    })];
  },

  async open(serverId) {
    const S = B.servers;
    S.openServer = serverId;
    S.renderSide();
    S.loadMembers(serverId).catch(() => {});
    try {
      const s = await B.api.get(`/api/servers/${serverId}`);
      S.servers.set(s.id, s);
      S.renderSide();
      B.community.rulesGate(s);
      // Land in the first text channel with something unread, or the first one.
      const texts = s.channels.filter((c) => c.type === 'text' || c.type === 'announcement');
      const pick = texts.find((c) => c.unread) || texts.find((c) => c.id === s.systemChannelId) || texts[0];
      if (pick && S.channel(S.activeChannel)?.serverId !== s.id) S.openChannel(pick.id);
    } catch (e) {
      B.toast(e.message);
    }
  },

  serverMenu(x, y, s) {
    const S = B.servers;
    const p = s.permissions;
    const mine = s.ownerId === B.store.me.id;
    B.ui.menu(x, y, [
      has(p, P.CREATE_INVITE) ? ['🔗', 'Invite people', () => S.inviteDialog(s)] : null,
      ['👥', 'Members', () => S.membersDialog(s)],
      has(p, P.MANAGE_ROLES) ? ['🗂️', 'Member list categories', () => B.memberlist.editCategories(s)] : null,
      s.tag ? (B.store.me?.tagServerId === s.id
        ? ['🏷️', 'Take off the server tag', () => B.tags.wear(null)]
        : ['🏷️', `Wear the ${s.tag.text} tag`, () => B.tags.wear(s.id)]) : null,
      ['🪪', 'Edit server profile', () => B.profiles.editServer(s)],
      ['📅', 'Events', () => B.community.eventsDialog(s)],
      s.rules ? ['📜', 'Server rules', () => B.ui.modal(`${s.name} rules`, B.h('div.rules-text.chunky', s.rules), [['Close', 'white', null]])] : null,
      ['😀', 'Server emojis', () => B.community.manageEmojis(s)],
      ['😎', 'Your emojis', () => B.cemoji.manage()],
      has(p, P.MANAGE_SERVER) ? ['✍️', 'Rules & welcome', () => B.community.rulesEditor(s)] : null,
      has(p, P.MANAGE_CHANNELS) ? ['＋', 'New channel', () => S.channelDialog(s, null)] : null,
      has(p, P.MANAGE_SERVER) || has(p, P.MANAGE_ROLES) ? ['⚙️', 'Server settings', () => S.settingsDialog(s)] : null,
      ['✓', 'Mark as read', () => B.api.post(`/api/servers/${s.id}/read`).then((x) => { S.servers.set(x.id, x); S.changed(); }).catch((e) => B.toast(e.message))],
      [s.me?.muted ? '🔔' : '🔕', s.me?.muted ? 'Unmute' : 'Mute', () => B.api.patch(`/api/servers/${s.id}/me`, { muted: !s.me?.muted }).then((x) => { S.servers.set(x.id, x); S.changed(); }).catch((e) => B.toast(e.message))],
      !mine ? ['🚪', 'Leave server', () => B.ui.confirm(`Leave ${s.name}?`, "You'll need a new invite to get back in.", 'Leave', async () => {
        try {
          await B.api.post(`/api/servers/${s.id}/leave`);
          S.servers.delete(s.id);
          if (S.openServer === s.id) { S.openServer = null; S.openChannel(null); }
          S.changed();
        } catch (e) { B.toast(e.message); }
      })] : null,
    ]);
  },

  /** Your notification setting for a channel, falling back to its parent, then the server. */
  notifyLevel(c) {
    const S = B.servers;
    if (!c) return 'all';
    if (c.notify) return c.notify;
    const parent = c.parentId && c.type === 'thread' ? S.channel(c.parentId) : null;
    if (parent?.notify) return parent.notify;
    return S.servers.get(c.serverId)?.me?.muted ? 'mentions' : 'all';
  },

  async setNotify(c, level) {
    const S = B.servers;
    try {
      await B.api.request('PUT', `/api/channels/${c.id}/notify`, { level });
      S.updateChannel(c.id, (x) => ({ ...x, notify: level }));
      S.changed();
      B.toast(level === 'all' ? 'You’ll hear about every message' : level === 'mentions' ? 'Only @mentions from now on' : level === 'none' ? 'No notifications from here' : 'Back to the server’s setting');
    } catch (e) { B.toast(e.message); }
  },

  notifyItems(c) {
    const S = B.servers;
    const cur = c.notify;
    const tick = (l) => (cur === l ? '✓ ' : '');
    return [
      ['🔔', `${tick('all')}All messages`, () => S.setNotify(c, 'all')],
      ['＠', `${tick('mentions')}Only @mentions`, () => S.setNotify(c, 'mentions')],
      ['🔕', `${tick('none')}Nothing`, () => S.setNotify(c, 'none')],
      cur ? ['↺', 'Use the server’s setting', () => S.setNotify(c, null)] : null,
    ];
  },

  channelMenu(x, y, c) {
    const S = B.servers;
    const s = S.serverOf(c);
    if (!has(s?.permissions || 0, P.MANAGE_CHANNELS)) return B.ui.menu(x, y, c.type === 'category' ? [] : S.notifyItems(c));
    B.ui.menu(x, y, [
      ...(c.type === 'category' ? [] : S.notifyItems(c)),
      ['✏️', 'Edit', () => S.editChannelDialog(c)],
      ['🗑', 'Delete', () => B.ui.confirm(`Delete ${c.name}?`, c.type === 'category' ? 'The channels in it stay, they just lose their category.' : "All its messages go with it. This can't be undone.", 'Delete', async () => {
        try {
          await B.api.del(`/api/channels/${c.id}`);
          if (S.activeChannel === c.id) S.openChannel(null);
          const s = await B.api.get(`/api/servers/${c.serverId}`);
          S.servers.set(s.id, s);
          S.changed();
        } catch (e) { B.toast(e.message); }
      })],
    ]);
  },

  // ───────────── the open channel ─────────────

  openChannel(id) {
    const S = B.servers;
    S.activeChannel = id;
    S.replyTo = null;
    S.pendingGif = null;
    S.closePicker?.();
    S.editing = null;
    B.ui.closeMenu();
    if (S.mode === 'servers') S.renderSide();
    const main = B.ui.main;
    if (!id) {
      main.replaceChildren(B.h('div.empty', B.h('div',
        B.h('img', { src: 'img/logo.png', alt: '' }),
        B.h('h2.brico', { style: { color: 'var(--text)' } }, S.openServer ? 'Pick a channel' : 'Pick a server'),
        B.h('div', S.openServer ? 'Choose one on the left' : 'Or start your own with ＋'))));
      return;
    }
    const c = S.channel(id);
    if (!c) return;
    S.head = B.h('div.chat-head');
    S.msgEl = B.h('div.messages.channel-msgs');
    S.typingEl = B.h('div.typing-line');
    S.composerEl = B.h('div.composer');
    S.stageEl = null;
    S.tiles = new Map();
    // The member list down the right, beside whatever the channel shows.
    S.memberEl = B.h('aside.member-panel');
    const body = (...kids) => B.h('div.srv-body', ...kids, S.memberEl);
    if (c.type === 'voice') {
      // Voice channels: the video stage, with the channel's own text chat beside it.
      S.stageEl = B.h('div.stage');
      const chat = B.h('div.voice-chat', S.msgEl, S.typingEl, S.composerEl);
      const saved = Number(localStorage.getItem('voiceChatWidth')) || 360;
      chat.style.width = saved + 'px';
      main.replaceChildren(S.head, body(B.h('div.voice-layout', S.stageEl, S.splitter(chat), chat)));
      S.renderStage();
    } else if (c.type === 'forum') {
      // Forums: a list of posts. Each post is its own thread.
      S.forumEl = B.h('div.forum');
      main.replaceChildren(S.head, body(S.forumEl));
      S.renderMembers();
      S.renderHead();
      B.community.renderForum();
      S.markRead(id, true);
      return;
    } else main.replaceChildren(S.head, body(B.h('div.srv-col', S.msgEl, S.typingEl, S.composerEl)));
    S.renderMembers();
    S.renderHead();
    S.renderComposer();
    S.renderTyping();
    let loading = false;
    S.msgEl.addEventListener('scroll', async () => {
      if (loading || S.msgEl.scrollTop > 60 || !S.hasMore.get(id)) return;
      loading = true;
      try { await S.loadMessages(id, true); } catch {}
      loading = false;
    });
    if (S.messages.has(id)) S.renderMessages();
    else S.msgEl.replaceChildren(B.h('div.system', 'Loading…'));
    S.loadMessages(id).then(() => S.markRead(id, true)).catch((e) => B.toast(e.message));
    if (!S.members.has(c.serverId)) S.loadMembers(c.serverId).then(() => { S.renderMessages(); S.renderMembers(); }).catch(() => {});
  },

  // ───────────── member list (right-hand side) ─────────────

  /** Wide windows remember your choice; narrow ones slide it over the chat and start with it shut. */
  narrow: () => innerWidth < 1000,
  membersShown() {
    const S = B.servers;
    return S.narrow() ? !!S.narrowMembers : localStorage.getItem('memberPanel') !== 'off';
  },
  toggleMembers() {
    const S = B.servers;
    if (S.narrow()) S.narrowMembers = !S.narrowMembers;
    else localStorage.setItem('memberPanel', S.membersShown() ? 'off' : 'on');
    S.renderMembers();
    S.renderHead();
  },
  membersButton() {
    const S = B.servers;
    return B.h('button.icon-btn' + (S.membersShown() ? '.on' : ''), { title: S.membersShown() ? 'Hide the member list' : 'Show the member list', onclick: () => S.toggleMembers() }, '👥');
  },

  /** Sections in order: whoever made the server, hoisted roles, then online and offline. */
  memberSections(s, members) {
    const S = B.servers;
    const byName = (a, b) => S.shown(a).localeCompare(S.shown(b));
    const placed = new Set();
    const sections = [];
    const owner = members.find((m) => m.user.id === s.ownerId);
    const fixed = B.memberlist.fixed(s);
    if (owner) { sections.push([fixed.owner.label, [owner], 'owner', fixed.owner.emoji]); placed.add(owner.user.id); }
    for (const r of B.memberlist.categories(s)) {
      // Like Discord: role sections only list people who are online; offline people go to the bottom.
      const inIt = members.filter((m) => m.online && !placed.has(m.user.id) && m.roleIds.includes(r.id)).sort(byName);
      if (inIt.length) { sections.push([r.name, inIt, 'role', r.listEmoji]); inIt.forEach((m) => placed.add(m.user.id)); }
    }
    const rest = members.filter((m) => !placed.has(m.user.id));
    const on = rest.filter((m) => m.online).sort(byName);
    const off = rest.filter((m) => !m.online).sort(byName);
    if (on.length) sections.push([fixed.online.label, on, 'online', fixed.online.emoji]);
    if (off.length) sections.push([fixed.offline.label, off, 'offline', fixed.offline.emoji]);
    return sections;
  },

  renderMembers() {
    const S = B.servers;
    const el = S.memberEl;
    if (!el || !el.isConnected) return;
    const c = S.channel(S.activeChannel);
    const s = c && S.serverOf(c);
    const shown = S.membersShown();
    el.classList.toggle('open', shown);
    el.classList.toggle('overlay', S.narrow());
    if (!shown || !s) return el.replaceChildren();
    const members = S.members.get(s.id);
    if (!members) return el.replaceChildren(B.h('div.system', 'Loading…'));
    const keep = el.scrollTop;
    const online = members.filter((m) => m.online).length;
    el.replaceChildren(
      B.h('div.mp-top', B.h('b', `${online} online`), B.h('span', ` · ${members.length} member${members.length === 1 ? '' : 's'}`),
        has(s.permissions, P.MANAGE_ROLES) ? B.h('button.icon-btn.flat.mp-edit', { title: 'Edit member list categories', onclick: () => B.memberlist.editCategories(s) }, '🗂️') : null,
        S.narrow() ? B.h('button.icon-btn.flat', { title: 'Close', onclick: () => S.toggleMembers() }, '✕') : null),
      ...S.memberSections(s, members).flatMap(([title, people, kind, emoji]) => [
        B.h('div.mp-head', emoji ? B.h('span.mp-emoji', B.cemoji.label(emoji, 16)) : null, kind === 'owner' ? title.toUpperCase() : `${title.toUpperCase()} — ${people.length}`),
        ...people.map((m) => {
          const av = B.avatar(m.user.displayName, S.avatarOf(m), 34);
          if (m.online) av.append(B.h('div.dot'));
          const colour = S.nameColour(s.id, m.user.id);
          const sub = B.activity.line(B.activity.of(m.user.id, m.activity))
            || (m.user.customStatus || m.user.statusEmoji ? `${m.user.statusEmoji || ''} ${m.user.customStatus || ''}`.trim() : '');
          return B.h('div.mp-row' + (m.online ? '' : '.off') + (kind === 'owner' ? '.owner' : ''), {
            onclick: (e) => B.profiles.open(s.id, m.user.id, e),
            oncontextmenu: (e) => B.memberlist.menu(e, s, m),
          }, av,
          B.h('div.mp-text',
            B.h('div.mp-name', B.h('span', { style: colour ? { color: colour } : undefined }, S.shown(m)), B.tags.pill(m.user.tag), S.roleIcon(s.id, m.user.id),
              m.user.id === s.ownerId ? B.h('span.mp-mark', { title: 'Server creator' }, S.OWNER_MARK) : null,
              m.timeoutUntil ? B.h('span', { title: 'Timed out' }, ' ⏳') : null),
            sub ? B.h('div.mp-sub', sub) : null));
        }),
      ]),
    );
    el.scrollTop = keep;
  },

  renderHead() {
    const S = B.servers;
    const c = S.channel(S.activeChannel);
    if (!c || !S.head) return;
    const thread = c.type === 'thread';
    if (c.type === 'voice') {
      const n = c.voiceMembers?.length || 0;
      S.head.replaceChildren(
        B.h('div.ch-big', '🔊'),
        B.h('div.who', B.h('div.title', c.name), B.h('div.sub', n ? `${n} in voice · ${S.serverOf(c)?.name || ''}` : `Voice channel · ${S.serverOf(c)?.name || ''}`)),
        B.h('button.icon-btn', { title: 'Pinned messages', onclick: () => S.pinsDialog(c) }, '📌'),
        S.membersButton(),
      );
      return;
    }
    S.head.replaceChildren(
      B.h('div.ch-big', thread ? '🧵' : c.type === 'announcement' ? '📣' : c.type === 'forum' ? '💬' : '#'),
      B.h('div.who', B.h('div.title', c.name), B.h('div.sub', c.topic || (thread ? 'Thread' : S.serverOf(c)?.name || ''))),
      thread ? B.h('button.icon-btn', { title: 'Back to channel', onclick: () => S.openChannel(c.parentId) }, '↩') : B.h('button.icon-btn', { title: 'Threads', onclick: () => S.threadsDialog(c) }, '🧵'),
      B.ai.catchUpButton('s', c.id, '#' + c.name),
      B.h('button.icon-btn', { title: 'Search', onclick: () => B.community.searchDialog(S.serverOf(c)) }, '🔍'),
      B.h('button.icon-btn', { title: 'Pinned messages', onclick: () => S.pinsDialog(c) }, '📌'),
      S.membersButton(),
    );
  },

  /**
   * Drag handle between the video stage and the voice chat. Drag to resize; double-click to reset.
   * The width is remembered.
   */
  splitter(chat) {
    const bar = B.h('div.vsplit', { title: 'Drag to resize the chat · double-click to reset' });
    const clamp = (w) => {
      const total = chat.parentElement?.clientWidth || window.innerWidth;
      return Math.round(Math.max(260, Math.min(w, total - 320)));
    };
    bar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
      const startX = e.clientX;
      const startW = chat.getBoundingClientRect().width;
      const move = (ev) => { chat.style.width = clamp(startW + (startX - ev.clientX)) + 'px'; };
      const up = () => {
        bar.classList.remove('dragging');
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
        localStorage.setItem('voiceChatWidth', String(parseInt(chat.style.width, 10)));
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
    bar.addEventListener('dblclick', () => {
      chat.style.width = '360px';
      localStorage.removeItem('voiceChatWidth');
    });
    return bar;
  },

  /** From the voice panel: open the server and the voice channel you're in. */
  showVoice(channelId) {
    const S = B.servers;
    const c = S.channel(channelId);
    if (!c) return;
    if (S.mode !== 'servers') S.setMode('servers');
    S.openServer = c.serverId;
    S.openChannel(channelId);
  },

  /**
   * The voice stage: a tile per person (camera or avatar) and one per screen share.
   * Click a tile to make it big. Tiles are kept between redraws so video never flickers.
   */
  renderStage() {
    const S = B.servers;
    // Popped out: the voice channel you're in draws in its own window (see popout.js), and the
    // main window shows a note in its place.
    if (S.pop) {
      if (B.calls.state?.voice !== S.pop.channelId) B.popout.close();
      else S.drawStage(S.pop.el, S.channel(S.pop.channelId));
    }
    const c = S.channel(S.activeChannel);
    if (!S.stageEl || !c || c.type !== 'voice') return;
    if (S.pop?.channelId === c.id) return B.popout.placeholder(S.stageEl);
    S.drawStage(S.stageEl, c);
  },

  drawStage(el, c) {
    const S = B.servers;
    if (!el || !c) return;
    const tiles = (el._tiles ||= new Map());
    const s = S.serverOf(c);
    const st = B.calls.state;
    const inHere = st?.voice === c.id;
    const flags = new Map((c.voiceMembers || []).map((v) => [v.id, v]));
    const outer = el;
    el = B.together.parts(outer, c); // an activity (video, game) sits above everything else

    if (!inHere) {
      const here = (c.voiceMembers || []).map((v) => S.member(c.serverId, v.id)).filter(Boolean);
      tiles.clear();
      fill(el, B.h('div.stage-empty',
        B.h('div.ch-big', '🔊'),
        B.h('h2.brico', c.name),
        B.h('div', here.length ? here.map((m) => S.shown(m)).join(', ') + (here.length === 1 ? ' is in here' : ' are in here') : 'Nobody’s in here yet.'),
        B.h('div.stage-faces', here.map((m) => B.avatar(m.user.displayName, m.user.avatar, 56))),
        has(c.permissions, P.CONNECT) ? B.h('button.btn', { onclick: () => B.calls.joinVoice(c, `${c.name} · ${s?.name || ''}`) }, 'Join voice') : B.h('div.system', "You can't join this one."),
      ));
      return;
    }

    const me = B.store.me;
    const myFlags = { muted: st.muted, video: !!B.calls.camStream, screen: !!B.calls.screenStream };
    const entries = [];
    if (B.calls.screenStream) entries.push({ key: 'me-screen', name: 'Your screen', screen: true, stream: B.calls.screenStream, mine: true });
    for (const person of st.participants.values()) {
      const p = B.calls.peers.get(person.id);
      const f = flags.get(person.id) || {};
      if (f.screen && p) entries.push({ key: `s${person.id}`, name: `${S.shown(S.member(c.serverId, person.id)) || person.displayName}'s screen`, screen: true, stream: p.screen });
    }
    const audience = [];
    const myStage = flags.get(me.id) || {};
    if (!c.stage || myStage.speaker) entries.push({ key: 'me', name: S.shown(S.member(c.serverId, me.id)) || me.displayName, user: me, stream: B.calls.camStream, video: myFlags.video, muted: myFlags.muted, mine: true });
    else audience.push({ user: me, name: S.shown(S.member(c.serverId, me.id)) || me.displayName, hand: !!myStage.hand, mine: true });
    for (const person of st.participants.values()) {
      const p = B.calls.peers.get(person.id);
      const f = flags.get(person.id) || {};
      const nm = S.shown(S.member(c.serverId, person.id)) || person.displayName;
      // Stage: speakers on stage, everyone else in the audience.
      if (c.stage && !f.speaker) { audience.push({ user: person, name: nm, hand: !!f.hand }); continue; }
      entries.push({ key: `u${person.id}`, name: nm, user: person, stream: p?.cam, video: !!f.video, muted: !!f.muted });
    }
    if (S.focus && !entries.some((e) => e.key === S.focus)) S.focus = null;
    // Someone goes live and nothing's focused: show their screen big, like Discord.
    if (!S.focus) S.focus = entries.find((e) => e.screen && !e.mine)?.key || null;

    const tile = (e) => {
      let t = tiles.get(e.key);
      if (!t) {
        const v = B.h('video', { autoplay: true, playsInline: true, muted: true });
        t = { el: B.h('div.vtile', { onclick: () => { S.focus = S.focus === e.key ? null : e.key; S.renderStage(); }, ondblclick: () => t.el.requestFullscreen?.().catch(() => {}) }), v, face: null, label: B.h('div.vlabel') };
        tiles.set(e.key, t);
      }
      const showVideo = e.screen || (e.video && e.stream?.getVideoTracks().length);
      t.el.className = 'vtile' + (e.screen ? ' screen' : '') + (S.focus === e.key ? ' focused' : '') + (e.mine && !e.screen ? ' mine' : '') + (e.mine && B.devices.facing === 'environment' ? ' rear' : '');
      if (!e.screen && e.user) t.el.dataset.speak = e.user.id; else delete t.el.dataset.speak;
      t.el.oncontextmenu = !e.screen && e.user ? (ev) => {
        ev.preventDefault();
        if (c.stage && B.vx.isMod(c)) return B.ui.menu(ev.clientX, ev.clientY, [
          !e.mine ? ['🔊', 'Volume…', () => B.calls.volumePopup(e.user.id, e.name, ev.clientX, ev.clientY)] : null,
          ['⬇️', 'Move to audience', () => B.vx.speaker(e.user.id, false)],
        ]);
        if (!e.mine) B.calls.volumePopup(e.user.id, e.name, ev.clientX, ev.clientY);
      } : null;
      if (showVideo) {
        if (t.v.srcObject !== e.stream) t.v.srcObject = e.stream;
        if (t.v.paused) t.v.play().catch(() => {});
      }
      const face = showVideo ? t.v : (t.face ||= B.h('div.vface', B.avatar(e.user?.displayName || '?', e.user?.avatar, 72)));
      fill(t.label, e.screen ? B.h('span.live-badge', 'LIVE') : null, B.h('span', e.name), e.muted ? B.h('span', ' 🔇') : null);
      const full = B.h('button.vfull', { title: 'Full screen', onclick: (ev) => { ev.stopPropagation(); t.el.requestFullscreen?.().catch(() => {}); } }, '⛶');
      t.el.replaceChildren(face, t.label, full);
      return t.el;
    };
    for (const key of [...tiles.keys()]) if (!entries.some((e) => e.key === key)) tiles.delete(key);

    // Theatre mode: just the stream big, everyone as little faces underneath.
    const screens = entries.filter((e) => e.screen);
    if (!screens.length) S.theatre = false;
    const shown = S.theatre ? screens : entries;
    if (S.theatre && !screens.some((e) => e.key === S.focus)) S.focus = screens.find((e) => !e.mine)?.key || screens[0].key;
    const focused = shown.find((e) => e.key === S.focus);
    const rest = shown.filter((e) => e !== focused);
    const cols = rest.length <= 1 ? 1 : rest.length <= 4 ? 2 : 3;
    const stageBits = c.stage ? B.h('div.stage-audience',
      B.h('div.cat', `AUDIENCE — ${audience.length}`),
      B.h('div.theatre-faces', audience.map((a) => B.h('div.tface', {
        dataset: { speak: a.user.id }, title: a.name + (a.hand ? ' ✋ wants to speak' : ''),
        oncontextmenu: (ev) => {
          ev.preventDefault();
          if (B.vx.isMod(c) && !a.mine) B.ui.menu(ev.clientX, ev.clientY, [['🎙', 'Invite to speak', () => B.vx.speaker(a.user.id, true)], ['🔊', 'Volume…', () => B.calls.volumePopup(a.user.id, a.name, ev.clientX, ev.clientY)]]);
        },
      }, B.avatar(a.user.displayName || a.name, a.user.avatar, 40), a.hand ? B.h('span.hand', '✋') : null)))) : null;
    const stageBtns = c.stage ? (myStage.speaker
      ? B.h('button.vc-btn', { onclick: () => B.vx.speaker(me.id, false) }, B.h('span', '⬇️'), B.h('span', 'Leave the stage'))
      : B.h('button.vc-btn' + (myStage.hand ? '.active' : ''), { onclick: () => B.vx.hand(!myStage.hand) }, B.h('span', '✋'), B.h('span', myStage.hand ? 'Lower hand' : 'Raise hand'))) : null;
    const hands = c.stage && B.vx.isMod(c) ? audience.filter((a) => a.hand) : [];
    const faces = S.theatre ? B.h('div.theatre-faces', entries.filter((e) => !e.screen).map((e) => B.h('div.tface', {
      dataset: { speak: e.user?.id }, title: e.name,
      oncontextmenu: !e.mine && e.user ? (ev) => { ev.preventDefault(); B.calls.volumePopup(e.user.id, e.name, ev.clientX, ev.clientY); } : null,
    }, B.avatar(e.user?.displayName || '?', e.user?.avatar, 40)))) : null;
    const theatreBtn = screens.length ? B.h('button.vc-btn' + (S.theatre ? '.active' : ''), {
      title: S.theatre ? 'Leave theatre mode' : 'Theatre mode: just the stream',
      onclick: () => { S.theatre = !S.theatre; S.renderStage(); },
    }, B.h('span', '🎭'), B.h('span', S.theatre ? 'Exit theatre' : 'Theatre')) : null;
    const popBtn = B.popout.available() ? B.h('button.vc-btn', {
      title: S.pop ? 'Put the videos back in the main window' : 'Pop the videos out into their own window',
      onclick: () => (S.pop ? B.popout.close() : B.popout.open(c)),
    }, B.h('span', S.pop ? '↙️' : '↗️'), B.h('span', S.pop ? 'Pop in' : 'Pop out')) : null;
    const controls = B.h('div.stage-controls', B.voiceButtons(false), B.together.button(c), theatreBtn, popBtn, stageBtns,
      hands.length ? B.h('button.vc-btn.active', { onclick: () => hands.forEach((a) => B.vx.speaker(a.user.id, true)) }, B.h('span', '✋'), B.h('span', `Invite ${hands.length} to speak`)) : null,
      B.calls.screenStream && B.calls.screenQuality ? B.h('span.stage-q', `${B.calls.screenQuality.res === 'source' ? 'Source' : B.calls.screenQuality.res + 'p'} · ${B.calls.screenQuality.fps} fps`) : null);
    fill(el,
      focused ? B.h('div.stage-focus', tile(focused)) : null,
      rest.length ? B.h('div.stage-grid' + (focused ? '.strip' : ''), { style: focused ? undefined : { gridTemplateColumns: `repeat(${cols}, 1fr)` } }, rest.map(tile)) : null,
      faces,
      stageBits,
      controls,
    );
    B.speaking.paint();
  },

  renderTyping() {
    const S = B.servers;
    if (!S.typingEl) return;
    const c = S.channel(S.activeChannel);
    const ids = [...(S.typing.get(S.activeChannel)?.keys() || [])].filter((u) => u !== B.store.me.id);
    const names = ids.map((u) => S.shown(S.member(c?.serverId, u)));
    S.typingEl.textContent = !names.length ? '' : names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : 'Loads of people are typing…';
  },

  renderMessages(keepPosition = false) {
    const S = B.servers;
    const el = S.msgEl;
    const c = S.channel(S.activeChannel);
    if (!el || !c) return;
    const s = S.serverOf(c);
    const list = S.messages.get(c.id) || [];
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    const prevHeight = el.scrollHeight;
    const byId = new Map(list.map((m) => [m.id, m]));
    const out = [];
    if (!S.hasMore.get(c.id) && list.length) out.push(B.h('div.system', c.type === 'thread' ? 'Start of the thread' : `This is the very start of #${c.name}.`));
    if (!list.length) out.push(B.h('div.system', `This is the very start of ${c.type === 'thread' ? 'the thread' : '#' + c.name}. Say something cheeky.`));
    let prev = null;
    for (const m of list) {
      if (!prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString()) out.push(B.h('div.day', B.dayLabel(m.createdAt)));
      const grouped = prev && prev.kind === 'default' && m.kind === 'default' && prev.author?.id === m.author?.id && m.createdAt - prev.createdAt < 7 * 60_000 && !m.replyTo && new Date(prev.createdAt).toDateString() === new Date(m.createdAt).toDateString();
      out.push(S.messageRow(s, c, m, grouped, byId));
      prev = m;
    }
    el.replaceChildren(...out);
    if (keepPosition) el.scrollTop = el.scrollHeight - prevHeight;
    else if (atBottom || !el.dataset.seen) { el.scrollTop = el.scrollHeight; el.dataset.seen = '1'; }
  },

  rich(body, s) {
    const S = B.servers;
    const me = B.store.me.id;
    const myRoles = s.me?.roleIds || [];
    const out = [];
    const re = /<@(\d+)>|<@&(\d+)>|<#(\d+)>|@everyone|@here|(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])|<(a?):([A-Za-z0-9_]{2,32}):(\d{1,12})>/g;
    const big = B.cemoji.onlyEmojis(body);
    let last = 0;
    for (const m of body.matchAll(re)) {
      if (m.index > last) out.push(body.slice(last, m.index));
      if (m[4]) out.push(B.h('a', { href: m[4], target: '_blank', rel: 'noreferrer' }, m[4]));
      else if (m[7]) {
        const e = B.cemoji.byId.get(Number(m[7]));
        out.push(e ? B.cemoji.img(e, big ? 48 : 22) : `:${m[6]}:`);
      } else {
        let label;
        let mine = false;
        if (m[1]) { const id = Number(m[1]); label = '@' + S.shown(S.member(s.id, id)); mine = id === me; }
        else if (m[2]) { const id = Number(m[2]); label = '@' + (s.roles.find((r) => r.id === id)?.name || 'role'); mine = myRoles.includes(id); }
        else if (m[3]) { const ch = s.channels.find((x) => x.id === Number(m[3])); label = '#' + (ch?.name || 'channel'); }
        else { label = m[0]; mine = true; }
        out.push(B.h('span.ping' + (mine ? '.me' : ''), {
          onclick: m[3] ? () => S.openChannel(Number(m[3])) : undefined,
        }, label));
      }
      last = m.index + m[0].length;
    }
    if (last < body.length) out.push(body.slice(last));
    return out;
  },

  messageRow(s, c, m, grouped, byId) {
    const S = B.servers;
    if (m.kind === 'event') {
      return B.h('div.system', { style: { cursor: 'pointer' }, onclick: () => B.community.eventsDialog(s) }, m.body, ' · ', B.h('u', 'see events'));
    }
    if (m.kind !== 'default' && m.kind !== 'poll') {
      const who = S.shown(m.author);
      const line = m.kind === 'join' ? `👋 ${who} just landed. Say hi!` : m.kind === 'pin' ? `📌 ${who} pinned a message.` : m.kind === 'thread_created' ? `🧵 ${who} started a thread: ${m.meta?.name || ''}` : m.body;
      return B.h('div.system', {
        style: m.kind === 'thread_created' && m.meta?.threadId ? { cursor: 'pointer' } : undefined,
        onclick: m.kind === 'thread_created' && m.meta?.threadId ? () => S.openThread(m.meta.threadId) : undefined,
      }, line);
    }
    const me = B.store.me.id;
    const pingsMe = m.mentionsEveryone || m.body.includes(`<@${me}>`);
    const colour = m.author ? S.nameColour(s.id, m.author.id) : null;
    const quoted = m.replyTo ? byId.get(m.replyTo) : null;
    const row = B.h('div.srv-msg' + (grouped ? '.grouped' : '') + (pingsMe && m.author?.id !== me ? '.pinged' : '') + (m.pending ? '.pending' : '') + (m.failed ? '.failed' : ''), {
      oncontextmenu: (e) => { e.preventDefault(); S.messageMenu(e.clientX, e.clientY, s, c, m); },
      // Double-click to like, same as in chats.
      ondblclick: (e) => {
        if (m.pending || m.failed || e.target.closest('button, a, input, img.media-img, .clickable')) return;
        window.getSelection()?.removeAllRanges();
        const liked = m.reactions.find((r) => r.emoji === '❤️')?.userIds.includes(B.store.me.id);
        S.react(m, '❤️').catch((err) => B.toast(err.message));
        if (!liked) S.heartBurst(e);
      },
    },
    B.h('div.gutter', grouped ? B.h('span.hover-time', B.clock(m.createdAt)) : B.h('span.clickable', {
      title: 'View profile', onclick: (e) => m.author?.id && B.profiles.open(s.id, m.author.id, e),
    }, B.flair.decorate(B.avatar(m.author?.displayName || '?', m.author?.avatar, 38), m.author?.decoration))),
    B.h('div.body',
      m.replyTo ? B.h('div.reply-line', '↪ ', quoted ? B.h('b', S.shown(quoted.author)) : null, quoted ? ' ' + S.plain(quoted.body, s.id).slice(0, 120) : 'an older message') : null,
      grouped ? null : B.h('div.who',
        B.h('span.author.clickable', { onclick: (e) => m.author?.id && B.profiles.open(s.id, m.author.id, e) }, B.flair.name(S.shown(m.author) || 'Deleted account', m.author?.nameStyle, colour)),
        m.author?.bot ? B.h('span.bot-tag', 'BOT') : null,
        m.author?.id ? B.tags.pill(B.tags.of(m.author.id, m.author.tag)) : null,
        m.author?.id ? S.roleIcon(s.id, m.author.id) : null,
        m.author?.id === s.ownerId ? B.h('span', { title: 'Server creator' }, ' ' + B.servers.OWNER_MARK) : null,
        B.h('span.time', B.clock(m.createdAt))),
      m.poll ? B.community.renderPoll(m) : m.body ? B.h('div.text', S.rich(m.body, s), m.editedAt ? B.h('span.edited', ' (edited)') : null) : null,
      m.body ? B.ai.under('s', m.id) : null,
      (m.attachments || []).map((a) => (a.mime.startsWith('audio/')
        ? [B.h('div.srv-voice', '🎤', B.h('audio', { controls: true, preload: 'metadata', src: B.api.mediaUrl(a.id) })), B.ai.transcriptBit(a.id)]
        : m.meta?.sticker
        ? B.h('img.sticker-img', { src: B.api.mediaUrl(a.id), alt: 'Sticker' })
        : a.mime.startsWith('image/')
        ? B.h('img.media-img', { src: B.api.mediaUrl(a.id), alt: a.filename, onclick: () => B.ui.lightbox(B.api.mediaUrl(a.id)) })
        : B.h('a.file', { href: B.api.mediaUrl(a.id), target: '_blank' }, B.h('span.ico', '📎'), a.filename || 'file'))),
      m.reactions?.length ? B.h('div.srv-reactions', m.reactions.map((r) => B.h('button.reaction' + (r.userIds.includes(me) ? '.me' : '') + (r.superIds?.length ? '.super' : ''), {
        dataset: { mid: m.id, emoji: r.emoji },
        onclick: (e) => S.react(m, r.emoji, e.shiftKey).catch((err) => B.toast(err.message)),
        oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); B.reactors.channel(s.id, m, r.emoji); },
        title: r.userIds.map((id) => (id === me ? 'You' : S.shown(S.member(s.id, id)))).slice(0, 10).join(', ') + (r.userIds.length > 10 ? ` and ${r.userIds.length - 10} more` : '') + ' (right-click to see everyone)',
      }, B.cemoji.label(r.emoji, 18), ` ${r.userIds.length}`))) : null,
      m.failed ? B.h('div.fail-line', "Didn't send. ",
        B.h('a', { href: '#', onclick: (e) => { e.preventDefault(); m.failed = false; m.pending = true; S.renderMessages(); S.deliver(m); } }, 'Try again'), ' · ',
        B.h('a', { href: '#', onclick: (e) => { e.preventDefault(); S.messages.set(c.id, (S.messages.get(c.id) || []).filter((x) => x !== m)); S.renderMessages(); } }, 'Delete')) : null),
    m.pending || m.failed ? null : B.h('div.hover-bar.srv-bar',
      B.h('button', { title: 'React', onclick: (e) => B.ui.emojiPopup(e.clientX - 380, e.clientY, (em) => S.react(m, em).catch((err) => B.toast(err.message)), { custom: true }) }, '😀'),
      B.h('button', { title: 'Super reaction (it bursts!)', onclick: (e) => B.ui.emojiPopup(e.clientX - 380, e.clientY, (em) => S.react(m, em, true).catch((err) => B.toast(err.message)), { custom: true }) }, '✨'),
      has(c.permissions, P.SEND_MESSAGES) ? B.h('button', { title: 'Reply', onclick: () => S.reply(m) }, '↩') : null,
      B.h('button', { title: 'More', onclick: (e) => S.messageMenu(e.clientX - 200, e.clientY, s, c, m) }, '⋯')));
    return row;
  },

  messageMenu(x, y, s, c, m) {
    const S = B.servers;
    if (m.pending || m.failed) return;
    const me = B.store.me.id;
    const mine = m.author?.id === me;
    const p = c.permissions;
    const recent = JSON.parse(localStorage.getItem('recentReactions') || '[]');
    const quick = [...new Set([...recent.filter((e) => !B.cemoji.parse(e) || B.cemoji.byId.has(B.cemoji.parse(e).id)), '👍', '😂', '❤️', '🔥', '😮', '😢'])].slice(0, 6);
    const header = B.h('div.quick', quick.map((e) => B.h('button', { title: B.cemoji.plain(e), onclick: () => { B.ui.closeMenu(); S.react(m, e).catch((err) => B.toast(err.message)); } }, B.cemoji.label(e, 22))),
      B.h('button', { title: 'More emojis', onclick: () => { B.ui.closeMenu(); B.ui.emojiPopup(x, y, (e) => S.react(m, e).catch((err) => B.toast(err.message)), { custom: true }); } }, '➕'));
    B.ui.menu(x, y, [
      has(p, P.SEND_MESSAGES) ? ['↩', 'Reply', () => S.reply(m)] : null,
      m.body ? ['📋', 'Copy text', () => navigator.clipboard.writeText(S.plain(m.body, s.id))] : null,
      m.body && B.ai.features().translate ? ['🌐', B.ai.translations.get('s' + m.id)?.open ? 'Hide translation' : 'Translate', () => B.ai.translate('s', m)] : null,
      m.reactions?.length ? ['😀', 'View reactions', () => B.reactors.channel(s.id, m)] : null,
      c.type !== 'thread' && has(p, P.CREATE_THREADS) ? ['🧵', 'Start a thread', async () => {
        try {
          const t = await B.api.post(`/api/channels/${c.id}/threads`, { messageId: m.id, name: S.plain(m.body, s.id).slice(0, 40) });
          S.threads.set(t.id, t);
          S.openChannel(t.id);
        } catch (e) { B.toast(e.message); }
      }] : null,
      mine ? ['✏️', 'Edit', () => S.edit(m)] : null,
      has(p, P.MANAGE_MESSAGES) ? ['📌', m.pinned ? 'Unpin' : 'Pin', () => (m.pinned ? B.api.del(`/api/channel-messages/${m.id}/pin`) : B.api.request('PUT', `/api/channel-messages/${m.id}/pin`, {})).catch((e) => B.toast(e.message))] : null,
      mine || has(p, P.MANAGE_MESSAGES) ? ['🗑', 'Delete', () => B.ui.confirm('Delete this message?', "It goes for everyone. This can't be undone.", 'Delete', async () => {
        try {
          await B.api.del(`/api/channel-messages/${m.id}`);
          S.messages.set(c.id, (S.messages.get(c.id) || []).filter((x) => x.id !== m.id));
          S.renderMessages();
        } catch (e) { B.toast(e.message); }
      })] : null,
    ], { header });
  },

  async openThread(id) {
    const S = B.servers;
    if (!S.threads.has(id)) {
      const c = S.channel(S.activeChannel);
      if (c) await B.api.get(`/api/channels/${c.id}/threads`).then((l) => l.forEach((t) => S.threads.set(t.id, t))).catch(() => {});
      if (!S.threads.has(id) && c) await B.api.get(`/api/channels/${c.id}/threads?archived=true`).then((l) => l.forEach((t) => S.threads.set(t.id, t))).catch(() => {});
    }
    if (S.threads.has(id)) S.openChannel(id);
    else B.toast("That thread's gone");
  },

  // ───────────── composer ─────────────

  renderComposer({ keepText = false } = {}) {
    const S = B.servers;
    const el = S.composerEl;
    const kept = keepText ? el?.querySelector('textarea')?.value : null;
    const c = S.channel(S.activeChannel);
    if (!el || !c) return;
    const s = S.serverOf(c);
    if (!has(c.permissions, P.SEND_MESSAGES)) {
      const timedOut = (s?.me?.timeoutUntil || 0) > Date.now();
      el.replaceChildren(B.h('div.banner.chunky', B.h('span', '🔒'), B.h('div.what',
        timedOut ? "You're in timeout. You can read but not post for now." : c.type === 'thread' && c.locked ? 'This thread is locked.' : "You can't send messages in this channel.")));
      return;
    }
    const box = B.h('textarea', { rows: 1, placeholder: c.type === 'thread' ? 'Reply in thread…' : `Message #${c.name}` });
    const suggest = B.h('div.suggest');
    const banner = S.editing
      ? B.h('div.banner.chunky', B.h('span', '✏️'), B.h('div.what', B.h('b', 'Editing message')), B.h('button.icon-btn.flat', { onclick: () => { S.editing = null; S.renderComposer(); } }, '✕'))
      : S.replyTo
        ? B.h('div.banner.chunky', B.h('span', '↩'), B.h('div.what', B.h('b', `Replying to ${S.shown(S.replyTo.author)}`), B.h('span', S.plain(S.replyTo.body, c.serverId))), B.h('button.icon-btn.flat', { onclick: () => { S.replyTo = null; S.renderComposer(); } }, '✕'))
        : null;
    if (S.editing) box.value = S.plain(S.editing.body, c.serverId);
    else if (kept) box.value = kept;
    const gifBit = S.pendingGif && !S.editing
      ? B.h('div.pending-gif', B.h('img', { src: S.pendingGif.preview || S.pendingGif.url, alt: 'GIF' }),
        B.h('button.icon-btn', { title: 'Remove GIF', onclick: () => { S.pendingGif = null; S.renderComposer({ keepText: true }); } }, '✕'))
      : null;
    if (gifBit) box.placeholder = 'Add a message, or just send it…';
    const send = async () => {
      const text = box.value;
      if (S.pendingGif && !S.editing) {
        const gif = S.pendingGif;
        const reply = S.replyTo?.id;
        S.pendingGif = null;
        S.replyTo = null;
        box.value = '';
        S.renderComposer();
        S.sendGif(c.id, gif, text, reply);
        return;
      }
      if (!text.trim()) return;
      box.value = '';
      suggest.replaceChildren();
      autosize();
      if (S.editing) {
        const m = S.editing;
        S.editing = null;
        S.renderComposer();
        try {
          const u = await B.api.patch(`/api/channel-messages/${m.id}`, { body: B.cemoji.expand(S.withMentions(c.serverId, text.trim()), c.serverId) });
          S.put(c.id, [u]);
          S.renderMessages();
        } catch (e) { B.toast(e.message); }
        return;
      }
      const reply = S.replyTo?.id;
      if (S.replyTo) { S.replyTo = null; S.renderComposer(); }
      S.send(c.id, text, reply);
      setTimeout(() => B.$('.composer textarea')?.focus(), 0);
    };
    const autosize = () => { box.style.height = 'auto'; box.style.height = Math.min(180, box.scrollHeight) + 'px'; };
    const updateSuggest = () => {
      const upto = box.value.slice(0, box.selectionEnd);
      const q = /(^|\s)@([A-Za-z0-9_.]{0,24})$/.exec(upto)?.[2];
      const people = q === undefined ? [] : (S.members.get(c.serverId) || [])
        .filter((m) => m.user.id !== B.store.me.id && (m.user.username.toLowerCase().startsWith(q.toLowerCase()) || S.shown(m).toLowerCase().startsWith(q.toLowerCase()))).slice(0, 6);
      suggest.replaceChildren(...people.map((m) => B.h('button.chip', {
        onclick: () => {
          const start = box.selectionEnd - q.length;
          box.value = box.value.slice(0, start) + m.user.username + ' ' + box.value.slice(box.selectionEnd);
          box.focus();
          suggest.replaceChildren();
        },
      }, S.shown(m), B.h('span', { style: { color: 'var(--muted)' } }, ' @' + m.user.username))));
    };
    box.addEventListener('input', () => {
      autosize();
      updateSuggest();
      if (box.value && !S.editing && Date.now() - S.lastTyping > 5000) {
        S.lastTyping = Date.now();
        B.realtime.send({ type: 'channel.typing', channelId: c.id });
      }
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
      if (e.key === 'Escape' && (S.editing || S.replyTo || S.pendingGif)) { S.editing = null; S.replyTo = null; S.pendingGif = null; S.renderComposer({ keepText: true }); }
      if (e.key === 'ArrowUp' && !box.value) {
        const last = [...(S.messages.get(c.id) || [])].reverse().find((m) => m.author?.id === B.store.me.id && !m.pending && !m.failed);
        if (last) { e.preventDefault(); S.edit(last); }
      }
    });
    const gifsOn = B.store.serverInfo?.gifs !== false;
    if (s && !s.rulesAccepted) {
      el.replaceChildren(B.h('div.banner.chunky', B.h('span', '📜'), B.h('div.what', B.h('b', 'Accept the rules to join in'), B.h('span', 'You can read everything, but posting needs a yes first.')),
        B.h('button.btn', { onclick: () => B.community.rulesGate(s) }, 'Read rules')));
      return;
    }
    const pollBtn = !S.editing && c.type !== 'thread' ? B.h('button.icon-btn.picker-btn', { title: 'Make a poll', onclick: () => B.community.pollDialog(c) }, '📊') : null;
    const target = { channelId: c.id, name: '#' + c.name };
    const schedBtn = !S.editing ? B.sched.button(target, () => box.value, () => { box.value = ''; autosize(); }) : null;
    fill(el, B.sched.banner(target), banner, gifBit, suggest, B.h('div.row-in', pollBtn, schedBtn,
      B.h('button.icon-btn.picker-btn', { title: 'Emoji', onclick: (e) => S.togglePicker(e.currentTarget, 'emoji') }, '😀'),
      !S.editing && has(c.permissions, P.ATTACH_FILES) ? B.h('button.icon-btn.picker-btn.mic-btn' + (B.community.recording ? '.rec' : ''), {
        title: B.community.recording ? 'Stop and send' : 'Record a voice message',
        onclick: () => B.community.toggleRecording(c),
      }, B.community.recording ? '⏺' : '🎤') : null,
      gifsOn && !S.editing ? B.h('button.icon-btn.picker-btn.gif-btn', { title: 'GIF', onclick: (e) => S.togglePicker(e.currentTarget, 'gifs') }, 'GIF') : null,
      box, B.h('button.btn.send', { onclick: send }, S.editing ? 'Save' : 'Send')));
    setTimeout(() => { box.focus(); autosize(); }, 0);
  },

  /** A little heart that pops where you double-clicked. */
  heartBurst(e) {
    const h = B.h('div.heart-pop', { style: { left: e.clientX + 'px', top: e.clientY + 'px' } }, '❤️');
    document.body.append(h);
    setTimeout(() => h.remove(), 800);
  },

  // ───────────── emoji & GIF picker ─────────────

  togglePicker(anchor, tab = 'emoji') {
    const S = B.servers;
    if (S.pickerEl) { const same = S.pickerTab === tab; S.closePicker(); if (same) return; }
    const r = anchor.getBoundingClientRect();
    const pop = B.h('div.popover.chunky.picker', { style: { left: Math.max(8, Math.min(r.left, window.innerWidth - 400)) + 'px', bottom: window.innerHeight - r.top + 10 + 'px' } });
    S.pickerEl = pop;
    document.body.append(pop);
    setTimeout(() => document.addEventListener('mousedown', S.pickerOutside), 0);
    S.showPickerTab(tab);
  },

  pickerOutside(e) {
    const S = B.servers;
    if (S.pickerEl && !S.pickerEl.contains(e.target) && !e.target.closest('.picker-btn')) S.closePicker();
  },

  closePicker() {
    const S = B.servers;
    S.pickerEl?.remove();
    S.pickerEl = null;
    document.removeEventListener('mousedown', S.pickerOutside);
  },

  showPickerTab(tab) {
    const S = B.servers;
    const pop = S.pickerEl;
    if (!pop) return;
    S.pickerTab = tab;
    const gifsOn = B.store.serverInfo?.gifs !== false;
    const tabs = B.h('div.tabs', B.h('button.chip' + (tab === 'emoji' ? '.on' : ''), { onclick: () => S.showPickerTab('emoji') }, '😀 Emoji'),
      gifsOn ? B.h('button.chip' + (tab === 'gifs' ? '.on' : ''), { onclick: () => S.showPickerTab('gifs') }, 'GIF') : null,
      B.h('button.chip' + (tab === 'stickers' ? '.on' : ''), { onclick: () => S.showPickerTab('stickers') }, '✨ Stickers'));
    const search = B.h('input.field', { placeholder: tab === 'gifs' ? 'Search GIFs' : 'Search emoji', style: { marginBottom: '8px' } });
    const grid = B.h('div.grid.' + tab);
    fill(pop, tabs, search, grid);
    const box = () => S.composerEl?.querySelector('textarea');
    if (tab === 'stickers') {
      search.remove();
      const st = B.store.stickers || [];
      const c = S.channel(S.activeChannel);
      if (!st.length) grid.replaceChildren(B.h('div.cat', 'No stickers yet. Make some in the Bants phone app.'));
      else grid.replaceChildren(...st.map((x) => B.h('img', { src: B.api.mediaUrl(x.media), alt: 'Sticker', loading: 'lazy', onclick: async () => {
        S.closePicker();
        try {
          const m = await B.api.post(`/api/channels/${c.id}/sticker`, { media: x.media, replyTo: S.replyTo?.id });
          if (S.replyTo) { S.replyTo = null; S.renderComposer(); }
          S.put(c.id, [m]);
          S.renderMessages();
        } catch (e) { B.toast(e.message); }
      } })));
      grid.className = 'grid stickers';
    } else if (tab === 'emoji') {
      const draw = () => B.composer.emojiGrid(grid, search.value.trim().toLowerCase(), (e) => {
        const t = box();
        if (!t) return;
        // Your own emojis go in as :name: and become the real thing when you send.
        const ce = B.cemoji.parse(e);
        const ins = ce ? `:${ce.name}: ` : e;
        const at = t.selectionStart ?? t.value.length;
        t.value = t.value.slice(0, at) + ins + t.value.slice(t.selectionEnd ?? at);
        t.selectionStart = t.selectionEnd = at + ins.length;
        t.dispatchEvent(new Event('input'));
        t.focus();
      }, { custom: true });
      search.oninput = draw;
      draw();
    } else {
      let timer;
      const load = async () => {
        grid.replaceChildren(B.h('div.cat', 'Loading…'));
        try {
          const r = await B.api.get('/api/gifs?q=' + encodeURIComponent(search.value.trim()));
          grid.replaceChildren(...r.gifs.map((g) => B.h('img', { src: g.preview, alt: 'GIF', loading: 'lazy', onclick: () => {
            S.pendingGif = g;
            S.closePicker();
            S.renderComposer({ keepText: true });
          } })));
          if (!r.gifs.length) grid.replaceChildren(B.h('div.cat', 'No GIFs found'));
        } catch (e) {
          grid.replaceChildren(B.h('div.cat', e.message));
        }
      };
      search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 350); };
      load();
    }
    setTimeout(() => search.focus(), 0);
  },

  async sendGif(channelId, gif, text, replyTo) {
    const S = B.servers;
    const c = S.channel(channelId);
    const body = B.cemoji.expand(S.withMentions(c.serverId, (text || '').trim()), c.serverId);
    try {
      const m = await B.api.post(`/api/channels/${channelId}/gif`, { url: gif.url, body, replyTo: replyTo || undefined, clientId: B.uuid() });
      S.put(channelId, [m]);
      B.sounds.play('sent');
      if (channelId === S.activeChannel) S.renderMessages();
    } catch (e) {
      B.toast(e.message);
    }
  },

  reply(m) {
    B.servers.replyTo = m;
    B.servers.editing = null;
    B.servers.renderComposer();
  },

  edit(m) {
    B.servers.editing = m;
    B.servers.replyTo = null;
    B.servers.renderComposer();
  },

  // ───────────── dialogs ─────────────

  createDialog() {
    const S = B.servers;
    const name = B.h('input.field', { placeholder: 'The Lads', maxLength: 100 });
    B.ui.modal('Start a server', B.h('div', B.h('label', 'Server name'), name,
      B.h('p', { style: { color: 'var(--muted)', fontSize: '13px' } }, "You'll get #general and a voice channel to start with.")), [
      ['Cancel', 'white', null],
      ['Create', '', async () => {
        if (!name.value.trim()) return false;
        try {
          const s = await B.api.post('/api/servers', { name: name.value.trim() });
          S.servers.set(s.id, s);
          S.open(s.id);
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => name.focus(), 0);
  },

  joinDialog(prefill = '') {
    const S = B.servers;
    const code = B.h('input.field', { placeholder: 'Invite link or code', value: prefill });
    if (prefill) setTimeout(() => code.oninput?.(), 0);
    const preview = B.h('div', { style: { minHeight: '22px', marginTop: '8px', color: 'var(--muted)' } });
    const clean = () => code.value.trim().replace(/\/+$/, '').split('/').pop().split('=').pop();
    let t;
    code.oninput = () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        if (!clean()) return (preview.textContent = '');
        try {
          const p = await B.api.get(`/api/invites/${encodeURIComponent(clean())}`);
          const bg = p.server.inviteBackground || p.server.banner;
          preview.replaceChildren(B.h('div.invite-card.chunky', { style: bg ? { backgroundImage: `url("${B.api.mediaUrl(bg)}")` } : undefined },
            B.h('div.ic-inner', B.avatar(p.server.name, p.server.icon, 56, true),
              B.h('div', B.h('div.ic-name', p.server.name), B.h('div.ic-sub', `🟢 ${p.onlineCount} online · ${p.memberCount} members`),
                p.server.description ? B.h('div.ic-desc', p.server.description) : null))));
        } catch (e) { preview.textContent = e.message; }
      }, 350);
    };
    B.ui.modal('Join a server', B.h('div', B.h('label', 'Paste the code someone sent you'), code, preview), [
      ['Cancel', 'white', null],
      ['Join', '', async () => {
        if (!clean()) return false;
        try {
          const s = await B.api.post(`/api/invites/${encodeURIComponent(clean())}`);
          S.servers.set(s.id, s);
          S.open(s.id);
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => code.focus(), 0);
  },

  async inviteDialog(s) {
    const codeEl = B.h('div.invite-code.chunky', '…');
    const forever = B.h('input', { type: 'checkbox' });
    let code = null;
    const make = async () => {
      codeEl.textContent = '…';
      try {
        code = (await B.api.post(`/api/servers/${s.id}/invites`, { expiresInHours: forever.checked ? 0 : 168 })).code;
        codeEl.textContent = code;
      } catch (e) { B.toast(e.message); }
    };
    forever.onchange = make;
    B.ui.modal(`Invite people to ${s.name}`, B.h('div',
      B.h('p', { style: { color: 'var(--muted)' } }, 'Send them this code. They open Servers, then Join one.'),
      codeEl,
      s.vanity ? B.h('div.hint', 'Or your server’s own link, which never runs out: ', B.h('b', s.vanity)) : null,
      B.h('label.pick-row', forever, 'Never expires (otherwise it works for 7 days)')), [
      ['Copy', 'yellow', () => { if (code) { navigator.clipboard.writeText(code); B.toast('Copied'); } return false; }],
      ['Done', '', null],
    ]);
    make();
  },

  channelDialog(s, parentId) {
    const S = B.servers;
    let type = 'text';
    const name = B.h('input.field', { placeholder: 'memes', maxLength: 100 });
    const priv = B.h('input', { type: 'checkbox' });
    const types = B.h('div.filters', { style: { padding: 0 } });
    const drawTypes = () => types.replaceChildren(...[['text', '# Text'], ['voice', '🔊 Voice'], ['stage', '🎙 Stage'], ['announcement', '📣 News'], ['forum', '💬 Forum'], ...(parentId ? [] : [['category', '📁 Category']])]
      .map(([k, label]) => B.h('button.chip' + (type === k ? '.on' : ''), { onclick: () => { type = k; drawTypes(); } }, label)));
    drawTypes();
    const parent = s.channels.find((c) => c.id === parentId);
    B.ui.modal(parent ? `New channel in ${parent.name}` : 'New channel', B.h('div', types, B.h('label', 'Name'), name,
      B.h('label.pick-row', priv, 'Private (only you to start with; add roles in Server settings)')), [
      ['Cancel', 'white', null],
      ['Create', '', async () => {
        if (!name.value.trim()) return false;
        try {
          await B.api.post(`/api/servers/${s.id}/channels`, { name: name.value.trim(), type, parentId: parentId || undefined, private: priv.checked && type !== 'category' });
          const fresh = await B.api.get(`/api/servers/${s.id}`);
          S.servers.set(fresh.id, fresh);
          S.changed();
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => name.focus(), 0);
  },

  editChannelDialog(c) {
    const S = B.servers;
    const name = B.h('input.field', { value: c.name, maxLength: 100 });
    const topic = B.h('textarea.field', { rows: 2, maxLength: 1024 }, c.topic || '');
    const slow = B.h('select.field', [[0, 'Off'], [5, '5 seconds'], [30, '30 seconds'], [60, '1 minute'], [300, '5 minutes']].map(([v, l]) => B.h('option', { value: v, selected: c.slowmode === v }, l)));
    const textLike = c.type === 'text' || c.type === 'announcement';
    const bitrate = B.h('select.field', [[32, '32 kbps (data saver)'], [64, '64 kbps (normal)'], [96, '96 kbps (clear)'], [128, '128 kbps (crisp)'], [256, '256 kbps (studio)']].map(([v, l]) => B.h('option', { value: v, selected: (c.bitrate || 64) === v }, l)));
    B.ui.modal(c.type === 'category' ? 'Edit category' : 'Edit channel', B.h('div', B.h('label', 'Name'), name,
      textLike || c.type === 'forum' ? [B.h('label', c.type === 'forum' ? 'Guidelines' : 'Topic'), topic] : null,
      c.type === 'voice' ? [B.h('label', 'Voice quality'), bitrate, B.h('div.hint', 'Higher sounds better but uses more data for everyone in the channel.')] : null,
      textLike ? [B.h('label', 'Slowmode'), slow,
        B.h('button.btn.white', { style: { marginTop: '10px' }, onclick: () => B.community.webhooksDialog(c) }, '🤖 Webhooks…')] : null), [
      ['Cancel', 'white', null],
      ['Save', '', async () => {
        try {
          await B.api.patch(`/api/channels/${c.id}`, { name: name.value, topic: topic.value, slowmode: Number(slow.value), ...(c.type === 'voice' ? { bitrate: Number(bitrate.value) } : {}) });
          const fresh = await B.api.get(`/api/servers/${c.serverId}`);
          S.servers.set(fresh.id, fresh);
          S.changed();
          if (S.activeChannel === c.id) S.renderHead();
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
  },

  async threadsDialog(c) {
    const S = B.servers;
    const list = B.h('div', B.h('div.system', 'Loading…'));
    const name = B.h('input.field', { placeholder: 'New thread name' });
    B.ui.modal(`Threads in #${c.name}`, B.h('div', list, has(c.permissions, P.CREATE_THREADS) ? [B.h('label', 'Start a new one'), name] : null), [
      ['Close', 'white', null],
      has(c.permissions, P.CREATE_THREADS) ? ['Start thread', '', async () => {
        if (!name.value.trim()) return false;
        try {
          const t = await B.api.post(`/api/channels/${c.id}/threads`, { name: name.value.trim() });
          S.threads.set(t.id, t);
          S.openChannel(t.id);
        } catch (e) { B.toast(e.message); return false; }
      }] : null,
    ].filter(Boolean));
    try {
      const threads = await B.api.get(`/api/channels/${c.id}/threads`);
      threads.forEach((t) => S.threads.set(t.id, t));
      list.replaceChildren(...(threads.length ? threads.map((t) => B.h('div.pick-row', {
        onclick: () => { B.$('.modal-bg')?.remove(); S.openChannel(t.id); },
      }, '🧵', B.h('b', { style: { flex: 1 } }, t.name), t.locked ? '🔒' : '')) : [B.h('div.system', 'No threads yet. Right-click a message to start one.')]));
    } catch (e) { list.replaceChildren(B.h('div.system', e.message)); }
  },

  async pinsDialog(c) {
    const S = B.servers;
    const list = B.h('div', B.h('div.system', 'Loading…'));
    B.ui.modal('Pinned', list, [['Close', '', null]]);
    try {
      const pins = await B.api.get(`/api/channels/${c.id}/pins`);
      list.replaceChildren(...(pins.length ? pins.map((p) => B.h('div.pin-card.chunky',
        B.h('b', S.shown(p.author)), B.h('div', S.plain(p.body, c.serverId)), B.h('div.time', B.shortTime(p.createdAt))))
        : [B.h('div.system', 'Nothing pinned yet. Mods can pin from a message\'s menu.')]));
    } catch (e) { list.replaceChildren(B.h('div.system', e.message)); }
  },

  async membersDialog(s) {
    const S = B.servers;
    if (!s) return;
    const list = B.h('div', B.h('div.system', 'Loading…'));
    B.ui.modal(`${s.name} · members`, list, [['Close', '', null]]);
    try {
      await S.loadMembers(s.id);
      const members = S.members.get(s.id) || [];
      const sections = S.memberSections(s, members);
      list.replaceChildren(...sections.flatMap(([title, people, kind, emoji]) => [
        B.h('div.cat', B.h('span.cat-name', emoji ? B.cemoji.label(emoji, 16) : null, emoji ? ' ' : null, kind === 'owner' ? title.toUpperCase() : `${title.toUpperCase()} — ${people.length}`)),
        ...people.map((m) => {
          const av = B.avatar(m.user.displayName, S.avatarOf(m), 38);
          if (m.online) av.append(B.h('div.dot'));
          const colour = S.nameColour(s.id, m.user.id);
          return B.h('div.pick-row', { onclick: (e) => B.profiles.open(s.id, m.user.id, e), oncontextmenu: (e) => B.memberlist.menu(e, s, m) }, av,
            B.h('div', { style: { flex: 1 } },
              B.h('b', { style: colour ? { color: colour } : undefined }, S.shown(m)), S.roleIcon(s.id, m.user.id), m.user.id === s.ownerId ? ' ' + S.OWNER_MARK : '', m.timeoutUntil ? ' ⏳' : '',
              B.h('div', { style: { color: 'var(--muted)', fontSize: '12.5px' } }, B.activity.line(B.activity.of(m.user.id, m.activity)) || (m.user.customStatus || m.user.statusEmoji ? `${m.user.statusEmoji || ''} ${m.user.customStatus || ''}`.trim() : '@' + m.user.username))));
        }),
      ]));
    } catch (e) { list.replaceChildren(B.h('div.system', e.message)); }
  },

  memberDialog(s, m) {
    const S = B.servers;
    const me = B.store.me.id;
    const self = m.user.id === me;
    const p = s.permissions;
    const myTop = S.topPosition(s, me, s.me?.roleIds || []);
    const above = !self && myTop > S.topPosition(s, m.user.id, m.roleIds);
    const canNick = self ? has(p, P.CHANGE_NICKNAME) || has(p, P.MANAGE_NICKNAMES) : has(p, P.MANAGE_NICKNAMES) && above;
    const nick = B.h('input.field', { value: m.nickname || '', maxLength: 32, placeholder: m.user.displayName });
    const roleBoxes = s.roles.filter((r) => !r.isDefault).sort((a, b) => b.position - a.position).map((r) => {
      const box = B.h('input', { type: 'checkbox', checked: m.roleIds.includes(r.id), disabled: !(r.position < myTop) });
      box.dataset.role = r.id;
      return B.h('label.pick-row', box, B.h('span.role-dot', { style: { background: r.colour != null ? hex(r.colour) : 'var(--muted)' } }), r.name);
    });
    const canRoles = has(p, P.MANAGE_ROLES) && (above || s.ownerId === me);
    const update = async (body) => {
      try {
        const u = await B.api.patch(`/api/servers/${s.id}/members/${m.user.id}`, body);
        const list = S.members.get(s.id) || [];
        S.members.set(s.id, [...list.filter((x) => x.user.id !== u.user.id), u]);
        B.toast('Done');
      } catch (e) { B.toast(e.message); return false; }
    };
    const timeoutBtns = has(p, P.TIMEOUT_MEMBERS) && above ? B.h('div.filters', { style: { padding: 0, flexWrap: 'wrap' } },
      m.timeoutUntil ? B.h('button.chip', { onclick: () => update({ timeoutUntil: null }) }, 'End timeout') : null,
      [[10, '10 mins'], [60, '1 hour'], [1440, '1 day'], [10080, '1 week']].map(([mins, l]) => B.h('button.chip', { onclick: () => update({ timeoutUntil: Date.now() + mins * 60_000 }) }, l))) : null;
    const modBtns = B.h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
      has(p, P.KICK_MEMBERS) && above ? B.h('button.btn.white', { onclick: () => B.ui.confirm(`Kick ${S.shown(m)}?`, 'They can come back if someone invites them again.', 'Kick', async () => {
        try { await B.api.del(`/api/servers/${s.id}/members/${m.user.id}`); B.$('.modal-bg')?.remove(); } catch (e) { B.toast(e.message); }
      }) }, 'Kick') : null,
      has(p, P.BAN_MEMBERS) && above ? B.h('button.btn.pink', { onclick: () => S.banDialog(s, m) }, 'Ban') : null);
    B.ui.modal(S.shown(m), B.h('div',
      B.h('div.pick-row', B.avatar(m.user.displayName, m.user.avatar, 48), B.h('div', B.h('b', m.user.displayName), B.h('div', { style: { color: 'var(--muted)' } }, '@' + m.user.username + (m.user.about ? ' · ' + m.user.about : '')))),
      canNick ? [B.h('label', 'Nickname in this server'), nick] : null,
      canRoles ? [B.h('label', 'Roles'), roleBoxes.length ? roleBoxes : B.h('div.system', 'No roles yet. Make some in Server settings.')] : null,
      timeoutBtns ? [B.h('label', 'Timeout'), timeoutBtns] : null,
      modBtns), [
      ['Close', 'white', null],
      canNick || canRoles ? ['Save', '', async () => {
        const body = {};
        if (canNick && nick.value !== (m.nickname || '')) body.nickname = nick.value.trim() || null;
        if (canRoles) body.roleIds = roleBoxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => Number(b.dataset.role));
        return update(body);
      }] : null,
    ].filter(Boolean));
  },

  banDialog(s, m) {
    const reason = B.h('input.field', { placeholder: 'Reason (optional)', maxLength: 300 });
    const wipe = B.h('select.field', [[0, "Don't delete anything"], [24, 'Delete their last day of messages'], [168, 'Delete their last 7 days of messages']].map(([v, l]) => B.h('option', { value: v }, l)));
    B.ui.modal(`Ban ${B.servers.shown(m)}?`, B.h('div', B.h('p', "They're removed and can't rejoin, even with an invite."), reason, B.h('label', 'Their messages'), wipe), [
      ['Cancel', 'white', null],
      ['Ban', 'pink', async () => {
        try {
          await B.api.post(`/api/servers/${s.id}/bans/${m.user.id}`, { reason: reason.value, deleteMessageHours: Number(wipe.value) });
          B.$$('.modal-bg').forEach((x) => x.remove());
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
  },

  settingsDialog(s) {
    const S = B.servers;
    const p = s.permissions;
    const name = B.h('input.field', { value: s.name, maxLength: 100 });
    const desc = B.h('textarea.field', { rows: 3, maxLength: 1000 }, s.description || '');
    const pics = { icon: s.icon || null, banner: s.banner || null, inviteBackground: s.inviteBackground || null };
    const vanity = B.h('input.field', { value: s.vanity || '', maxLength: 32, placeholder: 'my-server' });
    const picRow = (key, label) => {
      const prev = B.h('div.pic-prev');
      const draw = () => prev.replaceChildren(pics[key] ? B.h('img', { src: B.api.mediaUrl(pics[key]), alt: '' }) : B.h('span', 'None'));
      draw();
      return B.h('div.pic-row', B.h('label', label), prev,
        B.h('button.btn.white', { onclick: () => B.profiles.pickImage((id) => { pics[key] = id; draw(); }) }, 'Change'),
        B.h('button.btn.white', { onclick: () => { pics[key] = null; draw(); } }, 'Remove'));
    };
    const looks = [
      B.h('div.hint', 'GIFs work too, so your icon, banner and invite background can move.'),
      picRow('icon', 'Server icon'), picRow('banner', 'Banner'), picRow('inviteBackground', 'Invite background'),
      B.h('label', 'Server link (a name people can join with, and it never runs out)'), vanity,
    ];
    const roles = s.roles.slice().sort((a, b) => (b.isDefault ? -1 : b.position) - (a.isDefault ? -1 : a.position));
    const myTop = S.topPosition(s, B.store.me.id, s.me?.roleIds || []);
    const roleList = has(p, P.MANAGE_ROLES) ? [
      B.h('label', 'Roles (higher ones outrank lower ones)'),
      ...roles.map((r) => {
        const editable = r.isDefault || r.position < myTop;
        return B.h('div.pick-row', { style: { opacity: editable ? 1 : 0.5 }, onclick: editable ? () => S.roleDialog(s, r) : undefined },
          B.h('span.role-dot', { style: { background: r.colour != null ? hex(r.colour) : 'var(--muted)' } }), B.h('b', { style: { flex: 1 } }, r.name), editable ? '›' : '');
      }),
      B.h('button.btn.white', { style: { marginTop: '6px' }, onclick: async () => {
        try {
          const r = await B.api.post(`/api/servers/${s.id}/roles`, { name: 'new role' });
          const fresh = await B.api.get(`/api/servers/${s.id}`);
          S.servers.set(fresh.id, fresh);
          B.$$('.modal-bg').forEach((x) => x.remove());
          S.roleDialog(fresh, r);
        } catch (e) { B.toast(e.message); }
      } }, '＋ New role'),
    ] : null;
    const owner = s.ownerId === B.store.me.id;
    const [tagFields, tagChanges] = B.tags.editor(s);
    B.ui.modal('Server settings', B.h('div',
      has(p, P.MANAGE_SERVER) ? [B.h('label', 'Server name'), name, B.h('label', "What's it about?"), desc, ...looks, ...tagFields] : null,
      roleList,
      owner ? B.h('button.btn.pink', { style: { marginTop: '16px' }, onclick: () => B.ui.confirm(`Delete ${s.name}?`, "Every channel and message goes, for everyone. This can't be undone.", 'Delete', async () => {
        try {
          await B.api.del(`/api/servers/${s.id}`);
          S.servers.delete(s.id);
          S.openServer = null;
          S.openChannel(null);
          B.$$('.modal-bg').forEach((x) => x.remove());
          S.changed();
        } catch (e) { B.toast(e.message); }
      }) }, 'Delete server') : null), [
      ['Close', 'white', null],
      has(p, P.MANAGE_SERVER) ? ['Save', '', async () => {
        try {
          const fresh = await B.api.patch(`/api/servers/${s.id}`, { name: name.value, description: desc.value, ...pics, vanity: vanity.value.trim().toLowerCase() || null, ...tagChanges() });
          S.servers.set(fresh.id, fresh);
          S.changed();
        } catch (e) { B.toast(e.message); return false; }
      }] : null,
    ].filter(Boolean));
  },

  roleDialog(s, r) {
    const S = B.servers;
    const mine = s.permissions;
    let colour = r.colour;
    const name = B.h('input.field', { value: r.name, maxLength: 100, disabled: r.isDefault });
    const swatches = B.h('div.swatches');
    const drawSwatches = () => swatches.replaceChildren(
      B.h('button.swatch' + (colour == null ? '.on' : ''), { title: 'No colour', onclick: () => { colour = null; drawSwatches(); } }, '–'),
      ...PALETTE.map((c) => B.h('button.swatch' + (colour === c ? '.on' : ''), { style: { background: hex(c) }, onclick: () => { colour = c; drawSwatches(); } })));
    drawSwatches();
    const hoist = B.h('input', { type: 'checkbox', checked: r.hoist });
    const mention = B.h('input', { type: 'checkbox', checked: r.mentionable });
    let iconEmoji = r.iconEmoji || '';
    let iconMedia = r.iconMedia || null;
    const iconInput = B.h('input.field', { value: iconEmoji, placeholder: '🛡️', maxLength: 16, style: { width: '80px', flex: 'none' } });
    const iconPreview = B.h('span.role-icon-preview');
    const drawIcon = () => iconPreview.replaceChildren(iconMedia ? B.h('img.role-icon', { src: B.api.mediaUrl(iconMedia), alt: '' }) : iconEmoji || '—');
    iconInput.oninput = () => { iconEmoji = iconInput.value.trim(); iconMedia = null; drawIcon(); };
    const roleIconRow = B.h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, iconPreview, iconInput,
      B.h('button.btn.white', { onclick: () => B.profiles.pickImage((id) => { iconMedia = id; iconEmoji = ''; iconInput.value = ''; drawIcon(); }) }, 'Upload picture'),
      B.h('button.btn.white', { onclick: () => { iconMedia = null; iconEmoji = ''; iconInput.value = ''; drawIcon(); } }, 'None'));
    drawIcon();
    const boxes = [];
    const groups = PERM_GROUPS.map(([title, bits]) => [B.h('label', title), ...bits.map(([bit, label]) => {
      // You can't hand out what you don't have, but you can always take it away.
      const box = B.h('input', { type: 'checkbox', checked: has(r.permissions, bit), disabled: !has(mine, bit) && !has(r.permissions, bit) });
      boxes.push([bit, box]);
      return B.h('label.pick-row', box, label);
    })]);
    B.ui.modal(r.isDefault ? '@everyone' : `Edit ${r.name}`, B.h('div',
      r.isDefault ? B.h('p', { style: { color: 'var(--muted)' } }, 'What everyone in the server can do, before any other roles.') : [
        B.h('label', 'Role name'), name, B.h('label', 'Colour'), swatches,
        B.h('label', 'Role icon (shows next to names)'), roleIconRow,
        B.h('label.pick-row', hoist, 'Show separately in the member list'),
        B.h('label.pick-row', mention, 'Anyone can @mention this role')],
      groups,
      r.isDefault ? null : B.h('button.btn.pink', { style: { marginTop: '14px' }, onclick: () => B.ui.confirm(`Delete ${r.name}?`, 'Everyone with it loses it.', 'Delete', async () => {
        try {
          await B.api.del(`/api/roles/${r.id}`);
          B.$$('.modal-bg').forEach((x) => x.remove());
          const fresh = await B.api.get(`/api/servers/${s.id}`);
          S.servers.set(fresh.id, fresh);
          S.changed();
        } catch (e) { B.toast(e.message); }
      }) }, 'Delete role')), [
      ['Cancel', 'white', null],
      ['Save', '', async () => {
        const permissions = boxes.reduce((n, [bit, box]) => (box.checked ? n | bit : n), 0);
        try {
          await B.api.patch(`/api/roles/${r.id}`, {
            ...(r.isDefault ? {} : { name: name.value, colour, hoist: hoist.checked, mentionable: mention.checked }),
            permissions, iconEmoji: iconMedia ? null : (iconEmoji || null), iconMedia: iconMedia || null,
          });
          const fresh = await B.api.get(`/api/servers/${s.id}`);
          S.servers.set(fresh.id, fresh);
          S.changed();
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
  },
};

// Crossing between wide and narrow windows changes how the member list shows.
addEventListener('resize', () => {
  const S = B.servers;
  const n = S.narrow();
  if (n === S.wasNarrow) return;
  S.wasNarrow = n;
  S.renderMembers();
  if (S.activeChannel) S.renderHead();
});
