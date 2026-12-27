// Test logika game: node tests/sim.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const BK = require(path.join(__dirname, '..', 'web', 'js', 'sim.js'));

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + (e.stack || e)); }
}

// Setiap penumpang harus tercatat tepat di satu tempat sesuai keadaannya.
function checkConsistent(g) {
  const seen = new Map();
  const add = (p, where) => { if (!p) return; assert(!seen.has(p.id), `penumpang ${p.id} ganda: ${seen.get(p.id)} & ${where}`); seen.set(p.id, where); };
  g.lobi.forEach(p => add(p, 'lobi'));
  g.cetak.forEach(q => q.forEach(p => add(p, 'cetak')));
  g.periksa.forEach(q => q.forEach(p => add(p, 'periksa')));
  g.hall.forEach(p => add(p, 'tunggu'));
  g.vip.forEach(p => add(p, 'tunggu'));
  g.scan.forEach(q => q.forEach(p => add(p, 'pindai')));
  g.gate.forEach(p => add(p, 'gate'));
  g.lanes.forEach(p => add(p, 'gate'));
  for (const pl of g.plats) {
    pl.doors.forEach(q => q.forEach(p => { add(p, 'pintu'); assert.strictEqual(p.plat, pl.i, 'salah peron'); }));
    pl.carSeats.forEach(c => c.forEach(p => add(p, 'kereta')));
    pl.leaving.forEach(p => add(p, 'berangkat'));
  }
  // Tidak ada yang berjalan di atas rel antar peron.
  for (const p of g.people) if (p.state === 'pintu' && !p.under && p.y < 250) assert(g.plats.some(pl => p.y > 100 - BK.PLAT_GAP * pl.i && p.y < 250 - BK.PLAT_GAP * pl.i), `penumpang di rel, y ${p.y}`);
  for (const p of g.people) {
    if (p.state === 'pulang' || p.state === 'belanja') continue;
    const w = p.state === 'jajan' ? 'tunggu' : p.state;
    assert.strictEqual(seen.get(p.id), w, `penumpang ${p.id} berstatus ${p.state}`);
    seen.delete(p.id);
  }
  assert.strictEqual(seen.size, 0, 'ada penumpang yang tidak lagi terdaftar');
  assert(isFinite(g.money), 'uang tidak sah');
  if (!g.risk) assert(g.money >= 0, 'mode tanpa bangkrut tidak boleh minus');
  assert(g.sat >= 0 && g.sat <= 1, 'kepuasan di luar 0..1');
}

function play(g, minutes, opt) {
  opt = opt || {};
  const log = { cars: [1], depart: [], lastSeat: 0 };
  let cars = g.lv.gerbong;
  for (let t = 0; t < minutes * 60; t += 0.5) {
    g.update(0.5);
    if (opt.buy !== false) { const s = g.suggest(); if (s) g.buy(s); }
    if (g.lv.gerbong !== cars) { cars = g.lv.gerbong; log.cars.push(t / 60); }
    for (const e of g.drain()) if (e.type === 'depart') log.depart.push(e);
    if (opt.each) opt.each(g, t);
  }
  return log;
}

test('tanpa upgrade, kereta tetap berangkat dan penumpang terangkut', () => {
  const g = new BK.Game(null, 1);
  const log = play(g, 15, { buy: false });
  assert(log.depart.length >= 9, 'kereta: ' + log.depart.length);
  assert(log.depart[0].n >= 5, 'kereta pertama hanya ' + log.depart[0].n);
  assert(log.depart.every(e => !e.late));
});

test('data penumpang konsisten, termasuk saat antrean digeser acak', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const g = new BK.Game(null, seed);
    g.money = seed % 2 ? 5e6 : 5e5;
    g.setRisk(false);
    const ids = Object.keys(BK.UPGRADES);
    play(g, 25, {
      each: (x, t) => {
        x.focus = Math.floor(x.rand() * x.plats.length);
        x.redirect(Math.floor(x.rand() * 6), Math.floor(x.rand() * 6));
        if (t % 41 === 0) x.hold();
        if (t % 97 === 0) x.departNow();
        if (t % 23 === 0) x.sell(ids[Math.floor(x.rand() * ids.length)]);
        if (t % 29 === 0) x.buy(ids[Math.floor(x.rand() * ids.length)]);
        checkConsistent(x);
      },
    });
  }
});

