// Nitro-style flair, free for everyone: avatar decorations, profile effects, theme gradients,
// name styles and super reactions.
B.flair = {
  DECORATIONS: [
    ['rainbow', '🌈 Rainbow'], ['fire', '🔥 Fire'], ['hearts', '💖 Hearts'], ['sparkle', '✨ Sparkle'], ['neon', '💡 Neon'],
    ['gold', '🏆 Gold'], ['snow', '❄️ Snow'], ['halo', '😇 Halo'], ['crown', '👑 Crown'], ['cat', '🐱 Cat ears'],
  ],
  EFFECTS: [['confetti', '🎉 Confetti'], ['hearts', '💕 Hearts'], ['snow', '❄️ Snow'], ['sparkles', '✨ Sparkles'], ['bubbles', '🫧 Bubbles'], ['fireworks', '🎆 Fireworks'], ['stars', '⭐ Stars']],
  FONTS: [['default', 'Normal'], ['bricolage', 'Chunky'], ['mono', 'Mono'], ['serif', 'Serif'], ['script', 'Script'], ['rounded', 'Rounded']],
  hex: (n) => '#' + Number(n).toString(16).padStart(6, '0'),

  /** Wraps an avatar in its decoration (a ring, or a little thing on top). */
  decorate(avatarEl, decoration) {
    if (!decoration) return avatarEl;
    const top = { crown: '👑', halo: '😇', cat: '🐱' }[decoration];
    return B.h('div.deco.deco-' + decoration, avatarEl, top ? B.h('span.deco-top', top) : null,
      decoration === 'hearts' ? B.h('span.deco-float', '💖') : decoration === 'snow' ? B.h('span.deco-float', '❄️') : decoration === 'fire' ? B.h('span.deco-float', '🔥') : null);
  },

  /** A name in its chosen font and gradient. Falls back to the role colour. */
  name(text, style, fallbackColour) {
    const el = B.h('span.styled-name', text);
    if (style?.font && style.font !== 'default') el.classList.add('font-' + style.font);
    const c = style?.colours || [];
    if (c.length === 2) {
      el.classList.add('grad');
      el.style.backgroundImage = `linear-gradient(90deg, ${B.flair.hex(c[0])}, ${B.flair.hex(c[1])})`;
    } else if (c.length === 1) el.style.color = B.flair.hex(c[0]);
    else if (fallbackColour) el.style.color = fallbackColour;
    return el;
  },

  /** Plays a profile effect over an element for a few seconds. */
  play(el, effect) {
    if (!effect || !el) return;
    const glyphs = { confetti: ['🎉', '🎊', '✨', '🟣', '🟡'], hearts: ['💖', '💕', '💗'], snow: ['❄️', '❅', '❆'], sparkles: ['✨', '⭐', '💫'], bubbles: ['🫧', '○', '◯'], fireworks: ['🎆', '🎇', '✨'], stars: ['⭐', '🌟', '✦'] }[effect] || ['✨'];
    const layer = B.h('div.fx-layer');
    for (let i = 0; i < 26; i++) {
      const p = B.h('span.fx fx-' + effect, glyphs[i % glyphs.length]);
      p.style.left = Math.random() * 100 + '%';
      p.style.animationDelay = Math.random() * 1.2 + 's';
      p.style.fontSize = 12 + Math.random() * 14 + 'px';
      layer.append(p);
    }
    el.append(layer);
    setTimeout(() => layer.remove(), 3600);
  },

  /** A card background: a two-colour gradient when a theme is set. */
  themeStyle(theme) {
    if (!theme || theme.length !== 2) return null;
    return `linear-gradient(160deg, ${B.flair.hex(theme[0])}, ${B.flair.hex(theme[1])})`;
  },

  /** A burst of the emoji where a super reaction landed. */
  burst(anchor, emoji) {
    if (!anchor?.isConnected) return;
    const r = anchor.getBoundingClientRect();
    const layer = B.h('div.burst-layer', { style: { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' } });
    for (let i = 0; i < 12; i++) {
      const a = (Math.PI * 2 * i) / 12;
      const p = B.h('span.burst-p', B.cemoji.label(emoji, 20));
      p.style.setProperty('--dx', Math.cos(a) * (50 + Math.random() * 30) + 'px');
      p.style.setProperty('--dy', Math.sin(a) * (50 + Math.random() * 30) + 'px');
      layer.append(p);
    }
    document.body.append(layer);
    setTimeout(() => layer.remove(), 900);
  },

  /** The bits of the profile editor for flair. st holds the values; draw() redraws the preview. */
  editorFields(st, draw) {
    const F = B.flair;
    const chips = (list, key) => {
      const row = B.h('div.flair-chips');
      const redraw = () => row.replaceChildren(B.h('button.chip' + (!st[key] ? '.on' : ''), { onclick: () => { st[key] = null; redraw(); draw(); } }, 'None'),
        ...list.map(([k, l]) => B.h('button.chip' + (st[key] === k ? '.on' : ''), { onclick: () => { st[key] = k; redraw(); draw(); } }, l)));
      redraw();
      return row;
    };
    const colourPair = (get, set, label) => {
      const on = B.h('input', { type: 'checkbox', checked: !!get() });
      const a = B.h('input.swatch-pick', { type: 'color', value: F.hex(get()?.[0] ?? 0x5b4bff) });
      const b = B.h('input.swatch-pick', { type: 'color', value: F.hex(get()?.[1] ?? 0xff4d8d) });
      const sync = () => { set(on.checked ? [parseInt(a.value.slice(1), 16), parseInt(b.value.slice(1), 16)] : null); draw(); };
      on.onchange = sync; a.oninput = () => { on.checked = true; sync(); }; b.oninput = () => { on.checked = true; sync(); };
      return B.h('label.pick-row.flair-pair', on, label, a, b);
    };
    const fontRow = B.h('div.flair-chips');
    const drawFonts = () => fontRow.replaceChildren(...F.FONTS.map(([k, l]) => B.h('button.chip.font-' + k + ((st.nameStyle?.font || 'default') === k ? '.on' : ''), {
      onclick: () => { st.nameStyle = { ...(st.nameStyle || {}), font: k }; drawFonts(); draw(); },
    }, l)));
    drawFonts();
    return [
      B.h('div.pc-h', '✨ FLAIR'),
      B.h('label', 'Profile theme'), colourPair(() => st.themeColours, (v) => { st.themeColours = v; }, 'Two-colour gradient behind your card'),
      B.h('label', 'Avatar decoration'), chips(F.DECORATIONS, 'decoration'),
      B.h('label', 'Profile effect (plays when someone opens your card)'), chips(F.EFFECTS, 'profileEffect'),
      B.h('label', 'Name style'), fontRow,
      colourPair(() => (st.nameStyle?.colours?.length === 2 ? st.nameStyle.colours : null), (v) => { st.nameStyle = { ...(st.nameStyle || { font: 'default' }), colours: v || [] }; }, 'Gradient name'),
      B.h('div.hint', 'Animated GIF avatars and banners work too: just pick a GIF.'),
    ];
  },
};
