// Drawing the messages in a chat: bubbles, photos, polls, maps, reactions and ticks.
B.msgs = {
  seen: new Map(), // convId -> Set of message ids already drawn (new arrivals get slapped on)

  /** Redraws the message list, keeping your scroll position sensible. */
  render(container, conv) {
    const s = B.store;
    const list = [...(s.messages.get(conv.id) || []), ...(s.pending.get(conv.id) || [])];
    const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;
    const oldHeight = container.scrollHeight;
    const oldTop = container.scrollTop;
    const firstBefore = container.dataset.first;

    const seen = B.msgs.seen.get(conv.id);
    const fresh = new Set();
    if (seen) for (const m of list) if (!seen.has(m.id) && m.senderId !== s.me.id && Date.now() - m.createdAt < 15_000) fresh.add(m.id);
    B.msgs.seen.set(conv.id, new Set(list.map((m) => m.id)));

    const frag = document.createDocumentFragment();
    if (s.hasMore.get(conv.id)) frag.append(B.h('div.system', 'Scroll up for older messages'));
    let lastDay = '';
    list.forEach((m, i) => {
      const day = new Date(m.createdAt).toDateString();
      if (day !== lastDay) {
        frag.append(B.h('div.day', B.dayLabel(m.createdAt)));
        lastDay = day;
      }
      if (m.kind === 'system') {
        frag.append(B.h('div.system', m.body));
        return;
      }
      const prev = list[i - 1];
      const next = list[i + 1];
      const firstInRun = !prev || prev.senderId !== m.senderId || prev.kind === 'system' || new Date(prev.createdAt).toDateString() !== day;
      const lastInRun = !next || next.senderId !== m.senderId || next.kind === 'system' || new Date(next.createdAt).toDateString() !== day;
      frag.append(B.msgs.row(conv, m, { firstInRun, lastInRun, slap: fresh.has(m.id), byId: (id) => list.find((x) => x.id === id) }));
      if (m.reactions?.length) frag.append(B.msgs.reactions(m));
    });
    container.replaceChildren(frag);
    container.dataset.first = list[0]?.id ?? '';

    if (firstBefore && list[0] && String(list[0].id) !== firstBefore && !nearBottom) {
      // Older messages were added on top: keep what you were looking at in place.
      container.scrollTop = oldTop + (container.scrollHeight - oldHeight);
    } else if (nearBottom || !firstBefore) {
      container.scrollTop = container.scrollHeight;
    }
  },

  row(conv, m, { firstInRun, lastInRun, slap, byId }) {
    const s = B.store;
    const mine = m.senderId === s.me.id;
    const group = conv.type === 'group';
    const sender = s.user(conv, m.senderId);
    const row = B.h('div.row' + (mine ? '.mine' : '') + (m.pending ? '.pending' : '') + (m.failed ? '.failed' : ''), { dataset: { id: m.id } });
    if (!mine && group) row.append(lastInRun ? B.avatar(sender?.displayName, sender?.avatar, 32) : B.h('div.spacer'));

    const isSticker = m.kind === 'sticker';
    const emojiOnly = m.kind === 'text' && !m.deleted && B.isOnlyEmoji(m.body);
    const bubble = B.h('div.bubble' + (isSticker ? '.sticker' : '') + (emojiOnly ? '.emoji-only' : '') + (slap ? '.slap' : ''));
    if (!mine && group && firstInRun && !isSticker) bubble.append(B.h('div.sender', sender?.displayName || 'Someone', sender?.tag ? ' ' : null, B.tags.pill(sender?.tag)));

    if (m.deleted) {
      bubble.append(B.h('div.text', { style: { fontStyle: 'italic', opacity: 0.7 } }, 'This message was deleted'));
    } else {
      if (m.meta?.forwarded) bubble.append(B.h('div.fwd', '↪ Forwarded'));
      if (m.replyTo) {
        const q = byId(m.replyTo);
        bubble.append(B.h('div.quote', {
          onclick: () => B.msgs.scrollTo(m.replyTo),
        }, B.h('b', q ? s.nameOf(conv, q.senderId) : 'Reply'), q ? s.preview(q).slice(0, 120) : 'Earlier message'));
      }
      bubble.append(...B.msgs.content(conv, m, mine));
    }
    bubble.append(B.msgs.foot(conv, m, mine));

    if (!m.pending && !m.deleted) {
      bubble.addEventListener('dblclick', (e) => {
        if (e.target.closest('a, video, audio, .poll, .map')) return;
        window.getSelection()?.removeAllRanges();
        B.store.react(m, '❤️').catch((err) => B.toast(err.message));
      });
      bubble.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        B.ui.messageMenu(e.clientX, e.clientY, conv, m);
      });
      row.append(B.h('div.hover-bar',
        B.h('button', { title: 'React', onclick: (e) => B.ui.messageMenu(e.clientX, e.clientY, conv, m, true) }, '😀'),
        B.h('button', { title: 'Reply', onclick: () => B.composer.reply(m) }, '↩'),
        B.h('button', { title: 'More', onclick: (e) => B.ui.messageMenu(e.clientX, e.clientY, conv, m) }, '⋯'),
      ));
    }
    if (m.failed) bubble.title = "Didn't send. Right-click to try again.";
    row.append(bubble);
    return row;
  },

  content(conv, m, mine) {
    const out = [];
    const url = m.media ? B.api.mediaUrl(m.media) : null;
    switch (m.kind) {
      case 'image':
        out.push(B.h('img.media-img', { src: url, alt: m.mediaInfo?.mime === 'image/gif' ? 'GIF' : 'Photo', loading: 'lazy', onclick: () => B.ui.lightbox(url) }));
        break;
      case 'sticker':
        out.push(B.h('img', { src: url, alt: 'Sticker', loading: 'lazy' }));
        break;
      case 'video':
        out.push(B.h('video.media-video', { src: url, controls: true, preload: 'metadata' }));
        break;
      case 'audio':
        out.push(B.h('audio', { src: url, controls: true, preload: 'none' }));
        if (m.media) out.push(B.ai.transcriptBit(m.media));
        break;
      case 'file':
        out.push(B.h('div.file', { onclick: () => window.open(url) },
          B.h('div.ico', '📄'),
          B.h('div', B.h('div', { style: { fontWeight: 700 } }, m.mediaInfo?.filename || 'File'), B.h('div', { style: { fontSize: '12px', opacity: 0.75 } }, B.size(m.mediaInfo?.size || 0) + ' · click to download'))));
        break;
      case 'poll':
        out.push(B.msgs.poll(conv, m));
        break;
      case 'location':
        out.push(B.msgs.location(m));
        break;
    }
    if (m.body && m.kind !== 'poll' && m.kind !== 'location') {
      out.push(B.h('div.text', B.linkify(m.body)));
      const tr = B.ai.under('c', m.id);
      if (tr) out.push(tr);
    }
    const p = m.meta?.preview;
    if (p?.url) {
      out.push(B.h('a.link-card', { href: p.url, target: '_blank' },
        p.image ? B.h('img', { src: B.api.mediaUrl(p.image), alt: '', loading: 'lazy' }) : null,
        B.h('div', B.h('b', p.title || p.url), p.description ? B.h('div', { style: { opacity: 0.8 } }, p.description.slice(0, 140)) : null, B.h('div', { style: { opacity: 0.6 } }, p.siteName || ''))));
    }
    return out;
  },

  foot(conv, m, mine) {
    const foot = B.h('div.foot');
    if (m.editedAt && !m.deleted) foot.append('edited ·');
    const up = m.pending && [...B.store.uploads.values()].find((u) => u.clientId === m.clientId);
    foot.append(B.clock(m.createdAt));
    if (mine && !m.deleted) {
      if (m.failed) foot.append(B.h('span', '⚠'));
      else if (m.pending) foot.append(B.h('span.ticks', '🕓'));
      else {
        const others = conv.members.filter((x) => x.user.id !== B.store.me.id);
        const read = others.length && others.every((x) => x.lastRead >= m.id);
        const delivered = others.length && others.every((x) => x.lastDelivered >= m.id);
        foot.append(B.h('span.ticks' + (read ? '.read' : ''), { title: read ? 'Read' : delivered ? 'Delivered' : 'Sent' }, read || delivered ? '✓✓' : '✓'));
      }
    }
    return foot;
  },

  reactions(m) {
    const me = B.store.me.id;
    const mine = m.senderId === me;
    return B.h('div.reactions' + (mine ? '.mine' : ''), m.reactions.map((r) =>
      B.h('span.reaction' + (r.userIds.includes(me) ? '.me' : '') + (r.superIds?.length ? '.super' : ''), {
        dataset: { mid: m.id, emoji: r.emoji },
        title: r.userIds.map((id) => B.store.nameOf(B.store.conversations.get(m.conversationId), id)).join(', ') + ' (right-click to see everyone)',
        onclick: () => B.store.react(m, r.emoji).catch((e) => B.toast(e.message)),
        oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); B.reactors.chat(m, r.emoji); },
      }, B.cemoji.label(r.emoji, 18), ` ${r.userIds.length > 1 ? r.userIds.length : ''}`)));
  },

  poll(conv, m) {
    const poll = m.meta.poll;
    const me = B.store.me.id;
    const voters = new Set(poll.options.flatMap((o) => o.voterIds || []));
    const mineIds = poll.options.filter((o) => o.voterIds?.includes(me)).map((o) => o.id);
    return B.h('div.poll',
      B.h('div.q', '📊 ' + poll.question),
      B.h('div.sub', `${poll.multi ? 'Pick any' : 'Pick one'} · ${voters.size === 1 ? '1 vote' : voters.size + ' votes'}`),
      poll.options.map((o) => {
        const on = mineIds.includes(o.id);
        const share = voters.size ? (o.voterIds?.length || 0) / voters.size : 0;
        return B.h('div.opt' + (on ? '.on' : ''), {
          title: (o.voterIds || []).map((id) => B.store.nameOf(conv, id)).join(', '),
          onclick: () => {
            const next = on ? mineIds.filter((x) => x !== o.id) : poll.multi ? [...mineIds, o.id] : [o.id];
            B.store.vote(m, next).catch((e) => B.toast(e.message));
          },
        }, B.h('div.bar', { style: { width: share * 100 + '%' } }), B.h('span', (on ? '✓ ' : '') + o.text), B.h('span.n', o.voterIds?.length || ''));
      }));
  },

  location(m) {
    const loc = m.meta.location;
    const live = loc.liveUntil && loc.liveUntil > Date.now();
    const z = 15;
    const n = 2 ** z;
    const xf = ((loc.lng + 180) / 360) * n;
    const latR = (loc.lat * Math.PI) / 180;
    const yf = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
    const x0 = Math.floor(xf) - 1;
    const y0 = Math.floor(yf) - 1;
    const tiles = B.h('div.tiles', { style: { left: 130 - (xf - x0) * 128 + 'px', top: 75 - (yf - y0) * 128 + 'px' } });
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
      tiles.append(B.h('img', { src: `https://tile.openstreetmap.org/${z}/${((x0 + dx) % n + n) % n}/${y0 + dy}.png`, alt: '', referrerPolicy: 'no-referrer' }));
    }
    const link = `https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lng}#map=17/${loc.lat}/${loc.lng}`;
    return B.h('div',
      B.h('div.map', { onclick: () => window.open(link) }, tiles, B.h('div.pin', '📍'), B.h('div.attrib', '© OpenStreetMap')),
      B.h('div', { style: { fontSize: '12px', fontWeight: 700 } },
        live ? `🟢 Live until ${B.clock(loc.liveUntil)} · updated ${B.clock(loc.updatedAt)}` : loc.liveUntil ? 'Live location ended' : loc.label || '📍 Location'));
  },

  scrollTo(id) {
    const el = document.querySelector(`.row[data-id="${id}"]`);
    if (!el) return B.toast('That message is further back');
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.querySelector('.bubble')?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.05)' }, { transform: 'scale(1)' }], { duration: 500 });
  },
};
