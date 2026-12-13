/* NeoAmp: a classic-style music player for phones, based on Soranix (MIT, (c) mixooo and Soranix
   contributors). Portrait: the player on top, the equalizer in the middle, the playlist below,
   all three wearing a classic Winamp 2 skin (.wsz). Plays the music files you add. */

import { SKIN, loadSkin, draw, drawText } from './skin.js';
import { buildGraph, setEq, setVolume, setBalance, EQ_PRESETS, ENG } from './eq.js';
import { readTags, fromName } from './tags.js';
import { idb, LS, persist } from './store.js';
import { Capacitor, registerPlugin, CapacitorHttp } from './vendor/capacitor-core.js';
import { openRadio, favs, countClick } from './radio.js';
import { VERSION } from './version.js';

const $ = s => document.querySelector(s);
// two players: the main one plays through the equalizer; internet radio whose server doesn't allow
// that (no CORS headers) plays on the plain one instead (no equalizer, no analyser)
const mainAudio = $('#audio'), plainAudio = new Audio();
plainAudio.preload = 'none';
let audio = mainAudio;
const BUILTIN_SKINS = ['Classic', 'Classic Amber', 'Classic Cherry', 'Classic Emerald'];

/* ================================================================ state */
const S = {
  list: LS.get('list', []), meta: new Map(), cur: LS.get('cur', -1), sel: new Set(),
  stopped: true, vol: LS.get('vol', 80), bal: LS.get('bal', 0),
  shuffle: LS.get('shuffle', false), repeat: LS.get('repeat', false), remaining: LS.get('remaining', false),
  vis: LS.get('vis', 0),                       // 0 spectrum, 1 oscilloscope, 2 off
  showEq: LS.get('showEq', true), showPl: LS.get('showPl', true),
  msg: '', msgUntil: 0, pressed: '', drag: null, scale: 1,
};
const EQS = Object.assign({ on: false, auto: false, pre: 0, bands: Array(10).fill(0) }, LS.get('eq', {}));
let curUrl = '', loadedId = '';

const fmt = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const curMeta = () => S.meta.get(S.list[S.cur]);
const songName = m => m ? (m.artist ? `${m.artist} - ${m.title}` : m.title || m.name) : '';
function showMsg(t, ms = 1500) { S.msg = t; S.msgUntil = performance.now() + ms; }
const saveList = () => { LS.set('list', S.list); LS.set('cur', S.cur); };

/* ================================================================ layout
   The windows keep Winamp's sizes (275 x 116) and are zoomed to the phone's width; the playlist
   takes the height that is left. Tapping EQ or PL on the player hides / shows those windows. */
function layout() {
  const app = $('#app'), cs = getComputedStyle(app);
  const W = app.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const H = app.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const fixed = 116 + (S.showEq ? 116 : 0) + (S.showPl ? 140 : 0);
  const s = Math.max(1, Math.min(W / 275, H / fixed, 4));
  S.scale = s;
  const stage = $('#stage');
  stage.style.zoom = s;
  $('#cv-eq').classList.toggle('hide', !S.showEq);
  $('#w-pl').classList.toggle('hide', !S.showPl);
  const plH = Math.max(58 + 30, Math.floor(H / s - 116 - (S.showEq ? 116 : 0)));
  $('#pl-mid').style.height = (plH - 58) + 'px';
  drawPlTop(); drawPlBot(true); plThumb();
  stage.classList.add('ready');
}
addEventListener('resize', () => requestAnimationFrame(layout));

/* ================================================================ touch on the skinned canvases
   Each window is a list of regions in Winamp's pixels. A tap a little outside a small button still
   finds it (fingers are bigger than mouse pointers). */
function wire(cv, regions, redraw) {
  const pt = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * cv.width, y: (e.clientY - r.top) / r.height * cv.height }; };
  const inR = (r, p, pad = 0) => p.x >= r.x - pad && p.x < r.x + r.w + pad && p.y >= r.y - pad && p.y < r.y + r.h + pad;
  const find = p => {
    let best = regions.find(r => (r.when ? r.when() : true) && inR(r, p));
    if (best) return best;
    let d = 1e9;
    for (const r of regions) {
      if (r.when && !r.when()) continue;
      const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h)), dd = Math.hypot(dx, dy);
      if (dd < d && dd <= 6) { d = dd; best = r; }
    }
    return best;
  };
  let act = null, lastTap = { id: '', t: 0 };
  cv.addEventListener('pointerdown', e => {
    const p = pt(e), r = find(p); if (!r) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch {}
    act = r; S.pressed = r.id; r.down?.(p); redraw();
  });
  cv.addEventListener('pointermove', e => { if (!act) return; act.move?.(pt(e)); redraw(); });
  const end = (e, cancel) => {
    if (!act) return;
    const r = act, p = pt(e); act = null; S.pressed = '';
    r.up?.(p, cancel);
    if (!cancel && inR(r, p, 8)) {
      const now = performance.now();
      if (r.dbl && lastTap.id === r.id && now - lastTap.t < 350) { r.dbl(p); lastTap = { id: '', t: 0 }; }
      else { r.tap?.(p, e); lastTap = { id: r.id, t: now }; }
    }
    redraw();
  };
  cv.addEventListener('pointerup', e => end(e, false));
  cv.addEventListener('pointercancel', e => end(e, true));
  cv.addEventListener('contextmenu', e => e.preventDefault());
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ================================================================ the player window (main.bmp ...) */
const mc = $('#cv-main').getContext('2d');
const MAIN = [
  { id: 'opt', x: 6, y: 3, w: 9, h: 9, tap: () => optionsMenu() },
  // the whole title bar opens the menu too (the button sits in the corner, hard to reach on curved screens)
  { id: 'titlebar', x: 0, y: 0, w: 275, h: 15, tap: () => optionsMenu() },
  { id: 'cl-o', x: 10, y: 25, w: 8, h: 8, tap: () => optionsMenu() },
  { id: 'cl-i', x: 10, y: 40, w: 8, h: 7, tap: () => songInfo() },
  { id: 'cl-v', x: 10, y: 55, w: 8, h: 7, tap: () => visMenu() },
  { id: 'time', x: 36, y: 26, w: 64, h: 14, tap: () => { S.remaining = !S.remaining; LS.set('remaining', S.remaining); } },
  { id: 'vis', x: 24, y: 43, w: 76, h: 16, tap: () => { S.vis = (S.vis + 1) % 3; LS.set('vis', S.vis); showMsg('VISUALIZATION: ' + ['SPECTRUM', 'OSCILLOSCOPE', 'OFF'][S.vis]); } },
  { id: 'marq', x: 111, y: 24, w: 154, h: 12, tap: () => songInfo() },
  { id: 'vol', x: 107, y: 57, w: 68, h: 13, down: p => volAt(p), move: p => volAt(p), dbl: () => {} },
  { id: 'bal', x: 177, y: 57, w: 38, h: 13, down: p => balAt(p), move: p => balAt(p), dbl: () => { setBal(0); showMsg('BALANCE: CENTER'); } },
  { id: 'eqb', x: 219, y: 58, w: 23, h: 12, tap: () => { S.showEq = !S.showEq; LS.set('showEq', S.showEq); layout(); } },
  { id: 'plb', x: 242, y: 58, w: 23, h: 12, tap: () => { S.showPl = !S.showPl; LS.set('showPl', S.showPl); layout(); } },
  { id: 'pos', x: 16, y: 72, w: 248, h: 10, when: () => hasTime(), down: p => seekAt(p), move: p => seekAt(p),
    up: (p, cancel) => { if (!cancel && S.drag != null) audio.currentTime = S.drag * audio.duration; S.drag = null; } },
  { id: 'prev', x: 16, y: 88, w: 23, h: 18, tap: () => prev() },
  { id: 'play', x: 39, y: 88, w: 23, h: 18, tap: () => play() },
  { id: 'pause', x: 62, y: 88, w: 23, h: 18, tap: () => pause() },
  { id: 'stop', x: 85, y: 88, w: 23, h: 18, tap: () => stop() },
  { id: 'next', x: 108, y: 88, w: 22, h: 18, tap: () => next(true) },
  { id: 'eject', x: 136, y: 89, w: 22, h: 16, tap: () => $('#file-audio').click() },
  { id: 'shuf', x: 164, y: 89, w: 47, h: 15, tap: () => { S.shuffle = !S.shuffle; LS.set('shuffle', S.shuffle); showMsg('SHUFFLE: ' + (S.shuffle ? 'ON' : 'OFF')); } },
  { id: 'rep', x: 210, y: 89, w: 28, h: 15, tap: () => { S.repeat = !S.repeat; LS.set('repeat', S.repeat); showMsg('REPEAT: ' + (S.repeat ? 'ON' : 'OFF')); } },
  { id: 'logo', x: 248, y: 88, w: 20, h: 20, tap: () => about() },
];
const hasTime = () => isFinite(audio.duration) && audio.duration > 0 && !S.stopped;
function volAt(p) { setVol(Math.round(clamp((p.x - 107 - 7) / 54, 0, 1) * 100)); showMsg(`VOLUME: ${S.vol}%`); }
function balAt(p) { let b = Math.round(clamp((p.x - 177 - 7) / 24, 0, 1) * 200 - 100); if (Math.abs(b) < 12) b = 0; setBal(b); showMsg(b ? `BALANCE: ${Math.abs(b)}% ${b < 0 ? 'LEFT' : 'RIGHT'}` : 'BALANCE: CENTER'); }
function seekAt(p) { S.drag = clamp((p.x - 16 - 14) / 219, 0, 1); const d = audio.duration; showMsg(`SEEK TO: ${fmt(S.drag * d)}/${fmt(d)} (${Math.round(S.drag * 100)}%)`, 1000); }
function setVol(v) { S.vol = v; LS.set('vol', v); setVolume(v); plainAudio.volume = Math.pow(v / 100, 2); }
function setBal(b) { S.bal = b; LS.set('bal', b); setBalance(b); }

