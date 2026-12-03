/* Kepala Stasiun Nusantara — tampilan, input, menu & penyimpanan. */
(function () {
  'use strict';
  const KS = window.KS;
  const SFX = window.SFX;
  const SAVE_KEY = 'ksn_save_v1';
  const GAME_MIN_PER_SEC = 0.5;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------------------
  // Simpan / muat
  // ---------------------------------------------------------------------------
  function load() {
    const def = KS.defaultProfile();
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return def;
      const p = JSON.parse(raw);
      return Object.assign(def, p, {
        stats: Object.assign(def.stats, p.stats || {}),
        settings: Object.assign(def.settings, p.settings || {}),
        upgrades: p.upgrades || {},
      });
    } catch (e) { return def; }
  }
  function save() {
    profile.lastSeen = Date.now();
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(profile)); } catch (e) { /* penuh / diblokir */ }
  }

  let profile = load();
  SFX.setEnabled(profile.settings.sound);

  // ---------------------------------------------------------------------------
  // Status permainan
  // ---------------------------------------------------------------------------
  let shift = null;
  let selectedId = null;
  let paused = false;
  let speed = [1, 2, 4].includes(profile.speed) ? profile.speed : 1;
  let screen = 'home';
  let lastTs = 0;
  let uiTimer = 0;
  let floaters = [];
  let lastChime = 0;
  let bannerUntil = 0;
  let staticLayer = null;
  let lastCardsHtml = '';

  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const view = { scale: 1, ox: 0, oy: 0, dpr: 1, cw: 0, ch: 0 };

  // ---------------------------------------------------------------------------
  // Toast & modal
  // ---------------------------------------------------------------------------
  function toast(text, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = text;
    const box = $('toast');
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(() => el.remove(), 2200);
  }
  function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* abaikan */ } }

  function openModal(html) {
    const m = $('modal');
    m.innerHTML = '<div class="dialog">' + html + '</div>';
    m.classList.remove('hidden');
  }
  function closeModal() { $('modal').classList.add('hidden'); $('modal').innerHTML = ''; }

  // ---------------------------------------------------------------------------
  // Ukuran kanvas
  // ---------------------------------------------------------------------------
  function resize() {
    const stage = $('stage');
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    view.dpr = dpr;
    view.cw = Math.max(1, r.width);
    view.ch = Math.max(1, r.height);
    canvas.width = Math.round(view.cw * dpr);
    canvas.height = Math.round(view.ch * dpr);
    // Perbesar ke area yang berisi rel (stasiun kecil tampil lebih besar)
    let y0 = 0, y1 = KS.H;
    if (shift) {
      y0 = Math.max(0, shift.tracks[0].y - shift.spacing - 30);
      y1 = Math.min(KS.H, Math.max(shift.yD + 50, shift.tracks[shift.nTracks - 1].y + 30));
    }
    view.scale = Math.min(view.cw / KS.W, view.ch / (y1 - y0));
    view.ox = (view.cw - KS.W * view.scale) / 2;
    view.oy = (view.ch - (y1 - y0) * view.scale) / 2 - y0 * view.scale;
    staticLayer = null;
  }
  window.addEventListener('resize', () => { if (shift) resize(); });

  function toLogical(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.ox) / view.scale, y: (e.clientY - r.top - view.oy) / view.scale };
  }

  // ---------------------------------------------------------------------------
  // Gambar
  // ---------------------------------------------------------------------------
  const G = KS.G;

  function railLine(c, x1, y1, x2, y2, opts) {
    opts = opts || {};
    const len = Math.hypot(x2 - x1, y2 - y1);
    const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
    if (!opts.noSleepers) {
      c.strokeStyle = opts.sleeper || '#4e342e';
      c.lineWidth = 11;
      c.setLineDash([3, 6]);
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      c.setLineDash([]);
    }
    c.strokeStyle = opts.rail || '#b0bec5';
    c.lineWidth = opts.railW || 1.6;
    for (const o of [-3, 3]) {
      c.beginPath(); c.moveTo(x1 + nx * o, y1 + ny * o); c.lineTo(x2 + nx * o, y2 + ny * o); c.stroke();
    }
  }

  function buildStatic() {
    const s = shift;
    const off = document.createElement('canvas');
    off.width = canvas.width; off.height = canvas.height;
    const c = off.getContext('2d');
    c.fillStyle = '#0e1f14';
    c.fillRect(0, 0, off.width, off.height);
    c.setTransform(view.dpr * view.scale, 0, 0, view.dpr * view.scale, view.dpr * view.ox, view.dpr * view.oy);
    // tanah
    c.fillStyle = '#2d5a36';
    c.fillRect(0, 0, KS.W, KS.H);
    // pola rumput
    const rnd = KS.mulberry32(99);
    c.fillStyle = 'rgba(255,255,255,0.04)';
    for (let i = 0; i < 260; i++) c.fillRect(rnd() * KS.W, rnd() * KS.H, 2, 2);
    // ballast area stasiun
    const top = s.tracks[0].y - s.spacing + 4, bot = s.tracks[s.nTracks - 1].y + 16;
    c.fillStyle = '#5b5446';
    c.fillRect(G.innerX - 20, top, G.endX - G.innerX + 40, bot - top);
    c.fillRect(0, s.yU - 14, G.outerX + 10, s.yD - s.yU + 28);
    c.fillRect(KS.W - G.outerX - 10, s.yU - 14, G.outerX + 10, s.yD - s.yU + 28);
    // peron
    const L = s.platformLen;
    for (const trk of s.tracks) {
      const y0 = trk.y - s.spacing + 12, y1 = trk.y - 11;
      c.fillStyle = '#a7a59c';
      c.fillRect(G.platformCX - L / 2, y0, L, y1 - y0);
      c.fillStyle = '#ffd600';
      c.fillRect(G.platformCX - L / 2, y1 - 3, L, 2);
      c.fillStyle = 'rgba(0,0,0,.25)';
      c.fillRect(G.platformCX - L / 2, y0, L, 3);
      c.fillStyle = '#263238';
      c.font = 'bold 12px system-ui, sans-serif';
      c.textBaseline = 'middle';
      c.fillText('Jalur ' + (trk.i + 1), G.platformCX - L / 2 + 8, (y0 + y1) / 2);
    }
    // papan nama stasiun
    const boardY = Math.max(2, s.tracks[0].y - s.spacing - 22);
    c.font = 'bold 14px system-ui, sans-serif';
    const name = s.station.name.toUpperCase();
    const tw = c.measureText(name).width + 24;
    c.fillStyle = '#0d47a1';
    roundRect(c, G.platformCX - tw / 2, boardY, tw, 20, 4); c.fill();
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.fillText(name, G.platformCX, boardY + 10.5);
    c.textAlign = 'left';
    // label arah
    c.font = 'bold 12px system-ui, sans-serif';
    c.fillStyle = 'rgba(255,255,255,.55)';
    c.fillText('◀ Arah Barat', 8, s.yD + 30);
    c.textAlign = 'right';
    c.fillText('Arah Timur ▶', KS.W - 8, s.yU - 26);
    c.textAlign = 'left';
    // wesel (semua kemungkinan, redup)
    for (const trk of s.tracks) {
      for (const ly of [s.yU, s.yD]) {
        railLine(c, G.outerX, ly, G.innerX, trk.y, { rail: '#78909c', sleeper: '#4a3b33', railW: 1.2 });
        railLine(c, KS.W - G.outerX, ly, KS.W - G.innerX, trk.y, { rail: '#78909c', sleeper: '#4a3b33', railW: 1.2 });
      }
    }
    // sepur stasiun & jalur utama
    for (const trk of s.tracks) railLine(c, G.innerX, trk.y, G.endX, trk.y);
    for (const ly of [s.yU, s.yD]) {
      railLine(c, -10, ly, G.outerX, ly);
      if (s.singleEast) {
        railLine(c, KS.W - G.outerX, ly, KS.W - 130, ly);
        railLine(c, KS.W - 130, ly, KS.W - 80, G.centerY);
      } else railLine(c, KS.W - G.outerX, ly, KS.W + 10, ly);
    }
    if (s.singleEast) {
      railLine(c, KS.W - 80, G.centerY, KS.W + 10, G.centerY);
      c.font = 'bold 11px system-ui, sans-serif';
      c.fillStyle = '#ffe082';
      c.textAlign = 'right';
      c.fillText('Jalur tunggal', KS.W - 6, G.centerY + 26);
      c.textAlign = 'left';
    }
    staticLayer = off;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function signalState(side, kind, outerY, innerY) {
    for (const mv of shift.moves[side]) {
      if (mv.kind !== kind) continue;
      if (outerY != null && mv.outerY !== outerY) continue;
      if (innerY != null && mv.innerY !== innerY) continue;
      return mv.ready ? 'green' : 'yellow';
    }
    return 'red';
  }

  function drawSignal(x, y, state, time, big) {
    const r = big ? 6 : 4.5;
    ctx.fillStyle = '#212121';
    roundRect(ctx, x - r - 2, y - r - 2, (r + 2) * 2, (r + 2) * 2, 3); ctx.fill();
    let col = '#e53935';
    if (state === 'green') col = '#00e676';
    if (state === 'yellow') col = (Math.floor(time * 4) % 2) ? '#ffca28' : '#5d4a00';
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (state !== 'red') {
      ctx.fillStyle = col === '#5d4a00' ? 'transparent' : col + '55';
      ctx.beginPath(); ctx.arc(x, y, r + 4, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawActiveMoves() {
    for (const side of ['W', 'E']) {
      for (const mv of shift.moves[side]) {
        const ox = side === 'W' ? G.outerX : KS.W - G.outerX;
        const ix = side === 'W' ? G.innerX : KS.W - G.innerX;
        const col = mv.ready ? '#69f0ae' : '#ffd740';
        railLine(ctx, ox, mv.outerY, ix, mv.innerY, { noSleepers: true, rail: col, railW: 2.4 });
      }
    }
  }

  function carColors(tr, i) {
    const t = tr.type;
    if (t.key === 'barang') return i === 0 ? ['#ff8f00', '#3e2723'] : [(i % 3 === 0 ? '#6d4c41' : i % 3 === 1 ? '#455a64' : '#8d6e63'), null];
    if (t.key === 'kilat') return [i === 0 ? '#ffffff' : '#eceff1', '#d32f2f'];
    return [i === 0 ? shade(t.color, -0.25) : t.color, t.accent];
  }
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    r = Math.round(r * (1 + f)); g = Math.round(g * (1 + f)); b = Math.round(b * (1 + f));
    return 'rgb(' + Math.min(255, r) + ',' + Math.min(255, g) + ',' + Math.min(255, b) + ')';
  }

  function drawTrain(tr, time) {
    const pts = tr.pts, cum = tr.cum;
    const cl = tr.type.carLen;
    const sel = tr.id === selectedId;
    for (let i = 0; i < tr.type.cars; i++) {
      const sh = tr.s - i * cl;
      const a = KS.pointAt(pts, cum, sh - 1.5);
      const b = KS.pointAt(pts, cum, sh - cl + 1.5);
      if (Math.max(a.x, b.x) < -20 || Math.min(a.x, b.x) > KS.W + 20) continue;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const ang = Math.atan2(a.y - b.y, a.x - b.x);
      const l = Math.hypot(a.x - b.x, a.y - b.y);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      if (sel) { ctx.fillStyle = 'rgba(255,179,0,.55)'; roundRect(ctx, -l / 2 - 4, -11, l + 8, 22, 6); ctx.fill(); }
      const [body, stripe] = carColors(tr, i);
      ctx.fillStyle = body;
      roundRect(ctx, -l / 2, -6.5, l, 13, i === 0 ? 5 : 2.5); ctx.fill();
      if (stripe) { ctx.fillStyle = stripe; ctx.fillRect(-l / 2 + 2, -1.2, l - 4, 2.4); }
      if (i === 0) {
        ctx.fillStyle = '#263238';
        ctx.fillRect(l / 2 - 6, -5, 3, 10); // kaca depan
        ctx.fillStyle = '#fff59d';
        ctx.fillRect(l / 2 - 1.5, -4.5, 1.5, 2.5); ctx.fillRect(l / 2 - 1.5, 2, 1.5, 2.5);
      } else if (tr.type.stops) {
        ctx.fillStyle = 'rgba(200,230,255,.75)';
        for (let w = -l / 2 + 5; w < l / 2 - 4; w += 6) ctx.fillRect(w, -5, 3.5, 2.2);
      }
      ctx.restore();
    }
    drawTrainTag(tr, time);
  }

  function drawTrainTag(tr, time) {
    const head = KS.pointAt(tr.pts, tr.cum, tr.s - 4);
    if (head.x < -10 || head.x > KS.W + 10) return;
    let text = null, bg = 'rgba(0,0,0,.72)', fg = '#fff';
    const front = shift.isFrontOfLine(tr);
    if (tr.state === 'approach' && front) {
      text = (tr.waitHome > 0.5 ? '⚠ ' : '') + tr.name;
      bg = tr.waitHome > 3 ? '#c62828' : '#ef6c00';
      if (tr.id === selectedId) { bg = '#ffb300'; fg = '#1d1300'; }
    } else if (tr.state === 'ready' && !tr.outRoute && !tr.outRequested) {
      text = '▶ ' + tr.name; bg = '#2e7d32';
    } else if (tr.id === selectedId) {
      text = tr.name;
    }
    if (tr.brokenUntil > shift.t) { text = '🔧 Mogok ' + Math.ceil(tr.brokenUntil - shift.t) + "' • " + tr.name; bg = '#6a1b9a'; fg = '#fff'; }
    else if (tr.overtakenBy && tr.overtakenBy.departedAt == null && tr.track != null && tr.state !== 'departing' && !text) {
      text = '⏸ Disusul ' + tr.overtakenBy.name; bg = '#37474f';
    }
    if (tr.state === 'dwell') {
      const f = 1 - tr.dwellLeft / tr.dwellTotal;
      const c = KS.pointAt(tr.pts, tr.cum, tr.s - tr.len / 2);
      ctx.fillStyle = 'rgba(0,0,0,.6)';
      ctx.fillRect(c.x - 22, c.y - 17, 44, 5);
      ctx.fillStyle = '#ffd54f';
      ctx.fillRect(c.x - 22, c.y - 17, 44 * Math.max(0, Math.min(1, f)), 5);
    }
    if (!text) return;
    ctx.font = 'bold 12px system-ui, sans-serif';
    const w = ctx.measureText(text).width + 12;
    let x = head.x - (tr.dir > 0 ? w : 0);
    x = Math.max(2, Math.min(KS.W - w - 2, x));
    const y = head.y + (tr.dir > 0 ? -28 : 12);
    ctx.fillStyle = bg;
    roundRect(ctx, x, y, w, 17, 8); ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 6, y + 9);
  }

  function drawSelectionOverlay() {
    const tr = selectedId != null ? shift.trainById(selectedId) : null;
    if (!tr || tr.state !== 'approach' || tr.inRoute) return;
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const trk of shift.tracks) {
      const c = shift.checkRouteIn(tr, trk.i);
      const h = Math.min(30, shift.spacing - 8);
      ctx.fillStyle = c.ok ? (c.warn ? 'rgba(255,193,7,.32)' : 'rgba(0,230,118,.32)') : 'rgba(229,57,53,.20)';
      roundRect(ctx, G.innerX + 4, trk.y - h / 2, G.endX - G.innerX - 8, h, 6); ctx.fill();
      if (c.ok) {
        ctx.strokeStyle = c.warn ? '#ffc107' : '#00e676';
        ctx.lineWidth = 2;
        roundRect(ctx, G.innerX + 4, trk.y - h / 2, G.endX - G.innerX - 8, h, 6); ctx.stroke();
      }
      const label = c.ok ? (c.warn ? '⚠ ' + c.warn + ' — ketuk untuk masuk' : '✓ Ketuk: masuk Jalur ' + (trk.i + 1)) : '✕ ' + c.reason;
      if (!trk.train) {
        ctx.fillStyle = 'rgba(0,0,0,.65)';
        const w = ctx.measureText(label).width + 14;
        roundRect(ctx, 800 - w / 2, trk.y - 9, w, 18, 9); ctx.fill();
        ctx.fillStyle = c.ok ? '#b9f6ca' : '#ffcdd2';
        ctx.fillText(label, 800, trk.y + 0.5);
      }
    }
    ctx.textAlign = 'left';
  }

  function render(time) {
    if (!staticLayer) buildStatic();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(staticLayer, 0, 0);
    ctx.setTransform(view.dpr * view.scale, 0, 0, view.dpr * view.scale, view.dpr * view.ox, view.dpr * view.oy);
    const s = shift;
    // gangguan wesel
    for (const trk of s.tracks) {
      if (s.t < trk.blockedUntil) {
        ctx.fillStyle = 'rgba(229,57,53,.25)';
        ctx.fillRect(G.innerX - 40, trk.y - 10, 80, 20);
        ctx.fillStyle = '#ff8a80';
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.fillText('⚠ Wesel macet ' + Math.ceil(trk.blockedUntil - s.t) + "'", G.innerX - 38, trk.y - 14);
      }
    }
    drawActiveMoves();
    // petak jalur tunggal & sinyal rusak
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    if (s.singleEast) {
      const b = s.blockE.by;
      const coming = b && b.dir < 0 && (b.state === 'hidden' || b.state === 'waitingEntry');
      const txt = b ? 'Petak timur: ' + b.name + (coming ? ' (menuju stasiun)' : '') : (s.blockEFree() ? 'Petak timur: kosong' : 'Petak timur: menunggu aman');
      const w = ctx.measureText(txt).width + 14;
      ctx.fillStyle = b ? 'rgba(198,40,40,.85)' : 'rgba(46,125,50,.85)';
      roundRect(ctx, KS.W - w - 4, G.centerY - 50, w, 18, 9); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(txt, KS.W - w + 3, G.centerY - 40.5);
    }
    for (const side of ['W', 'E']) {
      if (s.t < s.signalFail[side]) {
        const txt = '🚦 Sinyal rusak ' + Math.ceil(s.signalFail[side] - s.t) + "'";
        const w = ctx.measureText(txt).width + 14;
        const x = side === 'W' ? 4 : KS.W - w - 4;
        ctx.fillStyle = 'rgba(106,27,154,.9)';
        roundRect(ctx, x, G.centerY + 34, w, 18, 9); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(txt, x + 7, G.centerY + 43.5);
      }
    }
    drawSelectionOverlay();
    // sinyal masuk
    drawSignal(G.homeX, s.yU - 16, signalState('W', 'in', s.yU, null), time, true);
    drawSignal(KS.W - G.homeX, s.yD + 16, signalState('E', 'in', s.yD, null), time, true);
    // sinyal keluar
    for (const trk of s.tracks) {
      const t = trk.train;
      if (t && t.dir > 0) drawSignal(G.endX + 6, trk.y - 12, signalState('E', 'out', null, trk.y), time, false);
      if (t && t.dir < 0) drawSignal(G.innerX - 6, trk.y + 12, signalState('W', 'out', null, trk.y), time, false);
    }
    for (const tr of s.trains) {
      if (tr.state === 'hidden' || tr.state === 'waitingEntry' || tr.state === 'done') continue;
      drawTrain(tr, time);
    }
    // antrean di luar layar
    for (const dir of [1, -1]) {
      const q = s.queuedCount(dir);
      if (!q) continue;
      const x = dir > 0 ? 4 : KS.W - 70, y = dir > 0 ? s.yU - 44 : s.yD + 26;
      ctx.fillStyle = '#c62828';
      roundRect(ctx, x, y, 66, 18, 9); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText((dir > 0 ? '' : '') + '+' + q + ' antre', x + 8, y + 9.5);
    }
    // hujan
    if (s.t < s.rainUntil) {
      ctx.strokeStyle = 'rgba(180,210,255,.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const off = (time * 600) % 40;
      for (let i = 0; i < 90; i++) {
        const x = (i * 97) % KS.W, y = ((i * 53) % KS.H + off * 3) % KS.H;
        ctx.moveTo(x, y); ctx.lineTo(x - 4, y + 12);
      }
      ctx.stroke();
    }
    // teks melayang
    const now = performance.now() / 1000;
    floaters = floaters.filter(f => now - f.t0 < 1.8);
    for (const f of floaters) {
      const k = (now - f.t0) / 1.8;
      ctx.globalAlpha = 1 - k;
      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.fillStyle = f.color;
      ctx.strokeStyle = 'rgba(0,0,0,.7)';
      ctx.lineWidth = 3;
      ctx.textAlign = 'center';
      ctx.strokeText(f.text, f.x, f.y - k * 30);
      ctx.fillText(f.text, f.x, f.y - k * 30);
      ctx.textAlign = 'left';
      ctx.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------
  function hitTrain(p) {
    let best = null, bd = 26;
    for (const tr of shift.trains) {
      if (tr.state === 'hidden' || tr.state === 'waitingEntry' || tr.state === 'done') continue;
      for (let i = 0; i < tr.type.cars; i++) {
        const c = KS.pointAt(tr.pts, tr.cum, tr.s - i * tr.type.carLen - tr.type.carLen / 2);
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bd) { bd = d; best = tr; }
      }
    }
    return best;
  }
  function hitTrack(p) {
    if (p.x < G.innerX - 10 || p.x > G.endX + 10) return null;
    let best = null, bd = shift.spacing / 2;
    for (const trk of shift.tracks) {
      const d = Math.abs(trk.y - p.y);
      if (d < bd) { bd = d; best = trk.i; }
    }
    return best;
  }

  canvas.addEventListener('pointerdown', e => {
    if (!shift || paused || shift.finished) return;
    SFX.unlock();
    const p = toLogical(e);
    const sel = selectedId != null ? shift.trainById(selectedId) : null;
    const k = hitTrack(p);
    // Saat kereta terpilih, ketukan di jalur kosong = atur rute masuk
    if (sel && sel.state === 'approach' && !sel.inRoute && k != null && !shift.tracks[k].train) { tryRouteIn(sel, k); return; }
    const hit = hitTrain(p);
    if (hit) { onTrainTap(hit); return; }
    if (sel && sel.state === 'approach' && !sel.inRoute && k != null) { tryRouteIn(sel, k); return; }
    if (k != null && shift.tracks[k].train) { onTrainTap(shift.tracks[k].train); return; }
    selectedId = null;
  });

  function tryRouteIn(tr, k) {
    const r = shift.setRouteIn(tr.id, k);
    if (r.ok) {
      SFX.route();
      if (r.warn) toast(r.warn + ': sebagian penumpang kecewa', 'bad');
      else toast(tr.name + ' → Jalur ' + (k + 1));
      selectedId = null;
    } else {
      SFX.error(); vibrate(40);
      toast(r.reason, 'bad');
    }
  }

  function onTrainTap(tr) {
    SFX.tap();
    if (tr.state === 'approach') {
      if (tr.inRoute) { toast('Rute masuk ' + tr.name + ' sudah diatur'); return; }
      if (!shift.isFrontOfLine(tr)) { toast('Layani kereta di depannya dulu', 'bad'); return; }
      selectedId = selectedId === tr.id ? null : tr.id;
      return;
    }
    if (tr.state === 'entering' || tr.state === 'dwell' || tr.state === 'ready') {
      if (tr.outRoute) { toast('Sinyal keluar ' + tr.name + ' sudah disiapkan'); return; }
      const r = shift.setRouteOut(tr.id);
      if (r.ok) {
        SFX.route();
        if (r.queued) toast(tr.name + ' dijadwalkan berangkat ' + KS.clockStr(tr.schedDep), 'good');
        else toast(tr.type.stops ? tr.name + ' diberi sinyal berangkat' : tr.name + ' diberi sinyal langsung', 'good');
      } else { SFX.error(); vibrate(40); toast(r.reason, 'bad'); }
      selectedId = null;
      return;
    }
    if (tr.state === 'departing') toast(tr.name + ' sedang berangkat');
  }

  $('cards').addEventListener('click', e => {
    const el = e.target.closest('.card');
    if (!el || !shift || paused) return;
    SFX.unlock();
    const tr = shift.trainById(Number(el.dataset.id));
    if (!tr) return;
    if (tr.state === 'hidden' || tr.state === 'waitingEntry') { toast(tr.name + ' belum masuk area stasiun'); return; }
    onTrainTap(tr);
    lastCardsHtml = '';
  });

  // ---------------------------------------------------------------------------
  // HUD, kartu kereta, petunjuk
  // ---------------------------------------------------------------------------
  const ORDER = { ready: 0, approach: 1, dwell: 2, entering: 3, waitingEntry: 5, departing: 6, hidden: 7 };

  function lateBy(tr) {
    // menit keterlambatan yang menjadi tanggung jawab pemain (setelah toleransi)
    const ref = tr.departedAt != null ? tr.departedAt : shift.t;
    return ref - tr.schedDep - tr.lateIn - tr.type.tol;
  }

  function cardInfo(tr) {
    const s = shift;
    const trackTxt = tr.track != null ? 'J' + (tr.track + 1) : '';
    let st = '', cls = '', bar = null;
    switch (tr.state) {
      case 'hidden': st = 'Belum tiba'; cls = 'upcoming'; break;
      case 'waitingEntry': st = 'Antre di luar stasiun'; cls = 'wait'; break;
      case 'approach':
        if (tr.inRoute) st = tr.inRoute.ready ? 'Masuk ' + trackTxt : 'Menyiapkan wesel…';
        else if (s.isFrontOfLine(tr)) { st = 'Butuh rute masuk' + (tr.waitHome > 0.5 ? ' • tunggu ' + Math.floor(tr.waitHome) + "'" : ''); cls = 'wait'; }
        else st = 'Antre di belakang';
        break;
      case 'entering': st = 'Masuk ' + trackTxt; break;
      case 'dwell':
        if (tr.dwellLeft > 0) { st = 'Naik-turun penumpang ' + trackTxt; bar = 1 - tr.dwellLeft / tr.dwellTotal; }
        else st = 'Menunggu jam berangkat ' + trackTxt;
        break;
      case 'ready': st = tr.outRoute ? 'Sinyal keluar disiapkan' : tr.outRequested ? 'Mengunci wesel…' : '▶ Beri sinyal berangkat'; cls = (tr.outRoute || tr.outRequested) ? '' : 'ready'; break;
      case 'departing': st = 'Berangkat'; break;
      default:
    }
    if (tr.outRequested && (tr.state === 'dwell' || tr.state === 'entering')) st += ' • terjadwal ✓';
    if (tr.brokenUntil > s.t) st = '🔧 Mogok • ' + st;
    if (tr.overtakenBy && tr.departedAt == null) st = '⏸ disusul ' + tr.overtakenBy.name + ' • ' + st;
    if (tr.lateIn && tr.departedAt == null) st = '⏱ +' + tr.lateIn + "' • " + st;
    if (tr.state !== 'hidden' && tr.departedAt == null && lateBy(tr) > 0) { st += ' • telat ' + Math.ceil(lateBy(tr)) + "'"; if (cls !== 'ready') cls += ' late'; }
    const times = tr.type.stops ? 'Dtg ' + KS.clockStr(tr.schedArr) + ' • Brk ' + KS.clockStr(tr.schedDep) : 'Langsung ' + KS.clockStr(tr.schedDep);
    return { st, cls, bar, times };
  }

  function renderCards() {
    const s = shift;
    const list = s.trains.filter(t =>
      (t.state === 'hidden' && t.spawnT - s.t < 10) ||
      ['waitingEntry', 'approach', 'entering', 'dwell', 'ready'].includes(t.state) ||
      (t.state === 'departing' && t.departedAt == null));
    list.sort((a, b) => {
      const oa = a.state === 'approach' && !s.isFrontOfLine(a) ? 4 : ORDER[a.state];
      const ob = b.state === 'approach' && !s.isFrontOfLine(b) ? 4 : ORDER[b.state];
      return oa - ob || a.schedDep - b.schedDep;
    });
    let html = '';
    for (const tr of list) {
      const info = cardInfo(tr);
      const arrow = tr.dir > 0 ? '→' : '←';
      html += '<button class="card ' + info.cls + (tr.id === selectedId ? ' sel' : '') + '" data-id="' + tr.id + '" style="border-left-color:' + tr.type.color + '">' +
        '<div class="nm">' + arrow + ' ' + esc(tr.name) + '</div>' +
        '<div class="tm">' + info.times + '</div>' +
        '<div class="st">' + esc(info.st) + '</div>' +
        (info.bar != null ? '<i class="bar" style="width:' + Math.round(Math.max(0, Math.min(1, info.bar)) * 100) + '%"></i>' : '') +
        '</button>';
    }
    if (!list.length) html = '<div class="empty-cards">Belum ada kereta. Kereta berikutnya segera datang…</div>';
    if (html !== lastCardsHtml) { $('cards').innerHTML = html; lastCardsHtml = html; }
  }

  function updateHud() {
    const s = shift;
    $('hud-clock').textContent = s.clock;
    $('hud-money').textContent = KS.fmtRp(s.stats.revenue);
    $('hud-sat').textContent = Math.round(s.sat) + '%';
    $('hud-sat').style.color = s.sat >= 60 ? '' : s.sat >= 35 ? '#ffcc80' : '#ff8a80';
    $('hud-ontime').textContent = s.stats.onTime + '/' + s.stats.served + ' dari ' + s.trains.length;
    $('btn-speed').textContent = speed + '×';
    const hint = $('hint');
    const tutorial = profile.stats.shifts < 2;
    let text = null;
    if (tutorial) {
      const sel = selectedId != null ? s.trainById(selectedId) : null;
      const ready = s.trains.find(t => (t.state === 'ready' || t.state === 'dwell') && !t.outRoute && !t.outRequested);
      const waiting = s.trains.find(t => s.isFrontOfLine(t));
      if (sel && sel.state === 'approach') text = 'Ketuk jalur yang HIJAU untuk mengatur wesel & sinyal masuk';
      else if (ready) text = 'Kereta di peron: ketuk keretanya untuk menjadwalkan berangkat. Ia berangkat tepat di jam Brk';
      else if (waiting) text = 'Kereta datang! Ketuk keretanya (atau kartunya di bawah) lalu pilih jalur';
      else if (s.t < 2) text = 'Selamat bertugas! Atur kereta agar berangkat tepat waktu';
    }
    if (text) { hint.textContent = text; hint.classList.remove('hidden'); } else hint.classList.add('hidden');
    if (performance.now() > bannerUntil) $('banner').classList.add('hidden');
  }

  function handleEvents() {
    const evs = shift.events.splice(0);
    for (const ev of evs) {
      switch (ev.type) {
        case 'route': break;
        case 'signal': SFX.signal(); break;
        case 'arrive': {
          const now = performance.now();
          if (now - lastChime > 4000) { SFX.chime(); lastChime = now; }
          break;
        }
        case 'depart': SFX.horn(); break;
        case 'departed': {
          const tr = ev.train;
          const p = KS.pointAt(tr.pts, tr.cum, tr.s - tr.len / 2);
          floaters.push({ x: Math.min(KS.W - 60, Math.max(60, p.x)), y: p.y - 18, t0: performance.now() / 1000,
            text: (ev.onTime ? '✓ Tepat waktu ' : 'Telat ' + Math.ceil(tr.playerLate) + "' ") + '+' + KS.fmtRp(ev.revenue).replace('Rp ', 'Rp'),
            color: ev.onTime ? '#b9f6ca' : '#ffab91' });
          if (ev.onTime) SFX.coin();
          break;
        }
        case 'reroute':
          SFX.alarm(); vibrate([60, 40, 60]);
          toast('⚠ ' + ev.text, 'bad');
          break;
        case 'disruption':
          SFX.alarm(); vibrate([60, 40, 60]);
          $('banner').textContent = '⚠ ' + ev.text;
          $('banner').classList.remove('hidden');
          bannerUntil = performance.now() + 5000;
          break;
        case 'assist': {
          const tr = ev.train;
          toast('🧑‍✈️ Asisten: ' + (ev.kind === 'in' ? tr.name + ' → Jalur ' + (tr.track + 1) : tr.name + ' diberangkatkan'));
          break;
        }
        case 'finish': setTimeout(() => showResult(ev.result), 700); break;
        default:
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Loop
  // ---------------------------------------------------------------------------
  function frame(ts) {
    const dt = Math.min(0.1, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (shift) {
      // 1× = 1 menit game tiap 2 detik nyata
      if (!paused && !shift.finished) shift.update(dt * speed * GAME_MIN_PER_SEC);
      handleEvents();
      render(ts / 1000);
      uiTimer -= dt;
      if (uiTimer <= 0) { uiTimer = 0.25; renderCards(); updateHud(); }
    }
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------------
  // Alur dinas
  // ---------------------------------------------------------------------------
  function startShift() {
    SFX.unlock();
    closeModal();
    shift = new KS.Shift(profile, { date: new Date(), crises: profile.settings.crises !== false && profile.stats.shifts >= 2, crossings: profile.settings.crossings !== false });
    selectedId = null; paused = false; floaters = []; lastCardsHtml = '';
    screen = 'game';
    $('screen').classList.add('hidden');
    $('game').classList.remove('hidden');
    const ev = shift.event;
    $('hud-station').textContent = shift.station.name + ' • Lv ' + shift.level;
    $('hud-event').textContent = ev.key !== 'normal' ? ev.icon + ' ' + ev.label : shift.trains.length + ' kereta dijadwalkan';
    resize();
    renderCards(); updateHud();
  }

  function pauseGame() {
    if (!shift || shift.finished) return;
    paused = true;
    openModal(
      '<h2>Dinas dijeda</h2><p class="muted">' + esc(shift.station.name) + ' • ' + shift.clock + '</p>' +
      '<div class="stack">' +
      '<button class="btn primary" data-act="resume">▶ Lanjutkan</button>' +
      '<button class="btn" data-act="sound"><span class="ic">' + (profile.settings.sound ? '🔊' : '🔇') + '</span>Suara: ' + (profile.settings.sound ? 'Nyala' : 'Mati') + '</button>' +
      '<button class="btn" data-act="restart"><span class="ic">🔁</span>Ulangi dinas</button>' +
      '<button class="btn" data-act="quit"><span class="ic">🏠</span>Keluar ke menu<span class="sub">Hasil dinas ini tidak disimpan</span></button>' +
      '</div>');
  }
  function resume() { closeModal(); paused = false; }
  function quitToMenu() {
    closeModal();
    shift = null; paused = false;
    $('game').classList.add('hidden');
    showHome();
  }

  $('btn-pause').addEventListener('click', () => { SFX.tap(); pauseGame(); });
  $('btn-table').addEventListener('click', () => { SFX.tap(); showTimetable(); });

  function showTimetable() {
    if (!shift || shift.finished) return;
    paused = true;
    let rows = '';
    for (const tr of shift.trains) {
      let status;
      if (tr.departedAt != null) {
        const late = lateBy(tr);
        status = late > 0 ? '<span style="color:#ff8a80">Telat ' + Math.ceil(late) + "'</span>" : '<span style="color:#b9f6ca">✓ ' + KS.clockStr(tr.departedAt) + '</span>';
      } else if (tr.state === 'hidden') status = tr.lateIn ? '<span style="color:#ffcc80">+' + tr.lateIn + "' dari asal</span>" : 'Sesuai jadwal';
      else status = esc(cardInfo(tr).st);
      rows += '<tr><td><span style="color:' + tr.type.color + '">■</span> ' + esc(tr.name) + '</td><td>' + (tr.dir > 0 ? 'Timur →' : '← Barat') + '</td>' +
        '<td>' + (tr.type.stops ? KS.clockStr(tr.schedArr) : '—') + '</td><td><b>' + KS.clockStr(tr.schedDep) + '</b></td>' +
        '<td>' + (tr.track != null ? tr.track + 1 : '') + '</td><td>' + status + '</td></tr>';
    }
    openModal('<h2>📋 Jadwal Perjalanan ' + esc(shift.station.name) + '</h2><p class="muted">Sekarang ' + shift.clock +
      '. Kereta penumpang berangkat tepat di jam Brk. Toleransi: Komuter 3\', Lokal 4\', Antarkota 5\', Kilat 2\', Barang 10\'. Keterlambatan dari stasiun asal tidak dihitung kesalahanmu.</p>' +
      '<table class="best"><tr><th>Kereta</th><th>Arah</th><th>Dtg</th><th>Brk</th><th>Jlr</th><th>Status</th></tr>' + rows + '</table>' +
      '<div class="row"><button class="btn primary" data-act="resume">▶ Lanjutkan</button></div>');
  }
  $('btn-speed').addEventListener('click', () => {
    SFX.tap();
    speed = speed >= 4 ? 1 : speed * 2;
    profile.speed = speed;
    $('btn-speed').textContent = speed + '×';
  });

  function showResult(res) {
    const before = { stationIndex: profile.stationIndex };
    const sum = KS.applyResult(profile, res, new Date());
    save();
    const stars = [1, 2, 3].map(i => '<span class="' + (res.stars >= i ? 'on' : '') + '">★</span>').join('');
    let notes = '';
    if (sum.levelAfter > sum.levelBefore) notes += '<div class="notice">🎖️ Naik pangkat! Level ' + sum.levelAfter + ' — ' + esc(KS.rankTitle(sum.levelAfter)) + '</div>';
    if (sum.stationLevelUp) notes += '<div class="notice">🏢 Level stasiun naik ke ' + profile.stationLevel + '. Lalu lintas makin ramai!</div>';
    if (res.stars === 0) notes += '<div class="notice">Butuh minimal 1 bintang (70% kereta terlayani) agar level stasiun naik.</div>';
    if (KS.canPromote(profile) && before.stationIndex === profile.stationIndex) notes += '<div class="notice">🚉 Kamu bisa <b>Pindah Tugas</b> ke stasiun yang lebih besar! Buka menu Karier.</div>';
    for (const m of sum.missionsDone) notes += '<div class="notice">🎯 Misi selesai: ' + esc(m.label) + ' (klaim di Misi Harian)</div>';
    for (const a of sum.newAchievements) notes += '<div class="notice">🏆 Prestasi: ' + esc(a.label) + ' (+' + KS.fmtRp(a.reward) + ')</div>';
    SFX.fanfare();
    openModal(
      '<h2 style="text-align:center">Dinas Selesai</h2>' +
      '<div class="stars">' + stars + '</div>' +
      '<div class="res">' +
      '<div>Kereta dilayani <b>' + res.served + '/' + res.total + '</b></div>' +
      '<div>Tepat waktu <b>' + Math.round(res.onTimePct * 100) + '%</b></div>' +
      '<div>Telat terlama <b>' + res.maxDelay + ' mnt</b></div>' +
      '<div>Kepuasan <b>' + res.sat + '%</b></div>' +
      '<div>Tiket <b>' + KS.fmtRp(res.revenue) + '</b></div>' +
      '<div>Kios UMKM <b>' + KS.fmtRp(res.kios) + '</b></div>' +
      '<div>Poin <b>' + res.points + '</b></div>' +
      '<div>XP <b>+' + sum.xpGain + '</b></div>' +
      '</div>' + notes +
      '<div class="row"><button class="btn" data-act="home">🏠 Menu</button><button class="btn primary" data-act="again">Dinas Lagi ▶</button></div>');
  }

  $('modal').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    SFX.tap();
    const act = b.dataset.act;
    if (act === 'resume') resume();
    else if (act === 'restart') startShift();
    else if (act === 'quit' || act === 'home') quitToMenu();
    else if (act === 'again') startShift();
    else if (act === 'close') closeModal();
    else if (act === 'sound') { toggleSound(); pauseGame(); }
    else if (act === 'promote') {
      if (KS.promote(profile)) {
        const got = KS.checkAchievements(profile);
        save(); closeModal(); SFX.fanfare();
        toast('Selamat bertugas di ' + KS.stationAt(profile.stationIndex).name + '!', 'good');
        for (const a of got) toast('🏆 ' + a.label + ' +' + KS.fmtRp(a.reward), 'good');
        showCareer();
      }
    }
  });

  function toggleSound() {
    profile.settings.sound = !profile.settings.sound;
    SFX.setEnabled(profile.settings.sound);
    save();
  }

  // ---------------------------------------------------------------------------
  // Menu
  // ---------------------------------------------------------------------------
  function setScreen(name, html) {
    screen = name;
    const el = $('screen');
    el.innerHTML = '<div class="wrap">' + html + '</div>';
    el.classList.remove('hidden');
    el.scrollTop = 0;
  }
  function topbar(title) {
    return '<div class="topbar"><button class="back" data-go="home">◀ Kembali</button><h2>' + esc(title) + '</h2><span class="money-pill">' + KS.fmtRp(profile.money) + '</span></div>';
  }

  function missionsClaimable() {
    const m = KS.dailyMissions(profile, new Date());
    return m.list.filter(x => !x.claimed && x.progress >= x.target).length;
  }

  function showHome() {
    const lv = KS.playerLevel(profile.xp);
    const st = KS.stationAt(profile.stationIndex);
    const ev = KS.seasonalEvent(new Date());
    const tracks = st.start + (profile.upgrades.jalur || 0);
    const need = KS.stationXpNeed(profile.stationLevel);
    const claim = missionsClaimable();
    const promo = KS.canPromote(profile);
    setScreen('home',
      '<div class="topbar"><h1 class="title">🚆 Kepala Stasiun Nusantara<small>Atur wesel, sinyal & jadwal. Jadilah kepala stasiun terbaik!</small></h1><span class="money-pill">' + KS.fmtRp(profile.money) + '</span></div>' +
      '<div class="home">' +
      '<div class="stack">' +
      '<div class="panel"><div class="rank"><div class="badge">' + lv.level + '</div><div style="flex:1"><div style="font-weight:800">' + esc(KS.rankTitle(lv.level)) + '</div>' +
      '<div class="muted">XP ' + lv.into + ' / ' + lv.need + (profile.reputation ? ' • Reputasi ' + profile.reputation + ' (+' + profile.reputation * 10 + '% pendapatan)' : '') + '</div>' +
      '<div class="xpbar"><i style="width:' + Math.round(lv.into / lv.need * 100) + '%"></i></div></div></div></div>' +
      '<div class="panel"><h3>🏢 ' + esc(st.name) + '</h3><div class="muted">' + esc(st.cls) + ' • ' + tracks + ' jalur (maks ' + st.max + ') • Level stasiun ' + profile.stationLevel + '</div>' +
      '<div class="xpbar"><i style="width:' + Math.round(profile.stationXp / need * 100) + '%"></i></div>' +
      '<div class="muted" style="margin-top:4px">' + (promo ? '✅ Siap pindah tugas ke stasiun lebih besar!' : 'Pindah tugas terbuka di level stasiun ' + st.promote) + '</div>' +
      (ev.key !== 'normal' ? '<span class="event-pill">' + ev.icon + ' ' + esc(ev.label) + ': penumpang ×' + ev.traffic + ', pendapatan ×' + ev.revenue + '</span>' : '') +
      '</div></div>' +
      '<div class="stack">' +
      '<button class="btn primary" data-go="play">▶ Mulai Dinas<span class="sub">Jam 06:00–09:00 • ±' + Math.round(st.tph * 3 * Math.min(1.6, Math.pow(1.07, profile.stationLevel - 1)) * ev.traffic * (profile.settings.crossings !== false && (profile.stationIndex === 1 || profile.stationIndex === 2) ? 0.75 : 1)) + ' kereta</span></button>' +
      '<div class="grid2">' +
      '<button class="btn" data-go="upgrade"><span class="ic">🛠️</span><span>Upgrade<span class="sub">Fasilitas stasiun</span></span></button>' +
      '<button class="btn" data-go="missions"><span class="ic">🎯</span><span>Misi Harian<span class="sub">Hadiah tiap hari</span></span>' + (claim ? '<span class="dot">' + claim + '</span>' : '') + '</button>' +
      '<button class="btn" data-go="career"><span class="ic">🚉</span><span>Karier<span class="sub">Pindah tugas</span></span>' + (promo ? '<span class="dot">!</span>' : '') + '</button>' +
      '<button class="btn" data-go="achievements"><span class="ic">🏆</span><span>Prestasi<span class="sub">' + profile.achievements.length + '/' + KS.ACHIEVEMENTS.length + '</span></span></button>' +
      '<button class="btn" data-go="records"><span class="ic">📊</span><span>Rekor<span class="sub">Skor terbaik</span></span></button>' +
      '<button class="btn" data-go="sound"><span class="ic">' + (profile.settings.sound ? '🔊' : '🔇') + '</span><span>Suara<span class="sub">' + (profile.settings.sound ? 'Nyala' : 'Mati') + '</span></span></button>' +
      '</div>' +
      '<div class="grid2">' +
      '<button class="btn" data-go="t-crises"><span class="ic">' + (profile.settings.crises !== false ? '⚡' : '😌') + '</span><span>Gangguan & krisis<span class="sub">' + (profile.settings.crises !== false ? 'Nyala: wesel macet, banjir, mogok…' : 'Mati (santai)') + '</span></span></button>' +
      '<button class="btn" data-go="t-crossings"><span class="ic">' + (profile.settings.crossings !== false ? '🔀' : '😌') + '</span><span>Susulan & persilangan<span class="sub">' + (profile.settings.crossings !== false ? 'Nyala: jalur tunggal, disusul Kilat' : 'Mati (santai)') + '</span></span></button>' +
      '</div>' +
      '<button class="btn" data-go="help"><span class="ic">❓</span><span>Cara bermain</span></button>' +
      '</div></div>');
  }

  function upgradeEffect(key, lvl, st) {
    const tm = KS.tierMult(profile.stationIndex);
    switch (key) {
      case 'jalur': return (st.start + lvl) + ' jalur (maks ' + st.max + ')';
      case 'peron': return 'Muat ' + Math.floor(KS.PLATFORM_LEN[lvl] / 30) + ' gerbong';
      case 'interlocking': return 'Rute siap dalam ' + String(KS.ROUTE_TIME[lvl]).replace('.', ',') + ' menit';
      case 'gerbang': return 'Waktu naik-turun ' + Math.round(KS.DWELL_MULT[lvl] * 100) + '%';
      case 'fasilitas': return 'Kepuasan awal ' + Math.min(95, 55 + 6 * lvl) + '%';
      case 'kios': return lvl ? KS.fmtRp(150000 * lvl * tm) + ' per dinas + offline' : 'Belum ada kios';
      case 'asisten': return lvl ? 'Bertindak tiap ' + KS.ASSIST_INTERVAL[lvl] + ' menit' : 'Belum ada asisten';
      case 'cctv': return 'Peluang gangguan ' + Math.round(KS.CCTV_MULT[lvl] * 100) + '%';
      default: return '';
    }
  }

  function showUpgrades() {
    const st = KS.stationAt(profile.stationIndex);
    let html = topbar('Upgrade ' + st.name) + '<p class="muted">Upgrade berlaku untuk stasiun ini. Saat pindah tugas, kamu mulai lagi di stasiun baru dengan bonus Reputasi permanen.</p><div class="list">';
    for (const u of KS.UPGRADES) {
      const lvl = profile.upgrades[u.key] || 0;
      const max = KS.upgradeMax(u.key, st);
      const cost = KS.upgradeCost(profile, u.key);
      const maxed = lvl >= max;
      let pips = '';
      for (let i = 0; i < max; i++) pips += '<i class="' + (i < lvl ? 'on' : '') + '"></i>';
      html += '<div class="item' + (max === 0 ? ' locked' : '') + '"><div class="ic">' + u.icon + '</div><div class="body"><div class="nm">' + esc(u.label) + '</div>' +
        '<div class="ds">' + esc(u.desc) + '</div><div class="ds"><b>' + esc(upgradeEffect(u.key, lvl, st)) + '</b>' + (!maxed ? ' → ' + esc(upgradeEffect(u.key, lvl + 1, st)) : '') + '</div>' +
        '<div class="pips">' + pips + '</div></div>' +
        '<button class="buy" data-buy="' + u.key + '"' + (maxed || profile.money < cost ? ' disabled' : '') + '>' + (max === 0 ? 'Tidak tersedia' : maxed ? 'MAKS' : KS.fmtRp(cost)) + '</button></div>';
    }
    setScreen('upgrade', html + '</div>');
  }

  function showMissions() {
    const m = KS.dailyMissions(profile, new Date());
    save();
    let html = topbar('Misi Harian') + '<p class="muted">Misi baru setiap hari. Selesaikan dinas untuk menambah progres.</p><div class="list">';
    m.list.forEach((ms, i) => {
      const done = ms.progress >= ms.target;
      const progTxt = ms.kind === 'earn' ? KS.fmtRp(ms.progress) + ' / ' + KS.fmtRp(ms.target) : ms.progress + ' / ' + ms.target;
      html += '<div class="item"><div class="ic">' + (ms.claimed ? '✅' : '🎯') + '</div><div class="body"><div class="nm">' + esc(ms.label) + '</div>' +
        '<div class="ds">' + progTxt + ' • Hadiah ' + KS.fmtRp(ms.reward) + '</div><div class="prog"><i style="width:' + Math.round(ms.progress / ms.target * 100) + '%"></i></div></div>' +
        '<button class="buy" data-claim="' + i + '"' + (!done || ms.claimed ? ' disabled' : '') + '>' + (ms.claimed ? 'Diklaim' : 'Klaim') + '</button></div>';
    });
    setScreen('missions', html + '</div>');
  }

  function showCareer() {
    const cur = profile.stationIndex;
    let html = topbar('Karier & Pindah Tugas');
    if (KS.canPromote(profile)) {
      const next = KS.stationAt(cur + 1);
      html += '<div class="panel" style="margin-bottom:10px"><h3>🚉 Siap pindah tugas ke ' + esc(next.name) + '</h3>' +
        '<div class="muted">Stasiun baru lebih besar (' + next.start + '–' + next.max + ' jalur) dan lebih ramai. Upgrade direset, uang tetap, Reputasi +1 (pendapatan +10% permanen).</div>' +
        '<div class="row"><button class="btn primary" data-go="promote">Pindah Tugas ▶</button></div></div>';
    }
    html += '<div class="list">';
    const upto = Math.max(cur + 3, 6);
    for (let i = 0; i < upto; i++) {
      const st = KS.stationAt(i);
      const status = i < cur ? '✅ Selesai' : i === cur ? '📍 Bertugas di sini • Level ' + profile.stationLevel + ' / pindah di ' + st.promote : '🔒 Terkunci';
      const types = st.types.map(k => KS.TYPES[k].label).join(', ');
      html += '<div class="item' + (i > cur ? ' locked' : '') + '"><div class="ic">' + (i < 1 ? '🚏' : i < 3 ? '🏠' : i < 5 ? '🏛️' : '🌐') + '</div><div class="body">' +
        '<div class="nm">' + esc(st.name) + '</div><div class="ds">' + esc(st.cls) + ' • ' + st.start + '–' + st.max + ' jalur • ±' + st.tph + ' kereta/jam</div>' +
        '<div class="ds">Kereta: ' + esc(types) + '</div><div class="ds"><b>' + status + '</b></div></div></div>';
    }
    html += '<div class="item locked"><div class="ic">♾️</div><div class="body"><div class="nm">Koridor tanpa batas</div><div class="ds">Setelah Hub Koridor, koridor baru terus dibuat otomatis dan makin ramai.</div></div></div>';
    setScreen('career', html + '</div>');
  }

  function showAchievements() {
    let html = topbar('Prestasi') + '<div class="list">';
    for (const a of KS.ACHIEVEMENTS) {
      const got = profile.achievements.includes(a.key);
      html += '<div class="item' + (got ? '' : ' locked') + '"><div class="ic">' + (got ? '🏆' : '🔒') + '</div><div class="body"><div class="nm">' + esc(a.label) + '</div>' +
        '<div class="ds">' + esc(a.desc) + ' • Hadiah ' + KS.fmtRp(a.reward) + '</div></div></div>';
    }
    setScreen('achievements', html + '</div>');
  }

  function showRecords() {
    const s = profile.stats;
    let html = topbar('Rekor') + '<div class="home"><div class="panel"><h3>Skor dinas terbaik</h3>';
    if (!profile.best.length) html += '<p class="muted">Belum ada. Selesaikan dinas pertamamu!</p>';
    else {
      html += '<table class="best"><tr><th>#</th><th>Poin</th><th>★</th><th>Stasiun</th><th>Tgl</th></tr>';
      profile.best.forEach((b, i) => { html += '<tr><td>' + (i + 1) + '</td><td><b>' + b.points + '</b></td><td>' + '★'.repeat(b.stars) + '</td><td>' + esc(b.station) + ' Lv' + b.level + '</td><td>' + esc(b.date) + '</td></tr>'; });
      html += '</table>';
    }
    html += '</div><div class="panel"><h3>Statistik karier</h3><div class="res" style="grid-template-columns:1fr">' +
      '<div>Dinas selesai <b>' + s.shifts + '</b></div><div>Kereta diberangkatkan <b>' + s.trains + '</b></div>' +
      '<div>Tepat waktu <b>' + (s.trains ? Math.round(s.onTime / s.trains * 100) : 0) + '%</b></div>' +
      '<div>Total pendapatan <b>' + KS.fmtRp(s.earned) + '</b></div><div>Pindah tugas <b>' + (s.promotions || 0) + '×</b></div>' +
      '</div><p class="muted">Papan peringkat online bisa ditambahkan di versi berikutnya.</p></div></div>';
    setScreen('records', html);
  }

  function showHelp() {
    setScreen('help', topbar('Cara Bermain') +
      '<div class="home"><div class="panel stack">' +
      '<div><b>1. Kereta datang</b><br><span class="muted">Kereta berhenti di sinyal masuk (merah) di ujung kiri/kanan. Ketuk keretanya atau kartunya di bawah layar.</span></div>' +
      '<div><b>2. Pilih jalur</b><br><span class="muted">Jalur yang bisa dipakai menyala hijau. Ketuk jalurnya: wesel berpindah, sinyal kuning lalu hijau, kereta masuk.</span></div>' +
      '<div><b>3. Berangkatkan</b><br><span class="muted">Ketuk kereta yang sudah di peron untuk menjadwalkan keberangkatan: wesel dikunci menjelang jam Brk dan kereta berangkat tepat waktu. Kereta Barang & Kilat tidak berhenti: beri sinyal keluar lebih awal agar langsung lewat.</span></div>' +
      '<div><b>4. Hindari silang</b><br><span class="muted">Interlocking menolak rute yang bersilangan dengan rute lain di wesel yang sama. Pilih jalur yang tidak memotong kereta yang sedang lewat.</span></div>' +
      '</div><div class="panel stack">' +
      '<div><b>Tantangan (bisa dimatikan di menu)</b><br><span class="muted">⚡ Gangguan & krisis: wesel macet, banjir, sinyal rusak (wesel lebih lambat), kereta mogok. Rute ke jalur yang macet dibatalkan, pilih jalur lain. 🔀 Susulan & persilangan: di stasiun kecil, sisi timur berupa jalur tunggal dan hanya satu kereta boleh di petak timur; sisakan satu jalur agar kereta dari timur bisa bersilang. Kereta bertanda ⏸ menunggu disusul Kilat: masukkan Kilat ke jalur lain dan berangkatkan tepat waktu.</span></div>' +
      '<div><b>Jadwal</b><br><span class="muted">Setiap kereta punya jam datang (Dtg) & berangkat (Brk), lihat tombol 📋. Kereta penumpang berangkat tepat di jam Brk setelah kamu jadwalkan. Tiap jenis punya toleransi telat (Komuter 3\', Lokal 4\', Antarkota 5\', Kilat 2\', Barang 10\'). Terlambat dari stasiun asal tidak dihitung kesalahanmu.</span></div>' +
      '<div><b>Bintang</b><br><span class="muted">★ 70% kereta terlayani • ★★ 90% & 60% tepat waktu • ★★★ semua terlayani & 85% tepat waktu.</span></div>' +
      '<div><b>Naik level</b><br><span class="muted">Dinas berbintang menaikkan level stasiun: kereta makin banyak. Beli upgrade, lalu pindah tugas ke stasiun lebih besar. Tidak ada akhir!</span></div>' +
      '<div><b>Kereta</b><br><span class="muted">' + Object.values(KS.TYPES).map(t => '<span style="color:' + t.color + '">■</span> ' + t.label + ' (' + t.cars + ' gerbong' + (t.stops ? ', berhenti ' + t.dwell + "'" : ', langsung') + ')').join(' • ') + '</span></div>' +
      '</div></div>');
  }

  $('screen').addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    const buy = e.target.closest('[data-buy]');
    const claim = e.target.closest('[data-claim]');
    SFX.unlock();
    if (buy) {
      const r = KS.buyUpgrade(profile, buy.dataset.buy);
      if (r.ok) { SFX.coin(); toast('Upgrade berhasil!', 'good'); save(); } else { SFX.error(); toast(r.reason, 'bad'); }
      showUpgrades();
      return;
    }
    if (claim) {
      const got = KS.claimMission(profile, Number(claim.dataset.claim));
      if (got) { SFX.coin(); toast('+' + KS.fmtRp(got), 'good'); save(); }
      showMissions();
      return;
    }
    if (!go) return;
    SFX.tap();
    const g = go.dataset.go;
    if (g === 'home') showHome();
    else if (g === 'play') startShift();
    else if (g === 'upgrade') showUpgrades();
    else if (g === 'missions') showMissions();
    else if (g === 'career') showCareer();
    else if (g === 'achievements') showAchievements();
    else if (g === 'records') showRecords();
    else if (g === 'help') showHelp();
    else if (g === 'sound') { toggleSound(); showHome(); }
    else if (g === 't-crises' || g === 't-crossings') {
      const key = g === 't-crises' ? 'crises' : 'crossings';
      profile.settings[key] = profile.settings[key] === false;
      save(); showHome();
      toast((key === 'crises' ? 'Gangguan & krisis ' : 'Susulan & persilangan ') + (profile.settings[key] ? 'dinyalakan' : 'dimatikan (mode santai)'));
    }
    else if (g === 'promote') {
      const next = KS.stationAt(profile.stationIndex + 1);
      openModal('<h2>Pindah tugas?</h2><p class="muted">Kamu akan menjadi kepala di <b>' + esc(next.name) + '</b>. Upgrade stasiun lama tidak ikut, uang tetap, dan Reputasi +1.</p>' +
        '<div class="row"><button class="btn" data-act="close">Batal</button><button class="btn primary" data-act="promote">Pindah ▶</button></div>');
    }
  });

  // ---------------------------------------------------------------------------
  // Tombol kembali Android, pause otomatis
  // ---------------------------------------------------------------------------
  window.handleBack = function () {
    if (!$('modal').classList.contains('hidden')) {
      if (shift && paused && !shift.finished) { resume(); return true; }
      if (shift && shift.finished) { quitToMenu(); return true; }
      closeModal(); return true;
    }
    if (shift) { pauseGame(); return true; }
    if (screen !== 'home') { showHome(); return true; }
    return false;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (shift && !paused && !shift.finished) pauseGame();
      save();
    }
  });
  window.addEventListener('pagehide', save);

  // ---------------------------------------------------------------------------
  // Mulai
  // ---------------------------------------------------------------------------
  function boot() {
    const inc = KS.offlineIncome(profile, Date.now());
    showHome();
    if (inc > 0) {
      profile.money += inc;
      save();
      showHome();
      openModal('<h2>🏪 Selamat datang kembali!</h2><p>Kios UMKM di stasiunmu menghasilkan <b>' + KS.fmtRp(inc) + '</b> selama kamu pergi.</p><div class="row"><button class="btn primary" data-act="close">Mantap!</button></div>');
    } else save();
    requestAnimationFrame(ts => { lastTs = ts; requestAnimationFrame(frame); });
  }

  // Akses untuk test otomatis
  window.__ks = {
    get shift() { return shift; },
    get profile() { return profile; },
    get selectedId() { return selectedId; },
    startShift, showHome, save,
    tapLogical(x, y) {
      const r = canvas.getBoundingClientRect();
      const ev = new PointerEvent('pointerdown', { clientX: r.left + view.ox + x * view.scale, clientY: r.top + view.oy + y * view.scale, bubbles: true });
      canvas.dispatchEvent(ev);
    },
    setSpeed(v) { speed = v; },
  };

  boot();
})();
