/* Cloud sync (Supabase). Both phones log in to the same account set; trips and journal follow each other.
   This phone always keeps a full copy (localStorage + IndexedDB), so the app works offline and
   changes go up when the network is back. Nothing local is ever removed by an upload. */
import { J } from './journal.js';

const CFG = window.TRAVEL_CLOUD || null;
export const cloudOn = !!(CFG && CFG.url && window.supabase);
export const env = CFG ? CFG.env : 'local';
export const sb = cloudOn ? window.supabase.createClient(CFG.url, CFG.key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'travel-auth-' + env },
}) : null;

/* Invite and reset-password links arrive with #...type=invite / type=recovery: the person must pick a password */
export const needPassword = /type=(invite|recovery)/.test(location.hash);

/* ── Sync bookkeeping, kept per environment ── */
const SK = 'travel:sync:' + env;
const blank = () => ({ tc: null, jc: null, th: {}, eh: {}, up: {}, de: [], at: null, wm: 0, who: {} });
let S = (() => { try { return { ...blank(), ...(JSON.parse(localStorage.getItem(SK) || 'null') || {}) }; } catch (e) { return blank(); } })();
const saveS = () => { try { localStorage.setItem(SK, JSON.stringify(S)); } catch (e) {} };
export const lastSync = () => S.at;
export function forgetSync() { S = blank(); saveS(); }

/* Stable fingerprint of a document, independent of key order (jsonb reorders keys) */
const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
  : JSON.stringify(v === undefined ? null : v);
const hash = v => { const s = canon(v); let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + '.' + s.length; };
/* Fields that only describe this phone's copy */
export const tripDoc = t => { const c = { ...t }; delete c.newer; delete c.edited; return c; };

/* ── Auth ── */
export async function session() { if (!sb) return null; const { data } = await sb.auth.getSession(); return data.session; }
export function onAuth(fn) { if (!sb) return () => {}; const { data } = sb.auth.onAuthStateChange((ev, s) => fn(ev, s)); return () => data.subscription.unsubscribe(); }
export async function signIn(email, password) { const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password }); if (error) throw error; }
export async function signOut() { meCache = null; await sb.auth.signOut(); }
export async function setPassword(password) { const { error } = await sb.auth.updateUser({ password }); if (error) throw error; history.replaceState(null, '', location.pathname); }
export async function sendReset(email) { const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname }); if (error) throw error; }
export async function isMember() {
  const { data: u } = await sb.auth.getUser(); if (!u || !u.user) return false;
  const { data, error } = await sb.from('members').select('user_id').eq('user_id', u.user.id).maybeSingle();
  if (error) throw error; return !!data;
}

/* ── Trips ──
   pull: rows changed since the last pull. A remote trip replaces the local one unless this phone
   has an edit that hasn't gone up yet; then the local one wins and is sent up.
   push: every local trip whose fingerprint differs from what was last synced. */
export async function pullTrips(localTrips, norm) {
  let q = sb.from('trips').select('id,data,deleted,updated_at').order('updated_at', { ascending: true });
  if (S.tc) q = q.gt('updated_at', S.tc);
  const { data, error } = await q; if (error) throw error;
  const local = new Map(localTrips.map(t => [t.id, t]));
  const apply = [];
  for (const r of data) {
    S.tc = r.updated_at;
    const mine = local.get(r.id);
    const dirty = mine && S.th[r.id] && hash(tripDoc(mine)) !== S.th[r.id];
    if (dirty) continue;
    if (r.deleted) { S.th[r.id] = 'deleted'; if (mine) apply.push({ id: r.id, deleted: true }); continue; }
    const t = norm(JSON.parse(JSON.stringify(r.data)));
    S.th[r.id] = hash(tripDoc(t));
    apply.push({ id: r.id, trip: t });
  }
  saveS(); return apply;
}
export async function pushTrips(localTrips, deletedIds) {
  const rows = [];
  for (const t of localTrips) { const h = hash(tripDoc(t)); if (S.th[t.id] !== h) rows.push({ id: t.id, data: tripDoc(t), deleted: false, _h: h }); }
  for (const id of deletedIds || []) if (S.th[id] && S.th[id] !== 'deleted') rows.push({ id, deleted: true, _h: 'deleted' });
  for (const r of rows) {
    const { _h, ...row } = r;
    /* a deleted trip only gets flagged; its content stays in the cloud so it can be brought back */
    const { error } = row.deleted ? await sb.from('trips').update({ deleted: true }).eq('id', row.id) : await sb.from('trips').upsert(row);
    if (error) throw error;
    S.th[r.id] = _h; saveS();
  }
  return rows.length;
}

/* ── Journal ── */
const entryDoc = e => e;
export function markEntryDeleted(id) { if (!S.de.includes(id)) S.de.push(id); delete S.eh[id]; saveS(); }
/* Make every entry on this phone count as not yet uploaded (used by "upload this phone's journal") */
export function reuploadAll() { S.eh = {}; S.up = {}; saveS(); }

