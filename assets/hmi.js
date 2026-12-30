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
    var s = { lv: 60, sv: 60, mv: 50, pos: 50, q: 1, run: true, auto: true, it: 50, uh: '', ul: '', hi: false, hh: false, ll: false, il: false, deny: false, sim: false, ack: true, paused: false,
        /* カスケード：cas=構成 fm=FIC-101のモード fsv/fpv/fmv=流量のSV・PVと弁の指令（%） p=元圧（1=通常） */
        cas: false, fm: 'CAS', fsv: 50, fpv: 50, fmv: 50, fit: 50, p: 1 };
    var FKP = 0.5, FTI = 0.6, FMAX = 24;
    var HH = 95, HH_OFF = 90, HI = 85, HI_OFF = 83, LL = 5, LL_OFF = 7, PERMIT = 12, KP = 2.5, TI = 12;
    var hist = [], histT = 0, drawT = 0;
    var cv = $('.hmi-trend'), cx = cv.getContext('2d'), col = {};

    var el = {};
    ['liq', 'svmark', 'valve', 'pump', 'lvbox', 'lvtxt', 'svtxt', 'mvtxt', 'qtxt', 'pstate', 'vil', 'mode', 'stat', 'cmode', 'cpv', 'csv', 'cmv'].forEach(function (k) { el[k] = $('[data-k="' + k + '"]'); });
    var bStart = $('.b-start'), bStop = $('.b-stop'), bAuto = $('.b-auto'), bMan = $('.b-man'), bDemo = $('.b-demo'), bPause = $('.b-pause'), bAck = $('.b-ack');
    var bDist = $('.b-dist'), cSlider = $('.c-slider');
    var slider = $('.l-slider'), sLabel = $('.hmi-slabel'), sOut = $('.hmi-sout'), msg = $('.hmi-msg'), rs = $('.hmi-rs'), tl = $('.hmi-tl'), tPv = tl.querySelector('[data-t=pv]'), tSv = tl.querySelector('[data-t=sv]'), tSim = tl.querySelector('.smu');

    var f = {};
    root.querySelectorAll('[data-f]').forEach(function (e) { f[e.dataset.f] = e; });

    /* 操作の履歴（操作例の判定に使う） */
    var ev = { ack: 0, al: [], trip: 0, start: 0, demo: 0, m0: 0, m1: 0, pane: '', rule: 0 };
    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function setMsg(t, alarm) {
        if (msg.textContent !== t) msg.textContent = t;
        msg.classList.toggle('is-alarm', !!alarm);
    }
    function readColors() {
        var c = getComputedStyle(root);
        ['pv', 'sv', 'grid', 'alarm', 'text', 'line'].forEach(function (k) { col[k] = c.getPropertyValue('--h-' + k).trim(); });
    }
    /* 未確認の警報は、液面上側（uh：HI / HH）と下側（ul：LL）に分けて覚える。HH が未確認の間に HI が出ても、HH を消さない */
    function raise(k) {
        if (s.ack) { s.uh = ''; s.ul = ''; }
        if (k === 'LL') s.ul = k; else if (s.uh !== 'HH') s.uh = k;
        s.ack = false;
    }
    function step(dt) {
        var iman = s.cas && s.fm !== 'CAS';
        if (iman) {
            /* FIC-101 が CAS でない間、LIC-101 は IMAN。MV を FIC-101 の SV に合わせる */
            s.mv = s.fsv; s.it = s.mv - KP * (s.sv - s.lv);
        } else if (s.auto) {
            var e = s.sv - s.lv, i = s.it + KP * e * dt / TI;
            s.mv = clamp(KP * e + i, 0, 100);
            if (KP * e + i === s.mv) s.it = i;
        }
        if (s.hh) { if (s.cas) s.fmv = 0; else s.mv = 0; }
        if (s.cas) {
            if (s.fm === 'CAS') s.fsv = s.mv;
            if (s.fm === 'MAN') { s.fsv = s.fpv; s.fit = s.fmv; }
            else { var fe = s.fsv - s.fpv, fi = s.fit + FKP * fe * dt / FTI; s.fmv = clamp(FKP * fe + fi, 0, 100); if (FKP * fe + fi === s.fmv) s.fit = fi; }
        } else s.fmv = s.mv;
        s.pos += clamp(s.fmv - s.pos, -40 * dt, 40 * dt);
        s.fpv = s.pos * s.p;
        if (dist && !(s.sv === 60 && s.auto && s.run && s.p < 1 && !s.hh && !s.ll && !s.sim && (!s.cas || s.fm === 'CAS'))) { dist = null; note(T.nDist); }
        if (dist) { dist.t += dt; dist.max = Math.max(dist.max, Math.abs(s.sv - s.lv)); if (dist.t >= 20) { res[dist.k] = dist.max; ev['m' + dist.k]++; dist = null; showRes(); } }
        s.q += clamp((s.run ? 1 : 0) - s.q, -1.2 * dt, 1.2 * dt);
        if (!s.sim) s.lv = clamp(s.lv + (0.08 * s.fpv - 4 * s.q) * dt, 0, 100);
        /* 液面低低：警報は 5 %で発生、7 %で復帰。P-101 は LL 警報の発生中に停止し、起動許可は 12 %超で判定する */
        var wasLL = s.ll; s.ll = s.ll ? s.lv < LL_OFF : s.lv <= LL;
        if (s.ll && !wasLL) raise('LL');
        s.il = s.ll;
        /* 液面 HH：95 %で LIC-101 を MAN、MV 0 %にして LV-101 を閉じる。90 %未満で解除し、復旧は運転員の操作による */
        var wasHH = s.hh; s.hh = s.hh ? s.lv >= HH_OFF : s.lv >= HH;
        if (s.hh && !wasHH) { raise('HH'); if (s.cas) { s.fm = 'MAN'; s.fmv = 0; } else { s.auto = false; s.mv = s.it = 0; } }
        if (s.hh !== wasHH) syncControls();
        if (s.ll && s.run) { s.run = false; ev.trip++; syncControls(); }
        if (s.lv > PERMIT) s.deny = false;
        var was = s.hi; s.hi = s.hi ? s.lv > HI_OFF : s.lv >= HI;
        if (s.hi && !was) raise(s.hh ? 'HH' : 'HI');
        /* 警報が出たら、次の表示更新を待たずに「警報確認」を押せるようにする */
        if (!s.ack && bAck.disabled) drawT = -1e4;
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
        var md = s.cas && s.fm !== 'CAS' ? 'IMAN' : s.auto ? 'AUT' : 'MAN', q3 = function (v) { return (v * FMAX / 100).toFixed(1); };
        el.mode.textContent = md;
        el.cmode.textContent = f.cmode.textContent = s.fm; f.cpv.textContent = q3(s.fpv); f.csv.textContent = q3(s.fsv); f.cmv.textContent = s.fmv.toFixed(1);
        el.cpv.textContent = q3(s.fpv) + ' m³/h'; el.csv.textContent = q3(s.fsv) + ' m³/h'; el.cmv.textContent = s.fmv.toFixed(1) + ' %';
        el.stat.textContent = s.ll ? 'LL' : s.hh ? 'HH' : s.hi ? 'HI' : 'NR';
        /* フェイスプレート */
        var y = function (v) { return 148 - 1.4 * v; };
        f.mode.textContent = md;
        f.cbar.setAttribute('y', y(s.fpv)); f.cbar.setAttribute('height', 1.4 * s.fpv);
        f.csvt.setAttribute('transform', 'translate(0 ' + y(s.fsv) + ')'); f.cmvt.setAttribute('transform', 'translate(0 ' + y(s.fmv) + ')');
        if (document.activeElement !== cSlider) cSlider.value = s.fm === 'MAN' ? s.fmv : s.fsv;
        cOut();
        f.stat.textContent = el.stat.textContent; f.stat.classList.toggle('al', al);
        f.pv.textContent = s.lv.toFixed(1); f.sv.textContent = s.sv.toFixed(1); f.mv.textContent = s.mv.toFixed(1);
        f.pvrow.classList.toggle('al', al); f.pvrow.classList.toggle('unack', al && !s.ack);
        f.bar.setAttribute('y', y(s.lv)); f.bar.setAttribute('height', 1.4 * s.lv); f.bar.classList.toggle('al', al);
        f.svt.setAttribute('transform', 'translate(0 ' + y(s.sv) + ')'); f.mvt.setAttribute('transform', 'translate(0 ' + y(s.mv) + ')');
        f.ppv.textContent = s.run ? 'RUN' : 'STOP'; f.fi.textContent = (12 * s.q).toFixed(1);
        f.pstat.textContent = s.il ? 'INTLK' : 'NR'; f.pstat.classList.toggle('al', s.il);
        bAck.disabled = s.ack;
        if (!s.auto) { if (document.activeElement !== slider) slider.value = s.mv; }
        sOut.textContent = Math.round(s.auto ? s.sv : s.mv) + ' %';
        if (s.ll) setMsg(T.mTrip, true);
        else if (s.hh) setMsg(T.mHH, true);
        else if (s.hi) setMsg(T.mHigh, true);
        /* 復帰したがまだ確認していない警報。発生中の警報があるときは、その下の行に分けて出す */
        var old = s.ack ? [] : [[s.uh, s.uh === 'HH' ? s.hh : s.hi], [s.ul, s.ll]].filter(function (u) { return u[0] && !u[1]; }).map(function (u) { return ['LIC-101', u[0], T.ret].join(document.documentElement.lang === 'en' ? '  ' : '　'); });
        if (!al) setMsg(old.shift() || T.mNone, false);
        old = old.join('　');
        /* 操作結果は警報と分けて出す。未確認の警報を隠さない */
        if (rs.dataset.k !== old + s.deny) {
            rs.dataset.k = old + s.deny; rs.textContent = ''; want = true;
            if (old) { var ro = document.createElement('span'); ro.textContent = old; rs.appendChild(ro); }
            if (s.deny) { var rb = document.createElement('b'); rb.textContent = T.rsl; rs.appendChild(rb); rs.appendChild(document.createTextNode(T.mDeny)); }
        }
        tPv.textContent = s.lv.toFixed(1) + ' %'; tSv.textContent = s.sv.toFixed(1) + ' %';
        if (tl.classList.toggle('sm', s.sim) !== !!tSim.firstChild) tSim.textContent = s.sim ? T.sim : '';
        trend(); showSeq();
    }
    function trend() {
        var w = cv.clientWidth, h = cv.clientHeight, r = Math.min(2, window.devicePixelRatio || 1);
        if (!w) return;
        if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
        cx.setTransform(r, 0, 0, r, 0, 0); cx.clearRect(0, 0, w, h);
        /* 左に目盛り（0・50・100 %）。高さが足りないときは 50 を省く */
        var g = 30, m = 7, y = function (v) { return h - m - (h - 2 * m) * v / 100; }, x = function (i) { return w - (hist.length - 1 - i) * (w - g) / 239; };
        cx.fillStyle = col.text; cx.font = '12px ' + getComputedStyle(root).fontFamily; cx.textAlign = 'right'; cx.textBaseline = 'middle';
        (h < 44 ? [0, 100] : [0, 50, 100]).forEach(function (v) { cx.fillText(v, g - 6, y(v) + 0.5); });
        cx.lineWidth = 1; cx.strokeStyle = col.grid;
        [0, 50, 100].forEach(function (v) { cx.beginPath(); cx.moveTo(g, y(v)); cx.lineTo(w, y(v)); cx.stroke(); });
        cx.strokeStyle = s.hi ? col.alarm : col.line; cx.globalAlpha = 0.8; cx.setLineDash([3, 5]); cx.beginPath(); cx.moveTo(g, y(HI)); cx.lineTo(w, y(HI)); cx.stroke(); cx.globalAlpha = 1; cx.setLineDash([]);
        cx.strokeStyle = col.sv; cx.lineWidth = 1.5; cx.beginPath();
        hist.forEach(function (p, i) { if (p[2]) { if (i && hist[i - 1][2]) cx.lineTo(x(i), y(p[1])); else cx.moveTo(x(i), y(p[1])); } }); cx.stroke();
        cx.strokeStyle = col.pv; cx.lineWidth = 2.5; cx.lineJoin = 'round'; cx.beginPath();
        hist.forEach(function (p, i) { if (i) cx.lineTo(x(i), y(p[0])); else cx.moveTo(x(i), y(p[0])); }); cx.stroke();
    }
    function syncControls() {
        bStart.setAttribute('aria-pressed', String(s.run)); bStop.setAttribute('aria-pressed', String(!s.run));
        bAuto.setAttribute('aria-pressed', String(s.auto)); bMan.setAttribute('aria-pressed', String(!s.auto));
        slider.min = s.auto ? 20 : 0; slider.max = s.auto ? 80 : 100;
        bAuto.disabled = s.hh && !s.cas;
        slider.disabled = bAuto.disabled || (s.cas && s.fm !== 'CAS' && !s.auto);
        root.querySelectorAll('[data-cm]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.cm === s.fm)); b.disabled = s.hh; });
        var k = busy() ? op.k : -1;
        root.querySelectorAll('.hmi-cas button').forEach(function (b) { b.setAttribute('aria-pressed', String((b.dataset.cas === '1') === s.cas)); b.disabled = (k >= 0 && k !== 5) || s.hh; });
        bDemo.disabled = k >= 0 && (k !== 2 || op.i > 0); bDist.disabled = k >= 0 && k !== 5;
        document.querySelectorAll('[data-lv]').forEach(function (b) { b.disabled = k >= 0 && k !== 4; });
        root.dataset.cas = s.cas ? '1' : '0';
        cSlider.disabled = s.fm === 'CAS' || s.hh; cSlider.value = s.fm === 'MAN' ? s.fmv : s.fsv; cOut();
        root.querySelector('.c-label').textContent = s.fm === 'MAN' ? T.cMv : T.cSv;
        bDist.textContent = s.p < 1 ? T.dist2 : T.dist;
        slider.value = s.auto ? s.sv : s.mv;
        sLabel.textContent = s.auto ? T.sSv : T.sMv;
    }
    function setAuto(a) {
        if (a && s.hh && !s.cas) return;
        s.sim = false;
        if (a && !s.auto) { s.sv = clamp(Math.round(s.sv), 20, 80); s.it = s.mv - KP * (s.sv - s.lv); }
        s.auto = a; syncControls(); draw();
    }
    /* カスケード：FIC-101 のモード切替、制御構成の切替、元圧の変動 */
    function cOut() { root.querySelector('.c-out').textContent = s.fm === 'MAN' ? Math.round(s.fmv) + ' %' : (s.fsv * FMAX / 100).toFixed(1) + ' m³/h'; }
    function setFm(m) { if (s.hh) return; s.sim = false; if (s.fm === 'MAN') s.fit = s.fmv - FKP * (s.fsv - s.fpv); s.fm = m; syncControls(); draw(); }
    root.querySelectorAll('[data-cm]').forEach(function (b) { b.addEventListener('click', function () { setFm(b.dataset.cm); }); });
    cSlider.addEventListener('input', function () { s.sim = false; if (s.fm === 'MAN') s.fmv = +cSlider.value; else s.fsv = +cSlider.value; cOut(); });
    /* 構成を切り替えても、液面・ポンプ・警報はそのまま引き継ぐ。弁が急に動かないよう出力も引き継ぐ。
       操作例「カスケード」の比較中だけは、同じ条件にそろえるため初期値に戻す */
    function setCas(c) {
        if (c === s.cas) return;
        s.cas = c;
        if (busy()) reset();
        else {
            dist = null; s.fm = 'CAS';
            if (c) { s.mv = s.fsv = s.fpv; s.fmv = s.fit = s.pos; } else s.mv = s.fmv;
            s.it = s.mv - KP * (s.sv - s.lv);
            syncControls(); draw();
        }
        if (!c) openFp('l');
    }
    root.querySelectorAll('.hmi-cas button').forEach(function (b) { b.addEventListener('click', function () { setCas(b.dataset.cas === '1'); }); });
    /* 元圧低下から20秒間の液面の最大偏差を、制御構成ごとに記録する */
    var dist = null, res = [null, null], resBox = document.querySelector('.ops-res');
    function showRes() {
        resBox.hidden = res[0] === null && res[1] === null;
        resBox.textContent = T.res + '　' + [0, 1].filter(function (k) { return res[k] !== null; }).map(function (k) { return T.rs[k] + ' ' + res[k].toFixed(1) + '\u00a0%'; }).join(' ／ ');
    }
    bDist.addEventListener('click', function () {
        var ok = s.p === 1 && s.sv === 60 && s.auto && s.run && (!s.cas || s.fm === 'CAS') && Math.abs(s.lv - 60) < 0.1 && Math.abs(s.fpv - 50) < 0.5;
        if (busy() && s.p === 1 && !ok) { note(T.nSet); return; }
        s.sim = false; s.p = s.p < 1 ? 1 : 0.6;
        if (ok) { dist = { t: 0, max: 0, k: s.cas ? 1 : 0 }; note(''); }
        syncControls(); draw();
    });
    /* 起動・停止の要求。成立したルールは、読み取れるよう3秒間表示する */
    var held = null, timer = 0;
    function release() { held = null; walk = null; clearTimeout(timer); }
    /* フローチャートの「開始」：起動操作として、判定を上から順にたどり、最後に実行する */
    var walk = null;
    /* 5 は「起動許可なし・運転中」。起動要求PBのリセットだけを行う */
    function startRule() { return s.ll ? 1 : s.lv > PERMIT ? 2 : s.run ? 5 : 4; }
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
        release(); held = { sp: !on, st: on, ll: s.ll, permit: permit, rule: s.ll ? 1 : !on ? 3 : startRule() };
        if (on) { ev.start++; ev.rule = held.rule; ev.pane = ''; document.querySelectorAll('.doc').forEach(function (d) { if (!d.hidden) ev.pane = d.dataset.pane; }); }
        if (!on) s.run = s.deny = false;
        else if (permit) s.run = true;
        else if (!s.ll && !s.run) s.deny = true;
        timer = setTimeout(function () { if (op && !busy()) return; held = null; showSeq(); }, 3000);
        syncControls(); draw();
    }
    bStart.addEventListener('click', function () { request(true); });
    bStop.addEventListener('click', function () { request(false); });

    /* 解析資料の例：条件とルールの成立状態を示す */
    var docs = document.querySelector('.docs');
    var PATH = { 1: ['ll', 'r1'], 2: ['ll', 'sp', 'st', 'ok', 'r2'], 3: ['ll', 'sp', 'r3'], 4: ['ll', 'sp', 'st', 'ok', 'pst', 'r4'], 5: ['ll', 'sp', 'st', 'ok', 'pst'] };
    function showSeq() {
        if (!docs) return;
        /* 要求したときと条件が変わったら、前に成立したルールは表示しない */
        if (held && (held.ll !== s.ll || held.permit !== s.lv > PERMIT)) release();
        var rule = walk ? 0 : s.ll ? 1 : held ? held.rule : 0;
        var c = [s.ll, s.lv > PERMIT, !!held && held.st, !!held && held.sp, !s.run];
        docs.querySelectorAll('.seq tr').forEach(function (tr) {
            Array.prototype.forEach.call(tr.cells, function (d, k) { if (tr.cells.length > 1) d.classList.toggle('hit', rule > 0 && k === rule + 1); });
        });
        docs.querySelectorAll('.seq tbody:nth-of-type(1) tr:not(.grp)').forEach(function (tr, k) { tr.cells[1].classList.toggle('on', c[k]); });
        docs.querySelectorAll('[data-n]').forEach(function (g) { var i = walk ? PATH[walk.rule].slice(0, walk.i).indexOf(g.dataset.n) : rule > 0 ? PATH[rule].indexOf(g.dataset.n) : -1; g.classList.toggle('hit', i >= 0); });
        /* ロジックチャート：条件と論理演算の結果を、成立している間だけ色を付ける */
        var sp = !!held && held.sp, st = !!held && held.st, ok = s.lv > PERMIT, L = { ll: s.ll, sp: sp, st: st, ok: ok, nll: !s.ll, nsp: !sp, nok: !ok, run: s.run, stp: !s.run, c5: s.lv <= LL, c7: s.lv < LL_OFF,
            o3: s.ll || sp, o2: !s.ll && !sp && st && ok, o4: !s.ll && !sp && st && !ok && !s.run };
        /* DC1：起動許可がないとき、SP_D は起動要求を受けるが OUT_D は出ない */
        L.n3 = L.o4;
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
                if (s.lv === 60) { s.sv = 60; s.auto = true; s.mv = s.pos = s.it = s.run ? 50 : 0; s.p = 1; dist = null; syncF(); s.sim = false; } else s.sim = true;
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
    bAck.addEventListener('click', function () { s.ack = true; ev.ack++; ev.al = [s.uh, s.ul]; draw(); });
    bAuto.addEventListener('click', function () { setAuto(true); });
    bMan.addEventListener('click', function () { setAuto(false); });
    slider.addEventListener('input', function () { s.sim = false; if (s.auto) s.sv = +slider.value; else { s.mv = +slider.value; } sOut.textContent = slider.value + ' %'; });
    bDemo.addEventListener('click', function () { ev.demo++; reset(); setAuto(false); s.mv = 100; syncControls(); draw(); });
    bPause.addEventListener('click', function () { s.paused = !s.paused; bPause.textContent = s.paused ? T.resume : T.pause; draw(); });
    function syncF() { s.fm = 'CAS'; s.fsv = s.fmv = s.fit = s.fpv = s.mv; }
    function reset() { release(); s.run = true; s.ll = s.il = s.deny = s.sim = false; s.auto = true; s.sv = 60; s.lv = 60; s.mv = s.pos = s.it = 50; s.p = 1; dist = null; syncF(); s.q = 1; s.hi = s.hh = false; s.ack = true; s.paused = false; bPause.textContent = T.pause; hist.length = 0; seed(); syncControls(); draw(); }
    $('.b-reset').addEventListener('click', function () { res = [null, null]; showRes(); if (op) begin(op.k); else reset(); });
    root.querySelectorAll('.hmi-theme button').forEach(function (b) {
        b.addEventListener('click', function () {
            root.dataset.theme = b.dataset.set;
            root.querySelectorAll('.hmi-theme button').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
            readColors(); draw();
        });
    });
    /* 操作例：手順の達成を判定して順に進める。at は手順に入ったときの操作履歴と値。
       CHECK=達成条件  HOLD=保つべき条件（外れたら手順1から判定し直す）
       BAD=やり直しになる操作。後の手順の操作を先に行った場合も含む */
    var near = function (v, t, w) { return Math.abs(v - t) <= w; }, m3h = function (v) { return Math.round(v * FMAX / 10) / 10; };
    var acked = function (al) { return function (a) { return ev.ack > a.ack && ev.al.indexOf(al) >= 0; }; }, isAut = function () { return s.auto; };
    var sv70 = function () { return s.auto && near(s.sv, 70, 2); }, man = function () { return !s.auto; }, mv60 = function () { return !s.auto && near(s.mv, 60, 3); }, mv0 = function () { return !s.auto && s.mv < 1; };
    var deny = function (pane) { return function (a) { return ev.start > a.start && ev.rule === 4 && (!pane || ev.pane === pane); }; };
    var CHECK = [
        [sv70, function (a, dt) { a.h = near(s.lv, s.sv, 1) ? (a.h || 0) + dt : 0; return a.h > 4; }],
        [man, mv60, function (a) { return s.lv >= a.lv + 5; }, isAut],
        [function (a) { return ev.demo > a.demo; }, function () { return s.hh && s.mv === 0; }, acked('HH'), function () { return !s.hh; }, isAut],
        [mv0, function (a) { return ev.trip > a.trip; }, acked('LL'), isAut, function () { return s.run; }],
        [function () { return s.sim && s.ll && !s.run; }, function () { return s.sim && s.lv === 10; }, deny(), deny('b'), deny('l')],
        [function (a) { return ev.m0 > a.m0; }, function () { return s.cas; }, function (a) { return ev.m1 > a.m1; }],
        [function () { op.v = m3h(s.fsv); return s.fm === 'AUT'; }, function () { return Math.abs(m3h(s.fsv) - op.v) > 0.95 && near(s.mv, s.fsv, 0.1); }, function () { return s.fm === 'CAS'; }]
    ];
    var HOLD = [[null, sv70], [null, man, mv60], [], [null, mv0, null, null, isAut], [], [null, null, function () { return s.cas; }], [null, function () { return s.fm === 'AUT'; }]];
    var stopped = function () { return !s.run; };
    var BAD = [stopped, function () { return !s.run || s.hh; },
        function () { return s.ll ? 'LL' : !s.run || (op.i > 0 && op.i < 4 && s.auto) || (op.i === 2 && s.uh !== 'HH'); },
        function (a) { return op.i < 2 ? !s.run && ev.trip === a.trip : op.i < 4 && (s.run || (op.i === 2 && (s.auto || !s.ul))); },
         function () { return op.i > 0 && s.run; }, null, function () { return s.hh || s.ll; }];
    var op = null, now = document.querySelector('.ops-now'), opsB = document.querySelector('.ops-b'), opsT = document.querySelector('.ops-t'), li = function (t, c) { var e = document.createElement('li'); if (c !== undefined) { var i = document.createElement('i'); i.textContent = c; e.appendChild(i); } e.appendChild(document.createTextNode(t)); return e; };
    function busy() { return !!op && op.i < CHECK[op.k].length; }
    function note(t) { now.querySelector('.ops-note').textContent = t; }
    function mark() { return { ack: ev.ack, trip: ev.trip, start: ev.start, demo: ev.demo, m0: ev.m0, m1: ev.m1, lv: s.lv }; }
    opsT.addEventListener('click', function () { var o = opsB.hidden; opsB.hidden = !o; opsT.setAttribute('aria-expanded', String(o)); });
    T.ops.forEach(function (o, k) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = o[0]; b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', function () { res = [null, null]; showRes(); begin(k); aim(true); }); opsB.appendChild(b);
    });
    now.querySelector('.ops-x').addEventListener('click', function () { op = null; note(''); s.sim = false; showOp(); release(); draw(); });
    function begin(k, t) { op = null; s.cas = k === 6; reset(); openFp(k === 6 ? 'c' : 'l'); op = { k: k, i: 0, at: mark() }; note(t || ''); showOp(); }
    function showOp() {
        Array.prototype.forEach.call(opsB.children, function (b, k) { b.setAttribute('aria-pressed', String(!!op && op.k === k)); });
        syncControls();
        now.hidden = !op; lab.classList.toggle('done', !!op && !busy()); if (!op) return;
        var o = T.ops[op.k], n = o[1].length, end = op.i >= n, ol = now.querySelector('ol'), ul = now.querySelector('ul');
        now.classList.toggle('end', end); now.classList.toggle('dk', op.k === 4); want = true;
        now.querySelector('b').textContent = o[0] + '　' + (end ? T.fin : T.step + ' ' + (op.i + 1) + '/' + n);
        now.querySelector('.ops-aim').textContent = T.aim[op.k];
        ol.textContent = ''; o[1].forEach(function (t, i) { var e = li(t, i < op.i ? '✓' : i + 1); e.className = i < op.i ? 'ok' : i === op.i ? 'cur' : ''; ol.appendChild(e); });
        ul.textContent = ''; o[2].forEach(function (t) { ul.appendChild(li(t)); }); ul.hidden = !end;
    }
    /* 通常画面：今の手順で使うボタンや見る場所が、固定した見出しや手順の欄に隠れていたら、見える位置まで送る。
       スライダーを動かしている間は待つ */
    var FL = '[data-fp=l] .fp-c', FC = '[data-fp=c] .fp-c', AIM = [[FL, '[data-f=pv]', '[data-f=mv]'], [FL, FL, '[data-f=pv]', FL, '[data-f=mv]'], ['.b-demo', '[data-k=mvtxt]', '.hmi-al', '.hmi-al', FL, FL],
        [FL, '.hmi-msg', '.hmi-al', FL, '.fps', '[data-k=pstate]'], ['[data-lv="4"]', '[data-lv="10"]', '.sim [data-pb="1"]', '[data-doc=b]', '[data-doc=l]', '.ld [data-l=o4]'],
        ['.b-dist', '.hmi-cas', '.b-dist', '.hmi-trend'], [FC, FC, FC, '[data-k=mode]']];
    var want = false, down = false, head = document.querySelector('.site-header');
    addEventListener('pointerdown', function () { down = true; }, true);
    ['pointerup', 'pointercancel'].forEach(function (n) { addEventListener(n, function () { down = false; }, true); });
    /* 画面や資料を切り替えたあとは、次に押すボタンを目標にする */
    function target() {
        if (op.k === 3 && op.i === 4) return root.querySelector('.fp-p').hidden ? '.fp-tabs [data-open="p"]' : '.b-start';
        if (op.k === 4 && (op.i === 3 || op.i === 4) && !docs.querySelector('[data-pane="' + 'bl'[op.i - 3] + '"]').hidden) return '.sim [data-pb="1"]';
        return AIM[op.k][op.i];
    }
    function aim(first) {
        want = false;
        if (!op || (pop && pop.open)) return;
        var e = lab.querySelector(target()), top = head.getBoundingClientRect().bottom, n = now.getBoundingClientRect(), a = e.getBoundingClientRect(), d = 0, end = !busy();
        if (!first && a.top >= top && a.bottom <= innerHeight && (a.bottom <= n.top || a.top >= n.bottom)) return;
        if (op.k === 4) {
            /* 手順の欄は見出しのすぐ下に固定される。その下に模擬入力（完了後は M2）を置く。使うボタンが下にはみ出すときは、入るところまで送る */
            var lim = parseFloat(getComputedStyle(now).top) + n.height + 10;
            d = end ? (a.top + a.bottom) / 2 - (lim + innerHeight) / 2 : docs.querySelector('.sim').getBoundingClientRect().top - lim;
            if (!end && a.bottom - d > innerHeight - 12) d = a.bottom - innerHeight + 12;
        } else {
            var low = innerHeight - n.height - 12;
            if (first) d = root.getBoundingClientRect().top - top - 12;
            if (a.bottom - d > low) d = a.bottom - low;
            if (a.top - d < top + 12) d = a.top - top - 12;
        }
        if (Math.abs(d) > 1) window.scrollTo(window.scrollX, window.scrollY + d);
    }
    function watch(dt) {
        if (!busy()) return;
        var k = op.k, h = HOLD[k][op.i];
        var bad = BAD[k] && BAD[k](op.at);
        if (bad) { begin(k, bad === 'LL' ? T.nLL : T.nBad); return; }
        if (h && !h()) { op.i = k === 3 && op.i === 4 ? 3 : 0; op.at = mark(); showOp(); return; }
        if (CHECK[k][op.i](op.at, dt)) { op.i++; op.at = mark(); note(''); showOp(); }
    }
    /* ポップアップ：監視画面と解析資料をそのまま移して、左右に並べる。閉じると元の位置に戻す */
    var lab = document.querySelector('.lab'), bPop = root.querySelector('.b-pop'), popX = lab.querySelector('.pop-x'), popF = lab.querySelector('.pop-f'), pop = null, whole = false, fit0 = '', hold = document.createElement('div');
    lab.addEventListener('click', function (e) { if (op && e.target.closest('[data-doc], [data-open]')) want = true; });
    if (window.HTMLDialogElement && HTMLDialogElement.prototype.showModal) {
        pop = document.createElement('dialog'); pop.className = 'pop sec'; pop.setAttribute('aria-label', bPop.textContent);
        document.body.appendChild(pop); bPop.hidden = false;
        bPop.addEventListener('click', function () {
            hold.style.height = lab.offsetHeight + 'px'; lab.parentNode.insertBefore(hold, lab); pop.appendChild(lab);
            bPop.hidden = true; popX.hidden = false; opsT.disabled = true; document.documentElement.classList.add('pop-on');
            pop.showModal(); popX.focus(); draw(); follow();
        });
        popX.addEventListener('click', function () { pop.close(); });
        /* 開いたまま画面を狭めたら、操作の状態を保って通常の表示に戻す */
        matchMedia('(max-width: 1079px)').addEventListener('change', function (e) { if (e.matches && pop.open) pop.close(); });
        popF.addEventListener('click', function () { whole = !whole; popF.setAttribute('aria-pressed', String(whole)); popF.textContent = whole ? T.fit0 : T.fit; fit0 = ''; follow(); });
        pop.addEventListener('close', function () {
            hold.parentNode.replaceChild(lab, hold); document.documentElement.classList.remove('pop-on');
            fit(true); popF.hidden = true; bPop.hidden = false; popX.hidden = true; opsT.disabled = false; bPop.focus({ preventScroll: true }); draw();
        });
    }
    /* 資料の大きさ：枠に余裕があれば枠いっぱいまで広げる。入りきらないときは「全体を表示」で縮める。 */
    function fit(off) {
        var d = docs.querySelector('.doc:not([hidden])'), key = off ? '' : [d.dataset.pane, d.clientWidth, d.offsetHeight, whole].join();
        if (!off && key === fit0) return;
        fit0 = key; mark0 = '';
        docs.querySelectorAll('.doc svg, .doc table, .doc .cl').forEach(function (e) { e.style.width = e.style.maxWidth = e.style.zoom = ''; });
        if (off) return;
        var e = d.querySelector('svg, table, .cl'), svg = e.tagName === 'svg', h = d.querySelector('h4'), c = getComputedStyle(d), q = e.getBoundingClientRect();
        var room = d.clientHeight - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom) - (h && h.offsetHeight ? h.offsetHeight + 8 : 0) - 4, wide = d.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight);
        var k = Math.min(room / q.height, svg ? wide / q.width : 1), small = k < 0.98;
        popF.hidden = !small;
        if (svg && (k > 1 || (small && whole))) { e.style.maxWidth = 'none'; e.style.width = Math.floor(q.width * Math.min(k, 1.5)) + 'px'; }
        else if (!svg && small && whole) e.style.zoom = Math.floor(k * 100) / 100;
    }
    /* ポップアップでは、今の位置や結果が枠の中に入るように送る。
       LOOK＝成立ルールごとの確認対象。並びの先頭を優先し、全部が入るときはまとめて見せる */
    var mark0 = '', LOOK = { b: { 1: ['ll'], 2: ['run'], 3: ['run'], 4: ['run', 'n3'] }, l: { 1: ['ll'], 2: ['run'], 3: ['run'], 4: ['o4'] }, p: { 1: ['ll'], 2: ['o2'], 3: ['o3'], 4: ['o4'] } };
    function follow() {
        if (!pop || !pop.open) return;
        var d = docs.querySelector('.doc:not([hidden])'); if (!d) return;
        fit();
        var p = d.dataset.pane, r = walk ? 0 : s.ll ? 1 : held ? held.rule : op && op.k === 4 && !s.run ? 4 : 0, e = [];
        if (LOOK[p]) (LOOK[p][r] || []).forEach(function (n) { e.push(d.querySelector('[data-l="' + n + '"]' + (p === 'p' ? ' > rect:last-of-type' : ''))); });
        else { var h = d.querySelectorAll('.flow .hit, .cl-l.hit'); if (h.length) e = [h[h.length - 1]]; }
        var key = [p, r, d.clientHeight, h ? h.length : 0, h && e[0] ? e[0].dataset.n : ''].join();
        if (key === mark0) return;
        mark0 = key; if (!e.length) return;
        var b = d.getBoundingClientRect(), box = function (l) { var q = l.map(function (x) { return x.getBoundingClientRect(); }); return { top: Math.min.apply(0, q.map(function (x) { return x.top; })) - 32, bottom: Math.max.apply(0, q.map(function (x) { return x.bottom; })) + 32 }; }, a = box(e);
        if (a.bottom - a.top > d.clientHeight) a = box([e[0]]);
        if (a.bottom > b.bottom || a.top < b.top) d.scrollTop += (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2;
    }
    function seed() { for (var i = 0; i < 240; i++) hist.push([60, 60, true]); }

    var seen = true, last = 0, vis = {};
    if (window.IntersectionObserver) {
        var io = new IntersectionObserver(function (es) { es.forEach(function (e) { vis[e.target === root ? 'a' : 'b'] = e.isIntersecting; }); seen = !!(vis.a || vis.b); });
        io.observe(root); if (docs) io.observe(docs);
    }
    function loop(t) {
        var dt = Math.min(0.1, (t - last) / 1000 || 0); last = t;
        if (seen) { if (!s.paused) step(dt); watch(s.paused ? 0 : dt); }
        if (want && !down) aim();
        follow();
        /* DCS画面と同じく、表示は1秒ごとに更新する */
        if (seen && t - drawT >= 1000) { drawT = t; draw(); }
        requestAnimationFrame(loop);
    }
    window.addEventListener('resize', draw);
    seed(); readColors(); syncControls(); draw();
    requestAnimationFrame(loop);
    root.hmiState = s;
})();