let marqX = 0, marqT = 0, blink = true;
function marqueeText() {
  const m = curMeta();
  if (!m) return 'NeoAmp ' + VERSION + ' - tap the eject button to add music';
  if (m.stream) return `${S.cur + 1}. ${m.now ? `${m.now} (${m.title})` : m.title}`;
  const d = m.duration || (isFinite(audio.duration) ? audio.duration : 0);
  return `${S.cur + 1}. ${songName(m)}${d ? ` (${fmt(d)})` : ''}`;
}
function drawMain(now) {
  const c = mc, P = S.pressed, m = curMeta();
  c.clearRect(0, 0, 275, 116);
  draw(c, 'main', 0, 0, 275, 116, 0, 0);
  draw(c, 'titlebar', 27, 0, 275, 14, 0, 0);
  if (P === 'opt') draw(c, 'titlebar', 0, 9, 9, 9, 6, 3);
  // the clutter bar (O A I D V), lit while pressed
  draw(c, 'titlebar', 304, 0, 8, 43, 10, 22);
  if (P === 'cl-o') draw(c, 'titlebar', 304, 47, 8, 8, 10, 25);
  if (P === 'cl-i') draw(c, 'titlebar', 320, 62, 8, 7, 10, 40);
  if (P === 'cl-v') draw(c, 'titlebar', 336, 77, 8, 7, 10, 55);
  // playing / paused / stopped
  const playing = !audio.paused && !S.stopped, paused = audio.paused && !S.stopped;
  draw(c, 'playpaus', playing ? 0 : paused ? 9 : 18, 0, 9, 9, 26, 28);
  if (playing) draw(c, 'playpaus', 39, 0, 3, 9, 24, 28);
  // the time (numbers.bmp or nums_ex.bmp); blinks while paused
  if (!S.stopped && (!paused || Math.floor(now / 500) % 2 === 0)) {
    const dur = audio.duration, t = S.remaining && isFinite(dur) ? dur - audio.currentTime : audio.currentTime;
    const sec = Math.floor(t || 0), mm = Math.floor(sec / 60) % 100, ss = sec % 60;
    const key = SKIN.img.nums_ex ? 'nums_ex' : 'numbers';
    const str = String(mm).padStart(2, '0') + String(ss).padStart(2, '0');
    [48, 60, 78, 90].forEach((x, i) => draw(c, key, +str[i] * 9, 0, 9, 13, x, 26));
    if (S.remaining) { if (key === 'nums_ex') draw(c, key, 99, 0, 9, 13, 36, 26); else draw(c, key, 20, 6, 5, 1, 38, 32); }
  }
  drawVis(c, playing);
  // the song title, scrolling when it doesn't fit (or a message, for a moment)
  c.save(); c.beginPath(); c.rect(111, 27, 154, 6); c.clip();
  if (S.msg && now < S.msgUntil) drawText(c, S.msg.slice(0, 31), 111, 27);
  else {
    S.msg = '';
    const t = marqueeText(), w = t.length * 5;
    if (w <= 154) { drawText(c, t, 111, 27); marqX = 0; }
    else {
      const loop = t + '  ***  ', lw = loop.length * 5;
      if (now - marqT > 45) { marqX = (marqX + 1) % lw; marqT = now; }
      drawText(c, loop, 111 - marqX, 27); drawText(c, loop, 111 - marqX + lw, 27);
    }
  }
  c.restore();
  if (m && !S.stopped) {
    const k = String(m.kbps || '').slice(0, 3), z = String(m.khz || '').slice(0, 2);
    drawText(c, k.padStart(3, ' '), 111, 43); drawText(c, z.padStart(2, ' '), 156, 43);
  }
  const ch = m && !S.stopped ? (m.channels || 2) : 0;
  draw(c, 'monoster', 0, ch >= 2 ? 0 : 12, 29, 12, 239, 41);
  draw(c, 'monoster', 29, ch === 1 ? 0 : 12, 27, 12, 212, 41);
  // volume and balance (28 pictures each, as Winamp)
  draw(c, 'volume', 0, Math.round(S.vol / 100 * 27) * 15, 68, 13, 107, 57);
  draw(c, 'volume', P === 'vol' ? 0 : 15, 422, 14, 11, 107 + Math.round(S.vol / 100 * 54), 58);
  draw(c, 'balance', 9, Math.round(Math.abs(S.bal) / 100 * 27) * 15, 38, 13, 177, 57);
  draw(c, 'balance', P === 'bal' ? 0 : 15, 422, 14, 11, 177 + Math.round((S.bal + 100) / 200 * 24), 58);
  draw(c, 'shufrep', P === 'eqb' ? 46 : 0, S.showEq ? 73 : 61, 23, 12, 219, 58);
  draw(c, 'shufrep', P === 'plb' ? 69 : 23, S.showPl ? 73 : 61, 23, 12, 242, 58);
  // position bar
  draw(c, 'posbar', 0, 0, 248, 10, 16, 72);
  if (hasTime()) {
    const f = S.drag != null ? S.drag : audio.currentTime / audio.duration;
    draw(c, 'posbar', P === 'pos' ? 278 : 248, 0, 29, 10, 16 + Math.round(clamp(f, 0, 1) * 219), 72);
  }
  // buttons
  [['prev', 0, 16, 23], ['play', 23, 39, 23], ['pause', 46, 62, 23], ['stop', 69, 85, 23], ['next', 92, 108, 22]]
    .forEach(([id, sx, x, w]) => draw(c, 'cbuttons', sx, P === id ? 18 : 0, w, 18, x, 88));
  draw(c, 'cbuttons', 114, P === 'eject' ? 16 : 0, 22, 16, 136, 89);
  draw(c, 'shufrep', 28, (S.shuffle ? 30 : 0) + (P === 'shuf' ? 15 : 0), 47, 15, 164, 89);
  draw(c, 'shufrep', 0, (S.repeat ? 30 : 0) + (P === 'rep' ? 15 : 0), 28, 15, 210, 89);
}

/* ---- the little analyser (viscolor.txt colours) */
const peaks = new Float32Array(19), bars = new Float32Array(19);
let fbuf = null, tbuf = null;
function drawVis(c, playing) {
  const V = SKIN.vis;
  if (S.vis === 2) return;
  c.fillStyle = V[0]; c.fillRect(24, 43, 76, 16);
  c.fillStyle = V[1];
  for (let y = 1; y < 16; y += 2) for (let x = 1; x < 76; x += 2) c.fillRect(24 + x, 43 + y, 1, 1);
  const an = ENG.nodes?.an;
  if (!an) return;
  if (S.vis === 0) {
    if (!fbuf) fbuf = new Uint8Array(an.frequencyBinCount);
    if (playing) an.getByteFrequencyData(fbuf); else fbuf.fill(0);
    const ny = ENG.ctx.sampleRate / 2, n = fbuf.length;
    for (let i = 0; i < 19; i++) {
      const f0 = 50 * Math.pow(16000 / 50, i / 19), f1 = 50 * Math.pow(16000 / 50, (i + 1) / 19);
      const b0 = Math.floor(f0 / ny * n), b1 = Math.max(b0 + 1, Math.ceil(f1 / ny * n));
      let v = 0; for (let b = b0; b < b1 && b < n; b++) v = Math.max(v, fbuf[b]);
      const h = Math.round(clamp((v - 40) / 200, 0, 1) * 16);
      bars[i] = h >= bars[i] ? h : Math.max(h, bars[i] - 0.8);
      peaks[i] = bars[i] >= peaks[i] ? bars[i] : Math.max(0, peaks[i] - 0.15);
      const bh = Math.round(bars[i]);
      for (let y = 16 - bh; y < 16; y++) { c.fillStyle = V[2 + y] || V[17]; c.fillRect(24 + i * 4, 43 + y, 3, 1); }
      const py = 16 - Math.round(peaks[i]);
      if (peaks[i] >= 1 && py < 16) { c.fillStyle = V[23]; c.fillRect(24 + i * 4, 43 + py, 3, 1); }
    }
  } else if (playing) {
    if (!tbuf) tbuf = new Uint8Array(an.fftSize);
    an.getByteTimeDomainData(tbuf);
    for (let x = 0; x < 75; x++) {
      const v = tbuf[Math.floor(x / 75 * tbuf.length)], y = clamp(Math.round(8 + (v - 128) / 12), 0, 15);
      c.fillStyle = V[18 + Math.min(4, Math.floor(Math.abs(y - 8) / 2))]; c.fillRect(24 + x, 43 + y, 1, 1);
    }
  }
}

