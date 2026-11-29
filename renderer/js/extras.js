// Extras: translate a message, "Catch me up", voice notes as text (all need the server's AI
// switched on), scheduled messages, and clearing notifications you've read on another device.

// ───────────── AI ─────────────
B.ai = {
  translations: new Map(), // "c12" / "s34" → { text, open }
  transcripts: new Map(), // mediaId → text | Promise

  features: () => B.store.serverInfo?.ai || {},
  /** The language to translate into: the computer's own. */
  lang: () => (navigator.language || 'en').slice(0, 2).toLowerCase(),

  /** "Translate" in a message menu. kind: 'c' (chat) or 's' (server channel). */
  async translate(kind, m) {
    const key = kind + m.id;
    const have = B.ai.translations.get(key);
    if (have) { have.open = !have.open; return B.ai.redraw(kind, m); }
    B.ai.translations.set(key, { text: '', open: true, loading: true });
    B.ai.redraw(kind, m);
    try {
      const r = await B.api.post(kind === 'c' ? `/api/messages/${m.id}/translate` : `/api/channel-messages/${m.id}/translate`, { to: B.ai.lang() });
      B.ai.translations.set(key, { text: r.text, open: true });
    } catch (e) {
      B.ai.translations.delete(key);
      B.toast(e.message);
    }
    B.ai.redraw(kind, m);
  },
  redraw(kind, m) {
    if (kind === 'c') B.store.changed('messages', m.conversationId);
    else if (m.channelId === B.servers.activeChannel) B.servers.renderMessages();
  },
  /** The translation shown under a message (or nothing). */
  under(kind, id) {
    const t = B.ai.translations.get(kind + id);
    if (!t?.open) return null;
    return B.h('div.translation', B.h('span.tr-tag', '🌐 Translated'), t.loading ? B.h('span.tr-text', ' …') : B.h('span.tr-text', ' ' + t.text));
  },

  /** "Show text" under a voice note. */
  transcriptBit(mediaId) {
    if (!B.ai.features().transcribe) return null;
    const box = B.h('div.transcript');
    const draw = () => {
      const t = B.ai.transcripts.get(mediaId);
      if (typeof t === 'string') return box.replaceChildren(B.h('span', t || '(no words heard)'));
      box.replaceChildren(B.h('button.link', {
        disabled: !!t,
        onclick: async (e) => {
          e.stopPropagation();
          const p = B.api.post(`/api/media/${mediaId}/transcribe`, {});
          B.ai.transcripts.set(mediaId, p);
          draw();
          try { B.ai.transcripts.set(mediaId, (await p).text); } catch (err) { B.ai.transcripts.delete(mediaId); B.toast(err.message); }
          draw();
        },
      }, t ? 'Listening…' : '📝 Show text'));
    };
    draw();
    return box;
  },

  /** "Catch me up": a short summary of what you missed. kind: 'c' or 's'. */
  async catchUp(kind, id, where) {
    const body = B.h('div.catchup', B.h('div.system', '✨ Reading what you missed…'));
    B.ui.modal(`Catch me up · ${where}`, body, [['Done', '', null]]);
    try {
      const r = await B.api.post(kind === 'c' ? `/api/conversations/${id}/catch-up` : `/api/channels/${id}/catch-up`, {});
      if (!r.summary) return body.replaceChildren(B.h('div.system', 'Nothing here yet.'));
      body.replaceChildren(
        B.h('div.hint', r.unread ? `${r.unread} message${r.unread === 1 ? '' : 's'} you hadn’t read` : 'You’re up to date, so here’s the latest'),
        ...r.summary.split('\n').filter((l) => l.trim()).map((l) => B.h('p.cu-line', l.trim())),
        B.h('div.hint', 'Written by AI, so it might get things wrong.'));
    } catch (e) {
      body.replaceChildren(B.h('div.err', e.message));
    }
  },
  catchUpButton(kind, id, where) {
    if (!B.ai.features().catchUp) return ''; // (not null: headers use replaceChildren, which would print "null")
    return B.h('button.icon-btn', { title: 'Catch me up (AI summary)', onclick: () => B.ai.catchUp(kind, id, where) }, '✨');
  },
};

