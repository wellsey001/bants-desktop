// Bants for Windows and Linux: the window, tray icon, notifications and auto-updates.
// The chat app itself lives in renderer/ and talks straight to your Bants server.
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, Notification, session, powerMonitor, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');

const isWin = process.platform === 'win32';
const isLinux = process.platform === 'linux';
if (isWin) app.setAppUserModelId('com.wellsey.bants.desktop'); // needed for Windows notifications
// (Linux: the AppImage starts with --no-sandbox, see build/afterPack.js.)
// Screen sharing on Wayland goes through the desktop's own picker.
if (isLinux) app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');

let win = null;
let tray = null;
let quitting = false;
let unread = 0;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => show());
}

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#FFF7E0',
    title: 'Bants',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      // Watch together starts the video for everyone at once.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show();
  });

  // Closing the window keeps Bants running in the tray, so messages and calls still come in.
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });

  // Links open in your normal browser.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // The pop-out voice window: a blank page the app fills in itself.
    if (frameName === 'bants-popout' && (url === '' || url === 'about:blank')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 960, height: 620, minWidth: 360, minHeight: 260,
          title: 'Bants', icon: path.join(__dirname, 'build', 'icon.png'),
          autoHideMenuBar: true, backgroundColor: '#17161B',
        },
      };
    }
    // "Listen along" opens the Spotify app.
    if (/^(https?|spotify):/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-create-window', (child, { frameName }) => {
    if (frameName !== 'bants-popout') return;
    popout = child;
    child.setMenuBarVisibility(false);
    child.on('closed', () => { if (popout === child) popout = null; });
    // Links clicked in it open in the browser, like the main window.
    child.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
}

// What you're up to (Steam game, Spotify), shared like Discord. Starts once the app says which
// parts you've left switched on (Settings → Activity).
const activity = require('./activity');
let activityStarted = false;
ipcMain.on('activity-prefs', (_e, p) => {
  const prefs = { game: !!p?.game, music: !!p?.music };
  if (!activityStarted) {
    activityStarted = true;
    activity.start((a) => { if (win && !win.isDestroyed()) win.webContents.send('activity', a); }, prefs);
  } else activity.setPrefs(prefs);
});
ipcMain.handle('activity-now', () => activity.current());

// The pop-out voice window can float above everything else.
let popout = null;
ipcMain.on('popout-on-top', (_e, on) => {
  if (popout && !popout.isDestroyed()) popout.setAlwaysOnTop(!!on, 'floating');
});

