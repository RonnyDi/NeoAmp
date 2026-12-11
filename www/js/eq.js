/* NeoAmp sound path: <audio> -> preamp -> 10 peaking filters -> limiter -> analyser -> volume -> balance -> speakers.
   The filter design is Soranix's eq-frame.js (MIT), which follows spotifast's (github.com/crmne/spotifast):
   one peaking filter per Winamp band, as wide as the distance to its neighbours, with the gains of
   overlapping filters solved together so that what plays meets every slider at its band's centre. */

// Winamp 2's bands, as the skins label them
export const BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
const FLAT = 0.05, LIMIT = 36;
const oct = BANDS.map(Math.log2);
const widths = oct.map((o, i) => (o - (i ? oct[i - 1] : o - 3)) / 2 + ((i < 9 ? oct[i + 1] : o + 1) - o) / 2);
const qOf = (hz, width, rate) => { const w0 = 2 * Math.PI * hz / rate; return 1 / (2 * Math.sinh(Math.LN2 / 2 * width * w0 / Math.sin(w0))); };
function coeffs(hz, q, db, rate) {
  const A = Math.pow(10, db / 40), w0 = 2 * Math.PI * hz / rate, al = Math.sin(w0) / (2 * q), c = Math.cos(w0), a0 = 1 + al / A;
  return [(1 + al * A) / a0, -2 * c / a0, (1 - al * A) / a0, -2 * c / a0, (1 - al / A) / a0];
}
function dbAt([b0, b1, b2, a1, a2], f, rate) {
  const w = 2 * Math.PI * f / rate, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = 1 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}
