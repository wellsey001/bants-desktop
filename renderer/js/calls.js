// Voice and video calls, 1:1 and group, using the browser's built-in WebRTC.
// Speaks the same signalling as the phone app, so PC ↔ phone calls work.
B.calls = {
  state: null, // { callId, convId, group, video, incoming, status, peerName, peerAvatar, callerName, participants: Map(id -> person), answeredAt, muted, cameraOn }
  peers: new Map(), // userId -> { pc, remoteSet, pending: [], stream }
  local: null,
  ice: null,
  el: null,
  ringer: null,
  timer: null,

  // ───────────── starting and answering ─────────────

  async start(conv, video) {
    if (B.calls.state) return B.toast("You're already on a call");
    const s = B.store;
    const peer = s.peer(conv);
    B.calls.state = {
      callId: null, convId: conv.id, group: conv.type === 'group', video, incoming: false, status: 'calling',
      peerId: peer?.id || 0, peerName: s.title(conv), peerAvatar: s.avatarOf(conv), participants: new Map(), muted: false, cameraOn: video,
    };
    B.calls.render();
    try {
      await B.calls.getMedia(video);
    } catch (e) {
      B.calls.finish(B.devices.insecure() ? B.devices.INSECURE : video ? "Couldn't use your camera or microphone" : "Couldn't use your microphone");
      return;
    }
    if (!B.realtime.send({ type: 'call.start', conversationId: conv.id, video, clientId: 'call' })) B.calls.finish("You're offline");
  },

  // ───────────── voice channels ─────────────

  /** Drop into a server voice channel. If you're already in one, you hop across. */
  async joinVoice(channel, title) {
    const cur = B.calls.state;
    if (cur) {
      if (cur.voice === channel.id) return;
      if (!cur.voice) return B.toast('Hang up your call first');
      B.calls.hangUp(true);
      await new Promise((r) => setTimeout(r, 300));
    }
    B.calls.state = {
      callId: null, convId: 0, group: true, voice: channel.id, serverId: channel.serverId, video: false, incoming: false, status: 'connecting',
      peerId: 0, peerName: title, peerAvatar: null, participants: new Map(), muted: false, cameraOn: false,
    };
    B.calls.render();
    try {
      await B.calls.getMedia(false);
    } catch {
      return B.calls.finish(B.devices.insecure() ? B.devices.INSECURE : "Couldn't use your microphone");
    }
    if (!B.realtime.send({ type: 'voice.join', channelId: channel.id, clientId: 'call' })) B.calls.finish("You're offline");
  },

  incoming(ev) {
    if (B.calls.state) return; // busy: the server tells them
    const call = ev.call;
    const conv = B.store.conversations.get(call.conversationId);
    B.calls.state = {
      callId: call.id, convId: call.conversationId, group: !!call.group, video: !!call.video, incoming: true, status: 'incoming',
      peerId: call.group ? 0 : call.callerId,
      peerName: call.group ? ev.groupName || B.store.title(conv) : ev.caller?.displayName || 'Someone',
      peerAvatar: call.group ? conv?.avatar : ev.caller?.avatar,
      callerName: ev.caller?.displayName, participants: new Map(), muted: false, cameraOn: !!call.video,
    };
    B.calls.ring(call.video ? 'video' : 'voice');
    window.desktop?.show();
    B.notify?.plain(B.calls.state.peerName, call.group ? `${ev.caller?.displayName} is calling the group` : `Incoming ${call.video ? 'video' : 'voice'} call`, true);
    B.calls.render();
  },

  async accept() {
    const st = B.calls.state;
    if (!st || st.status !== 'incoming') return;
    B.calls.stopRing();
    st.status = 'connecting';
    B.calls.render();
    try {
      await B.calls.getMedia(st.video);
    } catch {
      B.calls.decline();
      return B.toast(B.devices.insecure() ? B.devices.INSECURE : "Couldn't use your camera or microphone");
    }
    if (!st.group) await B.calls.peer(st.peerId);
    B.realtime.send({ type: 'call.accept', callId: st.callId });
  },

  decline() {
    const st = B.calls.state;
    if (!st) return;
    B.realtime.send({ type: 'call.decline', callId: st.callId });
    B.calls.finish(null);
  },

  /** Join and leave chimes (like Discord's). Settings → Voice & video can turn them off. */
  chime(kind) {
    try {
      if (localStorage.getItem('voiceChimes') === 'off') return;
      const a = new Audio(`sounds/voice_${kind}.ogg`);
      a.volume = 0.5;
      B.devices.applySpeaker(a);
      a.play().catch(() => {});
    } catch { /* sounds are a nicety */ }
  },

  hangUp(quiet = false) {
    const st = B.calls.state;
    if (!st) return;
    if (st.callId) B.realtime.sendSoon({ type: 'call.end', callId: st.callId });
    B.calls.finish(quiet ? null : st.voice ? 'Left voice' : st.answeredAt ? 'Call ended' : null);
  },

  toggleMute() {
    const st = B.calls.state;
    st.muted = !st.muted;
    B.calls.local?.getAudioTracks().forEach((t) => (t.enabled = !st.muted));
    if (st.voice) B.calls.sendVoiceFlags();
    B.calls.render();
  },

  toggleCamera() {
    const st = B.calls.state;
    st.cameraOn = !st.cameraOn;
    B.calls.local?.getVideoTracks().forEach((t) => (t.enabled = st.cameraOn));
    B.calls.render();
  },

  // ───────────── events ─────────────

  onEvent(ev) {
    const st = B.calls.state;
    const callId = ev.callId || ev.call?.id;
    switch (ev.type) {
      case 'call.incoming':
        B.calls.incoming(ev);
        break;
      case 'call.started':
        if (!st || st.status !== 'calling') return;
        st.callId = callId;
        st.status = 'ringing';
        B.calls.ring('back');
        B.calls.render();
        break;
      case 'call.accepted':
        if (!st || st.callId !== callId) return;
        B.calls.stopRing();
        st.status = 'connecting';
        B.calls.render();
        B.calls.peer(st.peerId).then(() => B.calls.offer(st.peerId));
        break;
      case 'call.joined':
        if (!st?.group) return;
        st.callId = callId;
        for (const p of ev.participants || []) st.participants.set(p.id, p);
        if (st.voice) {
          st.bitrate = ev.bitrate || 64;
          st.stage = !!ev.stage;
          B.ptt?.apply();
          // A voice channel with nobody else in it is still "connected": you're just early.
          st.status = st.participants.size ? 'connecting' : 'active';
          st.answeredAt = st.answeredAt || Date.now();
          B.calls.sendVoiceFlags();
        } else st.status = st.participants.size ? 'connecting' : 'ringing';
        if (st.participants.size) B.calls.stopRing();
        // You're in: your own join sound plays instead, if you've picked one.
        if (st.voice ? !B.store.me?.joinSound : st.participants.size) B.calls.chime('join');
        B.calls.render();
        for (const p of ev.participants || []) B.calls.peer(p.id).then(() => B.calls.offer(p.id));
        break;
      case 'call.participant.joined':
        if (!st || st.callId !== callId) return;
        B.calls.stopRing();
        st.participants.set(ev.user.id, ev.user);
        if (!ev.customSound) B.calls.chime('join');
        if (st.status !== 'active') st.status = 'connecting';
        B.calls.peer(ev.user.id); // they'll send the offer
        B.calls.render();
        break;
      case 'call.participant.left':
        if (!st || st.callId !== callId) return;
        if (st.participants.delete(ev.userId) && !ev.customSound) B.calls.chime('leave');
        B.calls.closePeer(ev.userId);
        B.calls.render();
        break;
      case 'call.signal': {
        if (!st || st.callId !== callId) return;
        const from = ev.from ?? st.peerId;
        B.calls.peer(from).then((p) => B.calls.signal(p, from, ev.data));
        break;
      }
      case 'call.ended': {
        if (!st || (st.callId && st.callId !== callId)) return;
        if (st.voice) {
          B.calls.finish({ removed: 'You were removed from the voice channel', channel_deleted: 'The voice channel was deleted', elsewhere: 'You joined from another device' }[ev.reason] || 'Left voice');
          break;
        }
        const text = { declined: st.group ? 'Nobody picked up' : `${st.peerName} is busy`, busy: `${st.peerName} is on another call`, missed: st.incoming ? null : 'No answer', answered_elsewhere: null, declined_elsewhere: null, cancelled: null }[ev.reason];
        B.calls.finish(text === undefined ? 'Call ended' : text);
        break;
      }
      case 'error':
        if (ev.clientId === 'call' && (st?.status === 'calling' || (st?.voice && !st.callId))) B.calls.finish(ev.error || "Couldn't start the call");
        break;
    }
  },

  // ───────────── WebRTC ─────────────

  async getMedia(video) {
    if (B.calls.local) return B.calls.local;
    // Microphone, camera and noise reduction as chosen in Settings → Voice & video.
    B.calls.local = await B.devices.open(video);
    B.ptt?.apply();
    B.calls.render();
    return B.calls.local;
  },

  async iceServers() {
    if (B.calls.ice) return B.calls.ice;
    try {
      const r = await B.api.get('/api/calls/ice');
      B.calls.ice = r.iceServers;
    } catch {
      B.calls.ice = [{ urls: ['stun:stun.l.google.com:19302'] }];
    }
    return B.calls.ice;
  },

  /** The connection to one person, made on first use. */
  peer(userId) {
    const existing = B.calls.peers.get(userId);
    if (existing) return existing.ready;
    // stream: their voice (and in a normal call, their video). In voice channels, camera and
    // screen share arrive in their own slots and go into cam / screen.
    const p = { userId, pc: null, remoteSet: false, pending: [], stream: new MediaStream(), cam: new MediaStream(), screen: new MediaStream() };
    p.ready = (async () => {
      const pc = new RTCPeerConnection({ iceServers: await B.calls.iceServers() });
      p.pc = pc;
      for (const t of B.calls.local?.getTracks() || []) pc.addTrack(t, B.calls.local);
      pc.onicecandidate = (e) => {
        if (e.candidate) B.calls.send(userId, { type: 'candidate', candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex });
      };
      pc.ontrack = (e) => {
        if (B.calls.state?.voice && e.track.kind === 'video') {
          // Slot order is fixed in voice channels: first video = camera, second = screen.
          const vids = pc.getTransceivers().filter((t) => t.receiver.track?.kind === 'video');
          (vids.indexOf(e.transceiver) === 1 ? p.screen : p.cam).addTrack(e.track);
        } else p.stream.addTrack(e.track);
        B.calls.render();
      };
      pc.oniceconnectionstatechange = () => {
        const s = pc.iceConnectionState;
        const st = B.calls.state;
        if (!st) return;
        if (s === 'connected' || s === 'completed') {
          if (st.status !== 'active') {
            st.status = 'active';
            // A 1:1 call just connected: the same chime as joining a voice channel.
            if (!st.group && !st.answeredAt) B.calls.chime('join');
            st.answeredAt = st.answeredAt || Date.now();
          }
          st.reconnecting = false;
          B.calls.render();
        } else if (s === 'disconnected') {
          st.reconnecting = true;
          B.calls.render();
        } else if (s === 'failed') {
          if (st.group) { B.calls.closePeer(userId); B.calls.render(); } else B.calls.hangUp();
        }
      };
      return p;
    })();
    B.calls.peers.set(userId, p);
    return p.ready;
  },

  async offer(userId) {
    const p = await B.calls.peer(userId);
    const voice = !!B.calls.state?.voice;
    if (voice) B.calls.voiceSlots(p, true);
    B.calls.preferCodec(p.pc);
    // The old offerToReceive* options would flip voice channels' video slots to send-only,
    // so voice uses its slots' own directions instead.
    const offer = await p.pc.createOffer(voice ? {} : { offerToReceiveAudio: true, offerToReceiveVideo: !!B.calls.state?.video });
    await p.pc.setLocalDescription(offer);
    B.calls.send(userId, { type: 'offer', sdp: offer.sdp });
  },

  async signal(p, from, data) {
    const pc = p.pc;
    try {
      if (data.type === 'offer') {
        // Both sides offered at once (a phone renegotiating as we did): lower id wins, the other backs down.
        if (pc.signalingState === 'have-local-offer') {
          if (B.store.me.id < from) return;
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        B.calls.flush(p);
        if (B.calls.state?.voice) B.calls.voiceSlots(p, false);
        B.calls.preferCodec(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        B.calls.send(from, { type: 'answer', sdp: answer.sdp });
        if (B.calls.state?.voice) B.calls.applyEncodings(p);
      } else if (data.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        B.calls.flush(p);
        if (B.calls.state?.voice) B.calls.applyEncodings(p);
      } else if (data.type === 'candidate') {
        const c = { candidate: data.candidate, sdpMid: data.sdpMid, sdpMLineIndex: data.sdpMLineIndex };
        if (p.remoteSet) await pc.addIceCandidate(c);
        else p.pending.push(c);
      }
    } catch (e) {
      console.warn('call signal', e);
    }
  },

  flush(p) {
    p.remoteSet = true;
    for (const c of p.pending) p.pc.addIceCandidate(c).catch(() => {});
    p.pending = [];
  },

  send(to, data) {
    const st = B.calls.state;
    if (!st?.callId) return;
    B.realtime.send({ type: 'call.signal', callId: st.callId, ...(st.group ? { to } : {}), data });
  },

  closePeer(userId) {
    const p = B.calls.peers.get(userId);
    p?.pc?.close();
    B.calls.peers.delete(userId);
  },

  finish(text) {
    // Each clean-up step on its own: one failing must never leave you looking like you're still in.
    const safely = (f) => { try { f(); } catch (e) { console.warn('call clean-up', e); } };
    const was = B.calls.state;
    if (was && (was.voice || was.answeredAt)) safely(() => B.calls.chime('leave'));
    safely(() => B.calls.stopRing());
    for (const id of [...B.calls.peers.keys()]) safely(() => B.calls.closePeer(id));
    safely(() => B.calls.local?.getTracks().forEach((t) => t.stop()));
    B.calls.local = null;
    safely(() => B.calls.stopCam?.(true));
    safely(() => B.calls.stopScreen?.(true));
    safely(() => B.calls.audioBox?.replaceChildren());
    B.calls.ice = null;
    clearInterval(B.calls.timer);
    B.calls.timer = null;
    const st = B.calls.state;
    B.calls.state = null;
    if (text && st) {
      B.calls.el?.querySelector('.status') && (B.calls.el.querySelector('.status').textContent = text);
      B.calls.el?.querySelector('.controls')?.remove();
      B.calls.el?.querySelectorAll('button').forEach((b) => b.remove());
      setTimeout(() => { if (!B.calls.state) { B.calls.el?.remove(); B.calls.el = null; } }, 1600);
    } else {
      B.calls.el?.remove();
      B.calls.el = null;
    }
  },

  // ───────────── sounds ─────────────

  ring(kind) {
    B.calls.stopRing();
    if (kind === 'back') {
      // A gentle "brr-brr" while it rings at the other end.
      const ctx = new AudioContext();
      const beep = () => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = 425;
        g.gain.setValueAtTime(0.0001, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.05);
        g.gain.setValueAtTime(0.06, ctx.currentTime + 0.9);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.0);
        o.connect(g).connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + 1.05);
      };
      beep();
      const t = setInterval(beep, 3000);
      B.calls.ringer = { stop: () => { clearInterval(t); ctx.close(); } };
      return;
    }
    const a = new Audio(`sounds/ringtone_${kind}.ogg`);
    a.loop = true;
    a.volume = 0.8;
    a.play().catch(() => {});
    B.calls.ringer = { stop: () => a.pause() };
  },

  stopRing() {
    B.calls.ringer?.stop();
    B.calls.ringer = null;
  },

  // ───────────── screen ─────────────

  render() {
    const st = B.calls.state;
    if (!st) return;
    if (!B.calls.el) {
      B.calls.el = B.h('div.call');
      document.body.append(B.calls.el);
    }
    if (st.status === 'active' && !B.calls.timer) B.calls.timer = setInterval(() => B.calls.renderStatus(), 1000);

    if (st.voice) {
      B.calls.renderVoice();
      B.servers?.renderStage?.();
      return;
    }
    const el = B.calls.el;
    const streams = [...B.calls.peers.values()];
    const hasRemoteVideo = st.video && streams.some((p) => p.stream.getVideoTracks().length);
    el.className = 'call' + (st.video && (hasRemoteVideo || st.group) ? ' video-on' : '');
    const parts = [];

    if (st.group && st.participants.size && st.status !== 'incoming') {
      const people = [...st.participants.values()];
      const cols = people.length <= 1 ? 1 : people.length <= 4 ? 2 : 3;
      const grid = B.h('div.grid', { style: { gridTemplateColumns: `repeat(${cols}, 1fr)` } });
      for (const person of people) {
        const p = B.calls.peers.get(person.id);
        const tile = B.h('div.tile', B.avatar(person.displayName, person.avatar, people.length <= 2 ? 120 : 80));
        if (p) tile.append(B.calls.media(p.stream, !st.video || !p.stream.getVideoTracks().length));
        tile.append(B.h('div.label', person.displayName));
        grid.append(tile);
      }
      parts.push(grid);
    } else if (!st.group && hasRemoteVideo && st.status === 'active') {
      parts.push(B.calls.media(streams[0].stream, false, 'remote'));
    } else {
      for (const p of streams) parts.push(B.calls.media(p.stream, true)); // audio only
    }

    const showBig = !(st.group && st.participants.size && st.status !== 'incoming') && !(hasRemoteVideo && st.status === 'active');
    parts.push(B.h('div.info',
      showBig ? B.avatar(st.peerName, st.peerAvatar, 130, st.group) : null,
      B.h('h2', { style: { fontSize: showBig ? '34px' : '22px' } }, st.peerName),
      B.h('div.status', B.calls.statusText())));

    if (st.video && B.calls.local && st.status !== 'incoming') {
      const v = B.h('video.local', { autoplay: true, muted: true, playsInline: true });
      v.srcObject = B.calls.local;
      parts.push(v);
    }

    const controls = B.h('div.controls');
    if (st.status === 'incoming') {
      controls.append(
        B.h('button.icon-btn.end', { title: 'Decline', onclick: () => B.calls.decline() }, '✕'),
        B.h('button.icon-btn.answer', { title: 'Answer', onclick: () => B.calls.accept() }, st.video ? '🎥' : '📞'));
    } else {
      controls.append(
        B.h('button.icon-btn' + (st.muted ? '.off' : ''), { title: st.muted ? 'Unmute' : 'Mute', onclick: () => B.calls.toggleMute() }, st.muted ? '🔇' : '🎙'),
        st.video ? B.h('button.icon-btn' + (st.cameraOn ? '' : '.off'), { title: st.cameraOn ? 'Camera off' : 'Camera on', onclick: () => B.calls.toggleCamera() }, st.cameraOn ? '📷' : '🚫') : '',
        B.h('button.icon-btn.end', { title: 'Hang up', onclick: () => B.calls.hangUp() }, '✆'));
    }
    parts.push(controls);
    el.replaceChildren(...parts);
  },

  /** Voice channels get a small panel in the corner, so you can keep chatting. */
  renderVoice() {
    const st = B.calls.state;
    const el = B.calls.el;
    el.className = 'call voice-panel chunky';
    const people = [...st.participants.values()];
    const live = !!B.calls.screenStream;
    el.replaceChildren(
      B.h('div.vp-top',
        B.h('span.vp-ico', '🔊'),
        B.h('div.vp-what', { title: 'Open the voice channel', style: { cursor: 'pointer' }, onclick: () => B.servers?.showVoice?.(st.voice) },
          B.h('b', st.status === 'active' ? (live ? 'You’re live' : 'Voice connected') : 'Connecting…'), B.h('span', st.peerName))),
      B.h('div.vp-buttons', B.voiceButtons(true)),
      B.h('div.vp-people', people.length ? people.map((p) => B.h('span.vp-person', { title: p.displayName }, B.avatar(p.displayName, p.avatar, 26))) : B.h('span.vp-alone', 'Just you so far')),
      B.h('div.status', B.calls.statusText()),
    );
    B.calls.syncAudio();
  },

  /**
   * Voice channels: everyone's voice plays through hidden elements that stay put between
   * redraws, so audio never blips when the screen updates.
   */
  syncAudio() {
    if (!B.calls.audioBox) {
      B.calls.audioBox = B.h('div', { style: { display: 'none' } });
      document.body.append(B.calls.audioBox);
    }
    const box = B.calls.audioBox;
    const want = new Set();
    for (const p of B.calls.peers.values()) {
      const key = 'a' + p.userId;
      want.add(key);
      let a = box.querySelector(`[data-key="${key}"]`);
      if (!a) {
        a = B.h('audio', { autoplay: true });
        a.dataset.key = key;
        B.devices.applySpeaker(a);
        box.append(a);
      }
      if (a.srcObject !== p.stream) a.srcObject = p.stream;
      B.calls.applyVolume?.(a, p.userId);
    }
    for (const a of [...box.children]) if (!want.has(a.dataset.key)) a.remove();
  },

  /** A <video> (or hidden one for audio) playing a stream. */
  media(stream, audioOnly, cls = '') {
    const v = B.h('video' + (cls ? '.' + cls : ''), { autoplay: true, playsInline: true });
    B.devices.applySpeaker(v);
    if (audioOnly) v.style.display = 'none';
    v.srcObject = stream;
    return v;
  },

  statusText() {
    const st = B.calls.state;
    if (!st) return '';
    if (st.reconnecting) return 'Reconnecting…';
    switch (st.status) {
      case 'calling': return 'Calling…';
      case 'ringing': return st.group ? 'Ringing the group…' : 'Ringing…';
      case 'incoming': return st.group ? `${st.callerName || 'Someone'} is calling the group` : st.video ? 'Incoming video call' : 'Incoming voice call';
      case 'connecting': return 'Connecting…';
      case 'active': return st.voice ? `${st.participants.size + 1} in voice · ${B.duration(Date.now() - st.answeredAt)}` : (st.group ? `${st.participants.size + 1} on the call · ` : '') + B.duration(Date.now() - st.answeredAt);
      default: return '';
    }
  },

  renderStatus() {
    const s = B.calls.el?.querySelector('.status');
    if (s) s.textContent = B.calls.statusText();
  },
};