/* ================================================================ the equalizer window (eqmain.bmp) */
const ec = $('#cv-eq').getContext('2d');
let eqDirty = true;
const eqVal = i => i < 0 ? EQS.pre : EQS.bands[i];
function eqSet(i, v) { v = clamp(Math.round(v * 10) / 10, -12, 12); if (i < 0) EQS.pre = v; else EQS.bands[i] = v; eqChanged(); }
const sliderDb = p => { const top = clamp(p.y - 38 - 5.5, 0, 51); let v = 12 - top / 51 * 24; if (Math.abs(v) < 0.8) v = 0; return v; };
const BAND_LBL = ['60 Hz', '170 Hz', '310 Hz', '600 Hz', '1 kHz', '3 kHz', '6 kHz', '12 kHz', '14 kHz', '16 kHz'];
const sliderMsg = i => { const v = eqVal(i); showMsg(`EQ: ${i < 0 ? 'PREAMP' : BAND_LBL[i]}: ${v > 0 ? '+' : ''}${v.toFixed(1)} DB`); };
const EQR = [
  { id: 'eqclose', x: 264, y: 3, w: 9, h: 9, tap: () => { S.showEq = false; LS.set('showEq', false); layout(); } },
  { id: 'eqon', x: 14, y: 18, w: 26, h: 12, tap: () => { EQS.on = !EQS.on; eqChanged(); showMsg('EQUALIZER: ' + (EQS.on ? 'ON' : 'OFF')); } },
  { id: 'eqauto', x: 40, y: 18, w: 32, h: 12, tap: () => { EQS.auto = !EQS.auto; eqChanged(true); showMsg('EQ AUTO (PER SONG): ' + (EQS.auto ? 'ON' : 'OFF')); } },
  { id: 'eqpre', x: 217, y: 18, w: 44, h: 12, tap: () => presetsMenu() },
  ...[-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ({
    id: 'eq' + i, x: i < 0 ? 21 : 78 + i * 18, y: 38, w: 14, h: 63,
    down: p => { eqSet(i, sliderDb(p)); sliderMsg(i); }, move: p => { eqSet(i, sliderDb(p)); sliderMsg(i); },
    dbl: () => { eqSet(i, 0); sliderMsg(i); },
  })),
];
function drawEq() {
  const c = ec, P = S.pressed;
  c.clearRect(0, 0, 275, 116);
  draw(c, 'eqmain', 0, 0, 275, 116, 0, 0);
  draw(c, 'eqmain', 0, 134, 275, 14, 0, 0);
  if (P === 'eqclose') draw(c, 'eqmain', 0, 125, 9, 9, 264, 3);
  draw(c, 'eqmain', (EQS.on ? 69 : 10) + (P === 'eqon' ? 118 : 0), 119, 26, 12, 14, 18);
  draw(c, 'eqmain', (EQS.auto ? 95 : 36) + (P === 'eqauto' ? 118 : 0), 119, 32, 12, 40, 18);
  draw(c, 'eqmain', 224, P === 'eqpre' ? 176 : 164, 44, 12, 217, 18);
  // sliders: their background follows the value (28 pictures), the thumb on top
  for (let i = -1; i < 10; i++) {
    const v = eqVal(i), x = i < 0 ? 21 : 78 + i * 18, n = clamp(Math.round((v + 12) / 24 * 27), 0, 27);
    draw(c, 'eqmain', 13 + (n % 14) * 15, 164 + Math.floor(n / 14) * 65, 14, 63, x, 38);
    draw(c, 'eqmain', 0, P === 'eq' + i ? 176 : 164, 11, 11, x + 1, 38 + Math.round((12 - v) / 24 * 51));
  }
  // the curve, in the skin's colours over its graph (eqmain.bmp), as in Soranix
  const W = 113, H = 19, gx = 86, gy = 17;
  draw(c, 'eqmain', 0, 294, W, H, gx, gy);
  draw(c, 'eqmain', 0, 314, W, 1, gx, gy + Math.round((H - 2) * (12 - EQS.pre) / 24 + 1));
  const pts = EQS.bands.map((v, i) => [2 + i * (W - 5) / 9, (H - 2) * (12 - v) / 24 + 1]);
  for (let x = 0; x < W; x++) {
    let k = 0; while (k < 8 && pts[k + 1][0] < x) k++;
    const [x0, y0] = pts[k], [x1, y1] = pts[k + 1], t = clamp((x - x0) / (x1 - x0), 0, 1), sm = t * t * (3 - 2 * t);
    const yy = clamp(Math.round(y0 + (y1 - y0) * sm), 0, H - 1);
    if (!draw(c, 'eqmain', 115, 294 + Math.min(18, yy), 1, 1, gx + x, gy + yy)) { c.fillStyle = SKIN.colors.eqLine; c.fillRect(gx + x, gy + yy, 1, 1); }
  }
  eqDirty = false;
}
// AUTO (as in Soranix): what you set while a song plays comes back when that song plays again
function eqChanged(noSong) {
  const id = S.list[S.cur];
  const snap = { on: EQS.on, pre: EQS.pre, bands: EQS.bands.slice() };
  if (!noSong && EQS.auto && id && !S.stopped) { const m = LS.get('eqSongs', {}); m[id] = snap; LS.set('eqSongs', m); }
  else if (!EQS.auto || S.stopped) EQS.base = snap;
  LS.set('eq', EQS); setEq(EQS); eqDirty = true;
}
function eqSongChanged() {
  if (!EQS.auto) return;
  const id = S.list[S.cur], mine = LS.get('eqSongs', {})[id], use = mine || EQS.base;
  if (!use) return;
  Object.assign(EQS, { on: use.on, pre: use.pre, bands: use.bands.slice() });
  LS.set('eq', EQS); setEq(EQS); eqDirty = true;
  if (mine) showMsg("EQ: THIS SONG'S SETTINGS");
}
function presetsMenu() {
  const mine = LS.get('eqMine', {});
  const same = b => b.every((v, i) => Math.abs(v - EQS.bands[i]) < 0.05);
  const item = ([n, b]) => ({ label: n, check: same(b), fn: () => { EQS.on = true; EQS.bands = b.map(v => +v); eqChanged(); showMsg('EQ: ' + n.toUpperCase()); } });
  openMenu('Equalizer presets', [
    item(['Flat', Array(10).fill(0)]),
    ...EQ_PRESETS.map(item),
    '-',
    ...Object.entries(mine).map(item),
    { label: 'Save current as preset...', fn: async () => {
      const n = await ask('Save preset', 'Name for these settings:', ''); if (!n) return;
      const m = LS.get('eqMine', {}); m[n] = EQS.bands.slice(); LS.set('eqMine', m); showMsg('EQ PRESET SAVED');
    } },
    Object.keys(mine).length && { label: 'Delete one of my presets', sub: () => Object.keys(mine).map(n => ({ label: n, fn: () => { const m = LS.get('eqMine', {}); delete m[n]; LS.set('eqMine', m); } })) },
    { label: 'Reset (all sliders to 0)', fn: () => { EQS.bands = Array(10).fill(0); EQS.pre = 0; eqChanged(); } },
  ]);
}

