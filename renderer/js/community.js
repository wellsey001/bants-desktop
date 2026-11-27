// Server extras on desktop: server emojis, polls, events, forum channels, rules and webhooks.
B.community = {
  events: new Map(), // serverId -> [event]

  init() {
    B.realtime.on((ev) => B.community.handle(ev));
  },

  handle(ev) {
    const S = B.servers;
    const C = B.community;
    switch (ev.type) {
      case 'server.emojis': {
        const s = S.servers.get(ev.serverId);
        if (s) s.emojis = ev.emojis;
        B.cemoji.remember(ev.emojis);
        break;
      }
      case 'server.event': {
        const list = (C.events.get(ev.serverId) || []).filter((e) => e.id !== ev.event.id);
        const old = (C.events.get(ev.serverId) || []).find((e) => e.id === ev.event.id);
        // The broadcast doesn't know your own RSVP; keep it from what we had.
        list.push({ ...ev.event, myRsvp: ev.event.myRsvp ?? old?.myRsvp ?? (ev.event.going.includes(B.store.me.id) ? 'going' : ev.event.interested.includes(B.store.me.id) ? 'interested' : null) });
        list.sort((a, b) => a.startsAt - b.startsAt);
        C.events.set(ev.serverId, list);
        C.redrawEvents?.();
        break;
      }
      case 'server.event.delete':
        C.events.set(ev.serverId, (C.events.get(ev.serverId) || []).filter((e) => e.id !== ev.eventId));
        C.redrawEvents?.();
        break;
      case 'server.event.reminder':
        B.toast(`${ev.title} · ${ev.body}`);
        window.desktop?.notify?.({ title: ev.title, body: `${ev.body} · ${S.servers.get(ev.serverId)?.name || ''}`, tag: `event-${ev.eventId}` });
        break;
      case 'channel.thread.create':
        if (S.channel(S.activeChannel)?.type === 'forum' && ev.thread.parentId === S.activeChannel) C.renderForum();
        break;
    }
  },

  // ───────────── server emojis ─────────────

  /** The open server's emojis, for the picker and :name: typing. */
  serverEmojis(serverId = B.servers.mode === 'servers' ? B.servers.channel(B.servers.activeChannel)?.serverId : null) {
    return serverId ? B.servers.servers.get(serverId)?.emojis || [] : [];
  },

  manageEmojis(s) {
    const can = has(s.permissions, P.MANAGE_EMOJIS);
    const grid = B.h('div.ce-grid');
    const count = B.h('div.ce-count');
    const status = B.h('div.ce-status');
    const input = B.h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, style: { display: 'none' } });
    const list = () => B.servers.servers.get(s.id)?.emojis || [];
    const draw = () => {
      count.textContent = `${list().length} / 50`;
      if (!list().length) { grid.replaceChildren(B.h('div.ce-empty', 'No server emojis yet. Everyone in the server can use these.')); return; }
      grid.replaceChildren(...list().map((e) => {
        const name = B.h('input.field.ce-name', { value: e.name, maxLength: 32, disabled: !can });
        name.onblur = async () => {
          if (name.value.trim() === e.name || !name.value.trim()) { name.value = e.name; return; }
          try { await B.api.patch(`/api/server-emojis/${e.id}`, { name: name.value.trim() }); } catch (err) { B.toast(err.message); name.value = e.name; }
        };
        name.onkeydown = (ev) => { if (ev.key === 'Enter') name.blur(); };
        return B.h('div.ce-item.chunky', B.cemoji.img(e, 48), name, e.animated ? B.h('span.ce-badge', 'GIF') : null,
          can ? B.h('button.icon-btn.flat.ce-del', { title: 'Delete', onclick: () => B.ui.confirm(`Delete :${e.name}:?`, 'Messages that used it will show :' + e.name + ': instead.', 'Delete', () => B.api.del(`/api/server-emojis/${e.id}`).catch((err) => B.toast(err.message))) }, '✕') : null);
      }));
    };
    input.onchange = async () => {
      const files = [...input.files];
      input.value = '';
      for (const f of files) {
        status.textContent = `Adding ${f.name}…`;
        try {
          const ready = await B.cemoji.prepare(f);
          const m = await B.api.upload(ready);
          let nm = f.name.replace(/\.\w+$/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || 'emoji';
          if (nm.length < 2) nm += '_1';
          await B.api.post(`/api/servers/${s.id}/emojis`, { name: nm, media: m.id });
        } catch (e) { B.toast(e.message); }
      }
      status.textContent = '';
    };
    const tick = setInterval(() => { if (!grid.isConnected) clearInterval(tick); else if (grid.dataset.n !== String(list().map((e) => e.id + e.name).join())) { grid.dataset.n = list().map((e) => e.id + e.name).join(); draw(); } }, 400);
    draw();
    const dlg = B.ui.modal(`${s.name} emojis`, B.h('div.ce-manage',
      B.h('p.ce-help', 'Up to 50 emojis that belong to the server. Everyone in it can use them in messages and reactions.'),
      B.h('div.ce-top', count, can ? B.h('button.btn', { onclick: () => input.click() }, '＋ Add emojis') : null),
      status, grid, input), [['Done', 'white', null]]);
    dlg.box.classList.add('wide');
  },

  // ───────────── polls ─────────────

  pollDialog(c) {
    const q = B.h('input.field', { placeholder: 'FIFA or COD tonight?', maxLength: 300 });
    const opts = B.h('div.poll-opts');
    const addOpt = (v = '') => {
      if (opts.children.length >= 10) return;
      opts.append(B.h('input.field', { placeholder: `Answer ${opts.children.length + 1}`, maxLength: 100, value: v }));
    };
    addOpt(); addOpt();
    const multi = B.h('input', { type: 'checkbox' });
    const hours = B.h('select.field', [[0, 'Never closes'], [1, '1 hour'], [24, '1 day'], [72, '3 days'], [168, '1 week']].map(([v, l]) => B.h('option', { value: v, selected: v === 24 }, l)));
    B.ui.modal('Make a poll', B.h('div', B.h('label', 'Question'), q, B.h('label', 'Answers'), opts,
      B.h('button.btn.white', { style: { marginTop: '6px' }, onclick: () => addOpt() }, '＋ Add answer'),
      B.h('label.pick-row', multi, 'Let people pick more than one'),
      B.h('label', 'Closes'), hours), [
      ['Cancel', 'white', null],
      ['Post poll', '', async () => {
        const options = [...opts.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean);
        if (!q.value.trim() || options.length < 2) { B.toast('Ask a question and give at least two answers'); return false; }
        try {
          const m = await B.api.post(`/api/channels/${c.id}/polls`, { question: q.value.trim(), options, multi: multi.checked, hours: Number(hours.value) });
          B.servers.put(c.id, [m]);
          B.servers.renderMessages();
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => q.focus(), 0);
  },

  renderPoll(m) {
    const p = m.poll;
    const me = B.store.me.id;
    const total = new Set(p.votes.flat()).size;
    const closed = p.endsAt && Date.now() > p.endsAt;
    const mine = p.votes.map((v) => v.includes(me));
    const max = Math.max(1, ...p.votes.map((v) => v.length));
    const vote = async (i) => {
      if (closed) return;
      let picks = mine.map((x, j) => (x ? j : -1)).filter((j) => j >= 0);
      if (p.multi) picks = picks.includes(i) ? picks.filter((j) => j !== i) : [...picks, i];
      else picks = picks.includes(i) ? [] : [i];
      try {
        const u = await B.api.post(`/api/channel-messages/${m.id}/vote`, { options: picks });
        B.servers.put(m.channelId, [u]);
        B.servers.renderMessages(true);
      } catch (e) { B.toast(e.message); }
    };
    return B.h('div.poll.chunky',
      B.h('div.poll-q', '📊 ', p.question),
      p.options.map((o, i) => B.h('button.poll-opt' + (mine[i] ? '.mine' : '') + (closed ? '.closed' : ''), { onclick: () => vote(i) },
        B.h('div.poll-bar', { style: { width: `${(p.votes[i].length / max) * 100}%` } }),
        B.h('span.poll-label', mine[i] ? '✓ ' : '', o),
        B.h('span.poll-n', String(p.votes[i].length)))),
      B.h('div.poll-foot', `${total} ${total === 1 ? 'vote' : 'votes'}`, p.multi ? ' · pick any' : '',
        closed ? ' · closed' : p.endsAt ? ` · closes ${new Date(p.endsAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''));
  },

  // ───────────── events ─────────────

  async loadEvents(serverId) {
    const list = await B.api.get(`/api/servers/${serverId}/events`);
    B.community.events.set(serverId, list);
    return list;
  },

  when(ts) {
    const d = new Date(ts);
    return d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  },

  async eventsDialog(s) {
    const C = B.community;
    const S = B.servers;
    const list = B.h('div.events', B.h('div.system', 'Loading…'));
    const can = has(s.permissions, P.MANAGE_SERVER);
    const draw = () => {
      const evs = C.events.get(s.id) || [];
      if (!evs.length) { list.replaceChildren(B.h('div.system', can ? 'No events yet. Make one for game night!' : 'No events coming up.')); return; }
      list.replaceChildren(...evs.map((e) => {
        const live = Date.now() >= e.startsAt;
        const vc = e.channelId ? S.channel(e.channelId) : null;
        const rsvp = (status) => async () => {
          try {
            const u = await B.api.request('PUT', `/api/events/${e.id}/rsvp`, { status: e.myRsvp === status ? null : status });
            const arr = (C.events.get(s.id) || []).map((x) => (x.id === u.id ? u : x));
            C.events.set(s.id, arr);
            draw();
          } catch (err) { B.toast(err.message); }
        };
        return B.h('div.event.chunky',
          B.h('div.event-when', live ? '🔴 Happening now' : `📅 ${C.when(e.startsAt)}`),
          B.h('div.event-title', e.title),
          e.description ? B.h('div.event-desc', e.description) : null,
          vc ? B.h('div.event-where', '🔊 ', vc.name) : e.location ? B.h('div.event-where', '📍 ', e.location) : null,
          B.h('div.event-foot',
            B.h('span', `${e.going.length} going${e.interested.length ? ` · ${e.interested.length} interested` : ''}`),
            B.h('span', { style: { flex: 1 } }),
            vc && live ? B.h('button.btn', { onclick: () => { B.$$('.modal-bg').forEach((x) => x.remove()); S.showVoice(vc.id); } }, 'Join') : null,
            B.h('button.btn' + (e.myRsvp === 'going' ? '' : '.white'), { onclick: rsvp('going') }, e.myRsvp === 'going' ? '✓ Going' : 'Going'),
            B.h('button.btn' + (e.myRsvp === 'interested' ? '' : '.white'), { onclick: rsvp('interested') }, e.myRsvp === 'interested' ? '★ Interested' : 'Interested'),
            can ? B.h('button.icon-btn.flat', { title: 'Edit', onclick: () => C.eventEditor(s, e) }, '✏️') : null,
            can ? B.h('button.icon-btn.flat', { title: 'Delete', onclick: () => B.ui.confirm(`Delete ${e.title}?`, 'Everyone who said they were going will lose it too.', 'Delete', () => B.api.del(`/api/events/${e.id}`).catch((err) => B.toast(err.message))) }, '🗑') : null));
      }));
    };
    C.redrawEvents = () => { if (list.isConnected) draw(); };
    const dlg = B.ui.modal(`Events in ${s.name}`, list, [['Close', 'white', null], can ? ['＋ New event', '', () => { C.eventEditor(s); return false; }] : null].filter(Boolean));
    dlg.box.classList.add('wide');
    try { await C.loadEvents(s.id); draw(); } catch (e) { list.replaceChildren(B.h('div.system', e.message)); }
  },

  eventEditor(s, e = null) {
    const C = B.community;
    const pad = (n) => String(n).padStart(2, '0');
    const local = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const start = e?.startsAt || (() => { const d = new Date(); d.setHours(20, 0, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); return d.getTime(); })();
    const title = B.h('input.field', { value: e?.title || '', placeholder: 'Game night', maxLength: 100 });
    const when = B.h('input.field', { type: 'datetime-local', value: local(start) });
    const hrs = B.h('select.field', [[0, 'No end time'], [1, '1 hour'], [2, '2 hours'], [3, '3 hours'], [5, '5 hours']].map(([v, l]) => B.h('option', { value: v, selected: e?.endsAt ? Math.round((e.endsAt - e.startsAt) / 3600e3) === v : v === 2 }, l)));
    const voices = s.channels.filter((c) => c.type === 'voice');
    const where = B.h('select.field', [B.h('option', { value: '' }, 'Somewhere else (type below)'), ...voices.map((c) => B.h('option', { value: c.id, selected: e?.channelId === c.id }, `🔊 ${c.name}`))]);
    const loc = B.h('input.field', { value: e?.location || '', placeholder: 'e.g. Dave’s house', maxLength: 100 });
    const desc = B.h('textarea.field', { rows: 3, maxLength: 1000 }, e?.description || '');
    B.ui.modal(e ? 'Edit event' : 'New event', B.h('div',
      B.h('label', 'Name'), title, B.h('label', 'Starts'), when, B.h('label', 'How long'), hrs,
      B.h('label', 'Where'), where, loc, B.h('label', 'Details'), desc), [
      ['Cancel', 'white', null],
      [e ? 'Save' : 'Create', '', async () => {
        const startsAt = new Date(when.value).getTime();
        const h = Number(hrs.value);
        const body = { title: title.value.trim(), startsAt, endsAt: h ? startsAt + h * 3600e3 : null, channelId: where.value ? Number(where.value) : null, location: loc.value, description: desc.value };
        try {
          if (e) await B.api.patch(`/api/events/${e.id}`, body);
          else await B.api.post(`/api/servers/${s.id}/events`, body);
          await C.loadEvents(s.id);
          C.redrawEvents?.();
        } catch (err) { B.toast(err.message); return false; }
      }],
    ]);
  },

  // ───────────── forum channels ─────────────

  renderForum() {
    const S = B.servers;
    const C = B.community;
    const c = S.channel(S.activeChannel);
    if (!c || c.type !== 'forum' || !S.forumEl) return;
    const s = S.serverOf(c);
    const can = has(c.permissions, P.CREATE_THREADS) && has(c.permissions, P.SEND_MESSAGES);
    const list = B.h('div.forum-list', B.h('div.system', 'Loading…'));
    S.forumEl.replaceChildren(
      B.h('div.forum-top',
        B.h('div', B.h('h2.brico', `💬 ${c.name}`), c.topic ? B.h('div.hint', c.topic) : null),
        can ? B.h('button.btn', { onclick: () => C.newPost(c) }, '＋ New post') : null),
      list);
    Promise.all([B.api.get(`/api/channels/${c.id}/threads`), B.api.get(`/api/channels/${c.id}/threads?archived=true`).catch(() => [])]).then(([open, old]) => {
      const posts = [...open, ...old].sort((a, b) => b.lastMessageId - a.lastMessageId);
      posts.forEach((t) => S.threads.set(t.id, t));
      if (!posts.length) { list.replaceChildren(B.h('div.system', can ? 'No posts yet. Start the first one!' : 'No posts yet.')); return; }
      list.replaceChildren(...posts.map((t) => {
        const f = t.firstMessage;
        const author = f?.author;
        const img = f?.attachments?.find((a) => a.mime.startsWith('image/'));
        return B.h('div.forum-post.chunky', { onclick: () => S.openChannel(t.id) },
          B.h('div.fp-main',
            B.h('div.fp-title', t.name, t.locked ? ' 🔒' : '', t.archived ? B.h('span.fp-tag', 'archived') : null),
            f ? B.h('div.fp-body', author ? B.h('b', `${S.shown(author)}: `) : null, S.plain(f.body, s.id).slice(0, 200)) : null,
            B.h('div.fp-foot', `💬 ${Math.max(0, (t.messageCount || 1) - 1)} ${t.messageCount === 2 ? 'reply' : 'replies'} · ${B.clock(t.createdAt || f?.createdAt || Date.now())}`)),
          img ? B.h('img.fp-img', { src: B.api.mediaUrl(img.id), alt: '' }) : null);
      }));
    }).catch((e) => list.replaceChildren(B.h('div.system', e.message)));
  },

  newPost(c) {
    const S = B.servers;
    const title = B.h('input.field', { placeholder: 'What’s it about?', maxLength: 100 });
    const body = B.h('textarea.field', { rows: 6, maxLength: 4000, placeholder: 'Say more…' });
    let attach = null;
    const pic = B.h('button.btn.white', { onclick: () => B.profiles.pickImage((id) => { attach = id; pic.textContent = '🖼 Picture added'; }) }, '🖼 Add a picture');
    B.ui.modal(`New post in ${c.name}`, B.h('div', B.h('label', 'Title'), title, B.h('label', 'Post'), body, pic), [
      ['Cancel', 'white', null],
      ['Post', '', async () => {
        if (!title.value.trim() || (!body.value.trim() && !attach)) { B.toast('Give it a title and say something'); return false; }
        try {
          const t = await B.api.post(`/api/channels/${c.id}/threads`, { name: title.value.trim(), body: B.cemoji.expand(S.withMentions(c.serverId, body.value.trim()), c.serverId), attachments: attach ? [attach] : [] });
          S.threads.set(t.id, t);
          S.openChannel(t.id);
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => title.focus(), 0);
  },

  // ───────────── rules and welcome ─────────────

  rulesGate(s) {
    if (s.rulesAccepted || B.community.gating === s.id) return;
    B.community.gating = s.id;
    const dlg = B.ui.modal(`Welcome to ${s.name}!`, B.h('div.rules-gate',
      s.welcome ? B.h('p', s.welcome) : null,
      B.h('label', 'Server rules'),
      B.h('div.rules-text.chunky', s.rules),
      B.h('div.hint', 'You can read everything now. Accept the rules to post, react and join in.')), [
      ['Not now', 'white', () => { B.community.gating = null; }],
      ['I accept', '', async () => {
        try {
          await B.api.post(`/api/servers/${s.id}/accept-rules`);
          const fresh = await B.api.get(`/api/servers/${s.id}`);
          B.servers.servers.set(fresh.id, fresh);
          B.servers.changed();
          B.servers.renderComposer();
        } catch (e) { B.toast(e.message); return false; }
        B.community.gating = null;
      }],
    ]);
    dlg.box.classList.add('wide');
  },

  rulesEditor(s) {
    const rules = B.h('textarea.field', { rows: 8, maxLength: 4000, placeholder: '1. Be nice\n2. No spam\n3. Keep it legal' }, s.rules || '');
    const welcome = B.h('textarea.field', { rows: 2, maxLength: 1000, placeholder: 'Hiya! Grab a role and say hello in #general.' }, s.welcome || '');
    const req = B.h('input', { type: 'checkbox', checked: s.requireRules });
    B.ui.modal('Rules & welcome', B.h('div', B.h('label', 'Welcome message'), welcome, B.h('label', 'Rules'), rules,
      B.h('label.pick-row', req, 'New members must accept the rules before they can post')), [
      ['Cancel', 'white', null],
      ['Save', '', async () => {
        try {
          await B.api.request('PUT', `/api/servers/${s.id}/rules`, { rules: rules.value, welcome: welcome.value, requireRules: req.checked });
          const fresh = await B.api.get(`/api/servers/${s.id}`);
          B.servers.servers.set(fresh.id, fresh);
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
  },

  // ───────────── webhooks ─────────────

  async webhooksDialog(c) {
    const list = B.h('div', B.h('div.system', 'Loading…'));
    const draw = async () => {
      try {
        const hooks = await B.api.get(`/api/channels/${c.id}/webhooks`);
        list.replaceChildren(...(hooks.length ? hooks.map((h) => B.h('div.hook.chunky',
          B.h('div.hook-top', B.h('b', `🤖 ${h.name}`), B.h('span', { style: { flex: 1 } }),
            B.h('button.btn.white', { onclick: () => { navigator.clipboard.writeText(h.url); B.toast('Webhook URL copied'); } }, 'Copy URL'),
            B.h('button.icon-btn.flat', { title: 'New URL (the old one stops working)', onclick: () => B.api.patch(`/api/webhooks/${h.id}`, { newToken: true }).then(draw).catch((e) => B.toast(e.message)) }, '♻️'),
            B.h('button.icon-btn.flat', { title: 'Delete', onclick: () => B.ui.confirm(`Delete ${h.name}?`, 'Anything using its URL will stop posting.', 'Delete', () => B.api.del(`/api/webhooks/${h.id}`).then(draw).catch((e) => B.toast(e.message))) }, '🗑')),
          B.h('code.hook-url', h.url))) : [B.h('div.system', 'No webhooks yet.')]));
      } catch (e) { list.replaceChildren(B.h('div.system', e.message)); }
    };
    const name = B.h('input.field', { placeholder: 'Unraid', maxLength: 80 });
    const dlg = B.ui.modal(`Webhooks for #${c.name}`, B.h('div',
      B.h('p.hint', 'Let other apps post here: Unraid notifications, game servers, GitHub, Home Assistant… Anything that can send to a Discord webhook works: paste the URL where it asks for one.'),
      list, B.h('label', 'New webhook'), B.h('div', { style: { display: 'flex', gap: '8px' } }, name,
        B.h('button.btn', { onclick: async () => {
          try { await B.api.post(`/api/channels/${c.id}/webhooks`, { name: name.value.trim() || 'Webhook' }); name.value = ''; draw(); } catch (e) { B.toast(e.message); }
        } }, 'Create'))), [['Done', 'white', null]]);
    dlg.box.classList.add('wide');
    draw();
  },

  // ───────────── search ─────────────

  searchDialog(s) {
    const S = B.servers;
    let everywhere = false;
    const input = B.h('input.field', { placeholder: 'Search messages', maxLength: 100 });
    const scope = B.h('div.filters', { style: { padding: 0 } });
    const results = B.h('div.search-results', B.h('div.system', 'Type at least two letters.'));
    let timer;
    const run = async () => {
      const q = input.value.trim();
      if (q.length < 2) { results.replaceChildren(B.h('div.system', 'Type at least two letters.')); return; }
      results.replaceChildren(B.h('div.system', 'Searching…'));
      try {
        const list = await B.api.get((everywhere ? '/api/servers-search?q=' : `/api/servers/${s.id}/search?q=`) + encodeURIComponent(q));
        if (!list.length) { results.replaceChildren(B.h('div.system', 'Nothing found.')); return; }
        results.replaceChildren(...list.map((m) => {
          const srv = S.servers.get(m.serverId);
          const ch = S.channel(m.channelId) || S.threads.get(m.channelId);
          return B.h('div.search-hit.chunky', { onclick: () => { B.$$('.modal-bg').forEach((x) => x.remove()); if (srv && S.openServer !== srv.id) S.open(srv.id); setTimeout(() => S.openChannel(m.channelId), 300); } },
            B.h('div.sh-where', everywhere ? `${srv?.name || 'Server'} · ` : '', ch ? `#${ch.name}` : 'a thread', ' · ', B.clock(m.createdAt)),
            B.h('div.sh-who', S.shown(m.author) || 'Someone'),
            B.h('div.sh-body', S.plain(m.body, m.serverId).slice(0, 240)));
        }));
      } catch (e) { results.replaceChildren(B.h('div.system', e.message)); }
    };
    const drawScope = () => scope.replaceChildren(
      B.h('button.chip' + (!everywhere ? '.on' : ''), { onclick: () => { everywhere = false; drawScope(); run(); } }, `In ${s.name}`),
      B.h('button.chip' + (everywhere ? '.on' : ''), { onclick: () => { everywhere = true; drawScope(); run(); } }, 'All my servers'));
    drawScope();
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 300); };
    const dlg = B.ui.modal('Search', B.h('div', input, scope, results), [['Close', 'white', null]]);
    dlg.box.classList.add('wide');
    setTimeout(() => input.focus(), 0);
  },

  // ───────────── voice messages ─────────────

  recording: null, // { rec, chunks, stream, channelId, started }

  async toggleRecording(c) {
    const C = B.community;
    if (C.recording) return C.stopRecording(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: B.devices.constraints(false).audio });
      const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 48000 });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.start();
      C.recording = { rec, chunks, stream, channelId: c.id, started: Date.now() };
      B.servers.renderComposer({ keepText: true });
      // Esc cancels.
      C.escRec = (e) => { if (e.key === 'Escape') C.stopRecording(false); };
      document.addEventListener('keydown', C.escRec);
      // Five minutes is plenty.
      C.recTimer = setTimeout(() => C.stopRecording(true), 5 * 60_000);
      B.toast('Recording… click ⏺ to send, Esc to cancel');
    } catch {
      B.toast("Couldn't use your microphone");
    }
  },

  async stopRecording(send) {
    const C = B.community;
    const r = C.recording;
    if (!r) return;
    C.recording = null;
    clearTimeout(C.recTimer);
    document.removeEventListener('keydown', C.escRec);
    const done = new Promise((res) => { r.rec.onstop = res; });
    r.rec.stop();
    await done;
    r.stream.getTracks().forEach((t) => t.stop());
    B.servers.renderComposer({ keepText: true });
    if (!send || Date.now() - r.started < 700) return;
    try {
      const file = new File([new Blob(r.chunks, { type: 'audio/webm' })], 'voice-message.webm', { type: 'audio/webm' });
      const up = await B.api.upload(file);
      const m = await B.api.post(`/api/channels/${r.channelId}/messages`, { attachments: [up.id], clientId: B.uuid() });
      B.servers.put(r.channelId, [m]);
      if (B.servers.activeChannel === r.channelId) B.servers.renderMessages();
      B.sounds.play('sent');
    } catch (e) { B.toast(e.message); }
  },
};
