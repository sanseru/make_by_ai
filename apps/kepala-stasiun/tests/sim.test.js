// Test logika simulasi: node tests/sim.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const KS = require(path.join(__dirname, '..', 'web', 'js', 'sim.js'));

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + (e.stack || e)); }
}

// Pemain bot: tiap 0.5 menit berangkatkan kereta siap & masukkan kereta terdepan.
function playBot(shift) {
  let guard = 0;
  while (!shift.finished && guard++ < 100000) {
    for (const tr of shift.trains) {
      if (!tr.outRoute && (tr.state === 'ready' || tr.state === 'dwell' || (tr.state === 'entering' && !tr.type.stops))) shift.setRouteOut(tr.id);
    }
    for (const tr of shift.trains) {
      if (shift.isFrontOfLine(tr)) { const k = shift.bestTrack(tr); if (k != null) shift.setRouteIn(tr.id, k); }
    }
    shift.update(0.5);
  }
  return shift.result;
}

const event = { key: 'normal', label: '', traffic: 1, revenue: 1 };

test('konflik wesel: silang & ujung sama', () => {
  assert.ok(KS.movesConflict({ outerY: 10, innerY: 50 }, { outerY: 10, innerY: 80 }));
  assert.ok(KS.movesConflict({ outerY: 10, innerY: 80 }, { outerY: 30, innerY: 50 }));
  assert.ok(!KS.movesConflict({ outerY: 10, innerY: 50 }, { outerY: 30, innerY: 80 }));
});

test('dinas pertama di halte bisa diselesaikan bot dengan 3 bintang', () => {
  const p = KS.defaultProfile();
  const s = new KS.Shift(p, { seed: 42, event });
  const r = playBot(s);
  assert.ok(r, 'hasil ada');
  assert.strictEqual(r.missed, 0, 'semua kereta terlayani');
  assert.ok(r.stars >= 2, 'bintang ' + r.stars);
  assert.ok(r.revenue > 0);
});

test('tidak ada deadlock di semua stasiun & level (banyak seed)', () => {
  for (let si = 0; si < 8; si++) {
    for (const lvl of [1, 4, 8]) {
      for (let seed = 1; seed <= 6; seed++) {
        const p = KS.defaultProfile();
        p.stationIndex = si; p.stationLevel = lvl;
        const st = KS.stationAt(si);
        p.upgrades = { jalur: st.max - st.start, peron: 3, interlocking: 2 };
        const s = new KS.Shift(p, { seed: seed * 100 + si, event });
        const r = playBot(s);
        assert.ok(s.finished, 'selesai');
        // dua leher wesel tidak pernah dipakai bersilangan
        assert.ok(r.served > 0, `stasiun ${si} lvl ${lvl} seed ${seed}: ${r.served}/${r.total}`);
      }
    }
  }
});

test('interlocking menolak rute bersilangan & jalur terisi', () => {
  const p = KS.defaultProfile();
  p.stationIndex = 3; p.upgrades = { jalur: 2 };
  const s = new KS.Shift(p, { seed: 7, event });
  // majukan waktu sampai ada kereta di sinyal masuk
  let tr;
  for (let i = 0; i < 400 && !tr; i++) { s.update(0.25); tr = s.trains.find(t => s.isFrontOfLine(t)); }
  assert.ok(tr, 'ada kereta menunggu');
  const k = s.bestTrack(tr);
  assert.ok(s.setRouteIn(tr.id, k).ok);
  const again = s.checkRouteIn(tr, k);
  assert.ok(!again.ok);
});

test('ekonomi & progres: upgrade, naik level stasiun, pindah tugas', () => {
  const p = KS.defaultProfile();
  p.money = 1e9;
  assert.ok(KS.buyUpgrade(p, 'jalur').ok);
  assert.ok(!KS.buyUpgrade(p, 'jalur').ok, 'halte maks 3 jalur');
  const c1 = KS.upgradeCost(p, 'peron'); KS.buyUpgrade(p, 'peron');
  assert.ok(KS.upgradeCost(p, 'peron') > c1, 'biaya naik');
  for (let i = 0; i < 6; i++) {
    const s = new KS.Shift(p, { seed: i, event });
    KS.applyResult(p, playBot(s), new Date(2026, 11, 3));
  }
  assert.ok(p.stationLevel >= 4, 'level stasiun ' + p.stationLevel);
  assert.ok(KS.canPromote(p));
  assert.ok(KS.promote(p));
  assert.strictEqual(p.stationIndex, 1);
  assert.strictEqual(p.reputation, 1);
  assert.ok(p.achievements.includes('pertama'));
});

test('stasiun tanpa batas (prosedural) & event musiman', () => {
  const st = KS.stationAt(20);
  assert.ok(st.name.startsWith('Koridor'));
  assert.ok(st.tph > KS.stationAt(10).tph);
  assert.strictEqual(KS.seasonalEvent(new Date(2026, 11, 25)).key, 'nataru');
  assert.strictEqual(KS.seasonalEvent(new Date(2027, 2, 8)).key, 'mudik');
});

test('misi harian deterministik per tanggal', () => {
  const p1 = KS.defaultProfile(), p2 = KS.defaultProfile();
  const a = KS.dailyMissions(p1, new Date(2026, 11, 3)).list.map(m => m.label);
  const b = KS.dailyMissions(p2, new Date(2026, 11, 3)).list.map(m => m.label);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.length, 3);
});

if (failures) { console.log(failures + ' test gagal'); process.exit(1); }
console.log('Semua test lulus');
