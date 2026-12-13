/* NeoAmp skins: classic Winamp 2 skins (.wsz).
   A .wsz is a ZIP of BMP pictures and a few text files. The ZIP reader, the colour reading and the
   sprite positions come from Soranix's skin.js (MIT, (c) mixooo and Soranix contributors); NeoAmp
   draws the pictures on canvases instead of CSS backgrounds, so they stay pixel-sharp when the
   player is scaled up to a phone's width.
   Anything a skin leaves out is taken from the base (Classic) skin, as Winamp and Webamp do. */

export const SKIN = { name: '', img: {}, colors: {}, vis: [], font: 'Arial' };

/* ---- reading a .wsz: ZIP (stored or deflated), names without folders, any case */
export async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), files = {};
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a ZIP file');
  let p = v.getUint32(e + 16, true);
  const n = v.getUint16(e + 10, true);
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true), local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extra + comment;
    if (name.endsWith('/')) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = u8.subarray(start, start + size);
    let data;
    try {
      if (method === 0) data = raw.slice();
      else if (method === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else continue;
    } catch { continue; }
    files[name.split('/').pop().toLowerCase()] = data;
  }
  return files;
}

const text = b => b ? new TextDecoder('latin1').decode(b) : '';
// pledit.txt: [Text] Normal=#00FF00 ... Font=Arial
function ini(t) {
  const o = {};
  for (const l of t.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z]+)\s*=\s*(.+?)\s*$/.exec(l);
    if (m) o[m[1].toLowerCase()] = m[2];
  }
  return o;
}
const hex = s => { const m = /#?([0-9a-fA-F]{6})/.exec(s || ''); return m ? '#' + m[1] : ''; };
// viscolor.txt: 24 lines "r,g,b"
const visColors = t => t.split(/\r?\n/).map(l => (/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(l) || []).slice(1).map(Number))
  .filter(c => c.length === 3).map(([r, g, b]) => `rgb(${r},${g},${b})`);
// Winamp's own analyser colours, for skins without viscolor.txt
const VIS_DEFAULT = visColors(`0,0,0
24,33,41
239,49,16
206,41,16
214,90,0
214,102,0
214,115,0
198,123,8
222,165,24
214,181,33
189,222,41
148,222,33
41,206,16
50,190,16
57,181,16
49,156,8
41,148,0
24,132,8
255,255,255
214,214,222
181,189,189
160,170,175
148,156,165
150,150,150`);

async function decode(name, bytes) {
  const blob = new Blob([bytes], { type: name.endsWith('.png') ? 'image/png' : 'image/bmp' });
  try { return await createImageBitmap(blob); } catch {}
  // (some browsers' createImageBitmap refuse BMP: an <img> reads it)
  const url = URL.createObjectURL(blob);
  try { const im = new Image(); im.src = url; await im.decode(); return im; } catch { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

let baseFiles = null;
async function getBase() {
  if (!baseFiles) baseFiles = unzip(await (await fetch('skins/Classic.wsz')).arrayBuffer());
  return baseFiles;
}

// the colour of a pixel of a picture
export function pixel(bm, x, y) {
  if (!bm || x >= bm.width || y >= bm.height) return '';
  const c = new OffscreenCanvasOr(1, 1), g = c.getContext('2d');
  g.drawImage(bm, x, y, 1, 1, 0, 0, 1, 1);
  const [r, gg, b] = g.getImageData(0, 0, 1, 1).data;
  return `rgb(${r},${gg},${b})`;
}
function OffscreenCanvasOr(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/* ---- wearing a skin (buf: the .wsz's bytes) */
export async function loadSkin(buf, name) {
  const own = await unzip(buf);
  if (!own['main.bmp']) throw new Error('this is not a classic Winamp 2 skin (no main.bmp)');
  const base = await getBase();
  const files = { ...base, ...own };
  // the time digits: the skin's own kind (numbers.bmp or nums_ex.bmp), not a mix with the base's
  if (own['numbers.bmp'] && !own['nums_ex.bmp']) delete files['nums_ex.bmp'];
  if (own['nums_ex.bmp'] && !own['numbers.bmp']) delete files['numbers.bmp'];
  const img = {};
  await Promise.all(Object.entries(files).map(async ([n, b]) => {
    if (!/\.(bmp|png)$/.test(n)) return;
    const bm = await decode(n, b);
    if (bm) img[n.replace(/\.(bmp|png)$/, '')] = bm;
  }));
  // a picture the skin has but the browser couldn't read: the base's instead
  for (const [n, b] of Object.entries(base)) {
    const k = n.replace(/\.(bmp|png)$/, '');
    if (/\.bmp$/.test(n) && !img[k] && !(k === 'nums_ex' && img.numbers)) { const bm = await decode(n, b); if (bm) img[k] = bm; }
  }
  const pl = ini(text(own['pledit.txt'] || base['pledit.txt']));
  const colors = {
    plNormal: hex(pl.normal) || '#00ff00', plCurrent: hex(pl.current) || '#ffffff',
    plBg: hex(pl.normalbg) || '#000000', plSel: hex(pl.selectedbg) || '#0000c6',
  };
  colors.eqLine = pixel(img.eqmain, 115, 303) || '#f0d020';
  const vis = visColors(text(own['viscolor.txt']));
  Object.assign(SKIN, { name, img, colors, vis: vis.length >= 24 ? vis : VIS_DEFAULT, font: (pl.font || 'Arial').replace(/[^\w \-]/g, '') });
  const r = document.documentElement.style;
  for (const [k, c] of Object.entries(colors)) r.setProperty('--sk-' + k, c);
  r.setProperty('--sk-font', `"${SKIN.font}", Arial, Helvetica, sans-serif`);
  return SKIN;
}

/* ---- drawing helpers */
export function draw(c, key, sx, sy, w, h, dx, dy) {
  const bm = SKIN.img[key];
  if (!bm || sx + w > bm.width || sy + h > bm.height) return false;
  c.drawImage(bm, sx, sy, w, h, dx, dy, w, h);
  return true;
}

// text.bmp: 5 x 6 letters, 31 a row
const FONT = {};
'abcdefghijklmnopqrstuvwxyz"@'.split('').forEach((ch, i) => FONT[ch] = [i, 0]);
'0123456789\u2026.:()-\'!_+\\/[]^&%,=$#'.split('').forEach((ch, i) => FONT[ch] = [i, 1]);
FONT[''] = [0, 2]; FONT[''] = [1, 2]; FONT[''] = [2, 2]; FONT['?'] = [3, 2]; FONT['*'] = [4, 2];
FONT['<'] = [22, 1]; FONT['>'] = [23, 1]; FONT['{'] = [22, 1]; FONT['}'] = [23, 1]; FONT['`'] = [16, 1]; FONT[';'] = [12, 1]; FONT['|'] = [20, 1];
FONT[' '] = [30, 0];
export function fontText(s) {
  return String(s).toLowerCase().replace(/å/g, '').replace(/ö/g, '').replace(/ä/g, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
}
// draws s in the skin's letters; returns the width in pixels
export function drawText(c, s, x, y) {
  const t = fontText(s);
  const bm = SKIN.img.text;
  let i = 0;
  for (const ch of t) {
    const [col, row] = FONT[ch] || FONT[' '];
    if (bm) c.drawImage(bm, col * 5, row * 6, 5, 6, x + i * 5, y, 5, 6);
    i++;
  }
  return i * 5;
}
// the background colour of text.bmp (used to blank a text area)
export function textBg() { return pixel(SKIN.img.text, 150, 0) || '#000'; }