// A different app icon picked in Settings: the normal icon turned round the colour wheel, or greyed out.
function tint(img, hue, grey) {
  if (!hue && !grey) return img;
  const { width, height } = img.getSize();
  const px = Buffer.from(img.toBitmap()); // BGRA
  const rad = (hue * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
  // The same matrix CSS hue-rotate() uses.
  const m = [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < px.length; i += 4) {
    const b = px[i], g = px[i + 1], r = px[i + 2];
    if (grey) {
      const l = clamp((0.2126 * r + 0.7152 * g + 0.0722 * b) * 0.75);
      px[i] = px[i + 1] = px[i + 2] = l;
    } else {
      px[i + 2] = clamp(m[0] * r + m[1] * g + m[2] * b);
      px[i + 1] = clamp(m[3] * r + m[4] * g + m[5] * b);
      px[i] = clamp(m[6] * r + m[7] * g + m[8] * b);
    }
  }
  return nativeImage.createFromBitmap(px, { width, height });
}
ipcMain.on('app-icon', (_e, o) => {
  try {
    const hue = Number(o?.hue) || 0, grey = !!o?.grey;
    const winImg = tint(nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')), hue, grey);
    const trayImg = tint(nativeImage.createFromPath(path.join(__dirname, 'renderer', 'img', 'tray.png')), hue, grey);
    if (win && !win.isDestroyed()) win.setIcon(winImg);
    if (tray) tray.setImage(trayImg);
  } catch { /* keep what's there */ }
});

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'renderer', 'img', 'tray.png')));
  tray.setToolTip('Bants');
  tray.on('click', show);
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setToolTip(unread ? `Bants · ${unread} unread` : 'Bants');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Bants', click: show },
    { type: 'separator' },
    {
      label: isWin ? 'Start with Windows' : 'Start when you log in',
      type: 'checkbox',
      checked: startsAtLogin(),
      click: (item) => setStartAtLogin(item.checked),
    },
    { label: 'Check for updates', click: () => autoUpdater.checkForUpdatesAndNotify().catch(() => {}) },
    { type: 'separator' },
    { label: 'Quit Bants', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ───────────── bridge to the chat app ─────────────

ipcMain.on('unread', (_e, count) => {
  unread = count;
  if (win) {
    // Red dot with the count on the taskbar icon (Windows), or the dock/launcher count (Linux).
    if (isWin) win.setOverlayIcon(count ? badge(count) : null, count ? `${count} unread` : '');
    else app.setBadgeCount?.(count);
    if (count && !win.isFocused()) win.flashFrame(true);
  }
  refreshTrayMenu();
});

// Notifications by tag, so ones you've read on another device can be taken away.
const shownNotes = new Map(); // tag → Set<Notification>
ipcMain.on('notify', (_e, { title, body, tag, silent }) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: !!silent, icon: path.join(__dirname, 'build', 'icon.png') });
  const forget = () => shownNotes.get(tag)?.delete(n);
  n.on('click', () => {
    forget();
    show();
    win?.webContents.send('open-chat', tag);
  });
  n.on('close', forget);
  if (tag) {
    if (!shownNotes.has(tag)) shownNotes.set(tag, new Set());
    shownNotes.get(tag).add(n);
  }
  n.show();
});
ipcMain.on('clear-notifications', (_e, tag) => {
  for (const n of shownNotes.get(String(tag)) || []) { try { n.close(); } catch { /* already gone */ } }
  shownNotes.delete(String(tag));
});

ipcMain.on('show', show);

// ───────────── start when you log in ─────────────
// Windows has this built in. On Linux it's a .desktop file in ~/.config/autostart.
const autostartFile = () => path.join(app.getPath('appData'), 'autostart', 'bants.desktop');
function startsAtLogin() {
  if (!isLinux) return app.getLoginItemSettings().openAtLogin;
  return fs.existsSync(autostartFile());
}
function setStartAtLogin(on) {
  if (!isLinux) return app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  try {
    if (!on) return fs.rmSync(autostartFile(), { force: true });
    const exe = process.env.APPIMAGE || process.execPath;
    fs.mkdirSync(path.dirname(autostartFile()), { recursive: true });
    fs.writeFileSync(autostartFile(), `[Desktop Entry]\nType=Application\nName=Bants\nExec="${exe}" --hidden\nIcon=bants\nX-GNOME-Autostart-enabled=true\n`);
  } catch { /* can't write it: leave things as they are */ }
}

// ───────────── screen sharing ─────────────
// The app shows its own picker (screens and windows with previews, quality, sound).
// When you pick one, the next getDisplayMedia() call gets exactly that source.
let pendingScreen = null;
ipcMain.handle('screen-sources', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: true });
  return sources
    .filter((s) => s.name && !/^Bants$/i.test(s.name))
    .map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: s.thumbnail.toDataURL(), icon: s.appIcon?.toDataURL() || null }));
});
ipcMain.handle('choose-screen', (_e, choice) => {
  pendingScreen = choice; // { id, audio }
});
ipcMain.handle('version', () => app.getVersion());
ipcMain.handle('focused', () => !!win?.isFocused() && win.isVisible());
ipcMain.handle('login-item', (_e, on) => {
  if (typeof on === 'boolean') setStartAtLogin(on);
  refreshTrayMenu();
  return startsAtLogin();
});
ipcMain.handle('check-updates', async () => {
  try {
    const r = await autoUpdater.checkForUpdates();
    return r?.updateInfo?.version && r.updateInfo.version !== app.getVersion() ? r.updateInfo.version : null;
  } catch (e) {
    return null;
  }
});
ipcMain.on('install-update', () => {
  quitting = true;
  autoUpdater.quitAndInstall();
});

