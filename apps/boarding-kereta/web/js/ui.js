/* Tampilan: kamera, penumpang di kanvas, panel upgrade dan boarding. */
(function () {
  'use strict';
  const BK = self.BK, ART = self.ART, SFX = self.SFX, C = ART.C;
  const $ = id => document.getElementById(id);
  const KEY = 'boarding-kereta';
  const STARTED = 'boarding-kereta-mulai';

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* penyimpanan tidak tersedia */ } },
  };
  let opts = Object.assign({ sound: true }, store.get(KEY + '-opsi'));
  let g = new BK.Game(store.get(KEY));
  let tab = 'stasiun', view = 'main', speed = 1, paused = true;
  let drag = null, floats = [], cam = null, dirtyWorld = true, trainCars = 0;
  SFX.setEnabled(opts.sound);

  const stage = $('stage'), canvas = $('people'), ctx = canvas.getContext('2d');
  let sw = 0, sh = 0, dpr = 1;
  function resize() {
    sw = stage.clientWidth; sh = stage.clientHeight; dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(sw * dpr); canvas.height = Math.round(sh * dpr);
  }
  new ResizeObserver(resize).observe(stage);
  resize();

  // --- kamera -------------------------------------------------------------------
  function camTarget() {
    if (view === 'board') {
      const x1 = [348, 410, 542][g.cars - 1], x0 = [22, 24, -2][g.cars - 1];
      const s = Math.min(sw / (x1 - x0), sh / 264);
      return { s, x: x0 - (sw / s - (x1 - x0)) / 2, y: 2 };
    }
    const s = Math.min(sw / BK.W, sh / 730);
    return { s, x: -(sw / s - BK.W) / 2, y: 4 - Math.max(0, sh / s - 728) / 2 };
  }
  function moveCam(dt) {
    const t = camTarget();
    if (!cam) cam = t;
    const k = 1 - Math.exp(-dt * 9);
    let changed = false;
    for (const a of ['s', 'x', 'y']) {
      const d = t[a] - cam[a];
      cam[a] = Math.abs(d) < 0.002 ? t[a] : cam[a] + d * k;
      changed = changed || d !== 0;
    }
    if (changed || !moveCam.done) {
      const m = `scale(${cam.s}) translate(${-cam.x}px, ${-cam.y}px)`;
      $('cam').style.transform = m; $('cam2').style.transform = m;
      moveCam.done = true;
    }
  }
  const toWorld = e => { const b = canvas.getBoundingClientRect(); return [(e.clientX - b.left) / cam.s + cam.x, (e.clientY - b.top) / cam.s + cam.y]; };

  // --- menggambar ------------------------------------------------------------------
  const SHIRT = ['#e4572e', '#2e86ab', '#f2b134', '#6a4c93', '#3fa866', '#d96c9f', '#4b5d67', '#1aa6a6'];
  const HEAD = ['#2b1d16', '#3a261b', '#1d1a1a', '#e9c9a4', '#6f93a8', '#f4f0e6'];
  const BAG = ['#8d5a34', '#30475e', '#b23a48'];

  function person(p, ox) {
    const L = p.look;
    let dir = p.dir;
    if (!p.moving) dir = p.state === 'kereta' || p.state === 'berangkat' ? Math.PI : -Math.PI / 2;
    const bob = p.moving ? Math.sin(p.walked * 0.45) * 0.9 : 0;
    ctx.save();
    ctx.translate(p.x + ox, p.y);
    ctx.fillStyle = 'rgba(31,47,58,.17)';
    ctx.beginPath(); ctx.ellipse(0, 2.4, 8, 5.4, 0, 0, 7); ctx.fill();
    ctx.rotate(dir + Math.PI / 2);
    if (L % 10 < 3 && p.state !== 'kereta' && p.state !== 'berangkat') {
      ctx.fillStyle = BAG[L % 3];
      ctx.beginPath(); ctx.roundRect(6.4, -3 + bob, 6, 8, 1.6); ctx.fill();
    }
    ctx.fillStyle = SHIRT[(L >> 1) % SHIRT.length];
    ctx.beginPath(); ctx.ellipse(0, 0, 7.6, 4.8, bob * 0.12, 0, 7); ctx.fill();
    ctx.fillStyle = HEAD[(L >> 4) % HEAD.length];
    ctx.beginPath(); ctx.arc(0, -0.6, 4.1, 0, 7); ctx.fill();
    ctx.restore();
  }
  function mood(p) {
    if (p.state !== 'lobi' && p.state !== 'cetak' && p.state !== 'periksa' && p.state !== 'pulang') return;
    if (p.wait < BK.PATIENCE[0]) return;
    const bad = p.wait >= BK.PATIENCE[1], x = p.x + 8, y = p.y - 8;
    ctx.fillStyle = bad ? C.red : C.yel;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill();
    ctx.strokeStyle = bad ? '#fff' : C.ink; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.arc(x, y + (bad ? 3.4 : 1.4), bad ? 2.2 : 1.8, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath(); ctx.arc(x - 1.8, y - 1, 0.8, 0, 7); ctx.arc(x + 1.8, y - 1, 0.8, 0, 7); ctx.fill();
  }
  function ring(x, y, f) {
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(31,47,58,.2)';
    ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.stroke();
    ctx.strokeStyle = C.or;
    ctx.beginPath(); ctx.arc(x, y, 11, -Math.PI / 2, -Math.PI / 2 + Math.min(1, f) * Math.PI * 2); ctx.stroke();
  }
  function pill(x, y, text, bg, fg, size) {
    ctx.font = `900 ${size}px Nunito`;
    const w = ctx.measureText(text).width + size * 1.4, h = size * 1.8;
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + size * 0.06);
    return w;
  }
  function jam(x, y, w, h, text) {
    ctx.strokeStyle = C.red; ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.stroke();
    pill(x + w / 2, y, text, C.red, '#fff', 13);
  }

  function draw(dt) {
    ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, -cam.x * cam.s * dpr, -cam.y * cam.s * dpr);
    ctx.clearRect(cam.x - 5, cam.y - 5, sw / cam.s + 10, sh / cam.s + 10);
    const inX = g.trainOffset(), outX = g.leavingOffset();
    for (const p of g.people) if (p.y > 130 || p.state === 'pulang') person(p, 0);
    for (const p of g.people) if (p.y <= 130) person(p, p.state === 'berangkat' ? outX || 0 : 0);

    // layanan yang sedang berjalan
    const serve = (q, k) => q.forEach(a => { const p = a[0]; if (p && p.busy > 0) ring(p.x, p.y, p.busy / g.svc(k)); });
    serve(g.cetak, 'cetak'); serve(g.periksa, 'periksa');
    g.lanes.forEach(p => p && p.busy > 0 && ring(p.x, p.y, p.busy / g.svc('gate')));
    g.doors.forEach(q => q[0] && q[0].busy > 0 && ring(q[0].x, q[0].y, q[0].busy / g.svc('naik')));
    g.people.forEach(mood);

    if (view === 'main') {
      const lc = g.queueLen('cetak'), lp = g.queueLen('periksa');
      if (lc >= 11 && lc >= lp) jam(28, 404, 144, 130, `Macet: ${lc} orang`);
      else if (lp >= 5 * g.count('periksa') - 1 && lp >= 4) jam(176, 404, 188, 130, `Macet: ${lp} orang antre`);
    }
    if (inX === 0) {
      for (let w = 0; w < g.cars; w++) {
        const n = g.aboard(w), full = n >= BK.CAR_SEATS;
        if (view === 'board' || g.cars > 1) pill(BK.GEO.carX(w) + 78, 15, `Gerbong ${w + 1}: ${n}/${BK.CAR_SEATS}`, full ? C.red : '#fff', full ? '#fff' : C.ink, view === 'board' ? 11 : 13);
        if (full) for (const d of [w * 2, w * 2 + 1]) if (g.doors[d].length > 1) { pill(BK.doorX(d) + (d % 2 ? -14 : 14), 188, 'Penuh, geser!', C.red, '#fff', 10); break; }
      }
    }
    if (drag && drag.moved) {
      const x0 = BK.doorX(drag.from);
      for (let d = 0; d < g.cars * 2; d++) {
        if (d === drag.from) continue;
        ctx.strokeStyle = d === drag.to ? C.or : 'rgba(255,255,255,.9)'; ctx.lineWidth = d === drag.to ? 5 : 3;
        ctx.beginPath(); ctx.roundRect(BK.doorX(d) - 19, 140, 38, 92, 9); ctx.stroke();
      }
      const [x, y] = drag.at;
      for (const [w, c] of [[11, '#fff'], [6, C.or]]) {
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0, 190); ctx.quadraticCurveTo((x0 + x) / 2, 250, x, y); ctx.stroke();
      }
      ctx.fillStyle = C.or; ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
    }
    floats = floats.filter(f => (f.t += dt) < f.d);
    for (const f of floats) {
      ctx.globalAlpha = Math.min(1, (f.d - f.t) * 2);
      pill(f.x, f.y - f.t * 14, f.text, f.bg || '#fff', f.fg || '#1f6b3d', f.s || 12);
      ctx.globalAlpha = 1;
    }
  }

  function drawTrains() {
    const inX = g.trainOffset(), outX = g.leavingOffset();
    if (trainCars !== g.cars) { trainCars = g.cars; $('train').innerHTML = ART.train(trainCars); }
    const a = $('train'), b = $('train-out');
    a.style.visibility = inX === null ? 'hidden' : 'visible';
    if (inX !== null) a.style.transform = `translateX(${inX}px)`;
    b.style.visibility = outX === null ? 'hidden' : 'visible';
    if (outX !== null) {
      if (b.dataset.n !== String(g.leavingCars)) { b.dataset.n = g.leavingCars; b.innerHTML = ART.train(g.leavingCars); }
      b.style.transform = `translateX(${outX}px)`;
    }
  }

  // --- panel ------------------------------------------------------------------------
  const set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
  const mmss = s => { s = Math.ceil(s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const dec = (x, n) => x.toFixed(n === undefined ? 1 : n).replace('.', ',');

  function effect(id) {
    const l = g.lv[id], perMin = (k, n, lv) => Math.round(60 * n / g.svc(k, lv));
    const stageName = id.split('_')[0];
    switch (id) {
      case 'promo': return ['Level ' + l, `${dec(g.arrivals())} → ${dec(g.arrivals(l + 1))} orang/menit`];
      case 'cetak_n': case 'periksa_n': case 'gate_n': { const n = g.count(stageName); return [`${n} dibuka`, `${perMin(stageName, n)} → ${perMin(stageName, n + 1)} orang/menit`]; }
      case 'cetak_v': case 'periksa_v': case 'gate_v': case 'naik_v': return ['Level ' + l, `${dec(g.svc(stageName))} → ${dec(g.svc(stageName, l + 1))} detik per orang`];
      case 'gerbong': return [`${l + 1} gerbong`, `${(l + 1) * 20} → ${(l + 2) * 20} kursi`];
      case 'tunggu': return [`${g.hallCap()} kursi`, `${g.hallCap()} → ${g.hallCap(l + 1)} kursi`];
      case 'kopi': return l ? ['Level ' + l, `Rp ${BK.fmt(g.snackPrice())} → ${BK.fmt(g.snackPrice(l + 1))} per pembeli`] : ['Belum dibuka', 'Penumpang jajan sambil menunggu'];
    }
    return ['', ''];
  }

  function buildCards() {
    const box = $('cards');
    box.innerHTML = '';
    for (const id in BK.UPGRADES) {
      if (BK.UPGRADES[id].tab !== tab) continue;
      const b = document.createElement('button');
      b.className = 'card'; b.dataset.id = id;
      b.innerHTML = '<b></b><small></small><span class="fx"></span><span class="buy"></span>';
      b.onclick = () => buy(id);
      box.appendChild(b);
    }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    box.scrollLeft = 0;
    refreshCards();
  }
  function refreshCards() {
    const hot = g.suggest();
    for (const el of $('cards').children) {
      const id = el.dataset.id, max = g.maxed(id), [lv, fx] = effect(id), k = el.children;
      const txt = [BK.UPGRADES[id].name, lv, max ? 'Sudah paling tinggi' : fx, max ? 'Maksimal' : 'Rp ' + BK.fmt(g.cost(id))];
      txt.forEach((t, i) => { if (k[i].textContent !== t) k[i].textContent = t; });
      el.className = 'card' + (max ? ' max' : g.money < g.cost(id) ? ' poor' : '') + (id === hot ? ' hot' : '');
    }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('hot', !!hot && BK.UPGRADES[hot].tab === b.dataset.tab && b.dataset.tab !== tab));
  }
  function buy(id) {
    if (g.maxed(id)) return;
    const free = 1 + g.lv.gerbong;
    if (!g.buy(id)) { SFX.error(); toast(`Uang kurang Rp ${BK.fmt(g.cost(id) - g.money)}`, 'bad'); return; }
    if (id === 'gerbong' && g.cars === free) toast('Gerbong baru datang bersama kereta berikutnya', 'good');
    else SFX.coin();
    save();
  }

  function refreshPanel() {
    set('money', BK.fmt(g.money));
    set('sat', Math.round(g.sat * 100) + '%');
    set('income', 'Rp ' + BK.fmt(g.incomePerMin()));
    const m = BK.MISSIONS[g.mission];
    set('mission-text', m ? 'Misi: ' + m.text : 'Semua misi prototipe selesai. Terima kasih sudah mencoba!');
    set('mission-prog', m ? (m.goal > 1 ? `${Math.min(m.goal, m.val(g))}/${m.goal} · ` : '') + 'Rp ' + BK.fmt(m.reward) : '');

    const on = g.boarding(), n = g.aboard(), cap = g.seatTotal(), pct = Math.min(100, n / cap * 100) + '%';
    const label = on ? 'Berangkat dalam' : g.trainIn ? 'Gate dibuka' : g.c < BK.ARRIVE ? 'Kereta tiba' : 'Kereta masuk';
    const t = on ? g.timeLeft() : g.trainIn ? BK.GATE_OPEN - g.c : Math.max(0, BK.ARRIVE + BK.SLIDE - g.c);
    if (view === 'main') {
      set('strip-label', label); set('strip-time', mmss(t));
      set('strip-seats', `${n} dari ${cap} kursi`);
      $('strip-bar').style.width = pct;
      $('btn-board').classList.toggle('live', on && !g.auto);
    } else {
      set('b-label', label); set('b-time', mmss(t)); set('b-seats', `${n}/${cap}`);
      $('b-time').classList.toggle('hurry', on && t < 15);
      const need = Math.ceil(cap * 0.9);
      set('b-bonus-label', `Bonus isi ${need} kursi`); set('b-bonus', '+' + g.fullBonus() * 100 + '%');
      $('b-bar').style.width = pct;
      $('btn-hold').disabled = !g.canHold(); $('btn-go').disabled = !g.canDepart();
      set('hold-note', g.holds >= 3 ? 'sudah tidak bisa ditahan' : g.holds === 2 ? 'kereta akan dihitung telat' : 'kepuasan turun sedikit');
      set('go-note', !on ? 'tunggu gate dibuka' : n >= cap ? 'semua kursi terisi' : `${cap - n} kursi masih kosong`);
      set('b-tip', g.cars > 1 ? 'Geser antrean dari satu pintu ke pintu lain di peron. Isi semua gerbong merata.' : 'Kereta penuh boleh diberangkatkan lebih awal. Kereta berikutnya jadi lebih cepat datang.');
    }
    refreshCards();
  }

  let toastT = 0;
  function toast(t, cls) {
    const e = $('toast');
    e.textContent = t; e.className = 'on ' + (cls || '');
    clearTimeout(toastT); toastT = setTimeout(() => { e.className = cls || ''; }, 2600);
  }
  function setView(v) {
    view = v;
    $('panel-main').hidden = v !== 'main'; $('panel-board').hidden = v !== 'board'; $('btn-back').hidden = v !== 'board';
    refreshPanel();
  }

  // --- kejadian dari logika -------------------------------------------------------------
  function handle(e) {
    switch (e.type) {
      case 'buy': dirtyWorld = true; break;
      case 'arrive': SFX.horn(); break;
      case 'gate': SFX.gate(); if (!g.auto) floats.push({ x: 270, y: 225, t: 0, d: 2.5, text: 'Boarding dibuka', fg: C.ink, s: 14 }); break;
      case 'snack': floats.push({ x: e.x, y: e.y - 14, t: 0, d: 1.4, text: '+' + BK.fmt(e.e), s: 11 }); break;
      case 'quit': floats.push({ x: e.x, y: e.y - 14, t: 0, d: 2, text: 'Kelamaan!', bg: C.red, fg: '#fff', s: 11 }); break;
      case 'mission': SFX.fanfare(); setTimeout(() => toast(`Misi selesai: ${e.text}. Hadiah Rp ${BK.fmt(e.reward)}`, 'good'), 1200); break;
      case 'depart': {
        SFX.chime();
        floats.push({ x: view === 'board' ? 200 : 270, y: 100, t: 0, d: 3, text: '+Rp ' + BK.fmt(e.ticket), s: 20 });
        const what = e.full ? `Kereta penuh, bonus ${g.fullBonus() * 100}%` : `${e.n} dari ${e.cap} kursi terisi`;
        toast(e.late ? `Telat berangkat. ${what}` : e.quits ? `${what}. ${e.quits} orang pulang karena antre` : what, e.late || e.quits ? 'bad' : e.full ? 'good' : '');
        save();
        break;
      }
    }
  }
  function save() { store.set(KEY, g.save()); }

  // --- sentuhan --------------------------------------------------------------------------
  const nearDoor = (x, need) => {
    let best = -1, bd = 60;
    for (let d = 0; d < g.cars * 2; d++) {
      const k = Math.abs(BK.doorX(d) - x);
      if (k < bd && (!need || g.doors[d].length)) { bd = k; best = d; }
    }
    return best;
  };
  canvas.addEventListener('pointerdown', e => {
    if (paused) return;
    const [x, y] = toWorld(e), d = y > 128 && y < 250 ? nearDoor(x, true) : -1;
    drag = { from: d, to: -1, at: [x, y], start: [e.clientX, e.clientY], moved: false, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId || drag.from < 0) return;
    drag.at = toWorld(e);
    if (Math.hypot(e.clientX - drag.start[0], e.clientY - drag.start[1]) > 10) drag.moved = true;
    drag.to = drag.at[1] < 270 ? nearDoor(drag.at[0]) : -1;
    if (drag.to === drag.from) drag.to = -1;
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag, [x, y] = toWorld(e);
    drag = null;
    if (d.moved) {
      if (d.to >= 0) { const n = g.redirect(d.from, d.to); if (n) { SFX.route(); floats.push({ x: BK.doorX(d.to), y: 200, t: 0, d: 1.2, text: `${n} orang pindah`, fg: C.ink, s: 11 }); } }
      return;
    }
    if (Math.hypot(e.clientX - d.start[0], e.clientY - d.start[1]) > 10 || view !== 'main') return;
    SFX.tap();
    if (y < 262) return setView('board');
    if (y > 268 && y < 398) tab = 'ruang'; else if (y < 534 && x < 366) tab = 'stasiun'; else return;
    buildCards();
  });

  $('btn-board').onclick = () => { SFX.tap(); setView('board'); };
  $('btn-back').onclick = () => { SFX.tap(); setView('main'); };
  $('btn-hold').onclick = () => { if (g.hold()) SFX.signal(); refreshPanel(); };
  $('btn-go').onclick = () => { g.departNow(); refreshPanel(); };
  $('btn-speed').onclick = () => { speed = speed === 1 ? 2 : 1; set('btn-speed', speed + '×'); SFX.tap(); };
  $('btn-menu').onclick = () => { SFX.tap(); menu(); };
  $('tabs').onclick = e => { const t = e.target.dataset.tab; if (t) { SFX.tap(); tab = t; buildCards(); } };

  // --- menu --------------------------------------------------------------------------------
  function sheet(html) { paused = true; const m = $('modal'); m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`; m.hidden = false; return m; }
  function close() { $('modal').hidden = true; paused = false; }
  const modes = () => `<button class="opt ${g.auto ? '' : 'on'}" data-auto="0"><b>Atur sendiri</b>Geser antrean antar gerbong. Bonus kereta penuh 25%.</button>
    <button class="opt ${g.auto ? 'on' : ''}" data-auto="1"><b>Santai</b>Petugas otomatis membagi penumpang ke pintu. Bonus kereta penuh 10%.</button>`;
  function welcome() {
    const m = sheet(`<h1>Boarding Kereta</h1><p>Perlancar antrean stasiun supaya kereta berangkat penuh dan tepat waktu. Kartu berbingkai oranye adalah upgrade yang paling membantu saat ini.</p>${modes()}<p>Cara main bisa diganti kapan saja di menu.</p>`);
    m.querySelectorAll('[data-auto]').forEach(b => { b.classList.remove('on'); b.onclick = () => { g.auto = b.dataset.auto === '1'; store.set(STARTED, true); SFX.unlock(); SFX.fanfare(); save(); close(); }; });
  }
  function menu() {
    const m = sheet(`<h1>Jeda</h1><p>${g.stats.trains} kereta berangkat, ${g.stats.pax} penumpang terlayani.</p>${modes()}
      <button class="opt" id="m-sound"></button><button class="btn teal" id="m-close">Lanjut main</button><button class="link" id="m-reset">Mulai dari awal</button>`);
    const snd = () => { $('m-sound').innerHTML = `<b>Suara: ${opts.sound ? 'nyala' : 'mati'}</b>`; };
    snd();
    m.querySelectorAll('[data-auto]').forEach(b => { b.onclick = () => { g.auto = b.dataset.auto === '1'; save(); menu(); }; });
    $('m-sound').onclick = () => { opts.sound = !opts.sound; SFX.setEnabled(opts.sound); store.set(KEY + '-opsi', opts); snd(); };
    $('m-close').onclick = close;
    $('m-reset').onclick = e => {
      if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Ketuk lagi untuk menghapus semua kemajuan'; return; }
      const auto = g.auto; g = new BK.Game(null); g.auto = auto; dirtyWorld = true; tab = 'stasiun'; save(); buildCards(); setView('main'); close();
    };
  }
  // Tombol kembali Android: true bila sudah ditangani game.
  self.handleBack = () => {
    if (!$('modal').hidden) { if (store.get(STARTED)) { close(); return true; } return false; }
    if (view === 'board') { setView('main'); return true; }
    menu(); return true;
  };

  // --- putaran utama ------------------------------------------------------------------------
  let last = 0, acc = 1;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0);
    last = now;
    if (!paused) { g.update(dt * speed); g.drain().forEach(handle); }
    moveCam(dt);
    if (dirtyWorld) { dirtyWorld = false; $('bg').innerHTML = ART.station(g); $('labels').innerHTML = ART.labels(); }
    drawTrains();
    draw(paused ? 0 : dt);
    acc += dt;
    if (acc > 0.15) { acc = 0; refreshPanel(); }
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  setInterval(save, 10000);
  buildCards();
  setView('main');
  if (store.get(STARTED)) paused = false; else welcome();
  requestAnimationFrame(frame);
  self.BKUI = { get game() { return g; }, setView };
})();
