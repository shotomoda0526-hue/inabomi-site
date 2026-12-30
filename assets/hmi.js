/* 解析資料の例：表示の切り替え */
(function () {
    'use strict';
    var tabs = document.querySelectorAll('.doc-tabs button');
    function show(k) {
        document.querySelectorAll('.doc').forEach(function (d) { d.hidden = d.dataset.pane !== k; });
        tabs.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.doc === k)); });
    }
    tabs.forEach(function (b) { b.addEventListener('click', function () { show(b.dataset.doc); }); });
    if (tabs.length) show('f');
})();

/* トップページの操作できる監視画面（説明用デモ）。日本語版・英語版 共通 */
(function () {
    'use strict';
    var root = document.querySelector('.hmi');
    if (!root) return;
    var T = JSON.parse(root.querySelector('.hmi-text').textContent);
    var $ = function (s) { return root.querySelector(s); };

    /* 状態：lv=液面% sv=目標% mv=弁の指令% pos=弁の実開度% q=ポンプ流量0〜1 */
    var s = { lv: 60, sv: 60, mv: 50, pos: 50, q: 1, run: true, auto: true, it: 50, hi: false, hh: false, ll: false, il: false, deny: false, sim: false, ack: true, paused: false };
    var HH = 95, HH_OFF = 90, HI = 85, HI_OFF = 83, LL = 5, LL_OFF = 7, PERMIT = 12, KP = 2.5, TI = 12;
    var hist = [], histT = 0, drawT = 0;
    var cv = $('.hmi-trend'), cx = cv.getContext('2d'), col = {};

    var el = {};
    ['liq', 'svmark', 'valve', 'pump', 'lvbox', 'lvtxt', 'svtxt', 'mvtxt', 'qtxt', 'pstate', 'vil', 'mode', 'stat'].forEach(function (k) { el[k] = $('[data-k="' + k + '"]'); });
    var bStart = $('.b-start'), bStop = $('.b-stop'), bAuto = $('.b-auto'), bMan = $('.b-man'), bDemo = $('.b-demo'), bPause = $('.b-pause'), bAck = $('.b-ack');
    var slider = $('.hmi-slider'), sLabel = $('.hmi-slabel'), sOut = $('.hmi-sout'), msg = $('.hmi-msg');

    var f = {};
    root.querySelectorAll('[data-f]').forEach(function (e) { f[e.dataset.f] = e; });

    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function setMsg(t, alarm) {
        if (msg.textContent !== t) msg.textContent = t;
        msg.classList.toggle('is-alarm', !!alarm);
    }
    function readColors() {
        var c = getComputedStyle(root);
        ['pv', 'sv', 'grid', 'alarm', 'text', 'line'].forEach(function (k) { col[k] = c.getPropertyValue('--h-' + k).trim(); });
    }
    function step(dt) {
        if (s.auto) {
            var e = s.sv - s.lv, i = s.it + KP * e * dt / TI;
            s.mv = clamp(KP * e + i, 0, 100);
            if (KP * e + i === s.mv) s.it = i;
        }
        if (s.hh) s.mv = 0;
        s.pos += clamp(s.mv - s.pos, -40 * dt, 40 * dt);
        s.q += clamp((s.run ? 1 : 0) - s.q, -1.2 * dt, 1.2 * dt);
        if (!s.sim) s.lv = clamp(s.lv + (0.08 * s.pos - 4 * s.q) * dt, 0, 100);
        /* 液面低低：警報は 5 %で発生、7 %で復帰。P-101 は LL 警報の発生中に停止し、起動許可は 12 %超で判定する */
        var wasLL = s.ll; s.ll = s.ll ? s.lv < LL_OFF : s.lv <= LL;
        if (s.ll && !wasLL) s.ack = false;
        s.il = s.ll;
        /* 液面 HH：95 %で LIC-101 を MAN、MV 0 %にして LV-101 を閉じる。90 %未満で解除し、復旧は運転員の操作による */
        var wasHH = s.hh; s.hh = s.hh ? s.lv >= HH_OFF : s.lv >= HH;
        if (s.hh && !wasHH) { s.ack = false; s.auto = false; s.mv = s.it = 0; }
        if (s.hh !== wasHH) syncControls();
        if (s.ll && s.run) { s.run = false; syncControls(); }
        if (s.lv > PERMIT) s.deny = false;
        var was = s.hi; s.hi = s.hi ? s.lv > HI_OFF : s.lv >= HI;
        if (s.hi && !was) s.ack = false;
        histT += dt;
        if (histT >= 0.25) { histT = 0; hist.push([s.lv, s.sv, s.auto]); if (hist.length > 240) hist.shift(); }
    }
    function draw() {
        var h = 146 * s.lv / 100;
        el.liq.setAttribute('y', 232 - h); el.liq.setAttribute('height', h);
        el.svmark.setAttribute('transform', 'translate(0 ' + (232 - 146 * s.sv / 100) + ')');
        el.svmark.style.opacity = s.auto ? 1 : 0;
        var al = s.hi || s.hh || s.ll;
        el.valve.classList.toggle('on', s.pos > 2);
        el.pump.classList.toggle('on', s.run);
        el.lvbox.classList.toggle('hi', al); el.lvbox.classList.toggle('blink', al && !s.ack);
        [el.liq, el.lvtxt].forEach(function (x) { x.classList.toggle('al', al); x.classList.toggle('unack', al && !s.ack); });
        el.lvtxt.textContent = s.lv.toFixed(1) + ' %';
        el.svtxt.textContent = s.sv.toFixed(1) + ' %';
        el.mvtxt.textContent = s.mv.toFixed(1) + ' %';
        el.qtxt.textContent = (12 * s.q).toFixed(1) + ' m³/h';
        el.pstate.textContent = s.run ? 'RUN' : 'STOP';
        el.vil.textContent = s.hh ? 'INTLK' : '';
        el.mode.textContent = s.auto ? 'AUT' : 'MAN';
        el.stat.textContent = s.ll ? 'LL' : s.hh ? 'HH' : s.hi ? 'HI' : 'NR';
        /* フェイスプレート */
        var y = function (v) { return 148 - 1.4 * v; };
        f.mode.textContent = s.auto ? 'AUT' : 'MAN';
        f.stat.textContent = el.stat.textContent; f.stat.classList.toggle('al', al);
        f.pv.textContent = s.lv.toFixed(1); f.sv.textContent = s.sv.toFixed(1); f.mv.textContent = s.mv.toFixed(1);
        f.pvrow.classList.toggle('al', al); f.pvrow.classList.toggle('unack', al && !s.ack);
        f.bar.setAttribute('y', y(s.lv)); f.bar.setAttribute('height', 1.4 * s.lv); f.bar.classList.toggle('al', al);
        f.svt.setAttribute('transform', 'translate(0 ' + y(s.sv) + ')'); f.mvt.setAttribute('transform', 'translate(0 ' + y(s.mv) + ')');
        f.ppv.textContent = s.run ? 'RUN' : 'STOP'; f.fi.textContent = (12 * s.q).toFixed(1);
        f.pstat.textContent = s.il ? 'INTLK' : 'NR'; f.pstat.classList.toggle('al', s.il);
        bAck.disabled = !(al && !s.ack);
        if (!s.auto) { if (document.activeElement !== slider) slider.value = s.mv; }
        sOut.textContent = Math.round(s.auto ? s.sv : s.mv) + ' %';
        if (s.ll) setMsg(T.mTrip, true);
        else if (s.hh) setMsg(T.mHH, true);
        else if (s.hi) setMsg(T.mHigh, true);
        else if (s.deny) setMsg(T.mDeny, false);
        else setMsg(T.mNone, false);
        trend(); showSeq();
    }
    function trend() {
        var w = cv.clientWidth, h = cv.clientHeight, r = Math.min(2, window.devicePixelRatio || 1);
        if (!w) return;
        if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
        cx.setTransform(r, 0, 0, r, 0, 0); cx.clearRect(0, 0, w, h);
        var y = function (v) { return h - 3 - (h - 6) * v / 100; }, x = function (i) { return w - (hist.length - 1 - i) * w / 239; };
        cx.lineWidth = 1; cx.strokeStyle = col.grid;
        [0, 50, 100].forEach(function (v) { cx.beginPath(); cx.moveTo(0, y(v)); cx.lineTo(w, y(v)); cx.stroke(); });
        cx.strokeStyle = s.hi ? col.alarm : col.line; cx.globalAlpha = 0.8; cx.setLineDash([3, 5]); cx.beginPath(); cx.moveTo(0, y(HI)); cx.lineTo(w, y(HI)); cx.stroke(); cx.globalAlpha = 1; cx.setLineDash([]);
        cx.strokeStyle = col.sv; cx.lineWidth = 1.5; cx.beginPath();
        hist.forEach(function (p, i) { if (p[2]) { if (i && hist[i - 1][2]) cx.lineTo(x(i), y(p[1])); else cx.moveTo(x(i), y(p[1])); } }); cx.stroke();
        cx.strokeStyle = col.pv; cx.lineWidth = 2.5; cx.lineJoin = 'round'; cx.beginPath();
        hist.forEach(function (p, i) { if (i) cx.lineTo(x(i), y(p[0])); else cx.moveTo(x(i), y(p[0])); }); cx.stroke();
    }
    function syncControls() {
        bStart.setAttribute('aria-pressed', String(s.run)); bStop.setAttribute('aria-pressed', String(!s.run));
        bAuto.setAttribute('aria-pressed', String(s.auto)); bMan.setAttribute('aria-pressed', String(!s.auto));
        slider.min = s.auto ? 20 : 0; slider.max = s.auto ? 80 : 100;
        slider.disabled = bAuto.disabled = s.hh;
        slider.value = s.auto ? s.sv : s.mv;
        sLabel.textContent = s.auto ? T.sSv : T.sMv;
    }
    function setAuto(a) {
        if (a && s.hh) return;
        s.sim = false;
        if (a && !s.auto) { s.sv = clamp(Math.round(s.sv), 20, 80); s.it = s.mv - KP * (s.sv - s.lv); }
        s.auto = a; syncControls(); draw();
    }
    /* 起動・停止の要求。成立したルールは、読み取れるよう3秒間表示する */
    var held = null, timer = 0;
    function release() { held = null; walk = null; clearTimeout(timer); }
    /* フローチャートの「開始」：起動操作として、判定を上から順にたどり、最後に実行する */
    var walk = null;
    function startRule() { return s.ll ? 1 : s.lv > PERMIT ? 2 : 4; }
    function run() {
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { request(true); return; }
        release(); walk = { rule: startRule(), i: 0 }; showSeq(); timer = setTimeout(next, 450);
    }
    function next() {
        if (!walk) return;
        var r = startRule(), p = PATH[r];
        if (r !== walk.rule || walk.i + 1 >= p.length) { request(true); return; }
        walk.i++; showSeq(); timer = setTimeout(next, 450);
    }
    function request(on) {
        var permit = s.lv > PERMIT;
        release(); held = { sp: !on, st: on, ll: s.ll, permit: permit, rule: s.ll ? 1 : !on ? 3 : permit ? 2 : 4 };
        if (!on) s.run = s.deny = false;
        else if (permit) s.run = true;
        else if (!s.ll) s.deny = true;
        timer = setTimeout(function () { held = null; showSeq(); }, 3000);
        syncControls(); draw();
    }
    bStart.addEventListener('click', function () { request(true); });
    bStop.addEventListener('click', function () { request(false); });

    /* 解析資料の例：条件とルールの成立状態を示す */
    var docs = document.querySelector('.docs');
    var PATH = { 1: ['ll', 'r1'], 2: ['ll', 'sp', 'st', 'ok', 'r2'], 3: ['ll', 'sp', 'r3'], 4: ['ll', 'sp', 'st', 'ok', 'r4'] };
    function showSeq() {
        if (!docs) return;
        /* 要求したときと条件が変わったら、前に成立したルールは表示しない */
        if (held && (held.ll !== s.ll || held.permit !== s.lv > PERMIT)) release();
        var rule = walk ? 0 : s.ll ? 1 : held ? held.rule : 0;
        var c = [s.ll, s.lv > PERMIT, !!held && held.st, !!held && held.sp];
        docs.querySelectorAll('.seq tr').forEach(function (tr) {
            Array.prototype.forEach.call(tr.cells, function (d, k) { if (tr.cells.length > 1) d.classList.toggle('hit', rule > 0 && k === rule + 1); });
        });
        docs.querySelectorAll('.seq tbody:nth-of-type(1) tr:not(.grp)').forEach(function (tr, k) { tr.cells[1].classList.toggle('on', c[k]); });
        docs.querySelectorAll('[data-n]').forEach(function (g) { var i = walk ? PATH[walk.rule].slice(0, walk.i).indexOf(g.dataset.n) : rule > 0 ? PATH[rule].indexOf(g.dataset.n) : -1; g.classList.toggle('hit', i >= 0); });
        /* ロジックチャート：条件と論理演算の結果を、成立している間だけ色を付ける */
        var sp = !!held && held.sp, st = !!held && held.st, ok = s.lv > PERMIT, L = { ll: s.ll, sp: sp, st: st, ok: ok, nll: !s.ll, nsp: !sp, nok: !ok, run: s.run, c5: s.lv <= LL, c7: s.lv < LL_OFF,
            o3: s.ll || sp, o2: !s.ll && !sp && st && ok, o4: !s.ll && !sp && st && !ok };
        /* DC1：起動許可がないとき、SP_D は起動要求を受けるが OUT_D は出ない */
        L.n3 = L.o4 && !s.run;
        var W = { spd: s.run || L.n3 ? 'START' : 'STOP', pvd: s.run ? 'RUNNING' : 'STOPPED' };
        docs.querySelectorAll('[data-l]').forEach(function (g) { g.classList.toggle('on', L[g.dataset.l]); });
        docs.querySelectorAll('[data-v]').forEach(function (t) { var k = t.dataset.v; t.textContent = W[k] || (L[k] ? '1' : '0'); });
        docs.querySelector('[data-go]').classList.toggle('hit', !!walk || (!!held && held.st));
        docs.querySelector('[data-o="run"]').textContent = s.run ? 'RUN' : 'STOP';
        docs.querySelector('[data-o="rule"]').textContent = rule ? '0' + rule : docs.dataset.none;
        docs.querySelectorAll('[data-lv]').forEach(function (b) { b.setAttribute('aria-pressed', String(s.sim ? +b.dataset.lv === s.lv : +b.dataset.lv === 60 && Math.abs(s.lv - 60) < 1)); });
    }
    if (docs) {
        var go = docs.querySelector('[data-go]');
        go.addEventListener('click', run);
        go.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(); } });
        docs.querySelectorAll('[data-pb]').forEach(function (b) { b.addEventListener('click', function () { request(b.dataset.pb === '1'); }); });
        docs.querySelectorAll('[data-lv]').forEach(function (b) {
            b.addEventListener('click', function () {
                release(); s.deny = s.hh = false; s.lv = +b.dataset.lv; s.paused = false; bPause.textContent = T.pause;
                if (s.lv === 60) { s.sv = 60; s.auto = true; s.mv = s.pos = s.it = s.run ? 50 : 0; s.sim = false; } else s.sim = true;
                step(0); syncControls(); draw();
            });
        });
    }
    /* 画面の計器・ポンプを選ぶと、そのフェイスプレートを開く */
    function openFp(k) {
        root.querySelectorAll('.fp').forEach(function (p) { p.hidden = p.dataset.fp !== k; });
        root.querySelectorAll('.fp-tabs button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.open === k)); });
    }
    root.querySelectorAll('[data-open]').forEach(function (b) { b.addEventListener('click', function () { openFp(b.dataset.open); }); });
    bAck.addEventListener('click', function () { s.ack = true; draw(); });
    bAuto.addEventListener('click', function () { setAuto(true); });
    bMan.addEventListener('click', function () { setAuto(false); });
    slider.addEventListener('input', function () { s.sim = false; if (s.auto) s.sv = +slider.value; else { s.mv = +slider.value; } sOut.textContent = slider.value + ' %'; });
    bDemo.addEventListener('click', function () { reset(); setAuto(false); s.mv = 100; syncControls(); draw(); });
    bPause.addEventListener('click', function () { s.paused = !s.paused; bPause.textContent = s.paused ? T.resume : T.pause; draw(); });
    function reset() { release(); s.run = true; s.ll = s.il = s.deny = s.sim = false; s.auto = true; s.sv = 60; s.lv = 60; s.mv = s.pos = s.it = 50; s.q = 1; s.hi = s.hh = false; s.ack = true; s.paused = false; bPause.textContent = T.pause; hist.length = 0; seed(); syncControls(); draw(); }
    $('.b-reset').addEventListener('click', reset);
    root.querySelectorAll('.hmi-theme button').forEach(function (b) {
        b.addEventListener('click', function () {
            root.dataset.theme = b.dataset.set;
            root.querySelectorAll('.hmi-theme button').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
            readColors(); draw();
        });
    });
    function seed() { for (var i = 0; i < 240; i++) hist.push([60, 60, true]); }

    var seen = true, last = 0, vis = {};
    if (window.IntersectionObserver) {
        var io = new IntersectionObserver(function (es) { es.forEach(function (e) { vis[e.target === root ? 'a' : 'b'] = e.isIntersecting; }); seen = !!(vis.a || vis.b); });
        io.observe(root); if (docs) io.observe(docs);
    }
    function loop(t) {
        var dt = Math.min(0.1, (t - last) / 1000 || 0); last = t;
        if (seen && !s.paused) step(dt);
        /* DCS画面と同じく、表示は1秒ごとに更新する */
        if (seen && t - drawT >= 1000) { drawT = t; draw(); }
        requestAnimationFrame(loop);
    }
    window.addEventListener('resize', draw);
    seed(); readColors(); syncControls(); draw();
    requestAnimationFrame(loop);
    root.hmiState = s;
})();