function solve(m, r) {
  const n = 10; m = m.map(x => x.slice()); r = r.slice();
  for (let c = 0; c < n; c++) {
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    [m[c], m[p]] = [m[p], m[c]]; [r[c], r[p]] = [r[p], r[c]];
    if (Math.abs(m[c][c]) < 1e-12) continue;
    for (let i = c + 1; i < n; i++) { const k = m[i][c] / m[c][c]; for (let j = c; j < n; j++) m[i][j] -= k * m[c][j]; r[i] -= k * r[c]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = r[i]; for (let j = i + 1; j < n; j++) s -= m[i][j] * x[j]; x[i] = Math.abs(m[i][i]) < 1e-12 ? 0 : s / m[i][i]; }
  return x;
}
export function solvedGains(target, rate) {
  if (target.every(g => Math.abs(g) <= FLAT)) return Array(10).fill(0);
  const qs = BANDS.map((hz, i) => qOf(hz, widths[i], rate));
  const unit = BANDS.map((_, i) => BANDS.map((hz, j) => dbAt(coeffs(hz, qs[j], 1, rate), BANDS[i], rate)));
  let gains = target.slice();
  for (let round = 0; round < 6; round++) {
    const fs = BANDS.map((hz, j) => (Math.abs(gains[j]) > FLAT ? coeffs(hz, qs[j], gains[j], rate) : null));
    const res = BANDS.map((f, i) => fs.reduce((s, c) => s + (c ? dbAt(c, f, rate) : 0), 0) - target[i]);
    if (res.every(x => Math.abs(x) < 0.01)) break;
    const step = solve(unit, res);
    gains = gains.map((g, j) => Math.max(-LIMIT, Math.min(LIMIT, g - step[j])));
  }
  return gains;
}

// Winamp's own presets, then a few more (values as Soranix ships them)
export const EQ_PRESETS = [
  ['Classical', [0, 0, 0, 0, 0, 0, -7.2, -7.2, -7.2, -9.6]], ['Club', [0, 0, 8, 5.6, 5.6, 5.6, 3.2, 0, 0, 0]],
  ['Dance', [9.6, 7.2, 2.4, 0, 0, -5.6, -7.2, -7.2, 0, 0]], ['Full Bass', [-8, 9.6, 9.6, 5.6, 1.6, -4, -8, -10.4, -11.2, -11.2]],
  ['Full Bass & Treble', [7.2, 5.6, 0, -7.2, -4.8, 1.6, 8, 11.2, 12, 12]], ['Full Treble', [-9.6, -9.6, -9.6, -4, 2.4, 11.2, 12, 12, 12, 12]],
  ['Headphones', [4.8, 11.2, 5.6, -3.2, -2.4, 1.6, 4.8, 9.6, 12, 12]], ['Large Hall', [10.4, 10.4, 5.6, 5.6, 0, -4.8, -4.8, -4.8, 0, 0]],
  ['Live', [-4.8, 0, 4, 5.6, 5.6, 5.6, 4, 2.4, 2.4, 2.4]], ['Party', [7.2, 7.2, 0, 0, 0, 0, 0, 0, 7.2, 7.2]],
  ['Pop', [-1.6, 4.8, 7.2, 8, 5.6, 0, -2.4, -2.4, -1.6, -1.6]], ['Reggae', [0, 0, 0, -5.6, 0, 6.4, 6.4, 0, 0, 0]],
  ['Rock', [8, 4.8, -5.6, -8, -3.2, 4, 8.8, 11.2, 11.2, 11.2]], ['Ska', [-2.4, -4.8, -4, 0, 4, 5.6, 8.8, 9.6, 11.2, 9.6]],
  ['Soft', [4.8, 1.6, 0, -2.4, 0, 4, 8, 9.6, 11.2, 12]], ['Soft Rock', [4, 4, 2.4, 0, -4, -5.6, -3.2, 0, 2.4, 8.8]],
  ['Techno', [8, 5.6, 0, -5.6, -4.8, 0, 8, 9.6, 9.6, 8.8]],
  ['Bass Booster', [8.8, 7.2, 5.6, 3.2, 0.8, 0, 0, 0, 0, 0]], ['Treble Booster', [0, 0, 0, 0, 0, 0.8, 3.2, 5.6, 7.2, 8.8]],
  ['Vocal Booster', [-2.4, -4.8, -4.8, 1.6, 5.6, 5.6, 4, 1.6, 0, -2.4]], ['Small Speakers', [-8, -6.4, -4, -1.6, 1.6, 3.2, 4.8, 5.6, 5.6, 5.6]],
];

/* ---- the sound path. Built on the first tap (browsers start sound only after one). */
export const ENG = { ctx: null, audio: null, nodes: null };
export function buildGraph(audio) {
  if (ENG.ctx) { if (ENG.ctx.state !== 'running') ENG.ctx.resume().catch(() => {}); return ENG; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return ENG;
  const ctx = new AC({ latencyHint: 'playback' });
  const src = ctx.createMediaElementSource(audio);
  const pre = ctx.createGain();
  const filters = BANDS.map((hz, i) => { const f = ctx.createBiquadFilter(); f.type = 'peaking'; f.frequency.value = hz; f.Q.value = qOf(hz, widths[i], ctx.sampleRate); f.gain.value = 0; return f; });
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -1; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.08;
  const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.6;
  const vol = ctx.createGain();
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  let at = src; at.connect(pre); at = pre;
  for (const f of filters) { at.connect(f); at = f; }
  at.connect(lim); lim.connect(an); an.connect(vol);
  if (pan) { vol.connect(pan); pan.connect(ctx.destination); } else vol.connect(ctx.destination);
  Object.assign(ENG, { ctx, audio, nodes: { src, pre, filters, lim, an, vol, pan } });
  return ENG;
}
export function setEq(s) {
  if (!ENG.ctx) return;
  const { pre, filters } = ENG.nodes, t = ENG.ctx.currentTime;
  const gains = s.on ? solvedGains(s.bands, ENG.ctx.sampleRate) : Array(10).fill(0);
  filters.forEach((f, j) => f.gain.setTargetAtTime(gains[j], t, 0.015));
  pre.gain.setTargetAtTime(s.on ? Math.pow(10, s.pre / 20) : 1, t, 0.015);
}
export function setVolume(v) { if (ENG.ctx) ENG.nodes.vol.gain.setTargetAtTime(Math.pow(v / 100, 2), ENG.ctx.currentTime, 0.01); }
export function setBalance(b) { if (ENG.ctx && ENG.nodes.pan) ENG.nodes.pan.pan.setTargetAtTime(b / 100, ENG.ctx.currentTime, 0.01); }
