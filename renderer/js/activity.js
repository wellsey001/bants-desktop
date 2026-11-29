// Activity, like Discord: "🎮 Playing Rocket League" or "🎵 Listening to Spotify".
// The Windows and Linux apps spot it (see activity.js next to main.js) and tell the server; everyone
// sees other people's on profile cards, in DMs and in server member lists.
B.activity = {
  known: new Map(), // userId → activity (null = nothing), from live updates
  mine: null,

  /** Someone's activity: the latest live update, or what came with their profile/member info. */
  of(userId, fallback = null) {
    if (userId === B.store.me?.id) return B.activity.mine;
    return B.activity.known.has(userId) ? B.activity.known.get(userId) : fallback || null;
  },

  /** One line, e.g. "🎮 Playing Rocket League" or "🎵 Listening to Do I Wanna Know?". */
  line(a) {
    if (!a) return '';
    if (a.kind === 'game') return `🎮 Playing ${a.name}`;
    return a.details ? `🎵 Listening to ${a.details}` : `🎵 Listening to ${a.name}`;
  },

  /** How long, e.g. "for 23 minutes". */
  since(a) {
    const mins = Math.max(0, Math.floor((Date.now() - (a.startedAt || Date.now())) / 60000));
    if (mins < 1) return 'just started';
    if (mins < 60) return `for ${mins} minute${mins === 1 ? '' : 's'}`;
    const h = Math.floor(mins / 60);
    return `for ${h} hour${h === 1 ? '' : 's'}${mins % 60 ? ` ${mins % 60} min` : ''}`;
  },

  /** The bigger version for profile cards: picture, name, song and artist, how long. */
  card(a) {
    if (!a) return null;
    const art = a.art ? B.h('img.act-art' + (a.kind === 'game' ? '.wide' : ''), { src: a.art, alt: '', referrerPolicy: 'no-referrer', onerror: (e) => e.target.remove() })
      : B.h('div.act-art.icon', a.kind === 'game' ? '🎮' : '🎵');
    return [
      B.h('div.pc-h', a.kind === 'game' ? 'PLAYING A GAME' : `LISTENING TO ${a.name.toUpperCase()}`),
      B.h('div.act-card', art, B.h('div.act-text',
        B.h('b', a.kind === 'game' ? a.name : a.details || a.name),
        a.kind === 'music' && a.state ? B.h('div', 'by ' + a.state) : null,
        B.h('div.act-time', B.activity.since(a)))),
      a.kind === 'music' && a !== B.activity.mine ? B.h('button.btn.white.listen-along', { onclick: () => B.activity.listenAlong(a) }, '▶ Listen along on Spotify') : null,
    ];
  },

  /** Opens the same song in Spotify (the app on a computer, the website otherwise). */
  listenAlong(a) {
    const q = [a.details || a.name, a.state].filter(Boolean).join(' ');
    const url = B.isWeb ? `https://open.spotify.com/search/${encodeURIComponent(q)}` : `spotify:search:${encodeURIComponent(q)}`;
    window.open(url, '_blank', 'noopener');
  },

  enabled(kind) {
    try { return localStorage.getItem(kind === 'game' ? 'shareGame' : 'shareMusic') !== 'off'; } catch { return true; }
  },

  /** Settings → Activity (Windows and Linux only: the web version and phones can't see your games). */
  settingsSection() {
    if (!window.desktop?.setActivityPrefs) return null;
    const box = (kind, label) => B.h('label.pick-row', B.h('input', {
      type: 'checkbox', checked: B.activity.enabled(kind),
      onchange: (e) => {
        try { localStorage.setItem(kind === 'game' ? 'shareGame' : 'shareMusic', e.target.checked ? 'on' : 'off'); } catch {}
        B.activity.sendPrefs();
      },
    }), label);
    return [
      B.h('label', 'Activity'),
      box('game', 'Show the Steam game I’m playing'),
      box('music', 'Show what I’m listening to on Spotify'),
      B.h('div.hint', 'Your friends and people in your servers see it on your profile, like on Discord.'),
    ];
  },

  sendPrefs() {
    window.desktop?.setActivityPrefs?.({ game: B.activity.enabled('game'), music: B.activity.enabled('music') });
  },

  /** Tell the server (after a reconnect too). */
  share() {
    B.realtime.send({ type: 'activity.set', activity: B.activity.mine });
  },

  changed(userId) {
    B.ui.renderHead?.();
    B.servers?.renderMembers?.();
    // An open profile card for them: show the new activity.
    const pop = B.profiles?.pop;
    if (pop?.dataset.user && Number(pop.dataset.user) === userId) B.profiles.refreshActivity?.(pop, userId);
  },

  start() {
    B.realtime.on((ev) => {
      if (ev.type === 'activity') {
        if (ev.userId === B.store.me?.id) return;
        B.activity.known.set(ev.userId, ev.activity || null);
        B.activity.changed(ev.userId);
      } else if (ev.type === 'ready' && B.activity.mine) B.activity.share();
    });
    if (window.desktop?.onActivity) {
      window.desktop.onActivity((a) => {
        B.activity.mine = a || null;
        B.activity.share();
      });
      B.activity.sendPrefs();
    }
  },
};