/* ================================================================ the playlist (pledit.bmp, pledit.txt) */
function cut(key, x, y, w, h) {
  const bm = SKIN.img[key]; if (!bm || x + w > bm.width || y + h > bm.height) return 'none';
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(bm, x, y, w, h, 0, 0, w, h);
  return `url(${c.toDataURL()})`;
}
function skinPlaylist() {
  const r = document.documentElement.style;
  r.setProperty('--pl-left', cut('pledit', 0, 42, 12, 29));
  r.setProperty('--pl-right', cut('pledit', 31, 42, 20, 29));
  r.setProperty('--pl-thumb', cut('pledit', 52, 53, 8, 18));
  r.setProperty('--pl-thumb-on', cut('pledit', 61, 53, 8, 18));
}
function drawPlTop() {
  const c = $('#pl-top').getContext('2d');
  c.clearRect(0, 0, 275, 20);
  for (let x = 25; x < 250; x += 25) draw(c, 'pledit', 127, 0, 25, 20, x, 0);
  draw(c, 'pledit', 0, 0, 25, 20, 0, 0);
  draw(c, 'pledit', 26, 0, 100, 20, 87, 0);
  draw(c, 'pledit', 153, 0, 25, 20, 250, 0);
}
let plBotKey = '';
function drawPlBot(force) {
  const total = S.list.reduce((s, id) => s + (S.meta.get(id)?.duration || 0), 0);
  const selT = [...S.sel].reduce((s, i) => s + (S.meta.get(S.list[i])?.duration || 0), 0);
  const left = `${fmt(selT)}/${fmt(total)}`;
  const cur = S.stopped ? '' : (S.remaining && isFinite(audio.duration) ? '-' + fmt(audio.duration - audio.currentTime) : fmt(audio.currentTime));
  const key = left + '|' + cur;
  if (!force && key === plBotKey) return;
  plBotKey = key;
  const c = $('#pl-bot').getContext('2d');
  c.clearRect(0, 0, 275, 38);
  draw(c, 'pledit', 0, 72, 125, 38, 0, 0);
  draw(c, 'pledit', 126, 72, 150, 38, 125, 0);
  drawText(c, left.slice(-17), 132, 10);
  drawText(c, cur.slice(-6).padStart(5, ' '), 191, 23);
}
// the playlist's own buttons (bottom bar)
const PLB = [
  { id: 'add', x: 12, y: 6, w: 26, h: 22, tap: () => addMenu() },
  { id: 'rem', x: 41, y: 6, w: 26, h: 22, tap: () => remMenu() },
  { id: 'sel', x: 70, y: 6, w: 26, h: 22, tap: () => selMenu() },
  { id: 'misc', x: 99, y: 6, w: 26, h: 22, tap: () => miscMenu() },
  { id: 'list', x: 229, y: 6, w: 26, h: 22, tap: () => listMenu() },
  { id: 'mprev', x: 127, y: 20, w: 9, h: 12, tap: () => prev() },
  { id: 'mplay', x: 136, y: 20, w: 9, h: 12, tap: () => play() },
  { id: 'mpause', x: 145, y: 20, w: 9, h: 12, tap: () => pause() },
  { id: 'mstop', x: 154, y: 20, w: 9, h: 12, tap: () => stop() },
  { id: 'mnext', x: 163, y: 20, w: 9, h: 12, tap: () => next(true) },
  { id: 'meject', x: 172, y: 20, w: 10, h: 12, tap: () => $('#file-audio').click() },
];
const PLT = [{ id: 'plclose', x: 262, y: 2, w: 12, h: 12, tap: () => { S.showPl = false; LS.set('showPl', false); layout(); } }];

function renderList() {
  const el = $('#pl-list');
  if (!S.list.length) {
    el.innerHTML = '<div class="pl-empty">The playlist is empty.<br><br>Tap the eject button (or ADD below) to add music files from your phone.</div>';
  } else {
    const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
    el.innerHTML = S.list.map((id, i) => {
      const m = S.meta.get(id) || { title: '?' };
      return `<div class="r${i === S.cur ? ' cur' : ''}${S.sel.has(i) ? ' sel' : ''}" data-i="${i}"><span class="t">${i + 1}. ${esc(songName(m))}</span><span class="d">${m.duration ? fmt(m.duration) : ''}</span></div>`;
    }).join('');
  }
  drawPlBot(true); plThumb();
}
function markRows() {
  for (const r of $('#pl-list').children) { const i = +r.dataset.i; r.classList.toggle('cur', i === S.cur); r.classList.toggle('sel', S.sel.has(i)); }
}
// the skin's scroll thumb follows the list, and can be dragged
function plThumb() {
  const el = $('#pl-list'), th = $('#pl-thumb'), range = el.clientHeight - 18, max = el.scrollHeight - el.clientHeight;
  th.style.top = (max > 0 ? Math.round(el.scrollTop / max * range) : 0) + 'px';
}
function wirePlaylist() {
  const el = $('#pl-list');
  el.addEventListener('scroll', plThumb, { passive: true });
  // tap: play the song. Hold: its menu.
  let hold = 0, start = null, held = false;
  el.addEventListener('pointerdown', e => {
    const r = e.target.closest('.r'); if (!r) return;
    start = { x: e.clientX, y: e.clientY }; held = false;
    clearTimeout(hold);
    hold = setTimeout(() => { held = true; if (navigator.vibrate) navigator.vibrate(15); rowMenu(+r.dataset.i); }, 550);
  });
  el.addEventListener('pointermove', e => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) clearTimeout(hold); });
  const stopHold = () => { clearTimeout(hold); start = null; };
  el.addEventListener('pointerup', stopHold); el.addEventListener('pointercancel', stopHold);
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('click', e => {
    const r = e.target.closest('.r'); if (!r || held) return;
    const i = +r.dataset.i;
    if (S.sel.size) { S.sel.has(i) ? S.sel.delete(i) : S.sel.add(i); markRows(); drawPlBot(true); return; }   // (choosing songs)
    playIndex(i);
  });
  const th = $('#pl-thumb');
  th.addEventListener('pointerdown', e => {
    e.preventDefault(); th.setPointerCapture(e.pointerId); th.classList.add('on');
    const y0 = e.clientY, t0 = el.scrollTop, k = (el.scrollHeight - el.clientHeight) / Math.max(1, el.clientHeight - 18) / S.scale;
    th.onpointermove = ev => { el.scrollTop = t0 + (ev.clientY - y0) * k; };
    th.onpointerup = th.onpointercancel = () => { th.onpointermove = null; th.classList.remove('on'); };
  });
}
function rowMenu(i) {
  const m = S.meta.get(S.list[i]);
  openMenu(`${i + 1}. ${songName(m)}`, [
    { label: 'Play', fn: () => playIndex(i) },
    { label: S.sel.has(i) ? 'Unselect' : 'Select (then tap more songs)', fn: () => { S.sel.has(i) ? S.sel.delete(i) : S.sel.add(i); markRows(); drawPlBot(true); } },
    { label: 'Move up', disabled: i === 0, fn: () => moveSong(i, i - 1) },
    { label: 'Move down', disabled: i === S.list.length - 1, fn: () => moveSong(i, i + 1) },
    { label: 'Remove from playlist', fn: () => removeSongs([i]) },
    m?.stream && (favs.has(m.url)
      ? { label: 'Remove from My stations', fn: () => { favs.remove(m.url); showMsg('REMOVED FROM MY STATIONS'); } }
      : { label: 'Save in My stations', fn: () => { favs.add({ name: m.title, url: m.url, favicon: m.favicon || '' }); showMsg('SAVED IN MY STATIONS'); } }),
    { label: m?.stream ? 'Station info' : 'Song info', fn: () => songInfo(i) },
  ]);
}
function moveSong(a, b) {
  const curId = S.list[S.cur];
  const [id] = S.list.splice(a, 1); S.list.splice(b, 0, id);
  S.cur = S.list.indexOf(curId); S.sel.clear(); saveList(); renderList();
}
async function removeSongs(idx) {
  const curId = S.list[S.cur], gone = new Set(idx.map(i => S.list[i]));
  if (gone.has(curId)) { stop(); unload(); }
  S.list = S.list.filter(id => !gone.has(id));
  S.cur = S.list.indexOf(curId);
  S.sel.clear(); saveList(); renderList();
  for (const id of gone) { S.meta.delete(id); await idb.del('meta', id).catch(() => {}); await idb.del('blobs', id).catch(() => {}); }
  showMsg(`REMOVED ${gone.size} SONG${gone.size === 1 ? '' : 'S'}`);
}
function addMenu() {
  openMenu('Add', [
    { label: 'Add music files...', fn: () => $('#file-audio').click() },
    folders && { label: 'Music folders...', fn: foldersMenu },
    { label: 'Internet radio...', fn: radioWindow },
    { label: 'Add internet radio by address...', fn: addStream },
    'webkitdirectory' in document.createElement('input') && !/Android|iPhone|iPad/i.test(navigator.userAgent) && { label: 'Add a folder...', fn: () => pickFolder() },
  ]);
}
function remMenu() {
  openMenu('Remove', [
    { label: `Remove selected (${S.sel.size})`, disabled: !S.sel.size, fn: () => removeSongs([...S.sel]) },
    { label: 'Remove the playing song', disabled: S.cur < 0, fn: () => removeSongs([S.cur]) },
    { label: 'Clear the playlist...', disabled: !S.list.length, fn: async () => { if (await confirmDlg('Remove every song from NeoAmp?')) removeSongs(S.list.map((_, i) => i)); } },
  ]);
}
function selMenu() {
  const all = () => { S.sel = new Set(S.list.map((_, i) => i)); markRows(); drawPlBot(true); };
  openMenu('Select', [
    { label: 'Select all', fn: all },
    { label: 'Select none', fn: () => { S.sel.clear(); markRows(); drawPlBot(true); } },
    { label: 'Invert selection', fn: () => { S.sel = new Set(S.list.map((_, i) => i).filter(i => !S.sel.has(i))); markRows(); drawPlBot(true); } },
  ]);
}
function miscMenu() {
  const sortBy = f => () => {
    const curId = S.list[S.cur];
    S.list.sort((a, b) => f(S.meta.get(a) || {}).localeCompare(f(S.meta.get(b) || {}), undefined, { numeric: true, sensitivity: 'base' }));
    S.cur = S.list.indexOf(curId); S.sel.clear(); saveList(); renderList();
  };
  openMenu('Sort / misc', [
    { label: 'Sort by title', fn: sortBy(m => m.title || '') },
    { label: 'Sort by artist', fn: sortBy(m => (m.artist || '') + ' ' + (m.album || '') + ' ' + (m.title || '')) },
    { label: 'Sort by album', fn: sortBy(m => (m.album || '') + ' ' + m.name) },
    { label: 'Sort by file name', fn: sortBy(m => m.name || '') },
    { label: 'Shuffle the list', fn: () => { const curId = S.list[S.cur]; for (let i = S.list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [S.list[i], S.list[j]] = [S.list[j], S.list[i]]; } S.cur = S.list.indexOf(curId); saveList(); renderList(); } },
    { label: 'Reverse the list', fn: () => { const curId = S.list[S.cur]; S.list.reverse(); S.cur = S.list.indexOf(curId); saveList(); renderList(); } },
    { label: 'Song info', disabled: S.cur < 0, fn: () => songInfo() },
  ]);
}
function listMenu() {
  openMenu('List', [
    { label: 'Go to the playing song', disabled: S.cur < 0, fn: () => $('#pl-list').children[S.cur]?.scrollIntoView({ block: 'center' }) },
    { label: 'Storage used...', fn: storageInfo },
    { label: 'Event log...', fn: () => dialog('Event log', '<pre style="white-space:pre-wrap;font-size:12px;margin:0">' + (LOG.slice().reverse().join('\n').replace(/[&<]/g, c => c === '&' ? '&amp;' : '&lt;') || '(empty)') + '</pre>', ['OK']) },
  ]);
}
async function storageInfo() {
  let t = `${S.list.length} songs in NeoAmp.`;
  try { const e = await navigator.storage.estimate(); t += `<br>Used: ${(e.usage / 1048576).toFixed(0)} MB of ${(e.quota / 1048576).toFixed(0)} MB available to NeoAmp.`; } catch {}
  dialog('Storage', t + '<br><br>NeoAmp keeps a copy of the songs you add, so they are still there next time. Removing a song from the playlist frees its space.', ['OK']);
}

