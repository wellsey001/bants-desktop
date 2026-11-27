// Voice channel extras: soundboard, join/leave sounds, voice quality (bitrate) and stage channels.
B.vx = {
  sounds: new Map(), // serverId -> [sound]
  favourites: [],

  init() {
    B.realtime.on((ev) => B.vx.handle(ev));
  },

  handle(ev) {
    const st = B.calls.state;
    switch (ev.type) {
      case 'voice.sound': {
        if (!st?.voice || st.voice !== ev.channelId) break;
        B.vx.play(ev.sound);
        if (ev.sound.id) {
          const who = B.servers.shown(B.servers.member(B.servers.channel(ev.channelId)?.serverId, ev.userId)) || 'Someone';
          B.vx.flash(`${ev.sound.emoji} ${who} played ${ev.sound.name}`);
        }
        break;
      }
      case 'server.sounds':
        B.vx.sounds.delete(ev.serverId);
        break;
      case 'voice.state':
        // Stage: your mic follows whether you're a speaker.
        if (st?.voice === ev.channelId) B.ptt?.apply();
        break;
    }
  },

  play(sound) {
    const a = new Audio(B.api.mediaUrl(sound.media));
    a.volume = Math.max(0, Math.min(1, (sound.volume ?? 1) * 0.9));
    B.devices.applySpeaker(a);
    a.play().catch(() => {});
  },

  flash(text) {
    const el = B.h('div.sound-flash', text);
    document.body.append(el);
    setTimeout(() => el.remove(), 2600);
  },

  async loadSounds(serverId) {
    if (!B.vx.sounds.has(serverId)) B.vx.sounds.set(serverId, await B.api.get(`/api/servers/${serverId}/sounds`));
    B.vx.favourites = await B.api.get('/api/me/sounds').catch(() => B.vx.favourites);
    return B.vx.sounds.get(serverId);
  },

  /** The soundboard pop-up: this server's sounds, then your favourites from anywhere. */
  async board(anchor) {
    const st = B.calls.state;
    const c = B.servers.channel(st?.voice);
    if (!c) return;
    B.ui.closeMenu();
    const el = B.h('div.menu.chunky.soundboard', B.h('div.system', 'Loading…'));
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 360)) + 'px';
    el.style.bottom = window.innerHeight - r.top + 10 + 'px';
    B.ui.menuEl = el;
    setTimeout(() => document.addEventListener('mousedown', B.ui.menuOutside), 0);
    const draw = async () => {
      let here;
      try { here = await B.vx.loadSounds(c.serverId); } catch (e) { el.replaceChildren(B.h('div.system', e.message)); return; }
      const favs = B.vx.favourites.filter((f) => f.serverId !== c.serverId);
      const btn = (s) => B.h('div.sb-sound', { title: s.name },
        B.h('button.sb-play', { onclick: () => B.realtime.send({ type: 'voice.sound', soundId: s.id }) }, B.h('span.sb-emoji', s.emoji), B.h('span.sb-name', s.name)),
        B.h('button.sb-star' + (s.favourite ? '.on' : ''), {
          title: s.favourite ? 'Unfavourite' : 'Favourite: use it in any server',
          onclick: async (e) => {
            e.stopPropagation();
            try {
              await B.api.request('PUT', `/api/sounds/${s.id}/favourite`, { favourite: !s.favourite });
              B.vx.sounds.delete(c.serverId);
              draw();
            } catch (err) { B.toast(err.message); }
          },
        }, s.favourite ? '★' : '☆'));
      el.replaceChildren(...[
        B.h('div.sb-head', B.h('b', '🔊 Soundboard'), B.h('a', { href: '#', onclick: (e) => { e.preventDefault(); B.ui.closeMenu(); B.vx.manage(B.servers.servers.get(c.serverId)); } }, 'Manage')),
        here.length ? B.h('div.sb-grid', here.map(btn)) : B.h('div.system', 'No sounds in this server yet.'),
        favs.length ? [B.h('div.cat', 'YOUR FAVOURITES'), B.h('div.sb-grid', favs.map(btn))] : null,
      ].flat().filter(Boolean));
    };
    draw();
  },

  /** Upload and remove a server's sounds. */
  async manage(s) {
    const can = has(s.permissions, P.MANAGE_EMOJIS);
    const list = B.h('div.sb-manage');
    const draw = async () => {
      B.vx.sounds.delete(s.id);
      const sounds = await B.vx.loadSounds(s.id).catch(() => []);
      list.replaceChildren(...(sounds.length ? sounds.map((x) => B.h('div.pick-row',
        B.h('span', { style: { fontSize: '20px' } }, x.emoji), B.h('b', { style: { flex: 1 } }, x.name),
        B.h('button.icon-btn.flat', { title: 'Play here', onclick: () => B.vx.play(x) }, '▶'),
        can ? B.h('button.icon-btn.flat', { title: 'Delete', onclick: () => B.api.del(`/api/sounds/${x.id}`).then(draw).catch((e) => B.toast(e.message)) }, '🗑') : null,
      )) : [B.h('div.system', 'No sounds yet.')]));
    };
    const name = B.h('input.field', { placeholder: 'Air horn', maxLength: 32 });
    const emoji = B.h('input.field', { placeholder: '📯', maxLength: 16, style: { width: '70px', flex: 'none' } });
    const file = B.h('input', { type: 'file', accept: 'audio/*' });
    const add = can ? B.h('div', B.h('label', 'Add a sound (up to about 5 seconds, 1 MB)'), file,
      B.h('div', { style: { display: 'flex', gap: '8px', marginTop: '6px' } }, emoji, name,
        B.h('button.btn', { onclick: async () => {
          const f = file.files[0];
          if (!f) return B.toast('Pick a sound file');
          if (f.size > 1024 * 1024) return B.toast('Keep it under 1 MB');
          try {
            const up = await B.api.upload(f);
            await B.api.post(`/api/servers/${s.id}/sounds`, { media: up.id, name: name.value.trim() || f.name.replace(/\.\w+$/, ''), emoji: emoji.value.trim() || '🔊' });
            name.value = ''; emoji.value = ''; file.value = '';
            draw();
          } catch (e) { B.toast(e.message); }
        } }, 'Add'))) : B.h('div.hint', 'Only people who can manage emojis can add sounds.');
    B.ui.modal(`${s.name} soundboard`, B.h('div', list, add), [['Done', 'white', null]]);
    draw();
  },

  // ───────────── join / leave sounds (Voice & video settings) ─────────────

  soundSetting(key, label) {
    const me = B.store.me;
    const row = B.h('div.pick-row');
    const file = B.h('input', { type: 'file', accept: 'audio/*', style: { display: 'none' } });
    const draw = () => row.replaceChildren(...[
      B.h('span', { style: { flex: 1 } }, label, ': ', B.h('b', me[key] ? 'your sound' : 'none')),
      me[key] ? B.h('button.btn.white', { onclick: () => B.vx.play({ media: me[key], volume: 0.8 }) }, '▶') : null,
      B.h('button.btn.white', { onclick: () => file.click() }, me[key] ? 'Change' : 'Pick a sound'),
      me[key] ? B.h('button.btn.white', { onclick: async () => { const u = await B.api.patch('/api/me', { [key]: null }); Object.assign(me, u); draw(); } }, 'Remove') : null,
      file,
    ].filter(Boolean));
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 1024 * 1024) return B.toast('Keep it under 1 MB (a few seconds)');
      try {
        const up = await B.api.upload(f);
        const u = await B.api.patch('/api/me', { [key]: up.id });
        Object.assign(me, u);
        draw();
      } catch (e) { B.toast(e.message); }
    };
    draw();
    return row;
  },

  // ───────────── stage channels ─────────────

  me() {
    const st = B.calls.state;
    return B.servers.channel(st?.voice)?.voiceMembers?.find((v) => v.id === B.store.me.id);
  },

  /** On a stage, only speakers can talk. */
  canSpeak() {
    const st = B.calls.state;
    if (!st?.voice || !st.stage) return true;
    return !!B.vx.me()?.speaker;
  },

  isMod(c) {
    const s = B.servers.serverOf(c);
    return s?.ownerId === B.store.me.id || has(c?.permissions || 0, P.MUTE_MEMBERS);
  },

  hand(raised) { B.realtime.send({ type: 'stage.hand', raised }); },
  speaker(userId, speaker) { B.realtime.send({ type: 'stage.speaker', userId, speaker }); },

  // ───────────── voice quality ─────────────

  /** Caps (or lifts) your voice's bitrate to the channel's setting. */
  applyBitrate(p) {
    const st = B.calls.state;
    if (!st?.voice || !p?.pc) return;
    const kbps = st.bitrate || 64;
    const tx = p.pc.getTransceivers().find((t) => t.sender.track?.kind === 'audio' || t.receiver.track?.kind === 'audio');
    if (!tx?.sender) return;
    try {
      const params = tx.sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = kbps * 1000;
      params.encodings[0].priority = 'high';
      tx.sender.setParameters(params).catch(() => {});
    } catch {}
  },
};

// Your mic is live only if you're unmuted, holding push-to-talk (if on), and allowed to speak (stages).
B.calls.micLive = () => (!B.devices.prefs.ptt || B.ptt.held) && B.vx.canSpeak();

// Higher bitrate: add it to the encodings that are applied whenever a connection is set up.
const baseEncodings = B.calls.applyEncodings;
B.calls.applyEncodings = function (p) {
  baseEncodings.call(this, p);
  B.vx.applyBitrate(p);
};

// Camera backgrounds: wrap the camera when it turns on.
const baseToggleCam = B.calls.toggleVoiceCamera;
B.calls.toggleVoiceCamera = async function () {
  if (B.calls.camStream || B.bgfx.prefs.mode === 'none') return baseToggleCam.call(this);
  // Open the camera the usual way, then swap in the processed picture.
  await baseToggleCam.call(this);
  const raw = B.calls.camStream;
  if (!raw) return;
  const fx = await B.bgfx.apply(raw);
  if (fx === raw) return;
  B.calls.camStream = fx;
  const track = fx.getVideoTracks()[0];
  track.contentHint = 'motion';
  B.calls.fillSlot('camTx', track);
  B.calls.render();
};
