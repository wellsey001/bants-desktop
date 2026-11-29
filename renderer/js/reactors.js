// "Who reacted?": a box with a tab for each emoji on a message and the people behind it.
// Opened by right-clicking (or long-pressing) a reaction, or "View reactions" in a message's menu.
B.reactors = {
  /**
   * reactions: [{ emoji, userIds, superIds }]
   * person(id) → { name, avatar }
   */
  show(reactions, person, startEmoji) {
    if (!reactions?.length) return;
    let current = reactions.find((r) => r.emoji === startEmoji) || reactions[0];
    const tabs = B.h('div.reactors-tabs');
    const list = B.h('div.reactors-list');
    const draw = () => {
      tabs.replaceChildren(...reactions.map((r) => B.h('button.reactors-tab' + (r === current ? '.on' : ''), {
        title: B.cemoji.plain ? B.cemoji.plain(r.emoji) : r.emoji,
        onclick: () => { current = r; draw(); },
      }, B.cemoji.label(r.emoji, 20), B.h('span', String(r.userIds.length)))));
      const supers = new Set(current.superIds || []);
      // Super reactions first, then everyone else in the order they reacted.
      const ids = [...current.userIds].sort((a, b) => (supers.has(b) ? 1 : 0) - (supers.has(a) ? 1 : 0));
      list.replaceChildren(
        B.h('div.reactors-head', B.cemoji.label(current.emoji, 28),
          B.h('span', `${current.userIds.length} ${current.userIds.length === 1 ? 'person' : 'people'}`)),
        ...ids.map((id) => {
          const p = person(id) || { name: 'Someone' };
          return B.h('div.reactors-row',
            B.avatar(p.realName || p.name, p.avatar, 34),
            B.h('div.reactors-name', p.name),
            supers.has(id) ? B.h('span.reactors-super', { title: 'Super reaction' }, '✨') : null);
        }));
    };
    draw();
    B.ui.modal('Reactions', B.h('div.reactors', tabs, list), [['Done', '', null]]);
  },

  /** For a chat message. */
  chat(m, startEmoji) {
    const conv = B.store.conversations.get(m.conversationId);
    B.reactors.show(m.reactions, (id) => {
      const u = id === B.store.me.id ? B.store.me : B.store.user(conv, id);
      return { name: B.store.nameOf(conv, id), realName: u?.displayName, avatar: u?.avatar || null };
    }, startEmoji);
  },

  /** For a server message. */
  channel(serverId, m, startEmoji) {
    const S = B.servers;
    B.reactors.show(m.reactions, (id) => {
      const mem = S.member(serverId, id);
      const name = id === B.store.me.id ? 'You' : mem ? S.shown(mem) : 'Someone';
      return { name, realName: mem ? S.shown(mem) : B.store.me.displayName, avatar: mem ? S.avatarOf(mem) : id === B.store.me.id ? B.store.me.avatar : null };
    }, startEmoji);
  },
};