test('tempo: gerbong ke-2 di menit 6-14 dan ke-3 sebelum menit 30', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const g = new BK.Game(null, seed);
    g.auto = true;
    const { cars } = play(g, 30);
    assert(cars[1] >= 6 && cars[1] <= 14, `seed ${seed}: gerbong 2 di menit ${cars[1]}`);
    assert(cars[2] <= 30, `seed ${seed}: gerbong 3 di menit ${cars[2]}`);
  }
});

test('upgrade titik macet menambah kapasitas tahap itu', () => {
  const g = new BK.Game(null, 2);
  g.money = 1e9;
  for (const id of ['cetak', 'periksa', 'gate', 'gerbong', 'tunggu', 'promo']) {
    const k = id, a = g.capacities()[k];
    assert(g.buy(id));
    assert(g.capacities()[k] > a, id);
  }
});

test('beli ditolak bila uang kurang atau sudah maksimal', () => {
  const g = new BK.Game(null, 3);
  g.money = 100;
  assert.strictEqual(g.buy('gerbong'), false);
  assert.strictEqual(g.money, 100);
  g.money = 1e12;
  for (let i = 0; i < 10; i++) g.buy('gerbong');
  assert.strictEqual(g.lv.gerbong, BK.MAX_CARS - 1);
  for (const id of [...BK.TRACKS, 'peron', 'pindai', 'vip']) while (g.buy(id));
  assert.strictEqual(g.plats.length, BK.MAX_PLATS);
  g.money = 1e30;
  for (let i = 0; i < 50; i++) { const s = g.suggest(); assert(s && g.buy(s), 'selalu ada upgrade berikutnya'); }
  play(g, 10, { each: checkConsistent });
});

test('tahan 2 kali masih tepat waktu, tahan 3 kali dihitung telat', () => {
  for (const n of [2, 3]) {
    const g = new BK.Game(null, 4);
    while (!g.boarding()) g.update(0.5);
    for (let i = 0; i < n; i++) assert(g.hold());
    let e; while (!(e = g.drain().find(x => x.type === 'depart'))) g.update(0.5);
    assert.strictEqual(e.late, n === 3);
    assert.strictEqual(g.stats.streak, n === 3 ? 0 : 1);
  }
});

test('bonus kereta penuh: 25% atur sendiri, 10% santai', () => {
  for (const auto of [false, true]) {
    const g = new BK.Game(null, 5);
    g.auto = auto;
    while (!g.boarding()) g.update(0.5);
    for (let i = 0; i < 18; i++) g.carSeats[0][i] = { wait: 0, state: 'kereta', path: [], x: 0, y: 0 };
    const m = g.money, missions = g.mission;
    g.departNow();
    const r = g.report, reward = [0, 1].slice(0, g.mission - missions).length ? 5000 : 0;
    assert.strictEqual(r.ticket, Math.round(18 * BK.FARE * (auto ? 1.1 : 1.25)));
    assert.strictEqual(r.profit, r.ticket + r.shop - r.wages - r.run - r.refund);
    assert.strictEqual(g.money - m, r.profit + reward);
  }
});

test('geser antrean: separuh pindah, dan ke gerbong yang belum ada ditolak', () => {
  const g = new BK.Game(null, 6);
  while (g.doors[0].length + g.doors[1].length < 1) g.update(0.1);
  const mk = i => ({ id: 1000 + i, wait: 0, busy: 0, path: [], x: 77, y: 150, state: 'pintu', stuck: 0, speed: 1, look: 1, walked: 0 });
  g.doors[0] = [0, 1, 2, 3].map(mk); g.doors[1] = [];
  assert.strictEqual(g.redirect(0, 3), 0);
  assert.strictEqual(g.redirect(0, 1), 2);
  assert.deepStrictEqual([g.doors[0].length, g.doors[1].length], [2, 2]);
});