export async function pullJournal() {
  if (!S.wm) {   // first time: learn who wrote the entries that are already in the cloud
    const { data: all, error: e0 } = await sb.from('journal_entries').select('id,created_by,updated_by');
    if (e0) throw e0;
    for (const r of all) S.who[r.id] = { by: r.created_by, ed: r.updated_by };
    S.wm = 1;
  }
  let q = sb.from('journal_entries').select('id,data,deleted,updated_at,created_by,updated_by').order('updated_at', { ascending: true });
  if (S.jc) q = q.gt('updated_at', S.jc);
  const { data, error } = await q; if (error) throw error;
  let changed = 0;
  for (const r of data) {
    S.jc = r.updated_at;
    if (r.created_by || r.updated_by) { S.who[r.id] = { by: r.created_by, ed: r.updated_by }; changed++; }
    const mine = await J.get(r.id);
    if (mine && S.eh[r.id] && hash(entryDoc(mine)) !== S.eh[r.id]) continue;   // local edit not sent yet
    if (r.deleted) {
      S.eh[r.id] = 'deleted';
      if (mine) { await J.del(r.id); for (const p of mine.photos || []) await J.delPhoto(p).catch(() => {}); changed++; }
      continue;
    }
    if (mine && !S.eh[r.id] && hash(entryDoc(mine)) !== hash(r.data)) continue; // this phone's copy predates sync: it goes up instead
    await J.put(r.data); S.eh[r.id] = hash(r.data); changed++;
  }
  saveS(); return changed;
}

async function uploadPhoto(id) {
  if (S.up[id]) return true;
  const p = await J.getPhoto(id);
  if (!p || !p.full) {                       // not on this phone: fine if the server already has it
    const { data } = await sb.from('photos').select('id').eq('id', id).maybeSingle();
    if (data) { S.up[id] = 1; return true; }
    return false;
  }
  const { data: have } = await sb.from('photos').select('id').eq('id', id).maybeSingle();
  if (!have) {
    const bucket = sb.storage.from('photos');
    for (const k of ['full', 'thumb']) {
      if (!p[k]) continue;
      const { error } = await bucket.upload(`${id}/${k}.jpg`, p[k], { upsert: true, contentType: 'image/jpeg' });
      if (error) throw error;
    }
    const { error } = await sb.from('photos').upsert({ id, w: p.w || null, h: p.h || null, taken: p.taken || null });
    if (error) throw error;
  }
  S.up[id] = 1; saveS(); return true;
}

export async function pushJournal(onStep) {
  const all = await J.all();
  const todo = all.filter(e => S.eh[e.id] !== hash(entryDoc(e)));
  let n = 0;
  for (const e of todo) {
    for (const pid of e.photos || []) await uploadPhoto(pid);
    const { error } = await sb.from('journal_entries').upsert({ id: e.id, trip_id: e.tripId || null, data: entryDoc(e), deleted: false });
    if (error) throw error;
    const me = await myId();
    S.who[e.id] = { by: (S.who[e.id] && S.who[e.id].by) || me, ed: me };
    S.eh[e.id] = hash(entryDoc(e)); saveS();
    if (onStep) onStep(++n, todo.length);
  }
  for (const id of [...S.de]) {
    const { error } = await sb.from('journal_entries').update({ deleted: true }).eq('id', id);   // content and photos stay in the cloud
    if (error) throw error;
    S.de = S.de.filter(x => x !== id); S.eh[id] = 'deleted'; saveS();
  }
  return todo.length;
}

/* Photos that live only in the cloud are fetched the first time they're shown, then kept on this phone */
export async function fetchPhoto(id, kind) {
  if (!sb) return null;
  const { data, error } = await sb.storage.from('photos').download(`${id}/${kind}.jpg`);
  if (error || !data) return null;
  const out = { [kind]: data };
  const { data: meta } = await sb.from('photos').select('w,h,taken').eq('id', id).maybeSingle();
  if (meta) Object.assign(out, meta);
  S.up[id] = 1; saveS();
  return out;
}

/* Live: tell the app when the other phone changes something */
export function listen(fn) {
  if (!sb) return () => {};
  const ch = sb.channel('travel-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, () => fn('trips'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'journal_entries' }, () => fn('journal'))
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
export function stamp() { S.at = new Date().toISOString(); saveS(); }

/* ── People: display name, avatar and colour for each member ── */
let meCache = null;
export async function myId() { if (meCache) return meCache; const s = await session(); meCache = s && s.user ? s.user.id : null; return meCache; }
const MK = 'travel:members:' + env;
export function cachedMembers() { try { return JSON.parse(localStorage.getItem(MK) || '{}') || {}; } catch (e) { return {}; } }
export async function getMembers() {
  const { data, error } = await sb.from('members').select('user_id,name,avatar,color'); if (error) throw error;
  const map = {}; for (const m of data) map[m.user_id] = { id: m.user_id, name: m.name, avatar: m.avatar, color: m.color };
  try { localStorage.setItem(MK, JSON.stringify(map)); } catch (e) {}
  return map;
}
export async function saveProfile(p) {
  const id = await myId(); const { error } = await sb.from('members').update(p).eq('user_id', id); if (error) throw error;
}
/* A new account starts with the part of its email before @ as its name */
export async function ensureName(map) {
  const s = await session(); if (!s || !s.user) return false;
  const m = map[s.user.id]; if (!m || m.name) return false;
  await saveProfile({ name: (s.user.email || '').split('@')[0].slice(0, 40) }); return true;
}
export const whoWrote = id => S.who[id] || null;
export async function getActivity(limit = 100) {
  const { data, error } = await sb.from('activity').select('id,at,user_id,trip_id,kind,summary').order('at', { ascending: false }).limit(limit);
  if (error) throw error; return data;
}
