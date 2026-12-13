/* NeoAmp storage. IndexedDB keeps the songs you add (the files themselves, so they are still there
   the next time the app opens), their tags and your own skins. Small settings live in localStorage. */

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((ok, no) => {
    const r = indexedDB.open('neoamp', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('meta', { keyPath: 'id' });   // a song's name, tags, cover
      d.createObjectStore('blobs');                     // the song's file, by id
      d.createObjectStore('skins');                     // your own .wsz files, by name
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => ok(out);
    t.onerror = t.onabort = () => no(t.error);
  });
}
export const idb = {
  get: (store, key) => tx(store, 'readonly', s => s.get(key)),
  all: (store) => tx(store, 'readonly', s => s.getAll()),
  keys: (store) => tx(store, 'readonly', s => s.getAllKeys()),
  put: (store, val, key) => tx(store, 'readwrite', s => key === undefined ? s.put(val) : s.put(val, key)),
  del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
  clear: (store) => tx(store, 'readwrite', s => s.clear()),
};

export const LS = {
  get(k, d) { try { const v = localStorage.getItem('neoamp.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('neoamp.' + k, JSON.stringify(v)); } catch {} },
};

// ask the browser to keep the songs even when the phone runs low on space
export async function persist() { try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {} }
