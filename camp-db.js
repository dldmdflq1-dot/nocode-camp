/* ═══════════════════════════════════════════════════════════════
   🔗 캠프 저장소 (CampDB) — 바이브코딩 캠프 학생 앱이 같이 쓰는 저장 공간
   파이어베이스 프로젝트 libssam-camp (Firestore, 서울)
   경로: apps/{이름표}/vals/{키}            ← set / get / watch / add
         apps/{이름표}/lists/{목록}/items/{id} ← push / watchList / update / remove
   사용법(학생 앱):
     <script src="https://jeokjeong-game.web.app/nocode-camp/camp-db.js"></script>
     const db = CampDB("p12-ab3k");
   ═══════════════════════════════════════════════════════════════ */
(function () {
  if (window.CampDB) return;
  var CFG = {
    apiKey: "AIzaSyA4KQN-Mx_X2xRJmNgGtRa-lgySUMPAGQQ",
    authDomain: "libssam-camp.firebaseapp.com",
    projectId: "libssam-camp",
    appId: "1:648308229376:web:8fcb8ef2ade2fbf64e5fe5"
  };
  var SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
  var MAX_TEXT = 50000;       // 값 하나 최대 글자 수
  var MAX_WRITES = 1500;      // 화면 하나에서 저장 최대 횟수
  var MAX_CBS = 20;           // 같은 키를 지켜보는 함수 최대 수

  function oops(msg) { var e = new Error("[캠프 저장소] " + msg); try { console.warn(e.message); } catch (x) {} return e; }

  /* 파이어베이스 불러오기 (한 번만) */
  var ready = null;
  function load() {
    if (!ready) ready = Promise.all([import(SDK + "firebase-app.js"), import(SDK + "firebase-firestore.js")]).then(function (m) {
      var A = m[0], F = m[1];
      var app = A.getApps().filter(function (a) { return a.name === "campdb"; })[0] || A.initializeApp(CFG, "campdb");
      return { F: F, db: F.getFirestore(app) };
    }).catch(function (e) { ready = null; throw oops("연결하지 못했어요. 인터넷이 되는지 확인해 주세요. (" + (e && e.message) + ")"); });
    return ready;
  }

  /* 저장 횟수 제한 — 무료 한도(하루 2만 번)를 다 같이 쓰니까요 */
  var used = 0, bucket = 15, lastT = Date.now();
  function take() {
    var now = Date.now(); bucket = Math.min(15, bucket + (now - lastT) / 1000 * 5); lastT = now;
    if (used >= MAX_WRITES) throw oops("이 화면에서 저장을 너무 많이 했어요(" + MAX_WRITES + "번). 버튼을 눌렀을 때처럼 필요할 때만 저장하게 고쳐 달라고 AI에게 말해 주세요.");
    if (bucket < 1) throw oops("저장을 너무 빨리 하고 있어요(1초에 5번 넘게). 반복문·타이머 안에서 계속 저장하지 않게 고쳐 달라고 AI에게 말해 주세요.");
    bucket -= 1; used += 1;
  }

  function clean(s, what) {
    s = String(s == null ? "" : s).replace(/[\/\\]/g, "_").replace(/^\.+$/, "_").replace(/^__(.*)__$/, "_$1_").slice(0, 80);
    if (!s) throw oops(what + " 이름이 비어 있어요.");
    return s;
  }
  function enc(v) {
    var j = JSON.stringify(v === undefined ? null : v);
    if (j.length > MAX_TEXT) throw oops("값이 너무 커요(" + j.length + "글자). 사진은 저장할 수 없어요. 글자·숫자 위주로 저장해 주세요.");
    return j;
  }
  function dec(d) {
    if (!d) return null;
    if (typeof d.n === "number") return d.n;
    try { return JSON.parse(d.v); } catch (e) { return null; }
  }
  function toItem(id, d) {
    var v = dec(d), o = {};
    if (v && typeof v === "object" && !Array.isArray(v)) { for (var k in v) o[k] = v[k]; } else o.value = v;
    o.id = id; o.time = d.t || 0;
    return o;
  }
  function later(f) { setTimeout(f, 0); }
  function rnd(n) { var s = ""; while (s.length < n) s += Math.random().toString(36).slice(2); return s.slice(0, n); }

  /* 이 브라우저의 아이디 */
  var ME = (function () {
    try { var v = localStorage.getItem("campdb-me"); if (!v) { v = "me-" + rnd(8); localStorage.setItem("campdb-me", v); } return v; }
    catch (e) { return "me-" + rnd(8); }
  })();

  function CampDB(tag) {
    if (!(this instanceof CampDB)) return new CampDB(tag);
    var app = clean(tag, "앱 이름표"), self = this, pend = {}, subs = {};
    this.me = ME;
    this.tag = app;

    function valRef(x, key) { return x.F.doc(x.db, "apps", app, "vals", clean(key, "키")); }
    function listCol(x, list) { return x.F.collection(x.db, "apps", app, "lists", clean(list, "목록"), "items"); }

    /* 지켜보기 공통: 같은 대상은 연결 하나로 나눠 씀 */
    function share(id, open, cb) {
      if (typeof cb !== "function") throw oops("watch에는 함수를 넣어 주세요.");
      var s = subs[id];
      if (!s) {
        s = subs[id] = { cbs: [], has: false, val: null, off: null, dead: false };
        load().then(function (x) {
          if (s.dead) return;
          s.off = open(x, function (v) { s.has = true; s.val = v; s.cbs.slice().forEach(function (f) { try { f(v); } catch (e) { later(function () { throw e; }); } }); },
            function (e) { console.warn("[캠프 저장소] 지켜보기 오류:", e && e.message); });
        }).catch(function (e) { later(function () { throw e; }); });
      }
      if (s.cbs.indexOf(cb) < 0) {
        if (s.cbs.length >= MAX_CBS) throw oops("같은 것을 너무 많이 지켜보고 있어요(watch를 반복해서 불렀어요). watch는 처음에 한 번만 부르게 고쳐 달라고 AI에게 말해 주세요.");
        s.cbs.push(cb);
        if (s.has) later(function () { if (s.cbs.indexOf(cb) >= 0) cb(s.val); });
      }
      return function stop() {
        var i = s.cbs.indexOf(cb); if (i >= 0) s.cbs.splice(i, 1);
        if (!s.cbs.length) { s.dead = true; if (s.off) s.off(); delete subs[id]; }
      };
    }

    /* 값 저장 (같은 키를 빨리 여러 번 저장하면 마지막 것만) */
    this.set = function (key, value) {
      var k = clean(key, "키"), data;
      data = typeof value === "number" && isFinite(value) ? { n: value, t: Date.now() } : { v: enc(value), t: Date.now() };
      return new Promise(function (ok, no) {
        var p = pend[k];
        if (p) { p.data = data; p.waits.push([ok, no]); return; }
        p = pend[k] = { data: data, waits: [[ok, no]] };
        setTimeout(function () {
          delete pend[k];
          var done = function (e) { p.waits.forEach(function (w) { e ? w[1](e) : w[0](); }); };
          try { take(); } catch (e) { return done(e); }
          load().then(function (x) { return x.F.setDoc(valRef(x, k), p.data); }).then(function () { done(); }, done);
        }, 150);
      });
    };
    this.get = function (key) {
      return load().then(function (x) { return x.F.getDoc(valRef(x, key)); }).then(function (s) { return s.exists() ? dec(s.data()) : null; });
    };
    this.watch = function (key, cb) {
      var k = clean(key, "키");
      return share("v:" + k, function (x, emit, err) {
        return x.F.onSnapshot(valRef(x, k), function (s) { emit(s.exists() ? dec(s.data()) : null); }, err);
      }, cb);
    };
    /* 숫자 더하기 — 여러 명이 동시에 눌러도 정확 */
    this.add = function (key, n) {
      n = Number(n == null ? 1 : n); if (!isFinite(n)) n = 1;
      try { take(); } catch (e) { return Promise.reject(e); }
      return load().then(function (x) { return x.F.setDoc(valRef(x, key), { n: x.F.increment(n), t: Date.now() }, { merge: true }); });
    };
    this.remove = function (listOrKey, id) {
      try { take(); } catch (e) { return Promise.reject(e); }
      return load().then(function (x) {
        return id === undefined ? x.F.deleteDoc(valRef(x, listOrKey)) : x.F.deleteDoc(x.F.doc(listCol(x, listOrKey), clean(id, "id")));
      });
    };

    /* 목록 (방명록·채팅·랭킹) */
    this.push = function (list, item) {
      try { take(); } catch (e) { return Promise.reject(e); }
      var data = { v: enc(item), t: Date.now() };
      return load().then(function (x) { return x.F.addDoc(listCol(x, list), data); }).then(function (r) { return r.id; });
    };
    this.update = function (list, id, changes) {
      try { take(); } catch (e) { return Promise.reject(e); }
      return load().then(function (x) {
        var r = x.F.doc(listCol(x, list), clean(id, "id"));
        return x.F.getDoc(r).then(function (s) {
          var old = s.exists() ? dec(s.data()) : {}, v = {};
          if (old && typeof old === "object" && !Array.isArray(old)) for (var a in old) v[a] = old[a];
          for (var b in (changes || {})) v[b] = changes[b];
          return x.F.setDoc(r, { v: enc(v), t: s.exists() && s.data().t || Date.now() });
        });
      });
    };
    this.getList = function (list, opt) {
      opt = opt || {};
      return load().then(function (x) {
        return x.F.getDocs(x.F.query(listCol(x, list), x.F.orderBy("t", "desc"), x.F.limit(Math.min(+opt.limit || 50, 200))));
      }).then(function (q) { return arrange(q.docs.map(function (d) { return toItem(d.id, d.data()); }), opt); });
    };
    this.watchList = function (list, cb, opt) {
      opt = opt || {};
      var L = clean(list, "목록"), lim = Math.min(+opt.limit || 50, 200);
      var stop = share("l:" + L + ":" + lim, function (x, emit, err) {
        return x.F.onSnapshot(x.F.query(listCol(x, L), x.F.orderBy("t", "desc"), x.F.limit(lim)), function (q) {
          emit(q.docs.map(function (d) { return toItem(d.id, d.data()); }));
        }, err);
      }, wrap);
      function wrap(items) { cb(arrange(items, opt)); }
      return stop;
    };
    this.removeAll = function (list) {
      return self.getList(list, { limit: 200 }).then(function (items) {
        return Promise.all(items.map(function (it) { return self.remove(list, it.id).catch(function () {}); }));
      });
    };
  }

  /* 정렬: 기본은 최신이 먼저, order:"old"면 오래된 것이 먼저, sortBy:"score"면 그 값으로 (desc:true 큰 것 먼저) */
  function arrange(items, opt) {
    items = items.slice();
    if (opt.sortBy) {
      var k = opt.sortBy, d = opt.desc === false ? 1 : -1;
      if (opt.desc === undefined && opt.asc) d = 1;
      items.sort(function (a, b) { var x = a[k], y = b[k]; if (x === y) return a.time - b.time; if (x == null) return 1; if (y == null) return -1; return x < y ? -d : d; });
    } else if (opt.order === "old") items.reverse();
    return items;
  }

  /* 강사용: 캠프 저장소 전부 비우기 (캠프 화면의 설정 창에서 씀) */
  CampDB.wipeAll = function (onProgress) {
    return load().then(function (x) {
      var n = 0;
      function round(name) {
        return x.F.getDocs(x.F.query(x.F.collectionGroup(x.db, name), x.F.limit(300))).then(function (q) {
          if (q.empty) return;
          var b = x.F.writeBatch(x.db);
          q.docs.forEach(function (d) { b.delete(d.ref); });
          return b.commit().then(function () { n += q.size; if (onProgress) onProgress(n); return round(name); });
        });
      }
      return round("vals").then(function () { return round("items"); }).then(function () { return n; });
    });
  };
  CampDB.count = function () {
    return load().then(function (x) {
      return Promise.all(["vals", "items"].map(function (g) { return x.F.getCountFromServer(x.F.collectionGroup(x.db, g)); }));
    }).then(function (r) { return r[0].data().count + r[1].data().count; });
  };
  window.CampDB = CampDB;
})();
