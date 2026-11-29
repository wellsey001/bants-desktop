// Talking to your Bants server over HTTPS.
B.api = {
  get server() {
    if (B.isWeb) return location.origin; // the web version always talks to the server it came from
    return localStorage.getItem('server') || 'https://bants.kanji-avalanche.xyz';
  },
  set server(v) {
    localStorage.setItem('server', B.api.normalise(v));
  },
  get token() {
    return localStorage.getItem('token');
  },
  set token(v) {
    if (v) localStorage.setItem('token', v);
    else localStorage.removeItem('token');
  },

  /** HTTPS only, except servers on your home network (for testing). */
  normalise(input) {
    let s = String(input || '').trim().replace(/\/+$/, '');
    if (!s) return 'https://bants.kanji-avalanche.xyz';
    if (!/^https?:\/\//.test(s)) s = 'https://' + s;
    const host = s.replace(/^https?:\/\//, '').split(/[/:]/)[0];
    const local = host === 'localhost' || /\.(local|lan)$/.test(host) || /^(10|127)\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (s.startsWith('http://') && !local) s = 'https://' + s.slice(7);
    return s;
  },

  mediaUrl(id) {
    return `${B.api.server}/api/media/${encodeURIComponent(id)}?token=${encodeURIComponent(B.api.token || '')}`;
  },

  async request(method, path, body, { raw = false, headers = {} } = {}) {
    const opts = { method, headers: { ...headers } };
    if (B.api.token) opts.headers.authorization = `Bearer ${B.api.token}`;
    if (body !== undefined && !raw) {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    } else if (raw) {
      opts.body = body;
    }
    let res;
    try {
      res = await fetch(B.api.server + path, opts);
    } catch (e) {
      throw new Error("Couldn't reach the server. Check your connection.");
    }
    const text = await res.text();
    const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
    if (!res.ok) {
      if (res.status === 401 && B.api.token && path !== '/api/auth/login') B.app?.signedOut();
      const err = new Error(data?.error || `Something went wrong (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  },
  get: (p) => B.api.request('GET', p),
  post: (p, b = {}) => B.api.request('POST', p, b),
  patch: (p, b = {}) => B.api.request('PATCH', p, b),
  put: (p, b = {}) => B.api.request('PUT', p, b),
  del: (p) => B.api.request('DELETE', p),

  /** Uploads a file with progress; resolves to { id, mime, size }. */
  upload(file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', B.api.server + '/api/media');
      xhr.setRequestHeader('authorization', `Bearer ${B.api.token}`);
      xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
      xhr.setRequestHeader('x-filename', encodeURIComponent(file.name || 'file'));
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data?.error || `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
      xhr.send(file);
    });
  },
};

// ───────────── live connection ─────────────

B.realtime = {
  ws: null,
  connected: false,
  wanted: false,
  attempt: 0,
  handlers: new Set(),
  timer: null,

  on(fn) {
    B.realtime.handlers.add(fn);
  },

  start() {
    B.realtime.wanted = true;
    B.realtime.connect();
  },

  stop() {
    B.realtime.wanted = false;
    clearTimeout(B.realtime.timer);
    B.realtime.ws?.close();
    B.realtime.ws = null;
  },

  connect() {
    if (!B.realtime.wanted || B.realtime.ws) return;
    const url = B.api.server.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(B.api.token);
    const ws = new WebSocket(url);
    B.realtime.ws = ws;
    ws.onopen = () => {
      B.realtime.attempt = 0;
    };
    ws.onmessage = (e) => {
      let ev;
      try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.type === 'ready') {
        B.realtime.connected = true;
        // Things that couldn't be sent while the connection was down (like hanging up).
        for (const m of B.realtime.later.splice(0)) ws.send(JSON.stringify(m));
        B.realtime.emit({ type: '_connected' });
      }
      B.realtime.emit(ev);
    };
    ws.onclose = () => {
      const was = B.realtime.connected;
      B.realtime.ws = null;
      B.realtime.connected = false;
      if (was) B.realtime.emit({ type: '_disconnected' });
      if (!B.realtime.wanted) return;
      const wait = Math.min(30_000, 1000 * 2 ** B.realtime.attempt++) + Math.random() * 500;
      B.realtime.timer = setTimeout(B.realtime.connect, wait);
    };
  },

  reconnectNow() {
    clearTimeout(B.realtime.timer);
    B.realtime.attempt = 0;
    if (B.realtime.ws && B.realtime.ws.readyState > 1) B.realtime.ws = null;
    B.realtime.connect();
  },

  later: [],

  /** Sends now, or as soon as the connection is back (for messages that mustn't get lost). */
  sendSoon(obj) {
    if (!B.realtime.send(obj)) B.realtime.later.push(obj);
  },

  send(obj) {
    if (B.realtime.ws?.readyState !== 1) return false;
    B.realtime.ws.send(JSON.stringify(obj));
    return true;
  },

  emit(ev) {
    for (const fn of B.realtime.handlers) {
      try { fn(ev); } catch (e) { console.error(e); }
    }
  },
};

// Keep the connection alive and notice dead ones quickly.
setInterval(() => B.realtime.send({ type: 'ping', t: Date.now() }), 25_000);
window.addEventListener('online', () => B.realtime.reconnectNow());
