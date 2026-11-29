// Extras for calls and voice channels: who's talking (green rings), turning people up or down
// just for you, push to talk, and which video format to ask for.

// ───────────── video format ─────────────
B.calls.preferCodec = (pc) => {
  const pick = { vp9: 'video/VP9', h264: 'video/H264', av1: 'video/AV1' }[B.devices.prefs.codec] || 'video/VP8';
  const caps = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
  if (!caps) return;
  const rank = (c) => {
    const m = c.mimeType;
    if (m === pick) return 0;
    if (m === 'video/VP8') return 1; // always next: every phone can show it
    if (m === 'video/VP9') return 2;
    if (m === 'video/H264') return 3;
    if (m === 'video/AV1') return 4;
    return 5; // rtx, red, ulpfec
  };
  const ordered = [...caps].sort((a, b) => rank(a) - rank(b));
  for (const t of pc.getTransceivers()) {
    if (t.receiver.track?.kind !== 'video') continue;
    try { t.setCodecPreferences(ordered); } catch {}
  }
};

// ───────────── per-person volume ─────────────
B.calls.userPrefs = (uid) => {
  let all = {};
  try { all = JSON.parse(localStorage.getItem('userVolume') || '{}'); } catch {}
  return all[uid] || { volume: 1, muted: false };
};

B.calls.setUserPrefs = (uid, v) => {
  let all = {};
  try { all = JSON.parse(localStorage.getItem('userVolume') || '{}'); } catch {}
  all[uid] = v;
  localStorage.setItem('userVolume', JSON.stringify(all));
  B.calls.syncAudio?.();
};

/** Volume goes up to 200% through a gain node; the element itself just plays it. */
B.calls.applyVolume = (a, uid) => {
  const v = B.calls.userPrefs(uid);
  const gain = v.muted ? 0 : v.volume;
  if (gain <= 1) {
    a.volume = gain;
    a.muted = gain === 0;
    if (a._gain) a._gain.gain.value = 1;
    return;
  }
  // Louder than 100%: route it through Web Audio once, then just change the gain.
  if (!a._gain) {
    try {
      const ctx = (B.calls.audioCtx ||= new AudioContext());
      const src = ctx.createMediaStreamSource(a.srcObject);
      const g = ctx.createGain();
      src.connect(g).connect(ctx.destination);
      a._gain = g;
      a._src = src;
      a.muted = true; // the gain node plays it now
    } catch {
      a.volume = 1;
      return;
    }
  }
  a._gain.gain.value = gain;
  a.muted = true;
};

B.calls.volumePopup = (uid, name, x, y) => {
  B.ui.closeMenu();
  const v = { ...B.calls.userPrefs(uid) };
  const pct = B.h('b');
  const slider = B.h('input', { type: 'range', min: 0, max: 200, step: 5, value: Math.round(v.volume * 100) });
  const mute = B.h('input', { type: 'checkbox', checked: v.muted });
  const save = () => {
    v.volume = Number(slider.value) / 100;
    v.muted = mute.checked;
    pct.textContent = `${slider.value}%`;
    B.calls.setUserPrefs(uid, v);
  };
  slider.oninput = save;
  mute.onchange = save;
  pct.textContent = `${slider.value}%`;
  const el = B.h('div.menu.chunky.vol-pop',
    B.h('div.vol-title', name),
    B.h('div.vol-row', B.h('span', 'Volume'), pct),
    slider,
    B.h('label.pick-row', mute, 'Mute them for me'),
    B.h('div.hint', "Only changes what you hear. They won't know."),
    B.h('button.btn.white', { onclick: () => { slider.value = 100; mute.checked = false; save(); } }, 'Reset'));
  document.body.append(el);
  el.style.left = Math.min(x, window.innerWidth - 280) + 'px';
  el.style.top = Math.max(8, Math.min(y, window.innerHeight - 240)) + 'px';
  B.ui.menuEl = el;
  setTimeout(() => document.addEventListener('mousedown', B.ui.menuOutside), 0);
};

