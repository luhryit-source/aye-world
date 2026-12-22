/* AYÉ Stage 1 client networking. Loaded with <script defer>; everything is optional:
   no server / file:// / ?aye_net=off  ->  this file does nothing and the game plays offline exactly as before.
   Provides window.AYE.net. Handles: guest session + reconnect, world check, server clock, day/night sync,
   position reports, and the server transport for building doors (enter/exit), snap-back and same-building peers (Stage 3).
   Plain ES2015 (no ?. / ??) to match the Stage 0 bridge's old-iOS constraint. */
(function () {
  'use strict';
  if (window.AYE_NET) return;
  var AYE = window.AYE;
  if (!AYE || !AYE.world || !AYE.time || !AYE.version) { console.warn('[AYE net] bridge missing; staying offline'); return; }
  try { init(); } catch (e) { console.error('[AYE net] disabled:', e); }

  function init() {
    var PROTO = 1, STORE_KEY = 'aye.session.v1';
    var PING_MS = 15000, PONG_TIMEOUT_MS = 10000, CONNECT_TIMEOUT_MS = 10000;
    var SNAP_TOD = 0.02;           // > ~8 s of game time out: jump
    var q = new URLSearchParams(location.search);

    var url = resolveUrl();
    var st = {
      state: url ? 'idle' : 'disabled', pid: null, resumed: false, rtt: null, offset: 0, synced: false,
      clock: null, firstApply: true, failures: 0, todErr: 0, lastClose: null
    };
    var ws = null, retryTimer = null, connectTimer = null, pingTimer = null, pongTimer = null, burst = [];
    var samples = [], lastPingAt = 0, lastPongAt = 0, manualOff = false, listeners = [];

    function resolveUrl() {
      if (q.get('aye_net') === 'off') return null;
      var meta = document.querySelector('meta[name="aye-server"]');
      if (meta && /^wss?:\/\//i.test(meta.content)) return meta.content;
      if (location.protocol === 'http:' || location.protocol === 'https:') return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
      return null; // file:// etc.
    }
    function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
    function setState(s) { if (st.state === s) return; st.state = s; emit(); }
    function emit() { for (var i = 0; i < listeners.length; i++) { try { listeners[i](st.state); } catch (e) { /* listener bugs must not break networking */ } } }

    // ---- session storage (Safari private mode / blocked storage: just run without persistence) ----
    function loadSession() { try { var s = JSON.parse(localStorage.getItem(STORE_KEY)); return s && typeof s.id === 'string' && typeof s.token === 'string' ? s : null; } catch (e) { return null; } }
    function saveSession(id, token) { try { localStorage.setItem(STORE_KEY, JSON.stringify({ id: id, token: token })); } catch (e) { /* ignore */ } }
    function clearSession() { try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } }

    // ---- connection ----
    function connect() {
      if (!url || ws || st.state === 'incompatible') return;
      manualOff = false;
      clearTimeout(retryTimer); retryTimer = null;
      setState(st.failures ? 'reconnecting' : 'connecting');
      var sock;
      try { sock = new WebSocket(url); } catch (e) { return scheduleRetry(); }
      ws = sock;
      connectTimer = setTimeout(function () { if (ws === sock && st.state !== 'online') drop(sock, 'connect_timeout'); }, CONNECT_TIMEOUT_MS);
      sock.onopen = function () {
        if (ws !== sock) return;
        var s = loadSession(), hello = { t: 'hello', pv: PROTO, worldVer: AYE.version.world, hash: AYE.world.hash() };
        if (s) hello.session = { id: s.id, token: s.token };
        sock.send(JSON.stringify(hello));
      };
      sock.onmessage = function (ev) { if (ws === sock) onMessage(sock, ev.data); };
      sock.onerror = function () { // browsers follow with onclose; if it never comes while still CONNECTING, treat the attempt as failed
        setTimeout(function () { if (ws === sock && sock.readyState === 0) drop(sock, 'error'); }, 250);
      };
      sock.onclose = function (ev) { if (ws === sock) closed(sock, ev.code); };
    }

    function onMessage(sock, data) {
      var m; try { m = JSON.parse(data); } catch (e) { return; }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'welcome') return onWelcome(sock, m);
      if (m.t === 'pong') return onPong(m);
      if (m.t === 'reject') return onReject(sock, m);
      if (m.t === 'enter_ok' || m.t === 'exit_ok' || m.t === 'portal_no' || m.t === 'act_ok' || m.t === 'act_no') return onPortalReply(m);
      if (m.t === 'objs') return portals('setObjects', m.sp, m.list);
      if (m.t === 'snap') return portals('applyLocation', { sp: m.sp, x: m.x, z: m.z, yaw: m.yaw });
      if (m.t === 'peers') return portals('setPeers', m.sp, m.list);
      if (m.t === 'bye') { st.lastClose = m.reason; if (m.reason === 'replaced') manualReplaced = true; }
    }
    var manualReplaced = false;

    function num(v) { return typeof v === 'number' && isFinite(v); }
    function onWelcome(sock, m) {
      var ok = typeof m.pid === 'string' && num(m.serverTime) && num(m.epoch) && num(m.dayLen) && m.dayLen > 0 && num(m.todStart) && m.todStart >= 0 && m.todStart < 1;
      if (!ok) return drop(sock, 'bad_welcome');
      if (m.worldId && m.worldId !== AYE.world.id()) return incompatible('world_mismatch', { server: m.worldId, client: AYE.world.id() });
      clearTimeout(connectTimer);
      st.pid = m.pid; st.resumed = !!m.resumed; st.failures = 0; manualReplaced = false; st.lastClose = null;
      if (typeof m.token === 'string') saveSession(m.pid, m.token);
      st.clock = { epoch: m.epoch, dayLenMs: Math.round(m.dayLen * 1000), todStart: m.todStart };
      samples = []; st.rtt = null;
      st.offset = m.serverTime - now(); st.synced = true; // provisional (one-way); refined by the ping burst below
      setState('online');
      goOnline(m.loc, m.pid);
      burst = [0, 250, 600, 1200].map(function (d) { return setTimeout(sendPing, d); });
      pingTimer = setInterval(sendPing, PING_MS);
    }

    function sendPing() {
      if (!ws || ws.readyState !== 1 || st.state !== 'online') return;
      lastPingAt = now();
      try { ws.send(JSON.stringify({ t: 'ping', c: lastPingAt })); } catch (e) { return; }
      var sock = ws;
      clearTimeout(pongTimer);
      pongTimer = setTimeout(function () { if (ws === sock && lastPongAt < lastPingAt) drop(sock, 'pong_timeout'); }, PONG_TIMEOUT_MS); // zombie socket (common on mobile)
    }
    function onPong(m) {
      var t = now();
      if (!num(m.c) || !num(m.s)) return;
      var rtt = t - m.c;
      if (rtt < 0 || rtt > PONG_TIMEOUT_MS) return;
      lastPongAt = t; clearTimeout(pongTimer);
      samples.push({ rtt: rtt, off: m.s + rtt / 2 - t });
      if (samples.length > 8) samples.shift();
      var best = samples[0];
      for (var i = 1; i < samples.length; i++) if (samples[i].rtt < best.rtt) best = samples[i]; // lowest-latency sample has the least asymmetry error
      st.offset = best.off; st.rtt = rtt;
    }

    function onReject(sock, m) {
      st.lastClose = m.code;
      if (m.code === 'world_mismatch' || m.code === 'protocol') return incompatible(m.code, m.expected || m.server);
      retryAfter = typeof m.retryAfter === 'number' ? Math.min(Math.max(m.retryAfter, 1), 120) * 1000 : 0; // rate_limited / server_full
    }
    var retryAfter = 0;

    function incompatible(why, info) {
      console.warn('[AYE net] this client cannot join the server (' + why + '); playing offline. Reload to get the latest version.', info || '');
      var sock = ws; ws = null; cleanup(); if (sock) { try { sock.close(1000); } catch (e) { /* ignore */ } }
      st.synced = false; st.lastClose = why;
      goOffline();
      setState('incompatible');
    }

    function cleanup() {
      failPending('no_transport'); portals('clearPeers');
      clearTimeout(connectTimer); clearInterval(pingTimer); clearTimeout(pongTimer);
      burst.forEach(clearTimeout); burst = [];
    }
    function drop(sock, why) { // abandon a socket we no longer trust
      if (ws === sock) ws = null;
      cleanup(); st.lastClose = why;
      try { sock.close(); } catch (e) { /* ignore */ }
      afterLoss();
    }
    function closed(sock, code) {
      ws = null; cleanup();
      if (!st.lastClose || typeof st.lastClose !== 'string') st.lastClose = String(code);
      afterLoss();
    }
    function afterLoss() {
      if (st.state === 'incompatible') return;
      st.synced = false; // local clock keeps running: the game continues as in offline play
      if (manualOff) return setState('offline');
      if (manualReplaced) { setState('replaced'); return; } // another tab took over; resume when this one is used again
      st.failures++;
      setState('reconnecting');
      scheduleRetry();
    }
    function scheduleRetry() {
      clearTimeout(retryTimer);
      var cap = st.failures > 8 ? 60000 : 30000;
      var d = retryAfter || Math.random() * Math.min(cap, 1000 * Math.pow(2, Math.min(st.failures, 8))); // full jitter
      retryAfter = 0;
      retryTimer = setTimeout(function () { retryTimer = null; if (document.hidden) return; connect(); }, Math.max(d, 500));
    }
    function disconnect() {
      manualOff = true; clearTimeout(retryTimer); retryTimer = null;
      var sock = ws; ws = null; cleanup();
      if (sock) { try { sock.close(1000); } catch (e) { /* ignore */ } }
      st.synced = false; goOffline(); setState('offline');
    }

    // ---- page lifecycle (iOS suspends sockets when the tab is backgrounded) ----
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || manualOff || !url) return;
      if (ws && st.state === 'online') { samples = []; sendPing(); sendPingSoon(); } // performance.now() can stall while suspended: re-measure
      else { manualReplaced = false; st.failures = 0; connect(); }
    });
    function sendPingSoon() { setTimeout(sendPing, 400); }
    window.addEventListener('pageshow', function (e) { if (e.persisted && !manualOff && !ws) { manualReplaced = false; connect(); } });
    window.addEventListener('pagehide', function () { var s = ws; if (s) { ws = null; cleanup(); try { s.close(1000); } catch (e) { /* ignore */ } st.synced = false; setState('offline'); } });
    window.addEventListener('online', function () { if (!manualOff && !ws) { st.failures = 0; connect(); } });

    // ---- buildings: the server decides every door transition and where the player is (Stage 3) ----
    // Online play is server-authoritative: no fast travel (AYE.setOnline), position reports every ~125 ms, and door requests go to the server.
    var pending = {}, reqId = 0, lastReport = null, lastReportAt = 0;
    function portals(fn) { var P = AYE.portals; if (!P || typeof P[fn] !== 'function') return; try { return P[fn].apply(P, Array.prototype.slice.call(arguments, 1)); } catch (e) { console.error('[AYE net] portals.' + fn + ' failed:', e); } }
    function failPending(reason) { var ids = Object.keys(pending); for (var i = 0; i < ids.length; i++) { var p = pending[ids[i]]; delete pending[ids[i]]; clearTimeout(p.timer); p.res({ ok: false, reason: reason }); } }
    function ask(msg) {
      return new Promise(function (res) {
        if (!ws || ws.readyState !== 1 || st.state !== 'online') return res({ ok: false, reason: 'no_transport' });
        var id = ++reqId; msg.id = id;
        pending[id] = { res: res, timer: setTimeout(function () { delete pending[id]; res({ ok: false, reason: 'transport_error' }); }, 5000) };
        try { ws.send(JSON.stringify(msg)); } catch (e) { clearTimeout(pending[id].timer); delete pending[id]; res({ ok: false, reason: 'transport_error' }); }
      });
    }
    function onPortalReply(m) {
      var p = pending[m.id]; if (!p) return;
      delete pending[m.id]; clearTimeout(p.timer);
      if (m.t === 'portal_no' || m.t === 'act_no') p.res({ ok: false, reason: String(m.reason || 'denied') });
      else if (m.t === 'act_ok') p.res({ ok: true, obj: m.obj, a: m.a, state: m.state, at: m.at, text: m.text });
      else if (m.t === 'enter_ok') p.res({ ok: true, interiorId: m.interiorId, propertyId: m.propertyId, instanceKey: m.instanceKey, spawn: m.spawn });
      else p.res({ ok: true, portalId: m.portalId, ret: m.ret });
    }
    var transport = {
      request: function (q) {
        // only ids go on the wire: the client never proposes a destination or a position claim
        if (q.type === 'enter') return ask({ t: 'enter', portalId: q.portalId });
        if (q.type === 'exit') return ask({ t: 'exit' });
        if (q.type === 'act') return ask({ t: 'act', obj: q.objectId, a: q.action });
        return Promise.resolve({ ok: false, reason: 'bad_request' });
      }
    };
    function goOnline(loc, pid) {
      if (typeof AYE.setOnline === 'function') AYE.setOnline(true);
      portals('setTransport', transport);
      portals('setPlayerId', pid);
      if (loc) portals('applyLocation', loc); // new guest: the server spawn; resumed: where the server last had us (inside a building too)
      lastReport = null; lastReportAt = 0;
    }
    function goOffline() { failPending('no_transport'); portals('setTransport', null); if (typeof AYE.setOnline === 'function') AYE.setOnline(false); }
    function sendPosition() {
      if (!ws || ws.readyState !== 1 || st.state !== 'online' || !AYE.portals || typeof AYE.portals.report !== 'function') return;
      var r = AYE.portals.report(); if (!r) return;
      var t = now(), moved = !lastReport || r.sp !== lastReport.sp || Math.abs(r.x - lastReport.x) > 0.04 || Math.abs(r.z - lastReport.z) > 0.04 || Math.abs(r.yaw - lastReport.yaw) > 0.05;
      if ((moved && t - lastReportAt >= 125) || t - lastReportAt >= 1000) { // 1 s heartbeat keeps the server's record fresh for door requests
        lastReport = r; lastReportAt = t;
        try { ws.send(JSON.stringify({ t: 'pos', sp: r.sp, x: r.x, z: r.z, yaw: r.yaw })); } catch (e) { /* socket is closing */ }
      }
    }

    // ---- server clock and day/night ----
    function serverNow() { return now() + st.offset; }
    function serverTod() {
      var c = st.clock; if (!c) return null;
      var L = c.dayLenMs, e = (((serverNow() - c.epoch) % L) + L) % L;
      return (c.todStart + e / L) % 1;
    }
    function frame(dt) {
      if (st.state === 'online') sendPosition();
      if (!st.synced || st.state !== 'online') return;
      var target = serverTod(), cur = AYE.time.get(), err = target - cur;
      err -= Math.round(err); // wrap to [-.5,.5]
      st.todErr = err;
      if (st.firstApply || Math.abs(err) > SNAP_TOD) { AYE.time.set(target); st.firstApply = false; return; }
      // slew: never stops or more than doubles the sun's speed, so lighting stays smooth
      var maxStep = dt / (st.clock.dayLenMs / 1000), step = err * Math.min(1, dt);
      AYE.time.set(cur + Math.max(-maxStep, Math.min(maxStep, step)));
    }
    // chain onto the single Stage 0 hook; the game disables the hook if it ever throws, so never throw
    var prev = AYE.onFrame;
    AYE.onFrame = function (dt, t) {
      if (prev) { try { prev(dt, t); } catch (e) { prev = null; console.error('[AYE net] previous onFrame disabled:', e); } }
      try { frame(dt); } catch (e) { console.error('[AYE net] frame error:', e); }
    };

    // ---- public API ----
    window.AYE_NET = AYE.net = {
      get state() { return st.state; }, get playerId() { return st.pid; }, get resumed() { return st.resumed; },
      get rtt() { return st.rtt; }, get synced() { return st.synced; }, get url() { return url; }, get lastClose() { return st.lastClose; },
      serverNow: function () { return st.synced ? serverNow() : null; },
      serverTod: function () { return st.synced ? serverTod() : null; },
      connect: connect, disconnect: disconnect,
      forgetSession: clearSession,
      onState: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
      _debug: st
    };

    // ---- opt-in diagnostics: ?aye=net ----
    if (q.get('aye') === 'net') {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:8px;bottom:calc(env(safe-area-inset-bottom,0px) + 8px);z-index:50;background:rgba(0,0,0,.8);color:#cfe;padding:8px 10px;border-radius:8px;font:10px/1.35 ui-monospace,Menlo,monospace;max-width:94vw;pointer-events:none;white-space:pre-wrap;word-break:break-all';
      document.body.appendChild(box);
      setInterval(function () {
        box.textContent = ['AYE net · ' + st.state + (st.lastClose ? ' (' + st.lastClose + ')' : ''), 'url ' + (url || 'none'), 'pid ' + (st.pid || '-') + (st.resumed ? ' (resumed)' : ''),
          'rtt ' + (st.rtt === null ? '-' : st.rtt.toFixed(0) + ' ms') + '  offset ' + st.offset.toFixed(0) + ' ms',
          'tod ' + AYE.time.get().toFixed(4) + '  server ' + (st.synced ? serverTod().toFixed(4) : '-') + '  err ' + (st.todErr * AYE.time.dayLength).toFixed(2) + ' s', AYE.world.id()].join('\n');
      }, 500);
    }

    if (url) connect(); else console.info('[AYE net] no server URL for this page; offline play');
  }
})();