/* ================================================================ playing */
// browsers start sound only after a tap: the sound path is built on the first one
function ensureAudio() {
  const first = !ENG.ctx;
  buildGraph(mainAudio);
  if (first && ENG.ctx) { setEq(EQS); setVolume(S.vol); setBalance(S.bal); }
}
addEventListener('pointerup', ensureAudio, true);
addEventListener('click', ensureAudio, true);

async function load(i) {
  const id = S.list[i]; if (!id) return false;
  if (loadedId === id && audio.src) return true;
  const m = S.meta.get(id);
  unload();
  if (m?.stream) {
    // internet radio: first through the equalizer (needs the station to allow it), else plain
    m.now = '';
    mainAudio.crossOrigin = 'anonymous';
    audio = mainAudio; audio.src = m.url; loadedId = id; triedPlain = false;
    return true;
  }
  mainAudio.removeAttribute('crossorigin');
  if (m?.uri) { audio = mainAudio; audio.src = musicUrl(m.uri); loadedId = id; return true; }   // (from a music folder)
  const blob = await idb.get('blobs', id);
  if (!blob) { showMsg('THIS FILE IS MISSING', 2500); return false; }
  curUrl = URL.createObjectURL(blob);
  audio = mainAudio; audio.src = curUrl; loadedId = id;
  return true;
}
let triedPlain = false;
function unload() {
  for (const el of [mainAudio, plainAudio]) if (el.getAttribute('src')) { el.pause(); el.removeAttribute('src'); el.load(); }
  loadedId = ''; if (curUrl) URL.revokeObjectURL(curUrl); curUrl = '';
}
async function playIndex(i) {
  if (i < 0 || i >= S.list.length) return;
  ensureAudio();
  const changed = i !== S.cur;
  S.cur = i; saveList(); markRows();
  if (!(await load(i))) return;
  if (changed && !curMeta()?.stream) try { audio.currentTime = 0; } catch {}
  S.stopped = false;
  try { await audio.play(); } catch (e) { log('play failed: ' + (e?.name || '') + ' ' + (e?.message || e)); if (!S.stopped) showMsg('CAN NOT START: ' + (e?.name || 'ERROR'), 3000); }
  eqSongChanged(); mediaSession(); drawPlBot(true);
  stationLogo(curMeta());
}
function play() {
  ensureAudio();
  if (!S.list.length) return $('#file-audio').click();
  if (S.cur < 0) S.cur = 0;
  if (!audio.paused && !S.stopped) { if (!curMeta()?.stream) audio.currentTime = 0; return; }   // (Winamp: play while playing starts the song again)
  playIndex(S.cur);
}
function pause() {
  if (S.stopped) return;
  if (audio.paused) { S.stopped = false; audio.play().catch(() => {}); } else audio.pause();
}
function stop() { audio.pause(); if (curMeta()?.stream) unload(); else try { audio.currentTime = 0; } catch {} S.stopped = true; drawPlBot(true); updatePosition(); if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'; native?.stop().catch(() => {}); }
function next(user) {
  if (!S.list.length) return;
  let i;
  if (S.shuffle && S.list.length > 1) { do i = Math.floor(Math.random() * S.list.length); while (i === S.cur); }
  else i = S.cur + 1;
  if (i >= S.list.length) { if (!S.repeat && !user) { stop(); return; } i = 0; }
  playIndex(i);
}
function prev() {
  if (!S.list.length) return;
  if (audio.currentTime > 3 && !S.stopped && !curMeta()?.stream) { audio.currentTime = 0; return; }
  playIndex(S.cur > 0 ? S.cur - 1 : (S.repeat ? S.list.length - 1 : 0));
}
// (both players report; only the one in use counts)
const onAudio = (type, fn) => { for (const el of [mainAudio, plainAudio]) el.addEventListener(type, e => { if (e.target === audio) fn(e); }); };
onAudio('ended', () => { log('ended'); if (ENG.ctx && ENG.ctx.state !== 'running') ENG.ctx.resume().catch(() => {}); next(false); });
onAudio('loadedmetadata', () => {
  const m = curMeta();
  if (m && !m.stream && isFinite(audio.duration) && Math.abs((m.duration || 0) - audio.duration) > 1) { m.duration = audio.duration; fixKbps(m); idb.put('meta', m); renderList(); }
  updatePosition();
  if (!audio.paused) nativeUpdate();
});
onAudio('error', () => {
  log('error ' + (audio.error?.code || '') + ' ' + (audio.error?.message || ''));
  const m = curMeta();
  if (m?.stream && audio === mainAudio && !triedPlain && audio.getAttribute('src')) {
    // the station doesn't let the equalizer read its sound: play it plainly
    triedPlain = true;
    mainAudio.pause(); mainAudio.removeAttribute('src'); mainAudio.load();
    audio = plainAudio; audio.volume = Math.pow(S.vol / 100, 2); audio.src = m.url;
    if (!S.stopped) audio.play().then(() => showMsg('RADIO: NO EQ FOR THIS STATION', 3000)).catch(() => {});
    return;
  }
  if (audio.getAttribute('src')) showMsg(m?.stream ? 'CAN NOT PLAY THIS STATION' : 'CAN NOT PLAY THIS FILE', 3000);
});
onAudio('play', () => { log('play'); if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing'; nativeUpdate(); if (curMeta()?.stream) pollStreamTitle(); });
onAudio('pause', () => { log('pause'); if (audio.ended) return; if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'; if (!S.stopped) nativeUpdate(); });
onAudio('seeked', () => { if (!S.stopped) nativeUpdate(); });
setInterval(() => { if (!audio.paused && !curMeta()?.stream) LS.set('pos', audio.currentTime); }, 5000);
function fixKbps(m) { if ((!m.kbps || m.vbr || /flac|m4a|mp4|ogg|opus|aac/i.test(m.name)) && m.duration && m.size) m.kbps = Math.round(m.size * 8 / m.duration / 1000); }

/* ---- the phone's lock screen and notification controls */
let artUrl = '';
// title / artist / album for the lock screen; for radio: the station's current song, if it says
function shownInfo(m) {
  if (m.stream && m.now) { const k = m.now.indexOf(' - '); return k > 0 ? { title: m.now.slice(k + 3), artist: m.now.slice(0, k), album: m.title } : { title: m.now, artist: m.title, album: '' }; }
  return { title: m.title || m.name, artist: m.artist || '', album: m.album || '' };
}
async function mediaSession() {
  const ms = navigator.mediaSession, m = curMeta(); if (!ms || !m) return;
  const cover = await getCover(m); if (curMeta() !== m) return;
  if (artUrl) URL.revokeObjectURL(artUrl);
  artUrl = cover ? URL.createObjectURL(cover) : '';
  const art = artUrl ? [{ src: artUrl, sizes: '512x512', type: cover.type || 'image/jpeg' }] : [{ src: new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }];
  try { ms.metadata = new MediaMetadata({ ...shownInfo(m), artwork: art }); } catch {}
}
function updatePosition() {
  try { if (navigator.mediaSession?.setPositionState && isFinite(audio.duration)) navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 }); } catch {}
}
if (navigator.mediaSession) {
  const ms = navigator.mediaSession, h = (a, f) => { try { ms.setActionHandler(a, f); } catch {} };
  h('play', () => (S.stopped ? play() : pause())); h('pause', () => audio.pause()); h('stop', stop);
  h('previoustrack', prev); h('nexttrack', () => next(true));
  h('seekto', d => { audio.currentTime = d.seekTime; updatePosition(); });
  h('seekbackward', d => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); updatePosition(); });
  h('seekforward', d => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10)); updatePosition(); });
}

