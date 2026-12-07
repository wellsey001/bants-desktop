// Server tags, like Discord: a server sets a short tag (up to 4 letters) with a badge and colour,
// and its members can wear it next to their name everywhere.

B.tags = {
  COLOURS: [0x5B4BFF, 0xFF4D8D, 0x00A88F, 0xFF8A00, 0x2D8CFF, 0x9B51E0, 0xE5484D, 0x3D9A50, 0x111111],

  hex: (n) => '#' + (n ?? 0x5B4BFF).toString(16).padStart(6, '0'),

  /** Black or white text, whichever reads better on the tag's colour. */
  ink(n) {
    const c = n ?? 0x5B4BFF;
    const lum = (0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255;
    return lum > 0.62 ? '#111' : '#fff';
  },

  badge(t, size = 13) {
    if (t.badgeEmoji) return B.h('img.tag-badge', { src: B.api.mediaUrl(t.badgeEmoji.media), alt: t.badge, style: { width: size + 'px', height: size + 'px' } });
    return B.h('span.tag-badge', t.badge || '⭐');
  },

  /** The little pill shown after someone's name. Click it to see whose tag it is. */
  pill(t, opts = {}) {
    if (!t?.text) return null;
    const el = B.h('span.server-tag' + (opts.big ? '.big' : ''), {
      title: `Server tag from ${t.serverName}`,
      style: { background: B.tags.hex(t.colour), color: B.tags.ink(t.colour) },
      onclick: opts.static ? undefined : (e) => { e.stopPropagation(); B.tags.about(t, e); },
    }, B.tags.badge(t, opts.big ? 16 : 13), B.h('span', t.text));
    return el;
  },

  /** The freshest tag we know for someone (it may have changed since a message was sent). */
  of(userId, fallback) {
    if (!userId) return fallback || null;
    if (userId === B.store.me?.id) return B.store.me.tag ?? null;
    for (const list of B.servers.members.values()) {
      const m = list.find((x) => x.user.id === userId);
      if (m) return m.user.tag ?? null;
    }
    for (const c of B.store.conversations.values()) {
      const m = c.members?.find((x) => x.user.id === userId);
      if (m) return m.user.tag ?? null;
    }
    return fallback || null;
  },

  /** Little card: which server it's from, and wear it yourself if you're in there too. */
  about(t, ev) {
    const s = B.servers.servers.get(t.serverId);
    const wearing = B.store.me?.tagServerId === t.serverId;
    B.ui.modal('Server tag', B.h('div.tag-about',
      B.tags.pill(t, { big: true, static: true }),
      B.h('div.tag-from', B.avatar(t.serverName, t.serverIcon, 40, true), B.h('div', B.h('b', t.serverName), B.h('div.hint', s ? 'You’re in this server' : 'A server on Bants'))),
    ), [
      ['Close', 'white', null],
      s ? [wearing ? 'Take it off' : 'Wear this tag', '', () => B.tags.wear(wearing ? null : t.serverId)] : null,
    ].filter(Boolean));
    void ev;
  },

  async wear(serverId) {
    try {
      await B.api.put('/api/me/tag', { serverId });
      const me = await B.api.get('/api/me');
      Object.assign(B.store.me, me);
      B.ui.renderMe?.();
      B.servers.renderMembers?.();
      if (B.servers.activeChannel) B.servers.renderMessages();
      B.toast(serverId ? 'You’re wearing the tag' : 'Tag taken off');
    } catch (e) { B.toast(e.message); }
  },

  /** For your profile editor: pick which server's tag to wear. */
  chooser() {
    const withTags = [...B.servers.servers.values()].filter((s) => s.tag);
    const wrap = B.h('div.tag-chooser');
    const draw = () => {
      const mine = B.store.me?.tagServerId || null;
      wrap.replaceChildren(
        B.h('label', 'Server tag'),
        withTags.length
          ? B.h('div.tag-options',
            B.h('button.tag-option' + (!mine ? '.on' : ''), { onclick: async () => { await B.tags.wear(null); draw(); } }, 'None'),
            ...withTags.map((s) => B.h('button.tag-option' + (mine === s.id ? '.on' : ''), {
              title: s.name, onclick: async () => { await B.tags.wear(s.id); draw(); },
            }, B.tags.pill(s.tag, { static: true }))))
          : B.h('div.hint', 'None of your servers have a tag yet. A server’s admins can set one up in Server settings.'),
      );
    };
    draw();
    return wrap;
  },

  /** Server settings → Server tag. Returns [fields, () => changes for the save]. */
  editor(s) {
    const st = { text: s.tag?.text || '', badge: s.tag?.badge || '⭐', colour: s.tag?.colour ?? 0x5B4BFF };
    const text = B.h('input.field', { value: st.text, maxLength: 4, placeholder: 'LADS', style: { width: '110px', textTransform: 'none' } });
    const preview = B.h('div.tag-preview');
    const badgeBtn = B.h('button.cat-emoji', { type: 'button', title: 'Pick the badge' });
    const swatches = B.h('div.swatches');
    const badgeObj = () => {
      const m = /^<a?:\w+:(\d+)>$/.exec(st.badge);
      const e = m && s.emojis?.find((x) => x.id === Number(m[1]));
      return e ? { ...e } : null;
    };
    const tagNow = () => ({ text: st.text || 'TAG', badge: st.badge, badgeEmoji: badgeObj(), colour: st.colour, serverName: s.name, serverId: s.id });
    const draw = () => {
      fill(badgeBtn, B.tags.badge(tagNow(), 20));
      swatches.replaceChildren(...B.tags.COLOURS.map((c) => B.h('button.swatch' + (st.colour === c ? '.on' : ''), { style: { background: B.tags.hex(c) }, onclick: () => { st.colour = c; draw(); } })),
        (() => {
          const picker = B.h('input.swatch-pick', { type: 'color', title: 'Any colour', value: B.tags.hex(st.colour) });
          picker.oninput = () => { st.colour = parseInt(picker.value.slice(1), 16); draw(); };
          return picker;
        })());
      fill(preview, B.h('span.hint', 'How it looks: '), B.h('b', B.store.me?.displayName || 'You'), ' ', B.tags.pill(tagNow(), { static: true }));
    };
    text.oninput = () => { st.text = text.value.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 4); if (text.value !== st.text) text.value = st.text; draw(); };
    badgeBtn.onclick = () => {
      const r = badgeBtn.getBoundingClientRect();
      // Normal emojis, or this server's own (only the server's, since everyone wearing it shows it).
      B.ui.emojiPopup(r.left, r.bottom + 6, (e) => {
        const m = /^<a?:\w+:(\d+)>$/.exec(e);
        if (m && !s.emojis?.some((x) => x.id === Number(m[1]))) return B.toast('Use a normal emoji or one of this server’s own');
        st.badge = e; draw();
      }, { custom: true });
    };
    draw();
    const fields = [
      B.h('label', 'Server tag'),
      B.h('div.hint', 'Up to 4 letters or numbers. Members can wear it next to their name everywhere on Bants, like Discord’s server tags. Leave it empty to turn tags off.'),
      B.h('div.tag-edit-row', text, badgeBtn, swatches),
      preview,
    ];
    return [fields, () => (st.text ? { tag: st.text, tagBadge: st.badge, tagColour: st.colour } : { tag: null })];
  },
};
