// Pop-out voice window (like Discord's): the video grid and call buttons of the voice channel
// you're in move into their own window, which you can put on another screen and keep on top.
// You can carry on in other chats and channels in the main window. Closing it brings them back.
B.popout = {
  /** Phones can't open other windows, so there's no button there. */
  available: () => !(B.devices.isPhone?.()),

  open(c) {
    const S = B.servers;
    if (S.pop) return S.pop.win.focus();
    const w = window.open('', 'bants-popout', 'width=960,height=620');
    if (!w) return B.toast('Your browser blocked the window. Allow pop-ups for Bants and try again.');
    const d = w.document;
    d.open();
    d.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title></title></head><body class="popout"></body></html>');
    d.close();
    d.title = `${c.name} · Bants`;
    // The same look as the main window.
    for (const l of document.querySelectorAll('link[rel="stylesheet"]')) d.head.append(Object.assign(d.createElement('link'), { rel: 'stylesheet', href: l.href }));
    for (const st of document.querySelectorAll('style')) d.head.append(st.cloneNode(true));
    for (const [k, v] of Object.entries(document.body.dataset)) d.body.dataset[k] = v;
    d.body.className = document.body.className + ' popout';

    const el = B.h('div.stage.popout-stage');
    const pin = window.desktop?.popoutOnTop ? B.h('button.icon-btn.flat', {
      title: 'Keep this window on top',
      onclick: () => { S.pop.onTop = !S.pop.onTop; window.desktop.popoutOnTop(S.pop.onTop); pin.classList.toggle('on', S.pop.onTop); },
    }, '📌') : null;
    const head = B.h('div.popout-head', B.h('span', '🔊'), B.h('b', c.name), B.h('span.popout-sub', S.serverOf(c)?.name || ''), B.h('div', { style: { flex: '1' } }), pin);
    d.body.append(head, el);
    S.pop = { win: w, el, channelId: c.id, onTop: false };

    // Keys pressed in the pop-out (push to talk, Esc…) work as if pressed in the main window.
    for (const type of ['keydown', 'keyup']) {
      d.addEventListener(type, (e) => document.dispatchEvent(new KeyboardEvent(type, e)));
    }
    // Closing the window puts everything back.
    w.addEventListener('pagehide', () => { if (S.pop?.win === w) B.popout.closed(); });
    S.renderStage();
    B.speaking.paint?.();
  },

  /** Puts the videos back in the main window. */
  close() {
    const S = B.servers;
    const w = S.pop?.win;
    B.popout.closed();
    try { w?.close(); } catch {}
  },

  closed() {
    const S = B.servers;
    if (!S.pop) return;
    window.desktop?.popoutOnTop?.(false);
    S.pop = null;
    S.renderStage();
    // Moving a video between windows can pause it: start them again.
    for (const v of document.querySelectorAll('.stage video')) if (v.paused && v.srcObject) v.play().catch(() => {});
  },

  /** What the main window shows while the videos are popped out. */
  placeholder(el) {
    const S = B.servers;
    el._tiles?.clear();
    fill(el, B.h('div.stage-empty',
      B.h('div.ch-big', '↗️'),
      B.h('h2.brico', 'Popped out'),
      B.h('div', 'The videos are in their own window.'),
      B.h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center' } },
        B.h('button.btn.white', { onclick: () => S.pop?.win.focus() }, 'Show it'),
        B.h('button.btn', { onclick: () => B.popout.close() }, 'Pop back in')),
    ));
  },
};

// Leaving the main window (closing or reloading it) shuts the pop-out too.
window.addEventListener('pagehide', () => { try { B.servers?.pop?.win.close(); } catch {} });
