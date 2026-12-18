/* ═══════════════════════════════════════════════════════════════
   🏁 캠프 실시간 (CampLive) — 탑 오르기 실습: 실시간 경주 · 랭킹 · 흔적 남기기
   파이어베이스 프로젝트 libssam-camp — Realtime Database (asia-southeast1)
   경로: tw/{이름표}/p/{아이디}          ← move (실시간 위치, 나가면 자동으로 지워짐)
         tw/{이름표}/l/{목록}/{id}       ← push / watchList (랭킹·떨어진 자리·쪽지)
   사용법(학생 앱):
     <script src="https://jeokjeong-game.web.app/nocode-camp/camp-live.js"></script>
     const live = CampLive("tw-ab12cd");
     live.move({ x, y });                  // 게임 루프에서 매 프레임 불러도 돼요(알아서 1초 8번만 보냄)
     for (const p of live.others()) { ... } // 그릴 때마다: 다른 사람들 [{ id, name, x, y, ... }] (부드럽게 이어 줌)
     live.push("rank", { score: 32.5 });    // 이름(name)은 자동으로 붙어요
     live.watchList("rank", list => { ... }, { best: "low", limit: 10 });
   ═══════════════════════════════════════════════════════════════ */
(function () {
  if (window.CampLive) return;
  var CFG = {
    apiKey: "AIzaSyA4KQN-Mx_X2xRJmNgGtRa-lgySUMPAGQQ",
    authDomain: "libssam-camp.firebaseapp.com",
    databaseURL: "https://libssam-camp-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "libssam-camp",
    appId: "1:648308229376:web:8fcb8ef2ade2fbf64e5fe5"
  };
  var SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
  var SEND_MS = 125;          // 위치는 1초에 8번까지만
  var BEAT_MS = 4000;         // 가만히 있어도 4초마다 "나 여기 있어"
  var STALE_MS = 10000;       // 10초 넘게 소식 없으면 목록에서 빼기
  var IDLE_MS = 90000;        // 90초 동안 아무것도 안 하면 연결 쉬기 (동시 접속 100명 한도)
  var MAX_MOVE = 700, MAX_ITEM = 1800, MAX_PUSH = 400, MAX_CBS = 20, MAX_OTHERS = 40;

  function oops(msg) { var e = new Error("[캠프 실시간] " + msg); try { console.warn(e.message); } catch (x) {} return e; }
  function later(f) { setTimeout(f, 0); }
  function rnd(n) { var s = ""; while (s.length < n) s += Math.random().toString(36).slice(2); return s.slice(0, n); }
  function clean(s, what) {
    s = String(s == null ? "" : s).replace(/[.#$\[\]\/\\]/g, "_").slice(0, 60);
    if (!s) throw oops(what + " 이름이 비어 있어요.");
    return s;
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return v; }

  /* 파이어베이스 불러오기 (한 번만) */
  var ready = null, OFF = 0, GEN = 0, online = true, lastAct = Date.now();
  function load() {
    if (!ready) ready = Promise.all([import(SDK + "firebase-app.js"), import(SDK + "firebase-database.js")]).then(function (m) {
      var A = m[0], D = m[1];
      var app = A.getApps().filter(function (a) { return a.name === "camplive"; })[0] || A.initializeApp(CFG, "camplive");
      try { D.forceWebSockets(); } catch (e) {}   // 상자(sandbox) 안에서는 롱폴링(iframe)이 막혀서 웹소켓만
      var db = D.getDatabase(app);
      D.onValue(D.ref(db, ".info/serverTimeOffset"), function (s) { OFF = s.val() || 0; });
      D.onValue(D.ref(db, ".info/connected"), function (s) { if (s.val() === true) GEN++; });   // 다시 이어지면 '나가면 지우기'를 새로 걸어요
      return { D: D, db: db };
    }).catch(function (e) { ready = null; throw oops("연결하지 못했어요. 인터넷이 되는지 확인해 주세요. (" + (e && e.message) + ")"); });
    return ready;
  }
  function now() { return Date.now() + OFF; }

  /* 연결 아끼기: 오래 가만히 있거나 다른 탭으로 가면 잠깐 끊었다가, 다시 움직이면 이어요 */
  function touch() {
    lastAct = Date.now();
    if (!online) { online = true; load().then(function (x) { x.D.goOnline(x.db); }); }
  }
  function rest() {
    if (!online || !ready) return;
    online = false; load().then(function (x) { x.D.goOffline(x.db); });
  }
  setInterval(function () { if (online && Date.now() - lastAct > IDLE_MS) rest(); }, 5000);
  try {
    document.addEventListener("visibilitychange", function () { if (document.hidden) rest(); else touch(); });
  } catch (e) {}

  /* 이 브라우저의 아이디 · 이름 (캠프 화면에서 열면 캠프 이름이 자동으로) */
  var ME = store("camplive-me") || store("camplive-me", "me-" + rnd(8));
  var NAME = String(window.CAMP_NAME || store("camplive-name") || ("친구" + Math.floor(10 + Math.random() * 90))).slice(0, 20);

  /* 저장 횟수 제한 */
  var used = 0, bucket = 10, lastT = Date.now();
  function take() {
    var t = Date.now(); bucket = Math.min(10, bucket + (t - lastT) / 1000 * 2); lastT = t;
    if (used >= MAX_PUSH) throw oops("이 화면에서 push를 너무 많이 했어요(" + MAX_PUSH + "번). 꼭대기 도착처럼 필요할 때만 저장하게 고쳐 달라고 AI에게 말해 주세요.");
    if (bucket < 1) throw oops("push를 너무 빨리 하고 있어요(1초에 2번 넘게). 게임 루프 안에서 계속 push하지 않게 고쳐 달라고 AI에게 말해 주세요. (계속 보내는 위치는 move를 써요)");
    bucket -= 1; used += 1;
  }

  function CampLive(tag) {
    if (!(this instanceof CampLive)) return new CampLive(tag);
    var T = clean(tag, "이름표"), self = this, subs = {};
    this.me = ME;
    this.tag = T;
    this.name = NAME;

    /* ── 실시간 위치 ── */
    var mine = null, sentJSON = "", sentAt = 0, moveT = null, hooked = -1;
    function sendMove() {
      moveT = null;
      if (!mine) return;
      var j = mine; mine = null;
      sentJSON = j; sentAt = Date.now();
      load().then(function (x) {
        var r = x.D.ref(x.db, "tw/" + T + "/p/" + ME);
        if (hooked !== GEN) { hooked = GEN; x.D.onDisconnect(r).remove(); }
        return x.D.set(r, { d: j, t: x.D.serverTimestamp() });
      }).catch(function (e) { console.warn("[캠프 실시간] 위치 보내기 오류:", e && e.message); });
    }
    this.move = function (state) {
      var o = {}, k;
      if (state && typeof state === "object") for (k in state) if (typeof state[k] !== "function") o[k] = state[k];
      o.name = String(o.name || self.name).slice(0, 20);
      var j = JSON.stringify(o);
      if (j.length > MAX_MOVE) throw oops("move에 넣은 값이 너무 커요(" + j.length + "글자). 위치(x, y)와 방향 정도만 넣어 주세요.");
      var t = Date.now();
      if (j === sentJSON && (t - sentAt < BEAT_MS || !online)) return;   // 똑같으면 안 보내요 (가만히 있으면 4초마다 한 번)
      if (j !== sentJSON) touch();
      listenPlayers();
      mine = j;
      if (moveT) return;
      var wait = Math.max(0, SEND_MS - (t - sentAt));
      if (wait === 0) sendMove(); else moveT = setTimeout(sendMove, wait);
    };
    this.leave = function () {
      mine = null; sentJSON = "";
      return load().then(function (x) { return x.D.remove(x.D.ref(x.db, "tw/" + T + "/p/" + ME)); });
    };

    /* 다른 사람들 (부드럽게 이어 주기) */
    var P = {}, pOn = false, pCbs = [];
    function listenPlayers() {
      if (pOn) return; pOn = true;
      load().then(function (x) {
        var r = x.D.ref(x.db, "tw/" + T + "/p");
        function up(s) {
          if (s.key === ME) return;
          var v = s.val(), d; if (!v) return;
          try { d = JSON.parse(v.d); } catch (e) { return; }
          if (!d || typeof d !== "object") return;
          var p = P[s.key], t = Date.now();
          if (!p) p = P[s.key] = { cur: d, prev: d, at: t, gap: SEND_MS, t: v.t };
          else { p.prev = p.cur; p.cur = d; p.gap = Math.max(60, Math.min(400, t - p.at)); p.at = t; p.t = v.t; }
          fire();
        }
        x.D.onChildAdded(r, up); x.D.onChildChanged(r, up);
        x.D.onChildRemoved(r, function (s) { delete P[s.key]; fire(); });
      }).catch(function (e) { later(function () { throw e; }); });
    }
    function fire() { var l = pCbs.length ? self.others(true) : null; pCbs.slice().forEach(function (f) { try { f(l); } catch (e) { later(function () { throw e; }); } }); }
    this.others = function (raw) {
      listenPlayers();
      var out = [], t = Date.now(), sn = now();
      for (var id in P) {
        var p = P[id];
        if (sn - (p.t || 0) > STALE_MS && t - p.at > STALE_MS) continue;
        var k = raw ? 1 : Math.max(0, Math.min(1, (t - p.at) / p.gap)), o = { id: id };
        for (var f in p.cur) {
          var a = p.prev[f], b = p.cur[f];
          o[f] = (!raw && typeof a === "number" && typeof b === "number" && Math.abs(b - a) < 300) ? a + (b - a) * k : b;
        }
        out.push(o);
        if (out.length >= MAX_OTHERS) break;
      }
      return out;
    };
    this.watchPlayers = function (cb) {
      if (typeof cb !== "function") throw oops("watchPlayers에는 함수를 넣어 주세요.");
      if (pCbs.indexOf(cb) < 0) {
        if (pCbs.length >= MAX_CBS) throw oops("watchPlayers를 너무 많이 불렀어요. 처음에 한 번만 부르게 고쳐 달라고 AI에게 말해 주세요.");
        pCbs.push(cb);
      }
      touch(); listenPlayers(); later(function () { cb(self.others(true)); });
      return function () { var i = pCbs.indexOf(cb); if (i >= 0) pCbs.splice(i, 1); };
    };

    /* ── 기록 (랭킹·떨어진 자리·쪽지) ── */
    this.push = function (list, item) {
      var L = clean(list, "목록"), o;
      if (item && typeof item === "object" && !Array.isArray(item)) { o = {}; for (var k in item) o[k] = item[k]; if (o.name == null) o.name = self.name; }
      else o = { value: item, name: self.name };
      var j = JSON.stringify(o);
      if (j.length > MAX_ITEM) return Promise.reject(oops("값이 너무 커요(" + j.length + "글자). 글자·숫자 조금만 넣어 주세요."));
      try { take(); } catch (e) { return Promise.reject(e); }
      touch();
      return load().then(function (x) {
        var r = x.D.push(x.D.ref(x.db, "tw/" + T + "/l/" + L)), data = { d: j, t: x.D.serverTimestamp() };
        if (typeof o.score === "number" && isFinite(o.score)) data.s = o.score;
        return x.D.set(r, data).then(function () { return r.key; });
      });
    };
    this.watchList = function (list, cb, opt) {
      if (typeof cb !== "function") throw oops("watchList에는 함수를 넣어 주세요.");
      opt = opt || {};
      var L = clean(list, "목록"), lim = Math.max(1, Math.min(+opt.limit || 20, 100));
      var best = opt.best === "low" || opt.best === "high" ? opt.best : "";
      var id = L + "|" + lim + "|" + best, s = subs[id];
      touch();
      if (!s) {
        s = subs[id] = { cbs: [], has: false, val: null, off: null, dead: false };
        load().then(function (x) {
          if (s.dead) return;
          var r = x.D.ref(x.db, "tw/" + T + "/l/" + L), q;
          if (best === "low") q = x.D.query(r, x.D.orderByChild("s"), x.D.startAt(-1e300), x.D.limitToFirst(lim));
          else if (best === "high") q = x.D.query(r, x.D.orderByChild("s"), x.D.startAt(-1e300), x.D.limitToLast(lim));
          else q = x.D.query(r, x.D.orderByChild("t"), x.D.limitToLast(lim));
          s.off = x.D.onValue(q, function (snap) {
            var items = [];
            snap.forEach(function (c) {
              var v = c.val() || {}, d, o = {};
              try { d = JSON.parse(v.d); } catch (e) { d = null; }
              if (d && typeof d === "object" && !Array.isArray(d)) { for (var k in d) o[k] = d[k]; } else o.value = d;
              o.id = c.key; o.time = v.t || 0;
              items.push(o);
            });
            s.has = true; s.val = items;
            s.cbs.slice().forEach(function (f) { try { f(items); } catch (e) { later(function () { throw e; }); } });
          }, function (e) { console.warn("[캠프 실시간] 지켜보기 오류:", e && e.message); });
        }).catch(function (e) { later(function () { throw e; }); });
      }
      function wrap(items) {
        var l = items.slice();
        if (best === "high") l.reverse();
        else if (!best && opt.order !== "old") l.reverse();
        cb(l);
      }
      if (s.cbs.length >= MAX_CBS) throw oops("같은 목록을 너무 많이 지켜보고 있어요(watchList를 반복해서 불렀어요). 처음에 한 번만 부르게 고쳐 달라고 AI에게 말해 주세요.");
      s.cbs.push(wrap);
      if (s.has) later(function () { if (s.cbs.indexOf(wrap) >= 0) wrap(s.val); });
      return function stop() {
        var i = s.cbs.indexOf(wrap); if (i >= 0) s.cbs.splice(i, 1);
        if (!s.cbs.length) { s.dead = true; if (s.off) s.off(); delete subs[id]; }
      };
    };
    this.remove = function (list, id) {
      touch();
      return load().then(function (x) { return x.D.remove(x.D.ref(x.db, "tw/" + T + "/l/" + clean(list, "목록") + "/" + clean(id, "id"))); });
    };
  }

  /* 강사용: 전부 비우기 · 세기 (캠프 화면 설정 창) */
  CampLive.wipeAll = function () {
    return load().then(function (x) {
      return x.D.get(x.D.ref(x.db, "tw")).then(function (s) {
        var n = 0;
        s.forEach(function (tag) { tag.child("l").forEach(function (l) { n += l.size; }); n += tag.child("p").size; });
        return x.D.remove(x.D.ref(x.db, "tw")).then(function () { return n; });
      });
    });
  };
  CampLive.count = function () {
    return load().then(function (x) { return x.D.get(x.D.ref(x.db, "tw")); }).then(function (s) {
      var n = 0;
      s.forEach(function (tag) { tag.child("l").forEach(function (l) { n += l.size; }); n += tag.child("p").size; });
      return n;
    });
  };
  window.CampLive = CampLive;
})();