// ───────────── push to talk ─────────────
// A keyboard/mouse hook so push to talk works while you're in a game. If the hook can't load
// (it's a native module), the app falls back to push to talk only while Bants is in front.
let hook = null;
try {
  hook = require('uiohook-napi');
} catch (e) {
  hook = null;
}
let pttKey = null; // { code } (keys) or { code: 'mouseN' }
let pttRecording = null;
let hookStarted = false;
const keyNames = hook ? Object.fromEntries(Object.entries(hook.UiohookKey).map(([name, code]) => [code, name])) : {};
function startHook() {
  if (!hook || hookStarted) return;
  hookStarted = true;
  const { uIOhook } = hook;
  const send = (down) => win?.webContents.send('ptt', down);
  uIOhook.on('keydown', (e) => {
    if (pttRecording) { const r = pttRecording; pttRecording = null; r({ code: String(e.keycode), label: keyNames[e.keycode] || `Key ${e.keycode}` }); return; }
    if (pttKey && pttKey.code === String(e.keycode)) send(true);
  });
  uIOhook.on('keyup', (e) => { if (pttKey && pttKey.code === String(e.keycode)) send(false); });
  uIOhook.on('mousedown', (e) => {
    if (pttRecording && e.button > 2) { const r = pttRecording; pttRecording = null; r({ code: `mouse${e.button}`, label: `Mouse ${e.button}` }); return; }
    if (pttKey && pttKey.code === `mouse${e.button}`) send(true);
  });
  uIOhook.on('mouseup', (e) => { if (pttKey && pttKey.code === `mouse${e.button}`) send(false); });
  try { uIOhook.start(); } catch { hookStarted = false; }
}
ipcMain.on('ptt-available', (e) => { e.returnValue = !!hook; });
ipcMain.on('ptt-config', (_e, key) => {
  pttKey = key;
  if (key) startHook();
});
ipcMain.handle('ptt-record', () => {
  startHook();
  if (!hookStarted) return null;
  return new Promise((resolve) => {
    pttRecording = resolve;
    setTimeout(() => { if (pttRecording === resolve) { pttRecording = null; resolve(null); } }, 10_000);
  });
});
app.on('will-quit', () => { try { if (hookStarted) hook.uIOhook.stop(); } catch {} });

/** A small red circle with a number, for the taskbar. */
function badge(count) {
  const text = count > 99 ? '99+' : String(count);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="15" fill="#FF4D8D" stroke="#111" stroke-width="2"/><text x="16" y="21" font-family="Segoe UI, Arial" font-size="${text.length > 2 ? 11 : 15}" font-weight="bold" fill="#fff" text-anchor="middle">${text}</text></svg>`;
  return nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
}

// ───────────── start-up ─────────────

app.whenReady().then(() => {
  // Calls need the microphone and camera, and voice channels can share a screen.
  // YouTube's player refuses to load inside an app page with no web address ("error 153"), so
  // tell it where it's embedded.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://www.youtube-nocookie.com/*', 'https://www.youtube.com/*'] }, (d, cb) => {
    if (!d.requestHeaders.Referer) d.requestHeaders.Referer = 'https://bants.app/';
    cb({ requestHeaders: d.requestHeaders });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  });
  // Screen sharing: hand over whatever was picked in the app's own picker.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const pick = pendingScreen;
    pendingScreen = null;
    if (!pick) return callback({});
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const source = sources.find((s) => s.id === pick.id);
      if (!source) return callback({});
      // 'loopback' shares what your PC is playing (games, videos) along with the picture.
      // (Windows only: Linux has no way to share just the computer's sound.)
      callback(pick.audio && isWin ? { video: source, audio: 'loopback' } : { video: source });
    } catch {
      callback({});
    }
  });
  createWindow();
  createTray();

  // Updates download quietly in the background and install when Bants restarts.
  autoUpdater.autoDownload = true;
  autoUpdater.on('update-downloaded', (info) => win?.webContents.send('update-ready', info.version));
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 4 * 3600_000);

  // Reconnect promptly after the PC wakes up.
  powerMonitor.on('resume', () => win?.webContents.send('resume'));
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', (e) => e.preventDefault());