/* ---- Android app: background playback and the media notification (android/.../PlaybackService.java).
   The page keeps playing the music; the service keeps the app awake while it is not on screen, shows
   the notification and lock screen controls and passes their buttons (and headset / car buttons) back. */
const native = Capacitor.isNativePlatform() ? registerPlugin('NeoAmpMedia') : null;
let artCache = { id: '', url: null };
const folderCovers = new Map();
async function getCover(m) {
  if (m.cover) return m.cover;
  if (!m.coverUri) return null;
  if (!folderCovers.has(m.coverUri)) folderCovers.set(m.coverUri, fetch(musicUrl(m.coverUri)).then(r => r.ok ? r.blob() : null).catch(() => null));
  return folderCovers.get(m.coverUri);
}
async function smallArt(m) {
  if (artCache.id === m.id) return artCache.url;
  let url = null;
  const cover = await getCover(m);
  if (cover) try {
    const bm = await createImageBitmap(cover), k = Math.min(1, 512 / Math.max(bm.width, bm.height));
    const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
    url = c.toDataURL('image/jpeg', 0.85);
  } catch {}
  artCache = { id: m.id, url };
  return url;
}
async function nativeUpdate() {
  const m = curMeta(); if (!native || !m) return;
  const art = await smallArt(m);
  native.update({
    ...shownInfo(m),
    // (between two songs the player is paused for a moment: still "playing" for Android)
    playing: (!audio.paused || audio.ended) && !S.stopped, position: audio.currentTime || 0,
    duration: isFinite(audio.duration) ? audio.duration : (m.duration || 0),
    art, artKey: art ? m.id : '',
  }).catch(e => console.warn('[native]', e));
}
if (native) native.addListener('action', ({ action, position }) => {
  log('android: ' + action);
  if (action === 'play') { if (S.stopped || !audio.src) play(); else audio.play().catch(() => {}); }
  else if (action === 'pause') audio.pause();
  else if (action === 'next') next(true);
  else if (action === 'prev') prev();
  else if (action === 'stop') stop();
  else if (action === 'seekto') { audio.currentTime = position; }
});

/* ---- a short log of what the player did (List > Event log), to find out why something stopped */
const LOG = [];
function log(t) { const d = new Date(); LOG.push(`${d.toTimeString().slice(0, 8)} ${S.cur + 1}. ${t}`); if (LOG.length > 80) LOG.shift(); }

/* ---- internet radio: the song a station plays now (its ICY "StreamTitle"). The player can't read it
   from the stream, so the app asks the station separately every 15 s (Android app and Electron). */
let icyTimer = 0;
async function pollStreamTitle() {
  clearTimeout(icyTimer);
  const m = curMeta();
  const ask = native ? u => native.streamTitle({ url: u }).then(r => r.title) : window.neoamp?.streamTitle;
  if (!m?.stream || !ask || S.stopped || audio.paused) return;
  let t = m.now || '';
  try { t = String(await ask(m.url) || '').trim(); } catch (e) { log('stream title: ' + (e?.message || e)); }
  if (curMeta() !== m) return;
  if (t !== (m.now || '')) { m.now = t; nativeUpdate(); mediaSession(); }
  icyTimer = setTimeout(pollStreamTitle, 15000);
}

/* ================================================================ adding music */
/* ---- music folders (Android app): pick folders on the phone; NeoAmp looks in them (and their
   subfolders) for music, on every start and when you ask. The songs stay where they are (nothing is
   copied) and are served to the player by the app (MusicWebViewClient.java), with seeking. */
