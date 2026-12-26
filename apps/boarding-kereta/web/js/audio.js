/* Efek suara sederhana dengan WebAudio (tanpa file audio). */
(function (root) {
  'use strict';
  let ctx = null;
  let enabled = true;

  function ensure() {
    if (!enabled) return null;
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (e) { return null; }
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, start, dur, type, vol) {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime + start;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  const SFX = {
    setEnabled(v) { enabled = !!v; },
    unlock() { ensure(); },
    tap() { tone(880, 0, 0.06, 'triangle', 0.08); },
    route() { tone(520, 0, 0.08, 'square', 0.05); tone(780, 0.08, 0.08, 'square', 0.05); },
    signal() { tone(1046, 0, 0.12, 'sine', 0.08); },
    chime() { tone(784, 0, 0.5, 'sine', 0.12); tone(659, 0.35, 0.6, 'sine', 0.12); tone(523, 0.7, 0.8, 'sine', 0.12); },
    gate() { tone(880, 0, 0.18, 'sine', 0.1); tone(1174, 0.2, 0.3, 'sine', 0.1); },
    horn() { tone(233, 0, 0.45, 'sawtooth', 0.05); tone(294, 0, 0.45, 'sawtooth', 0.04); },
    coin() { tone(1318, 0, 0.08, 'square', 0.05); tone(1760, 0.07, 0.15, 'square', 0.05); },
    error() { tone(160, 0, 0.18, 'square', 0.07); },
    alarm() { tone(660, 0, 0.15, 'square', 0.06); tone(440, 0.18, 0.15, 'square', 0.06); tone(660, 0.36, 0.15, 'square', 0.06); },
    fanfare() { [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle', 0.1)); },
  };
  root.SFX = SFX;
})(typeof self !== 'undefined' ? self : this);
