// Camera and screen sharing in voice channels, Discord-style.
//
// Every connection in a voice channel is made with fixed slots, in this order:
//   your mic (audio), camera (video), screen (video), screen sound (audio).
// Turning the camera or a screen share on just puts a track in its slot (replaceTrack),
// so nobody has to reconnect, and the other side knows which picture is which from
// the slot it arrives in. Android uses the same order.

/** Simple line icons for the voice controls (they follow the button's text colour). */
const ICONS = {
  mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/>',
  micOff: '<path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.2 5.6M19 11a7 7 0 0 1-.5 2.6M12 18v3M8 21h8M3 3l18 18"/>',
  cam: '<rect x="2.5" y="6.5" width="13" height="11" rx="2.5"/><path d="M15.5 10.5l6-3.5v10l-6-3.5z"/>',
  camOff: '<path d="M15.5 13v-4a2.5 2.5 0 0 0-2.5-2.5H9M5 6.5A2.5 2.5 0 0 0 2.5 9v6A2.5 2.5 0 0 0 5 17.5h8a2.5 2.5 0 0 0 2.3-1.5M15.5 10.5l6-3.5v10l-6-3.5M3 3l18 18"/>',
  flip: '<path d="M4 9a8 8 0 0 1 14.3-3.3L20 8M20 4v4h-4M20 15a8 8 0 0 1-14.3 3.3L4 16M4 20v-4h4"/>',
  screen: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4M12 13.5V7.5M9 10l3-3 3 3"/>',
  screenOff: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4M9 8l6 6M15 8l-6 6"/>',
  leave: '<path d="M3.5 14.5c4.7-4.6 12.3-4.6 17 0l-2.2 2.6-3.6-1.3v-2.4a10 10 0 0 0-5.4 0v2.4l-3.6 1.3z"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
};
B.icon = (name, size = 20) => {
  const el = document.createElement('span');
  el.className = 'ico';
  el.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return el;
};

/** The voice buttons, shared by the stage and the little panel in the corner. */
B.voiceButtons = (compact) => {
  const st = B.calls.state;
  const cam = !!B.calls.camStream;
  const live = !!B.calls.screenStream;
  const btn = (cls, title, icon, onclick, label) => B.h('button.vc-btn' + cls, { title, onclick }, B.icon(icon, compact ? 18 : 22), label && !compact ? B.h('span', label) : null);
  return [
    btn(st.muted ? '.active' : '', st.muted ? 'Unmute' : 'Mute', st.muted ? 'micOff' : 'mic', () => B.calls.toggleMute()),
    btn(cam ? '.active' : '', cam ? 'Turn camera off' : 'Turn camera on', cam ? 'cam' : 'camOff', () => B.calls.toggleVoiceCamera()),
    cam && B.devices.isPhone() ? btn('', 'Flip camera', 'flip', () => B.calls.flipCamera()) : null,
    btn((live ? '.live' : '') + (compact ? '' : '.wide'), live ? 'Stop sharing' : 'Share your screen', live ? 'screenOff' : 'screen',
      () => (live ? B.calls.stopScreen() : B.calls.screenPicker()), live ? 'Stop sharing' : 'Share screen'),
    B.h('button.vc-btn', { title: 'Soundboard', onclick: (e) => B.vx.board(e.currentTarget) }, B.h('span', { style: { fontSize: compact ? '15px' : '18px' } }, '🔊'), !compact ? B.h('span', 'Sounds') : null),
    compact ? btn('', 'Open the voice channel', 'expand', () => B.servers?.showVoice?.(st.voice)) : null,
    btn('.danger', 'Leave voice', 'leave', () => B.calls.hangUp()),
  ];
};

/** Quality presets. Bitrates are per person you're sending to (voice channels are a mesh). */
const CAM_RES = { 360: [640, 360], 720: [1280, 720], 1080: [1920, 1080] };
const CAM_BITRATE = { 360: 600_000, 720: 1_500_000, 1080: 3_000_000 };
const SCREEN_RES = { 720: [1280, 720], 1080: [1920, 1080], source: [3840, 2160] };
const SCREEN_BITRATE = { 720: 2_000_000, 1080: 3_500_000, source: 6_000_000 };

