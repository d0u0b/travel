/* Travel journal storage: entries and photos live in IndexedDB on this device, apart from the trip plans,
   so updating a trip never touches what you wrote. */
const CFG = window.TRAVEL_CLOUD || null;
/* A test environment keeps its own copy so it never mixes with the real journal on the same phone */
const DB = 'travel-journal' + (CFG && CFG.env && CFG.env !== 'prod' ? '-' + CFG.env : '');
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
  get: id => tx('entries', 'readonly', s => s.get(id)),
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
/* When a photo was taken: read DateTimeOriginal from the JPEG's EXIF block (returns { date, time } or null) */
export async function exifDate(file) {
  try {
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (buf.getUint16(0) !== 0xFFD8) return null;
    let o = 2;
    while (o + 4 < buf.byteLength) {
      const m = buf.getUint16(o), len = buf.getUint16(o + 2);
      if (m === 0xFFE1 && buf.getUint32(o + 4) === 0x45786966) return readTiff(buf, o + 10);
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) return null;
      o += 2 + len;
    }
  } catch (e) {}
  return null;
}
function readTiff(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
  const str = (o, n) => { let s = ''; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(o + i)); return s; };
  const tags = ifd => { const out = {}; const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; out[u16(e)] = { type: u16(e + 2), count: u32(e + 4), at: e + 8 }; } return out; };
  const val = x => x.count > 4 ? t + u32(x.at) : x.at;
  const ifd0 = tags(t + u32(t + 4));
  let raw = null;
  if (ifd0[0x8769]) { const ex = tags(t + u32(ifd0[0x8769].at)); const x = ex[0x9003] || ex[0x9004]; if (x) raw = str(val(x), x.count); }
  if (!raw && ifd0[0x0132]) raw = str(val(ifd0[0x0132]), ifd0[0x0132].count);
  const m = raw && raw.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/);
  return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` } : null;
}
export async function makePhoto(blob, id) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImg(url);
    const taken = blob instanceof File ? await exifDate(blob) : null;
    const p = { id: id || jid('p'), full: await scale(img, 1600, .82), thumb: await scale(img, 480, .76), w: img.naturalWidth, h: img.naturalHeight, taken };
    await J.putPhoto(p); return p;
  } finally { URL.revokeObjectURL(url); }
}

/* Photos made on the other phone come from the cloud the first time they're needed, then stay here */
let remote = null;
export const setRemote = fn => { remote = fn; };
const inflight = new Map();
export async function photoBlob(id, kind) {
  let p = await J.getPhoto(id);
  if (p && p[kind]) return p[kind];
  if (!remote) return null;
  const k = id + ':' + kind;
  if (!inflight.has(k)) inflight.set(k, (async () => {
    try {
      const got = await remote(id, kind); if (!got || !got[kind]) return null;
      const cur = (await J.getPhoto(id)) || { id };
      await J.putPhoto({ ...cur, ...got }); return got[kind];
    } catch (e) { return null; } finally { inflight.delete(k); }
  })());
  return inflight.get(k);
}

/* Object URLs for display, made once per photo */
const urls = new Map();
export async function photoUrl(id, kind) {
  const k = id + ':' + kind; if (urls.has(k)) return urls.get(k);
  const b = await photoBlob(id, kind === 'full' ? 'full' : 'thumb'); if (!b) return null;
  const u = URL.createObjectURL(b); urls.set(k, u); return u;
}
export const cachedUrl = (id, kind) => urls.get(id + ':' + kind) || null;
export function forget(id) { for (const k of ['full', 'thumb']) { const u = urls.get(id + ':' + k); if (u) { URL.revokeObjectURL(u); urls.delete(id + ':' + k); } } }

export async function askPersist() { try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {} }

/* Backup: one JSON file with entries and full-size photos as data URLs (thumbnails are rebuilt on import) */
const toDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
export async function exportJournal(entries, onStep) {
  const photos = {}; let n = 0;
  for (const e of entries) for (const pid of e.photos || []) {
    const b = await photoBlob(pid, 'full'); if (b) photos[pid] = await toDataUrl(b);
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
