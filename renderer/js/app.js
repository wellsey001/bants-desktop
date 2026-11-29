// Start-up: sign in, load your chats, connect, and wire up notifications and sounds.
B.sounds = {
  play(kind) {
    if (localStorage.getItem('sounds') === 'off') return;
    const a = new Audio(`sounds/sound_${kind}_arcade.ogg`);
    a.volume = 0.5;
    a.play().catch(() => {});
  },
};

B.notify = {
  /** A new message: sound if you're looking at the chat, a Windows notification if you're not. */
  async message(c, m, looking) {
    if (c.muted && !(m.meta?.mentions || []).includes(B.store.me.id)) return;
    const focused = await window.desktop?.isFocused?.().catch(() => document.hasFocus());
    if (looking && focused) return B.sounds.play('incoming');
    const mentioned = (m.meta?.mentions || []).includes(B.store.me.id);
    B.sounds.play(mentioned ? 'mention' : 'message');
    if (localStorage.getItem('notify') === 'off') return;
    const s = B.store;
    const who = s.nameOf(c, m.senderId);
    const title = c.type === 'group' ? s.title(c) : who;
    const body = (c.type === 'group' ? who + ': ' : '') + s.preview(m);
    B.notifyClear.shown.set(String(c.id), Math.max(m.id, B.notifyClear.shown.get(String(c.id)) || 0));
    window.desktop?.notify({ title, body: body.slice(0, 200), tag: String(c.id), silent: true });
  },

  plain(title, body, silent = false, tag = '') {
    if (localStorage.getItem('notify') === 'off') return;
    window.desktop?.notify({ title, body, tag, silent });
  },
};