test('simpan dan muat mengembalikan kemajuan; data rusak tidak membuat game macet', () => {
  const g = new BK.Game(null, 7);
  play(g, 12);
  const s = JSON.parse(JSON.stringify(g.save()));
  const h = new BK.Game(s, 8);
  assert.deepStrictEqual(h.save(), s);
  for (const bad of [{ v: 1, money: 'x', lv: { promo: -5, gerbong: 99 }, recent: 3 }, { v: 1 }, { v: 2, stats: 4, lv: 7, mBase: 'x', mission: 'y' }, 5, 'x']) {
    const b = new BK.Game(bad, 9);
    play(b, 3);
    checkConsistent(b);
  }
});

test('seimbang: di level yang sama, tidak ada tahap yang jauh lebih lambat', () => {
  for (const l of [1, 5, 6, 10, 11, 15]) {
    const g = new BK.Game(null, 1);
    for (const k of BK.TRACKS) g.lv[k] = l;
    const c = g.capacities(), v = BK.TRACKS.map(k => c[k]);
    assert(Math.max(...v) / Math.min(...v) < 1.1, `level ${l}: ${v}`);
    for (const k of ['cetak', 'periksa']) assert(g.svc(k) > 3 && g.svc(k) < 7.5, `level ${l} ${k}: ${g.svc(k)} detik`);
  }
});

test('stasiun seimbang selevel memang mengisi kereta sesuai kapasitasnya', () => {
  for (const [l, cars] of [[5, 1], [10, 2], [14, 3]]) {
    const g = new BK.Game(null, 3);
    g.auto = true;
    for (const k of BK.TRACKS) g.lv[k] = l;
    g.lv.gerbong = cars - 1; g.cars = cars;
    const { depart } = play(g, 24, { buy: false });
    const n = depart.slice(3).map(e => e.n), avg = n.reduce((a, b) => a + b, 0) / n.length;
    assert(avg >= cars * 20 * 0.88, `level ${l}: rata-rata ${avg} dari ${cars * 20}`);
    assert(depart.slice(3).every(e => e.profit > 0), 'seharusnya laba');
  }
});

test('tidak membeli apa pun tidak membuat bangkrut', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const g = new BK.Game(null, seed);
    play(g, 60, { buy: false });
    assert(!g.bankrupt && g.money > 0);
  }
});

test('mengikuti saran tidak pernah bangkrut', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const g = new BK.Game(null, seed);
    play(g, 60);
    assert(!g.bankrupt, 'seed ' + seed);
  }
});

function lopsided(risk) { // tiga gerbong dan promo besar, tetapi ruang lain masih level 1
  const g = new BK.Game(null, 2);
  g.setRisk(risk);
  g.lv.gerbong = 2; g.lv.promo = 10;
  return g;
}
test('stasiun timpang jatuh ke utang lalu bangkrut setelah 3 kereta', () => {
  const g = lopsided(true);
  const seen = [];
  for (let i = 0; i < 3600 && !g.bankrupt; i++) { g.update(0.5); for (const e of g.drain()) if (e.type === 'debt') seen.push(e.left); }
  assert(g.bankrupt);
  assert.deepStrictEqual(seen, [3, 2, 1]);
  const t = g.time; g.update(5);
  assert.strictEqual(g.time, t, 'permainan berhenti saat bangkrut');
  assert(new BK.Game(JSON.parse(JSON.stringify(g.save())), 1).bankrupt, 'status bangkrut ikut tersimpan');
  assert(g.rescue());
  assert(!g.bankrupt && g.money === 30000 && g.lv.gerbong === 0);
  play(g, 10, { each: checkConsistent });
  g.bankrupt = true;
  assert.strictEqual(g.rescue(), false, 'bantuan hanya sekali');
});
test('dengan bangkrut dimatikan, uang berhenti di nol', () => {
  const g = lopsided(false);
  play(g, 20, { buy: false, each: checkConsistent });
  assert(!g.bankrupt);
});

