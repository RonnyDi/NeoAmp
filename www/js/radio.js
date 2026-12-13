/* NeoAmp internet radio: your own stations ("My stations") and a station browser on Radio Browser
   (www.radio-browser.info), a free, open, community-run directory of radio stations.
   Search by name, the most played stations, by country or by genre. Tap a station to play it;
   the star keeps it in My stations. */

import { LS } from './store.js';
import { Capacitor, CapacitorHttp } from './vendor/capacitor-core.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* ---- My stations (kept on the phone) */
export const favs = {
  all: () => LS.get('radioFav', []),
  has: url => favs.all().some(s => s.url === url),
  add(st) { const a = favs.all().filter(s => s.url !== st.url); a.push(st); LS.set('radioFav', a); },
  remove(url) { LS.set('radioFav', favs.all().filter(s => s.url !== url)); },
};

/* ---- Radio Browser: one of its servers, then its JSON API */
const FALLBACK = ['de1', 'de2', 'nl1', 'at1', 'fi1'].map(h => `https://${h}.api.radio-browser.info`);
let servers = null, cur = 0;
async function getServers() {
  if (servers) return servers;
  try {
    const r = await fetch('https://all.api.radio-browser.info/json/servers');
    const list = (await r.json()).map(s => 'https://' + s.name).filter((v, i, a) => a.indexOf(v) === i);
    servers = list.length ? list.sort(() => Math.random() - 0.5) : FALLBACK;
  } catch { servers = FALLBACK.slice().sort(() => Math.random() - 0.5); }
  return servers;
}
async function rb(path) {
  const ss = await getServers();
  let err;
  for (let k = 0; k < ss.length; k++) {
    const base = ss[(cur + k) % ss.length];
    try {
      let data;
      try {
        const r = await fetch(base + path, { headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        data = await r.json();
      } catch (e) {
        // (Android app: Android's own connection, if the page's could not get through)
        if (!Capacitor.isNativePlatform()) throw e;
        const r = await CapacitorHttp.get({ url: base + path, headers: { Accept: 'application/json' }, responseType: 'json' });
        if (r.status >= 400) throw new Error('HTTP ' + r.status);
        data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      }
      cur = (cur + k) % ss.length;
      return data;
    } catch (e) { err = e; }
  }
  throw err || new Error('no server');
}
const Q = 'hidebroken=true&order=clickcount&reverse=true&limit=150';
const station = s => ({
  uuid: s.stationuuid, name: (s.name || '').trim() || 'Radio', url: s.url_resolved || s.url,
  favicon: s.favicon || '', country: s.country || '', countrycode: s.countrycode || '',
  tags: (s.tags || '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 3).join(', '),
  codec: s.codec || '', bitrate: s.bitrate || 0,
});
// Radio Browser counts what is listened to (its "popular" lists come from this)
export function countClick(uuid) { if (uuid) rb('/json/url/' + encodeURIComponent(uuid)).catch(() => {}); }

/* ---- the window */
let API = null, tab = 'fav', openedAt = 0, view = null;
const tooSoon = () => performance.now() - openedAt < 350;

function build() {
  const d = document.createElement('div');
  d.id = 'radio'; d.className = 'overlay hidden';
  d.innerHTML = `<div class="sheet tall">
    <div class="m-title r-head"><span>Internet radio</span><span class="r-x" title="Close">&times;</span></div>
    <div class="r-tabs">
      <span data-t="fav">My stations</span><span data-t="search">Search</span><span data-t="top">Popular</span>
      <span data-t="country">Countries</span><span data-t="genre">Genres</span>
    </div>
    <div class="r-bar"></div>
    <div class="r-list"></div>
    <div class="r-foot">Directory: <a href="https://www.radio-browser.info/" target="_blank" rel="noopener">radio-browser.info</a></div>
  </div>`;
  document.body.appendChild(d);
  d.onclick = e => { if (e.target === d && !tooSoon()) close(); };
  d.querySelector('.r-x').onclick = () => close();
  d.querySelectorAll('.r-tabs span').forEach(t => t.onclick = () => { if (!tooSoon()) show(t.dataset.t); });
  d.querySelector('.r-foot a').onclick = e => { e.preventDefault(); API.openLink('https://www.radio-browser.info/'); };
  return d;
}
const box = () => $('#radio') || build();
function close() { box().classList.add('hidden'); }

export function openRadio(api, t) {
  API = api; openedAt = performance.now();
  box().classList.remove('hidden');
  show(t || (favs.all().length ? 'fav' : 'search'));
}

function bar(html) { const b = box().querySelector('.r-bar'); b.innerHTML = html; b.classList.toggle('empty', !html); return b; }
function list(html) { const l = box().querySelector('.r-list'); l.innerHTML = html; l.scrollTop = 0; return l; }
const busy = t => list(`<div class="r-msg">${esc(t)}</div>`);

function show(t, keep) {
  tab = t;
  box().querySelectorAll('.r-tabs span').forEach(s => s.classList.toggle('on', s.dataset.t === t));
  if (t === 'fav') {
    bar('<button class="r-btn" data-a="url">+ Add a station by its address...</button>').querySelector('button').onclick = () => { if (!tooSoon()) { close(); API.addStream(); } };
    const a = favs.all();
    if (!a.length) list('<div class="r-msg">No stations of your own yet.<br><br>Find one under Search, Popular, Countries or Genres and tap its star to keep it here.</div>');
    else stations(a.slice().sort((x, y) => x.name.localeCompare(y.name)), true);
  } else if (t === 'search') {
    const b = bar('<form class="r-search"><input type="search" placeholder="Station name" enterkeyhint="search"><button class="r-btn">Search</button></form>');
    const inp = b.querySelector('input'), last = LS.get('radioQ', '');
    inp.value = last;
    b.querySelector('form').onsubmit = e => { e.preventDefault(); inp.blur(); search(inp.value.trim()); };
    if (keep && view) stations(view); else if (last) search(last); else list('<div class="r-msg">Type the name of a station (or part of it).</div>');
  } else if (t === 'top') {
    bar(''); load('/json/stations/topclick/150?hidebroken=true', 'the most played stations');
  } else if (t === 'country') countries();
  else if (t === 'genre') genres();
}
async function load(path, what) {
  const t = tab;
  busy('Loading ' + what + '...');
  try { const r = await rb(path); if (tab === t) stations(r.map(station)); }
  catch (e) { if (tab === t) busy('Radio Browser could not be reached (' + (e?.message || e) + '). Check the internet connection and try again.'); }
}
function search(q) {
  LS.set('radioQ', q);
  if (!q) return;
  load('/json/stations/search?name=' + encodeURIComponent(q) + '&' + Q, 'stations');
}
async function countries() {
  bar('');
  busy('Loading countries...');
  try {
    const r = (await rb('/json/countries?order=stationcount&reverse=true&hidebroken=true')).filter(c => c.iso_3166_1 && c.stationcount > 0);
    if (tab !== 'country') return;
    // your own country first (from the phone's language, e.g. nl-BE: Belgium)
    const mine = (navigator.languages || [navigator.language]).map(l => (l.split('-')[1] || '').toUpperCase()).filter(Boolean);
    r.sort((a, b) => (mine.includes(b.iso_3166_1) - mine.includes(a.iso_3166_1)));
    const l = list(r.map(c => `<div class="r-row r-grp" data-c="${esc(c.iso_3166_1)}" data-n="${esc(c.name)}"><span class="nm">${esc(c.name)}</span><span class="cnt">${c.stationcount}</span></div>`).join(''));
    l.querySelectorAll('.r-grp').forEach(e => e.onclick = () => {
      if (tooSoon()) return;
      backBar(e.dataset.n, countries);
      load(`/json/stations/bycountrycodeexact/${encodeURIComponent(e.dataset.c)}?${Q}`, 'stations');
    });
  } catch (e) { busy('Radio Browser could not be reached (' + (e?.message || e) + ').'); }
}
async function genres() {
  bar('');
  busy('Loading genres...');
  try {
    const r = (await rb('/json/tags?order=stationcount&reverse=true&hidebroken=true&limit=200')).filter(g => g.name && g.stationcount > 2);
    if (tab !== 'genre') return;
    const l = list(r.map(g => `<div class="r-row r-grp" data-g="${esc(g.name)}"><span class="nm">${esc(g.name)}</span><span class="cnt">${g.stationcount}</span></div>`).join(''));
    l.querySelectorAll('.r-grp').forEach(e => e.onclick = () => {
      if (tooSoon()) return;
      backBar(e.dataset.g, genres);
      load(`/json/stations/bytagexact/${encodeURIComponent(e.dataset.g)}?${Q}`, 'stations');
    });
  } catch (e) { busy('Radio Browser could not be reached (' + (e?.message || e) + ').'); }
}
function backBar(title, back) {
  const t = tab;
  bar(`<button class="r-btn" data-a="back">&lsaquo; Back</button><span class="r-crumb">${esc(title)}</span>`)
    .querySelector('button').onclick = () => { if (tab === t) back(); };
}

function stations(a, mine) {
  view = a;
  if (!a.length) return list('<div class="r-msg">No stations found.</div>');
  const l = list(a.map((s, i) => `<div class="r-row r-st" data-i="${i}">
      ${s.favicon ? `<img class="fi" loading="lazy" referrerpolicy="no-referrer" src="${esc(s.favicon)}" alt="">` : '<span class="fi"></span>'}
      <span class="tx"><span class="nm">${esc(s.name)}</span><span class="sub">${esc([s.country, s.tags, s.bitrate ? s.bitrate + ' kbps' : '', s.codec].filter(Boolean).join(' · '))}</span></span>
      <span class="star${favs.has(s.url) ? ' on' : ''}" title="My stations">${favs.has(s.url) ? '★' : '☆'}</span>
    </div>`).join(''));
  l.querySelectorAll('img.fi').forEach(im => im.onerror = () => im.replaceWith(Object.assign(document.createElement('span'), { className: 'fi' })));
  l.querySelectorAll('.r-st').forEach(row => {
    const s = a[+row.dataset.i];
    row.querySelector('.star').onclick = e => {
      e.stopPropagation(); if (tooSoon()) return;
      if (favs.has(s.url)) favs.remove(s.url); else favs.add(s);
      if (mine) show('fav');
      else { const on = favs.has(s.url); e.target.classList.toggle('on', on); e.target.textContent = on ? '★' : '☆'; }
      API.showMsg(favs.has(s.url) ? 'SAVED IN MY STATIONS' : 'REMOVED FROM MY STATIONS');
    };
    row.onclick = () => { if (tooSoon()) return; close(); API.playStation(s); };
  });
}