const folders = Capacitor.isNativePlatform() ? registerPlugin('NeoAmpFolders') : null;
const musicUrl = uri => `${location.origin}/_neoamp_music_/${encodeURIComponent(uri)}`;
// a song in a folder, as the tag reader wants a file: a name, a size and pieces read on demand
const remoteFile = m => ({
  name: m.name, size: m.size || 0, type: '',
  slice: (a, b) => ({ arrayBuffer: async () => {
    b = Math.min(b, m.size || b); if (b <= a) return new ArrayBuffer(0);
    const r = await fetch(musicUrl(m.uri), { headers: { Range: `bytes=${a}-${b - 1}` } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.arrayBuffer();
  } }),
});
function foldersMenu() {
  const fs = LS.get('folders', []);
  openMenu('Music folders', [
    ...fs.map(f => ({ label: f.name, sub: () => [
      { label: 'Look for new songs now', fn: () => scanFolders([f]) },
      { label: 'Remove this folder (and its songs from the playlist)', fn: () => forgetFolder(f) },
    ] })),
    !fs.length && { label: '(no music folders yet)', disabled: true },
    '-',
    { label: '+ Add a music folder...', fn: addFolder },
    fs.length && { label: 'Look for new songs in all folders', fn: () => scanFolders(fs) },
    { label: 'Look when NeoAmp starts', check: LS.get('folderAuto', true), fn: () => LS.set('folderAuto', !LS.get('folderAuto', true)) },
  ]);
}
async function addFolder() {
  let r;
  try { r = await folders.pick(); } catch (e) { dialog('Music folder', 'This folder could not be used: ' + (e?.message || e), ['OK']); return; }
  if (!r || r.cancelled || !r.tree) return;
  const fs = LS.get('folders', []).filter(f => f.tree !== r.tree);
  const f = { tree: r.tree, name: r.name || 'Music' };
  fs.push(f); LS.set('folders', fs);
  await scanFolders([f]);
}
async function forgetFolder(f) {
  if (!(await confirmDlg(`Remove the music folder "${f.name}"? Its songs leave the playlist (the files stay on your phone).`))) return;
  LS.set('folders', LS.get('folders', []).filter(x => x.tree !== f.tree));
  const idx = S.list.map((id, i) => S.meta.get(id)?.tree === f.tree ? i : -1).filter(i => i >= 0);
  if (idx.length) await removeSongs(idx);
  folders.forget({ tree: f.tree }).catch(() => {});
}
let scanning = false;
async function scanFolders(list) {
  if (!folders || scanning || !list.length) return;
  scanning = true;
  const fresh = [];
  try {
    for (const f of list) {
      showMsg(`SCANNING: ${f.name}`, 15000);
      let res;
      try { res = await folders.scan({ tree: f.tree }); }
      catch (e) { log('scan ' + f.name + ': ' + (e?.message || e)); showMsg('CAN NOT READ: ' + f.name, 3000); continue; }
      const files = (res.files || []).sort((a, b) => (a.path + '/' + a.name).localeCompare(b.path + '/' + b.name, undefined, { numeric: true, sensitivity: 'base' }));
      const seen = new Set(files.map(x => x.uri)), have = new Map();
      for (const [id, m] of S.meta) if (m.tree === f.tree) have.set(m.uri, id);
      // songs that are gone from the folder leave the playlist
      const gone = S.list.map((id, i) => { const m = S.meta.get(id); return m?.tree === f.tree && !seen.has(m.uri) ? i : -1; }).filter(i => i >= 0);
      if (gone.length) await removeSongs(gone);
      for (const x of files) {
        if (have.has(x.uri)) continue;
        const id = uid();
        const meta = { id, tree: f.tree, uri: x.uri, name: x.name, path: x.path, size: x.size, added: Date.now(),
          coverUri: (res.covers || {})[x.path] || '', ...fromName(x.name) };
        await idb.put('meta', meta);
        S.list.push(id); S.meta.set(id, meta); fresh.push(meta);
      }
    }
    saveList(); renderList();
    showMsg(fresh.length ? `FOUND ${fresh.length} NEW SONG${fresh.length === 1 ? '' : 'S'}` : 'NO NEW SONGS', 2500);
    // their tags (title, artist, album, cover), in the background
    let n = 0;
    for (const m of fresh) {
      try {
        const t = await readTags(remoteFile(m));
        Object.assign(m, t);
        await idb.put('meta', m);
      } catch (e) { log('tags ' + m.name + ': ' + (e?.message || e)); }
      if (++n % 10 === 0 || n === fresh.length) renderList();
    }
  } finally { scanning = false; }
  probeLengths();
}

/* ---- internet radio: a stream's address, or a .pls / .m3u playlist that points to one */
async function fetchText(url) {
  if (native) { const r = await CapacitorHttp.get({ url, responseType: 'text' }); if (r.status >= 400) throw new Error('HTTP ' + r.status); return String(r.data); }
  if (window.neoamp?.fetchText) return window.neoamp.fetchText(url);
  const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text();
}
function parseRadioList(t) {
  const out = [];
  if (/^\s*\[playlist\]/i.test(t)) {
    const f = {}, ti = {};
    for (const l of t.split(/\r?\n/)) { const m = /^\s*(File|Title)(\d+)\s*=\s*(.+?)\s*$/i.exec(l); if (m) (m[1].toLowerCase() === 'file' ? f : ti)[m[2]] = m[3]; }
    for (const k of Object.keys(f).sort((a, b) => a - b)) out.push({ url: f[k], title: ti[k] || '' });
  } else {
    let title = '';
    for (const l of t.split(/\r?\n/).map(x => x.trim())) {
      if (/^#EXTINF:/i.test(l)) title = l.slice(l.indexOf(',') + 1).trim();
      else if (/^https?:\/\//i.test(l)) { out.push({ url: l, title }); title = ''; }
    }
  }
  return out;
}
// a station from the radio window: played from the playlist (added to it the first time)
async function playStation(st) {
  let i = S.list.findIndex(id => { const m = S.meta.get(id); return m?.stream && m.url === st.url; });
  if (i < 0) {
    const id = uid();
    const meta = { id, stream: true, url: st.url, title: st.name, name: st.url, favicon: st.favicon || '', added: Date.now() };
    await idb.put('meta', meta);
    S.list.push(id); S.meta.set(id, meta); saveList(); renderList();
    i = S.list.length - 1;
  }
  ensureAudio();
  countClick(st.uuid);
  await playIndex(i);
  $('#pl-list').children[i]?.scrollIntoView({ block: 'nearest' });
}
// a station's logo as its "cover" (lock screen, notification, info), fetched once
async function stationLogo(m) {
  if (!m?.stream || m.cover || !m.favicon || m.logoTried) return;
  m.logoTried = true;
  try {
    let blob;
    if (native) {
      const r = await CapacitorHttp.get({ url: m.favicon, responseType: 'blob' });
      if (r.status >= 400 || typeof r.data !== 'string') throw new Error('HTTP ' + r.status);
      const bin = atob(r.data.replace(/^data:[^,]*,/, '')), u8 = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
      blob = new Blob([u8]);
    } else {
      const r = await fetch(m.favicon); if (!r.ok) throw new Error('HTTP ' + r.status); blob = await r.blob();
    }
    await createImageBitmap(blob);   // (a picture the phone can show?)
    m.cover = blob; await idb.put('meta', m);
    if (curMeta() === m) { nativeUpdate(); mediaSession(); }
  } catch (e) { log('station logo: ' + (e?.message || e)); }
}
async function addStream() {
  const url = (await ask('Internet radio', 'The address of the radio stream (or of its .pls / .m3u playlist):', 'https://') || '').trim();
  if (!url || url === 'https://') return;
  if (!/^https?:\/\/\S+$/i.test(url)) { dialog('Internet radio', 'That is not a web address (it should start with http:// or https://).', ['OK']); return; }
  let entry = { url, title: '' };
  if (/\.(pls|m3u)(\?|#|$)/i.test(url)) {
    try {
      const list = parseRadioList(await fetchText(url));
      if (!list.length) throw new Error('no stream in it');
      entry = list[0];
    } catch (e) {
      dialog('Internet radio', 'NeoAmp could not read this playlist (' + (e?.message || e) + '). Try the address of the stream itself.', ['OK']);
      return;
    }
  }
  let host = ''; try { host = new URL(entry.url).hostname; } catch {}
  const name = await ask('Internet radio', 'A name for this station:', entry.title || host);
  if (name == null) return;
  const id = uid();
  const meta = { id, stream: true, url: entry.url, title: name.trim() || host, name: entry.url, added: Date.now() };
  favs.add({ name: meta.title, url: meta.url, favicon: '' });
  await idb.put('meta', meta);
  S.list.push(id); S.meta.set(id, meta); saveList(); renderList();
  playIndex(S.list.length - 1);
}

const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|flac|ogg|oga|opus|wav|webm|weba)$/i;
async function addFiles(files) {
  const list = [...files].filter(f => AUDIO_EXT.test(f.name) || /^audio\//.test(f.type));
  if (!list.length) { showMsg('NO MUSIC FILES FOUND', 2500); return; }
  persist();
  let n = 0;
  for (const f of list) {
    showMsg(`ADDING ${++n}/${list.length}: ${f.name}`, 4000);
    const id = uid(), t = await readTags(f);
    const meta = { id, name: f.name, size: f.size, type: f.type, added: Date.now(), ...t };
    try { await idb.put('blobs', f, id); await idb.put('meta', meta); }
    catch (e) { dialog('Not enough space', 'NeoAmp could not keep "' + f.name + '": ' + (e?.message || e), ['OK']); break; }
    S.list.push(id); S.meta.set(id, meta);
    if (n % 5 === 0 || n === list.length) renderList();
  }
  saveList(); renderList();
  showMsg(`ADDED ${n} SONG${n === 1 ? '' : 'S'}`, 2000);
  probeLengths();
}
// the length of songs whose tags don't say: the browser reads it
let probing = false, probeAgain = false;
async function probeLengths() {
  if (probing) { probeAgain = true; return; } probing = true;
  for (const id of S.list) {
    const m = S.meta.get(id); if (!m || m.duration || m.stream) continue;
    const blob = m.uri ? null : await idb.get('blobs', id); if (!m.uri && !blob) continue;
    const url = m.uri ? musicUrl(m.uri) : URL.createObjectURL(blob), a = new Audio();
    a.preload = 'metadata';
    const d = await new Promise(ok => { const t = setTimeout(() => ok(0), 10000); a.onloadedmetadata = () => { clearTimeout(t); ok(a.duration); }; a.onerror = () => { clearTimeout(t); ok(0); }; a.src = url; });
    if (blob) URL.revokeObjectURL(url); a.removeAttribute('src');
    if (d && isFinite(d)) { m.duration = d; fixKbps(m); await idb.put('meta', m); renderList(); }
  }
  probing = false;
  if (probeAgain) { probeAgain = false; probeLengths(); }
}
$('#file-audio').addEventListener('change', e => { const f = e.target.files; if (f?.length) addFiles(f); e.target.value = ''; });
function pickFolder() {
  const i = document.createElement('input'); i.type = 'file'; i.webkitdirectory = true; i.multiple = true;
  i.onchange = () => i.files?.length && addFiles([...i.files].sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, undefined, { numeric: true })));
  i.click();
}
// (desktop / Electron: drop files or a skin on the window)
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault();
  const fs = [...(e.dataTransfer?.files || [])], sk = fs.find(f => /\.(wsz|zip)$/i.test(f.name));
  if (sk) addSkinFile(sk); else if (fs.length) addFiles(fs);
});

/* ================================================================ skins */
async function useSkin(sel, quiet) {
  try {
    const buf = sel.user ? await (await idb.get('skins', sel.name)).arrayBuffer() : await (await fetch(`skins/${encodeURIComponent(sel.name)}.wsz`)).arrayBuffer();
    await loadSkin(buf, sel.name);
    LS.set('skin', sel);
    skinPlaylist(); eqDirty = true; layout(); renderList();
    if (!quiet) showMsg('SKIN: ' + sel.name.toUpperCase(), 2000);
    return true;
  } catch (e) {
    console.warn('[skin]', e);
    if (!quiet) dialog('Skin', 'This skin could not be used: ' + (e?.message || e), ['OK']);
    return false;
  }
}
async function addSkinFile(f) {
  if (!/\.(wsz|zip)$/i.test(f.name)) { dialog('Skin', 'That is not a Winamp skin. Pick a .wsz file.', ['OK']); return; }
  const name = f.name.replace(/\.(wsz|zip)$/i, '').replace(/_/g, ' ').trim();
  const blob = new Blob([await f.arrayBuffer()]);
  try { await loadSkin(await blob.arrayBuffer(), name); } catch (e) { dialog('Skin', 'This skin could not be used: ' + (e?.message || e), ['OK']); return; }
  await idb.put('skins', blob, name);
  useSkin({ user: true, name });
}
$('#file-skin').addEventListener('change', e => { const f = e.target.files?.[0]; if (f) addSkinFile(f); e.target.value = ''; });
async function skinsMenu() {
  const cur = LS.get('skin', { name: 'Classic' }), mine = await idb.keys('skins').catch(() => []);
  const item = (name, user) => ({ label: name, check: cur.name === name && !!cur.user === user, fn: () => useSkin({ user, name }) });
  openMenu('Skins', [
    ...BUILTIN_SKINS.map(n => item(n, false)),
    ...(mine.length ? ['-', ...mine.sort().map(n => item(n, true))] : []),
    '-',
    { label: 'Load a skin file (.wsz)...', fn: () => $('#file-skin').click() },
    { label: 'Get skins (Winamp Skin Museum)', fn: () => openLink('https://skins.webamp.org/') },
    mine.length && { label: 'Remove one of my skins', sub: () => mine.map(n => ({ label: n, fn: async () => {
      await idb.del('skins', n); if (cur.user && cur.name === n) useSkin({ name: 'Classic' }); showMsg('SKIN REMOVED');
    } })) },
  ]);
}
function openLink(url) {
  if (window.neoamp?.openExternal) window.neoamp.openExternal(url);
  else window.open(url, '_blank', 'noopener');
}

/* ================================================================ menus and dialogs */
let overlayAt = 0;
const tooSoon = () => performance.now() - overlayAt < 350;
function openMenu(title, items, back) {
  overlayAt = performance.now();
  const box = $('#menu'), list = box.querySelector('.m-items');
  box.querySelector('.m-title').textContent = title || '';
  list.innerHTML = '';
  const close = () => box.classList.add('hidden');
  if (back) { const b = document.createElement('div'); b.className = 'mi back'; b.innerHTML = '<span class="ck">&lsaquo;</span><span class="lb">Back</span>'; b.onclick = back; list.appendChild(b); }
  for (const it of items.filter(Boolean)) {
    if (it === '-') { const s = document.createElement('div'); s.className = 'msep'; list.appendChild(s); continue; }
    const d = document.createElement('div');
    d.className = 'mi' + (it.disabled ? ' dis' : '');
    d.innerHTML = `<span class="ck">${it.check ? '&#10003;' : ''}</span><span class="lb"></span>${it.sub ? '<span class="ar">&rsaquo;</span>' : ''}`;
    d.querySelector('.lb').textContent = it.label;
    d.onclick = e => {
      e.stopPropagation(); if (it.disabled || tooSoon()) return;
      if (it.sub) { openMenu(it.label, it.sub(), () => openMenu(title, items, back)); return; }
      close(); it.fn?.();
    };
    list.appendChild(d);
  }
  box.onclick = e => { if (e.target === box && !tooSoon()) close(); };
  box.classList.remove('hidden');
}
function dialog(title, html, buttons = ['OK'], input) {
  return new Promise(ok => {
    const box = $('#dlg');
    box.querySelector('.m-title').textContent = title;
    box.querySelector('.d-body').innerHTML = html;
    let inp = null;
    if (input != null) { inp = document.createElement('input'); inp.value = input; box.querySelector('.d-body').appendChild(inp); setTimeout(() => inp.focus(), 50); }
    const bb = box.querySelector('.d-btns'); bb.innerHTML = '';
    const done = v => { box.classList.add('hidden'); ok(v); };
    overlayAt = performance.now();
    buttons.forEach((t, i) => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => !tooSoon() && done(i === buttons.length - 1 ? (inp ? inp.value.trim() : true) : (inp ? null : false)); bb.appendChild(b); });
    box.onclick = e => { if (e.target === box && !tooSoon()) done(inp ? null : false); };
    box.classList.remove('hidden');
  });
}
const confirmDlg = t => dialog('NeoAmp', t, ['Cancel', 'OK']);
const ask = (title, t, v) => dialog(title, t, ['Cancel', 'OK'], v);

