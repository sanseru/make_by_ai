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
  g.gate.forEach(p => add(p, 'gate'));
  g.lanes.forEach(p => add(p, 'gate'));
  g.doors.forEach(q => q.forEach(p => add(p, 'pintu')));
  g.carSeats.forEach(c => c.forEach(p => add(p, 'kereta')));
  g.leaving.forEach(p => add(p, 'berangkat'));
  for (const p of g.people) {
    if (p.state === 'pulang') continue;
    const w = p.state === 'jajan' ? 'tunggu' : p.state;
    assert.strictEqual(seen.get(p.id), w, `penumpang ${p.id} berstatus ${p.state}`);
    seen.delete(p.id);
  }
  assert.strictEqual(seen.size, 0, 'ada penumpang yang tidak lagi terdaftar');
  assert(g.money >= 0 && isFinite(g.money), 'uang tidak sah');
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
    g.money = 5e5;
    play(g, 25, {
      each: (x, t) => {
        x.redirect(Math.floor(x.rand() * 6), Math.floor(x.rand() * 6));
        if (t % 41 === 0) x.hold();
        if (t % 97 === 0) x.departNow();
        checkConsistent(x);
      },
    });
  }
});

test('tempo: gerbong ke-2 di menit 6-14 dan ke-3 sebelum menit 26', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const g = new BK.Game(null, seed);
    g.auto = true;
    const { cars } = play(g, 26);
    assert(cars[1] >= 6 && cars[1] <= 14, `seed ${seed}: gerbong 2 di menit ${cars[1]}`);
    assert(cars[2] <= 26, `seed ${seed}: gerbong 3 di menit ${cars[2]}`);
  }
});

test('upgrade titik macet menambah kapasitas tahap itu', () => {
  const g = new BK.Game(null, 2);
  g.money = 1e9;
  for (const id of ['cetak_v', 'periksa_n', 'gate_v', 'naik_v', 'gerbong', 'tunggu', 'promo']) {
    const k = id.split('_')[0], a = g.capacities()[k];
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
  for (const id in BK.UPGRADES) while (g.buy(id));
  assert.strictEqual(g.suggest(), null);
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
    g.mission = BK.MISSIONS.length;
    const m = g.money;
    g.departNow();
    assert.strictEqual(g.money - m, Math.round(18 * BK.FARE * (auto ? 1.1 : 1.25)));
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
  for (const bad of [{ v: 1, money: 'x', lv: { promo: -5, gerbong: 99 }, recent: 3 }, { v: 1 }, 5, 'x']) {
    const b = new BK.Game(bad, 9);
    play(b, 3);
    checkConsistent(b);
  }
});

if (failures) { console.log(failures + ' test gagal'); process.exit(1); }
console.log('Semua test lulus');
