// Activities in a voice channel: watch YouTube together, Trivia, and Draw & guess.
// The server keeps the one true state for the room (together.state) and everyone draws it.

B.together = {
  state: null, // the room's activity, or null
  channelId: null,
  offset: 0, // server clock − our clock, in ms
  myWord: null, // Draw & guess: the word, when you're drawing
  answers: null, // Trivia: who picked what, once it's revealed
  feed: [], // Draw & guess: guesses so far this round
  strokes: [],
  hosts: new Set(),

  serverNow: () => Date.now() + B.together.offset,
  inRoom: () => !!B.together.state && B.calls.state?.voice === B.together.channelId,
  send(msg) { B.realtime.send({ ...msg, clientId: 'together' }); },
  nameOf(id) {
    const st = B.together.state;
    if (id === B.store.me?.id) return 'You';
    return st?.names?.[id] || st?.byName || B.calls.state?.participants?.get(id)?.displayName || 'Someone';
  },

  start() {
    B.realtime.on((ev) => B.together.handle(ev));
    // Count-downs tick along without redrawing everything.
    setInterval(() => {
      for (const h of B.together.hosts) {
        if (!h.isConnected) { B.together.hosts.delete(h); continue; }
        for (const t of h.querySelectorAll('[data-ends]')) {
          const left = Math.max(0, Math.ceil((Number(t.dataset.ends) - B.together.serverNow()) / 1000));
          t.textContent = `⏱ ${left}s`;
          t.classList.toggle('low', left <= 5);
        }
        if (h._watch) B.together.watchTick(h);
      }
    }, 500);
  },

  handle(ev) {
    const T = B.together;
    switch (ev.type) {
      case 'call.joined':
        if (!B.calls.state?.voice) return;
        T.channelId = B.calls.state.voice;
        T.apply(ev.together || null);
        break;
      case 'together.state':
        if (ev.channelId !== B.calls.state?.voice) return;
        T.channelId = ev.channelId;
        T.apply(ev.state);
        break;
      case 'together.trivia.answers':
        T.answers = ev.answers;
        T.redraw();
        break;
      case 'together.draw.word':
        T.myWord = ev.word;
        T.redraw();
        break;
      case 'together.draw.stroke':
        T.strokes.push(ev.stroke);
        for (const h of T.hosts) h._paint?.(ev.stroke);
        break;
      case 'together.draw.clear':
        T.strokes = [];
        for (const h of T.hosts) h._paint?.();
        break;
      case 'together.draw.guess':
        T.feed.push(ev);
        if (T.feed.length > 60) T.feed.shift();
        T.redraw();
        break;
      case 'error':
        if (ev.clientId === 'together') B.toast(ev.error || 'That didn’t work');
        break;
    }
  },

  apply(state) {
    const T = B.together;
    const old = T.state;
    if (state?.serverNow) T.offset = state.serverNow - Date.now();
    // A new round (or a different game): start the round's bits afresh.
    if (!state || state.kind !== old?.kind || state.round !== old?.round) { T.answers = null; T.feed = []; }
    if (state?.kind === 'draw') {
      if (state.drawer !== B.store.me?.id) T.myWord = null;
      T.strokes = state.strokes || [];
    }
    T.state = state;
    T.redraw(true);
  },

  redraw(full = false) {
    const S = B.servers;
    if (full) return S.renderStage();
    for (const h of B.together.hosts) if (h.isConnected) B.together.paint(h, h._channel);
  },

  /**
   * Called by the voice stage each time it draws. Keeps a lasting box at the top of the stage
   * for the activity (so the video doesn't restart on every redraw) and returns the part the
   * rest of the stage fills.
   */
  parts(el, c) {
    if (!el._inner || !el.contains(el._inner) || !el.contains(el._host)) {
      el._host = B.h('div.together-host');
      el._inner = B.h('div.stage-inner');
      el.replaceChildren(el._host, el._inner);
    }
    el._host._channel = c;
    B.together.hosts.add(el._host);
    B.together.paint(el._host, c);
    el.classList.toggle('together-on', B.together.inRoom() && B.together.channelId === c.id);
    return el._inner;
  },

  /** "🎮 Activities" in the stage's buttons. */
  button(c) {
    const T = B.together;
    return B.h('button.vc-btn' + (T.inRoom() ? '.active' : ''), {
      title: 'Watch YouTube or play a game together',
      onclick: (ev) => {
        const r = ev.currentTarget.getBoundingClientRect();
        B.ui.menu(r.left, r.top, [
          ['📺', 'Watch together', () => T.askLink(false)],
          T.state?.kind === 'watch' ? ['➕', 'Add a video to the queue', () => T.askLink(true)] : null,
          ['❓', 'Trivia', () => T.send({ type: 'together.trivia.start', rounds: 10 })],
          ['✏️', 'Draw & guess', () => T.send({ type: 'together.draw.start' })],
          T.inRoom() ? ['⏹', 'Stop the activity', () => T.send({ type: 'together.stop' })] : null,
        ], { above: true });
      },
    }, B.h('span', '🎮'), B.h('span', 'Activities'));
  },

  askLink(queue) {
    const box = B.h('input.field', { placeholder: 'https://www.youtube.com/watch?v=…', spellcheck: false });
    B.ui.modal(queue ? 'Add to the queue' : 'Watch together', B.h('div',
      B.h('div.hint', 'Paste a YouTube link. Everyone in the voice channel watches it in sync.'), box), [
      ['Cancel', 'white', null],
      [queue ? 'Add' : 'Play', '', () => {
        const url = box.value.trim();
        if (!url) return false;
        B.together.send({ type: queue ? 'together.watch.queue' : 'together.watch.start', url });
      }],
    ]);
    setTimeout(() => box.focus(), 0);
  },

  paint(host, c) {
    const T = B.together;
    const st = T.state;
    const on = st && T.inRoom() && T.channelId === c?.id;
    if (!on) {
      if (host._kind) { host.replaceChildren(); host._kind = null; host._watch = null; host._paint = null; }
      return;
    }
    if (host._kind !== st.kind) {
      host.replaceChildren();
      host._watch = null; host._paint = null;
      host._kind = st.kind;
    }
    if (st.kind === 'watch') T.paintWatch(host, st);
    else if (st.kind === 'trivia') T.paintTrivia(host, st);
    else if (st.kind === 'draw') T.paintDraw(host, st);
  },

  closeBtn: () => B.h('button.icon-btn.flat', { title: 'Stop the activity', onclick: () => B.together.send({ type: 'together.stop' }) }, '✕'),

  scores(st) {
    const rows = Object.entries(st.scores || {}).sort((a, b) => b[1] - a[1]);
    return B.h('div.tg-scores', rows.map(([u, n], i) => B.h('div.tg-score' + (Number(u) === B.store.me?.id ? '.me' : ''),
      B.h('span.tg-rank', i === 0 && n > 0 ? '👑' : `${i + 1}.`), B.h('span.tg-name', B.together.nameOf(Number(u))), B.h('b', String(n)))));
  },

  // ───────────── Watch together ─────────────

  /** Where the video should be right now, by the room's clock. */
  expected(st) {
    return st.position + (st.playing ? Math.max(0, B.together.serverNow() - st.at) / 1000 : 0);
  },
  cmd(host, func, args = []) {
    host._watch?.frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  },

  paintWatch(host, st) {
    const T = B.together;
    let w = host._watch;
    if (!w) {
      const frame = B.h('iframe.tg-frame', { allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' });
      const bar = B.h('div.tg-bar');
      w = host._watch = { frame, bar, videoId: null, time: null, state: null, lastSync: 0 };
      host.replaceChildren(B.h('div.tg-video', frame), bar);
      const win = host.ownerDocument.defaultView;
      if (!win._tgListening) {
        win._tgListening = true;
        // The player tells us where it's up to, so everyone can be kept in step.
        win.addEventListener('message', (e) => {
          if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin, 'https://x').hostname)) return;
          let d; try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
          for (const h of T.hosts) {
            const ww = h._watch;
            if (!ww || ww.frame.contentWindow !== e.source) continue;
            if (d.event === 'onReady' || d.event === 'initialDelivery') T.sync(h, true);
            const info = d.info || {};
            if (typeof info.currentTime === 'number') ww.time = { t: info.currentTime, at: Date.now() };
            if (typeof info.playerState === 'number') {
              ww.state = info.playerState;
              // Finished: whoever started it moves the room on to the next one.
              if (info.playerState === 0 && T.state?.kind === 'watch' && T.isLead() && !ww.ended) {
                ww.ended = true;
                T.send({ type: 'together.watch.control', next: true });
              }
            }
          }
        });
      }
    }
    if (w.videoId !== st.videoId) {
      w.videoId = st.videoId;
      w.ended = false;
      w.time = null;
      const start = Math.floor(T.expected(st));
      w.frame.onload = () => {
        // Ask the player to report back, then line it up.
        w.frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'bants', channel: 'widget' }), '*');
        setTimeout(() => T.sync(host, true), 600);
      };
      const origin = /^https?:/.test(location.origin) ? `&origin=${encodeURIComponent(location.origin)}` : '';
      w.frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(st.videoId)}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&modestbranding=1&start=${start}${origin}`;
    } else T.sync(host, true);

    const pos = () => T.expected(T.state);
    const ctl = (m) => T.send({ type: 'together.watch.control', ...m });
    fill(w.bar,
      B.h('button.vc-btn', { title: st.playing ? 'Pause for everyone' : 'Play for everyone', onclick: () => ctl({ playing: !st.playing, position: pos() }) }, st.playing ? '⏸' : '▶️'),
      B.h('button.vc-btn', { title: 'Back 10 seconds', onclick: () => ctl({ position: Math.max(0, pos() - 10) }) }, '⏪'),
      B.h('button.vc-btn', { title: 'Forward 10 seconds', onclick: () => ctl({ position: pos() + 10 }) }, '⏩'),
      B.h('button.vc-btn', { title: st.queue?.length ? 'Next in the queue' : 'Nothing queued: this stops it', onclick: () => ctl({ next: true }) }, '⏭'),
      B.h('button.vc-btn', { title: 'Add a video to the queue', onclick: () => T.askLink(true) }, '➕'),
      B.h('span.tg-note', `Started by ${st.by === B.store.me?.id ? 'you' : st.byName || 'someone'}` + (st.queue?.length ? ` · ${st.queue.length} up next` : '')),
      T.closeBtn());
  },

  /** Whose app moves things along when a video ends: the starter, or the first person left. */
  isLead() {
    const st = B.together.state;
    const me = B.store.me?.id;
    const here = [me, ...(B.calls.state?.participants?.keys() || [])];
    const lead = here.includes(st?.by) ? st.by : Math.min(...here);
    return lead === me;
  },

  /** Line the player up with the room: play/pause, and jump if it's drifted. */
  sync(host, force = false) {
    const T = B.together;
    const st = T.state;
    const w = host._watch;
    if (!w || st?.kind !== 'watch') return;
    const want = T.expected(st);
    const have = w.time ? w.time.t + (w.state === 1 ? (Date.now() - w.time.at) / 1000 : 0) : null;
    if (force || have === null || Math.abs(have - want) > 2) {
      if (Date.now() - w.lastSync > 1500 || force) {
        w.lastSync = Date.now();
        T.cmd(host, 'seekTo', [want, true]);
      }
    }
    if (st.playing && w.state !== 1 && w.state !== 3) T.cmd(host, 'playVideo');
    if (!st.playing && w.state === 1) T.cmd(host, 'pauseVideo');
  },
  watchTick(host) {
    const w = host._watch;
    if (!w || Date.now() - w.lastSync < 5000) return;
    B.together.sync(host);
  },

  // ───────────── Trivia ─────────────

  paintTrivia(host, st) {
    const T = B.together;
    const me = B.store.me?.id;
    const mine = T.answers?.[me] ?? host._picked?.[st.round];
    const head = B.h('div.tg-head',
      B.h('b', '❓ Trivia'),
      B.h('span.tg-round', st.finished ? 'Final scores' : `Question ${st.round} of ${st.rounds}`),
      !st.finished && st.reveal === null && st.endsAt ? B.h('span.tg-timer', { dataset: { ends: st.endsAt } }, '') : null,
      B.h('div', { style: { flex: '1' } }), T.closeBtn());
    let body;
    if (st.finished) {
      const top = Object.entries(st.scores || {}).sort((a, b) => b[1] - a[1])[0];
      body = B.h('div.tg-main',
        B.h('div.tg-big', top && top[1] > 0 ? `🏆 ${T.nameOf(Number(top[0]))} ${Number(top[0]) === me ? 'win' : 'wins'}!` : 'Nobody scored. Rough one!'),
        B.h('button.btn', { onclick: () => T.send({ type: 'together.trivia.start', rounds: st.rounds }) }, 'Play again'));
    } else {
      const picked = (i) => {
        if (mine !== undefined || st.reveal !== null) return;
        (host._picked ||= {})[st.round] = i;
        T.send({ type: 'together.trivia.answer', choice: i });
        T.paintTrivia(host, st);
      };
      body = B.h('div.tg-main',
        B.h('div.tg-q', st.question || ''),
        B.h('div.tg-options', (st.options || []).map((o, i) => B.h('button.tg-opt'
          + (st.reveal === i ? '.right' : '') + (st.reveal !== null && mine === i && st.reveal !== i ? '.wrong' : '') + (mine === i ? '.picked' : ''), {
          disabled: mine !== undefined || st.reveal !== null, onclick: () => picked(i),
        }, B.h('span.tg-letter', 'ABCD'[i]), B.h('span', o),
        st.reveal !== null && T.answers ? B.h('span.tg-who', Object.entries(T.answers).filter(([, a]) => a === i).map(([u]) => T.nameOf(Number(u))).join(', ')) : null))),
        B.h('div.tg-note', st.reveal !== null
          ? (mine === st.reveal ? '✅ Nice one!' : mine === undefined ? '⌛ Too slow!' : '❌ Not this time.')
          : `${st.answered?.length || 0} answered` + (mine !== undefined ? ' · waiting for the others…' : '')),
        st.reveal !== null ? B.h('button.btn.white', { onclick: () => T.send({ type: 'together.trivia.next' }) }, st.round >= st.rounds ? 'See the scores' : 'Next question') : null);
    }
    host.replaceChildren(B.h('div.tg-panel', head, B.h('div.tg-cols', body, T.scores(st))));
  },

  // ───────────── Draw & guess ─────────────

  colours: ['#111111', '#E5484D', '#F76B15', '#FFC53D', '#30A46C', '#0090FF', '#8E4EC6', '#FFFFFF'],

  paintDraw(host, st) {
    const T = B.together;
    const me = B.store.me?.id;
    const drawing = st.drawer === me && !st.reveal && !st.finished;
    let d = host._draw;
    if (!d || !host.contains(d.panel)) {
      d = host._draw = { colour: '#111111', size: 6 };
      d.canvas = B.h('canvas.tg-canvas');
      d.head = B.h('div.tg-head');
      d.tools = B.h('div.tg-tools');
      d.side = B.h('div.tg-side');
      d.input = B.h('input.field.tg-guess', { placeholder: 'Type your guess…', maxLength: 60 });
      d.input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !d.input.value.trim()) return;
        T.send({ type: 'together.draw.guess', text: d.input.value.trim() });
        d.input.value = '';
      });
      d.panel = B.h('div.tg-panel', d.head, B.h('div.tg-cols', B.h('div.tg-main', B.h('div.tg-board', d.canvas), d.tools, d.input), d.side));
      host.replaceChildren(d.panel);
      T.setupCanvas(host, d);
    }
    d.drawing = drawing;
    d.canvas.classList.toggle('mine', drawing);
    fill(d.head,
      B.h('b', '✏️ Draw & guess'),
      B.h('span.tg-round', st.finished ? 'Final scores' : `Round ${st.round} of ${st.rounds}`),
      !st.finished && !st.reveal && st.endsAt ? B.h('span.tg-timer', { dataset: { ends: st.endsAt } }, '') : null,
      B.h('span.tg-word', st.finished ? '' : st.reveal ? `It was: ${st.reveal}` : drawing && T.myWord ? `Draw: ${T.myWord}` : st.hint || ''),
      B.h('div', { style: { flex: '1' } }), T.closeBtn());
    fill(d.tools, drawing ? [
      ...T.colours.map((col) => B.h('button.tg-swatch' + (d.colour === col ? '.on' : ''), { style: { background: col }, title: col === '#FFFFFF' ? 'Rubber' : '', onclick: () => { d.colour = col; T.paintDraw(host, T.state); } })),
      ...[3, 6, 14, 28].map((sz) => B.h('button.tg-size' + (d.size === sz ? '.on' : ''), { onclick: () => { d.size = sz; T.paintDraw(host, T.state); } }, B.h('span', { style: { width: Math.max(4, sz / 1.4) + 'px', height: Math.max(4, sz / 1.4) + 'px' } }))),
      B.h('button.btn.white', { onclick: () => { T.strokes = []; d.paint(); T.send({ type: 'together.draw.clear' }); } }, 'Clear'),
    ] : st.finished ? [B.h('button.btn', { onclick: () => T.send({ type: 'together.draw.start' }) }, 'Play again')]
      : [B.h('span.tg-note', st.reveal ? 'Next round in a moment…' : `${T.nameOf(st.drawer)} ${st.drawer === me ? 'are' : 'is'} drawing`)]);
    const guessedMe = st.guessed?.includes(me);
    d.input.hidden = drawing || st.finished || st.drawer === me;
    d.input.disabled = !!st.reveal || guessedMe;
    d.input.placeholder = guessedMe ? 'You got it! 🎉' : 'Type your guess…';
    fill(d.side,
      T.scores(st),
      B.h('div.tg-feed', T.feed.slice(-14).map((g) => B.h('div.tg-line' + (g.correct ? '.ok' : g.close ? '.close' : ''),
        g.correct ? `✅ ${T.nameOf(g.userId)} guessed it!` : g.close ? `🔥 "${g.text}" is close!` : B.h('span', B.h('b', T.nameOf(g.userId) + ': '), g.text)))));
    d.paint();
  },

  setupCanvas(host, d) {
    const T = B.together;
    const cv = d.canvas;
    const ctx = cv.getContext('2d');
    const line = (s) => {
      const w = cv.width;
      ctx.strokeStyle = s.colour;
      ctx.fillStyle = s.colour;
      ctx.lineWidth = s.size * (w / 800);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const pts = s.points;
      if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0][0] * w, pts[0][1] * cv.height, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); return; }
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * w, pts[0][1] * cv.height);
      for (const p of pts.slice(1)) ctx.lineTo(p[0] * w, p[1] * cv.height);
      ctx.stroke();
    };
    d.paint = (one) => {
      const r = cv.getBoundingClientRect();
      const dpr = host.ownerDocument.defaultView.devicePixelRatio || 1;
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (W && (cv.width !== W || cv.height !== H)) { cv.width = W; cv.height = H; one = null; }
      if (one) return line(one);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cv.width, cv.height);
      for (const s of T.strokes) line(s);
      if (d.current) line(d.current);
    };
    host._paint = (one) => d.paint(one);
    new (host.ownerDocument.defaultView.ResizeObserver)(() => d.paint()).observe(cv);

    // Your drawing goes out in little pieces as you go, so the others see it appear.
    let sent = 0;
    const at = (e) => {
      const r = cv.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
    };
    const flush = (end) => {
      const c = d.current;
      if (!c) return;
      const pts = c.points.slice(Math.max(0, sent - 1));
      if (pts.length > (end ? 0 : 1)) {
        const piece = { points: pts.slice(0, 400), colour: c.colour, size: c.size };
        T.strokes.push(piece);
        T.send({ type: 'together.draw.stroke', ...piece });
        sent = c.points.length;
      }
      if (end) { d.current = null; sent = 0; }
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!d.drawing) return;
      cv.setPointerCapture(e.pointerId);
      d.current = { points: [at(e)], colour: d.colour, size: d.size };
      sent = 0;
      d.timer = setInterval(() => flush(false), 120);
      d.paint(d.current);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!d.current) return;
      const p = at(e);
      const last = d.current.points.at(-1);
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.003) return;
      d.current.points.push(p);
      line({ ...d.current, points: [last, p] });
      if (d.current.points.length - sent > 300) flush(false);
    });
    const up = () => { if (!d.current) return; clearInterval(d.timer); flush(true); };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
  },
};