// ───────────── who's talking ─────────────
B.speaking = {
  set: new Set(),
  last: new Map(),
  local: null, // { track, ctx, an, buf }

  start() {
    if (B.speaking.timer) return;
    B.speaking.timer = setInterval(B.speaking.tick, 200);
  },

  localLevel() {
    const track = B.calls.local?.getAudioTracks()[0];
    if (!track) return 0;
    let L = B.speaking.local;
    if (!L || L.track !== track) {
      try { L?.ctx.close(); } catch {}
      try {
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(new MediaStream([track])).connect(an);
        L = B.speaking.local = { track, ctx, an, buf: new Float32Array(512) };
      } catch {
        return 0;
      }
    }
    L.an.getFloatTimeDomainData(L.buf);
    let sum = 0;
    for (const x of L.buf) sum += x * x;
    return Math.sqrt(sum / L.buf.length) * 3; // roughly the same scale as WebRTC's audioLevel
  },

  tick() {
    const S = B.speaking;
    const st = B.calls.state;
    if (!st || st.status !== 'active') {
      if (S.set.size) { S.set.clear(); S.paint(); }
      return;
    }
    const now = Date.now();
    const me = B.store.me?.id;
    if (!st.muted && B.calls.micLive() && S.localLevel() > 0.04) S.last.set(me, now);
    for (const p of B.calls.peers.values()) {
      const rx = p.pc?.getTransceivers().find((t) => t.receiver.track?.kind === 'audio')?.receiver;
      const level = rx?.getSynchronizationSources?.()[0]?.audioLevel || 0;
      if (level > 0.04) S.last.set(p.userId, now);
    }
    const next = new Set([...S.last].filter(([, t]) => now - t < 400).map(([id]) => id));
    if (next.size !== S.set.size || [...next].some((x) => !S.set.has(x))) {
      S.set = next;
      S.paint();
    }
  },

  /** Anything with data-speak="<userId>" gets the green ring while they talk. */
  paint() {
    const docs = [document, B.servers?.pop?.win?.document].filter(Boolean);
    for (const d of docs) for (const el of d.querySelectorAll('[data-speak]')) el.classList.toggle('speaking', B.speaking.set.has(Number(el.dataset.speak)));
  },
};

// ───────────── push to talk ─────────────
B.ptt = {
  held: false,

  /** Global (works in games) when the desktop app has its keyboard hook, otherwise in-window. */
  global: () => !!window.desktop?.pttAvailable,

  init() {
    window.desktop?.onPtt?.((down) => B.ptt.set(down));
    // In-window fallback (and the main way when the global hook isn't there).
    const match = (e, isMouse) => {
      const k = B.devices.prefs.pttKey;
      if (!k || k.source !== 'dom') return false;
      return isMouse ? k.code === `Mouse${e.button}` : k.code === e.code;
    };
    window.addEventListener('keydown', (e) => { if (!e.repeat && match(e)) B.ptt.set(true); }, true);
    window.addEventListener('keyup', (e) => { if (match(e)) B.ptt.set(false); }, true);
    window.addEventListener('mousedown', (e) => { if (e.button > 2 && match(e, true)) B.ptt.set(true); }, true);
    window.addEventListener('mouseup', (e) => { if (e.button > 2 && match(e, true)) B.ptt.set(false); }, true);
    window.addEventListener('blur', () => { if (!B.ptt.global()) B.ptt.set(false); });
    B.ptt.configure();
  },

  configure() {
    const p = B.devices.prefs;
    window.desktop?.pttConfig?.(p.ptt && p.pttKey?.source === 'hook' ? p.pttKey : null);
    B.ptt.apply();
  },

  set(down) {
    if (B.ptt.held === down) return;
    B.ptt.held = down;
    B.ptt.apply();
  },

  /** Mic on = not muted, and (not push to talk, or holding the key). */
  apply() {
    const st = B.calls.state;
    const live = B.calls.micLive();
    B.calls.local?.getAudioTracks().forEach((t) => (t.enabled = !!st && !st.muted && live));
    document.body.classList.toggle('ptt-held', B.ptt.held && !!B.devices.prefs.ptt);
  },

  /** Waits for the next key or mouse button and returns it. */
  async record() {
    if (B.ptt.global()) {
      const k = await window.desktop.pttRecord();
      if (k) return { source: 'hook', code: k.code, label: k.label };
    }
    return new Promise((resolve) => {
      const done = (k) => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('mousedown', onMouse, true);
        resolve(k);
      };
      const onKey = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') return done(null);
        done({ source: 'dom', code: e.code, label: e.key.length === 1 ? e.key.toUpperCase() : e.code });
      };
      const onMouse = (e) => {
        if (e.button <= 2) return;
        e.preventDefault();
        done({ source: 'dom', code: `Mouse${e.button}`, label: `Mouse ${e.button + 1}` });
      };
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('mousedown', onMouse, true);
    });
  },
};

B.calls.micLive = () => !B.devices.prefs.ptt || B.ptt.held;

// Mute now respects push to talk too.
B.calls.toggleMute = () => {
  const st = B.calls.state;
  st.muted = !st.muted;
  B.ptt.apply();
  if (st.voice) B.calls.sendVoiceFlags();
  B.calls.render();
};
