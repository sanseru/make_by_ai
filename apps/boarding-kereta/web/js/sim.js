/*
 * Boarding Kereta: logika permainan murni (tanpa tampilan), bisa dites di Node.
 * Penumpang adalah agen: datang -> cetak boarding pass -> periksa tiket -> ruang tunggu
 * -> gate peron -> antre pintu gerbong -> duduk -> kereta berangkat.
 * Koordinat dunia 540 x 740 dipakai bersama oleh logika dan tampilan. Peron tambahan ada di atasnya, tiap PLAT_GAP.
 * Satu stasiun dijalankan penuh; stasiun lain memberi pemasukan dari hitungan `estimate`.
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
  const MAX_PLATS = 4;
  const PLAT_GAP = 225;        // jarak antar peron di layar
  const MAX_DESKS = 6;
  const FARE = 2500;
  const PATIENCE = [60, 90, 120]; // kuning, merah, pulang
  const START_MONEY = 10000;
  const DEBT_TRAINS = 3;       // utang harus lunas dalam sekian keberangkatan

  // Satu tabel untuk semua tahap: berapa orang yang sanggup dilayani per kereta (90 detik) pada tiap level.
  // Level yang sama di semua tahap berarti stasiun seimbang. Meja baru dibuka di level pada DESK_AT.
  const CAP = [0, 12, 14, 16, 18, 21, 25, 28, 32, 36, 41, 46, 51, 56, 61, 66];
  for (let l = 16; l <= 33; l++) CAP.push(Math.round(66 * Math.pow(1.08, l - 15))); // level 33 cukup untuk 4 peron penuh
  const DESK_AT = [6, 11, 17, 22, 27]; // level yang membuka meja ke-2 sampai ke-6
  const MAX_LEVEL = CAP.length - 1;
  const TRACKS = ['promo', 'cetak', 'periksa', 'tunggu', 'gate'];
  const WINDOW = { cetak: CYCLE, periksa: CYCLE, gate: 42 };
  const STEP_ASIDE = 0.25;     // jeda antar penumpang di meja
  const SPARE = 1.15;          // kelonggaran supaya antrean tidak menumpuk saat semua tahap selevel
  const DOOR_TIME = 2.7;
  const SCAN_TIME = 2.2;
  const SCAN_FAIL = 0.08;
  const VIP_FARE = 3;
  const CLASSES = ['Ekonomi', 'Ekonomi Premium', 'Bisnis', 'Eksekutif', 'Luxury'];
  // Biaya operasional per kereta
  const WAGE = 200;            // per orang kapasitas, tiap ruang layanan
  const RUN_COST = 10000;      // per gerbong
  const REFUND = 1500;         // per penumpang yang pulang karena antre
  const MANAGER_COST = 500000;
  const BRANCH = 0.8;          // stasiun yang tidak sedang dibuka menghasilkan 80% dari perkiraan
  const AWAY_RATE = 0.5;       // saat aplikasi ditutup
  const AWAY_MAX = 4 * 3600;

  // Kota tujuan. k mengalikan semua harga, tiket, dan biaya di stasiun itu. Setelah daftar habis, cabang baru terus dibuat.
  const CITIES = [
    ['Yogyakarta', 'Indonesia', '#17635f', '#c5533a'], ['Bandung', 'Indonesia', '#2d5b9a', '#b8653f'], ['Surabaya', 'Indonesia', '#a8432e', '#8f4a2a'],
    ['Jakarta', 'Indonesia', '#c26a12', '#7d4a3a'], ['Kuala Lumpur', 'Malaysia', '#1f4f8f', '#3f7f8f'], ['Bangkok', 'Thailand', '#7a3f8f', '#c98a2b'],
    ['Mumbai', 'India', '#b0441f', '#9c5a7a'], ['Tokyo', 'Jepang', '#2f7f5a', '#4b5d78'], ['Istanbul', 'Turki', '#8f2f3f', '#3f7fa0'],
    ['Paris', 'Prancis', '#2f4f7f', '#6f7f8f'], ['London', 'Inggris', '#a02f35', '#5f5048'], ['New York', 'Amerika Serikat', '#44566a', '#a0583f'],
  ];
  const SITE_STEP = 3;         // tiap kota baru bernilai 3 kali kota sebelumnya
  function siteAt(i) {
    const c = CITIES[i % CITIES.length], round = Math.floor(i / CITIES.length);
    return { name: c[0] + (round ? ' ' + (round + 1) : ''), country: c[1], loco: c[2], roof: c[3], k: Math.pow(SITE_STEP, i), open: i ? 4e6 * Math.pow(SITE_STEP * 1.1, i - 1) : 0 };
  }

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
  const STAIR = { down: 340, up: 200 }; // tangga ke terowongan di peron 1, dan tangga keluar di peron lain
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

  const trackCost = l => 2600 * Math.pow(1.25, Math.min(l, 15) - 1) * Math.pow(1.15, Math.max(0, l - 15)) * (DESK_AT.includes(l + 1) ? 1.6 : 1);
  // Setelah kelas Luxury dan level 8, kelas dan kios tetap bisa naik: nilainya bertambah tanpa batas praktis.
  const ENDLESS = 99;
  const UPGRADES = {
    promo:   { tab: 'stasiun', name: 'Promo tiket', max: MAX_LEVEL, cost: trackCost },
    cetak:   { tab: 'stasiun', name: 'Cetak tiket', max: MAX_LEVEL, cost: trackCost },
    periksa: { tab: 'stasiun', name: 'Periksa tiket', max: MAX_LEVEL, cost: trackCost },
    tunggu:  { tab: 'stasiun', name: 'Ruang tunggu', max: MAX_LEVEL, cost: trackCost },
    gate:    { tab: 'stasiun', name: 'Gate peron', max: MAX_LEVEL, cost: trackCost },
    gerbong: { tab: 'kereta', name: 'Sambung gerbong', max: MAX_CARS - 1, cost: l => 40000 * Math.pow(2.5, l) },
    peron:   { tab: 'kereta', name: 'Bangun peron', max: MAX_PLATS - 1, cost: l => 600000 * Math.pow(2.2, l) },
    kelas:   { tab: 'kereta', name: 'Kelas gerbong', max: ENDLESS, cost: l => 150000 * Math.pow(2.4, Math.min(l, 4)) * Math.pow(1.7, Math.max(0, l - 4)) },
    kopi:    { tab: 'ruang', name: 'Kopi & roti', max: ENDLESS, cost: l => (l ? 20000 * Math.pow(1.4, l) : 45000) },
    pindai:  { tab: 'ruang', name: 'Pindai wajah', max: 5, cost: l => 70000 * Math.pow(1.7, l) },
    oleh:    { tab: 'ruang', name: 'Oleh-oleh', max: ENDLESS, cost: l => (l ? 28000 * Math.pow(1.4, l) : 80000) },
    vip:     { tab: 'ruang', name: 'Ruang VIP', max: 5, cost: l => 120000 * Math.pow(1.6, l) },
  };
  const isTrack = id => TRACKS.includes(id);

  // go: yang dibuka saat misi diketuk (id upgrade, 'manajer', 'kota', atau 'saran').
  const MISSIONS = [
    { text: 'Berangkatkan kereta pertama', reward: 5000, goal: 1, val: g => g.stats.trains },
    { text: 'Beli 3 upgrade', go: 'saran', reward: 6000, goal: 3, val: g => g.stats.bought },
    { text: 'Isi minimal 90% kursi', reward: 10000, goal: 1, val: g => g.stats.full },
    { text: 'Sambung gerbong ke-2', go: 'gerbong', reward: 15000, goal: 1, val: g => g.lv.gerbong },
    { text: 'Berangkat tepat waktu 5 kali beruntun', reward: 20000, goal: 5, val: g => g.stats.bestStreak },
    { text: 'Buka kios kopi & roti', go: 'kopi', reward: 20000, goal: 1, val: g => g.lv.kopi },
    { text: 'Sambung gerbong ke-3', go: 'gerbong', reward: 40000, goal: 2, val: g => g.lv.gerbong },
    { text: 'Isi 57 kursi dalam satu kereta', reward: 60000, goal: 57, val: g => g.stats.bestLoad },
    { text: 'Buka pindai wajah', go: 'pindai', reward: 40000, goal: 1, val: g => g.lv.pindai },
    { text: 'Buka toko oleh-oleh', go: 'oleh', reward: 40000, goal: 1, val: g => g.lv.oleh },
    { text: 'Buka ruang VIP', go: 'vip', reward: 60000, goal: 1, val: g => g.lv.vip },
    { text: 'Naikkan kelas gerbong ke Bisnis', go: 'kelas', reward: 80000, goal: 2, val: g => g.lv.kelas },
    { text: 'Bangun peron ke-2', go: 'peron', reward: 150000, goal: 1, val: g => g.best('peron') },
    { text: 'Pekerjakan manajer', go: 'manajer', reward: 150000, goal: 1, val: g => (g.manager ? 1 : 0) },
    { text: 'Bangun peron ke-3', go: 'peron', reward: 400000, goal: 2, val: g => g.best('peron') },
    { text: 'Buka stasiun kedua', go: 'kota', reward: 1000000, goal: 2, val: g => g.sites.length },
    { text: 'Buka stasiun ke-3', go: 'kota', reward: 4000000, goal: 3, val: g => g.sites.length },
    { text: 'Buka stasiun ke-4', go: 'kota', reward: 15000000, goal: 4, val: g => g.sites.length },
    { text: 'Buka stasiun di luar negeri', go: 'kota', reward: 60000000, goal: 5, val: g => g.sites.length },
  ];
  const OLD_MISSIONS = 12;     // jumlah misi tetap di v0.2
  // Setelah misi tetap habis, misi berikutnya dibuat terus dan makin besar.
  function missionAt(i, scale) {
    scale = scale || 1;
    if (i < MISSIONS.length) return MISSIONS[i];
    const k = i - MISSIONS.length, n = 1 + Math.floor(k / 3);
    const since = key => g => g.stats[key] - g.mBase[key];
    return [
      { text: `Layani ${200 + 100 * n} penumpang`, reward: (60000 + 30000 * n) * scale, goal: 200 + 100 * n, val: since('pax') },
      { text: `Berangkatkan ${2 + n} kereta penuh`, reward: (60000 + 40000 * n) * scale, goal: 2 + n, val: since('full') },
      { text: `Kumpulkan laba Rp ${fmt((400000 + 300000 * n) * scale)}`, reward: (80000 + 40000 * n) * scale, goal: (400000 + 300000 * n) * scale, money: true, val: since('profit') },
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

  const freshLv = () => { const lv = {}; for (const k in UPGRADES) lv[k] = isTrack(k) ? 1 : 0; return lv; };
  const cleanLv = raw => {
    const lv = freshLv();
    for (const k in lv) {
      const x = raw && raw[k];
      if (typeof x === 'number' && isFinite(x)) lv[k] = Math.max(lv[k], Math.min(UPGRADES[k].max, Math.floor(x)));
    }
    return lv;
  };
  const cleanRecent = r => (Array.isArray(r) ? r.filter(x => Array.isArray(x) && x.length === 2 && isFinite(x[0]) && x[1] > 0).slice(-16) : []);

  class Game {
    constructor(save, seed) {
      this.rand = rng32(seed === undefined ? (Date.now() & 0x7fffffff) : seed);
      let s = save && [1, 2, 3].includes(save.v) ? save : {};
      if (s.v === 1) s = fromV1(s);
      const num = (x, d) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : d);
      this.money = typeof s.money === 'number' && isFinite(s.money) ? s.money : START_MONEY;
      this.auto = !!s.auto;
      this.risk = s.risk === undefined ? !this.auto : !!s.risk;   // bisa bangkrut
      // Satu entri per stasiun yang sudah dibuka. this.lv dan this.sat selalu milik stasiun yang sedang dibuka.
      const raw = Array.isArray(s.sites) && s.sites.length ? s.sites : [{ lv: s.lv, sat: s.sat, recent: s.recent }];
      this.sites = raw.map(x => ({ lv: cleanLv(x && x.lv), sat: Math.min(1, num(x && x.sat, 0.8)), recent: cleanRecent(x && x.recent) }));
      this.site = Math.min(this.sites.length - 1, Math.floor(num(s.site, 0)));
      this.lv = this.sites[this.site].lv;
      this.sat = this.sites[this.site].sat;
      this.recent = this.sites[this.site].recent;
      this.manager = !!s.manager;
      this.managerOn = !!s.manager && s.managerOn !== false;
      this.stats = { trains: 0, bought: 0, full: 0, streak: 0, bestStreak: 0, bestLoad: 0, pax: 0, late: 0, profit: 0 };
      for (const k in this.stats) this.stats[k] = s.stats && isFinite(s.stats[k]) ? Number(s.stats[k]) : 0;
      this.mission = Math.floor(num(s.mission, 0));
      if (s.v === 2) this.mission = Math.min(this.mission, OLD_MISSIONS);
      this.mBase = Object.assign({ pax: 0, full: 0, profit: 0, k: 1 }, s.mBase);
      if (!s.mBase || s.v !== 3) this.rebase();
      this.debt = Math.floor(num(s.debt, 0));
      this.rescued = !!s.rescued;
      this.bankrupt = !!s.bankrupt;
      this.report = null;

      this.time = 0;
      this.nextId = 1;
      this.events = [];
      this.branchT = 0;
      this.managerT = 0;
      this.resetFloor();
    }

    // Kosongkan lantai stasiun dan siapkan jadwal tiap peron.
    resetFloor() {
      const lines = n => Array.from({ length: n }, () => []);
      this.people = [];
      this.lobi = [];
      this.cetak = lines(MAX_DESKS);
      this.periksa = lines(MAX_DESKS);
      this.scan = lines(MAX_DESKS);
      this.hall = new Array(HALL_SEATS.length).fill(null);
      this.vip = new Array(VIP_SEATS.length).fill(null);
      this.gate = [];
      this.lanes = new Array(MAX_DESKS).fill(null);
      this.focus = 0;
      this.plats = [];
      for (let i = 0; i <= this.lv.peron; i++) this.addPlat(ARRIVE - 14 + CYCLE * i / (1 + this.lv.peron));
      this.quits = 0;
      this.shopMoney = 0;
      this.spawnT = 2;
      this.lastDepart = this.time;
      for (let i = 0; i < 8; i++) this.spawn(480 + i * 12);
    }
    addPlat(c) {
      const pl = {
        i: this.plats.length, c, holds: 0, cars: 1, trainIn: c >= ARRIVE + SLIDE, adj: 0, last: this.time - c,
        doors: [[], [], [], [], [], []], carSeats: [0, 1, 2].map(() => new Array(CAR_SEATS).fill(null)),
        leaving: [], leavingT: 0, leavingCars: 0,
      };
      this.plats.push(pl);
      pl.cars = this.trainLen();
      return pl;
    }
    // Peron yang sedang dipilih pemain.
    get pl() { return this.plats[this.focus]; }
    get doors() { return this.pl.doors; }
    get carSeats() { return this.pl.carSeats; }
    get cars() { return this.pl.cars; }
    set cars(n) { this.pl.cars = n; }
    get c() { return this.pl.c; }
    get holds() { return this.pl.holds; }
    get trainIn() { return this.pl.trainIn; }

    rebase() { this.mBase = { pax: this.stats.pax, full: this.stats.full, profit: this.stats.profit, k: siteAt(this.sites.length - 1).k }; }
    save() {
      this.stash();
      return { v: 3, money: Math.round(this.money), auto: this.auto, risk: this.risk, debt: this.debt, rescued: this.rescued, bankrupt: this.bankrupt, mBase: this.mBase, stats: this.stats, mission: this.mission, site: this.site, sites: this.sites, manager: this.manager, managerOn: this.managerOn };
    }
    stash() { const x = this.sites[this.site]; x.lv = this.lv; x.sat = this.sat; x.recent = this.recent; }

    emit(type, data) { this.events.push(Object.assign({ type }, data)); }
    drain() { const e = this.events; this.events = []; return e; }

    // --- angka turunan ---------------------------------------------------------
    cap(k, l) { return CAP[l === undefined ? this.lv[k] : l]; }
    count(k, l) { l = l === undefined ? this.lv[k] : l; return 1 + DESK_AT.filter(x => l >= x).length; }
    svc(k) { return k === 'naik' ? DOOR_TIME : k === 'pindai' ? SCAN_TIME : Math.max(0.3, this.count(k) * this.window(k) / (this.cap(k) * (k === 'gate' ? 1.7 : SPARE)) - STEP_ASIDE); }
    // Dengan beberapa peron, gate terbuka lebih lama karena jadwalnya bergantian.
    window(k) { return k === 'gate' && this.lv.peron ? 63 : WINDOW[k]; }
    // Kursi maksimal 40. Di atas itu, peron yang bergantian membuat kursi lebih cepat kosong.
    hallCap(l) { return Math.min(HALL_SEATS.length, Math.round(this.cap('tunggu', l) * 0.6)); }
    get k() { return siteAt(this.site).k; }
    seatsMax() { return (1 + this.lv.gerbong) * (1 + this.lv.peron) * CAR_SEATS; }
    // Orang per menit. Tiket yang dijual tidak melebihi kursi kereta, jadi antrean tidak menumpuk tanpa akhir.
    arrivals(l) { return Math.min(this.cap('promo', l) * (0.65 + 0.4 * this.sat), this.seatsMax() * 0.95) * 60 / CYCLE; }
    // Panjang kereta menyesuaikan jumlah penumpang bila peron lebih dari satu.
    trainLen() {
      const max = 1 + this.lv.gerbong, P = 1 + this.lv.peron;
      if (P === 1) return max;
      const flow = Math.min(...TRACKS.map(k => this.cap(k)));
      return Math.max(1, Math.min(max, Math.ceil(flow / P / CAR_SEATS - 0.1)));
    }
    pos(k, i) {
      const n = k === 'pindai' ? this.scanners() : this.count(k);
      const a = { cetak: GEO.kiosk, periksa: GEO.desk, gate: GEO.lane, pindai: GEO.scan }[k];
      if (n <= 3) return a[i];
      const [x0, x1] = { cetak: [44, 156], periksa: [193, 347], gate: [270 - 13 * (n - 1), 270 + 13 * (n - 1)], pindai: [390, 490] }[k];
      return x0 + (x1 - x0) * i / (n - 1);
    }
    scanners() { return Math.min(5, this.lv.pindai); }
    best(k) { return Math.max(...this.sites.map((x, i) => (i === this.site ? this.lv : x.lv)[k])); }
    currentMission() { return missionAt(this.mission, this.mBase.k); }
    scanShare(l) { return 0.12 * (l === undefined ? this.lv.pindai : l); }
    vipShare(l) { return 0.04 * (l === undefined ? this.lv.vip : l); }
    vipSeats(l) { return 2 * (l === undefined ? this.lv.vip : l); }
    fare(l) { return this.k * FARE * (1 + 0.3 * (l === undefined ? this.lv.kelas : l)); }
    // Biaya untuk satu keberangkatan: gaji tiap ruang mengikuti kapasitasnya, kereta mengikuti jumlah dan kelas gerbong.
    wages() {
      return this.k * (['cetak', 'periksa', 'tunggu', 'gate'].reduce((a, k) => a + WAGE * this.cap(k), 0)
        + 1500 * (this.lv.kopi + this.lv.oleh) + 3000 * this.lv.pindai + 5000 * this.lv.vip);
    }
    runCost(cars) { return this.k * RUN_COST * (cars === undefined ? 1 + this.lv.gerbong : cars) * (1 + 0.2 * this.lv.kelas); }
    seatTotal(pl) { return (pl || this.pl).cars * CAR_SEATS; }
    aboard(w, pl) {
      pl = pl || this.pl;
      const n = i => pl.carSeats[i].reduce((a, p) => a + (p ? 1 : 0), 0);
      if (w !== undefined) return n(w);
      let t = 0; for (let i = 0; i < pl.cars; i++) t += n(i); return t;
    }
    onPlatform(pl) { return (pl || this.pl).doors.reduce((a, d) => a + d.length, 0); }
    boarding(pl) { pl = pl || this.pl; return pl.trainIn && pl.c >= GATE_OPEN; }
    departAt(pl) { return CYCLE + (pl || this.pl).holds * HOLD_STEP; }
    timeLeft(pl) { pl = pl || this.pl; return Math.max(0, this.departAt(pl) - pl.c); }
    // Peron yang paling dulu berangkat.
    nextPlat() { return this.plats.reduce((a, b) => (this.timeLeft(b) < this.timeLeft(a) ? b : a)); }
    fullBonus() { return this.auto ? 0.10 : 0.25; }
    snackPrice(l) { return this.k * 2500 * Math.pow(1.1, (l === undefined ? this.lv.kopi : l) - 1); }
    giftPrice(l) { return this.k * 4500 * Math.pow(1.1, (l === undefined ? this.lv.oleh : l) - 1); }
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
        promo: this.cap('promo') * (0.65 + 0.4 * this.sat),
        cetak: this.cap('cetak') / (1 - f),
        periksa: this.cap('periksa') / (1 - f * (1 - SCAN_FAIL)),
        tunggu: this.cap('tunggu') + this.vipSeats() * 0.5,
        gate: this.cap('gate'),
        gerbong: this.seatsMax(),
      };
    }
    bottleneck() {
      const c = this.capacities();
      return Object.keys(c).reduce((a, k) => (c[k] < c[a] ? k : a));
    }
    // Menit sampai harga upgrade kembali dari tambahan laba.
    payback(id) {
      const a = this.estimate(this.site), lv = this.lv;
      this.lv = Object.assign({}, lv, { [id]: lv[id] + 1 });
      const gain = this.estimate(this.site) - a;
      this.lv = lv;
      return gain > 0 ? this.cost(id) / gain : Infinity;
    }
    // Upgrade yang paling membantu sekarang: tambahan nilai yang cepat balik modal, lalu tahap terlemah, lalu gerbong dan peron.
    suggest() {
      const c = this.capacities(), low = this.bottleneck();
      const extra = ['kopi', 'kelas', 'oleh', 'pindai', 'vip'].filter(k => !this.maxed(k)).map(k => [k, this.payback(k)]).sort((a, b) => a[1] - b[1]);
      const want = this.currentMission().go; // upgrade yang diminta misi didahulukan bila uangnya longgar
      if (this.lv.gerbong && UPGRADES[want] && !isTrack(want) && want !== 'gerbong' && !this.maxed(want) && this.cost(want) <= this.money * 0.6) return want;
      if (this.lv.gerbong && extra[0] && extra[0][1] < 5) return extra[0][0];
      const cheapNew = extra.find(([k]) => !this.lv[k] && this.cost(k) < this.money * 0.2); // ruang baru yang sudah murah layak dibuka
      if (cheapNew) return cheapNew[0];
      if (low !== 'gerbong' && !this.maxed(low)) return low;
      if (low === 'gerbong') {
        // Gerbong atau peron baru hanya layak bila tahap lain sudah sanggup mengisinya sebagian.
        const more = !this.maxed('gerbong') ? 'gerbong' : !this.maxed('peron') ? 'peron' : null;
        if (more && Math.min(...TRACKS.map(k => c[k])) >= c.gerbong * (more === 'peron' ? 1.05 : 1.15)) return more;
        const t = more && TRACKS.filter(k => !this.maxed(k)).sort((a, b) => c[a] - c[b])[0];
        if (t) return t;
      }
      return extra.length ? extra[0][0] : null;
    }

    cost(id) { return Math.round(this.k * UPGRADES[id].cost(this.lv[id]) / 100) * 100; }
    maxed(id) { return this.lv[id] >= UPGRADES[id].max; }
    buy(id) {
      if (!UPGRADES[id] || this.maxed(id)) return false;
      const c = this.cost(id);
      if (this.money < c) return false;
      this.money -= c;
      this.lv[id]++;
      this.stats.bought++;
      this.emit('buy', { id, desk: isTrack(id) && id !== 'promo' && id !== 'tunggu' && this.count(id) > this.count(id, this.lv[id] - 1) });
      if (id === 'peron') { const a = this.plats[0]; this.addPlat((((a.c - CYCLE * this.lv.peron / (1 + this.lv.peron)) % CYCLE) + CYCLE) % CYCLE); }
      if (id === 'gerbong') this.refit();
      this.checkMission();
      return true;
    }

    // Hemat biaya: turunkan satu level dan terima kembali sebagian harganya.
    canSell(id) { return id !== 'peron' && this.lv[id] > (isTrack(id) ? 1 : 0); }
    sellValue(id) { return Math.round(this.k * UPGRADES[id].cost(this.lv[id] - 1) * 0.4 / 100) * 100; }
    sell(id) {
      if (!this.canSell(id)) return false;
      this.money += this.sellValue(id);
      this.lv[id]--;
      if (this.money >= 0) this.debt = 0;
      if (id === 'gerbong') this.refit();
      this.fitRooms();
      this.emit('sell', { id });
      return true;
    }
    // Kereta yang belum tiba langsung memakai jumlah gerbong yang baru.
    refit() { for (const pl of this.plats) if (!pl.trainIn && pl.c < ARRIVE) pl.cars = this.trainLen(); }
    // Penumpang di meja yang baru saja ditutup pindah ke meja yang masih buka.
    fitRooms() {
      for (const [qs, n] of [[this.cetak, this.count('cetak')], [this.periksa, this.count('periksa')], [this.scan, this.scanners()]]) {
        for (let i = MAX_DESKS - 1; i >= n; i--) {
          for (const p of qs[i].splice(0)) {
            p.busy = 0;
            if (n) this.shortestPush(qs, n, p);
            else { p.scan = false; p.state = 'lobi'; this.lobi.push(p); this.go(p, GEO.scanDoor, GEO.scanLobby, [0, 0]); }
          }
        }
      }
      for (let i = this.count('gate'); i < MAX_DESKS; i++) if (this.lanes[i]) { const p = this.lanes[i]; this.lanes[i] = null; p.busy = 0; this.gate.unshift(p); }
    }
    shortestPush(qs, n, p) { qs[this.shortest(qs, n, Infinity)].push(p); }

    checkMission() {
      for (;;) {
        const m = this.currentMission();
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
      // Semua ruang disamakan dan gerbong disesuaikan, supaya stasiun yang timpang tidak langsung bangkrut lagi.
      const even = Math.max(1, Math.round(TRACKS.reduce((a, k) => a + this.lv[k], 0) / TRACKS.length) - 2);
      for (const k of TRACKS) this.lv[k] = even;
      for (const k of ['kelas', 'kopi', 'pindai', 'oleh', 'vip']) this.lv[k] = Math.max(0, this.lv[k] - 1);
      this.lv.gerbong = Math.min(this.lv.gerbong, Math.ceil(this.cap('promo') / CAR_SEATS) - 1);
      this.money = 30000 * this.k; this.debt = 0; this.sat = Math.max(0.7, this.sat);
      this.rescued = true; this.bankrupt = false;
      for (const pl of this.plats) pl.cars = this.trainLen();
      this.fitRooms();
      this.emit('sell', {});
      return true;
    }

    // --- stasiun lain ------------------------------------------------------------------
    // Jalankan fn seolah-olah stasiun i yang sedang dibuka.
    at(i, fn) {
      if (i === this.site) return fn();
      const keep = [this.site, this.lv, this.sat], x = this.sites[i];
      this.site = i; this.lv = x.lv; this.sat = x.sat;
      try { return fn(); } finally { [this.site, this.lv, this.sat] = keep; }
    }
    // Laba per menit bila stasiun berjalan lancar, dihitung dari kapasitas saja.
    estimate(i) {
      return this.at(i, () => {
        const c = this.capacities(), P = 1 + this.lv.peron, seats = this.trainLen() * P * CAR_SEATS;
        const n = Math.min(...Object.values(c), seats) * 0.96;
        const vips = Math.min(n * this.vipShare(), this.vipSeats() * P);
        const ticket = (n + vips * (VIP_FARE - 1)) * this.fare() * (n >= seats * 0.9 ? 1 + this.fullBonus() : 1);
        const shop = (this.lv.kopi ? (n - vips) * 0.45 * this.snackPrice() : 0) + (this.lv.oleh ? n * 0.3 * this.giftPrice() : 0);
        return (ticket + shop - this.wages() - this.runCost(this.trainLen()) * P) * 60 / CYCLE;
      });
    }
    branchIncome(i) { return Math.max(0, this.estimate(i)) * BRANCH; }
    branchesPerMin() { let t = 0; for (let i = 0; i < this.sites.length; i++) if (i !== this.site) t += this.branchIncome(i); return t; }
    canOpen() { return this.money >= siteAt(this.sites.length).open; }
    openSite() {
      const i = this.sites.length, s = siteAt(i);
      if (this.money < s.open) return false;
      this.money -= s.open;
      const lv = freshLv();
      for (const k of TRACKS) lv[k] = 6;
      this.sites.push({ lv, sat: 0.85, recent: [] });
      this.emit('site', { i });
      this.checkMission();
      return true;
    }
    // Pindah ke stasiun lain. Lantainya dijalankan dulu satu putaran supaya tidak kosong; uang dan statistik tidak ikut berubah.
    visit(i) {
      if (i === this.site || !this.sites[i] || this.bankrupt) return false;
      this.stash();
      const x = this.sites[i];
      this.site = i; this.lv = x.lv; this.sat = x.sat; this.recent = x.recent;
      this.report = null;
      this.resetFloor();
      const keep = { money: this.money, sat: this.sat, debt: this.debt, mission: this.mission, mBase: this.mBase, stats: Object.assign({}, this.stats), recent: this.recent.slice(), events: this.events, managerOn: this.managerOn, risk: this.risk };
      this.managerOn = false; this.risk = false; this.events = []; this.warm = true;
      this.update(CYCLE);
      Object.assign(this, keep);
      this.warm = false;
      this.quits = 0; this.shopMoney = 0; this.report = null;
      return true;
    }
    hireManager() {
      if (this.manager || this.money < MANAGER_COST) return false;
      this.money -= MANAGER_COST;
      this.manager = this.managerOn = true;
      this.checkMission();
      return true;
    }
    // Manajer membeli upgrade yang disarankan di semua stasiun, dan selalu menyisakan uang.
    manage() {
      let best = null;
      for (let i = 0; i < this.sites.length; i++) {
        this.at(i, () => {
          const id = this.suggest();
          if (!id) return;
          const c = this.cost(id), keep = isTrack(id) || id === 'gerbong' || id === 'peron' ? 0.8 : 0.3;
          if (c <= this.money * keep && (!best || c < best.c)) best = { i, id, c };
        });
      }
      if (!best) return;
      if (best.i === this.site) { this.buy(best.id); return; }
      this.money -= best.c;
      this.sites[best.i].lv[best.id]++;
      this.stats.bought++;
      this.checkMission();
    }
    // Pemasukan selama aplikasi ditutup.
    away(sec) {
      if (this.bankrupt || !(sec > 60)) return 0;
      const e = Math.round((this.branchesPerMin() + this.branchIncome(this.site)) * AWAY_RATE * Math.min(sec, AWAY_MAX) / 60);
      this.money += e;
      if (this.money >= 0) this.debt = 0;
      return e;
    }

    // --- tindakan boarding --------------------------------------------------------
    canHold() { return this.boarding() && this.holds < HOLD_MAX; }
    hold() {
      if (!this.canHold()) return false;
      this.pl.holds++;
      this.emit('hold', { n: this.pl.holds });
      return true;
    }
    canDepart() { return this.boarding() && this.aboard() > 0; }
    departNow() {
      if (!this.canDepart()) return false;
      this.depart(this.pl);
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
      for (const p of moved) this.toDoor(this.pl, p, to, from);
      return moved.length;
    }
    freeSeats(w, pl) { return (pl || this.pl).carSeats[w].reduce((a, p) => a + (p ? 0 : 1), 0); }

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
        const [tx, ty, under] = p.path[0];
        p.under = !!under; // lewat terowongan antar peron, tidak terlihat
        const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
        if (d > 0.1) p.dir = Math.atan2(dy, dx);
        if (d <= left) { p.x = tx; p.y = ty; p.path.shift(); left -= d; p.under = false; }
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

    pickDoor(pl) {
      const doors = [];
      for (let d = 0; d < pl.cars * 2; d++) doors.push(d);
      const load = d => pl.doors[d].length;
      const room = w => this.freeSeats(w, pl) - pl.doors[w * 2].length - pl.doors[w * 2 + 1].length;
      const open = doors.filter(d => room(d >> 1) > 0);
      const from = open.length ? open : doors;
      if (this.auto) return from.reduce((a, d) => (load(d) - room(d >> 1) * 0.02 < load(a) - room(a >> 1) * 0.02 ? d : a));
      // Tanpa petugas otomatis, penumpang cenderung memilih pintu terdekat dari gate yang gerbongnya masih punya tempat.
      const list = from;
      const w = list.map(d => 1 / (Math.abs(doorX(d) - 270) + 60));
      let r = this.rand() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
      return list[list.length - 1];
    }
    toDoor(pl, p, d, from) {
      if (from !== undefined) pl.doors[from].splice(pl.doors[from].indexOf(p), 1);
      pl.doors[d].push(p);
      p.plat = pl.i;
      const dy = -PLAT_GAP * pl.i;
      p.state = 'pintu'; p.door = d; p.stuck = 0; p.busy = 0;
      if (from === undefined && pl.i) this.go(p, [p.x, 240], [STAIR.down, 236], [STAIR.down, 226], [STAIR.up, 236 + dy, true], [doorX(d), 236 + dy]);
      else if (from === undefined) this.go(p, [p.x, 236], [doorX(d), 236]);
      else {
        // Yang masih di terowongan keluar lewat tangga dulu, baru ke pintu yang baru.
        const out = p.path.findIndex(q => q[2]);
        this.go(p, ...p.path.slice(0, out + 1), [doorX(d), out < 0 ? Math.min(232 + dy, p.y + 14) : 236 + dy]);
      }
      const i = pl.doors[d].length - 1;
      p.path.push(this.doorSlot(d, i, pl));
    }
    doorSlot(d, i, pl) {
      const col = Math.floor(i / 6), side = d % 2 ? -1 : 1;
      return [doorX(d) + col * 14 * side, GEO.platformY + (i % 6) * 14 - PLAT_GAP * pl.i];
    }

    // --- langkah waktu ----------------------------------------------------------------
    update(dt) {
      while (dt > 0) { const s = Math.min(dt, 0.1); this.step(s); dt -= s; }
    }

    step(dt) {
      if (this.bankrupt) return;
      this.time += dt;
      for (const pl of this.plats) this.stepTrain(pl, dt);
      if (!this.warm) this.stepBusiness(dt);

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

    stepBusiness(dt) {
      if (this.sites.length > 1) {
        if ((this.branchT -= dt) <= 0) { this.branchT = 5; this.branchRate = this.branchesPerMin(); }
        this.money += this.branchRate * dt / 60;
      }
      if (this.managerOn && (this.managerT -= dt) <= 0) { this.managerT = 1.5; this.manage(); }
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
        this.go(p, [GEO.kioskDoor[0], 552], GEO.kioskDoor, [this.pos('cetak', i), 518], [0, 0]);
      }
      this.lobi.forEach((p, i) => this.slot(p, ...this.lobbySlot(i)));
      this.rebalance(this.cetak, nc, 3);
      this.rebalance(this.periksa, np, 2);

      for (let i = 0; i < nc; i++) {
        const q = this.cetak[i];
        q.forEach((p, j) => this.slot(p, this.pos('cetak', i), 450 + j * 14));
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < this.svc('cetak')) continue;
        const k = this.shortest(this.periksa, np, 5);
        if (k < 0) { p.busy = this.svc('cetak'); continue; } // terhalang: antrean periksa penuh
        q.shift();
        p.busy = 0; p.state = 'periksa';
        this.periksa[k].push(p);
        this.go(p, [this.pos('cetak', i) + (nc > 3 ? 11 : 18), 462], [GEO.checkDoor[0] - 12, GEO.checkDoor[1]], [GEO.checkDoor[0] + 12, GEO.checkDoor[1]], [0, 0]);
      }

      for (let i = 0; i < np; i++) {
        const q = this.periksa[i];
        q.forEach((p, j) => this.slot(p, this.pos('periksa', i), 446 + j * 14));
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < this.svc('periksa')) continue;
        const at = this.takeSeat(p);
        if (!at) { p.busy = this.svc('periksa'); continue; } // ruang tunggu penuh
        q.shift();
        const out = this.pos('periksa', i) + (np > 3 ? 14 : 26) * (i === 0 ? 1 : -1);
        this.sitDown(p, at, [out, 446], [out, 414], GEO.hallDoor, [270, 392]);
      }

      // kehabisan sabar
      for (const q of [this.lobi, ...this.cetak, ...this.periksa, ...this.scan]) {
        for (const p of q.slice()) if (p.wait > PATIENCE[2] && !p.busy) this.quit(p, q);
      }
    }

    // Jalur cepat: penumpang terdaftar tidak perlu cetak tiket dan pemeriksaan manual.
    stepScan(dt) {
      const n = this.scanners();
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
        q.forEach((p, j) => this.slot(p, this.pos('pindai', i), 452 + j * 15));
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
          this.go(p, [this.pos('pindai', i) + 12, 500], GEO.scanDoor, [350, 512], [0, 0]);
          continue;
        }
        const at = this.takeSeat(p);
        if (!at) { p.busy = SCAN_TIME; continue; }
        q.shift();
        this.sitDown(p, at, [this.pos('pindai', i) - 14, 446], [380, 428], GEO.scanExit, [380, 388], [270, 388]);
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
      const n = this.count('gate'), most = Math.min(14, 4 + 2 * n);
      const P = this.plats.length;
      // Panggil hanya sebanyak kursi yang tersedia, mulai dari kereta yang paling dulu berangkat.
      const open = this.plats.filter(pl => this.boarding(pl) && (P === 1 || this.timeLeft(pl) > 7)).sort((a, b) => this.timeLeft(a) - this.timeLeft(b));
      for (const pl of open) {
        let claimed = this.aboard(undefined, pl) + this.onPlatform(pl);
        for (const p of this.gate) if (p.plat === pl.i) claimed++;
        for (const p of this.lanes) if (p && p.plat === pl.i) claimed++;
        while (this.gate.length < most && claimed < this.seatTotal(pl)) {
          let pick = null;
          for (const p of this.vip) if (p && !p.path.length && (!pick || p.since < pick.since)) pick = p;
          if (!pick) for (const p of this.hall) if (p && p.state === 'tunggu' && !p.path.length && (!pick || p.since < pick.since)) pick = p;
          if (!pick) break;
          const fromVip = pick.room === 'vip';
          (fromVip ? this.vip : this.hall)[pick.seat] = null;
          pick.paidVip = fromVip;
          pick.plat = pl.i;
          this.gate.push(pick);
          pick.state = 'gate';
          if (fromVip) this.go(pick, [120, 357], [158, GEO.vipDoor[1]], [158, 388], [270, 388], [0, 0]);
          else this.go(pick, [pick.x, pick.y + 9], [270, pick.y + 9], [0, 0]);
          claimed++;
        }
      }
      if (this.plats.some(pl => this.boarding(pl))) {
        for (let i = 0; i < n; i++) {
          const p = this.gate[0];
          if (this.lanes[i] || !p || p.path.length > 1 || p.y > 330) continue;
          this.gate.shift();
          this.lanes[i] = p;
          p.busy = 0;
          p.path = [[this.pos('gate', i), GEO.gateY + 10]];
        }
      }
      this.gate.forEach((p, i) => this.slot(p, n > 3 ? 263 + (i % 2) * 14 : 270, 290 + (n > 3 ? i >> 1 : i) * 14));
      for (let i = 0; i < MAX_DESKS; i++) {
        const p = this.lanes[i];
        if (!p || p.path.length) continue;
        const pl = this.plats[p.plat];
        if (!this.boarding(pl)) { if (P > 1) p.plat = this.nextPlat().i; continue; } // keretanya sudah pergi: ikut kereta berikutnya
        p.busy += dt;
        if (p.busy >= this.svc('gate')) { this.lanes[i] = null; this.toDoor(pl, p, this.pickDoor(pl)); }
      }
    }

    stepDoors(dt) { for (const pl of this.plats) this.stepPlat(pl, dt); }
    stepPlat(pl, dt) {
      const open = this.boarding(pl);
      for (let d = 0; d < 6; d++) {
        const q = pl.doors[d], w = d >> 1;
        q.forEach((p, i) => this.slot(p, ...this.doorSlot(d, i, pl)));
        // Antrean yang jauh lebih panjang dari pintu sebelahnya di gerbong yang sama bergeser sendiri.
        if (open && q.length - pl.doors[d ^ 1].length >= 4) this.toDoor(pl, q[q.length - 1], d ^ 1, d);
        if (!open || w >= pl.cars) continue;
        const free = this.freeSeats(w, pl);
        if (free <= 0) {
          // Gerbong penuh: setelah 8 detik bingung, penumpang pindah sendiri.
          for (const p of q.slice()) {
            p.busy = 0; p.stuck += dt;
            if (p.stuck > 8) {
              const alt = this.altDoor(pl, w);
              if (alt >= 0) this.toDoor(pl, p, alt, d);
            }
          }
          continue;
        }
        const p = q[0];
        if (!p || p.path.length) continue;
        p.busy += dt;
        if (p.busy < this.svc('naik')) continue;
        q.shift();
        const seats = pl.carSeats[w];
        const s = seats.findIndex(x => !x);
        seats[s] = p;
        p.busy = 0; p.state = 'kereta'; p.car = w;
        const [sx, sy] = carSeat(s), X = GEO.carX(w), dy = -PLAT_GAP * pl.i;
        this.go(p, [doorX(d), GEO.aisleY + dy], [X + sx, GEO.aisleY + dy], [X + sx, GEO.carY + sy + dy]);
        this.emit('seat', {});
      }
    }
    altDoor(pl, w) {
      let best = -1;
      for (let d = 0; d < pl.cars * 2; d++) {
        const v = d >> 1;
        if (v === w) continue;
        const room = this.freeSeats(v, pl) - pl.doors[v * 2].length - pl.doors[v * 2 + 1].length;
        if (room > 0 && (best < 0 || pl.doors[d].length < pl.doors[best].length)) best = d;
      }
      return best;
    }

    stepTrain(pl, dt) {
      const before = pl.c;
      pl.c += dt;
      if (pl.leaving.length || pl.leavingCars) {
        pl.leavingT += dt;
        if (pl.leavingT >= SLIDE) {
          for (const p of pl.leaving) p.state = 'pergi';
          pl.leaving = []; pl.leavingCars = 0;
        }
      }
      if (before < ARRIVE && pl.c >= ARRIVE) { 
        pl.cars = this.trainLen();
        // Gerbong yang dilepas: antrean di pintunya pindah ke gerbong yang ada.
        for (let d = pl.cars * 2; d < 6; d++) for (const p of pl.doors[d].slice()) this.toDoor(pl, p, this.pickDoor(pl), d);
        this.emit('arrive', { plat: pl.i });
      }
      if (!pl.trainIn && pl.c >= ARRIVE + SLIDE) pl.trainIn = true;
      if (before < GATE_OPEN && pl.c >= GATE_OPEN) this.emit('gate', { plat: pl.i });
      if (pl.c >= this.departAt(pl)) this.depart(pl);
    }
    // Pergeseran kereta terhadap posisi berhenti (untuk tampilan).
    trainOffset(pl) {
      pl = pl || this.pl;
      if (pl.trainIn) return 0;
      const t = (pl.c - ARRIVE) / SLIDE;
      if (t < 0) return null;
      return 1000 * Math.pow(1 - Math.min(1, t), 2);
    }
    leavingOffset(pl) {
      pl = pl || this.pl;
      if (!pl.leavingCars) return null;
      const t = Math.min(1, pl.leavingT / SLIDE);
      return -1100 * t * t;
    }

    depart(pl) {
      const riders = [];
      for (let w = 0; w < pl.cars; w++) for (const p of pl.carSeats[w]) if (p) riders.push(p);
      const cap = this.seatTotal(pl), n = riders.length;
      const full = n >= cap * 0.9;
      const late = pl.holds > 2;
      const bonus = full ? this.fullBonus() : 0;
      const vips = riders.filter(p => p.paidVip).length;
      const ticket = Math.round((n + vips * (VIP_FARE - 1)) * this.fare() * (1 + bonus));
      const P = this.plats.length;
      const wages = Math.round(this.wages() / P * Math.max(0.5, pl.c / CYCLE));
      const run = this.runCost(pl.cars);
      const refund = this.quits * REFUND * this.k + (late ? Math.round(ticket * 0.25) : 0);
      const profit = ticket + this.shopMoney - wages - run - refund;
      const moods = riders.reduce((a, p) => a + (p.wait < PATIENCE[0] ? 1 : p.wait < PATIENCE[1] ? 0.75 : 0.5), 0);
      const seen = n + this.quits;
      let score = seen ? moods / seen : 0.5;
      score += late ? -0.3 : pl.holds ? -0.05 : 0.05;
      score = Math.max(0, Math.min(1, score));
      this.sat += (score - this.sat) * 0.15;

      this.money += ticket - wages - run - refund;   // hasil kios sudah masuk saat terjual
      this.report = { n, cap, vips, ticket, shop: this.shopMoney, wages, run, refund, profit };
      this.recent.push([profit, P === 1 ? Math.max(pl.c, 30) : Math.max(1, this.time - this.lastDepart)]);
      while (this.recent.length > 4 * P) this.recent.shift();
      this.lastDepart = this.time;
      const st = this.stats;
      st.trains++; st.pax += n; st.profit += profit;
      if (full) st.full++;
      if (late) { st.late++; st.streak = 0; } else { st.streak++; st.bestStreak = Math.max(st.bestStreak, st.streak); }
      st.bestLoad = Math.max(st.bestLoad, n);
      this.emit('depart', { plat: pl.i, n, cap, ticket, profit, full, late, held: pl.holds, quits: this.quits, sat: this.sat });

      for (const p of riders) p.state = 'berangkat';
      pl.leaving = riders; pl.leavingT = 0; pl.leavingCars = pl.cars;
      pl.carSeats = [0, 1, 2].map(() => new Array(CAR_SEATS).fill(null));
      for (const q of pl.doors) for (const p of q) p.busy = 0;
      pl.trainIn = false; pl.last = this.time;
      // Peron lain menyesuaikan jadwal sedikit demi sedikit supaya keberangkatan tetap bergantian.
      let err = 0;
      if (pl.i) {
        err = (this.time - this.plats[0].last - CYCLE * pl.i / P) % CYCLE;
        if (err > CYCLE / 2) err -= CYCLE; else if (err < -CYCLE / 2) err += CYCLE;
      }
      pl.c = Math.max(-10, Math.min(10, err)); pl.holds = 0; this.quits = 0; this.shopMoney = 0;
      this.checkMission();
      this.checkDebt();
    }
    checkDebt() {
      if (this.money >= 0) { this.debt = 0; return; }
      if (!this.risk) { this.money = 0; this.debt = 0; return; }
      this.debt++;
      if (this.debt > this.debtLimit()) { this.bankrupt = true; this.emit('bankrupt', {}); }
      else this.emit('debt', { left: this.debtLimit() + 1 - this.debt });
    }
    debtLimit() { return DEBT_TRAINS * this.plats.length; } // waktunya sama, berapa pun jumlah peron
  }

  function fmt(x) {
    x = Math.round(x);
    if (x < 0) return '-' + fmt(-x);
    if (x >= 1e18) { const e = Math.floor(Math.log10(x)); return (x / Math.pow(10, e)).toFixed(2).replace('.', ',') + 'e' + e; }
    for (const [n, u] of [[1e15, 'kd'], [1e12, 'T'], [1e9, 'M']]) if (x >= n) return (x / n).toFixed(2).replace('.', ',') + ' ' + u;
    if (x >= 1e6) return (x / 1e6).toFixed(2).replace('.', ',') + ' jt';
    if (x >= 1e5) return Math.round(x / 1e3) + ' rb';
    if (x >= 1e3) return (Math.round(x / 100) / 10).toString().replace('.', ',') + ' rb';
    return String(x);
  }

  return { MAX_PLATS, PLAT_GAP, STAIR, MANAGER_COST, CAP, siteAt, W, H, CYCLE, ARRIVE, GATE_OPEN, SLIDE, HOLD_STEP, HOLD_MAX, CAR_SEATS, MAX_CARS, FARE, PATIENCE, GEO, HALL_SEATS, carSeat, doorX, UPGRADES, TRACKS, MAX_LEVEL, CLASSES, VIP_SEATS, DEBT_TRAINS, SCAN_TIME, MISSIONS, missionAt, isTrack, Game, fmt };
});
