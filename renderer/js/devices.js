// Voice & video settings: which microphone, speaker and camera to use, and how much
// background noise to remove. Saved on this PC. Calls and voice channels read them.
B.devices = {
  get prefs() {
    let p = {};
    try { p = JSON.parse(localStorage.getItem('mediaPrefs') || '{}'); } catch {}
    return {
      mic: p.mic || 'default',
      speaker: p.speaker || 'default',
      camera: p.camera || '',
      noise: ['off', 'standard', 'strong'].includes(p.noise) ? p.noise : 'standard',
      echo: p.echo !== false,
      autoGain: p.autoGain !== false,
      gate: typeof p.gate === 'number' ? p.gate : 0.035, // how loud you need to be to get through on Strong
      // Voice channels: camera and screen share quality, like Discord's.
      camRes: ['360', '720', '1080'].includes(p.camRes) ? p.camRes : '720',
      camFps: [15, 30, 60].includes(p.camFps) ? p.camFps : 30,
      screenRes: ['720', '1080', 'source'].includes(p.screenRes) ? p.screenRes : '1080',
      screenFps: [15, 30, 60, 120, 144].includes(p.screenFps) ? p.screenFps : 30,
      screenAudio: !!p.screenAudio,
      // Which video format to ask for first. VP8 always plays everywhere.
      codec: ['auto', 'vp9', 'h264', 'av1'].includes(p.codec) ? p.codec : 'auto',
      // Push to talk: your mic only goes through while you hold the key.
      ptt: !!p.ptt,
      pttKey: p.pttKey || null, // { source: 'hook' | 'dom', code, label }
    };
  },
  save(p) {
    localStorage.setItem('mediaPrefs', JSON.stringify(p));
  },

  /** getUserMedia constraints from the saved settings. */
  constraints(video, p = B.devices.prefs) {
    const audio = {
      echoCancellation: p.echo,
      autoGainControl: p.autoGain,
      noiseSuppression: p.noise !== 'off',
    };
    // Chrome's stronger, voice-only filter where the PC supports it.
    if (p.noise === 'strong') audio.voiceIsolation = true;
    if (p.mic && p.mic !== 'default') audio.deviceId = { exact: p.mic };
    let v = false;
    if (video) {
      v = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: p.camFps || 30 } };
      if (p.camera) v.deviceId = { exact: p.camera };
      else v.facingMode = { ideal: B.devices.facing };
    }
    return { audio, video: v };
  },

  /**
   * Opens a camera, getting less fussy each time it fails: the size and frame rate you picked,
   * then any camera at that size, then whatever the camera gives by default. Some webcams
   * (and browsers) refuse exact sizes or frame rates and report it as "in use".
   */
  async openCamera(video) {
    if (B.devices.insecure()) throw Object.assign(new Error(B.devices.INSECURE), { name: 'InsecureError' });
    const tries = [video];
    if (video.deviceId) tries.push({ ...video, deviceId: undefined });
    tries.push({ deviceId: video.deviceId, facingMode: video.facingMode, width: { ideal: 1280 }, height: { ideal: 720 } });
    tries.push(true);
    let last;
    for (const v of tries) {
      try {
        return await navigator.mediaDevices.getUserMedia({ video: v });
      } catch (e) {
        last = e;
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') break; // asking again won't help
      }
    }
    throw last;
  },

  /** A plain-English reason the camera wouldn't open. */
  cameraError(e) {
    const where = B.isWeb ? 'the camera permission for this site (the icon by the address bar)' : B.isLinux ? 'that no other app is using it' : 'Windows Settings → Privacy → Camera';
    switch (e?.name) {
      case 'InsecureError':
        return B.devices.INSECURE;
      case 'NotAllowedError':
      case 'SecurityError':
        return `Bants isn't allowed to use your camera. Check ${where}.`;
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'No camera found.';
      case 'NotReadableError':
      case 'AbortError':
        return "Your camera wouldn't start. If another app or browser tab has it open, close that and try again.";
      default:
        return `Couldn't open your camera${e?.message ? ` (${e.message})` : ''}.`;
    }
  },

  /**
   * Your microphone (and camera) as set in Settings. If a saved device has been
   * unplugged, falls back to the Windows default rather than failing the call.
   */
  /** Phones: which way the camera faces. Browsers often pick the back camera unless asked. */
  facing: 'user',
  isPhone: () => window.matchMedia('(pointer: coarse)').matches && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),

  INSECURE: 'Cameras and microphones only work on a secure (https) link. Use the bar at the top to switch.',

  /** Browsers hide cameras and mics on plain http addresses (like http://192.168.x.x). */
  insecure: () => !navigator.mediaDevices?.getUserMedia,

  async open(video, p = B.devices.prefs) {
    if (B.devices.insecure()) throw Object.assign(new Error(B.devices.INSECURE), { name: 'InsecureError' });
    let raw;
    try {
      raw = await navigator.mediaDevices.getUserMedia(B.devices.constraints(video, p));
    } catch (e) {
      if (video && e.name !== 'NotAllowedError') {
        // Get the mic on its own, then the camera the forgiving way. A call without video beats no call.
        raw = await B.devices.open(false, p);
        try {
          (await B.devices.openCamera(B.devices.constraints(true, p).video)).getVideoTracks().forEach((t) => raw.addTrack(t));
        } catch (ce) {
          B.toast(B.devices.cameraError(ce));
        }
        return raw;
      }
      if (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError') throw e;
      raw = await navigator.mediaDevices.getUserMedia(B.devices.constraints(video, { ...p, mic: 'default', camera: '' }));
    }
    return p.noise === 'strong' ? B.devices.gated(raw, p.gate) : raw;
  },

  /**
   * Noise gate: when you're not talking, your mic goes silent, so keyboards, fans and
   * dogs between sentences don't come through. Opens instantly, closes gently.
   */
  gated(raw, threshold) {
    const track = raw.getAudioTracks()[0];
    if (!track) return raw;
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    const gain = ctx.createGain();
    const out = ctx.createMediaStreamDestination();
    src.connect(analyser);
    src.connect(gain).connect(out);
    const buf = new Float32Array(analyser.fftSize);
    let openUntil = 0;
    const tick = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      const level = Math.sqrt(sum / buf.length);
      const now = ctx.currentTime;
      if (level > threshold) openUntil = now + 0.35; // keep open a moment after you stop
      const target = now < openUntil ? 1 : 0;
      gain.gain.setTargetAtTime(target, now, target ? 0.01 : 0.08);
    }, 20);
    const processed = out.stream.getAudioTracks()[0];
    // Muting / stopping the processed track should reach the real mic too.
    const stop = processed.stop.bind(processed);
    processed.stop = () => {
      clearInterval(tick);
      track.stop();
      stop();
      ctx.close().catch(() => {});
    };
    Object.defineProperty(processed, 'enabled', {
      get: () => track.enabled,
      set: (v) => { track.enabled = v; },
    });
    return new MediaStream([processed, ...raw.getVideoTracks()]);
  },

  /** Lists devices. Labels only show once the app has had microphone access, so ask first. */
  async list() {
    let probe = null;
    const first = await navigator.mediaDevices.enumerateDevices();
    if (!first.some((d) => d.label)) {
      probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: first.some((d) => d.kind === 'videoinput') }).catch(() => null);
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    probe?.getTracks().forEach((t) => t.stop());
    const pick = (kind) => all.filter((d) => d.kind === kind && d.deviceId !== 'communications');
    return { mics: pick('audioinput'), speakers: pick('audiooutput'), cameras: pick('videoinput') };
  },

  /** Plays call audio through the chosen speaker. */
  applySpeaker(el) {
    const id = B.devices.prefs.speaker;
    if (el.setSinkId && id && id !== 'default') el.setSinkId(id).catch(() => {});
  },

  // ───────────── the settings window ─────────────

  async openSettings() {
    const D = B.devices;
    const p = D.prefs;
    let devices;
    try {
      devices = await D.list();
    } catch {
      devices = { mics: [], speakers: [], cameras: [] };
    }
    const option = (d, sel, fallback) => B.h('option', { value: d.deviceId, selected: d.deviceId === sel }, d.label || fallback);
    const mic = B.h('select.field', devices.mics.map((d, i) => option(d, p.mic, `Microphone ${i + 1}`)));
    const speaker = B.h('select.field', devices.speakers.length
      ? devices.speakers.map((d, i) => option(d, p.speaker, `Speaker ${i + 1}`))
      : [B.h('option', { value: 'default' }, 'System default')]);
    const camera = B.h('select.field', [B.h('option', { value: '', selected: !p.camera }, 'System default'), ...devices.cameras.map((d, i) => option(d, p.camera, `Camera ${i + 1}`))]);
    let noise = p.noise;
    const noiseRow = B.h('div.filters', { style: { padding: 0 } });
    const noiseHelp = B.h('div.hint');
    const gateRow = B.h('div.gate-row');
    const gate = B.h('input', { type: 'range', min: 0.005, max: 0.12, step: 0.005, value: p.gate });
    const drawNoise = () => {
      noiseRow.replaceChildren(...[['off', 'Off'], ['standard', 'Standard'], ['strong', 'Strong']].map(([k, label]) =>
        B.h('button.chip' + (noise === k ? '.on' : ''), { onclick: () => { noise = k; drawNoise(); restartTest(); } }, label)));
      noiseHelp.textContent = {
        off: 'Everything your mic hears goes through. Best for music.',
        standard: 'Removes steady hum, fans and hiss. Good for most rooms.',
        strong: "Also cuts out keyboards, clicks and noise between sentences. Only your voice gets through when you're talking.",
      }[noise];
      gateRow.classList.toggle('hidden', noise !== 'strong');
    };
    const echo = B.h('input', { type: 'checkbox', checked: p.echo });
    const autoGain = B.h('input', { type: 'checkbox', checked: p.autoGain });

    // Live mic meter, and a camera preview, using the settings as they're picked.
    const meter = B.h('div.meter', B.h('div.meter-fill'), B.h('div.meter-gate'));
    const preview = B.h('video.cam-preview', { autoplay: true, muted: true, playsInline: true });
    const camNote = B.h('div.hint');
    let test = null;
    let camStream = null;
    let raf = 0;
    let camRes = p.camRes;
    let camFps = p.camFps;
    const camQuality = B.h('div.filters', { style: { padding: 0, flexWrap: 'wrap' } });
    const drawCamQuality = () => camQuality.replaceChildren(
      ...[['360', '360p'], ['720', '720p'], ['1080', '1080p']].map(([k, l]) => B.h('button.chip' + (camRes === k ? '.on' : ''), { onclick: () => { camRes = k; drawCamQuality(); } }, l)),
      ...[15, 30, 60].map((f) => B.h('button.chip' + (camFps === f ? '.on' : ''), { title: f === 60 ? 'Smoothest. Your webcam needs to support 60 fps, or it uses the most it can.' : '', onclick: () => { camFps = f; drawCamQuality(); } }, `${f} fps`)));
    drawCamQuality();
    let codec = p.codec;
    let chimesOn = true;
    try { chimesOn = localStorage.getItem('voiceChimes') !== 'off'; } catch {}
    const chimes = B.h('input', { type: 'checkbox', checked: chimesOn, onchange: (e) => { try { localStorage.setItem('voiceChimes', e.target.checked ? 'on' : 'off'); } catch {} } });
    const codecRow = B.h('div.filters', { style: { padding: 0, flexWrap: 'wrap' } });
    const codecHelp = B.h('div.hint');
    const drawCodec = () => {
      codecRow.replaceChildren(...[['auto', 'Auto (VP8)'], ['vp9', 'VP9'], ['h264', 'H.264'], ['av1', 'AV1']].map(([k, l]) =>
        B.h('button.chip' + (codec === k ? '.on' : ''), { onclick: () => { codec = k; drawCodec(); } }, l)));
      codecHelp.textContent = {
        auto: 'The safe choice: every phone and PC can always show it.',
        vp9: 'Sharper for the same internet speed. Uses a bit more of your PC.',
        h264: "Uses your graphics card where it can. Some phones don't get on with it, so if someone's picture goes black, switch back to Auto.",
        av1: 'Best picture for the data. People whose devices can’t do AV1 automatically get VP8.',
      }[codec];
    };
    drawCodec();
    const ptt = B.h('input', { type: 'checkbox', checked: p.ptt });
    let pttKey = p.pttKey;
    const pttBtn = B.h('button.btn.white');
    const drawPtt = () => { pttBtn.textContent = pttKey ? `Key: ${pttKey.label}` : 'Pick a key'; };
    drawPtt();
    pttBtn.onclick = async () => {
      pttBtn.textContent = 'Press any key or mouse button…';
      const k = await B.ptt.record();
      if (k) pttKey = k;
      drawPtt();
    };
    const current = () => ({ ...p, mic: mic.value || 'default', speaker: speaker.value || 'default', camera: camera.value, noise, echo: echo.checked, autoGain: autoGain.checked, gate: Number(gate.value), camRes, camFps, codec, ptt: ptt.checked, pttKey });
    const stopTest = () => {
      cancelAnimationFrame(raf);
      test?.stream.getTracks().forEach((t) => t.stop());
      test?.ctx.close().catch(() => {});
      test = null;
    };
    const restartTest = async () => {
      stopTest();
      try {
        const stream = await D.open(false, current());
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);
        test = { stream, ctx };
        const fill = meter.querySelector('.meter-fill');
        meter.querySelector('.meter-gate').style.left = Math.min(100, (Number(gate.value) / 0.25) * 100) + '%';
        meter.querySelector('.meter-gate').style.display = noise === 'strong' ? 'block' : 'none';
        const draw = () => {
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const x of buf) sum += x * x;
          const level = Math.sqrt(sum / buf.length);
          fill.style.width = Math.min(100, (level / 0.25) * 100) + '%';
          raf = requestAnimationFrame(draw);
        };
        draw();
      } catch (e) {
        meter.querySelector('.meter-fill').style.width = '0';
        B.toast("Couldn't open that microphone");
      }
    };
    const restartCam = async () => {
      camStream?.getTracks().forEach((t) => t.stop());
      camStream = null;
      if (!devices.cameras.length) {
        camNote.textContent = 'No camera found.';
        return;
      }
      try {
        camStream = await B.devices.openCamera(B.devices.constraints(true, current()).video);
        preview.srcObject = camStream;
        camNote.textContent = '';
      } catch (e) {
        camNote.textContent = B.devices.cameraError(e);
      }
    };
    mic.onchange = restartTest;
    echo.onchange = restartTest;
    autoGain.onchange = restartTest;
    gate.oninput = () => {
      meter.querySelector('.meter-gate').style.left = Math.min(100, (Number(gate.value) / 0.25) * 100) + '%';
    };
    gate.onchange = restartTest;
    camera.onchange = restartCam;
    const playTest = () => {
      // A short two-note chime through the chosen speaker.
      const a = new Audio('sounds/sound_message_arcade.ogg');
      D.applySpeakerTo(a, speaker.value);
      a.play().catch(() => {});
    };
    drawNoise();
    gateRow.append(B.h('span', 'Sensitivity'), gate, B.h('span.hint', 'Drag right if background noise still gets through, left if your quiet words get cut off.'));

    const { close } = B.ui.modal('Voice & video', B.h('div.media-settings',
      B.h('label', 'Microphone'), mic,
      meter,
      B.h('div.hint', 'Talk and watch the bar move.'),
      B.h('label', 'Background noise reduction'), noiseRow, noiseHelp, gateRow,
      B.h('label.pick-row', echo, 'Echo cancellation (stops others hearing themselves through your speakers)'),
      B.h('label.pick-row', autoGain, 'Automatically adjust mic volume'),
      B.h('label.pick-row', ptt, 'Push to talk (your mic is only on while you hold a key)'),
      B.h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, pttBtn,
        B.h('span.hint', B.ptt.global() ? 'Works even when Bants is in the background, so it’s fine for games.' : 'Works while Bants is the window in front.')),
      B.h('label', 'Speaker'),
      B.h('div', { style: { display: 'flex', gap: '8px' } }, speaker, B.h('button.btn.white', { onclick: playTest }, 'Test')),
      B.h('label', 'Camera'), camera, preview, camNote,
      B.h('label', 'Camera quality in voice channels'), camQuality,
      B.h('label', 'Video format'), codecRow, codecHelp,
      B.h('label', 'Camera background (voice channels)'), B.bgfx.settingsRow(),
      B.h('div.hint', 'Blur or a picture behind you. Worked out on your PC; the first time it downloads a small model.'),
      B.h('label.pick-row', chimes, 'Play a chime when people join or leave a call or voice channel'),
      B.h('label', 'Your voice channel sounds'), B.vx.soundSetting('joinSound', 'When you join'), B.vx.soundSetting('leaveSound', 'When you leave'),
      B.h('div.hint', "Screen share quality is picked each time you go live.")), [
      ['Cancel', 'white', () => { stopTest(); camStream?.getTracks().forEach((t) => t.stop()); }],
      ['Save', '', async () => {
        stopTest();
        camStream?.getTracks().forEach((t) => t.stop());
        D.save(current());
        await B.calls.applyDeviceChange?.();
        B.ptt.configure();
        B.toast('Saved');
      }],
    ]);
    // Closing with Esc or clicking outside should also free the mic and camera.
    const bg = B.$$('.modal-bg').at(-1);
    new MutationObserver((_, obs) => {
      if (!bg.isConnected) {
        stopTest();
        camStream?.getTracks().forEach((t) => t.stop());
        obs.disconnect();
      }
    }).observe(document.body, { childList: true });
    restartTest();
    restartCam();
    return close;
  },

  applySpeakerTo(el, id) {
    if (el.setSinkId && id && id !== 'default') el.setSinkId(id).catch(() => {});
  },
};
