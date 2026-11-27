// App themes and app icons: pick how Bants looks on your PC. Saved on this PC only.
B.looks = {
  THEMES: [
    { id: 'bants', name: 'Bants', sw: ['#FFF7E0', '#5B4BFF', '#FFD23F'] },
    { id: 'midnight', name: 'Midnight', sw: ['#0E0D1A', '#8B7CFF', '#3B3566'] },
    { id: 'ocean', name: 'Ocean', sw: ['#E6F6FB', '#0077B6', '#48CAE4'] },
    { id: 'forest', name: 'Forest', sw: ['#EEF5E8', '#2D6A4F', '#95D5B2'] },
    { id: 'sunset', name: 'Sunset', sw: ['#FFF0E6', '#E8590C', '#FFB4A2'] },
    { id: 'candy', name: 'Candy', sw: ['#FFF0F7', '#D6336C', '#B197FC'] },
    { id: 'mono', name: 'Mono', sw: ['#F4F4F4', '#222222', '#BBBBBB'] },
  ],
  // Each app icon is the normal one turned round the colour wheel (or greyed out).
  ICONS: [
    { id: 'classic', name: 'Classic', hue: 0 },
    { id: 'lime', name: 'Lime', hue: 70 },
    { id: 'sky', name: 'Sky', hue: 150 },
    { id: 'berry', name: 'Berry', hue: 210 },
    { id: 'candy', name: 'Candy', hue: 290 },
    { id: 'shadow', name: 'Shadow', grey: true },
  ],

  get theme() { try { return localStorage.getItem('appTheme') || 'bants'; } catch { return 'bants'; } },
  get icon() { try { return localStorage.getItem('appIcon') || 'classic'; } catch { return 'classic'; } },

  applyTheme(id = B.looks.theme) {
    if (id === 'bants') delete document.body.dataset.theme;
    else document.body.dataset.theme = id;
  },

  filterOf(id) {
    const v = B.looks.ICONS.find((x) => x.id === id) || B.looks.ICONS[0];
    return v.grey ? 'grayscale(1) brightness(0.7) contrast(1.2)' : `hue-rotate(${v.hue}deg)`;
  },

  /** The main process tints the taskbar and tray icons (a file:// page can't export a canvas). */
  applyIcon(id = B.looks.icon) {
    const v = B.looks.ICONS.find((x) => x.id === id) || B.looks.ICONS[0];
    window.desktop?.setAppIcon?.({ hue: v.hue || 0, grey: !!v.grey });
  },

  /** The bit of the Settings dialog for themes and icons. */
  settingsSection() {
    const L = B.looks;
    const themes = B.h('div.look-grid');
    const drawThemes = () => themes.replaceChildren(...L.THEMES.map((t) => B.h('button.look-tile.chunky' + (L.theme === t.id ? '.on' : ''), {
      title: t.name,
      onclick: () => { try { localStorage.setItem('appTheme', t.id); } catch {} L.applyTheme(t.id); drawThemes(); },
    }, B.h('div.look-sw', ...t.sw.map((c) => B.h('span', { style: { background: c } }))), B.h('div', t.name))));
    drawThemes();
    const icons = B.h('div.look-grid');
    const drawIcons = () => {
      const tiles = L.ICONS.map((v) => B.h('button.look-tile.chunky' + (L.icon === v.id ? '.on' : ''), {
        title: v.name,
        onclick: () => { try { localStorage.setItem('appIcon', v.id); } catch {} L.applyIcon(v.id); drawIcons(); },
      }, B.h('img', { src: 'img/icon.png', alt: '', width: 40, height: 40, style: { filter: L.filterOf(v.id) } }), B.h('div', v.name)));
      icons.replaceChildren(...tiles);
    };
    drawIcons();
    return [B.h('label', 'App theme'), themes, window.desktop?.setAppIcon ? [B.h('label', 'App icon (taskbar and tray)'), icons] : null];
  },
};
B.looks.applyTheme();
B.looks.applyIcon();