B.app = {
  async start() {
    if (B.api.token) {
      try {
        await B.app.enter();
        return;
      } catch (e) {
        if (e.status !== 401) {
          // Server unreachable: show the app anyway and keep trying in the background.
          B.toast(e.message);
        }
      }
    }
    B.app.login();
  },

  async enter() {
    await B.store.boot();
    B.ui.mount();
    B.web.ready();
    B.realtime.on((ev) => B.store.handle(ev));
    B.activity.start();
    B.extras.start();
    B.together.start();
    B.realtime.start();
    // Tapping a notification: "12" is a chat, "ch34" a server channel.
    window.desktop?.onOpenChat((tag) => {
      if (!tag) return;
      if (String(tag).startsWith('ch')) { B.servers.setMode?.('servers'); B.servers.openChannel(Number(String(tag).slice(2))); }
      else B.ui.openChat(Number(tag));
    });
    window.desktop?.onUpdateReady((v) => B.ui.showUpdate(v));
    window.desktop?.onResume(() => B.realtime.reconnectNow());
  },

  login(error = '') {
    let server = B.api.server;
    const user = B.h('input.field', { placeholder: 'Username', autocomplete: 'username' });
    const pass = B.h('input.field', { placeholder: 'Password', type: 'password', autocomplete: 'current-password' });
    const err = B.h('div.err', error);
    const btn = B.h('button.btn', 'Sign in');
    const serverLine = B.isWeb ? null : B.h('div.server', { title: 'Change server' }, 'Server: ' + server.replace(/^https?:\/\//, ''));
    if (serverLine) serverLine.onclick = () => {
      const v = prompt('Bants server address', server);
      if (v) {
        server = B.api.normalise(v);
        serverLine.textContent = 'Server: ' + server.replace(/^https?:\/\//, '');
        check();
      }
    };
    // Which server is this? A brand-new one goes to the setup screen; otherwise show its name.
    const sub = B.h('p', 'Sign in with your Bants account');
    const check = async () => {
      try {
        const info = await (await fetch(server + '/api/server')).json();
        if (info.setupNeeded) return B.app.setup(server);
        sub.textContent = info.serverName && info.serverName !== 'Bants' ? `Sign in to ${info.serverName}` : 'Sign in with your Bants account';
      } catch { /* can't reach it yet: signing in will say so */ }
    };
    check();
    const go = async () => {
      if (!user.value.trim() || !pass.value) return (err.textContent = 'Enter your username and password');
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      err.textContent = '';
      try {
        B.api.server = server;
        const r = await B.api.post('/api/auth/login', { username: user.value.trim(), password: pass.value, deviceName: B.isWeb ? 'Web browser' : B.isLinux ? 'Linux PC' : 'Windows PC' });
        B.api.token = r.token;
        await B.app.enter();
      } catch (e) {
        err.textContent = e.message;
        btn.disabled = false;
        btn.textContent = 'Sign in';
      }
    };
    btn.onclick = go;
    pass.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    user.addEventListener('keydown', (e) => e.key === 'Enter' && pass.focus());
    B.$('#app').replaceChildren(B.h('div.login', B.h('div.card.chunky',
      B.h('img', { src: 'img/logo.png', alt: 'Bants' }),
      B.h('h1.brico', 'Bants'),
      sub,
      user, pass, err, btn, serverLine,
      B.isWeb
        ? B.h('p', { style: { fontSize: '13px', marginTop: '12px' } }, 'No account? ', B.h('a', { href: '#', onclick: (e) => { e.preventDefault(); B.app.register(); } }, 'Make one'))
        : B.h('p', { style: { fontSize: '12px', marginTop: '12px' } }, 'No account? Make one in the Bants phone app first.'))));
    setTimeout(() => user.focus(), 0);
  },

  /**
   * First-time setup of a brand-new server: name it, make the owner's account (the admin) and
   * choose who can join. Needs the setup code from the server's log, so only whoever runs the
   * server can do it.
   */
  setup(server = B.api.server) {
    const f = (placeholder, extra = {}) => B.h('input.field', { placeholder, ...extra });
    const code = f('XXXX-XXXX', { autocomplete: 'off', style: { textTransform: 'uppercase', letterSpacing: '2px' } });
    const sname = f('Server name, e.g. The Lads', { maxLength: 40 });
    const name = f('Your name (what friends see)', { autocomplete: 'name', maxLength: 50 });
    const user = f('Username', { autocomplete: 'username', maxLength: 24 });
    const pass = f('Password (8+ characters)', { type: 'password', autocomplete: 'new-password' });
    let mode = 'invite';
    const invite = f('Sign-up code to give your friends', { maxLength: 64 });
    const modes = B.h('div.setup-modes');
    const drawModes = () => {
      modes.replaceChildren(...[
        ['invite', '🔑 With a sign-up code', 'Only people you give the code to'],
        ['open', '🌍 Anyone', 'Anyone who finds your server'],
        ['closed', '🔒 Nobody yet', 'Turn sign-ups on later on the admin page'],
      ].map(([id, label, hint]) => B.h('button.setup-mode' + (mode === id ? '.on' : ''), {
        type: 'button', onclick: () => { mode = id; drawModes(); },
      }, B.h('b', label), B.h('span', hint))));
      invite.style.display = mode === 'invite' ? '' : 'none';
    };
    drawModes();
    const err = B.h('div.err');
    const btn = B.h('button.btn', 'Finish setup');
    const go = async () => {
      if (!code.value.trim()) return (err.textContent = 'Enter the setup code from the server’s log');
      if (!user.value.trim() || pass.value.length < 8) return (err.textContent = 'Pick a username and a password of at least 8 characters');
      btn.disabled = true;
      err.textContent = '';
      try {
        B.api.server = server;
        const r = await B.api.post('/api/setup', {
          code: code.value.trim(), serverName: sname.value.trim() || 'Bants',
          username: user.value.trim(), password: pass.value, displayName: name.value.trim() || user.value.trim(),
          registration: mode, inviteCode: invite.value.trim(), deviceName: B.isWeb ? 'Web browser' : B.isLinux ? 'Linux PC' : 'Windows PC',
        });
        B.api.token = r.token;
        await B.app.enter();
        B.toast(mode === 'invite' ? `All set! Friends sign up with the code "${invite.value.trim()}".` : 'All set! Your server is ready.');
      } catch (e) {
        err.textContent = e.message;
        btn.disabled = false;
      }
    };
    btn.onclick = go;
    B.$('#app').replaceChildren(B.h('div.login', B.h('div.card.chunky.setup-card',
      B.h('img', { src: 'img/logo.png', alt: 'Bants' }),
      B.h('h1.brico', 'Set up your Bants server'),
      B.h('p', 'Welcome! This server is brand new. Set it up, and your account becomes its admin.'),
      B.h('label', 'Setup code'),
      code,
      B.h('div.hint', 'It’s in the server’s log (Unraid: the container’s Logs button; Docker: docker logs bants-server).'),
      B.h('label', 'Your server'), sname,
      B.h('label', 'Your account'), name, user, pass,
      B.h('label', 'Who can make an account?'), modes, invite,
      err, btn)));
    setTimeout(() => code.focus(), 0);
  },

  /** Making an account (the web version, since there's no phone app on iPhones). */
  async register() {
    let mode = 'open';
    try { mode = (await B.api.get('/api/server')).registration || 'open'; } catch {}
    const name = B.h('input.field', { placeholder: 'Your name (what friends see)', autocomplete: 'name', maxLength: 50 });
    const user = B.h('input.field', { placeholder: 'Username', autocomplete: 'username', maxLength: 24 });
    const pass = B.h('input.field', { placeholder: 'Password (8+ characters)', type: 'password', autocomplete: 'new-password' });
    const code = mode === 'invite' ? B.h('input.field', { placeholder: 'Sign-up code from whoever runs this server' }) : null;
    const err = B.h('div.err', mode === 'closed' ? 'This server isn’t taking new accounts right now.' : '');
    const btn = B.h('button.btn', 'Make my account');
    const go = async () => {
      if (!user.value.trim() || !pass.value) return (err.textContent = 'Pick a username and password');
      btn.disabled = true;
      err.textContent = '';
      try {
        const r = await B.api.post('/api/auth/register', {
          username: user.value.trim(), password: pass.value, displayName: name.value.trim() || user.value.trim(),
          inviteCode: code?.value.trim() || undefined, deviceName: 'Web browser',
        });
        B.api.token = r.token;
        await B.app.enter();
      } catch (e) {
        err.textContent = e.message;
        btn.disabled = false;
      }
    };
    btn.onclick = go;
    pass.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    B.$('#app').replaceChildren(B.h('div.login', B.h('div.card.chunky',
      B.h('img', { src: 'img/logo.png', alt: 'Bants' }),
      B.h('h1.brico', 'Join Bants'),
      name, user, pass, code, err, btn,
      B.h('p', { style: { fontSize: '13px', marginTop: '12px' } }, 'Got one already? ', B.h('a', { href: '#', onclick: (e) => { e.preventDefault(); B.app.login(); } }, 'Sign in')))));
    setTimeout(() => name.focus(), 0);
  },

  async signOut() {
    try { await B.api.post('/api/auth/logout'); } catch {}
    B.app.signedOut();
  },

  signedOut() {
    if (!B.api.token && !B.store.me) return;
    B.realtime.stop();
    B.calls.state && B.calls.finish(null);
    B.api.token = null;
    B.store.me = null;
    B.store.conversations.clear();
    B.store.messages.clear();
    window.desktop?.setUnread(0);
    B.app.login();
  },
};

// Keyboard shortcuts: Ctrl+K search, Ctrl+N new chat, Esc closes menus.
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); B.$('.search')?.focus(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); B.store.me && B.ui.newChat(); }
  if (e.key === 'Escape') { B.ui.closeMenu?.(); B.composer.closePicker?.(); }
});

B.app.start();