test('simpanan v0.1 berubah ke level setara', () => {
  const old = { v: 1, money: 58500, sat: 0.98, lv: { promo: 11, cetak_n: 2, cetak_v: 13, periksa_n: 2, periksa_v: 10, gerbong: 2, naik_v: 9, gate_v: 8, gate_n: 2, tunggu: 4, kopi: 5 }, stats: { trains: 30, pax: 900, bought: 60, full: 10, streak: 4, bestStreak: 9, bestLoad: 60, late: 0 }, mission: 8 };
  const g = new BK.Game(old, 1);
  assert.strictEqual(g.money, 58500);
  assert.strictEqual(g.lv.gerbong, 2);
  assert.strictEqual(g.lv.kopi, 5);
  for (const k of BK.TRACKS) assert(g.lv[k] >= 9, `${k} level ${g.lv[k]}`);
  play(g, 30, { buy: false, each: checkConsistent });
  assert(!g.bankrupt && g.stats.profit > 0, 'laba ' + g.stats.profit);
});

test('misi terus tersedia setelah daftar tetap habis', () => {
  const g = new BK.Game(null, 4);
  g.mission = BK.MISSIONS.length; g.rebase();
  for (let i = 0; i < 30; i++) {
    const m = g.currentMission();
    assert(m.text && m.reward > 0 && m.val(g) < m.goal);
    g.stats.pax += 1e4; g.stats.full += 100; g.stats.profit += 1e8;
    const before = g.mission; g.checkMission();
    assert.strictEqual(g.mission, before + 1);
  }
});

test('beberapa peron terisi penuh dan antrean tidak menumpuk', () => {
  for (const [l, P] of [[15, 1], [23, 2], [28, 3], [33, 4]]) {
    for (const auto of [false, true]) {
      const g = new BK.Game(null, 3);
      g.auto = auto;
      for (const k of BK.TRACKS) g.lv[k] = l;
      g.lv.gerbong = 2; g.lv.peron = P - 1;
      g.resetFloor();
      play(g, 6, { buy: false }); // pemanasan
      const { depart } = play(g, 12, { buy: false, each: checkConsistent });
      const avg = depart.reduce((a, e) => a + e.n, 0) / depart.length;
      assert(avg >= 53, `${P} peron: rata-rata ${avg} dari 60`);
      assert(new Set(depart.map(e => e.plat)).size === P);
      assert.strictEqual(depart.reduce((a, e) => a + e.quits, 0), 0, 'tidak ada yang pulang');
      const est = g.estimate(0), real = g.incomePerMin();
      assert(est / real > 0.75 && est / real < 1.3, `${P} peron: perkiraan ${est}, nyata ${real}`);
    }
  }
});

test('penjualan tiket berhenti di jumlah kursi walau promo jauh lebih besar', () => {
  const g = new BK.Game(null, 1);
  g.lv.promo = 33;
  assert(g.arrivals() * BK.CYCLE / 60 <= 20);
});

test('peron baru yang belum ramai memakai kereta lebih pendek', () => {
  const g = new BK.Game(null, 1);
  for (const k of BK.TRACKS) g.lv[k] = 15;
  g.lv.gerbong = 2; g.money = 1e9;
  assert(g.buy('peron'));
  assert.strictEqual(g.plats[1].cars, 2);
  play(g, 10, { buy: false, each: checkConsistent });
  assert(g.incomePerMin() > 0);
});

test('stasiun lain: dibuka berurutan, memberi pemasukan, dan pindah tidak mengubah uang', () => {
  const g = new BK.Game(null, 2);
  assert.strictEqual(g.openSite(), false);
  g.money = BK.siteAt(1).open + 5e6;
  assert(g.openSite());
  assert.strictEqual(g.money, 5e6);
  const m = g.money, st = JSON.stringify(g.stats);
  assert(g.visit(1));
  assert.deepStrictEqual([g.money, JSON.stringify(g.stats)], [m, st]);
  assert(g.people.length > 5, 'lantai sudah ramai');
  checkConsistent(g);
  assert(g.fare() === 3 * BK.FARE && g.lv.cetak === 6 && g.sites[0].lv.cetak === 1);
  assert(g.branchesPerMin() > 0);
  play(g, 15, { each: checkConsistent });
  assert(g.visit(0));
  assert.strictEqual(g.lv.cetak, 1);
  const s = JSON.parse(JSON.stringify(g.save()));
  assert.deepStrictEqual(new BK.Game(s, 4).save(), s);
});