function radioWindow() { openRadio({ playStation, addStream, showMsg, openLink }); }
function optionsMenu() {
  openMenu('NeoAmp', [
    { label: 'Skins...', fn: skinsMenu },
    { label: 'Equalizer', check: S.showEq, fn: () => { S.showEq = !S.showEq; LS.set('showEq', S.showEq); layout(); } },
    { label: 'Playlist', check: S.showPl, fn: () => { S.showPl = !S.showPl; LS.set('showPl', S.showPl); layout(); } },
    { label: 'Time remaining', check: S.remaining, fn: () => { S.remaining = !S.remaining; LS.set('remaining', S.remaining); } },
    { label: 'Visualization', sub: visItems },
    '-',
    { label: 'Add music files...', fn: () => $('#file-audio').click() },
    folders && { label: 'Music folders...', fn: foldersMenu },
    { label: 'Internet radio...', fn: radioWindow },
    { label: 'Song info', disabled: S.cur < 0, fn: () => songInfo() },
    { label: 'About NeoAmp', fn: about },
  ]);
}
const visItems = () => ['Spectrum analyzer', 'Oscilloscope', 'Off'].map((l, i) => ({ label: l, check: S.vis === i, fn: () => { S.vis = i; LS.set('vis', i); } }));
const visMenu = () => openMenu('Visualization', visItems());

async function songInfo(i = S.cur) {
  const m = S.meta.get(S.list[i]); if (!m) return;
  const coverBlob = await getCover(m);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  const cover = coverBlob ? URL.createObjectURL(coverBlob) : '';
  const rows = [['Title', m.title], ['Artist', m.artist], ['Album', m.album], ['Length', m.duration ? fmt(m.duration) : ''],
    ['Format', [m.kbps && m.kbps + ' kbps', m.khz && m.khz + ' kHz', m.channels && (m.channels === 1 ? 'mono' : 'stereo')].filter(Boolean).join(', ')],
    ['Now playing', m.stream ? m.now : ''], [m.stream ? 'Stream' : 'File', m.stream ? m.url : (m.path ? m.path + '/' : '') + m.name], ['Music folder', m.tree ? (LS.get('folders', []).find(f => f.tree === m.tree)?.name || '') : ''], ['Size', m.size ? (m.size / 1048576).toFixed(1) + ' MB' : '']].filter(r => r[1]);
  dialog('Song info', (cover ? `<img class="cover" src="${cover}" alt="">` : '') + '<table>' + rows.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('') + '</table>', ['OK'])
    .then(() => cover && URL.revokeObjectURL(cover));
}
function about() {
  dialog('About NeoAmp', `<b>NeoAmp ${VERSION}</b><br>A classic-style music player for your phone.<br><br>
    Based on <a href="https://github.com/mixooo/Soranix" target="_blank" rel="noopener">Soranix</a>
    (MIT License, &copy; 2026 mixooo and Soranix contributors): its skin reader, equalizer and presets.<br><br>
    Wears classic Winamp 2 skins (.wsz). The Classic skins that come with NeoAmp: MIT License, &copy; 2025 Ted Steen, &copy; 2026 fdeox.
    More skins: the Winamp Skin Museum (skins.webamp.org).<br><br>
    Winamp is a trademark of its owners. NeoAmp is an unofficial fan-made project.<br><br>
    <small>Tips: tap the title bar for the menu. Hold a song in the playlist for its menu. Double-tap an EQ slider to set it to 0.
    Tap the time for the time left, the analyser for another look.</small>`, ['OK']);
}

/* ================================================================ start */
function loop(now) {
  if (!document.hidden) {
    drawMain(now);
    if (eqDirty && S.showEq) drawEq();
    if (S.showPl) drawPlBot();
  }
  requestAnimationFrame(loop);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) eqDirty = true; });
setInterval(updatePosition, 5000);

async function start() {
  wire($('#cv-main'), MAIN, () => {});
  wire($('#cv-eq'), EQR, () => { eqDirty = true; });
  wire($('#pl-bot'), PLB, () => drawPlBot(true));
  wire($('#pl-top'), PLT, () => {});
  wirePlaylist();
  const sel = LS.get('skin', { name: 'Classic' });
  if (!(await useSkin(sel, true))) await useSkin({ name: 'Classic' }, true);
  try {
    const metas = await idb.all('meta');
    for (const m of metas) S.meta.set(m.id, m);
    S.list = S.list.filter(id => S.meta.has(id));
    for (const m of metas) if (!S.list.includes(m.id)) S.list.push(m.id);   // (nothing is ever lost)
  } catch (e) { console.warn('[db]', e); S.list = []; }
  if (S.cur >= S.list.length) S.cur = S.list.length ? 0 : -1;
  renderList(); layout();
  // the song you were listening to, where you left off (it starts when you press play)
  if (S.cur >= 0 && await load(S.cur)) {
    const pos = LS.get('pos', 0);
    audio.addEventListener('loadedmetadata', () => { try { audio.currentTime = pos; } catch {} }, { once: true });
    mediaSession();
  }
  setEq(EQS);
  requestAnimationFrame(loop);
  probeLengths();
  if (folders && LS.get('folderAuto', true)) scanFolders(LS.get('folders', []));
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.Capacitor) navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();

// for tests
window.__neoamp = { S, EQS, SKIN, addFiles, useSkin, playIndex };
