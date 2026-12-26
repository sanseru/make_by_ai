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
  const DEBT_TRAINS = 3;       // utang harus lunas dalam sekian keberangkatan

  // Satu tabel untuk semua tahap: berapa orang yang sanggup dilayani per kereta (90 detik) pada tiap level.
  // Level yang sama di semua tahap berarti stasiun seimbang. Meja ke-2 dibuka di level 6 dan ke-3 di level 11.
  const CAP = [0, 12, 14, 16, 18, 21, 25, 28, 32, 36, 41, 46, 51, 56, 61, 66];
  const MAX_LEVEL = CAP.length - 1;
  const TRACKS = ['promo', 'cetak', 'periksa', 'tunggu', 'gate'];
  const WINDOW = { cetak: CYCLE, periksa: CYCLE, gate: 42 };
  const STEP_ASIDE = 0.25;     // jeda antar penumpang di meja
  const SPARE = 1.15;          // kelonggaran supaya antrean tidak menumpuk saat semua tahap selevel
  const DOOR_TIME = 2.7;
  const SCAN_TIME = 2.6;
  const SCAN_FAIL = 0.08;
  const VIP_FARE = 3;
  const CLASSES = ['Ekonomi', 'Ekonomi Premium', 'Bisnis', 'Eksekutif', 'Luxury'];
  // Biaya operasional per kereta
  const WAGE = 200;            // per orang kapasitas, tiap ruang layanan
  const RUN_COST = 10000;      // per gerbong
  const REFUND = 1500;         // per penumpang yang pulang karena antre

  const GEO = {
    entry: [270, 735], lobbyDoor: [270, 652],
    kioskDoor: [100, 536], checkDoor: [174, 505], hallDoor: [270, 402], gateY: 262,
    kiosk: [58, 100, 142], desk: [200, 270, 340], lane: [270, 246, 294],
    coffeeDoor: [394, 345], coffee: [454, 322],
    scan: [402, 440, 478], scanLobby: [330, 540], scanDoor: [366, 518], scanExit: [380, 402],
    vipDoor: [146, 345], shopDoor: [366, 598], shop: [440, 584],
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
  const VIP_SEATS = [[50, 312], [76, 312], [102, 312], [128, 312], [50, 342], [76, 342], [50, 372], [76, 372], [102, 372], [128, 372]];
  const SEAT_COLS = [36, 57, 78, 99, 120];
  const SEAT_ROWS = [18, 37, 67, 86];
  const carSeat = i => [SEAT_COLS[i % 5], SEAT_ROWS[Math.floor(i / 5)]];
  const doorX = d => GEO.carX(d >> 1) + (d % 2 ? 141 : 15);

  const trackCost = l => 2600 * Math.pow(1.25, l - 1) * (l === 5 || l === 10 ? 1.6 : 1);
  const UPGRADES = {
    promo:   { tab: 'stasiun', name: 'Promo tiket', max: MAX_LEVEL, cost: trackCost },
    cetak:   { tab: 'stasiun', name: 'Cetak tiket', max: MAX_LEVEL, cost: trackCost },
    periksa: { tab: 'stasiun', name: 'Periksa tiket', max: MAX_LEVEL, cost: trackCost },
    tunggu:  { tab: 'stasiun', name: 'Ruang tunggu', max: MAX_LEVEL, cost: trackCost },
    gate:    { tab: 'stasiun', name: 'Gate peron', max: MAX_LEVEL, cost: trackCost },
    gerbong: { tab: 'kereta', name: 'Sambung gerbong', max: MAX_CARS - 1, cost: l => 40000 * Math.pow(2.5, l) },
    kelas:   { tab: 'kereta', name: 'Kelas gerbong', max: CLASSES.length - 1, cost: l => 150000 * Math.pow(2.4, l) },
    kopi:    { tab: 'ruang', name: 'Kopi & roti', max: 8, cost: l => (l ? 20000 * Math.pow(1.4, l) : 45000) },
    pindai:  { tab: 'ruang', name: 'Pindai wajah', max: 5, cost: l => 70000 * Math.pow(1.7, l) },
    oleh:    { tab: 'ruang', name: 'Oleh-oleh', max: 8, cost: l => (l ? 28000 * Math.pow(1.4, l) : 80000) },
    vip:     { tab: 'ruang', name: 'Ruang VIP', max: 5, cost: l => 120000 * Math.pow(1.6, l) },
  };
  const isTrack = id => TRACKS.includes(id);

  const MISSIONS = [
    { text: 'Berangkatkan kereta pertama', reward: 5000, goal: 1, val: g => g.stats.trains },
    { text: 'Beli 3 upgrade', reward: 6000, goal: 3, val: g => g.stats.bought },
    { text: 'Isi minimal 90% kursi', reward: 10000, goal: 1, val: g => g.stats.full },
    { text: 'Sambung gerbong ke-2', reward: 15000, goal: 1, val: g => g.lv.gerbong },
    { text: 'Berangkat tepat waktu 5 kali beruntun', reward: 20000, goal: 5, val: g => g.stats.bestStreak },
    { text: 'Buka kios kopi & roti', reward: 20000, goal: 1, val: g => g.lv.kopi },
    { text: 'Sambung gerbong ke-3', reward: 40000, goal: 2, val: g => g.lv.gerbong },
    { text: 'Isi 57 kursi dalam satu kereta', reward: 60000, goal: 57, val: g => g.stats.bestLoad },
    { text: 'Buka pindai wajah', reward: 40000, goal: 1, val: g => g.lv.pindai },
    { text: 'Buka toko oleh-oleh', reward: 40000, goal: 1, val: g => g.lv.oleh },
    { text: 'Buka ruang VIP', reward: 60000, goal: 1, val: g => g.lv.vip },
    { text: 'Naikkan kelas gerbong ke Bisnis', reward: 80000, goal: 2, val: g => g.lv.kelas },
  ];
  // Setelah misi tetap habis, misi berikutnya dibuat terus dan makin besar.
  function missionAt(i) {
    if (i < MISSIONS.length) return MISSIONS[i];
    const k = i - MISSIONS.length, n = 1 + Math.floor(k / 3);
    const since = key => g => g.stats[key] - g.mBase[key];
    return [
      { text: `Layani ${200 + 100 * n} penumpang`, reward: 60000 + 30000 * n, goal: 200 + 100 * n, val: since('pax') },
      { text: `Berangkatkan ${2 + n} kereta penuh`, reward: 60000 + 40000 * n, goal: 2 + n, val: since('full') },
      { text: `Kumpulkan laba Rp ${fmt(400000 + 300000 * n)}`, reward: 80000 + 40000 * n, goal: 400000 + 300000 * n, money: true, val: since('profit') },
    ][k % 3];
  }

  // Simpanan v0.1 memisahkan jumlah meja dan kecepatan; ubah ke level setara dengan kapasitas yang sama.
  function fromV1(s) {
    const o = Object.assign({}, s.lv), n = k => (typeof o[k] === 'number' ? o[k] : 0);
    const level = cap => { let l = 1; while (l < MAX_LEVEL && CAP[l + 1] <= cap) l++; return l; };
    const line = (k, t, w) => level(w * (1 + n(k + '_n')) / (t * Math.pow(0.95, n(k + '_v')) + 0.2));
    return Object.assign({}, s, { v: 2, lv: {
      promo: level(12 * Math.pow(1.12, n('promo'))), cetak: line('cetak', 5, 90), periksa: line('periksa', 5, 90),
      gate: line('gate', 3, 42), tunggu: level((24 + 4 * n('tunggu')) / 0.6), gerbong: n('gerbong'), kopi: n('kopi'),
    } });
  }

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
      let s = save && (save.v === 1 || save.v === 2) ? save : {};
      if (s.v === 1) s = fromV1(s);
      const num = (x, d) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : d);
      this.money = typeof s.money === 'number' && isFinite(s.money) ? s.money : START_MONEY;
      this.sat = Math.min(1, num(s.sat, 0.8));
      this.auto = !!s.auto;
      this.risk = s.risk === undefined ? !this.auto : !!s.risk;   // bisa bangkrut
      this.lv = {};
      for (const k in UPGRADES) {
        const lo = isTrack(k) ? 1 : 0;
        this.lv[k] = Math.max(lo, Math.min(UPGRADES[k].max, Math.floor(num(s.lv && s.lv[k], lo))));
      }
      this.stats = { trains: 0, bought: 0, full: 0, streak: 0, bestStreak: 0, bestLoad: 0, pax: 0, late: 0, profit: 0 };
      for (const k in this.stats) this.stats[k] = s.stats && isFinite(s.stats[k]) ? Number(s.stats[k]) : 0;
      this.mission = Math.floor(num(s.mission, 0));
      this.mBase = Object.assign({ pax: 0, full: 0, profit: 0 }, s.mBase);
      if (!s.mBase) this.rebase();
      this.debt = Math.floor(num(s.debt, 0));
      this.rescued = !!s.rescued;
      this.bankrupt = !!s.bankrupt;
      this.report = null;
      this.recent = Array.isArray(s.recent) ? s.recent.filter(x => Array.isArray(x) && x.length === 2).slice(-4) : [];

      this.time = 0;
      this.nextId = 1;
      this.people = [];
      this.lobi = [];
      this.cetak = [[], [], []];
      this.periksa = [[], [], []];
      this.hall = new Array(HALL_SEATS.length).fill(null);
      this.vip = new Array(VIP_SEATS.length).fill(null);
      this.scan = [[], [], []];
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
      this.shopMoney = 0;
      this.spawnT = 2;
      this.events = [];
      for (let i = 0; i < 8; i++) this.spawn(480 + i * 12);
    }

    rebase() { this.mBase = { pax: this.stats.pax, full: this.stats.full, profit: this.stats.profit }; }
    save() {
      return { v: 2, money: Math.round(this.money), sat: this.sat, auto: this.auto, risk: this.risk, debt: this.debt, rescued: this.rescued, bankrupt: this.bankrupt, mBase: this.mBase, lv: this.lv, stats: this.stats, mission: this.mission, recent: this.recent };
    }

    emit(type, data) { this.events.push(Object.assign({ type }, data)); }
    drain() { const e = this.events; this.events = []; return e; }

    // --- angka turunan ---------------------------------------------------------
    cap(k, l) { return CAP[l === undefined ? this.lv[k] : l]; }
    count(k, l) { l = l === undefined ? this.lv[k] : l; return l >= 11 ? 3 : l >= 6 ? 2 : 1; }
    svc(k) { return k === 'naik' ? DOOR_TIME : k === 'pindai' ? SCAN_TIME : this.count(k) * WINDOW[k] / (this.cap(k) * SPARE) - STEP_ASIDE; }
    hallCap(l) { return Math.round(this.cap('tunggu', l) * 0.6); }
    arrivals(l) { return this.cap('promo', l) * (0.65 + 0.4 * this.sat) * 60 / CYCLE; } // orang per menit
    scanShare(l) { return 0.12 * (l === undefined ? this.lv.pindai : l); }
    vipShare(l) { return 0.04 * (l === undefined ? this.lv.vip : l); }
    vipSeats(l) { return 2 * (l === undefined ? this.lv.vip : l); }
    fare(l) { return FARE * (1 + 0.3 * (l === undefined ? this.lv.kelas : l)); }
    // Biaya untuk satu keberangkatan: gaji tiap ruang mengikuti kapasitasnya, kereta mengikuti jumlah dan kelas gerbong.
    wages() {
      return ['cetak', 'periksa', 'tunggu', 'gate'].reduce((a, k) => a + WAGE * this.cap(k), 0)
        + 1500 * (this.lv.kopi + this.lv.oleh) + 3000 * this.lv.pindai + 5000 * this.lv.vip;
    }
    runCost(cars) { return RUN_COST * (cars === undefined ? 1 + this.lv.gerbong : cars) * (1 + 0.2 * this.lv.kelas); }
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
    snackPrice(l) { return 2500 * Math.pow(1.1, (l === undefined ? this.lv.kopi : l) - 1); }
    giftPrice(l) { return 4500 * Math.pow(1.1, (l === undefined ? this.lv.oleh : l) - 1); }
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

    // Orang yang sanggup dilayani tiap tahap per kereta; yang terkecil adalah titik macet.
    capacities() {
      const f = this.scanShare();
      return {
        promo: this.arrivals() * CYCLE / 60,
        cetak: this.cap('cetak') / (1 - f),
        periksa: this.cap('periksa') / (1 - f * (1 - SCAN_FAIL)),
        tunggu: this.cap('tunggu') + this.vipSeats() * 0.5,
        gate: this.cap('gate'),
        gerbong: (1 + this.lv.gerbong) * CAR_SEATS,
      };
    }
    bottleneck() {
      const c = this.capacities();
      return Object.keys(c).reduce((a, k) => (c[k] < c[a] ? k : a));
    }
    // Upgrade yang paling membantu sekarang.
    suggest() {
      const c = this.capacities(), low = this.bottleneck();
      if (low !== 'gerbong' && !this.maxed(low)) return low;
      if (low === 'gerbong' && !this.maxed('gerbong')) {
        // Gerbong baru hanya layak bila tahap lain sudah sanggup mengisinya sebagian.
        return Math.min(...TRACKS.map(k => c[k])) >= c.gerbong * 1.15 ? 'gerbong' : TRACKS.filter(k => !this.maxed(k)).sort((a, b) => c[a] - c[b])[0];
      }
      const extra = ['kopi', 'kelas', 'oleh', 'pindai', 'vip'].filter(k => !this.maxed(k)).sort((a, b) => this.cost(a) - this.cost(b));
      return extra[0] || null;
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
      this.emit('buy', { id, desk: isTrack(id) && id !== 'promo' && id !== 'tunggu' && this.count(id) > this.count(id, this.lv[id] - 1) });
      if (id === 'gerbong' && !this.trainIn && this.c < ARRIVE) this.cars = 1 + this.lv.gerbong;
      this.checkMission();
      return true;
    }

    // Hemat biaya: turunkan satu level dan terima kembali sebagian harganya.
    canSell(id) { return this.lv[id] > (isTrack(id) ? 1 : 0); }
    sellValue(id) { return Math.round(UPGRADES[id].cost(this.lv[id] - 1) * 0.4 / 100) * 100; }
    sell(id) {
      if (!this.canSell(id)) return false;
      this.money += this.sellValue(id);
      this.lv[id]--;
      if (this.money >= 0) this.debt = 0;
      if (id === 'gerbong' && !this.trainIn && this.c < ARRIVE) this.cars = 1 + this.lv.gerbong;
      this.fitRooms();
      this.emit('sell', { id });
      return true;
    }
    // Penumpang di meja yang baru saja ditutup pindah ke meja yang masih buka.
    fitRooms() {
      for (const [qs, n] of [[this.cetak, this.count('cetak')], [this.periksa, this.count('periksa')], [this.scan, Math.min(3, this.lv.pindai)]]) {
        for (let i = 2; i >= n; i--) {
          for (const p of qs[i].splice(0)) {
            p.busy = 0;
            if (n) this.shortestPush(qs, n, p);
            else { p.scan = false; p.state = 'lobi'; this.lobi.push(p); this.go(p, GEO.scanDoor, GEO.scanLobby, [0, 0]); }
          }
        }
      }
      for (let i = this.count('gate'); i < 3; i++) if (this.lanes[i]) { const p = this.lanes[i]; this.lanes[i] = null; p.busy = 0; this.gate.unshift(p); }
    }
    shortestPush(qs, n, p) { qs[this.shortest(qs, n, Infinity)].push(p); }

    checkMission() {
      for (;;) {
        const m = missionAt(this.mission);
        if (m.val(this) < m.goal) return;
        this.money += m.reward;
        this.mission++;
        this.rebase();
        this.emit('mission', { text: m.text, reward: m.reward });
      }
    }

    // --- bangkrut ------------------------------------------------------------------
    setRisk(on) { this.risk = on; if (!on) { this.money = Math.max(0, this.money); this.debt = 0; } }
    // Bantuan pusat, sekali saja: aset dipangkas, utang dihapus.
    rescue() {
      if (!this.bankrupt || this.rescued) return false;
      for (const k in UPGRADES) this.lv[k] = isTrack(k) ? Math.max(1, this.lv[k] - 3) : Math.max(0, this.lv[k] - 1);
      this.money = 30000; this.debt = 0; this.sat = Math.max(0.7, this.sat);
      this.rescued = true; this.bankrupt = false;
      this.cars = 1 + this.lv.gerbong;
      this.fitRooms();
      this.emit('sell', {});
      return true;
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
      p.scan = this.rand() < this.scanShare();
      p.vip = this.rand() < this.vipShare();
      this.people.push(p);
      if (!y && this.lv.oleh && this.rand() < 0.3) {
        p.state = 'belanja';
        this.go(p, [270 + side * 14, 706], GEO.lobbyDoor, GEO.shopDoor, [GEO.shop[0] - 20 + (p.id % 4) * 14, GEO.shop[1]]);
        return p;
      }
      this.enterLobby(p);
      if (y) this.go(p, [270, 600]); else this.go(p, [270 + side * 14, 706], GEO.lobbyDoor, [270, 600]);
      return p;
    }

    enterLobby(p) {
      p.state = 'lobi';
      this.lobi.push(p);
    }
    // Tempat duduk untuk penumpang yang lolos pemeriksaan; VIP memakai ruangnya sendiri bila masih ada kursi.
    takeSeat(p) {
      if (p.vip) {
        const v = this.vip.findIndex((x, j) => !x && j < this.vipSeats());
        if (v >= 0) { this.vip[v] = p; p.seat = v; p.room = 'vip'; return VIP_SEATS[v]; }
      }
      const j = this.hall.findIndex((x, k) => !x && k < this.hallCap());
      if (j < 0) return null;
      this.hall[j] = p; p.seat = j; p.room = 'hall';
      return HALL_SEATS[j];
    }
    sitDown(p, at, ...via) {
      p.busy = 0; p.state = 'tunggu'; p.since = this.time;
      p.snackAt = this.lv.kopi && p.room === 'hall' && this.rand() < 0.45 ? this.time + 6 + this.rand() * 10 : 0;
      const [sx, sy] = at;
      if (p.room === 'vip') this.go(p, ...via, [270, 388], [158, 388], [158, GEO.vipDoor[1]], [120, 357], [sx, sy + 10], [sx, sy]);
      else this.go(p, ...via, [270, sy + 9], [sx, sy + 9], [sx, sy]);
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
      const via = p.y < 540 ? p.x > 362 ? [GEO.scanDoor, GEO.scanLobby] : [p.x < 176 ? GEO.kioskDoor : [GEO.checkDoor[0], 505], GEO.kioskDoor] : [];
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
      if (this.bankrupt) return;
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
        if (p.state === 'lobi' || p.state === 'cetak' || p.state === 'periksa' || p.state === 'pindai') p.wait += dt;
      }

      this.stepCounters(dt);
      this.stepHall(dt);
      this.stepGate(dt);
      this.stepDoors(dt);
      this.people = this.people.filter(p => !(p.state === 'pulang' && !p.path.length) && p.state !== 'pergi');
    }

    stepCounters(dt) {
      const nc = this.count('cetak'), np = this.count('periksa');
      // toko oleh-oleh dikunjungi sebelum antre
      for (const p of this.people) {
        if (p.state !== 'belanja' || p.path.length) continue;
        p.busy += dt;
        if (p.busy < 3) continue;
        p.busy = 0;
        if (this.lv.oleh) this.sale(this.giftPrice(), p);
        this.enterLobby(p);
        this.go(p, GEO.shopDoor, [300, 600]);
      }
      this.stepScan(dt);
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
        const at = this.takeSeat(p);
        if (!at) { p.busy = this.svc('periksa'); continue; } // ruang tunggu penuh
        q.shift();
        const out = GEO.desk[i] + (i === 0 ? 26 : -26);
        this.sitDown(p, at, [out, 446], [out, 414], GEO.hallDoor, [270, 392]);
      }

      // kehabisan sabar
      for (const q of [this.lobi, ...this.cetak, ...this.periksa, ...this.scan]) {
        for (const p of q.slice()) if (p.wait > PATIENCE[2] && !p.busy) this.quit(p, q);
      }
    }

    // Jalur cepat: penumpang terdaftar tidak perlu cetak tiket dan pemeriksaan manual.
    stepScan(dt) {
      const n = Math.min(3, this.lv.pindai);
      if (!n) return;
      for (const p of this.lobi.slice()) {
        if (!p.scan || p.y > 655) continue;
        const i = this.shortest(this.scan, n, 4);
        if (i < 0) break;
        this.lobi.splice(this.lobi.indexOf(p), 1);
        this.scan[i].push(p);
        p.state = 'pindai';
        this.go(p, [GEO.scanLobby[0], 552], [GEO.scanLobby[0], 520], GEO.scanDoor, [0, 0]);
      }
      for (let i = 0; i < n; i++) {
        const q = this.scan[i];
        q.forEach((p, j) => this.slot(p, GEO.scan[i], 452 + j * 15));
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < SCAN_TIME) continue;
        if (p.failed === undefined) p.failed = this.rand() < SCAN_FAIL;
        if (p.failed) { // wajah tidak terbaca: ke meja periksa
          const k = this.shortest(this.periksa, this.count('periksa'), 5);
          if (k < 0) continue;
          q.shift(); p.busy = 0; p.scan = false; p.state = 'periksa';
          this.periksa[k].push(p);
          this.emit('scanfail', { x: p.x, y: p.y });
          this.go(p, [GEO.scan[i] + 12, 500], GEO.scanDoor, [350, 512], [0, 0]);
          continue;
        }
        const at = this.takeSeat(p);
        if (!at) { p.busy = SCAN_TIME; continue; }
        q.shift();
        this.sitDown(p, at, [GEO.scan[i] - 14, 446], [380, 428], GEO.scanExit, [380, 388], [270, 388]);
      }
    }

    sale(price, p) {
      const e = Math.round(price / 100) * 100;
      this.money += e; this.shopMoney += e;
      this.emit('snack', { x: p.x, y: p.y, e });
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
            this.sale(this.snackPrice(), p);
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
          for (const p of this.vip) if (p && !p.path.length && (!pick || p.since < pick.since)) pick = p;
          if (!pick) for (const p of this.hall) if (p && p.state === 'tunggu' && !p.path.length && (!pick || p.since < pick.since)) pick = p;
          if (!pick) break;
          const fromVip = pick.room === 'vip';
          (fromVip ? this.vip : this.hall)[pick.seat] = null;
          pick.paidVip = fromVip;
          this.gate.push(pick);
          pick.state = 'gate';
          if (fromVip) this.go(pick, [120, 357], [158, GEO.vipDoor[1]], [158, 388], [270, 388], [0, 0]);
          else this.go(pick, [pick.x, pick.y + 9], [270, pick.y + 9], [0, 0]);
          claimed++;
        }
        for (let i = 0; i < n; i++) {
          const p = this.gate[0];
          if (this.lanes[i] || !p || p.path.length > 1 || p.y > 330) continue;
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
      if (before < ARRIVE && this.c >= ARRIVE) { 
        this.cars = 1 + this.lv.gerbong;
        // Gerbong yang dilepas: antrean di pintunya pindah ke gerbong yang ada.
        for (let d = this.cars * 2; d < 6; d++) for (const p of this.doors[d].slice()) this.toDoor(p, this.pickDoor(), d);
        this.emit('arrive', {});
      }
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
      const vips = riders.filter(p => p.paidVip).length;
      const ticket = Math.round((n + vips * (VIP_FARE - 1)) * this.fare() * (1 + bonus));
      const wages = Math.round(this.wages() * Math.max(0.5, this.c / CYCLE));
      const run = this.runCost(this.cars);
      const refund = this.quits * REFUND + (late ? Math.round(ticket * 0.25) : 0);
      const profit = ticket + this.shopMoney - wages - run - refund;
      const moods = riders.reduce((a, p) => a + (p.wait < PATIENCE[0] ? 1 : p.wait < PATIENCE[1] ? 0.75 : 0.5), 0);
      const seen = n + this.quits;
      let score = seen ? moods / seen : 0.5;
      score += late ? -0.3 : this.holds ? -0.05 : 0.05;
      score = Math.max(0, Math.min(1, score));
      this.sat += (score - this.sat) * 0.15;

      this.money += ticket - wages - run - refund;   // hasil kios sudah masuk saat terjual
      this.report = { n, cap, vips, ticket, shop: this.shopMoney, wages, run, refund, profit };
      this.recent.push([profit, Math.max(this.c, 30)]);
      if (this.recent.length > 4) this.recent.shift();
      const st = this.stats;
      st.trains++; st.pax += n; st.profit += profit;
      if (full) st.full++;
      if (late) { st.late++; st.streak = 0; } else { st.streak++; st.bestStreak = Math.max(st.bestStreak, st.streak); }
      st.bestLoad = Math.max(st.bestLoad, n);
      this.emit('depart', { n, cap, ticket, profit, full, late, held: this.holds, quits: this.quits, sat: this.sat });

      for (const p of riders) p.state = 'berangkat';
      this.leaving = riders; this.leavingT = 0; this.leavingCars = this.cars;
      this.carSeats = [0, 1, 2].map(() => new Array(CAR_SEATS).fill(null));
      for (const q of this.doors) for (const p of q) p.busy = 0;
      this.trainIn = false; this.c = 0; this.holds = 0; this.quits = 0; this.shopMoney = 0;
      this.checkMission();
      this.checkDebt();
    }
    checkDebt() {
      if (this.money >= 0) { this.debt = 0; return; }
      if (!this.risk) { this.money = 0; this.debt = 0; return; }
      this.debt++;
      if (this.debt > DEBT_TRAINS) { this.bankrupt = true; this.emit('bankrupt', {}); }
      else this.emit('debt', { left: DEBT_TRAINS + 1 - this.debt });
    }
  }

  function fmt(x) {
    x = Math.round(x);
    if (x < 0) return '-' + fmt(-x);
    if (x >= 1e9) return (x / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (x >= 1e6) return (x / 1e6).toFixed(2).replace('.', ',') + ' jt';
    if (x >= 1e5) return Math.round(x / 1e3) + ' rb';
    if (x >= 1e3) return (Math.round(x / 100) / 10).toString().replace('.', ',') + ' rb';
    return String(x);
  }

  return { W, H, CYCLE, ARRIVE, GATE_OPEN, SLIDE, HOLD_STEP, HOLD_MAX, CAR_SEATS, MAX_CARS, FARE, PATIENCE, GEO, HALL_SEATS, carSeat, doorX, UPGRADES, TRACKS, MAX_LEVEL, CLASSES, VIP_SEATS, DEBT_TRAINS, SCAN_TIME, MISSIONS, missionAt, isTrack, Game, fmt };
});
