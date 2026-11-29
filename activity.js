// Spots what you're up to on this computer, like Discord: the Steam game you're playing and what
// you're listening to on Spotify. Each can be turned off in Settings; nothing runs for a part
// that's off. Only the name of the game or song is shared, never anything else on your computer.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const isWin = process.platform === 'win32';
const isLinux = process.platform === 'linux';

const run = (cmd, args, timeout = 5000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, out) => resolve(err ? '' : String(out)));
});
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

// ───────────── Steam ─────────────
// Steam notes the game it's running: in the registry on Windows, and in registry.vdf on Linux.
const linuxSteamDirs = () => [
  path.join(os.homedir(), '.steam', 'steam'),
  path.join(os.homedir(), '.local', 'share', 'Steam'),
  path.join(os.homedir(), '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'), // Flatpak
].filter((d) => fs.existsSync(d));

async function runningSteamApp() {
  if (isWin) {
    const out = await run('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID']);
    const m = /RunningAppID\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
    return m ? parseInt(m[1], 16) : 0;
  }
  if (isLinux) {
    for (const f of [path.join(os.homedir(), '.steam', 'registry.vdf'), path.join(os.homedir(), '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'registry.vdf')]) {
      const m = /"RunningAppID"\s+"(\d+)"/i.exec(read(f));
      if (m) return Number(m[1]);
    }
  }
  return 0;
}

const names = new Map();
async function steamName(appId) {
  if (names.has(appId)) return names.get(appId);
  let name = '';
  if (isWin) {
    const out = await run('reg', ['query', `HKCU\\Software\\Valve\\Steam\\Apps\\${appId}`, '/v', 'Name']);
    name = (/Name\s+REG_SZ\s+(.+)/.exec(out)?.[1] || '').trim();
  }
  if (!name) {
    // Every Steam library has an appmanifest_<id>.acf with the game's name in it.
    const libraries = new Set();
    const roots = isWin ? [path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam')] : linuxSteamDirs();
    for (const root of roots) {
      libraries.add(path.join(root, 'steamapps'));
      for (const m of read(path.join(root, 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"([^"]+)"/g)) {
        libraries.add(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps'));
      }
    }
    for (const lib of libraries) {
      const m = /"name"\s+"([^"]+)"/.exec(read(path.join(lib, `appmanifest_${appId}.acf`)));
      if (m) { name = m[1]; break; }
    }
  }
  if (name) names.set(appId, name);
  return name;
}

async function steamActivity() {
  const appId = await runningSteamApp();
  if (!appId) return null;
  const name = await steamName(appId);
  if (!name) return null;
  return { kind: 'game', name, appId, art: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg` };
}

// ───────────── Spotify ─────────────
async function spotifyActivity() {
  if (isWin) {
    // The Spotify app's window is titled "Artist - Song" while something plays ("Spotify" when paused).
    const out = await run('tasklist', ['/v', '/fo', 'csv', '/nh', '/fi', 'imagename eq Spotify.exe']);
    for (const line of out.split(/\r?\n/)) {
      const cols = line.match(/"([^"]*)"/g)?.map((c) => c.slice(1, -1));
      const title = cols?.[cols.length - 1] || '';
      if (!title || /^(spotify( premium| free)?|N\/A|advertisement)$/i.test(title)) continue;
      const i = title.indexOf(' - ');
      if (i < 0) continue;
      return { kind: 'music', name: 'Spotify', state: title.slice(0, i), details: title.slice(i + 3) };
    }
    return null;
  }
  if (isLinux) {
    // Spotify tells the desktop what's playing over MPRIS (D-Bus).
    const out = await run('dbus-send', ['--print-reply', '--dest=org.mpris.MediaPlayer2.spotify', '/org/mpris/MediaPlayer2',
      'org.freedesktop.DBus.Properties.GetAll', 'string:org.mpris.MediaPlayer2.Player'], 3000);
    if (!/"PlaybackStatus"\s+variant\s+string "Playing"/.test(out)) return null;
    const unescape = (t) => t.replace(/\\(.)/g, '$1');
    const str = (key) => unescape(new RegExp(`"${key}"\\s+variant\\s+string "((?:[^"\\\\]|\\\\.)*)"`).exec(out)?.[1] || '');
    const artists = /"xesam:artist"\s+variant\s+array \[([\s\S]*?)\]/.exec(out)?.[1]?.match(/string "((?:[^"\\]|\\.)*)"/g)?.map((s) => unescape(s.slice(8, -1))) || [];
    const title = str('xesam:title');
    if (!title) return null;
    const art = str('mpris:artUrl').replace('https://open.spotify.com/image/', 'https://i.scdn.co/image/');
    return { kind: 'music', name: 'Spotify', details: title, state: artists.join(', '), ...(art.startsWith('https://i.scdn.co/') ? { art } : {}) };
  }
  return null;
}

// ───────────── the loop ─────────────
let prefs = { game: true, music: true };
let timer = null;
let last = null;
let since = { key: '', at: 0 };
let send = () => {};

async function check() {
  let a = null;
  try {
    if (prefs.game) a = await steamActivity();
    if (!a && prefs.music) a = await spotifyActivity();
  } catch { a = null; }
  if (a) {
    // When it started: the first time we saw this game or song.
    const key = `${a.kind}|${a.name}|${a.details || ''}`;
    if (since.key !== key) since = { key, at: Date.now() };
    a.startedAt = since.at;
  } else since = { key: '', at: 0 };
  const json = JSON.stringify(a);
  if (json !== last) {
    last = json;
    send(a);
  }
}

function restart() {
  clearInterval(timer);
  timer = null;
  if (!prefs.game && !prefs.music) {
    if (last !== 'null') { last = 'null'; send(null); }
    return;
  }
  check();
  timer = setInterval(check, 15_000);
}

module.exports = {
  /** onChange(activity | null) is called whenever what you're doing changes. */
  start(onChange, initial) {
    send = onChange;
    if (initial) prefs = { ...prefs, ...initial };
    restart();
  },
  setPrefs(p) {
    prefs = { game: !!p.game, music: !!p.music };
    restart();
  },
  current: () => (last ? JSON.parse(last) : null),
};