Object.assign(B.calls, {
  camStream: null,
  screenStream: null,
  screenQuality: null,

  /** Set up (or find) the camera, screen and screen-sound slots on one connection. */
  voiceSlots(p, offering) {
    const pc = p.pc;
    if (offering) {
      if (!p.camTx) p.camTx = pc.addTransceiver('video', { direction: 'sendrecv' });
      if (!p.screenTx) p.screenTx = pc.addTransceiver('video', { direction: 'sendrecv' });
      if (!p.screenAudioTx) p.screenAudioTx = pc.addTransceiver('audio', { direction: 'sendrecv' });
    } else {
      // Answering: the slots came from their offer, in the same order.
      const all = pc.getTransceivers();
      const vids = all.filter((t) => t.receiver.track?.kind === 'video');
      const auds = all.filter((t) => t.receiver.track?.kind === 'audio');
      p.camTx = vids[0] || null;
      p.screenTx = vids[1] || null;
      p.screenAudioTx = auds[1] || null;
      for (const t of [p.camTx, p.screenTx, p.screenAudioTx]) if (t) t.direction = 'sendrecv';
    }
    p.camTx?.sender.replaceTrack(B.calls.camStream?.getVideoTracks()[0] || null).catch(() => {});
    p.screenTx?.sender.replaceTrack(B.calls.screenStream?.getVideoTracks()[0] || null).catch(() => {});
    p.screenAudioTx?.sender.replaceTrack(B.calls.screenStream?.getAudioTracks()[0] || null).catch(() => {});
  },

  /** Caps bitrate and frame rate on the camera and screen slots so one stream can't swamp your upload. */
  applyEncodings(p) {
    const prefs = B.devices.prefs;
    const set = async (tx, bitrate, fps) => {
      if (!tx || !tx.sender) return;
      try {
        const params = tx.sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = bitrate;
        params.encodings[0].maxFramerate = fps;
        // Screens: keep text sharp and drop frames if the connection struggles; 60fps: keep it smooth.
        if (tx === p.screenTx) params.degradationPreference = (B.calls.screenQuality?.fps || 30) >= 60 ? 'maintain-framerate' : 'maintain-resolution';
        await tx.sender.setParameters(params);
      } catch {}
    };
    set(p.camTx, Math.round((CAM_BITRATE[prefs.camRes] || CAM_BITRATE[720]) * (prefs.camFps >= 60 ? 1.5 : 1)), prefs.camFps);
    const q = B.calls.screenQuality || { res: '1080', fps: 30 };
    // More frames need more data: 60 fps about 1.6×, 120–144 fps about 2.2–2.5×.
    const fpsScale = q.fps >= 144 ? 2.5 : q.fps >= 120 ? 2.2 : q.fps >= 60 ? 1.6 : q.fps <= 15 ? 0.6 : 1;
    set(p.screenTx, Math.round((SCREEN_BITRATE[q.res] || SCREEN_BITRATE[1080]) * fpsScale), q.fps);
  },

  /** Tell the channel what you're doing: muted, camera on, live. */
  sendVoiceFlags() {
    const st = B.calls.state;
    if (!st?.voice || !st.callId) return;
    B.realtime.send({ type: 'voice.update', muted: !!st.muted, video: !!B.calls.camStream, screen: !!B.calls.screenStream });
  },

  /** Put a track in the same slot on every connection. */
  fillSlot(slot, track) {
    for (const p of B.calls.peers.values()) {
      p[slot]?.sender.replaceTrack(track || null).catch(() => {});
      B.calls.applyEncodings(p);
    }
  },

  // ───────────── camera ─────────────

  /** Phones: switch between the front and back camera. */
  async flipCamera() {
    B.devices.facing = B.devices.facing === 'user' ? 'environment' : 'user';
    if (!B.calls.camStream) return;
    await B.calls.stopCam();
    await B.calls.toggleVoiceCamera();
  },

  async toggleVoiceCamera() {
    if (B.calls.camStream) return B.calls.stopCam();
    if (B.calls.camStarting) return;
    const prefs = B.devices.prefs;
    const [w, h] = CAM_RES[prefs.camRes] || CAM_RES[720];
    const st = B.calls.state;
    B.calls.camStarting = true;
    const slow = setTimeout(() => B.toast('Waiting for your camera… If your browser is asking, allow it. If nothing comes up, reload the page.'), 3000);
    let stream;
    try {
      const video = { width: { ideal: w }, height: { ideal: h } };
      if (prefs.camFps) video.frameRate = { ideal: prefs.camFps };
      if (prefs.camera) video.deviceId = { exact: prefs.camera };
      else video.facingMode = { ideal: B.devices.facing };
      stream = await B.devices.openCamera(video);
    } catch (e) {
      console.warn('camera', e);
      return B.toast(B.devices.cameraError(e));
    } finally {
      clearTimeout(slow);
      B.calls.camStarting = false;
    }
    // Left the call while the camera was starting: don't leave it running.
    if (!B.calls.state || B.calls.state !== st) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    B.calls.camStream = stream;
    const track = B.calls.camStream.getVideoTracks()[0];
    track.contentHint = 'motion';
    B.calls.fillSlot('camTx', track);
    B.calls.sendVoiceFlags();
    B.calls.render();
  },

  stopCam(quiet = false) {
    if (!B.calls.camStream) return;
    B.calls.camStream.getTracks().forEach((t) => t.stop());
    B.calls.camStream = null;
    if (quiet) return;
    B.calls.fillSlot('camTx', null);
    B.calls.sendVoiceFlags();
    B.calls.render();
  },

  // ───────────── screen share ─────────────

  /** Discord-style picker: screens and windows with previews, then quality and sound. */
  async screenPicker() {
    // In a browser, the browser shows its own "what do you want to share?" picker after Go live.
    const browserPick = !window.desktop?.screenSources;
    if (browserPick && !navigator.mediaDevices?.getDisplayMedia) return B.toast("This browser can't share its screen (phones usually can't)");
    let sources = [];
    if (!browserPick) {
      try {
        sources = await window.desktop.screenSources();
      } catch {
        return B.toast("Couldn't list your screens");
      }
    }
    const prefs = B.devices.prefs;
    let picked = browserPick ? 'browser' : sources.find((s) => s.screen)?.id || sources[0]?.id;
    let res = prefs.screenRes;
    let fps = prefs.screenFps;
    const grid = B.h('div.screen-grid');
    const drawGrid = () => grid.replaceChildren(...[['Screens', sources.filter((s) => s.screen)], ['Windows', sources.filter((s) => !s.screen)]]
      .filter(([, list]) => list.length)
      .flatMap(([title, list]) => [
        B.h('div.screen-group', title),
        ...list.map((s) => B.h('button.screen-src' + (s.id === picked ? '.on' : ''), { onclick: () => { picked = s.id; drawGrid(); }, title: s.name },
          B.h('img', { src: s.thumb, alt: '' }),
          B.h('div.screen-name', s.icon ? B.h('img', { src: s.icon, alt: '' }) : null, B.h('span', s.name)))),
      ]));
    drawGrid();
    const resRow = B.h('div.filters', { style: { padding: 0 } });
    const fpsRow = B.h('div.filters', { style: { padding: 0 } });
    const note = B.h('div.hint');
    const draw = () => {
      resRow.replaceChildren(...[['720', '720p'], ['1080', '1080p'], ['source', 'Source']].map(([k, l]) => B.h('button.chip' + (res === k ? '.on' : ''), { onclick: () => { res = k; draw(); } }, l)));
      fpsRow.replaceChildren(...[15, 30, 60, 120, 144].map((f) => B.h('button.chip' + (fps === f ? '.on' : ''), { onclick: () => { fps = f; draw(); } }, `${f} fps`)));
      const people = B.calls.state?.participants.size || 0;
      note.textContent = (fps > 60 ? `Super smooth, for fast games. Your screen needs to run at ${fps} Hz or more, and you need a fast upload. ` : fps >= 60 ? 'Smooth for games and videos. ' : fps <= 15 ? 'Best for slides and documents. ' : 'Good for most things. ')
        + (res === 'source' ? 'Source sends your screen at full resolution. ' : '')
        + (people > 1 ? `You're sending to ${people} people, so higher settings need a fast upload.` : '');
    };
    draw();
    const sound = B.h('input', { type: 'checkbox', checked: prefs.screenAudio });
    B.ui.modal('Share your screen', B.h('div.screen-pick',
      browserPick ? B.h('div.hint', 'Your browser asks what to share after you press Go live.') : sources.length ? grid : B.h('div.system', 'Nothing to share.'),
      B.h('label', 'Resolution'), resRow,
      B.h('label', 'Frame rate'), fpsRow, note,
      B.isLinux ? null : B.h('label.pick-row', sound, browserPick ? 'Share sound too (if your browser allows it)' : 'Share sound too (what your PC is playing)')), [
      ['Cancel', 'white', null],
      ['Go live', '', async () => {
        if (!picked) return false;
        B.devices.save({ ...B.devices.prefs, screenRes: res, screenFps: fps, screenAudio: sound.checked });
        B.calls.startScreen(picked, { res, fps }, sound.checked && !B.isLinux);
      }],
    ]);
  },

  async startScreen(sourceId, quality, audio) {
    if (!B.calls.state?.voice) return;
    const [w, h] = SCREEN_RES[quality.res] || SCREEN_RES[1080];
    let stream;
    try {
      if (window.desktop?.chooseScreen) await window.desktop.chooseScreen({ id: sourceId, audio });
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: w }, height: { max: h }, frameRate: { ideal: quality.fps, max: quality.fps } },
        audio,
      });
    } catch {
      return B.toast("Couldn't share that. Try another screen or window.");
    }
    B.calls.stopScreen(true);
    B.calls.screenStream = stream;
    B.calls.screenQuality = quality;
    const video = stream.getVideoTracks()[0];
    video.contentHint = quality.fps >= 60 ? 'motion' : 'detail';
    // Stopped from Windows (window closed, etc.)
    video.addEventListener('ended', () => { if (B.calls.screenStream === stream) B.calls.stopScreen(); });
    B.calls.fillSlot('screenTx', video);
    B.calls.fillSlot('screenAudioTx', stream.getAudioTracks()[0] || null);
    B.calls.sendVoiceFlags();
    B.sounds.play('sent');
    B.calls.render();
  },

  stopScreen(quiet = false) {
    if (!B.calls.screenStream) return;
    B.calls.screenStream.getTracks().forEach((t) => t.stop());
    B.calls.screenStream = null;
    if (quiet) return;
    B.calls.fillSlot('screenTx', null);
    B.calls.fillSlot('screenAudioTx', null);
    B.calls.sendVoiceFlags();
    B.calls.render();
  },
});