// ───────────── scheduled messages ─────────────
B.sched = {
  list: [],

  async load() {
    try { B.sched.list = await B.api.get('/api/me/scheduled'); } catch { B.sched.list = []; }
    B.sched.changed();
  },
  handle(ev) {
    if (ev.type === 'scheduled.changed') {
      B.sched.list = [...B.sched.list.filter((s) => s.id !== ev.scheduled.id), ev.scheduled].sort((a, b) => a.sendAt - b.sendAt);
      B.sched.changed();
    } else if (ev.type === 'scheduled.removed') {
      B.sched.list = B.sched.list.filter((s) => s.id !== ev.id);
      if (ev.failed) B.toast(`A scheduled message couldn’t be sent: ${ev.failed}`);
      B.sched.changed();
    } else if (ev.type === 'ready') B.sched.load();
  },
  changed() {
    for (const el of document.querySelectorAll('[data-sched]')) B.sched.fillBanner(el);
  },
  forTarget: (t) => B.sched.list.filter((s) => (t.conversationId ? s.conversationId === t.conversationId : s.channelId === t.channelId)),

  /** "🕒 2 scheduled" above the message box, when there are some. */
  banner(target) {
    const el = B.h('div.sched-banner', { dataset: { sched: target.conversationId ? 'c' + target.conversationId : 's' + target.channelId } });
    el._target = target;
    B.sched.fillBanner(el);
    return el;
  },
  fillBanner(el) {
    const n = B.sched.forTarget(el._target).length;
    el.replaceChildren(...(n ? [B.h('button.link', { onclick: () => B.sched.manage(el._target) }, `🕒 ${n} scheduled message${n === 1 ? '' : 's'}`)] : []));
  },

  /** When should it go? Quick picks, or any date and time. */
  dialog(target, text, onDone) {
    const box = B.h('textarea.field', { rows: 3, maxLength: 4000, placeholder: 'Your message' }, text || '');
    const pad = (n) => String(n).padStart(2, '0');
    const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const at = (h, m = 0, days = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); if (d < new Date() && !days) d.setDate(d.getDate() + 1); return d; };
    const when = B.h('input.field', { type: 'datetime-local', value: local(new Date(Date.now() + 3600_000)), min: local(new Date()) });
    const quick = [
      ['In 1 hour', () => new Date(Date.now() + 3600_000)],
      ['Tonight 8pm', () => at(20)],
      ['Tomorrow 9am', () => at(9, 0, 1)],
      ['Monday 9am', () => { const d = at(9); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return d; }],
    ];
    const chips = B.h('div.filters', { style: { padding: 0, flexWrap: 'wrap' } }, quick.map(([l, f]) => B.h('button.chip', { onclick: () => { when.value = local(f()); } }, l)));
    B.ui.modal('Schedule a message', B.h('div.sched-dialog',
      B.h('div.hint', `Sends to ${target.name} at the time you pick, even if your computer’s off.`),
      box, B.h('label', 'When'), chips, when), [
      ['Cancel', 'white', null],
      ['Schedule', '', async () => {
        const sendAt = new Date(when.value).getTime();
        try {
          await B.api.post(target.conversationId ? `/api/conversations/${target.conversationId}/scheduled` : `/api/channels/${target.channelId}/scheduled`, { body: box.value, sendAt });
          B.toast(`Scheduled for ${new Date(sendAt).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
          onDone?.();
        } catch (e) { B.toast(e.message); return false; }
      }],
    ]);
    setTimeout(() => box.focus(), 0);
  },

  /** The list for one chat: edit, send now, cancel. */
  manage(target) {
    const list = B.h('div.sched-list');
    const draw = () => {
      const items = B.sched.forTarget(target);
      if (!items.length) return list.replaceChildren(B.h('div.system', 'Nothing scheduled here.'));
      list.replaceChildren(...items.map((s) => B.h('div.sched-item',
        B.h('div.sched-when', '🕒 ' + new Date(s.sendAt).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })),
        B.h('div.sched-body', s.body),
        B.h('div.sched-acts',
          B.h('button.btn.white', { onclick: async () => { try { await B.api.post(`/api/scheduled/${s.id}/send`, {}); } catch (e) { B.toast(e.message); } setTimeout(draw, 300); } }, 'Send now'),
          B.h('button.btn.white', { onclick: async () => { try { await B.api.del(`/api/scheduled/${s.id}`); } catch (e) { B.toast(e.message); } setTimeout(draw, 300); } }, 'Cancel')))));
    };
    draw();
    B.ui.modal('Scheduled messages', list, [['Done', '', null]]);
  },

  button(target, getText, clear) {
    return B.h('button.icon-btn.picker-btn', { title: 'Schedule a message', onclick: () => B.sched.dialog(target, getText(), clear) }, '⏰');
  },
};

// ───────────── notifications you've already read elsewhere ─────────────
B.notifyClear = {
  shown: new Map(), // tag → newest message id we notified about
  clear(tag) {
    if (!B.notifyClear.shown.has(tag)) return;
    B.notifyClear.shown.delete(tag);
    window.desktop?.clearNotifications?.(tag);
  },
  start() {
    B.realtime.on((ev) => {
      const me = B.store.me?.id;
      // Read up to (or past) what we popped up for, on any of your devices → tidy it away here.
      if (ev.type === 'receipt' && ev.userId === me) {
        const tag = String(ev.conversationId);
        if (ev.lastRead >= (B.notifyClear.shown.get(tag) ?? Infinity)) B.notifyClear.clear(tag);
      }
      if (ev.type === 'channel.read') { B.notifyClear.shown.set('ch' + ev.channelId, 1); B.notifyClear.clear('ch' + ev.channelId); }
    });
  },
};

B.extras = {
  start() {
    B.realtime.on((ev) => B.sched.handle(ev));
    B.sched.load();
    B.notifyClear.start();
  },
};
