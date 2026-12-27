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
  const saved = store.get(KEY);
  let g = new BK.Game(saved);
  g.checkMission(); // misi yang sudah terpenuhi di simpanan langsung dihitung
  let tab = 'stasiun', view = 'main', speed = 1, paused = true;
  let drag = null, floats = [], cam = null, dirtyWorld = true, panY = 0, overview = false;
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
  const gapY = i => -BK.PLAT_GAP * i;
  const topY = () => gapY(Math.min(BK.MAX_PLATS - 1, g.plats.length)) + (g.plats.length < BK.MAX_PLATS ? 100 : -20); // batas atas geser
  function camTarget() {
    if (view === 'board') {
      const x1 = [348, 410, 542][g.cars - 1], x0 = [22, 24, -2][g.cars - 1];
      const s = Math.min(sw / (x1 - x0), sh / 264);
      return { s, x: x0 - (sw / s - (x1 - x0)) / 2, y: 2 + gapY(g.focus) };
    }
    const top = overview ? gapY(g.plats.length - 1) : 0;
    const s = Math.min(sw / BK.W, (sh - (overview ? 54 : 0)) / (730 - top)), y = 4 + top - Math.max(0, sh / s - 728 + top) / (overview ? 1 : 2);
    panY = Math.max(Math.min(0, topY() - y), Math.min(0, panY));
    return { s, x: -(sw / s - BK.W) / 2, y: y + (overview ? 0 : panY) };
  }
  function moveCam(dt) {
    const t = camTarget();
    if (!cam) cam = t;
    const k = drag && drag.panning ? 1 : 1 - Math.exp(-dt * 9);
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
    if (p.vip) { ctx.strokeStyle = '#ffc93c'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.restore();
  }
  function mood(p) {
    if (p.state !== 'lobi' && p.state !== 'cetak' && p.state !== 'periksa' && p.state !== 'pindai' && p.state !== 'pulang') return;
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
    const outX = g.plats.map(pl => g.leavingOffset(pl) || 0), y0 = cam.y - 15, y1 = cam.y + sh / cam.s + 15;
    for (const p of g.people) if (!p.under && p.y > y0 && p.y < y1) person(p, p.state === 'berangkat' ? outX[p.plat] : 0);

    // layanan yang sedang berjalan
    const serve = (q, k) => q.forEach(a => { const p = a[0]; if (p && p.busy > 0) ring(p.x, p.y, p.busy / g.svc(k)); });
    serve(g.cetak, 'cetak'); serve(g.periksa, 'periksa'); serve(g.scan, 'pindai');
    g.lanes.forEach(p => p && p.busy > 0 && ring(p.x, p.y, p.busy / g.svc('gate')));
    for (const pl of g.plats) pl.doors.forEach(q => q[0] && q[0].busy > 0 && ring(q[0].x, q[0].y, q[0].busy / g.svc('naik')));
    g.people.forEach(mood);

    if (view === 'main') {
      const lc = g.queueLen('cetak'), lp = g.queueLen('periksa');
      if (g.hall.filter(Boolean).length >= g.hallCap() && g.periksa.some(q => q[0] && q[0].busy >= g.svc('periksa'))) jam(148, 266, 244, 134, 'Ruang tunggu penuh');
      else if (g.lobi.length >= 10 && lc >= lp) jam(28, 404, 144, 130, `Macet: ${lc} orang`);
      else if (lp >= 5 * g.count('periksa') - 1 && lp >= 4 && g.lobi.length >= 6) jam(176, 404, 188, 130, `Macet: ${lp} orang antre`);
    }
    for (const pl of g.plats) {
      if (g.trainOffset(pl) !== 0) continue;
      const dy = gapY(pl.i);
      for (let w = 0; w < pl.cars; w++) {
        const n = g.aboard(w, pl), full = n >= BK.CAR_SEATS;
        if (view === 'board' || pl.cars > 1) pill(BK.GEO.carX(w) + 78, 15 + dy, `Gerbong ${w + 1}: ${n}/${BK.CAR_SEATS}`, full ? C.red : '#fff', full ? '#fff' : C.ink, view === 'board' ? 11 : 13);
        if (full) for (const d of [w * 2, w * 2 + 1]) if (pl.doors[d].length > 1) { pill(BK.doorX(d) + (d % 2 ? -14 : 14), 188 + dy, 'Penuh, geser!', C.red, '#fff', 10); break; }
      }
    }
    if (drag && drag.moved && !drag.panning) {
      const x0 = BK.doorX(drag.from), dy = gapY(g.focus);
      for (let d = 0; d < g.cars * 2; d++) {
        if (d === drag.from) continue;
        ctx.strokeStyle = d === drag.to ? C.or : 'rgba(255,255,255,.9)'; ctx.lineWidth = d === drag.to ? 5 : 3;
        ctx.beginPath(); ctx.roundRect(BK.doorX(d) - 19, 140 + dy, 38, 92, 9); ctx.stroke();
      }
      const [x, y] = drag.at;
      for (const [w, c] of [[11, '#fff'], [6, C.or]]) {
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0, 190 + dy); ctx.quadraticCurveTo((x0 + x) / 2, 250 + dy, x, y); ctx.stroke();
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

  // Dua gambar kereta per peron: yang datang dan yang berangkat.
  function drawTrains() {
    const box = $('trains'), loco = BK.siteAt(g.site).loco;
    while (box.children.length < g.plats.length * 2) {
      box.insertAdjacentHTML('beforeend', `<svg class="train" style="top:${gapY(box.children.length >> 1)}px" viewBox="-60 0 620 140" width="620" height="140" aria-hidden="true"></svg>`);
    }
    for (let k = 0; k < box.children.length; k++) {
      const el = box.children[k], pl = g.plats[k >> 1], x = !pl ? null : k % 2 ? g.trainOffset(pl) : g.leavingOffset(pl);
      el.style.visibility = x === null ? 'hidden' : 'visible';
      if (x === null) continue;
      const n = k % 2 ? pl.cars : pl.leavingCars, look = n + '-' + g.lv.kelas + '-' + loco;
      if (el.dataset.look !== look) { el.dataset.look = look; el.innerHTML = ART.train(n, g.lv.kelas, loco); }
      el.style.transform = `translateX(${x}px)`;
    }
  }

  // --- panel ------------------------------------------------------------------------
  const set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
  const mmss = s => { s = Math.ceil(s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const dec = (x, n) => x.toFixed(n === undefined ? 1 : n).replace('.', ',');

  const unit = { cetak: 'mesin', periksa: 'meja', gate: 'jalur' };
  function effect(id) {
    const l = g.lv[id], n = l + 1;
    if (BK.isTrack(id)) {
      const more = unit[id] && l < BK.MAX_LEVEL && g.count(id, n) > g.count(id);
      return [`Level ${l}` + (unit[id] ? ` · ${g.count(id)} ${unit[id]}` : id === 'tunggu' ? ` · ${g.hallCap()} kursi` : ''),
        `${g.cap(id)} → ${g.cap(id, n)} orang/${g.lv.peron ? 'putaran' : 'kereta'}` + (more ? `, ${unit[id]} ke-${g.count(id, n)}` : '')];
    }
    const pct = x => Math.round(x * 100) + '%';
    switch (id) {
      case 'gerbong': return [`${n} gerbong`, `${n * 20} → ${(n + 1) * 20} kursi`];
      case 'peron': return [`${n} peron`, `Peron ke-${n + 1}, sampai ${(n + 1) * (g.lv.gerbong + 1) * 20} kursi per putaran`];
      case 'kelas': return [BK.CLASSES[l] || `Luxury ${l - 3}`, `Tiket Rp ${BK.fmt(g.fare())} → ${BK.fmt(g.fare(n))}`];
      case 'kopi': return l ? [`Level ${l}`, `Rp ${BK.fmt(g.snackPrice())} → ${BK.fmt(g.snackPrice(n))} per pembeli`] : ['Belum dibuka', 'Penumpang jajan sambil menunggu'];
      case 'oleh': return l ? [`Level ${l}`, `Rp ${BK.fmt(g.giftPrice())} → ${BK.fmt(g.giftPrice(n))} per pembeli`] : ['Belum dibuka', 'Penumpang belanja sebelum antre'];
      case 'pindai': return [l ? `Level ${l}` : 'Belum dibuka', `${pct(g.scanShare())} → ${pct(g.scanShare(n))} penumpang lewat jalur cepat`];
      case 'vip': return [l ? `Level ${l}` : 'Belum dibuka', `${g.vipSeats()} → ${g.vipSeats(n)} kursi VIP, tiket 3×`];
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
      b.innerHTML = '<b></b><small></small><span class="fx"></span><span class="cap"><i></i></span><span class="buy"></span>';
      b.onclick = () => buy(id);
      box.appendChild(b);
    }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    box.scrollLeft = 0;
    refreshCards();
  }
  function refreshCards() {
    const hot = g.suggest(), low = g.bottleneck();
    for (const el of $('cards').children) {
      const id = el.dataset.id, max = g.maxed(id), [lv, fx] = effect(id), k = el.children;
      const txt = [BK.UPGRADES[id].name, lv, max ? (BK.isTrack(id) ? 'Cukup untuk 4 peron penuh' : 'Sudah lengkap') : fx, null, max ? 'Maksimal' : 'Rp ' + BK.fmt(g.cost(id))];
      txt.forEach((t, i) => { if (t !== null && k[i].textContent !== t) k[i].textContent = t; });
      k[3].hidden = !BK.isTrack(id);
      if (BK.isTrack(id)) k[3].firstChild.style.width = g.lv[id] / BK.MAX_LEVEL * 100 + '%';
      el.className = 'card' + (max ? ' max' : g.money < g.cost(id) ? ' poor' : '') + (id === hot ? ' hot' : '') + (id === low ? ' low' : '');
    }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('hot', !!hot && BK.UPGRADES[hot].tab === b.dataset.tab && b.dataset.tab !== tab));
  }
  function buy(id) {
    if (id === 'peron' && !g.maxed(id) && g.money >= g.cost(id)) { g.buy(id); overview = true; SFX.fanfare(); toast(`Peron ${g.plats.length} dibuka. Panjang kereta menyesuaikan jumlah penumpang`, 'good'); save(); return; }
    if (g.maxed(id)) return;
    const free = 1 + g.lv.gerbong;
    if (!g.buy(id)) { SFX.error(); toast(`Uang kurang Rp ${BK.fmt(g.cost(id) - g.money)}`, 'bad'); return; }
    const n = BK.isTrack(id) && id !== 'promo' && id !== 'tunggu' && g.count(id);
    if (n && n > g.count(id, g.lv[id] - 1)) { SFX.fanfare(); toast(`${BK.UPGRADES[id].name}: ${id === 'gate' ? 'jalur' : id === 'cetak' ? 'mesin' : 'meja'} ke-${n} dibuka`, 'good'); }
    else if (id === 'gerbong' && g.cars === free) toast('Gerbong baru datang bersama kereta berikutnya', 'good');
    else SFX.coin();
    save();
  }

  function refreshPanel() {
    set('money', BK.fmt(g.money));
    set('sat', Math.round(g.sat * 100) + '%');
    const branch = g.branchesPerMin(), inc = g.incomePerMin() + branch;
    set('income', 'Rp ' + BK.fmt(inc));
    set('site-name', BK.siteAt(g.site).name);
    const m0 = g.currentMission(), hire = !g.manager && (g.lv.peron > 0 || g.sites.length > 1 || m0.go === 'manajer' || g.money >= BK.MANAGER_COST);
    $('btn-man').hidden = view !== 'main' || !(hire || g.manager);
    set('man-title', g.manager ? `Manajer: ${g.managerOn ? 'nyala' : 'mati'}` : 'Pekerjakan manajer');
    set('man-note', g.manager ? (g.managerOn ? 'Membeli upgrade sendiri' : 'Ketuk untuk menyalakan') : `Rp ${BK.fmt(BK.MANAGER_COST)}, upgrade otomatis`);
    $('btn-man').className = g.manager ? (g.managerOn ? 'on' : '') : g.money >= BK.MANAGER_COST ? 'ready' : '';
    $('mission').classList.toggle('link-on', g.money >= 0 && !!m0.go);
    set('site-more', g.sites.length > 1 ? `${g.sites.length - 1} stasiun lain +Rp ${BK.fmt(branch)}/mnt` : g.canOpen() ? 'Kota baru bisa dibuka' : 'Lihat kota berikutnya');
    $('btn-zoom').hidden = view !== 'main' || g.plats.length < 2; set('btn-zoom', overview ? 'Perbesar' : 'Lihat semua');
    document.querySelector('[data-tab=kota]').classList.toggle('hot', g.canOpen() || (!g.manager && g.money >= BK.MANAGER_COST));
    $('income').classList.toggle('neg', inc < 0); $('money').classList.toggle('neg', g.money < 0);
    $('mission').classList.toggle('debt', g.money < 0);
    const m = g.currentMission();
    if (g.money < 0) {
      set('mission-text', `Utang Rp ${BK.fmt(-g.money)}. Hemat biaya di menu laba.`);
      set('mission-prog', `Sisa ${g.debtLimit() + 1 - g.debt} kereta`);
    } else {
      const v = Math.max(0, Math.min(m.goal, m.val(g)));
      set('mission-text', 'Misi: ' + m.text);
      set('mission-prog', (m.goal > 1 ? (m.money ? Math.floor(v / m.goal * 100) + '%' : `${v}/${m.goal}`) + ' · ' : '') + 'Rp ' + BK.fmt(m.reward));
    }

    if (view === 'main' && !drag) g.focus = g.nextPlat().i;
    const on = g.boarding(), n = g.aboard(), cap = g.seatTotal(), pct = Math.min(100, n / cap * 100) + '%';
    const label = on ? 'Berangkat dalam' : g.trainIn ? 'Gate dibuka' : g.c < BK.ARRIVE ? 'Kereta tiba' : 'Kereta masuk';
    const t = on ? g.timeLeft() : g.trainIn ? BK.GATE_OPEN - g.c : Math.max(0, BK.ARRIVE + BK.SLIDE - g.c);
    const many = g.plats.length > 1;
    if (view === 'main') {
      set('strip-label', many ? `Peron ${g.focus + 1} ${on ? 'berangkat' : 'boarding'}` : label); set('strip-time', mmss(t));
      set('strip-seats', `${n} dari ${cap} kursi`);
      $('strip-bar').style.width = pct;
      $('btn-board').classList.toggle('live', on && !g.auto);
    } else {
      set('b-label', label); set('b-time', mmss(t)); set('b-seats', `${n}/${cap}`);
      $('b-time').classList.toggle('hurry', on && t < 15);
      $('plats').hidden = !many;
      if (many) {
        if ($('plats').children.length !== g.plats.length) $('plats').innerHTML = g.plats.map((pl, i) => `<button data-p="${i}">Peron ${i + 1}</button>`).join('');
        g.plats.forEach((pl, i) => { $('plats').children[i].className = (i === g.focus ? 'on ' : '') + (g.boarding(pl) ? 'live' : ''); });
      }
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
    $('panel-main').hidden = v !== 'main'; $('panel-board').hidden = v !== 'board'; $('btn-site').hidden = v === 'board'; $('btn-back').hidden = v !== 'board';
    refreshPanel();
  }

  // --- kejadian dari logika -------------------------------------------------------------
  function handle(e) {
    switch (e.type) {
      case 'buy': dirtyWorld = true; break;
      case 'arrive': if (!e.plat) SFX.horn(); break;
      case 'gate': if (g.plats.length === 1 || view === 'board') SFX.gate(); if (!g.auto) floats.push({ x: 270, y: 225 + gapY(e.plat), t: 0, d: 2.5, text: 'Boarding dibuka', fg: C.ink, s: 14 }); break;
      case 'snack': { // beberapa penjualan berdekatan dijumlahkan supaya tulisannya tidak menumpuk
        const key = e.x > 380 && e.y > 520 ? 'oleh' : 'kopi', old = floats.find(f => f.key === key && f.t < 1);
        if (old) { old.sum += e.e; old.text = '+' + BK.fmt(old.sum); old.t = 0; }
        else floats.push({ key, sum: e.e, x: 454, y: key === 'oleh' ? 606 : 344, t: 0, d: 1.5, text: '+' + BK.fmt(e.e), s: 11 });
        break;
      }
      case 'sell': dirtyWorld = true; break;
      case 'scanfail': floats.push({ x: e.x, y: e.y - 14, t: 0, d: 1.6, text: 'Wajah tidak terbaca', fg: C.ink, s: 10 }); break;
      case 'debt': SFX.alarm(); setTimeout(() => toast(`Uang minus. Lunasi dalam ${e.left} kereta atau bangkrut`, 'bad'), 1400); break;
      case 'bankrupt': SFX.alarm(); save(); bankrupt(); break;
      case 'quit': floats.push({ x: e.x, y: e.y - 14, t: 0, d: 2, text: 'Kelamaan!', bg: C.red, fg: '#fff', s: 11 }); break;
      case 'mission': SFX.fanfare(); setTimeout(() => toast(`Misi selesai: ${e.text}. Hadiah Rp ${BK.fmt(e.reward)}`, 'good'), 1200); break;
      case 'depart': {
        if (g.plats.length === 1 || view === 'board') SFX.chime();
        floats.push({ x: view === 'board' ? 200 : 270, y: 100 + gapY(e.plat), t: 0, d: 3, text: (e.profit < 0 ? 'Rugi Rp ' : 'Laba Rp ') + BK.fmt(Math.abs(e.profit)), fg: e.profit < 0 ? '#a82a25' : '#1f6b3d', s: 18 });
        const what = e.full ? `Kereta penuh, bonus ${g.fullBonus() * 100}%` : `${e.n} dari ${e.cap} kursi terisi`;
        if (g.plats.length === 1 || e.late || e.quits || (view === 'board' && e.plat === g.focus)) toast(e.late ? `Telat berangkat. ${what}` : e.quits ? `${what}. ${e.quits} orang pulang karena antre` : what, e.late || e.quits ? 'bad' : e.full ? 'good' : '');
        save();
        break;
      }
    }
  }
  function save() { store.set(KEY, Object.assign(g.save(), { t: Date.now() })); }

  // --- sentuhan --------------------------------------------------------------------------
  const nearDoor = (x, need) => {
    let best = -1, bd = 60;
    for (let d = 0; d < g.cars * 2; d++) {
      const k = Math.abs(BK.doorX(d) - x);
      if (k < bd && (!need || g.doors[d].length)) { bd = k; best = d; }
    }
    return best;
  };
  const platAt = y => (y < 250 ? g.plats.findIndex(pl => y >= 20 + gapY(pl.i) && y < 250 + gapY(pl.i)) : -1);
  canvas.addEventListener('pointerdown', e => {
    if (paused) return;
    const [x, y] = toWorld(e), i = platAt(y);
    if (i >= 0) g.focus = i;
    const d = i >= 0 && y - gapY(i) > 128 ? nearDoor(x, true) : -1;
    drag = { from: d, to: -1, at: [x, y], start: [e.clientX, e.clientY], moved: false, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const mx = e.clientX - drag.start[0], my = e.clientY - drag.start[1];
    if (!drag.moved && view === 'main' && Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { drag.pan = panY; drag.moved = true; drag.panning = true; }
    if (drag.panning) { panY = drag.pan - my / cam.s; return; }
    if (drag.from < 0) return;
    drag.at = toWorld(e);
    if (Math.hypot(e.clientX - drag.start[0], e.clientY - drag.start[1]) > 10) drag.moved = true;
    drag.to = Math.abs(drag.at[1] - gapY(g.focus) - 170) < 100 ? nearDoor(drag.at[0]) : -1;
    if (drag.to === drag.from) drag.to = -1;
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag, [x, y] = toWorld(e);
    drag = null;
    if (d.panning) return;
    if (d.moved) {
      if (d.to >= 0) { const n = g.redirect(d.from, d.to); if (n) { SFX.route(); floats.push({ x: BK.doorX(d.to), y: 200 + gapY(g.focus), t: 0, d: 1.2, text: `${n} orang pindah`, fg: C.ink, s: 11 }); } }
      return;
    }
    if (Math.hypot(e.clientX - d.start[0], e.clientY - d.start[1]) > 10 || view !== 'main') return;
    SFX.tap();
    if (platAt(y) >= 0) return setView('board');
    if (y < 250) { if (g.plats.length < BK.MAX_PLATS) { tab = 'kereta'; buildCards(); } return; }
    if (y > 660 || x < 14 || x > 526) return;
    tab = x > 368 && y > 268 || (x < 146 && y < 400) ? 'ruang' : 'stasiun';
    buildCards();
  });

  $('btn-board').onclick = () => { SFX.tap(); setView('board'); };
  $('btn-back').onclick = () => { SFX.tap(); setView('main'); };
  $('btn-hold').onclick = () => { if (g.hold()) SFX.signal(); refreshPanel(); };
  $('btn-go').onclick = () => { g.departNow(); refreshPanel(); };
  $('btn-speed').onclick = () => { speed = speed % 3 + 1; set('btn-speed', speed + '×'); SFX.tap(); };
  $('btn-menu').onclick = () => { SFX.tap(); menu(); };
  $('tabs').onclick = e => { const t = e.target.dataset.tab; if (t === 'kota') { SFX.tap(); cities(); } else if (t) { SFX.tap(); tab = t; buildCards(); } };

  // --- menu --------------------------------------------------------------------------------
  function sheet(html) { paused = true; const m = $('modal'); m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`; m.hidden = false; return m; }
  function close() { $('modal').hidden = true; paused = false; }
  const modes = () => `<button class="opt ${g.auto ? '' : 'on'}" data-auto="0"><b>Atur sendiri</b>Geser antrean antar gerbong. Bonus kereta penuh 25%.</button>
    <button class="opt ${g.auto ? 'on' : ''}" data-auto="1"><b>Santai</b>Petugas otomatis membagi penumpang ke pintu. Bonus kereta penuh 10%.</button>`;
  function restart() {
    const { auto, risk } = g;
    g = new BK.Game(null); g.auto = auto; g.risk = risk;
    dirtyWorld = true; tab = 'stasiun'; floats = []; save(); buildCards(); setView('main'); close();
  }
  function welcome() {
    const m = sheet(`<h1>Boarding Kereta</h1><p>Perlancar antrean stasiun supaya kereta berangkat penuh dan tepat waktu. Semua ruang di tab Stasiun sebaiknya naik bersama: level yang sama berarti seimbang.</p>${modes()}<p>Cara main bisa diganti kapan saja di menu.</p>`);
    m.querySelectorAll('[data-auto]').forEach(b => { b.classList.remove('on'); b.onclick = () => { g.auto = b.dataset.auto === '1'; g.setRisk(!g.auto); store.set(STARTED, true); SFX.unlock(); SFX.fanfare(); save(); close(); }; });
  }
  function menu() {
    const m = sheet(`<h1>Jeda</h1><p>${g.stats.trains} kereta berangkat, ${g.stats.pax} penumpang terlayani.</p>${modes()}
      <button class="opt" id="m-risk"><b>Bisa bangkrut: ${g.risk ? 'nyala' : 'mati'}</b>${g.risk ? 'Uang minus harus lunas dalam 3 kereta.' : 'Uang tidak pernah minus.'}</button>
      <button class="opt" id="m-sound"></button><button class="btn teal" id="m-close">Lanjut main</button><button class="link" id="m-reset">Mulai dari awal</button>`);
    const snd = () => { $('m-sound').innerHTML = `<b>Suara: ${opts.sound ? 'nyala' : 'mati'}</b>`; };
    snd();
    m.querySelectorAll('[data-auto]').forEach(b => { b.onclick = () => { g.auto = b.dataset.auto === '1'; save(); menu(); }; });
    $('m-sound').onclick = () => { opts.sound = !opts.sound; SFX.setEnabled(opts.sound); store.set(KEY + '-opsi', opts); snd(); };
    $('m-risk').onclick = () => { g.setRisk(!g.risk); save(); menu(); };
    $('m-close').onclick = close;
    $('m-reset').onclick = e => {
      if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Ketuk lagi untuk menghapus semua kemajuan'; return; }
      restart();
    };
  }
  // Laporan kereta terakhir, keseimbangan tahap, dan tombol hemat.
  function finance() {
    const R = g.report, rp = x => (x < 0 ? '−' : '') + 'Rp ' + BK.fmt(Math.abs(x));
    const row = (a, b, c) => `<div class="row ${c || ''}"><span>${a}</span><b>${b}</b></div>`;
    const caps = g.capacities(), low = g.bottleneck(), top = Math.max(...Object.values(caps));
    const names = { promo: 'Penumpang datang', gerbong: 'Kursi kereta' };
    const bars = Object.keys(caps).map(k => `<div class="cbar ${k === low ? 'low' : ''}"><span>${names[k] || BK.UPGRADES[k].name}</span><div><i style="width:${caps[k] / top * 100}%"></i></div><b>${Math.round(caps[k])}</b></div>`).join('');
    const sells = Object.keys(BK.UPGRADES).filter(k => g.canSell(k)).map(k => `<button class="sell" data-sell="${k}"><span>${BK.UPGRADES[k].name}<small>${effect(k)[0]}</small></span><b>+${rp(g.sellValue(k))}</b></button>`).join('');
    const m = sheet(`<h1>Laba dan biaya</h1>
      ${R ? `<h2>Kereta terakhir (${R.n} dari ${R.cap} kursi)</h2>${row('Tiket', rp(R.ticket))}${R.shop ? row('Kopi dan oleh-oleh', rp(R.shop)) : ''}${row('Gaji dan listrik ruang', rp(-R.wages))}${row('Menjalankan gerbong', rp(-R.run))}${R.refund ? row('Ganti rugi penumpang', rp(-R.refund)) : ''}${row(R.profit < 0 ? 'Rugi' : 'Laba', rp(Math.abs(R.profit)), R.profit < 0 ? 'bad' : 'good')}`
        : '<p>Laporan muncul setelah kereta pertama berangkat.</p>'}
      <h2>Kapasitas, orang per kereta</h2>${bars}<p class="note">Batang merah membatasi seluruh stasiun. Ruang yang jauh lebih tinggi hanya menambah biaya.</p>
      ${g.sites.length > 1 ? row('Stasiun lain, per menit', rp(g.branchesPerMin()), 'good') : ''}
      ${sells ? `<details><summary>Hemat biaya: turunkan level</summary>${sells}</details>` : ''}
      <button class="btn teal" id="m-close">Lanjut main</button>`);
    m.querySelectorAll('[data-sell]').forEach(b => { b.onclick = () => { g.sell(b.dataset.sell); g.drain().forEach(handle); save(); finance(); const d = $('modal').querySelector('details'); if (d) d.open = true; }; });
    $('m-close').onclick = close;
  }
  // Peta kota: pindah stasiun, buka kota berikutnya, dan manajer.
  function cities() {
    const next = BK.siteAt(g.sites.length), after = BK.siteAt(g.sites.length + 1), ok = g.canOpen();
    const stops = g.sites.map((x, i) => {
      const s = BK.siteAt(i), here = i === g.site, lv = here ? g.lv : x.lv;
      return `<div class="stop ${here ? 'here' : ''}" style="--dot:${s.loco}"><div><b>${s.name}</b><small>${s.country} · ${lv.peron + 1} peron, ${lv.gerbong + 1} gerbong</small><em>+Rp ${BK.fmt(here ? g.incomePerMin() : g.branchIncome(i))}/menit</em></div>${here ? '<span class="tag">Sedang dibuka</span>' : `<button class="btn teal" data-visit="${i}">Kunjungi</button>`}</div>`;
    }).join('');
    const m = sheet(`<h1>Kota</h1><p>Stasiun yang tidak sedang dibuka tetap memberi pemasukan, dan kota baru bernilai 3 kali kota sebelumnya.</p>
      ${g.manager ? `<button class="opt ${g.managerOn ? 'on' : ''}" id="m-man"><b>Manajer: ${g.managerOn ? 'nyala' : 'mati'}</b>${g.managerOn ? 'Membeli upgrade yang disarankan di semua kota.' : 'Anda membeli semua upgrade sendiri.'}</button>`
        : `<button class="opt" id="m-man"><b>Pekerjakan manajer, Rp ${BK.fmt(BK.MANAGER_COST)}</b>${g.money < BK.MANAGER_COST ? `Uang kurang Rp ${BK.fmt(BK.MANAGER_COST - g.money)}. ` : ''}Stasiun berkembang sendiri: upgrade yang disarankan dibeli otomatis di semua kota.</button>`}
      <div class="line">${stops}
        <div class="stop" style="--dot:#b85c08"><div><b>${next.name}</b><small>${next.country} · tiket ${BK.fmt(next.k)}× Yogyakarta</small>${ok ? '' : `<small>Uang kurang Rp ${BK.fmt(next.open - g.money)}</small>`}</div><button class="btn orange" id="m-open" ${ok ? '' : 'disabled'}>Buka Rp ${BK.fmt(next.open)}</button></div>
        <div class="stop"><div><b>${after.name}</b><small>${after.country} · setelah ${next.name}</small></div></div></div>
      <button class="btn teal" id="m-close">Lanjut main</button>`);
    m.querySelectorAll('[data-visit]').forEach(b => { b.onclick = () => visit(+b.dataset.visit); });
    $('m-man').onclick = () => {
      if (g.manager) g.managerOn = !g.managerOn;
      else if (!g.hireManager()) { SFX.error(); return; } else SFX.fanfare();
      save(); cities();
    };
    $('m-open').onclick = () => { if (g.openSite()) { SFX.fanfare(); visit(g.sites.length - 1); } };
    $('m-close').onclick = close;
  }
  function visit(i) {
    if (!g.visit(i)) return;
    const s = BK.siteAt(i);
    dirtyWorld = true; floats = []; panY = 0; overview = g.plats.length > 1; cam = null; moveCam.done = false; tab = 'stasiun';
    save(); buildCards(); setView('main'); close();
    toast(`Selamat datang di ${s.name}, ${s.country}`, 'good');
  }
  // Hasil semua stasiun selama aplikasi ditutup atau di latar belakang.
  function welcomeBack(sec) {
    const e = g.away(sec);
    if (!(e > 0)) return false;
    save();
    sheet(`<h1>Selama Anda pergi</h1><p>${g.sites.length > 1 ? `${g.sites.length} stasiun` : 'Stasiun Anda'} tetap berjalan dan menghasilkan:</p><p class="away">Rp ${BK.fmt(e)}</p><p class="note">Setengah dari laba biasa, paling lama 4 jam.</p><button class="btn teal" id="m-close">Lanjut main</button>`);
    $('m-close').onclick = () => { SFX.coin(); close(); };
    return true;
  }
  function bankrupt() {
    setView('main');
    sheet(`<h1 class="bad">Bangkrut</h1><p>Utang Rp ${BK.fmt(-g.money)} tidak lunas dalam ${g.debtLimit()} kereta. Biaya ruang dan gerbong lebih besar daripada pendapatan tiket.</p>
      ${g.rescued ? '<p>Bantuan pusat sudah pernah dipakai.</p>' : '<button class="opt" id="m-rescue"><b>Terima bantuan pusat</b>Utang dihapus dan modal baru. Semua ruang disamakan levelnya, sedikit lebih rendah, dan gerbong disesuaikan. Stasiun lain tetap milik Anda. Hanya sekali.</button>'}
      <button class="opt" id="m-restart"><b>Mulai dari awal</b>Stasiun baru dengan modal awal.</button>`);
    if (!g.rescued) $('m-rescue').onclick = () => { g.rescue(); g.drain().forEach(handle); save(); buildCards(); close(); toast('Kesempatan kedua. Naikkan semua ruang bersama-sama.', 'good'); };
    $('m-restart').onclick = restart;
  }

  // Tombol kembali Android: true bila sudah ditangani game.
  self.handleBack = () => {
    if (!$('modal').hidden) { if (store.get(STARTED) && !g.bankrupt) { close(); return true; } return false; }
    if (view === 'board') { setView('main'); return true; }
    menu(); return true;
  };

  // --- putaran utama ------------------------------------------------------------------------
  let last = 0, acc = 1, hiddenAt = 0;
  // Manajer juga membeli tanpa kejadian dari kartu, jadi gambar dibandingkan langsung dengan levelnya.
  let worldKey = '';
  const worldLook = () => g.site + ':' + Object.values(g.lv).join();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0);
    last = now;
    if (!paused) { g.update(dt * speed); g.drain().forEach(handle); }
    moveCam(dt);
    if (dirtyWorld) { dirtyWorld = false; worldKey = worldLook(); $('bg').innerHTML = ART.station(g); $('labels').innerHTML = ART.labels(g); }
    drawTrains();
    if (worldKey !== worldLook()) dirtyWorld = true;
    draw(paused ? 0 : dt);
    acc += dt;
    if (acc > 0.15) { acc = 0; refreshPanel(); }
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); save(); } else if (hiddenAt && store.get(STARTED) && !g.bankrupt) welcomeBack((Date.now() - hiddenAt) / 1000);
  });
  setInterval(save, 10000);
  buildCards();
  setView('main');
  $('btn-finance').onclick = () => { SFX.tap(); finance(); };
  $('btn-site').onclick = () => { SFX.tap(); cities(); };
  $('btn-zoom').onclick = () => { SFX.tap(); overview = !overview; panY = 0; refreshPanel(); };
  $('plats').onclick = e => { if (e.target.dataset.p) { SFX.tap(); g.focus = +e.target.dataset.p; refreshPanel(); } };
  $('btn-man').onclick = () => {
    if (g.manager) { g.managerOn = !g.managerOn; SFX.tap(); }
    else if (g.hireManager()) { SFX.fanfare(); toast('Manajer mulai bekerja di semua kota', 'good'); }
    else { SFX.error(); toast(`Uang kurang Rp ${BK.fmt(BK.MANAGER_COST - g.money)} untuk manajer`, 'bad'); }
    save(); refreshPanel();
  };
  // Misi yang diketuk membuka tempat untuk menyelesaikannya.
  $('mission').onclick = () => {
    if (g.money < 0) return finance();
    const go = g.currentMission().go;
    if (!go) return;
    SFX.tap();
    if (go === 'kota' || go === 'manajer') return cities();
    const id = go === 'saran' ? g.suggest() : go;
    if (!BK.UPGRADES[id]) return;
    if (view !== 'main') setView('main');
    tab = BK.UPGRADES[id].tab; buildCards();
    const card = $('cards').querySelector(`[data-id=${id}]`);
    card.scrollIntoView({ inline: 'center', block: 'nearest' });
    if (card.animate) card.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 350, iterations: 2 });
  };
  if (g.bankrupt) bankrupt(); else if (store.get(STARTED)) { if (!(saved && saved.t && welcomeBack((Date.now() - saved.t) / 1000))) paused = false; } else welcome();
  requestAnimationFrame(frame);
  self.BKUI = { get game() { return g; }, setView };
})();
