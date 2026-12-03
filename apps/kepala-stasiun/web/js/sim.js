/*
 * Kepala Stasiun Nusantara — simulasi inti (tanpa DOM).
 * Berisi: geometri stasiun, jadwal kereta, interlocking (wesel & sinyal),
 * pergerakan kereta, skor, ekonomi, progres karier, misi & prestasi.
 * Bisa dijalankan di browser (window.KS) maupun Node (untuk test).
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.KS = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Geometri (koordinat logis 1280 x 500). Semua posisi ditulis untuk kereta
  // arah timur (dir = +1); kereta arah barat memakai cermin sumbu x.
  // ---------------------------------------------------------------------------
  const W = 1280;
  const H = 500;
  const G = {
    farX: -700,       // titik awal jalur (di luar layar)
    spawnX: -10,      // kepala kereta muncul di sini
    homeX: 165,       // sinyal masuk
    outerX: 190,      // ujung luar wesel (sisi jalur utama)
    innerX: 330,      // ujung dalam wesel (awal sepur stasiun)
    endX: 950,        // akhir sepur stasiun (sinyal keluar)
    platformCX: 640,  // tengah peron
    centerY: 262,
    lineGap: 14,
  };
  const SPAWN_S = G.spawnX - G.farX;        // 690
  const HOME_S = G.homeX - G.farX;          // 865
  const ACC = 120;    // px / menit^2
  const BRAKE = 140; // px / menit^2
  const SHIFT_LEN = 180; // menit permainan per dinas
  const SHIFT_START_HOUR = 6;

  const TYPES = {
    komuter:   { key: 'komuter',   label: 'Komuter',    cars: 6,  carLen: 30, speed: 150, stops: true,  dwell: 2, tol: 3, fare: 120000, color: '#e53935', accent: '#ffffff', weight: 4 },
    lokal:     { key: 'lokal',     label: 'Lokal',      cars: 7,  carLen: 30, speed: 140, stops: true,  dwell: 4, tol: 4, fare: 200000, color: '#1e88e5', accent: '#ffeb3b', weight: 3 },
    barang:    { key: 'barang',    label: 'Barang',     cars: 12, carLen: 30, speed: 115,  stops: false, dwell: 0, tol: 10, fare: 350000, color: '#795548', accent: '#ff9800', weight: 2 },
    jarakjauh: { key: 'jarakjauh', label: 'Antarkota',  cars: 12, carLen: 30, speed: 160, stops: true,  dwell: 7, tol: 5, fare: 600000, color: '#5e35b1', accent: '#ffca28', weight: 2 },
    kilat:     { key: 'kilat',     label: 'Kilat',      cars: 8,  carLen: 30, speed: 210, stops: false, dwell: 0, tol: 2, fare: 450000, color: '#eceff1', accent: '#d32f2f', weight: 1, strict: true },
  };

  const LONG_NAMES = ['Lintang Kidul', 'Sekar Wangi', 'Bayu Senja', 'Tirta Kencana', 'Merak Putih', 'Damar Wulan',
    'Kenari Emas', 'Pelangi Barat', 'Rembulan Timur', 'Cendana Raya', 'Nyiur Melambai', 'Selendang Biru'];

  const STATIONS = [
    { name: 'Halte Sukamaju',         cls: 'Halte',            start: 2, max: 3, tph: 4.5,  types: ['komuter', 'lokal'], promote: 4 },
    { name: 'Stasiun Cikarangsari',   cls: 'Stasiun Kecil',    start: 2, max: 4, tph: 5.5,  types: ['komuter', 'lokal', 'barang'], promote: 5 },
    { name: 'Stasiun Karanganyar Baru', cls: 'Stasiun Kelas II', start: 3, max: 5, tph: 6.5, types: ['komuter', 'lokal', 'barang', 'jarakjauh'], promote: 5 },
    { name: 'Stasiun Tegalwangi',     cls: 'Stasiun Kelas I',  start: 4, max: 6, tph: 7.5,  types: ['komuter', 'lokal', 'barang', 'jarakjauh', 'kilat'], promote: 6 },
    { name: 'Stasiun Besar Sidomulyo', cls: 'Stasiun Besar',   start: 5, max: 7, tph: 8.5,  types: ['komuter', 'lokal', 'barang', 'jarakjauh', 'kilat'], promote: 7 },
    { name: 'Hub Koridor Nusantara',  cls: 'Hub Koridor',      start: 6, max: 8, tph: 9.5,  types: ['komuter', 'lokal', 'barang', 'jarakjauh', 'kilat'], promote: 8 },
  ];
  const SYL_A = ['Suka', 'Kerta', 'Tanjung', 'Pasir', 'Wono', 'Sido', 'Karang', 'Ciba', 'Purwa', 'Banyu', 'Giri', 'Rejo'];
  const SYL_B = ['jaya', 'sari', 'mulyo', 'harjo', 'wangi', 'rejo', 'asri', 'makmur', 'agung', 'luhur', 'raya', 'tirta'];

  function stationAt(i) {
    if (i < STATIONS.length) return Object.assign({ index: i }, STATIONS[i]);
    const r = mulberry32(i * 7919 + 13);
    const nm = SYL_A[Math.floor(r() * SYL_A.length)] + SYL_B[Math.floor(r() * SYL_B.length)];
    const k = i - STATIONS.length + 1;
    return {
      index: i, name: 'Koridor ' + nm + ' ' + romanize(k + 1), cls: 'Hub Koridor', start: 6, max: 8,
      tph: Math.min(13, 9.5 + k * 0.5), types: STATIONS[5].types, promote: 8,
    };
  }

  function romanize(n) {
    const m = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let s = '';
    for (const [v, r] of m) while (n >= v) { s += r; n -= v; }
    return s;
  }

  // ---------------------------------------------------------------------------
  // Upgrade stasiun. Biaya = base * faktorTier * 1.5^level.
  // ---------------------------------------------------------------------------
  const UPGRADES = [
    { key: 'jalur', icon: '🛤️', label: 'Tambah Jalur', desc: 'Menambah 1 sepur berperon. Lebih banyak kereta bisa ditampung.', base: 1500000 },
    { key: 'peron', icon: '🧱', label: 'Perpanjang Peron', desc: 'Kereta panjang (Antarkota) muat di peron, penumpang tidak kecewa.', base: 900000, max: 3 },
    { key: 'interlocking', icon: '🚦', label: 'Interlocking Elektrik', desc: 'Wesel & sinyal siap lebih cepat.', base: 1100000, max: 3 },
    { key: 'gerbang', icon: '💳', label: 'Gerbang e-Money', desc: 'Naik-turun penumpang lebih cepat.', base: 800000, max: 3 },
    { key: 'fasilitas', icon: '🏗️', label: 'Kanopi, Eskalator & Toilet', desc: 'Kepuasan penumpang awal lebih tinggi.', base: 600000, max: 5 },
    { key: 'kios', icon: '🏪', label: 'Kios UMKM', desc: 'Pendapatan pasif tiap dinas dan saat game ditutup.', base: 700000, max: 5 },
    { key: 'asisten', icon: '🧑‍✈️', label: 'Asisten PPKA', desc: 'Otomatis mengatur rute masuk & keberangkatan.', base: 2000000, max: 3 },
    { key: 'cctv', icon: '📹', label: 'CCTV & Perawatan', desc: 'Mengurangi gangguan wesel & sinyal.', base: 900000, max: 3 },
  ];
  const PLATFORM_LEN = [220, 300, 380, 560];
  const ROUTE_TIME = [2, 1.4, 0.9, 0.5];
  const DWELL_MULT = [1, 0.85, 0.7, 0.55];
  const ASSIST_INTERVAL = [0, 8, 4, 2];
  const CCTV_MULT = [1, 0.7, 0.45, 0.25];

  function tierMult(stationIndex) { return 1 + 0.6 * stationIndex; }

  function upgradeMax(key, station) {
    if (key === 'jalur') return station.max - station.start;
    return UPGRADES.find(u => u.key === key).max;
  }

  function upgradeCost(profile, key) {
    const u = UPGRADES.find(x => x.key === key);
    const lvl = profile.upgrades[key] || 0;
    return Math.round(u.base * tierMult(profile.stationIndex) * Math.pow(1.5, lvl) / 10000) * 10000;
  }

  function buyUpgrade(profile, key) {
    const st = stationAt(profile.stationIndex);
    const lvl = profile.upgrades[key] || 0;
    if (lvl >= upgradeMax(key, st)) return { ok: false, reason: 'Sudah maksimal' };
    const cost = upgradeCost(profile, key);
    if (profile.money < cost) return { ok: false, reason: 'Uang belum cukup' };
    profile.money -= cost;
    profile.upgrades[key] = lvl + 1;
    profile.stats.upgradesBought = (profile.stats.upgradesBought || 0) + 1;
    return { ok: true, cost };
  }

  // ---------------------------------------------------------------------------
  // Event musiman & akhir pekan
  // ---------------------------------------------------------------------------
  function seasonalEvent(date) {
    const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
    const md = m * 100 + d;
    // Perkiraan masa angkutan Lebaran (Idulfitri bergeser ~11 hari per tahun).
    const lebaran = { 2027: [301, 320], 2028: [214, 305], 2029: [203, 222], 2030: [124, 212] }[y];
    if (lebaran && md >= lebaran[0] && md <= lebaran[1]) {
      return { key: 'mudik', label: 'Angkutan Mudik Lebaran', traffic: 1.45, revenue: 2.0, icon: '🕌' };
    }
    if (md >= 1218 || md <= 105) {
      return { key: 'nataru', label: 'Libur Natal & Tahun Baru', traffic: 1.3, revenue: 1.5, icon: '🎄' };
    }
    if (md >= 620 && md <= 715) {
      return { key: 'sekolah', label: 'Libur Sekolah', traffic: 1.2, revenue: 1.3, icon: '🎒' };
    }
    const wd = date.getDay();
    if (wd === 0 || wd === 6) return { key: 'weekend', label: 'Akhir Pekan', traffic: 1.15, revenue: 1.2, icon: '☀️' };
    return { key: 'normal', label: 'Hari Biasa', traffic: 1, revenue: 1, icon: '' };
  }

  // ---------------------------------------------------------------------------
  // Utilitas
  // ---------------------------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clockStr(t) {
    const total = Math.floor(SHIFT_START_HOUR * 60 + t);
    const h = Math.floor(total / 60) % 24, m = total % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  function mx(x, dir) { return dir > 0 ? x : W - x; }

  function buildPathMeta(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      cum.push(cum[i - 1] + Math.hypot(dx, dy));
    }
    return cum;
  }

  /** Posisi & arah pada jarak s sepanjang polyline (diekstrapolasi di luar ujung). */
  function pointAt(pts, cum, s) {
    let i = 1;
    if (s <= 0) i = 1;
    else {
      while (i < pts.length - 1 && cum[i] < s) i++;
    }
    const a = pts[i - 1], b = pts[i];
    const segLen = cum[i] - cum[i - 1] || 1;
    const f = (s - cum[i - 1]) / segLen;
    return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, ang: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  }

  /** Jarak s pada polyline saat koordinat x pertama kali dicapai. */
  function sAtX(pts, cum, x) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1][0], b = pts[i][0];
      if ((x - a) * (x - b) <= 0 && a !== b) return cum[i - 1] + (cum[i] - cum[i - 1]) * (x - a) / (b - a);
    }
    return 0;
  }

  // Dua pergerakan di satu leher wesel bertabrakan bila memakai ujung yang sama
  // atau lintasannya bersilangan (urutan y terbalik).
  function movesConflict(a, b) {
    return a.outerY === b.outerY || a.innerY === b.innerY || (a.outerY - b.outerY) * (a.innerY - b.innerY) < 0;
  }

  // ---------------------------------------------------------------------------
  // Shift (satu dinas permainan)
  // ---------------------------------------------------------------------------
  class Shift {
    constructor(profile, opts) {
      opts = opts || {};
      const date = opts.date || new Date();
      this.station = stationAt(profile.stationIndex);
      this.level = profile.stationLevel;
      this.up = Object.assign({}, profile.upgrades);
      this.reputation = profile.reputation || 0;
      this.event = opts.event || seasonalEvent(date);
      this.seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 1e9);
      this.rng = mulberry32(this.seed);
      this.t = 0;
      this.end = SHIFT_LEN;
      this.finished = false;
      this.events = []; // antrean pesan untuk UI
      this.uidSeq = 1;
      // Pilihan tantangan (bisa dimatikan untuk mode santai)
      this.crises = opts.crises !== false;      // gangguan & krisis
      this.crossings = opts.crossings !== false; // susulan & persilangan
      const si = profile.stationIndex;
      this.singleEast = this.crossings && (si === 1 || si === 2); // stasiun kecil di lintas jalur tunggal
      this.blockE = { by: null, until: -1 }; // petak jalan timur (jalur tunggal)
      this.signalFail = { W: -1, E: -1 };

      const n = this.station.start + (this.up.jalur || 0);
      this.nTracks = n;
      const spacing = Math.min(64, 380 / Math.max(1, n - 1));
      this.spacing = spacing;
      this.yU = G.centerY - G.lineGap; // jalur utama kereta arah timur
      this.yD = G.centerY + G.lineGap; // jalur utama kereta arah barat
      this.tracks = [];
      for (let i = 0; i < n; i++) {
        this.tracks.push({ i, y: Math.round(G.centerY + (i - (n - 1) / 2) * spacing), train: null, blockedUntil: -1 });
      }
      this.platformLen = PLATFORM_LEN[this.up.peron || 0];
      this.routeTime = ROUTE_TIME[this.up.interlocking || 0];
      this.dwellMult = DWELL_MULT[this.up.gerbang || 0];
      this.assistInterval = ASSIST_INTERVAL[this.up.asisten || 0];
      this.assistTimer = this.assistInterval;
      // Kepuasan = 60% rata-rata nilai perjalanan + 40% skor fasilitas stasiun.
      this.facilityScore = Math.min(100, 60 + 8 * (this.up.fasilitas || 0));
      this.ratingSum = 0;
      this.ratingCount = 0;
      this.moves = { W: [], E: [] };
      this.onMap = { 1: [], '-1': [] };
      this.rainUntil = -1;
      this.stats = { served: 0, onTime: 0, revenue: 0, points: 0, delays: 0, maxDelay: 0, byType: {}, onTimeByType: {}, shortPlatform: 0 };
      this.trains = this._makeSchedule();
      this._planOvertakes();
      this.disruptions = this._makeDisruptions();
    }

    // ---------------- jadwal ----------------
    _makeSchedule() {
      const st = this.station, rng = this.rng;
      const traffic = Math.min(1.6, Math.pow(1.07, this.level - 1)) * this.event.traffic;
      // Lintas jalur tunggal lebih sepi daripada jalur ganda
      const count = Math.max(4, Math.round(st.tph * (this.end / 60) * traffic * (this.singleEast ? 0.75 : 1)));
      const window0 = 2, window1 = this.end - 32;
      const lastByDir = { 1: -99, '-1': -99 };
      const weights = st.types.map(k => TYPES[k].weight);
      const wSum = weights.reduce((a, b) => a + b, 0);
      const trains = [];
      let komNo = 1000 + Math.floor(rng() * 800), lokNo = 300 + Math.floor(rng() * 200), brgNo = 2500 + Math.floor(rng() * 400), jjNo = 10 + Math.floor(rng() * 60), klNo = 900 + Math.floor(rng() * 50);
      for (let i = 0; i < count; i++) {
        let t = window0 + (window1 - window0) * (i + rng() * 0.9) / count;
        let dir = rng() < 0.5 ? 1 : -1;
        if (t - lastByDir[dir] < 6) dir = -dir;
        if (t - lastByDir[dir] < 6) t = lastByDir[dir] + 6;
        lastByDir[dir] = t;
        let r = rng() * wSum, k = st.types[0];
        for (let j = 0; j < st.types.length; j++) { r -= weights[j]; if (r <= 0) { k = st.types[j]; break; } }
        const type = TYPES[k];
        let name;
        if (k === 'komuter') name = 'Komuter ' + (komNo += 2);
        else if (k === 'lokal') name = 'KA Lokal ' + (lokNo += 2);
        else if (k === 'barang') name = 'KA Barang ' + (brgNo += 2);
        else if (k === 'kilat') name = 'Kilat ' + (klNo += 2);
        else name = LONG_NAMES[Math.floor(rng() * LONG_NAMES.length)] + ' ' + (jjNo += 2);
        // Sebagian kereta sudah terlambat dari stasiun asal (bukan salah pemain).
        const lateIn = rng() < 0.12 ? 3 + Math.floor(rng() * 8) : 0;
        trains.push(this._newTrain(type, dir, t, name, lateIn));
      }
      trains.sort((a, b) => a.spawnT - b.spawnT);
      return trains;
    }

    _newTrain(type, dir, planT, name, lateIn) {
      // Jadwal (Gapeka mini): jam datang di peron & jam berangkat, dibulatkan ke menit.
      // Dihitung dari waktu rencana + perjalanan + waktu atur rute standar + cadangan.
      const len = type.cars * type.carLen;
      const approxIn = (G.outerX - G.spawnX) + 150; // sampai ujung dalam wesel
      let schedArr, schedDep;
      if (type.stops) {
        const toPlatform = approxIn + (G.platformCX + len / 2 - G.innerX);
        schedArr = Math.ceil(planT + toPlatform / type.speed * 1.1 + ROUTE_TIME[0] + 1);
        schedDep = schedArr + type.dwell;
      } else {
        const toEnd = approxIn + (G.endX - G.innerX);
        schedDep = Math.ceil(planT + toEnd / type.speed * 1.1 + ROUTE_TIME[0] + 2);
        schedArr = schedDep;
      }
      lateIn = lateIn || 0;
      const spawnT = planT + lateIn;
      const ly = dir > 0 ? this.yU : this.yD;
      let pts = [[mx(G.farX, dir), ly], [mx(G.outerX, dir), ly]];
      if (dir < 0 && this.singleEast) pts = [[W - G.farX, G.centerY], [W - 80, G.centerY], [W - 130, ly], [W - G.outerX, ly]];
      const cum0 = buildPathMeta(pts);
      const spawnS = sAtX(pts, cum0, mx(G.spawnX, dir));
      const homeS = sAtX(pts, cum0, mx(G.homeX, dir));
      return {
        id: this.uidSeq++, name, type, dir, len, lateIn, planT, arrivedAt: null,
        spawnT, schedArr, schedDep, spawnS, homeS,
        state: 'hidden', s: spawnS, v: 0, stopS: homeS,
        pts, cum: null, brokenUntil: -1, overtakenBy: null, overtakes: null, hold: false, blockClaimed: false,
        track: null, inRoute: null, outRoute: null,
        dwellLeft: 0, waitHome: 0, departedAt: null, delay: 0, short: false, leader: null,
        sInner: 0, sEnd: 0, sOuterOut: 0, revenue: 0,
      };
    }

    /** Susulan: kereta lambat menunggu di stasiun sampai Kilat lewat. */
    _planOvertakes() {
      if (!this.crossings) return;
      for (const k of this.trains) {
        if (k.type.key !== 'kilat') continue;
        const slow = this.trains.find(t => t.dir === k.dir && !t.overtakenBy && !t.overtakes && t !== k &&
          (t.type.key === 'lokal' || t.type.key === 'barang') && t.planT <= k.planT - 1 && t.planT >= k.planT - 15);
        if (!slow) continue;
        slow.overtakenBy = k;
        k.overtakes = slow;
        slow.schedDep = Math.max(slow.schedDep, k.schedDep + 2);
        if (!slow.type.stops) slow.hold = true; // KA barang berhenti menunggu disusul
      }
    }

    _makeDisruptions() {
      const list = [];
      if (!this.crises) return list;
      const p = 0.3 * CCTV_MULT[this.up.cctv || 0] * (1 + 0.15 * this.station.index) * (1 + 0.03 * (this.level - 1));
      const kinds = ['wesel', 'wesel', 'hujan', 'sinyal', 'mogok', 'banjir'];
      for (let slot = 0; slot < this.end - 40; slot += 45) {
        if (this.rng() < p) {
          const t = slot + 8 + this.rng() * 30;
          const kind = kinds[Math.floor(this.rng() * kinds.length)];
          const track = Math.floor(this.rng() * this.nTracks);
          if (kind === 'wesel') list.push({ t, kind, track, dur: 15 + this.rng() * 12 });
          else if (kind === 'hujan') list.push({ t, kind, dur: 25 + this.rng() * 15 });
          else if (kind === 'sinyal') list.push({ t, kind, side: this.rng() < 0.5 ? 'W' : 'E', dur: 15 + this.rng() * 10 });
          else if (kind === 'mogok') list.push({ t, kind, dur: 5 + this.rng() * 5 });
          else if (this.nTracks >= 3) list.push({ t, kind, track: Math.min(track, this.nTracks - 2), dur: 20 + this.rng() * 10 });
        }
      }
      return list;
    }

    _blockTrack(k, until) {
      const trk = this.tracks[k];
      trk.blockedUntil = Math.max(trk.blockedUntil, until);
      // Kereta yang rutenya menuju jalur ini tapi belum masuk harus dialihkan.
      const tr = trk.train;
      if (tr && tr.state === 'approach' && tr.inRoute) {
        this._removeMove(tr.inRoute);
        tr.inRoute = null; tr.track = null; trk.train = null;
        this.emit('reroute', { train: tr, text: 'Rute ' + tr.name + ' ke jalur ' + (k + 1) + ' dibatalkan. Pilih jalur lain!' });
      }
    }

    _fireDisruption(d) {
      const dur = Math.round(d.dur);
      if (d.kind === 'wesel') {
        this._blockTrack(d.track, this.t + d.dur);
        this.emit('disruption', { text: 'Wesel jalur ' + (d.track + 1) + ' macet (' + dur + ' menit)' });
      } else if (d.kind === 'banjir') {
        this._blockTrack(d.track, this.t + d.dur);
        this._blockTrack(d.track + 1, this.t + d.dur);
        this.rainUntil = Math.max(this.rainUntil, this.t + d.dur);
        this.emit('disruption', { text: 'Banjir! Jalur ' + (d.track + 1) + ' & ' + (d.track + 2) + ' tergenang (' + dur + ' menit)' });
      } else if (d.kind === 'hujan') {
        this.rainUntil = this.t + d.dur;
        this.emit('disruption', { text: 'Hujan deras: kereta melambat (' + dur + ' menit)' });
      } else if (d.kind === 'sinyal') {
        this.signalFail[d.side] = this.t + d.dur;
        this.emit('disruption', { text: 'Sinyal ' + (d.side === 'W' ? 'barat' : 'timur') + ' rusak: wesel diatur manual, lebih lambat (' + dur + ' menit)' });
      } else if (d.kind === 'mogok') {
        const cand = this.trains.filter(t => (t.state === 'approach' || t.state === 'entering') && t.brokenUntil < this.t);
        if (!cand.length) { d.fired = false; d.t = this.t + 2; return; }
        const tr = cand[Math.floor(this.rng() * cand.length)];
        tr.brokenUntil = this.t + d.dur;
        tr.lateIn += Math.ceil(d.dur); // mogok bukan kesalahan pemain
        this.emit('disruption', { text: tr.name + ' mogok! Lokomotif bantuan datang ±' + dur + ' menit' });
      }
    }

    routeTimeFor(side) { return this.routeTime * (this.t < this.signalFail[side] ? 4 : 1); }

    freeTracks() { return this.tracks.filter(k => !k.train && this.t >= k.blockedUntil).length; }

    blockEFree() { return this.blockE.by == null && this.t >= this.blockE.until; }

    emit(type, data) { this.events.push(Object.assign({ type }, data || {})); }

    // ---------------- query ----------------
    get clock() { return clockStr(this.t); }
    get sat() {
      const avg = this.ratingCount ? this.ratingSum / this.ratingCount : 90;
      return 0.6 * avg + 0.4 * this.facilityScore;
    }
    /** Jam paling awal kereta boleh berangkat (tidak boleh mendahului jadwal). */
    departTime(tr) { return tr.schedDep; }
    weatherMult() { return this.t < this.rainUntil ? 0.7 : 1; }
    trainById(id) { return this.trains.find(t => t.id === id); }
    visibleTrains() { return this.trains.filter(t => t.state !== 'hidden' && t.state !== 'waitingEntry' && t.state !== 'done'); }
    queuedCount(dir) { return this.trains.filter(t => t.dir === dir && t.state === 'waitingEntry').length; }
    trackFor(t) { return t.track == null ? null : this.tracks[t.track]; }

    isFrontOfLine(tr) {
      // Hanya kereta terdepan di jalur pendekatan yang boleh diberi rute masuk.
      if (tr.state !== 'approach' || tr.inRoute) return false;
      const list = this.onMap[tr.dir];
      for (const o of list) {
        if (o === tr) return true;
        if (o.state === 'approach' && !o.inRoute) return false;
      }
      return true;
    }

    /** Cek apakah kereta bisa diarahkan masuk ke sepur k. */
    checkRouteIn(tr, k) {
      if (!tr || tr.state !== 'approach') return { ok: false, reason: 'Kereta belum di sinyal masuk' };
      if (tr.inRoute) return { ok: false, reason: 'Rute masuk sudah diatur' };
      if (!this.isFrontOfLine(tr)) return { ok: false, reason: 'Layani kereta di depannya dulu' };
      const trk = this.tracks[k];
      if (!trk) return { ok: false, reason: 'Jalur tidak ada' };
      if (this.t < trk.blockedUntil) return { ok: false, reason: 'Wesel jalur ' + (k + 1) + ' gangguan' };
      if (trk.train) return { ok: false, reason: 'Jalur ' + (k + 1) + ' terisi' };
      const side = tr.dir > 0 ? 'W' : 'E';
      const mv = { outerY: tr.dir > 0 ? this.yU : this.yD, innerY: trk.y };
      for (const o of this.moves[side]) {
        if (movesConflict(mv, o)) return { ok: false, reason: 'Wesel ' + (side === 'W' ? 'barat' : 'timur') + ' sedang dipakai ' + o.train.name };
      }
      if (this.singleEast && tr.dir > 0 && this.blockE.by && this.blockE.by.dir < 0 && !this.blockE.by.track && this.freeTracks() <= 1) {
        return { ok: false, reason: 'Sisakan 1 jalur untuk persilangan ' + this.blockE.by.name };
      }
      const warn = tr.type.stops && tr.len > this.platformLen ? 'Peron terlalu pendek' : null;
      return { ok: true, warn };
    }

    setRouteIn(id, k) {
      const tr = this.trainById(id);
      const c = this.checkRouteIn(tr, k);
      if (!c.ok) return c;
      const trk = this.tracks[k];
      const side = tr.dir > 0 ? 'W' : 'E';
      const mv = { side, kind: 'in', outerY: tr.dir > 0 ? this.yU : this.yD, innerY: trk.y, train: tr, timer: this.routeTimeFor(side), ready: false };
      this.moves[side].push(mv);
      tr.inRoute = mv;
      tr.track = k;
      trk.train = tr;
      tr.short = !!c.warn;
      this.emit('route', { train: tr, kind: 'in' });
      return c;
    }

    checkRouteOut(tr) {
      if (!tr || tr.track == null || !['entering', 'dwell', 'ready'].includes(tr.state)) return { ok: false, reason: 'Kereta belum di jalur stasiun' };
      if (tr.outRoute) return { ok: false, reason: 'Rute keberangkatan sudah diatur' };
      const side = tr.dir > 0 ? 'E' : 'W';
      const mv = { outerY: tr.dir > 0 ? this.yU : this.yD, innerY: this.tracks[tr.track].y };
      for (const o of this.moves[side]) {
        if (movesConflict(mv, o)) return { ok: false, reason: 'Wesel ' + (side === 'W' ? 'barat' : 'timur') + ' sedang dipakai ' + o.train.name };
      }
      if (this.singleEast && tr.dir > 0 && !this.blockEFree()) {
        return { ok: false, reason: this.blockE.by ? 'Petak timur (jalur tunggal) dipakai ' + this.blockE.by.name : 'Petak timur belum aman' };
      }
      return { ok: true };
    }

    setRouteOut(id) {
      const tr = this.trainById(id);
      if (tr && tr.outRequested && !tr.outRoute) return { ok: false, reason: 'Keberangkatan sudah dijadwalkan ' + clockStr(tr.schedDep) };
      // Kereta yang masih naik-turun penumpang: keberangkatan dijadwalkan dulu.
      // Wesel baru dikunci menjelang jam berangkat agar tidak menghalangi kereta lain.
      if (tr && (tr.type.stops || tr.hold) && tr.track != null && (tr.state === 'entering' || tr.state === 'dwell') && !tr.outRoute) {
        tr.outRequested = true;
        this.emit('route', { train: tr, kind: 'queued' });
        return { ok: true, queued: true };
      }
      return this._createOut(tr);
    }

    _createOut(tr) {
      const c = this.checkRouteOut(tr);
      if (!c.ok) return c;
      const side = tr.dir > 0 ? 'E' : 'W';
      const mv = { side, kind: 'out', outerY: tr.dir > 0 ? this.yU : this.yD, innerY: this.tracks[tr.track].y, train: tr, timer: this.routeTimeFor(side), ready: false };
      this.moves[side].push(mv);
      tr.outRoute = mv;
      if (this.singleEast && tr.dir > 0) this.blockE.by = tr;
      this.emit('route', { train: tr, kind: 'out' });
      return c;
    }

    // ---------------- update ----------------
    update(dt) {
      if (this.finished) return;
      let left = dt;
      while (left > 1e-9) {
        const step = Math.min(0.05, left);
        this._step(step);
        left -= step;
        if (this.finished) break;
      }
    }

    _step(dt) {
      this.t += dt;
      // gangguan
      for (const d of this.disruptions) {
        if (!d.fired && this.t >= d.t) {
          d.fired = true;
          this._fireDisruption(d);
        }
      }
      // wesel & sinyal
      for (const side of ['W', 'E']) {
        for (const mv of this.moves[side]) {
          if (!mv.ready) {
            mv.timer -= dt;
            if (mv.timer <= 0) { mv.ready = true; this.emit('signal', { train: mv.train, kind: mv.kind }); }
          }
        }
      }
      for (const tr of this.trains) this._stepTrain(tr, dt);
      // asisten PPKA
      if (this.assistInterval > 0) {
        this.assistTimer -= dt;
        if (this.assistTimer <= 0) { this.assistTimer = this.assistInterval; this._assist(); }
      }
      // selesai?
      const allDone = this.trains.every(t => t.state === 'done' || t.departedAt != null);
      if (this.t >= this.end || (allDone && this.t > this.trains[this.trains.length - 1].spawnT)) this._finish();
    }

    _spawnClear(tr) {
      const list = this.onMap[tr.dir];
      const last = list[list.length - 1];
      if (last && last.s - last.len < tr.spawnS + 40) return false;
      if (this.singleEast && tr.dir < 0) {
        // Kereta dari timur baru boleh berangkat dari stasiun sebelah bila petak kosong
        // dan masih ada jalur bebas untuk persilangan.
        if (!tr.blockClaimed) {
          if (!this.blockEFree() || this.freeTracks() < 1) return false;
          this.blockE.by = tr;
          tr.blockClaimed = true;
        }
      }
      return true;
    }

    _stepTrain(tr, dt) {
      switch (tr.state) {
        case 'hidden':
          if (this.t >= tr.spawnT) tr.state = 'waitingEntry';
          else return;
        // fallthrough
        case 'waitingEntry':
          if (this._spawnClear(tr)) {
            const list = this.onMap[tr.dir];
            tr.leader = list[list.length - 1] || null;
            list.push(tr);
            tr.state = 'approach';
            tr.v = tr.type.speed * 0.8;
            tr.cum = buildPathMeta(tr.pts);
            this.emit('spawn', { train: tr });
          } else {
            tr.waitHome += dt; // menunggu di luar stasiun juga dihitung
            this._waitPenalty(tr, dt);
          }
          return;
        default:
      }
      if (tr.state === 'done') return;

      // rute masuk siap -> perpanjang lintasan ke sepur
      if (tr.state === 'approach' && tr.inRoute && tr.inRoute.ready) {
        const trk = this.tracks[tr.track];
        tr.pts.push([mx(G.innerX, tr.dir), trk.y], [mx(G.endX, tr.dir), trk.y]);
        tr.cum = buildPathMeta(tr.pts);
        tr.sInner = tr.cum[tr.pts.length - 2];
        tr.sEnd = tr.cum[tr.pts.length - 1];
        tr.stopS = tr.type.stops ? tr.sInner + (G.platformCX + tr.len / 2 - G.innerX) : tr.sEnd - 10;
        tr.state = 'entering';
      }

      // keberangkatan terjadwal: kunci wesel saat kereta siap
      if (tr.outRequested && !tr.outRoute && tr.state === 'ready' && this.checkRouteOut(tr).ok) this._createOut(tr);
      // keberangkatan
      if (tr.outRoute && tr.outRoute.ready && ((tr.state === 'ready' && this.t >= this.departTime(tr)) || (tr.state === 'entering' && !tr.type.stops && !tr.hold))) {
        this._depart(tr);
      }

      // gerak
      if (tr.state === 'approach' || tr.state === 'entering' || tr.state === 'departing') this._move(tr, dt);

      if (tr.state === 'approach' && tr.v < 0.5 && tr.s >= tr.homeS - 1) {
        tr.waitHome += dt;
        this._waitPenalty(tr, dt);
      }

      if (tr.state === 'entering' && tr.s >= tr.stopS - 0.5) {
        tr.v = 0;
        if (tr.type.stops) { tr.state = 'dwell'; tr.arrivedAt = this.t; tr.dwellLeft = tr.dwellTotal = Math.max(1, tr.type.dwell * 0.5 * this.dwellMult); this.emit('arrive', { train: tr }); }
        else if (tr.hold) { tr.state = 'dwell'; tr.arrivedAt = this.t; tr.dwellLeft = tr.dwellTotal = 0.01; }
        else tr.state = 'ready';
      }
      if (tr.state === 'dwell') {
        tr.dwellLeft -= dt;
        // Siap diberi sinyal: naik-turun selesai & sudah dekat jam berangkat.
        if (tr.dwellLeft <= 0 && this.t >= this.departTime(tr) - this.routeTime - 0.5) { tr.state = 'ready'; this.emit('ready', { train: tr }); }
      }
      // lepas rute masuk setelah ekor melewati wesel
      if (tr.inRoute && tr.state !== 'approach' && tr.s - tr.len >= tr.sInner + 2) {
        this._removeMove(tr.inRoute);
        tr.inRoute = null;
        if (tr.dir < 0 && this.blockE.by === tr) this.blockE.by = null; // persilangan selesai
      }
      if (tr.state === 'departing') {
        if (tr.departedAt == null && tr.s >= tr.sEnd) this._recordDeparture(tr);
        if (tr.track != null && this.tracks[tr.track].train === tr && tr.s - tr.len >= tr.sEnd + 2) this.tracks[tr.track].train = null;
        if (tr.outRoute && tr.s - tr.len >= tr.sOuterOut + 5) { this._removeMove(tr.outRoute); tr.outRoute = null; }
        if (tr.s - tr.len >= tr.cum[tr.cum.length - 1] - 650) {
          tr.state = 'done';
          if (this.blockE.by === tr) { this.blockE.by = null; this.blockE.until = this.t + 1.5; } // sampai stasiun sebelah
          const list = this.onMap[tr.dir];
          const i = list.indexOf(tr);
          if (i >= 0) list.splice(i, 1);
          for (const o of list) if (o.leader === tr) o.leader = null;
        }
      }
    }

    _waitPenalty(tr, dt) {
      // Menunggu di sinyal tidak langsung mengurangi kepuasan; yang dinilai adalah ketepatan berangkat.
    }

    _move(tr, dt) {
      if (tr.brokenUntil > this.t) { tr.v = 0; return; }
      let stop = tr.stopS;
      if (tr.state === 'approach' && tr.leader && tr.leader.state !== 'done') stop = Math.min(stop, tr.leader.s - tr.leader.len - 30);
      const dist = stop - tr.s;
      if (dist <= 0.5) { tr.v = 0; return; }
      const vmax = tr.type.speed * this.weatherMult();
      const target = Math.min(vmax, Math.sqrt(2 * BRAKE * dist));
      if (tr.v < target) tr.v = Math.min(target, tr.v + ACC * dt);
      else tr.v = target;
      tr.s = Math.min(stop, tr.s + tr.v * dt);
    }

    _depart(tr) {
      const ly = tr.dir > 0 ? this.yU : this.yD;
      const idx = tr.pts.length;
      if (tr.dir > 0 && this.singleEast) tr.pts.push([W - G.outerX, ly], [W - 130, ly], [W - 80, G.centerY], [W - G.farX, G.centerY]);
      else tr.pts.push([mx(W - G.outerX, tr.dir), ly], [mx(W - G.farX, tr.dir), ly]);
      tr.cum = buildPathMeta(tr.pts);
      tr.sOuterOut = tr.cum[idx];
      // Susulan gagal: kereta lambat berangkat lebih dulu dari Kilat yang harus menyusulnya
      if (tr.overtakenBy && tr.overtakenBy.departedAt == null && tr.overtakenBy.state !== 'done') {
        tr.overtakenBy.stuckBehind = true;
        this.emit('disruption', { text: 'Susulan gagal! ' + tr.overtakenBy.name + ' tertahan di belakang ' + tr.name });
      }
      tr.stopS = Infinity;
      tr.state = 'departing';
      this.emit('depart', { train: tr });
      if (tr.type.stops) this._recordDeparture(tr); // jam berangkat = saat kereta mulai meninggalkan peron
    }

    _removeMove(mv) {
      const arr = this.moves[mv.side];
      const i = arr.indexOf(mv);
      if (i >= 0) arr.splice(i, 1);
    }

    _recordDeparture(tr) {
      tr.departedAt = this.t;
      const delay = Math.max(0, this.t - tr.schedDep);
      tr.delay = delay;
      // Keterlambatan dari stasiun asal tidak dihitung sebagai kesalahan pemain,
      // ditambah toleransi per jenis kereta.
      const late = Math.max(0, this.t - tr.schedDep - tr.lateIn) - tr.type.tol + (tr.stuckBehind ? 8 : 0);
      tr.playerLate = Math.max(0, late);
      const onTime = late <= 0;
      const st = this.stats;
      st.served++;
      st.byType[tr.type.key] = (st.byType[tr.type.key] || 0) + 1;
      if (onTime) { st.onTime++; st.onTimeByType[tr.type.key] = (st.onTimeByType[tr.type.key] || 0) + 1; }
      else st.delays++;
      st.maxDelay = Math.max(st.maxDelay, delay);
      // kepuasan
      let rating = onTime ? 100 : Math.max(20, 100 - late * 6);
      if (tr.short) { rating -= 25; st.shortPlatform++; }
      this.ratingSum += clamp(rating, 0, 100);
      this.ratingCount++;
      // pendapatan
      let df = 1;
      if (!onTime) df = tr.type.strict ? Math.max(0.2, 1 - late * 0.08) : Math.max(0.3, 1 - late * 0.04);
      const pf = tr.short ? 0.6 : 1;
      const rev = tr.type.fare * df * pf * (0.6 + 0.4 * this.sat / 100) * (1 + 0.1 * this.reputation) *
        this.event.revenue * (1 + 0.25 * this.station.index);
      tr.revenue = Math.round(rev / 1000) * 1000;
      st.revenue += tr.revenue;
      const pts = Math.round(100 * (onTime ? 1 : Math.max(0.2, 1 - late * 0.05)) * (tr.type.stops ? 1 : 1.3));
      st.points += pts;
      this.emit('departed', { train: tr, onTime, delay, revenue: tr.revenue, points: pts });
    }

    _assist() {
      // 1) berangkatkan kereta yang sudah siap (prioritas jadwal paling awal)
      const ready = this.trains.filter(t => !t.outRoute && (t.state === 'ready' || (t.state === 'dwell' && t.dwellLeft < this.routeTime)))
        .sort((a, b) => a.schedDep - b.schedDep);
      for (const tr of ready) {
        if (this.checkRouteOut(tr).ok) { this.setRouteOut(tr.id); this.emit('assist', { train: tr, kind: 'out' }); return; }
      }
      // 2) masukkan kereta yang menunggu
      const waiting = this.trains.filter(t => this.isFrontOfLine(t)).sort((a, b) => a.schedArr - b.schedArr);
      for (const tr of waiting) {
        const k = this.bestTrack(tr);
        if (k != null) { this.setRouteIn(tr.id, k); this.emit('assist', { train: tr, kind: 'in' }); return; }
      }
    }

    /** Pilih sepur terbaik: yang valid, peron cukup, paling dekat dengan jalur utama kereta. */
    bestTrack(tr) {
      let best = null, bestScore = Infinity;
      const ly = tr.dir > 0 ? this.yU : this.yD;
      for (const trk of this.tracks) {
        const c = this.checkRouteIn(tr, trk.i);
        if (!c.ok) continue;
        const score = Math.abs(trk.y - ly) + (c.warn ? 1000 : 0);
        if (score < bestScore) { bestScore = score; best = trk.i; }
      }
      return best;
    }

    _finish() {
      this.finished = true;
      const total = this.trains.length;
      const st = this.stats;
      const missed = total - st.served;
      this.ratingCount += missed; // kereta tak terlayani bernilai 0
      const servedPct = st.served / total;
      const onTimePct = st.served ? st.onTime / total : 0;
      let stars = 0;
      if (servedPct >= 0.7) stars = 1;
      if (servedPct >= 0.9 && onTimePct >= 0.6) stars = 2;
      if (servedPct >= 0.999 && onTimePct >= 0.85) stars = 3;
      const kios = (this.up.kios || 0) * 150000 * tierMult(this.station.index);
      this.result = {
        total, served: st.served, missed, onTime: st.onTime, onTimePct, servedPct,
        revenue: st.revenue, kios, points: st.points + stars * 150, stars, sat: Math.round(this.sat),
        byType: st.byType, onTimeByType: st.onTimeByType, maxDelay: Math.round(st.maxDelay),
        stationIndex: this.station.index, stationLevel: this.level, event: this.event.key,
      };
      this.emit('finish', { result: this.result });
    }
  }

  // ---------------------------------------------------------------------------
  // Profil pemain, karier, misi, prestasi
  // ---------------------------------------------------------------------------
  const RANKS = [
    [1, 'Petugas Peron'], [3, 'Pengatur Perjalanan Muda'], [6, 'PPKA'], [10, 'Kepala Stasiun Muda'],
    [15, 'Kepala Stasiun'], [20, 'Kepala Stasiun Utama'], [30, 'Pengendali Lalu Lintas'], [40, 'Legenda Rel Nusantara'],
  ];

  function defaultProfile() {
    return {
      version: 1, money: 1000000, xp: 0, reputation: 0,
      stationIndex: 0, stationLevel: 1, stationXp: 0, upgrades: {},
      stats: { shifts: 0, trains: 0, onTime: 0, earned: 0, bestStars: 0, kilatOnTime: 0, promotions: 0 },
      missions: null, achievements: [], best: [], lastSeen: Date.now(), settings: { sound: true, crises: true, crossings: true }, speed: 1,
    };
  }

  function playerLevel(xp) {
    let lvl = 1, need = 120, acc = 0;
    while (xp >= acc + need) { acc += need; lvl++; need = Math.round(120 * Math.pow(1.3, lvl - 1)); }
    return { level: lvl, into: xp - acc, need };
  }
  function rankTitle(level) {
    let t = RANKS[0][1];
    for (const [l, name] of RANKS) if (level >= l) t = name;
    return t;
  }
  function stationXpNeed(level) { return Math.round(60 * Math.pow(1.3, level - 1)); }
  function canPromote(p) { return p.stationLevel >= stationAt(p.stationIndex).promote; }

  function promote(p) {
    if (!canPromote(p)) return false;
    p.stationIndex++;
    p.stationLevel = 1;
    p.stationXp = 0;
    p.upgrades = {};
    p.reputation = (p.reputation || 0) + 1;
    p.stats.promotions = (p.stats.promotions || 0) + 1;
    return true;
  }

  const ACHIEVEMENTS = [
    { key: 'pertama', label: 'Dinas Pertama', desc: 'Selesaikan dinas pertama', reward: 300000, test: p => p.stats.shifts >= 1 },
    { key: 'bintang3', label: 'Dinas Sempurna', desc: 'Raih 3 bintang dalam satu dinas', reward: 800000, test: p => p.stats.bestStars >= 3 },
    { key: 'kereta100', label: 'Seratus Kereta', desc: 'Berangkatkan 100 kereta', reward: 1000000, test: p => p.stats.trains >= 100 },
    { key: 'kereta1000', label: 'Seribu Kereta', desc: 'Berangkatkan 1.000 kereta', reward: 8000000, test: p => p.stats.trains >= 1000 },
    { key: 'pindah1', label: 'Pindah Tugas', desc: 'Dipromosikan ke stasiun berikutnya', reward: 1500000, test: p => p.stats.promotions >= 1 },
    { key: 'jutawan', label: 'Stasiun Cuan', desc: 'Kumpulkan total Rp 25 jt pendapatan', reward: 2500000, test: p => p.stats.earned >= 25000000 },
    { key: 'kilat10', label: 'Secepat Kilat', desc: '10 kereta Kilat tepat waktu', reward: 2000000, test: p => (p.stats.kilatOnTime || 0) >= 10 },
    { key: 'hub', label: 'Penguasa Koridor', desc: 'Sampai di Hub Koridor', reward: 10000000, test: p => p.stationIndex >= 5 },
  ];

  function dateKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  function dailyMissions(p, date) {
    const key = dateKey(date);
    if (p.missions && p.missions.date === key) return p.missions;
    const r = mulberry32(hashStr(key + ':' + p.stationIndex));
    const st = stationAt(p.stationIndex);
    const tm = tierMult(p.stationIndex);
    const pool = [
      () => { const n = 10 + Math.floor(r() * 3) * 5; return { kind: 'ontime', target: n, label: 'Berangkatkan ' + n + ' kereta tepat waktu' }; },
      () => { const k = st.types[Math.floor(r() * st.types.length)]; const n = 3 + Math.floor(r() * 4); return { kind: 'type', type: k, target: n, label: 'Layani ' + n + ' kereta ' + TYPES[k].label }; },
      () => ({ kind: 'stars', target: 1, label: 'Selesaikan 1 dinas dengan 3 bintang' }),
      () => { const n = 2 + Math.floor(r() * 2); return { kind: 'shifts', target: n, label: 'Selesaikan ' + n + ' dinas' }; },
      () => { const n = Math.round((3 + Math.floor(r() * 4)) * tm) * 1000000; return { kind: 'earn', target: n, label: 'Kumpulkan Rp ' + (n / 1e6).toLocaleString('id-ID') + ' jt dari tiket' }; },
    ];
    const idx = [0, 1, 2, 3, 4];
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const list = idx.slice(0, 3).map(i => Object.assign(pool[i](), { progress: 0, claimed: false, reward: Math.round(400000 * tm * (1 + r()) / 10000) * 10000 }));
    p.missions = { date: key, list };
    return p.missions;
  }

  /** Terapkan hasil dinas ke profil. Mengembalikan ringkasan untuk layar hasil. */
  function applyResult(p, res, date) {
    date = date || new Date();
    const out = { levelBefore: playerLevel(p.xp).level, stationLevelUp: false, newAchievements: [], missionsDone: [] };
    const xpGain = Math.round(res.points / 10);
    p.xp += xpGain;
    out.xpGain = xpGain;
    const income = res.revenue + res.kios;
    p.money += income;
    out.income = income;
    p.stats.shifts++;
    p.stats.trains += res.served;
    p.stats.onTime += res.onTime;
    p.stats.earned += income;
    p.stats.bestStars = Math.max(p.stats.bestStars, res.stars);
    p.stats.kilatOnTime = (p.stats.kilatOnTime || 0) + (res.onTimeByType.kilat || 0);
    if (res.stars >= 1) {
      p.stationXp += xpGain;
      while (p.stationXp >= stationXpNeed(p.stationLevel)) {
        p.stationXp -= stationXpNeed(p.stationLevel);
        p.stationLevel++;
        out.stationLevelUp = true;
      }
    }
    out.levelAfter = playerLevel(p.xp).level;
    // misi harian
    const m = dailyMissions(p, date);
    for (const ms of m.list) {
      if (ms.claimed) continue;
      const before = ms.progress;
      if (ms.kind === 'ontime') ms.progress += res.onTime;
      else if (ms.kind === 'type') ms.progress += res.byType[ms.type] || 0;
      else if (ms.kind === 'stars') ms.progress += res.stars >= 3 ? 1 : 0;
      else if (ms.kind === 'shifts') ms.progress += 1;
      else if (ms.kind === 'earn') ms.progress += res.revenue;
      ms.progress = Math.min(ms.progress, ms.target);
      if (before < ms.target && ms.progress >= ms.target) out.missionsDone.push(ms);
    }
    // rekor
    const st = stationAt(res.stationIndex);
    p.best.push({ points: res.points, stars: res.stars, station: st.name, level: res.stationLevel, date: dateKey(date) });
    p.best.sort((a, b) => b.points - a.points);
    p.best = p.best.slice(0, 10);
    out.newAchievements = checkAchievements(p);
    return out;
  }

  function checkAchievements(p) {
    const got = [];
    for (const a of ACHIEVEMENTS) {
      if (!p.achievements.includes(a.key) && a.test(p)) {
        p.achievements.push(a.key);
        p.money += a.reward;
        got.push(a);
      }
    }
    return got;
  }

  function claimMission(p, idx) {
    const ms = p.missions && p.missions.list[idx];
    if (!ms || ms.claimed || ms.progress < ms.target) return false;
    ms.claimed = true;
    p.money += ms.reward;
    return ms.reward;
  }

  /** Pendapatan kios saat game ditutup (maks 8 jam). */
  function offlineIncome(p, nowMs) {
    const lvl = p.upgrades.kios || 0;
    if (!lvl || !p.lastSeen) return 0;
    const hours = Math.min(8, Math.max(0, (nowMs - p.lastSeen) / 3600000));
    if (hours < 0.1) return 0;
    return Math.round(hours * lvl * 60000 * tierMult(p.stationIndex) / 1000) * 1000;
  }

  function fmtRp(x) {
    x = Math.round(x);
    if (Math.abs(x) >= 1e9) return 'Rp ' + (x / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (Math.abs(x) >= 1e6) return 'Rp ' + (x / 1e6).toFixed(1).replace('.', ',') + ' jt';
    if (Math.abs(x) >= 1e3) return 'Rp ' + Math.round(x / 1e3) + ' rb';
    return 'Rp ' + x;
  }

  return {
    W, H, G, TYPES, STATIONS, UPGRADES, PLATFORM_LEN, ROUTE_TIME, DWELL_MULT, ASSIST_INTERVAL, CCTV_MULT, ACHIEVEMENTS, SHIFT_LEN,
    Shift, stationAt, tierMult, upgradeCost, upgradeMax, buyUpgrade, seasonalEvent,
    defaultProfile, playerLevel, rankTitle, stationXpNeed, canPromote, promote,
    dailyMissions, applyResult, claimMission, checkAchievements, offlineIncome,
    pointAt, buildPathMeta, sAtX, movesConflict, clockStr, fmtRp, mulberry32, dateKey,
  };
});
