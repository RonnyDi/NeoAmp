/* NeoAmp tag reader: title, artist, album, cover, bitrate, sample rate and channels of a music file,
   in the browser (a File or Blob). A browser port of Soranix's local-tags.js (MIT), trimmed:
   MP3 (ID3v2 + MPEG frame header), FLAC, M4A/MP4, OGG/Opus and WAV. Falls back to the file name. */

const rd = async (f, off, len) => new Uint8Array(await f.slice(off, off + len).arrayBuffer());
const ascii = (b, s, e) => String.fromCharCode(...b.subarray(s, e));
const be32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const clean = s => s.replace(/\u0000+$/g, '').replace(/\u0000/g, ' / ').trim();

function id3Text(b, enc) {
  if (!b.length) return '';
  if (enc === 1 || enc === 2) {
    let le = enc !== 2, s = 0;
    if (b[0] === 0xff && b[1] === 0xfe) { le = true; s = 2; } else if (b[0] === 0xfe && b[1] === 0xff) { le = false; s = 2; }
    return clean(new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(b.subarray(s, s + ((b.length - s) & ~1))));
  }
  return clean(new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(b));
}

const MP3_BR = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0] };
const MP3_SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

async function mp3(f) {
  const out = {};
  const head = await rd(f, 0, 10);
  let start = 0;
  if (ascii(head, 0, 3) === 'ID3') {
    const ver = head[3], size = syncsafe(head, 6);
    start = 10 + size;
    const tag = await rd(f, 10, Math.min(size, 6 * 1024 * 1024));
    let p = 0;
    while (p + 10 <= tag.length) {
      const id = ascii(tag, p, p + 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const n = ver === 4 ? syncsafe(tag, p + 4) : be32(tag, p + 4);
      if (n <= 0 || p + 10 + n > tag.length) break;
      const d = tag.subarray(p + 10, p + 10 + n);
      p += 10 + n;
      if (id === 'TIT2') out.title = id3Text(d.subarray(1), d[0]);
      else if (id === 'TPE1') out.artist = id3Text(d.subarray(1), d[0]);
      else if (id === 'TALB') out.album = id3Text(d.subarray(1), d[0]);
      else if (id === 'APIC' && !out.cover) {
        const enc = d[0]; let q = 1;
        while (q < d.length && d[q]) q++;
        const mime = ascii(d, 1, q) || 'image/jpeg'; q += 2;   // (mime, 0, picture type)
        if (enc === 1 || enc === 2) { while (q + 1 < d.length && (d[q] || d[q + 1])) q += 2; q += 2; } else { while (q < d.length && d[q]) q++; q++; }
        out.cover = new Blob([d.slice(q)], { type: mime.includes('/') ? mime : 'image/' + mime.toLowerCase() });
      }
    }
  }
  // the first MPEG frame: bitrate, sample rate, channels
  const b = await rd(f, start, 16384);
  for (let i = 0; i + 4 < b.length; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, bri = b[i + 2] >> 4, sri = (b[i + 2] >> 2) & 3;
    if (ver === 1 || layer === 0 || bri === 0 || bri === 15 || sri === 3) continue;
    out.kbps = MP3_BR[ver === 3 ? 1 : 2][bri];
    out.khz = Math.round(MP3_SR[ver][sri] / 1000);
    out.channels = (b[i + 3] >> 6) === 3 ? 1 : 2;
    // a Xing / Info header: variable bitrate, the real average comes from the length later
    if (/Xing|VBRI/.test(ascii(b, i, Math.min(b.length, i + 64)))) out.vbr = true;
    break;
  }
  return out;
}

function vorbisComments(b, p, out) {
  try {
    const vl = le32(b, p); p += 4 + vl;
    const n = le32(b, p); p += 4;
    for (let i = 0; i < n && p + 4 <= b.length; i++) {
      const l = le32(b, p); p += 4;
      const s = new TextDecoder().decode(b.subarray(p, p + l)); p += l;
      const k = s.slice(0, s.indexOf('=')).toUpperCase(), v = s.slice(s.indexOf('=') + 1);
      if (k === 'TITLE' && !out.title) out.title = v;
      else if (k === 'ARTIST' && !out.artist) out.artist = v;
      else if (k === 'ALBUM' && !out.album) out.album = v;
    }
  } catch {}
}

async function flac(f) {
  const out = {};
  let p = 4;
  for (let k = 0; k < 64; k++) {
    const h = await rd(f, p, 4); if (h.length < 4) break;
    const last = h[0] & 0x80, type = h[0] & 0x7f, len = (h[1] << 16) | (h[2] << 8) | h[3];
    if (type === 0) {
      const s = await rd(f, p + 4, 18);
      const sr = (s[10] << 12) | (s[11] << 4) | (s[12] >> 4);
      out.khz = Math.round(sr / 1000); out.channels = ((s[12] >> 1) & 7) + 1;
      const total = (s[13] & 0x0f) * 2 ** 32 + be32(s, 14);
      if (sr && total) out.duration = total / sr;
    } else if (type === 4) vorbisComments(await rd(f, p + 4, Math.min(len, 256 * 1024)), 0, out);
    else if (type === 6 && !out.cover && len < 8 * 1024 * 1024) {
      const d = await rd(f, p + 4, len);
      let q = 4; const ml = be32(d, q); q += 4; const mime = ascii(d, q, q + ml); q += ml;
      const dl = be32(d, q); q += 4 + dl + 16; const pl = be32(d, q); q += 4;
      out.cover = new Blob([d.slice(q, q + pl)], { type: mime || 'image/jpeg' });
    }
    p += 4 + len;
    if (last) break;
  }
  return out;
}

async function ogg(f) {
  const out = {};
  const b = await rd(f, 0, 128 * 1024);
  for (let i = 0; i < b.length - 8; i++) {
    if (b[i] === 1 && ascii(b, i + 1, i + 7) === 'vorbis') { out.channels = b[i + 11]; out.khz = Math.round(le32(b, i + 12) / 1000); }
    else if (ascii(b, i, i + 8) === 'OpusHead') { out.channels = b[i + 9]; out.khz = 48; }
    else if (b[i] === 3 && ascii(b, i + 1, i + 7) === 'vorbis') { vorbisComments(b, i + 7, out); break; }
    else if (ascii(b, i, i + 8) === 'OpusTags') { vorbisComments(b, i + 8, out); break; }
  }
  return out;
}

async function wav(f) {
  const out = {};
  const b = await rd(f, 0, 4096);
  for (let p = 12; p + 8 < b.length;) {
    const id = ascii(b, p, p + 4), len = le32(b, p + 4);
    if (id === 'fmt ') { out.channels = b[p + 10] | (b[p + 11] << 8); const sr = le32(b, p + 12); out.khz = Math.round(sr / 1000); out.kbps = Math.round(le32(b, p + 16) * 8 / 1000); break; }
    p += 8 + len + (len & 1);
  }
  return out;
}

// MP4 / M4A: walks the boxes (moov can be at the end of the file)
async function mp4(f) {
  const out = {};
  const walk = async (start, end, depth) => {
    let p = start;
    while (p + 8 <= end && depth < 8) {
      const h = await rd(f, p, 16); if (h.length < 8) return;
      let size = be32(h, 0); const type = ascii(h, 4, 8); let hl = 8;
      if (size === 1) { size = be32(h, 8) * 2 ** 32 + be32(h, 12); hl = 16; } else if (size === 0) size = end - p;
      if (size < 8) return;
      if (['moov', 'udta', 'ilst', 'trak', 'mdia', 'minf', 'stbl'].includes(type)) await walk(p + hl, p + size, depth + 1);
      else if (type === 'meta') await walk(p + hl + 4, p + size, depth + 1);
      else if (type === 'mvhd') {
        const d = await rd(f, p + hl, 32);
        const v1 = d[0] === 1, ts = v1 ? be32(d, 20) : be32(d, 12), dur = v1 ? be32(d, 24) * 2 ** 32 + be32(d, 28) : be32(d, 16);
        if (ts) out.duration = dur / ts;
      } else if (type === 'stsd') {
        const d = await rd(f, p + hl, 48);
        out.channels = (d[32] << 8) | d[33]; out.khz = Math.round(((d[40] << 8) | d[41]) / 1000) || out.khz;
      } else if (['©nam', '©ART', '©alb', 'aART', 'covr'].includes(type) && size < 8 * 1024 * 1024) {
        const d = await rd(f, p + hl, size - hl);   // a 'data' box inside
        const kind = be32(d, 8), v = d.subarray(16, be32(d, 0));
        if (type === 'covr') out.cover = out.cover || new Blob([v.slice()], { type: kind === 14 ? 'image/png' : 'image/jpeg' });
        else {
          const s = new TextDecoder().decode(v);
          if (type === '©nam') out.title = s; else if (type === '©ART') out.artist = s;
          else if (type === 'aART') out.artist = out.artist || s; else out.album = s;
        }
      }
      p += size;
    }
  };
  await walk(0, f.size, 0);
  return out;
}

export function fromName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,3}[\s.\-_]+/, '');
  const m = /^(.+?)\s+-\s+(.+)$/.exec(base);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { title: base.trim() };
}

export async function readTags(file) {
  let t = {};
  try {
    const h = await rd(file, 0, 12), s4 = ascii(h, 0, 4), name = (file.name || '').toLowerCase();
    if (s4 === 'fLaC') t = await flac(file);
    else if (s4 === 'OggS') t = await ogg(file);
    else if (s4 === 'RIFF') t = await wav(file);
    else if (ascii(h, 4, 8) === 'ftyp') t = await mp4(file);
    else if (s4.startsWith('ID3') || /\.mp3$/.test(name) || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0)) t = await mp3(file);
  } catch (e) { console.warn('[tags]', file.name, e); }
  const n = fromName(file.name || '');
  if (!t.title) { t.title = n.title; if (!t.artist && n.artist) t.artist = n.artist; }
  for (const k of ['title', 'artist', 'album']) if (t[k]) t[k] = String(t[k]).trim();
  return t;
}
