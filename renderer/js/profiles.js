// Discord-style profiles: your main profile (banner, accent colour, pronouns, custom status, About),
// a profile per server (nickname, avatar, banner, bio, pronouns), and the card that pops up
// when you click someone's name or picture.

const ACCENTS = [0x5B4BFF, 0xFF4D8D, 0x16A36F, 0x2D7FF9, 0xFF7A1A, 0x9B51E0, 0xE5484D, 0xFFD23F, 0x111111];
const hexColour = (n) => '#' + Number(n).toString(16).padStart(6, '0');
const fmtDate = (ts) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

B.profiles = {
  /** What to show, with the server profile winning over the main one where it's filled in. */
  resolve(member) {
    const u = member.user;
    const sp = member.serverProfile || {};
    return {
      id: u.id,
      name: member.nickname || u.displayName,
      displayName: u.displayName,
      username: u.username,
      avatar: sp.avatar || u.avatar,
      banner: sp.banner || u.banner,
      accent: u.accentColour,
      pronouns: sp.pronouns || u.pronouns,
      bio: sp.bio || u.about,
      status: u.customStatus,
      statusEmoji: u.statusEmoji,
      online: member.online,
      activity: B.activity.of(u.id, member.activity),
      theme: u.themeColours, decoration: u.decoration, effect: u.profileEffect, nameStyle: u.nameStyle, tag: u.tag,
    };
  },

  /** The card itself (also used as the live preview in the editors). */
  card(p, extra = {}) {
    const banner = B.h('div.pc-banner', { style: { background: p.accent != null ? hexColour(p.accent) : 'var(--purple)' } },
      p.banner ? B.h('img', { src: B.api.mediaUrl(p.banner), alt: '' }) : null);
    const av = B.h('div.pc-avatar', B.flair.decorate(B.avatar(p.displayName || p.name, p.avatar, 84), p.decoration), p.online ? B.h('div.pc-online', { title: 'Online' }) : null);
    const theme = B.flair.themeStyle(p.theme);
    return B.h('div.pc' + (theme ? '.themed' : ''), { style: theme ? { background: theme } : undefined },
      banner, av,
      B.h('div.pc-body',
        B.h('div.pc-name', B.flair.name(p.name || 'Your name', p.nameStyle), p.tag ? ' ' : null, B.tags.pill(p.tag)),
        B.h('div.pc-user', '@' + (p.username || 'you'), p.pronouns ? B.h('span', ' · ' + p.pronouns) : null),
        p.status || p.statusEmoji ? B.h('div.pc-status', p.statusEmoji ? B.h('span', p.statusEmoji + ' ') : null, p.status || '') : null,
        p.activity ? B.h('div.pc-activity', B.activity.card(p.activity)) : null,
        p.bio ? [B.h('div.pc-h', 'ABOUT ME'), B.h('div.pc-bio', p.bio)] : null,
        extra.roles?.length ? [B.h('div.pc-h', 'ROLES'), B.h('div.pc-roles', extra.roles.map((r) =>
          B.h('span.pc-role', B.h('span.role-dot', { style: { background: r.colour != null ? hexColour(r.colour) : 'var(--muted)' } }), r.name)))] : null,
        extra.since ? [B.h('div.pc-h', 'MEMBER SINCE'), B.h('div.pc-since',
          B.h('span', { title: 'On Bants' }, '💬 ' + fmtDate(extra.since)),
          extra.joined ? B.h('span', { title: 'In this server' }, ' · 🏠 ' + fmtDate(extra.joined)) : null)] : null,
        extra.mutual?.length ? [B.h('div.pc-h', `MUTUAL SERVERS — ${extra.mutual.length}`), B.h('div.pc-mutual', extra.mutual.map((m) =>
          B.h('span.pc-server', { title: m.name }, B.avatar(m.name, m.icon, 22, true), m.name)))] : null,
        extra.actions ? B.h('div.pc-actions', extra.actions) : null,
      ));
  },

  closePop() {
    B.profiles.pop?.remove();
    B.profiles.pop = null;
  },

  /** The pop-up card for someone in a server, next to where you clicked. */
  async open(serverId, userId, ev) {
    const P = B.profiles;
    P.closePop();
    const pop = B.h('div.profile-pop.chunky', B.h('div.system', 'Loading…'));
    P.pop = pop;
    document.body.append(pop);
    const place = () => {
      const r = pop.getBoundingClientRect();
      const x = Math.min((ev?.clientX ?? window.innerWidth / 2) + 12, window.innerWidth - r.width - 12);
      const y = Math.min(Math.max(12, (ev?.clientY ?? 100) - 60), window.innerHeight - r.height - 12);
      pop.style.left = Math.max(12, x) + 'px';
      pop.style.top = Math.max(12, y) + 'px';
    };
    place();
    const outside = (e) => { if (!pop.contains(e.target)) { P.closePop(); document.removeEventListener('mousedown', outside, true); } };
    setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
    let data;
    try {
      data = await B.api.get(`/api/servers/${serverId}/members/${userId}/profile`);
    } catch (e) {
      pop.replaceChildren(B.h('div.system', e.message));
      return;
    }
    if (P.pop !== pop) return;
    const s = B.servers.servers.get(serverId);
    const p = P.resolve(data);
    const roles = (s?.roles || []).filter((r) => data.roleIds.includes(r.id) && !r.isDefault).sort((a, b) => b.position - a.position);
    const actions = [];
    const self = data.contact === 'self';
    if (self) {
      actions.push(B.h('button.btn', { onclick: () => { P.closePop(); P.editServer(s); } }, 'Edit server profile'));
      actions.push(B.h('button.btn.white', { onclick: () => { P.closePop(); P.editMain(); } }, 'Edit main profile'));
    } else {
      if (data.canMessage) actions.push(B.h('button.btn', { onclick: async () => {
        P.closePop();
        try {
          const c = await B.store.startDirect(userId);
          B.servers.setMode('chats');
          B.ui.openChat(c.id);
        } catch (e) { B.toast(e.message); }
      } }, '💬 Message'));
      const contactBtn = {
        none: ['Add contact', async (btn) => {
          try {
            await B.api.post('/api/contacts/requests', { username: data.user.username });
            btn.textContent = 'Request sent';
            btn.disabled = true;
          } catch (e) { B.toast(e.message); }
        }],
        requested: ['Request sent', null],
        incoming: ['They asked to be contacts: see Contacts', null],
        contact: ['✓ Contact', null],
      }[data.contact];
      if (contactBtn) {
        const btn = B.h('button.btn.white', { disabled: !contactBtn[1] }, contactBtn[0]);
        if (contactBtn[1]) btn.onclick = () => contactBtn[1](btn);
        actions.push(btn);
      }
      // Mods: kick, ban, roles, timeout.
      const perms = s?.permissions || 0;
      if ([1 << 23, 1 << 24, 1 << 25, 1 << 26, 1 << 20].some((bit) => (perms & bit) === bit)) {
        actions.push(B.h('button.btn.white', { onclick: () => { P.closePop(); B.servers.memberDialog(s, data); } }, 'Manage'));
      }
    }
    pop.replaceChildren(P.card(p, { roles, since: data.memberSince, joined: data.joinedAt, mutual: data.mutualServers, actions }));
    place();
    B.flair.play(pop.querySelector('.pc'), p.effect);
  },

  /** Small helper for picking and uploading a picture. */
  pickImage(onDone) {
    const input = B.h('input', { type: 'file', accept: 'image/*' });
    input.onchange = async () => {
      const f = input.files[0];
      if (!f) return;
      if (f.size > 12 * 1024 * 1024) return B.toast('That picture is too big (12 MB max)');
      try {
        const m = await B.api.upload(f);
        onDone(m.id);
      } catch (e) { B.toast(e.message); }
    };
    input.click();
  },

  /** Your main profile, shown everywhere: name, pictures, colour, pronouns, status, About. */
  editMain() {
    const P = B.profiles;
    const me = B.store.me;
    const st = {
      displayName: me.displayName, about: me.about || '', avatar: me.avatar, banner: me.banner || null,
      accentColour: me.accentColour ?? null, pronouns: me.pronouns || '', customStatus: me.customStatus || '', statusEmoji: me.statusEmoji || '',
      themeColours: me.themeColours || null, decoration: me.decoration || null, profileEffect: me.profileEffect || null, nameStyle: me.nameStyle || null,
    };
    let lastEffect = st.profileEffect;
    const preview = B.h('div.pc-preview');
    const draw = () => preview.replaceChildren(P.card({
      name: st.displayName, displayName: st.displayName, username: me.username, avatar: st.avatar, banner: st.banner,
      accent: st.accentColour, pronouns: st.pronouns, bio: st.about, status: st.customStatus, statusEmoji: st.statusEmoji, online: true,
      theme: st.themeColours, decoration: st.decoration, nameStyle: st.nameStyle, tag: B.store.me.tag,
    }), (() => {
      // Show the effect when it's picked.
      if (st.profileEffect !== lastEffect) { lastEffect = st.profileEffect; setTimeout(() => B.flair.play(preview.querySelector('.pc'), st.profileEffect), 0); }
      return '';
    })());
    const input = (key, attrs) => {
      const el = B.h(attrs.multiline ? 'textarea.field' : 'input.field', { maxLength: attrs.max, placeholder: attrs.placeholder || '', rows: attrs.multiline ? 3 : undefined }, attrs.multiline ? st[key] : null);
      if (!attrs.multiline) el.value = st[key];
      el.oninput = () => { st[key] = el.value; draw(); };
      return el;
    };
    const swatches = B.h('div.swatches');
    const drawSwatches = () => swatches.replaceChildren(
      B.h('button.swatch' + (st.accentColour == null ? '.on' : ''), { title: 'Default', onclick: () => { st.accentColour = null; drawSwatches(); draw(); } }, '–'),
      ...ACCENTS.map((c) => B.h('button.swatch' + (st.accentColour === c ? '.on' : ''), { style: { background: hexColour(c) }, onclick: () => { st.accentColour = c; drawSwatches(); draw(); } })),
      (() => {
        const picker = B.h('input.swatch-pick', { type: 'color', title: 'Any colour', value: st.accentColour != null ? hexColour(st.accentColour) : '#5b4bff' });
        picker.oninput = () => { st.accentColour = parseInt(picker.value.slice(1), 16); drawSwatches(); draw(); };
        return picker;
      })());
    drawSwatches();
    const picBtns = (key, label) => B.h('div.pic-row',
      B.h('button.btn.white', { onclick: () => P.pickImage((id) => { st[key] = id; draw(); }) }, `Change ${label}`),
      B.h('button.btn.white', { onclick: () => { st[key] = null; draw(); } }, `Remove`));
    draw();
    const dlg = B.ui.modal('Your profile', B.h('div.profile-edit',
      B.h('div.pe-fields',
        B.h('label', 'Display name'), input('displayName', { max: 50 }),
        B.h('label', 'Pronouns'), input('pronouns', { max: 40, placeholder: 'he/him, she/her, they/them…' }),
        B.h('label', 'Custom status'),
        B.h('div', { style: { display: 'flex', gap: '6px' } },
          (() => { const e = input('statusEmoji', { max: 16, placeholder: '🎮' }); e.style.width = '64px'; e.style.flex = 'none'; return e; })(),
          input('customStatus', { max: 128, placeholder: 'What are you up to?' })),
        B.h('label', 'About me'), input('about', { max: 190, multiline: true, placeholder: 'A bit about you' }),
        B.h('label', 'Avatar'), picBtns('avatar', 'avatar'),
        B.h('label', 'Banner'), picBtns('banner', 'banner'),
        B.h('label', 'Profile colour (shows when there\'s no banner)'), swatches,
        B.flair.editorFields(st, draw),
        B.tags.chooser()),
      B.h('div.pe-preview', B.h('div.pc-h', 'PREVIEW'), preview)), [
      ['Cancel', 'white', null],
      ['Save', '', async () => {
        if (!st.displayName.trim()) { B.toast('Display name can’t be empty'); return false; }
        try {
          const updated = await B.api.patch('/api/me', st);
          Object.assign(B.store.me, updated);
          B.ui.renderMe();
          B.toast('Profile saved');
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    dlg.box.classList.add('wide');
  },

  /** Your profile in one server. Anything left empty uses your main profile. */
  editServer(s) {
    if (!s) return;
    const P = B.profiles;
    const me = B.store.me;
    const mine = B.servers.member(s.id, me.id);
    const sp = mine?.serverProfile || {};
    const st = { nickname: mine?.nickname || '', avatar: sp.avatar || null, banner: sp.banner || null, bio: sp.bio || '', pronouns: sp.pronouns || '' };
    const preview = B.h('div.pc-preview');
    const draw = () => preview.replaceChildren(P.card({
      name: st.nickname || me.displayName, displayName: me.displayName, username: me.username,
      avatar: st.avatar || me.avatar, banner: st.banner || me.banner, accent: me.accentColour,
      pronouns: st.pronouns || me.pronouns, bio: st.bio || me.about, status: me.customStatus, statusEmoji: me.statusEmoji, online: true,
    }));
    const field = (key, max, placeholder, multiline) => {
      const el = B.h(multiline ? 'textarea.field' : 'input.field', { maxLength: max, placeholder, rows: multiline ? 3 : undefined }, multiline ? st[key] : null);
      if (!multiline) el.value = st[key];
      el.oninput = () => { st[key] = el.value; draw(); };
      return el;
    };
    const picBtns = (key) => B.h('div.pic-row',
      B.h('button.btn.white', { onclick: () => P.pickImage((id) => { st[key] = id; draw(); }) }, 'Change'),
      B.h('button.btn.white', { onclick: () => { st[key] = null; draw(); } }, 'Use main one'));
    const canNick = (s.permissions & ((1 << 19) | (1 << 20))) !== 0 || s.ownerId === me.id;
    draw();
    const dlg = B.ui.modal(`Your profile in ${s.name}`, B.h('div.profile-edit',
      B.h('div.pe-fields',
        B.h('p.hint', 'Only people in this server see these. Anything left empty uses your main profile.'),
        canNick ? [B.h('label', 'Nickname'), field('nickname', 32, me.displayName)] : null,
        B.h('label', 'Pronouns'), field('pronouns', 40, me.pronouns || 'he/him, she/her, they/them…'),
        B.h('label', 'Server bio'), field('bio', 190, me.about || 'Say something for this server', true),
        B.h('label', 'Server avatar'), picBtns('avatar'),
        B.h('label', 'Server banner'), picBtns('banner')),
      B.h('div.pe-preview', B.h('div.pc-h', 'PREVIEW'), preview)), [
      ['Cancel', 'white', null],
      ['Save', '', async () => {
        try {
          const body = { avatar: st.avatar, banner: st.banner, bio: st.bio, pronouns: st.pronouns };
          if (canNick) body.nickname = st.nickname.trim() || null;
          const fresh = await B.api.patch(`/api/servers/${s.id}/me`, body);
          B.servers.servers.set(fresh.id, fresh);
          await B.servers.loadMembers(s.id).catch(() => {});
          B.servers.changed();
          if (B.servers.activeChannel) B.servers.renderMessages();
          B.toast('Server profile saved');
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    dlg.box.classList.add('wide');
  },
};

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') B.profiles.closePop(); });