test('perkembangan tidak berhenti: 3 jam bermain membuka 4 peron dan luar kota', () => {
  const g = new BK.Game(null, 1);
  let last = 0, worst = 0;
  for (let t = 0; t < 180 * 60; t += 0.5) {
    g.update(0.5);
    if (!g.managerOn && t % 2 === 0) { const s = g.suggest(); if (s) g.buy(s); }
    if (g.lv.peron) g.hireManager();
    const n = g.stats.bought; g.openSite();
    if (n !== last) { last = n; worst = Math.max(worst, t - (g.lastBuy || 0)); g.lastBuy = t; }
    g.drain();
  }
  assert(!g.bankrupt && g.lv.peron === 3 && g.sites.length >= 4, `${g.lv.peron} peron, ${g.sites.length} stasiun`);
  assert(worst < 420, `terlama tanpa upgrade ${worst} detik`);
});

test('hasil selama aplikasi ditutup dibatasi 4 jam', () => {
  const g = new BK.Game(null, 1);
  g.lv.gerbong = 1; for (const k of BK.TRACKS) g.lv[k] = 10;
  assert.strictEqual(g.away(30), 0);
  const a = g.away(4 * 3600);
  assert(a > 0);
  assert.strictEqual(g.away(90 * 3600), a);
});

test('simpanan v0.2 yang sudah mentok bisa langsung lanjut', () => {
  const old = { v: 2, money: 352000, sat: 0.87, auto: false, risk: true, lv: { promo: 15, cetak: 15, periksa: 15, tunggu: 15, gate: 15, gerbong: 2, kelas: 2, kopi: 8, pindai: 4, oleh: 8, vip: 4 }, stats: { trains: 90, bought: 100, full: 40, streak: 2, bestStreak: 9, bestLoad: 60, pax: 3000, late: 0, profit: 9e6 }, mission: 12, mBase: { pax: 2882, full: 38, profit: 8e6 }, recent: [[360000, 90]] };
  const g = new BK.Game(old, 5);
  assert.strictEqual(g.money, 352000);
  assert.strictEqual(g.currentMission().text, 'Bangun peron ke-2');
  const log = [];
  for (let t = 0; t < 40 * 60; t += 0.5) { g.update(0.5); const s = g.suggest(); if (s) g.buy(s); if (g.lv.peron && !log.length) log.push(t / 60); }
  assert(log[0] < 12, 'peron 2 di menit ' + log[0]);
});

test('bantuan pusat menyamakan ruang, jadi stasiun timpang bisa pulih', () => {
  for (const seed of [1, 2, 3]) {
    const g = new BK.Game({ v: 3, money: -900000, debt: 9, bankrupt: true, risk: true, sites: [{ lv: { promo: 9, cetak: 2, periksa: 2, tunggu: 2, gate: 2, gerbong: 2 }, sat: 0.4 }] }, seed);
    assert(g.rescue());
    assert.strictEqual(new Set(BK.TRACKS.map(k => g.lv[k])).size, 1);
    play(g, 40, { each: checkConsistent });
    assert(!g.bankrupt && g.incomePerMin() > 0, 'seed ' + seed);
  }
});

test('setiap misi tetap punya tujuan ketukan yang sah', () => {
  for (const m of BK.MISSIONS) assert(!m.go || BK.UPGRADES[m.go] || ['saran', 'manajer', 'kota'].includes(m.go), m.text);
  assert.strictEqual(BK.MISSIONS.find(m => m.text === 'Pekerjakan manajer').go, 'manajer');
});

if (failures) { console.log(failures + ' test gagal'); process.exit(1); }
console.log('Semua test lulus');
