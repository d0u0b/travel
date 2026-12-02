/* Travel journal storage: entries and photos live in IndexedDB on this device, apart from the trip plans,
   so updating a trip never touches what you wrote. */
const DB = 'travel-journal';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('entries', { keyPath: 'id' }); d.createObjectStore('photos', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode), req = fn(t.objectStore(store));
    t.oncomplete = () => res(req ? req.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
}
export const J = {
  all: () => tx('entries', 'readonly', s => s.getAll()),
  put: e => tx('entries', 'readwrite', s => s.put(e)),
  del: id => tx('entries', 'readwrite', s => s.delete(id)),
  has: id => tx('entries', 'readonly', s => s.getKey(id)),
  putPhoto: p => tx('photos', 'readwrite', s => s.put(p)),
  getPhoto: id => tx('photos', 'readonly', s => s.get(id)),
  hasPhoto: id => tx('photos', 'readonly', s => s.getKey(id)),
  delPhoto: id => tx('photos', 'readwrite', s => s.delete(id)),
};
export const jid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* Photos: keep a 1600px copy to view and a 480px thumbnail for lists */
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
function scale(img, max, q) {
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', q));
}
export async function makePhoto(blob, id) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImg(url);
    const p = { id: id || jid('p'), full: await scale(img, 1600, .82), thumb: await scale(img, 480, .76), w: img.naturalWidth, h: img.naturalHeight };
    await J.putPhoto(p); return p;
  } finally { URL.revokeObjectURL(url); }
}

/* Object URLs for display, made once per photo */
const urls = new Map();
export async function photoUrl(id, kind) {
  const k = id + ':' + kind; if (urls.has(k)) return urls.get(k);
  const p = await J.getPhoto(id); if (!p) return null;
  const u = URL.createObjectURL(kind === 'full' ? p.full : p.thumb); urls.set(k, u); return u;
}
export const cachedUrl = (id, kind) => urls.get(id + ':' + kind) || null;
export function forget(id) { for (const k of ['full', 'thumb']) { const u = urls.get(id + ':' + k); if (u) { URL.revokeObjectURL(u); urls.delete(id + ':' + k); } } }

export async function askPersist() { try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {} }

/* Backup: one JSON file with entries and full-size photos as data URLs (thumbnails are rebuilt on import) */
const toDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
export async function exportJournal(entries, onStep) {
  const photos = {}; let n = 0;
  for (const e of entries) for (const pid of e.photos || []) {
    const p = await J.getPhoto(pid); if (p) photos[pid] = await toDataUrl(p.full);
    if (onStep) onStep(++n);
  }
  return JSON.stringify({ kind: 'travel-journal', version: 1, exported: new Date().toISOString(), entries, photos });
}
function dataUrlToBlob(u) {
  const [head, b64] = u.split(','); const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64), arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
export async function importJournal(obj, onStep) {
  let added = 0, n = 0;
  for (const [pid, data] of Object.entries(obj.photos || {})) {
    if (!(await J.hasPhoto(pid))) await makePhoto(dataUrlToBlob(data), pid);
    if (onStep) onStep(++n);
  }
  for (const e of obj.entries || []) { if (!e || !e.id) continue; if (!(await J.has(e.id))) { await J.put(e); added++; } }
  return added;
}
