/*
 * Boarding Kereta: logika permainan murni (tanpa tampilan), bisa dites di Node.
 * Penumpang adalah agen: datang -> cetak boarding pass -> periksa tiket -> ruang tunggu
 * -> gate peron -> antre pintu gerbong -> duduk -> kereta berangkat.
 * Koordinat dunia 540 x 740 dipakai bersama oleh logika dan tampilan.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BK = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const W = 540;
  const H = 740;
  const WALK = 78;             // kecepatan jalan, px per detik
  const CYCLE = 90;            // jarak antar keberangkatan terjadwal, detik
  const ARRIVE = 24;           // kereta mulai masuk
  const SLIDE = 4;             // lama kereta masuk / keluar
  const GATE_OPEN = 45;        // gate dibuka
  const HOLD_STEP = 10;
  const HOLD_MAX = 3;          // tahanan ke-3 (lebih dari 20 detik) dihitung telat
  const CAR_SEATS = 20;
  const MAX_CARS = 3;
  const FARE = 2500;
  const PATIENCE = [60, 90, 120]; // kuning, merah, pulang
  const START_MONEY = 10000;

  const GEO = {
    entry: [270, 735], lobbyDoor: [270, 652],
    kioskDoor: [100, 536], checkDoor: [174, 505], hallDoor: [270, 402], gateY: 262,
    kiosk: [58, 100, 142], desk: [200, 270, 340], lane: [270, 246, 294],
    coffeeDoor: [394, 345], coffee: [454, 322],
    carX: i => 62 + 160 * i, carW: 156, carY: 26, carH: 104, aisleY: 78, trainBottom: 128,
    platformY: 148,
  };
  const HALL_SEATS = (function () {
    const out = [];
    const rows = [294, 319, 344, 369];
    const inner = [240, 220, 200, 180, 300, 320, 340, 360].map(x => x);
    for (let r = 0; r < 3; r++) for (const x of inner) out.push([x, rows[r]]);
    for (const x of inner) out.push([x, rows[3]]);
    for (const r of rows) out.push([162, r], [378, r]);
    return out;
  })();
  const SEAT_COLS = [36, 57, 78, 99, 120];
  const SEAT_ROWS = [18, 37, 67, 86];
  const carSeat = i => [SEAT_COLS[i % 5], SEAT_ROWS[Math.floor(i / 5)]];
  const doorX = d => GEO.carX(d >> 1) + (d % 2 ? 141 : 15);

  // Harga: dasar * faktor ^ level
  const UPGRADES = {
    promo:     { tab: 'stasiun', name: 'Promo tiket', max: 16, cost: l => 6000 * Math.pow(1.3, l) },
    cetak_n:   { tab: 'stasiun', name: 'Mesin cetak', max: 2, cost: l => 15000 * Math.pow(2.2, l) },
    cetak_v:   { tab: 'stasiun', name: 'Cepat cetak', max: 20, cost: (l, g) => 3000 * Math.pow(1.18, l) * g.count('cetak') },
    periksa_n: { tab: 'stasiun', name: 'Meja periksa', max: 2, cost: l => 15000 * Math.pow(2.2, l) },
    periksa_v: { tab: 'stasiun', name: 'Cepat periksa', max: 20, cost: (l, g) => 3000 * Math.pow(1.18, l) * g.count('periksa') },
    gerbong:   { tab: 'kereta', name: 'Sambung gerbong', max: MAX_CARS - 1, cost: l => 40000 * Math.pow(2.6, l) },
    naik_v:    { tab: 'kereta', name: 'Pintu lebar', max: 15, cost: l => 8000 * Math.pow(1.18, l) },
    gate_v:    { tab: 'kereta', name: 'Cepat gate', max: 15, cost: (l, g) => 4000 * Math.pow(1.18, l) * g.count('gate') },
    gate_n:    { tab: 'kereta', name: 'Jalur gate', max: 2, cost: l => 25000 * Math.pow(2.2, l) },
    tunggu:    { tab: 'ruang', name: 'Kursi tunggu', max: 4, cost: l => 8000 * Math.pow(1.5, l) },
    kopi:      { tab: 'ruang', name: 'Kopi & roti', max: 8, cost: l => (l ? 12000 * Math.pow(1.35, l) : 60000) },
  };
  const BASE = { cetak: 5, periksa: 5, gate: 3, naik: 6 };

  const MISSIONS = [
    { id: 'm1', text: 'Berangkatkan kereta pertama', reward: 5000, goal: 1, val: g => g.stats.trains },
    { id: 'm2', text: 'Beli 3 upgrade', reward: 6000, goal: 3, val: g => g.stats.bought },
    { id: 'm3', text: 'Isi minimal 90% kursi', reward: 10000, goal: 1, val: g => g.stats.full },
    { id: 'm4', text: 'Sambung gerbong ke-2', reward: 15000, goal: 1, val: g => g.lv.gerbong },
    { id: 'm5', text: 'Berangkat tepat waktu 5 kali beruntun', reward: 25000, goal: 5, val: g => g.stats.bestStreak },
    { id: 'm6', text: 'Buka kios kopi & roti', reward: 25000, goal: 1, val: g => g.lv.kopi },
    { id: 'm7', text: 'Sambung gerbong ke-3', reward: 50000, goal: 2, val: g => g.lv.gerbong },
    { id: 'm8', text: 'Isi 60 kursi dalam satu kereta', reward: 100000, goal: 60, val: g => g.stats.bestLoad },
  ];

  function rng32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class Game {
    constructor(save, seed) {
      this.rand = rng32(seed === undefined ? (Date.now() & 0x7fffffff) : seed);
      const s = save && save.v === 1 ? save : {};
      const num = (x, d) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : d);
      this.money = num(s.money, START_MONEY);
      this.sat = Math.min(1, num(s.sat, 0.8));
      this.auto = !!s.auto;
      this.lv = {};
      for (const k in UPGRADES) this.lv[k] = Math.min(UPGRADES[k].max, Math.floor(num(s.lv && s.lv[k], 0)));
      this.stats = Object.assign({ trains: 0, bought: 0, full: 0, streak: 0, bestStreak: 0, bestLoad: 0, pax: 0, late: 0 }, s.stats);
      this.mission = Math.min(MISSIONS.length, Math.floor(num(s.mission, 0)));
      this.recent = Array.isArray(s.recent) ? s.recent.filter(x => Array.isArray(x) && x.length === 2).slice(-4) : [];

      this.time = 0;
      this.nextId = 1;
      this.people = [];
      this.lobi = [];
      this.cetak = [[], [], []];
      this.periksa = [[], [], []];
      this.hall = new Array(HALL_SEATS.length).fill(null);
      this.gate = [];
      this.lanes = [null, null, null];
      this.doors = [[], [], [], [], [], []];
      this.cars = 1 + this.lv.gerbong;
      this.carSeats = [0, 1, 2].map(() => new Array(CAR_SEATS).fill(null));
      this.leaving = [];
      this.leavingT = 0;
      this.leavingCars = 0;
      this.c = ARRIVE - 14;
      this.holds = 0;
      this.trainIn = false;
      this.quits = 0;
      this.cafeMoney = 0;
      this.spawnT = 2;
      this.events = [];
      for (let i = 0; i < 8; i++) this.spawn(480 + i * 12);
    }

    save() {
      return { v: 1, money: Math.round(this.money), sat: this.sat, auto: this.auto, lv: this.lv, stats: this.stats, mission: this.mission, recent: this.recent };
    }

    emit(type, data) { this.events.push(Object.assign({ type }, data)); }
    drain() { const e = this.events; this.events = []; return e; }

    // --- angka turunan ---------------------------------------------------------
    count(k) { return 1 + this.lv[k + '_n']; }
    svc(k, l) { return BASE[k] * Math.pow(0.95, l === undefined ? this.lv[k + '_v'] : l); }
    hallCap(l) { return 24 + 4 * (l === undefined ? this.lv.tunggu : l); }
    arrivals(l) { return 8 * Math.pow(1.12, l === undefined ? this.lv.promo : l) * (0.6 + 0.5 * this.sat); }
    seatTotal() { return this.cars * CAR_SEATS; }
    aboard(w) {
      const n = i => this.carSeats[i].reduce((a, p) => a + (p ? 1 : 0), 0);
      if (w !== undefined) return n(w);
      let t = 0; for (let i = 0; i < this.cars; i++) t += n(i); return t;
    }
    onPlatform() { return this.doors.reduce((a, d) => a + d.length, 0); }
    boarding() { return this.trainIn && this.c >= GATE_OPEN; }
    departAt() { return CYCLE + this.holds * HOLD_STEP; }
    timeLeft() { return Math.max(0, this.departAt() - this.c); }
    fullBonus() { return this.auto ? 0.10 : 0.25; }
    snackPrice(l) { return 4000 * Math.pow(1.08, (l === undefined ? this.lv.kopi : l) - 1); }
    queueLen(k) {
      if (k === 'cetak') return this.lobi.length + this.cetak.reduce((a, q) => a + q.length, 0);
      if (k === 'periksa') return this.periksa.reduce((a, q) => a + q.length, 0);
      return 0;
    }
    incomePerMin() {
      let m = 0, t = 0;
      for (const [e, d] of this.recent) { m += e; t += d; }
      return t ? m / t * 60 : 0;
    }

    // Kapasitas tiap tahap per putaran 90 detik; yang terkecil adalah titik macet.
    capacities() {
      const boardT = CYCLE - GATE_OPEN, cars = 1 + this.lv.gerbong;
      const per = CYCLE * this.count('periksa') / (this.svc('periksa') + 0.2);
      return {
        promo: this.arrivals() * CYCLE / 60,
        cetak: CYCLE * this.count('cetak') / (this.svc('cetak') + 0.2),
        periksa: per,
        tunggu: this.hallCap() + per * boardT / CYCLE,
        gate: boardT * this.count('gate') / (this.svc('gate') + 0.2),
        naik: (boardT - 4) * 2 * cars / (this.svc('naik') + 0.2),
        gerbong: cars * CAR_SEATS,
      };
    }
    bottleneck() {
      const c = this.capacities();
      return Object.keys(c).reduce((a, k) => (c[k] < c[a] ? k : a));
    }
    // Upgrade yang paling membantu sekarang.
    suggest() {
      const c = this.capacities();
      for (const k of Object.keys(c).sort((a, b) => c[a] - c[b])) {
        if (k === 'promo' && c.promo > MAX_CARS * CAR_SEATS) continue;
        const ids = (UPGRADES[k] ? [k] : [k + '_v', k + '_n']).filter(id => UPGRADES[id] && this.lv[id] < UPGRADES[id].max);
        if (!ids.length) {
          // Rangkaian sudah sepanjang mungkin: menambah penumpang tidak menolong lagi.
          if (k === 'gerbong' && !this.maxed('kopi')) return 'kopi';
          continue;
        }
        if (ids.length === 1) return ids[0];
        const n = this.count(k);
        const perGain = id => this.cost(id) / (id.endsWith('_n') ? 1 / n : 0.0526);
        return perGain(ids[0]) <= perGain(ids[1]) ? ids[0] : ids[1];
      }
      return null;
    }

    cost(id) { return Math.round(UPGRADES[id].cost(this.lv[id], this) / 100) * 100; }
    maxed(id) { return this.lv[id] >= UPGRADES[id].max; }
    buy(id) {
      if (!UPGRADES[id] || this.maxed(id)) return false;
      const c = this.cost(id);
      if (this.money < c) return false;
      this.money -= c;
      this.lv[id]++;
      this.stats.bought++;
      this.emit('buy', { id });
      if (id === 'gerbong' && !this.trainIn && this.c < ARRIVE) this.cars = 1 + this.lv.gerbong;
      this.checkMission();
      return true;
    }

    checkMission() {
      while (this.mission < MISSIONS.length) {
        const m = MISSIONS[this.mission];
        if (m.val(this) < m.goal) return;
        this.money += m.reward;
        this.mission++;
        this.emit('mission', { text: m.text, reward: m.reward, done: this.mission === MISSIONS.length });
      }
    }

    // --- tindakan boarding --------------------------------------------------------
    canHold() { return this.boarding() && this.holds < HOLD_MAX; }
    hold() {
      if (!this.canHold()) return false;
      this.holds++;
      this.emit('hold', { n: this.holds });
      return true;
    }
    canDepart() { return this.boarding() && this.aboard() > 0; }
    departNow() {
      if (!this.canDepart()) return false;
      this.depart();
      return true;
    }
    // Geser antrean dari satu pintu ke pintu lain. Separuh belakang, atau semua bila gerbong asal penuh.
    redirect(from, to) {
      if (from === to || !this.doors[from] || !this.doors[to] || (to >> 1) >= this.cars) return 0;
      const q = this.doors[from];
      const movable = q.filter(p => !p.busy);
      const full = this.freeSeats(from >> 1) <= 0;
      const n = full ? movable.length : Math.ceil(movable.length / 2);
      const moved = n ? movable.slice(-n) : [];
      for (const p of moved) this.toDoor(p, to, from);
      return moved.length;
    }
    freeSeats(w) { return this.carSeats[w].reduce((a, p) => a + (p ? 0 : 1), 0); }

    // --- gerak ---------------------------------------------------------------------
    go(p, ...pts) { p.path = pts; }
    // Geser posisi antre tanpa mengulang rute yang sedang dijalani.
    slot(p, x, y) {
      if (p.path.length) { p.path[p.path.length - 1] = [x, y]; return; }
      if (Math.abs(p.x - x) + Math.abs(p.y - y) > 0.5) p.path = [[x, y]];
    }
    move(p, dt) {
      let left = WALK * dt * p.speed;
      p.moving = p.path.length > 0;
      while (left > 0 && p.path.length) {
        const [tx, ty] = p.path[0];
        const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
        if (d > 0.1) p.dir = Math.atan2(dy, dx);
        if (d <= left) { p.x = tx; p.y = ty; p.path.shift(); left -= d; }
        else { p.x += dx / d * left; p.y += dy / d * left; left = 0; }
      }
    }

    spawn(y) {
      const side = this.rand() < 0.5 ? -1 : 1;
      const p = {
        id: this.nextId++, x: y ? 270 + (this.rand() - 0.5) * 30 : 270 + side * 290, y: y ? y + 110 : 710,
        path: [], state: 'lobi', wait: 0, busy: 0, dir: -Math.PI / 2, speed: 0.92 + this.rand() * 0.2,
        look: Math.floor(this.rand() * 1000), moving: false, walked: 0,
      };
      this.people.push(p);
      this.lobi.push(p);
      if (y) this.go(p, [270, 600]); else this.go(p, [270 + side * 14, 706], GEO.lobbyDoor, [270, 600]);
      return p;
    }

    lobbySlot(i) { // antre ular di lobi
      const per = 11, row = Math.floor(i / per), col = i % per;
      const x = row % 2 ? 60 + (per - 1 - col) * 20 : 60 + col * 20;
      return [x + 40, 562 + row * 22];
    }

    shortest(qs, n, cap) {
      let best = -1;
      for (let i = 0; i < n; i++) if (qs[i].length < cap && (best < 0 || qs[i].length < qs[best].length)) best = i;
      return best;
    }
    rebalance(qs, n, minDiff) {
      let a = 0, b = 0;
      for (let i = 1; i < n; i++) { if (qs[i].length > qs[a].length) a = i; if (qs[i].length < qs[b].length) b = i; }
      if (qs[a].length - qs[b].length >= minDiff) qs[b].push(qs[a].pop());
    }

    quit(p, q) {
      q.splice(q.indexOf(p), 1);
      p.state = 'pulang';
      const via = p.y < 540 ? [p.x < 176 ? GEO.kioskDoor : [GEO.checkDoor[0], 505], GEO.kioskDoor] : [];
      this.go(p, ...via, GEO.lobbyDoor, [270, 706], [-30, 706]);
      this.quits++;
      this.emit('quit', { x: p.x, y: p.y });
    }

    pickDoor() {
      const doors = [];
      for (let d = 0; d < this.cars * 2; d++) doors.push(d);
      const load = d => this.doors[d].length;
      const room = w => this.freeSeats(w) - this.doors[w * 2].length - this.doors[w * 2 + 1].length;
      const open = doors.filter(d => room(d >> 1) > 0);
      const from = open.length ? open : doors;
      if (this.auto) return from.reduce((a, d) => (load(d) - room(d >> 1) * 0.02 < load(a) - room(a >> 1) * 0.02 ? d : a));
      // Tanpa petugas otomatis, penumpang cenderung memilih pintu terdekat dari gate, walau gerbongnya sudah padat.
      const near = doors.filter(d => this.freeSeats(d >> 1) > 0);
      const list = near.length ? near : doors;
      const w = list.map(d => 1 / (Math.abs(doorX(d) - 270) + 60));
      let r = this.rand() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
      return list[list.length - 1];
    }
    toDoor(p, d, from) {
      if (from !== undefined) this.doors[from].splice(this.doors[from].indexOf(p), 1);
      this.doors[d].push(p);
      p.state = 'pintu'; p.door = d; p.stuck = 0; p.busy = 0;
      if (from === undefined) this.go(p, [p.x, 236], [doorX(d), 236]);
      else this.go(p, [doorX(d), Math.min(232, p.y + 14)]);
      const i = this.doors[d].length - 1;
      p.path.push(this.doorSlot(d, i));
    }
    doorSlot(d, i) {
      const col = Math.floor(i / 6), side = d % 2 ? -1 : 1;
      return [doorX(d) + col * 14 * side, GEO.platformY + (i % 6) * 14];
    }

    // --- langkah waktu ----------------------------------------------------------------
    update(dt) {
      while (dt > 0) { const s = Math.min(dt, 0.1); this.step(s); dt -= s; }
    }

    step(dt) {
      this.time += dt;
      this.stepTrain(dt);

      // kedatangan
      this.spawnT -= dt;
      if (this.spawnT <= 0) {
        this.spawnT += 60 / this.arrivals() * (0.6 + this.rand() * 0.8);
        if (this.lobi.length < 20) this.spawn(); // lobi penuh: calon penumpang tidak jadi masuk
      }

      for (const p of this.people) {
        const x = p.x, y = p.y;
        this.move(p, dt);
        p.walked += Math.hypot(p.x - x, p.y - y);
        if (p.state === 'lobi' || p.state === 'cetak' || p.state === 'periksa') p.wait += dt;
      }

      this.stepCounters(dt);
      this.stepHall(dt);
      this.stepGate(dt);
      this.stepDoors(dt);
      this.people = this.people.filter(p => !(p.state === 'pulang' && !p.path.length) && p.state !== 'pergi');
    }

    stepCounters(dt) {
      const nc = this.count('cetak'), np = this.count('periksa');
      // lobi -> antrean mesin
      for (;;) {
        const p = this.lobi[0];
        const i = p && p.y < 660 ? this.shortest(this.cetak, nc, 5) : -1;
        if (i < 0) break;
        this.lobi.shift();
        this.cetak[i].push(p);
        p.state = 'cetak';
        this.go(p, [GEO.kioskDoor[0], 552], GEO.kioskDoor, [GEO.kiosk[i], 518], [0, 0]);
      }
      this.lobi.forEach((p, i) => this.slot(p, ...this.lobbySlot(i)));
      this.rebalance(this.cetak, nc, 3);
      this.rebalance(this.periksa, np, 2);

      for (let i = 0; i < nc; i++) {
        const q = this.cetak[i];
        q.forEach((p, j) => this.slot(p, GEO.kiosk[i], 450 + j * 14));
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < this.svc('cetak')) continue;
        const k = this.shortest(this.periksa, np, 5);
        if (k < 0) { p.busy = this.svc('cetak'); continue; } // terhalang: antrean periksa penuh
        q.shift();
        p.busy = 0; p.state = 'periksa';
        this.periksa[k].push(p);
        this.go(p, [GEO.kiosk[i] + 18, 462], [GEO.checkDoor[0] - 12, GEO.checkDoor[1]], [GEO.checkDoor[0] + 12, GEO.checkDoor[1]], [0, 0]);
      }

      for (let i = 0; i < np; i++) {
        const q = this.periksa[i];
        q.forEach((p, j) => this.slot(p, GEO.desk[i], 446 + j * 14));
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < this.svc('periksa')) continue;
        const seat = this.hall.findIndex((x, j) => !x && j < this.hallCap());
        if (seat < 0) { p.busy = this.svc('periksa'); continue; } // ruang tunggu penuh
        q.shift();
        this.hall[seat] = p;
        p.busy = 0; p.state = 'tunggu'; p.seat = seat; p.since = this.time;
        p.snackAt = this.lv.kopi && this.rand() < 0.45 ? this.time + 6 + this.rand() * 10 : 0;
        const [sx, sy] = HALL_SEATS[seat];
        const out = GEO.desk[i] + (i === 0 ? 26 : -26);
        this.go(p, [out, 446], [out, 414], GEO.hallDoor, [270, sy + 9], [sx, sy + 9], [sx, sy]);
      }

      // kehabisan sabar
      for (const q of [this.lobi, ...this.cetak, ...this.periksa]) {
        for (const p of q.slice()) if (p.wait > PATIENCE[2] && !p.busy) this.quit(p, q);
      }
    }

    stepHall(dt) {
      for (const p of this.hall) {
        if (!p) continue;
        if (p.state === 'tunggu' && p.snackAt && this.time > p.snackAt && !p.path.length) {
          p.snackAt = 0; p.state = 'jajan'; p.busy = 0;
          const [sx, sy] = HALL_SEATS[p.seat];
          this.go(p, [sx, sy + 9], [GEO.coffeeDoor[0], sy + 9 > 360 ? 360 : sy + 9], GEO.coffeeDoor, [GEO.coffee[0] - 14 + (p.id % 3) * 14, GEO.coffee[1]]);
        } else if (p.state === 'jajan' && !p.path.length) {
          p.busy += dt;
          if (p.busy > 2.5) {
            const e = Math.round(this.snackPrice() / 100) * 100;
            this.money += e; this.cafeMoney += e;
            this.emit('snack', { x: p.x, y: p.y, e });
            p.state = 'tunggu'; p.busy = 0;
            const [sx, sy] = HALL_SEATS[p.seat];
            this.go(p, GEO.coffeeDoor, [sx, sy + 9], [sx, sy]);
          }
        }
      }
    }

    stepGate(dt) {
      const open = this.boarding();
      const n = this.count('gate');
      if (open) {
        // Panggil hanya sebanyak kursi yang tersedia.
        let claimed = this.aboard() + this.onPlatform() + this.gate.length + this.lanes.filter(Boolean).length;
        while (this.gate.length < 6 && claimed < this.seatTotal()) {
          let pick = null;
          for (const p of this.hall) if (p && p.state === 'tunggu' && !p.path.length && (!pick || p.since < pick.since)) pick = p;
          if (!pick) break;
          this.hall[pick.seat] = null;
          this.gate.push(pick);
          pick.state = 'gate';
          this.go(pick, [pick.x, pick.y + 9], [270, pick.y + 9], [0, 0]);
          claimed++;
        }
        for (let i = 0; i < n; i++) {
          const p = this.gate[0];
          if (this.lanes[i] || !p || p.path.length > 1) continue;
          this.gate.shift();
          this.lanes[i] = p;
          p.busy = 0;
          p.path = [[GEO.lane[i], GEO.gateY + 10]];
        }
      }
      this.gate.forEach((p, i) => this.slot(p, 270, 290 + i * 14));
      for (let i = 0; i < 3; i++) {
        const p = this.lanes[i];
        if (!p || p.path.length || !open) continue;
        p.busy += dt;
        if (p.busy >= this.svc('gate')) { this.lanes[i] = null; this.toDoor(p, this.pickDoor()); }
      }
    }

    stepDoors(dt) {
      const open = this.boarding();
      for (let d = 0; d < 6; d++) {
        const q = this.doors[d], w = d >> 1;
        q.forEach((p, i) => this.slot(p, ...this.doorSlot(d, i)));
        // Antrean yang jauh lebih panjang dari pintu sebelahnya di gerbong yang sama bergeser sendiri.
        if (open && q.length - this.doors[d ^ 1].length >= 4) this.toDoor(q[q.length - 1], d ^ 1, d);
        if (!open || w >= this.cars) continue;
        const free = this.freeSeats(w);
        if (free <= 0) {
          // Gerbong penuh: setelah 8 detik bingung, penumpang pindah sendiri.
          for (const p of q.slice()) {
            p.busy = 0; p.stuck += dt;
            if (p.stuck > 8) {
              const alt = this.altDoor(w);
              if (alt >= 0) this.toDoor(p, alt, d);
            }
          }
          continue;
        }
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < this.svc('naik')) continue;
        q.shift();
        const seats = this.carSeats[w];
        const s = seats.findIndex(x => !x);
        seats[s] = p;
        p.busy = 0; p.state = 'kereta'; p.car = w;
        const [sx, sy] = carSeat(s), X = GEO.carX(w);
        this.go(p, [doorX(d), GEO.aisleY], [X + sx, GEO.aisleY], [X + sx, GEO.carY + sy]);
        this.emit('seat', {});
      }
    }
    altDoor(w) {
      let best = -1;
      for (let d = 0; d < this.cars * 2; d++) {
        const v = d >> 1;
        if (v === w) continue;
        const room = this.freeSeats(v) - this.doors[v * 2].length - this.doors[v * 2 + 1].length;
        if (room > 0 && (best < 0 || this.doors[d].length < this.doors[best].length)) best = d;
      }
      return best;
    }

    stepTrain(dt) {
      const before = this.c;
      this.c += dt;
      if (this.leaving.length || this.leavingCars) {
        this.leavingT += dt;
        if (this.leavingT >= SLIDE) {
          for (const p of this.leaving) p.state = 'pergi';
          this.leaving = []; this.leavingCars = 0;
        }
      }
      if (before < ARRIVE && this.c >= ARRIVE) { this.cars = 1 + this.lv.gerbong; this.emit('arrive', {}); }
      if (!this.trainIn && this.c >= ARRIVE + SLIDE) this.trainIn = true;
      if (before < GATE_OPEN && this.c >= GATE_OPEN) this.emit('gate', {});
      if (this.c >= this.departAt()) this.depart();
    }
    // Pergeseran kereta terhadap posisi berhenti (untuk tampilan).
    trainOffset() {
      if (this.trainIn) return 0;
      const t = (this.c - ARRIVE) / SLIDE;
      if (t < 0) return null;
      return 640 * Math.pow(1 - Math.min(1, t), 2);
    }
    leavingOffset() {
      if (!this.leavingCars) return null;
      const t = Math.min(1, this.leavingT / SLIDE);
      return -700 * t * t;
    }

    depart() {
      const riders = [];
      for (let w = 0; w < this.cars; w++) for (const p of this.carSeats[w]) if (p) riders.push(p);
      const cap = this.seatTotal(), n = riders.length;
      const full = n >= cap * 0.9;
      const late = this.holds > 2;
      const bonus = full ? this.fullBonus() : 0;
      const ticket = Math.round(n * FARE * (1 + bonus));
      const moods = riders.reduce((a, p) => a + (p.wait < PATIENCE[0] ? 1 : p.wait < PATIENCE[1] ? 0.75 : 0.5), 0);
      const seen = n + this.quits;
      let score = seen ? moods / seen : 0.5;
      score += late ? -0.3 : this.holds ? -0.05 : 0.05;
      score = Math.max(0, Math.min(1, score));
      this.sat += (score - this.sat) * 0.15;

      this.money += ticket;
      this.recent.push([ticket + this.cafeMoney, Math.max(this.c, 30)]);
      if (this.recent.length > 4) this.recent.shift();
      const st = this.stats;
      st.trains++; st.pax += n;
      if (full) st.full++;
      if (late) { st.late++; st.streak = 0; } else { st.streak++; st.bestStreak = Math.max(st.bestStreak, st.streak); }
      st.bestLoad = Math.max(st.bestLoad, n);
      this.emit('depart', { n, cap, ticket, full, late, held: this.holds, quits: this.quits, sat: this.sat });

      for (const p of riders) p.state = 'berangkat';
      this.leaving = riders; this.leavingT = 0; this.leavingCars = this.cars;
      this.carSeats = [0, 1, 2].map(() => new Array(CAR_SEATS).fill(null));
      for (const q of this.doors) for (const p of q) p.busy = 0;
      this.trainIn = false; this.c = 0; this.holds = 0; this.quits = 0; this.cafeMoney = 0;
      this.checkMission();
    }
  }

  function fmt(x) {
    x = Math.round(x);
    if (x >= 1e9) return (x / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (x >= 1e6) return (x / 1e6).toFixed(2).replace('.', ',') + ' jt';
    if (x >= 1e5) return Math.round(x / 1e3) + ' rb';
    if (x >= 1e3) return (Math.round(x / 100) / 10).toString().replace('.', ',') + ' rb';
    return String(x);
  }

  return { W, H, CYCLE, ARRIVE, GATE_OPEN, SLIDE, HOLD_STEP, HOLD_MAX, CAR_SEATS, MAX_CARS, FARE, PATIENCE, GEO, HALL_SEATS, carSeat, doorX, UPGRADES, BASE, MISSIONS, Game, fmt };
});
