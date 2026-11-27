// Camera backgrounds for voice channels: blur, or your own picture behind you.
// Uses Google's MediaPipe selfie segmenter (runs on your PC; the model downloads once, ~250 KB).
// If it can't load, the camera just carries on without the effect.
B.bgfx = {
  segmenter: null,
  loading: null,

  get prefs() {
    return { mode: localStorage.getItem('bgMode') || 'none', image: localStorage.getItem('bgImage') || null };
  },

  async load() {
    if (B.bgfx.segmenter) return B.bgfx.segmenter;
    B.bgfx.loading ||= (async () => {
      const base = new URL('../node_modules/@mediapipe/tasks-vision/', location.href).href;
      const vision = await import(base + 'vision_bundle.mjs');
      const files = await vision.FilesetResolver.forVisionTasks(base + 'wasm');
      B.bgfx.segmenter = await vision.ImageSegmenter.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      return B.bgfx.segmenter;
    })();
    try {
      return await B.bgfx.loading;
    } catch (e) {
      B.bgfx.loading = null;
      throw e;
    }
  },

  /**
   * Wraps a camera stream: returns a new stream with the background blurred or replaced.
   * Stopping the returned stream's track stops the camera too.
   */
  async apply(stream) {
    const { mode, image } = B.bgfx.prefs;
    if (mode === 'none') return stream;
    let seg;
    try {
      seg = await B.bgfx.load();
    } catch {
      B.toast("Couldn't load camera backgrounds, so your camera's on without one");
      return stream;
    }
    const src = stream.getVideoTracks()[0];
    const settings = src.getSettings();
    const w = settings.width || 1280;
    const h = settings.height || 720;
    const fps = settings.frameRate || 30;
    const video = B.h('video', { muted: true, playsInline: true, autoplay: true });
    video.srcObject = stream;
    await video.play().catch(() => {});
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    // The person, cut out with the mask.
    const person = document.createElement('canvas');
    person.width = w; person.height = h;
    const pctx = person.getContext('2d');
    const maskCanvas = document.createElement('canvas');
    const mctx = maskCanvas.getContext('2d');
    let bg = null;
    if (mode === 'image' && image) {
      bg = new Image();
      bg.src = image;
      await bg.decode().catch(() => { bg = null; });
    }
    let running = true;
    let last = -1;
    let smooth = null;
    const draw = () => {
      if (!running) return;
      if (video.readyState >= 2 && video.currentTime !== last) {
        last = video.currentTime;
        const now = performance.now();
        const res = seg.segmentForVideo(video, now);
        const conf = res.confidenceMasks?.[0];
        if (conf) {
          const mw = conf.width;
          const mh = conf.height;
          const data = conf.getAsFloat32Array();
          // Blend with the last mask so edges don't flicker.
          if (!smooth || smooth.length !== data.length) smooth = new Float32Array(data);
          else for (let i = 0; i < data.length; i++) smooth[i] = smooth[i] * 0.35 + data[i] * 0.65;
          if (maskCanvas.width !== mw) { maskCanvas.width = mw; maskCanvas.height = mh; }
          const img = mctx.createImageData(mw, mh);
          for (let i = 0; i < smooth.length; i++) {
            let a = (smooth[i] - 0.35) / 0.3;
            a = a < 0 ? 0 : a > 1 ? 1 : a;
            img.data[i * 4 + 3] = a * 255;
          }
          mctx.putImageData(img, 0, 0);
          conf.close();
          // Background
          ctx.save();
          if (bg) {
            const s = Math.max(w / bg.width, h / bg.height);
            ctx.drawImage(bg, (w - bg.width * s) / 2, (h - bg.height * s) / 2, bg.width * s, bg.height * s);
          } else {
            ctx.filter = mode === 'blur-strong' ? 'blur(22px)' : 'blur(12px)';
            ctx.drawImage(video, 0, 0, w, h);
          }
          ctx.restore();
          // You, cut out by the (softened) mask, on top.
          pctx.globalCompositeOperation = 'copy';
          pctx.filter = 'blur(2px)';
          pctx.drawImage(maskCanvas, 0, 0, w, h);
          pctx.filter = 'none';
          pctx.globalCompositeOperation = 'source-in';
          pctx.drawImage(video, 0, 0, w, h);
          ctx.drawImage(person, 0, 0);
        }
      }
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(draw);
      else requestAnimationFrame(draw);
    };
    draw();
    const outStream = out.captureStream(fps);
    const track = outStream.getVideoTracks()[0];
    // Stopping the processed track stops everything.
    const stop = track.stop.bind(track);
    track.stop = () => { running = false; stop(); src.stop(); video.srcObject = null; };
    return outStream;
  },

  /** Settings: none / blur / picture, and picking the picture (shrunk and kept on this PC). */
  settingsRow() {
    let { mode } = B.bgfx.prefs;
    const row = B.h('div.filters', { style: { padding: 0, flexWrap: 'wrap' } });
    const thumb = B.h('img.bg-thumb', { alt: '' });
    const pick = B.h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    pick.onchange = async () => {
      const f = pick.files[0];
      if (!f) return;
      const bmp = await createImageBitmap(f);
      const s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      try {
        localStorage.setItem('bgImage', c.toDataURL('image/jpeg', 0.85));
        localStorage.setItem('bgMode', 'image');
        mode = 'image';
      } catch { B.toast('That picture is too big'); }
      draw();
    };
    const draw = () => {
      const img = localStorage.getItem('bgImage');
      thumb.src = img || '';
      thumb.style.display = img ? 'block' : 'none';
      row.replaceChildren(...[
        ...[['none', 'None'], ['blur', 'Blur'], ['blur-strong', 'Strong blur']].map(([k, l]) => B.h('button.chip' + (mode === k ? '.on' : ''), { onclick: () => { mode = k; localStorage.setItem('bgMode', k); draw(); } }, l)),
        B.h('button.chip' + (mode === 'image' ? '.on' : ''), { onclick: () => { if (img) { mode = 'image'; localStorage.setItem('bgMode', 'image'); draw(); } else pick.click(); } }, '🖼 Picture'),
        img ? B.h('button.chip', { onclick: () => pick.click() }, 'Change picture') : null,
        thumb, pick].filter(Boolean));
    };
    draw();
    return row;
  },
};
