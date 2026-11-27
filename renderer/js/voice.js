// Camera and screen sharing in voice channels, Discord-style.
//
// Every connection in a voice channel is made with fixed slots, in this order:
//   your mic (audio), camera (video), screen (video), screen sound (audio).
// Turning the camera or a screen share on just puts a track in its slot (replaceTrack),
// so nobody has to reconnect, and the other side knows which picture is which from
// the slot it arrives in. Android uses the same order.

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
    set(p.camTx, CAM_BITRATE[prefs.camRes] || CAM_BITRATE[720], prefs.camFps);
    const q = B.calls.screenQuality || { res: '1080', fps: 30 };
    const fpsScale = q.fps >= 60 ? 1.6 : q.fps <= 15 ? 0.6 : 1;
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

  async toggleVoiceCamera() {
    if (B.calls.camStream) return B.calls.stopCam();
    const prefs = B.devices.prefs;
    const [w, h] = CAM_RES[prefs.camRes] || CAM_RES[720];
    try {
      const video = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: prefs.camFps, max: prefs.camFps } };
      if (prefs.camera) video.deviceId = { exact: prefs.camera };
      B.calls.camStream = await navigator.mediaDevices.getUserMedia({ video }).catch((e) => {
        if (prefs.camera && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
          delete video.deviceId;
          return navigator.mediaDevices.getUserMedia({ video });
        }
        throw e;
      });
    } catch {
      return B.toast("Couldn't open your camera. Is another app using it?");
    }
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
    if (!window.desktop?.screenSources) return B.toast('Screen sharing needs the Bants app for Windows');
    let sources = [];
    try {
      sources = await window.desktop.screenSources();
    } catch {
      return B.toast("Couldn't list your screens");
    }
    const prefs = B.devices.prefs;
    let picked = sources.find((s) => s.screen)?.id || sources[0]?.id;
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
      fpsRow.replaceChildren(...[15, 30, 60].map((f) => B.h('button.chip' + (fps === f ? '.on' : ''), { onclick: () => { fps = f; draw(); } }, `${f} fps`)));
      const people = B.calls.state?.participants.size || 0;
      note.textContent = (fps >= 60 ? 'Smooth for games and videos. ' : fps <= 15 ? 'Best for slides and documents. ' : 'Good for most things. ')
        + (res === 'source' ? 'Source sends your screen at full resolution. ' : '')
        + (people > 1 ? `You're sending to ${people} people, so higher settings need a fast upload.` : '');
    };
    draw();
    const sound = B.h('input', { type: 'checkbox', checked: prefs.screenAudio });
    B.ui.modal('Share your screen', B.h('div.screen-pick',
      sources.length ? grid : B.h('div.system', 'Nothing to share.'),
      B.h('label', 'Resolution'), resRow,
      B.h('label', 'Frame rate'), fpsRow, note,
      B.h('label.pick-row', sound, 'Share sound too (what your PC is playing)')), [
      ['Cancel', 'white', null],
      ['Go live', '', async () => {
        if (!picked) return false;
        B.devices.save({ ...B.devices.prefs, screenRes: res, screenFps: fps, screenAudio: sound.checked });
        B.calls.startScreen(picked, { res, fps }, sound.checked);
      }],
    ]);
  },

  async startScreen(sourceId, quality, audio) {
    if (!B.calls.state?.voice) return;
    const [w, h] = SCREEN_RES[quality.res] || SCREEN_RES[1080];
    let stream;
    try {
      await window.desktop.chooseScreen({ id: sourceId, audio });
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
