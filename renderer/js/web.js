// Bants in a web browser: the same app as Windows, served by your Bants server.
// Stands in for the bits the Windows app gets from Electron (notifications, unread count),
// and makes the layout work on phones.
B.isWeb = /^https?:$/.test(location.protocol);
B.isLinux = window.desktop?.platform === 'linux';
B.osName = B.isLinux ? 'Linux' : 'Windows';

if (B.isWeb && !window.desktop) {
  let openChat = () => {};
  const shownNotes = new Map(); // tag → the newest Notification for it
  let unread = 0;
  const title = () => { document.title = unread ? `(${unread > 99 ? '99+' : unread}) Bants` : 'Bants'; };

  window.desktop = {
    web: true,
    version: async () => 'web',
    isFocused: async () => document.hasFocus() && document.visibilityState === 'visible',
    show: () => window.focus(),
    setUnread: (n) => { unread = n || 0; title(); navigator.setAppBadge?.(unread || undefined)?.catch?.(() => {}); },
    notify: ({ title: t, body, tag, silent }) => {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      try {
        const n = new Notification(t, { body, tag: tag || undefined, silent: !!silent, icon: 'img/icon.png' });
        n.onclick = () => { window.focus(); if (tag) openChat(tag); n.close(); };
        if (tag) shownNotes.set(tag, n);
      } catch { /* some phones only allow notifications from the service worker */ }
    },
    onOpenChat: (cb) => { openChat = cb; },
    clearNotifications: (tag) => { shownNotes.get(tag)?.close(); shownNotes.delete(tag); },
    onUpdateReady: () => {},
    // Phones freeze background tabs: reconnect as soon as the page is looked at again.
    onResume: (cb) => document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && cb()),
  };

  // Ask for notification permission on the first tap (browsers only allow it after a tap).
  const askOnce = () => {
    document.removeEventListener('pointerdown', askOnce, true);
    if ('Notification' in window && Notification.permission === 'default' && localStorage.getItem('notify') !== 'off') {
      Notification.requestPermission().catch(() => {});
    }
  };
  document.addEventListener('pointerdown', askOnce, true);

  // Installable on phones (Add to Home Screen).
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // An invite link (/invite/CODE sends you to /?invite=CODE): open Join a server once you're in.
  const invite = new URLSearchParams(location.search).get('invite');
  if (invite) {
    sessionStorage.setItem('pendingInvite', invite);
    history.replaceState(null, '', location.pathname);
  }
}

B.web = {
  /** Called once you're signed in and the app is on screen. */
  ready() {
    B.web.watchComposers();
    if (!B.isWeb) return;
    B.web.phoneLayout();
    B.web.secureBar();
    const invite = sessionStorage.getItem('pendingInvite');
    if (!invite) return;
    let tries = 0;
    const tryJoin = () => {
      if (!B.servers?.available) return ++tries < 20 && setTimeout(tryJoin, 300);
      sessionStorage.removeItem('pendingInvite');
      B.servers.setMode?.('servers');
      B.servers.joinDialog(invite);
    };
    tryJoin();
  },

  /**
   * Opened on a plain http address (like http://192.168.1.10:3000)? Browsers block cameras and
   * microphones there, so offer the server's https address instead.
   */
  async secureBar() {
    if (window.isSecureContext || document.querySelector('.secure-bar')) return;
    let url = null;
    try { url = (await B.api.get('/api/server')).publicUrl; } catch {}
    const bar = B.h('div.secure-bar',
      B.h('span', '🔒 Calls need a secure link. Your camera and mic are blocked on this address.'),
      url ? B.h('a.btn.white', { href: url + location.pathname }, 'Switch to ' + url.replace(/^https:\/\//, '')) : B.h('span', ' Open Bants on your https address instead.'),
      B.h('button.icon-btn.flat', { title: 'Hide', onclick: () => bar.remove() }, '✕'));
    document.body.prepend(bar);
  },

  narrow: () => window.matchMedia('(max-width: 760px)').matches,

  /**
   * Phones: one pane at a time. The list fills the screen; opening a chat or channel slides
   * it over the list, with a back button in its header.
   */
  phoneLayout() {
    const main = B.ui.main;
    if (!main || main._webWatched) return;
    main._webWatched = true;
    const back = B.h('button.icon-btn.flat.web-back', { title: 'Back', onclick: () => B.web.back() }, '←');
    const sync = () => {
      const head = main.querySelector(':scope > .chat-head');
      const inChat = !!head;
      document.body.classList.toggle('in-chat', inChat);
      if (head && head.firstElementChild !== back) head.prepend(back);
    };
    // Headers are rebuilt often, so keep putting the back button back.
    new MutationObserver(sync).observe(main, { childList: true, subtree: true });
    sync();
  },

  /** Every message box (chats, channels, the voice call panel) gets the tuck-away arrow. */
  watchComposers() {
    if (B.web._composers) return;
    let queued = false;
    B.web._composers = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; B.web.composerTools(document.body); });
    });
    B.web._composers.observe(document.body, { childList: true, subtree: true });
    B.web.composerTools(document.body);
  },

  /**
   * Narrow message boxes: the buttons beside it (attach, emoji, poll, mic, GIF) tuck away behind
   * an arrow, so the box gets the room. Typing tucks them away again.
   */
  composerTools(root) {
    root.querySelectorAll('.composer .row-in').forEach((row) => {
      if (row.querySelector(':scope > .tools-toggle')) return;
      const box = row.querySelector(':scope > textarea');
      if (!box) return;
      const toggle = B.h('button.icon-btn.tools-toggle', {
        title: 'More',
        onclick: () => { row.classList.toggle('tools-open'); },
      });
      row.prepend(toggle);
      box.addEventListener('input', () => row.classList.remove('tools-open'));
    });
  },

  back() {
    if (B.servers?.mode === 'servers') B.servers.openChannel(null);
    else B.ui.openChat(null);
  },
};

// Touch screens: a long press opens the same menu a right-click does (iPhones don't do this themselves).
(() => {
  let timer = null;
  let start = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return cancel();
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY, target: e.target };
    cancel();
    timer = setTimeout(() => {
      timer = null;
      if (/Android/.test(navigator.userAgent)) return; // Android fires contextmenu by itself
      start.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y }));
    }, 500);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel();
  }, { passive: true });
  document.addEventListener('touchend', cancel, { passive: true });
})();
