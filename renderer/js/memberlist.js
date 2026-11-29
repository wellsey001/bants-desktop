// The server member list's extras: the right-click menu on a person, and the categories editor
// (roles shown as their own section, in an order you choose).

B.memberlist = {
  /** Hoisted roles in member-list order: the chosen order first, then by the role hierarchy. */
  categories(s) {
    return s.roles.filter((r) => r.hoist && !r.isDefault)
      .sort((a, b) => (a.listOrder ?? 1e9) - (b.listOrder ?? 1e9) || b.position - a.position);
  },

  // ───────────── right-click menu ─────────────

  menu(e, s, m) {
    e.preventDefault();
    const S = B.servers;
    const me = B.store.me.id;
    const self = m.user.id === me;
    const p = s.permissions;
    const myTop = S.topPosition(s, me, s.me?.roleIds || []);
    const above = !self && myTop > S.topPosition(s, m.user.id, m.roleIds);
    const canRoles = has(p, P.MANAGE_ROLES) && s.roles.some((r) => !r.isDefault && r.position < myTop);
    const canNick = self ? has(p, P.CHANGE_NICKNAME) || has(p, P.MANAGE_NICKNAMES) : has(p, P.MANAGE_NICKNAMES) && above;
    const canTimeout = has(p, P.TIMEOUT_MEMBERS) && above;
    const header = B.h('div.menu-head', B.avatar(m.user.displayName, S.avatarOf(m), 30),
      B.h('div', B.h('b', S.shown(m)), B.h('div', '@' + m.user.username)));
    B.ui.menu(e.clientX, e.clientY, [
      ['👤', 'View profile', () => B.profiles.open(s.id, m.user.id, e)],
      !self ? ['💬', 'Message', () => B.memberlist.message(m.user.id)] : null,
      S.composerEl?.isConnected ? ['@', 'Mention', () => B.memberlist.mention(m)] : null,
      ['📋', 'Copy username', () => { navigator.clipboard.writeText(m.user.username); B.toast('Copied'); }],
      canNick ? ['✏️', self ? 'Change my nickname' : 'Change nickname', () => B.memberlist.nickname(s, m)] : null,
      canRoles ? ['🏷️', 'Roles and categories…', () => B.memberlist.roles(s, m)] : null,
      canTimeout ? (m.timeoutUntil
        ? ['⏳', 'End timeout', () => B.memberlist.update(s, m, { timeoutUntil: null })]
        : ['⏳', 'Timeout…', () => B.memberlist.timeout(s, m)]) : null,
      has(p, P.KICK_MEMBERS) && above ? ['👢', `Kick ${S.shown(m)}`, () => B.ui.confirm(`Kick ${S.shown(m)}?`, 'They can come back if someone invites them again.', 'Kick', async () => {
        try { await B.api.del(`/api/servers/${s.id}/members/${m.user.id}`); } catch (err) { B.toast(err.message); }
      })] : null,
      has(p, P.BAN_MEMBERS) && above ? ['🔨', `Ban ${S.shown(m)}`, () => S.banDialog(s, m)] : null,
      has(p, P.MANAGE_ROLES) ? ['🗂️', 'Edit member list categories', () => B.memberlist.editCategories(s)] : null,
    ], { header });
  },

  async message(userId) {
    try {
      const c = await B.store.startDirect(userId);
      B.servers.setMode('chats');
      B.ui.openChat(c.id);
    } catch (e) { B.toast(e.message); }
  },

  mention(m) {
    const box = B.servers.composerEl?.querySelector('textarea');
    if (!box) return;
    const at = `@${m.user.username} `;
    const pos = box.selectionStart ?? box.value.length;
    const before = box.value.slice(0, pos);
    box.setRangeText((before && !/\s$/.test(before) ? ' ' : '') + at, pos, box.selectionEnd ?? pos, 'end');
    box.dispatchEvent(new Event('input'));
    box.focus();
  },

  async update(s, m, body) {
    try {
      const u = await B.api.patch(`/api/servers/${s.id}/members/${m.user.id}`, body);
      const list = B.servers.members.get(s.id) || [];
      B.servers.members.set(s.id, list.map((x) => (x.user.id === m.user.id ? u : x)));
      B.servers.renderMembers();
      B.servers.renderMessages();
      return true;
    } catch (e) { B.toast(e.message); return false; }
  },

  nickname(s, m) {
    const nick = B.h('input.field', { value: m.nickname || '', maxLength: 32, placeholder: m.user.displayName });
    B.ui.modal('Nickname in ' + s.name, B.h('div', B.h('div.hint', 'Only shows in this server. Leave it empty to use their normal name.'), nick), [
      ['Cancel', 'white', null],
      ['Save', '', async () => (await B.memberlist.update(s, m, { nickname: nick.value.trim() || null })) || false],
    ]);
    setTimeout(() => nick.focus(), 0);
  },

  timeout(s, m) {
    B.ui.modal(`Timeout ${B.servers.shown(m)}`, B.h('div',
      B.h('div.hint', "They can read but can't send messages, react or speak in voice until it ends."),
      B.h('div.chip-row', [[10, '10 mins'], [60, '1 hour'], [1440, '1 day'], [10080, '1 week']].map(([mins, l]) => B.h('button.chip', {
        onclick: async () => { if (await B.memberlist.update(s, m, { timeoutUntil: Date.now() + mins * 60_000 })) B.$('.modal-bg')?.remove(); },
      }, l)))), [['Cancel', 'white', null]]);
  },

  /** Tick the roles they have. Categories are marked, so it's clear where they'll show. */
  roles(s, m) {
    const S = B.servers;
    const myTop = S.topPosition(s, B.store.me.id, s.me?.roleIds || []);
    const boxes = s.roles.filter((r) => !r.isDefault).sort((a, b) => b.position - a.position).map((r) => {
      const box = B.h('input', { type: 'checkbox', checked: m.roleIds.includes(r.id), disabled: !(r.position < myTop) });
      box.dataset.role = r.id;
      return B.h('label.pick-row', box, B.h('span.role-dot', { style: { background: r.colour != null ? '#' + r.colour.toString(16).padStart(6, '0') : 'var(--muted)' } }),
        B.h('span', { style: { flex: 1 } }, r.name), r.hoist ? B.h('span.tag', 'Category') : null);
    });
    B.ui.modal(`${S.shown(m)}'s roles`, B.h('div',
      boxes.length ? boxes : B.h('div.system', 'No roles yet.'),
      B.h('button.btn.white', { style: { marginTop: '10px' }, onclick: () => { B.$('.modal-bg')?.remove(); B.memberlist.editCategories(s); } }, '🗂️ Edit member list categories')), [
      ['Cancel', 'white', null],
      ['Save', '', async () => (await B.memberlist.update(s, m, { roleIds: boxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => Number(b.dataset.role)) })) || false],
    ]);
  },

  // ───────────── categories editor ─────────────

  /** The fixed sections' names and emojis (server creator, everyone else online, offline). */
  fixed(s) {
    const f = s.memberList || {};
    return {
      owner: { label: f.owner?.label || 'Server creator', emoji: f.owner?.emoji || null },
      online: { label: f.online?.label || 'Online', emoji: f.online?.emoji || null },
      offline: { label: f.offline?.label || 'Offline', emoji: f.offline?.emoji || null },
    };
  },

  /** A small button showing a section's emoji; click to pick one (custom ones too) or take it off. */
  emojiButton(get, set) {
    const btn = B.h('button.cat-emoji', { type: 'button' });
    const draw = () => {
      const e = get();
      btn.title = e ? 'Change or remove the emoji' : 'Add an emoji';
      fill(btn, e ? B.cemoji.label(e, 20) : B.h('span.cat-emoji-add', '＋😀'));
    };
    const pick = (x, y) => B.ui.emojiPopup(x, y, (e) => { set(e); draw(); }, { custom: true });
    btn.onclick = (ev) => {
      const r = btn.getBoundingClientRect();
      if (!get()) return pick(r.left, r.bottom + 6);
      B.ui.menu(r.left, r.bottom + 6, [
        ['😀', 'Change emoji', () => pick(r.left, r.bottom + 6)],
        ['✕', 'Remove emoji', () => { set(null); draw(); }],
      ]);
      ev.stopPropagation();
    };
    draw();
    return btn;
  },

  editCategories(s) {
    const S = B.servers;
    const M = B.memberlist;
    const members = S.members.get(s.id) || [];
    const countIn = (id) => members.filter((m) => m.roleIds.includes(id)).length;
    // Working copies.
    let cats = M.categories(s).map((r) => ({ id: r.id, name: r.name, was: r.name, colour: r.colour, emoji: r.listEmoji || null }));
    const fixed = M.fixed(s);
    const list = B.h('div.cat-edit');
    const newName = B.h('input.field', { placeholder: 'New category, e.g. Admins', maxLength: 100 });
    const existing = B.h('select.field');
    const chips = B.h('div.chip-row');
    let dragging = null;

    // A fixed section (server creator / everyone else / offline): its emoji and name, but it can't move.
    const fixedRow = (key, placeholder, hint) => {
      const name = B.h('input.field', { value: fixed[key].label, maxLength: 40, placeholder, oninput: () => { fixed[key].label = name.value; } });
      return B.h('div.cat-row.fixed', B.h('span.cat-grip', key === 'owner' ? S.OWNER_MARK : '·'),
        M.emojiButton(() => fixed[key].emoji, (e) => { fixed[key].emoji = e; }), name, B.h('span.hint', hint));
    };

    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const draw = () => {
      fill(chips, ['Admins', 'Mods', 'Members', 'VIPs', 'Bots'].filter((n) => !cats.some((c) => same(c.name, n)))
        .map((n) => B.h('button.chip', { onclick: () => { newName.value = n; add(); } }, '＋ ' + n)));
      const unused = s.roles.filter((r) => !r.isDefault && !cats.some((c) => c.id === r.id));
      existing.replaceChildren(B.h('option', { value: '' }, unused.length ? 'Show an existing role as a category…' : 'Every role is already a category'),
        ...unused.map((r) => B.h('option', { value: r.id }, r.name)));
      existing.disabled = !unused.length;
      list.replaceChildren(
        fixedRow('owner', 'Server creator', 'always at the top'),
        ...cats.map((c, i) => {
          const name = B.h('input.field', { value: c.name, maxLength: 100, oninput: () => { c.name = name.value; } });
          const row = B.h('div.cat-row', { draggable: true },
            B.h('span.cat-grip', { title: 'Drag to move' }, '⠿'),
            M.emojiButton(() => c.emoji, (e) => { c.emoji = e; }),
            B.h('span.role-dot', { style: { background: c.colour != null ? '#' + c.colour.toString(16).padStart(6, '0') : 'var(--muted)' } }),
            name,
            B.h('span.hint', c.isNew ? 'new' : `${countIn(c.id)} ${countIn(c.id) === 1 ? 'person' : 'people'}`),
            B.h('button.icon-btn.flat', { title: 'Move up', disabled: i === 0, onclick: () => { [cats[i - 1], cats[i]] = [cats[i], cats[i - 1]]; draw(); } }, '↑'),
            B.h('button.icon-btn.flat', { title: 'Move down', disabled: i === cats.length - 1, onclick: () => { [cats[i + 1], cats[i]] = [cats[i], cats[i + 1]]; draw(); } }, '↓'),
            B.h('button.icon-btn.flat', { title: 'Remove from the member list (the role stays)', onclick: () => { cats.splice(i, 1); draw(); } }, '✕'));
          // Only drag from the row itself, so typing in the name box still works.
          name.addEventListener('mousedown', () => { row.draggable = false; });
          name.addEventListener('blur', () => { row.draggable = true; });
          row.addEventListener('dragstart', (e) => { dragging = c; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
          row.addEventListener('dragend', () => { dragging = null; draw(); });
          row.addEventListener('dragover', (e) => {
            if (!dragging || dragging === c) return;
            e.preventDefault();
            const from = cats.indexOf(dragging);
            const r = row.getBoundingClientRect();
            let to = i + (e.clientY > r.top + r.height / 2 ? 1 : 0);
            if (from < to) to--;
            if (from === to) return;
            cats.splice(from, 1);
            cats.splice(to, 0, dragging);
            draw();
          });
          return row;
        }),
        fixedRow('online', 'Online', 'everyone else online'),
        fixedRow('offline', 'Offline', 'everyone offline'));
    };
    existing.addEventListener('change', () => {
      const r = s.roles.find((x) => x.id === Number(existing.value));
      if (r) { cats.push({ id: r.id, name: r.name, was: r.name, colour: r.colour, emoji: r.listEmoji || null }); draw(); }
    });
    const add = () => {
      const n = newName.value.trim();
      if (!n) return;
      newName.value = '';
      if (cats.some((c) => same(c.name, n))) return B.toast(`${n} is already a category`);
      // A role with that name already? Use it rather than making a second one.
      const r = s.roles.find((x) => !x.isDefault && same(x.name, n));
      cats.push(r ? { id: r.id, name: r.name, was: r.name, colour: r.colour, emoji: r.listEmoji || null } : { name: n, colour: null, isNew: true, emoji: null });
      draw();
    };
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    draw();

    B.ui.modal('Member list categories', B.h('div.cat-editor',
      B.h('div.hint', 'Categories are roles shown as their own section in the member list. Drag them (or use the arrows) into the order you want, rename anything, and tap ＋😀 to give a section an emoji, your own custom ones included. People show under the highest category they’re in while they’re online.'),
      list,
      B.h('div.row-in', newName, B.h('button.btn', { onclick: add }, 'Add')),
      chips,
      existing,
      B.h('div.hint', 'To put someone in a category, right-click them in the member list → Roles and categories. Change what a category can do in Server settings → Roles.')), [
      ['Cancel', 'white', null],
      ['Save', '', async () => {
        try {
          for (const c of cats) {
            if (c.isNew) {
              const r = await B.api.post(`/api/servers/${s.id}/roles`, { name: c.name.trim() || 'New category', hoist: true, permissions: 0 });
              c.id = r.id; c.isNew = false;
            } else if (c.name.trim() && c.name.trim() !== c.was) {
              await B.api.patch(`/api/roles/${c.id}`, { name: c.name.trim() });
            }
          }
          await B.api.put(`/api/servers/${s.id}/member-list`, {
            order: cats.map((c) => c.id),
            emojis: Object.fromEntries(cats.map((c) => [c.id, c.emoji || null])),
            owner: { label: fixed.owner.label.trim(), emoji: fixed.owner.emoji },
            online: { label: fixed.online.label.trim(), emoji: fixed.online.emoji },
            offline: { label: fixed.offline.label.trim(), emoji: fixed.offline.emoji },
          });
          B.toast('Member list updated');
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
  },
};
