/* Gambar stasiun dan kereta sebagai SVG (dilihat dari atas). */
(function (root) {
  'use strict';
  const BK = root.BK;
  const C = { ink: '#1f2f3a', teal: '#17635f', teal2: '#2b8a83', floor: '#f7ecd6', terra: '#c5533a', terra2: '#a8432e', or: '#f08a24', yel: '#ffc93c', green: '#3fa866', red: '#d9403a', seat: '#3b82a8', lock: '#44525c' };

  const r = (x, y, w, h, q, f, e) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${q}" fill="${f}" ${e || ''}/>`;
  const T = (x, y, s, t, o) => {
    o = Object.assign({ a: 'middle', c: '#fff', w: 900 }, o);
    return `<text x="${x}" y="${y}" font-size="${s}" font-family="Nunito" font-weight="${o.w}" fill="${o.c}" text-anchor="${o.a}">${t}</text>`;
  };
  const defs = `<defs>
<pattern id="kawung" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#f0dfbf"/><g fill="#dcc193"><ellipse cx="6.5" cy="6.5" rx="6.6" ry="3" transform="rotate(45 6.5 6.5)"/><ellipse cx="19.5" cy="6.5" rx="6.6" ry="3" transform="rotate(-45 19.5 6.5)"/><ellipse cx="6.5" cy="19.5" rx="6.6" ry="3" transform="rotate(-45 6.5 19.5)"/><ellipse cx="19.5" cy="19.5" rx="6.6" ry="3" transform="rotate(45 19.5 19.5)"/></g></pattern>
<pattern id="tile" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="${C.floor}"/><path d="M20 0H0V20" fill="none" stroke="#ead9b8"/></pattern>
<pattern id="roof" width="12" height="16" patternUnits="userSpaceOnUse"><path d="M0 8Q6 16 12 8M-6 16Q0 24 6 16M6 0Q12 8 18 0M-6 0Q0 8 6 0" fill="none" stroke="#000" stroke-opacity=".17" stroke-width="1.6"/></pattern>
<pattern id="sleep" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#a59b8b"/><rect x="4" width="7" height="16" fill="#6e5a49"/></pattern></defs>`;

  const wall = (x, y, w, h, f) => r(x, y, w, h, 7, f || 'url(#tile)', `stroke="${C.teal}" stroke-width="4"`);
  const label = (x, y, w, t) => r(x, y, w, 15, 7.5, C.teal) + T(x + w / 2, y + 11, 9.5, t);
  const gap = (x, y, w, h) => r(x, y, w, h, 0, '#f3e4c6');
  const plant = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k || 1})"><circle r="8" fill="#b8653f"/>${[0, 60, 120, 180, 240, 300].map(a => `<ellipse cx="6" rx="6.5" ry="2.8" fill="#4f9d5b" transform="rotate(${a})"/>`).join('')}<circle r="2.4" fill="#2f7a42"/></g>`;
  const seat = (x, y, s, f) => r(x - s / 2, y - s * 0.46, s, s * 0.92, s * 0.24, f);
  const staff = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="7.6" ry="4.8" fill="${C.teal}"/><circle cx="${x}" cy="${y}" r="4.1" fill="${C.red}"/>`;
  const padlock = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-6 -4V-9A6 6 0 0 1 6 -9V-4" fill="none" stroke="#fff" stroke-width="3.2"/><rect x="-10" y="-5" width="20" height="16" rx="4" fill="#fff"/><circle cy="2.5" r="2.6" fill="${C.lock}"/></g>`;
  const locked = (x, y, w, h, t, price) => r(x, y, w, h, 7, C.lock, `stroke="${C.teal}" stroke-width="4"`) + T(x + w / 2, y + 21, 11, t, { c: '#dbe3e7' }) + padlock(x + w / 2, y + h / 2 + 2)
    + (price ? r(x + w / 2 - 34, y + h - 27, 68, 19, 9.5, C.or) + T(x + w / 2, y + h - 13.5, 11, price) : T(x + w / 2, y + h - 14, 10.5, 'Tahap berikutnya', { c: '#b4c0c7', w: 700 }));
  const ghost = (x, y, w, h) => r(x, y, w, h, 4, 'none', 'stroke="#c9b48a" stroke-width="1.8" stroke-dasharray="4 3"');

  // Satu peron dengan relnya. Peron ke-2 dan seterusnya dicapai lewat terowongan.
  function platform(g, i) {
    const y = -BK.PLAT_GAP * i, S = BK.STAIR;
    let s = r(-1200, 52 + y, 2940, 52, 0, 'url(#sleep)') + r(-1200, 63 + y, 2940, 4, 0, '#e3e7ea') + r(-1200, 89 + y, 2940, 4, 0, '#e3e7ea');
    s += r(-1200, 136 + y, 2940, 110, 0, '#d8d0c0') + r(-1200, 138 + y, 2940, 5, 0, C.yel);
    for (let k = -5; k < 13; k++) s += r(k * 72 + 4, 148 + y, 1.5, 94, 0, '#c4baa6');
    s += r(4, 222 + y, 40, 12, 4, '#8a5a36') + r(488, 222 + y, 44, 12, 4, '#8a5a36') + (g.lv.peron ? '' : plant(28, 204 + y)) + plant(512, 204 + y);
    if (i) s += stairs(S.up, 236 + y); else if (g.lv.peron) s += stairs(S.down, 231);
    return s;
  }
  const stairs = (x, y) => r(x - 20, y - 9, 40, 18, 4, '#6d7780') + [0, 1, 2, 3, 4].map(k => r(x - 16 + k * 7, y - 7, 4, 14, 1, k < 3 ? '#cfd6da' : '#98a3aa')).join('');
  function nextPlatform(g, i) {
    const y = -BK.PLAT_GAP * i, price = 'Rp ' + BK.fmt(g.cost('peron'));
    return `<rect x="16" y="${140 + y}" width="508" height="100" rx="12" fill="#9dbf7b" stroke="#6f9152" stroke-width="3" stroke-dasharray="10 8"/>`
      + T(270, 178 + y, 19, `Lahan peron ${i + 1}`, { c: '#33502a' }) + r(205, 192 + y, 130, 30, 15, C.or) + T(270, 213 + y, 17, price, { c: C.ink });
  }

  function station(g) {
    const site = BK.siteAt(g.site), P = 1 + g.lv.peron, X = (k, i) => g.pos(k, i);
    const G = BK.GEO, ns = g.scanners(), nk = g.count('cetak'), nd = g.count('periksa'), nl = g.count('gate');
    let s = r(-1200, -1000, 2940, 2200, 0, '#a9cb86');
    for (let i = 0; i < P; i++) s += platform(g, i);
    if (P < BK.MAX_PLATS) s += nextPlatform(g, P);
    for (const y of P < BK.MAX_PLATS ? [] : [-34 - BK.PLAT_GAP * (P - 1)]) s += r(-1200, y - 26, 2940, 52, 0, 'url(#sleep)') + r(-1200, y - 15, 2940, 4, 0, '#e3e7ea') + r(-1200, y + 11, 2940, 4, 0, '#e3e7ea');
    // gedung
    s += r(16, 256, 508, 412, 14, C.ink, 'opacity=".25"') + r(14, 252, 512, 412, 14, site.roof) + r(14, 252, 512, 412, 14, 'url(#roof)') + r(26, 264, 488, 390, 8, C.floor);
    const price = k => 'Rp ' + BK.fmt(g.cost(k));
    if (g.lv.vip) {
      s += wall(30, 268, 112, 130, '#ead9ec') + r(36, 274, 100, 16, 4, '#7a5a8c');
      BK.VIP_SEATS.forEach((p, i) => { if (i < g.vipSeats()) s += seat(p[0], p[1], 19, '#8d5fa6'); });
      s += plant(122, 344);
    } else s += locked(30, 268, 112, 130, 'Ruang VIP', price('vip'));
    s += wall(150, 268, 240, 130);
    BK.HALL_SEATS.forEach((p, i) => { s += i < g.hallCap() ? seat(p[0], p[1], 17, '#5aa7a0') : ''; });
    if (g.lv.vip) s += gap(136, 334, 20, 26);
    // gate
    s += nl > 3 ? gap(258 - 13 * nl, 244, 24 + 26 * nl, 34) : gap(222, 244, 96, 34);
    for (let i = 0; i < nl; i++) s += r(X('gate', i) - 10, 258, 4, 18, 2, C.ink) + r(X('gate', i) + 6, 258, 4, 18, 2, C.ink);
    // kios
    if (g.lv.kopi) {
      s += wall(398, 268, 112, 130, '#f6e1c3') + gap(388, 330, 12, 30) + r(410, 284, 88, 16, 4, '#9b6237') + r(416, 287, 14, 9, 2, '#f4d58a') + r(434, 287, 14, 9, 2, '#e8a35d') + r(476, 285, 14, 12, 3, '#39444c') + staff(456, 278)
        + `<circle cx="428" cy="366" r="9" fill="#c98b56"/><circle cx="478" cy="366" r="9" fill="#c98b56"/><circle cx="430" cy="365" r="3.2" fill="#fff"/><circle cx="480" cy="365" r="3.2" fill="#fff"/>` + label(414, 379, 80, 'Kopi &amp; roti');
    } else s += locked(398, 268, 112, 130, 'Kopi &amp; roti', price('kopi'));
    // cetak
    s += wall(30, 406, 140, 126) + gap(84, 526, 32, 20) + gap(164, 492, 20, 26);
    for (let i = 0; i < Math.max(3, nk); i++) s += i < nk ? r(X('cetak', i) - 10, 414, 20, 24, 4, C.or) + r(X('cetak', i) - 7, 417, 14, 11, 2, '#d8f1f5') + r(X('cetak', i) - 5, 431, 10, 3, 1, '#fff') : ghost(G.kiosk[i] - 10, 414, 20, 24);
    // periksa
    s += wall(178, 406, 184, 126, '#fbe9dc') + gap(164, 492, 20, 26) + gap(255, 394, 30, 20);
    for (let i = 0; i < Math.max(3, nd); i++) { const x = i < nd ? X('periksa', i) : G.desk[i], w = nd > 3 ? 26 : 30; s += i < nd ? staff(x, 419) + r(x - w / 2, 424, w, 11, 3, '#9b6237') + r(x - 6, 426, 12, 6, 1.5, '#2b3a44') : ghost(x - 15, 420, 30, 14); }
    if (ns) {
      s += wall(370, 406, 140, 126, '#dcebf0');
      for (let i = 0; i < Math.max(3, ns); i++) { const x = i < ns ? X('pindai', i) : G.scan[i]; s += i < ns ? r(x - 11, 418, 22, 20, 5, '#2b6f8a') + `<circle cx="${x}" cy="427" r="6" fill="#bfe3ea"/><circle cx="${x}" cy="427" r="2.6" fill="${C.ink}"/>` : ghost(x - 11, 418, 22, 20); }
      s += gap(372, 392, 16, 22) + gap(356, 504, 20, 26);
    } else s += locked(370, 406, 140, 126, 'Pindai wajah', price('pindai'));
    // lobi
    s += wall(30, 540, 332, 110, 'url(#kawung)') + gap(84, 530, 32, 14) + plant(46, 634) + plant(346, 556);
    if (ns) s += gap(318, 526, 24, 20);
    if (g.lv.oleh) {
      s += wall(370, 540, 140, 110, '#f3e6c0') + gap(356, 584, 20, 28) + r(392, 556, 104, 16, 4, '#9b6237') + staff(444, 551);
      ['#c5533a', '#3fa866', '#ffc93c', '#2e86ab', '#d96c9f'].forEach((c, i) => { s += r(398 + i * 19, 559, 13, 10, 2, c); });
      s += r(398, 620, 40, 12, 3, '#9b6237') + r(456, 620, 40, 12, 3, '#9b6237') + r(402, 622, 9, 8, 2, '#c5533a') + r(415, 622, 9, 8, 2, '#ffc93c') + r(460, 622, 9, 8, 2, '#3fa866') + r(473, 622, 9, 8, 2, '#2e86ab');
    } else s += locked(370, 540, 140, 110, 'Oleh-oleh', price('oleh'));
    s += gap(246, 640, 48, 26);
    // jalan
    s += r(-1200, 682, 2940, 52, 0, '#5d6872');
    for (let i = -5; i < 12; i++) s += r(i * 84 + 10, 724, 44, 3, 1.5, '#fff', 'opacity=".7"');
    s += [0, 1, 2, 3, 4].map(i => r(246 + i * 11, 684, 6, 36, 1, '#fff')).join('');
    s += r(54, 688, 70, 24, 7, '#2f9e6e') + r(68, 692, 38, 16, 4, '#d8f1f5') + r(402, 688, 54, 23, 7, '#e9eef0') + r(414, 692, 28, 15, 4, '#6a8a99');
    return defs + s;
  }

  // Tulisan di atas penumpang supaya selalu terbaca.
  function labels(g) {
    return (g.lv.vip ? label(38, 380, 56, 'Ruang VIP') : '') + (g.lv.pindai ? label(434, 512, 70, 'Pindai wajah') : '') + (g.lv.oleh ? label(446, 634, 58, 'Oleh-oleh') : '')
      + label(156, 380, 74, 'Ruang tunggu') + label(38, 512, 40, 'Cetak') + label(290, 512, 66, 'Periksa tiket') + label(300, 630, 56, 'Lobi')
      + r(222, 240, 96, 18, 5, C.teal) + T(270, 253, 10.5, 'GATE PERON')
      + (g.lv.peron ? g.plats.map((pl, i) => r(8, 180 - BK.PLAT_GAP * i, 74, 22, 6, C.teal) + T(45, 196 - BK.PLAT_GAP * i, 14, `Peron ${i + 1}`)).join('') : '') + r(222, 652, 96, 18, 5, C.teal) + T(270, 665, 10.5, 'PINTU MASUK');
  }

  // Warna kursi per kelas: Ekonomi, Ekonomi Premium, Bisnis, Eksekutif, Luxury
  const SEATS = [['#3b82a8', '#2a6180'], ['#2f9e8a', '#1f7566'], ['#b8653f', '#8f4a2a'], ['#7a4f9a', '#5a3874'], ['#c79a2b', '#96711a']];
  function train(cars, cls, loco) {
    cls = Math.min(cls, SEATS.length - 1);
    const G = BK.GEO, y = G.carY, h = G.carH;
    let s = `<g transform="translate(-44 ${y})">` + r(0, 4, 102, h, 16, C.ink, 'opacity=".25"')
      + `<path d="M102 0H26Q0 0 0 ${h / 2}Q0 ${h} 26 ${h}H102z" fill="${loco || C.teal}"/><path d="M20 14Q8 ${h / 2} 20 ${h - 14}L30 ${h - 20}V20z" fill="#bfe3ea"/>` + r(38, 0, 7, h, 0, C.or) + r(56, 14, 36, h - 28, 6, '#fff', 'opacity=".2"')
      + [0, 1, 2].map(i => r(63 + i * 9, 22, 4, h - 44, 2, '#000', 'opacity=".35"')).join('') + '</g>';
    for (let i = 0; i < cars; i++) {
      const x = G.carX(i), w = G.carW;
      s += r(x - 5, y + h / 2 - 6, 7, 12, 2, '#39444c') + r(x, y + 4, w, h, 9, C.ink, 'opacity=".25"') + r(x, y, w, h, 9, '#f4f7f8') + r(x, y, w, 6, 3, C.or) + r(x, y + h - 6, w, 6, 3, C.or) + r(x + 5, y + 8, w - 10, h - 16, 5, '#e6d3b1');
      for (let k = 0; k < BK.CAR_SEATS; k++) { const p = BK.carSeat(k); s += seat(x + p[0], y + p[1], 17.5, SEATS[cls][0]) + r(x + p[0] + 5, y + p[1] - 7, 3.4, 14, 1.6, SEATS[cls][1]); }
      for (const d of [15, 141]) s += r(x + d - 11, y + h - 8, 22, 9, 2, C.yel);
    }
    return s;
  }

  root.ART = { C, station, labels, train };
})(self);
