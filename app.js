import { html, render, useState, useEffect, useRef, useMemo, useContext, createContext } from './vendor/preact-htm.js';
import { startFx, FX } from './fx.js';
import { J, jid, makePhoto, exifDate, photoUrl, cachedUrl, forget, askPersist, exportJournal, importJournal, setRemote } from './journal.js';
import * as C from './cloud.js';

/* ── Constants ── */
/* A test environment keeps its own copy on the phone so it never touches the real one */
const KEY = C.env === 'local' || C.env === 'prod' ? 'travel:v1' : `travel:${C.env}:v1`, PREF = 'travel:prefs';
const MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const WD = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
const WDZ = ['日','一','二','三','四','五','六'];
const TYPES = { spot:['景點','pin'], temple:['寺廟','temple'], shrine:['神社','torii'], nature:['自然・賞景','leaf'], night:['夜景・點燈','moon'],
  food:['吃飯','bowl'], shop:['購物','bag'], stay:['住宿','bed'], walk:['步行・出發','walk'], train:['電車','train'], bus:['巴士','bus'], flight:['飛機','plane'] };
const HL = new Set(['spot','temple','shrine','nature','night']);
const TAGS = { price:['價錢','ticket'], photo:['拍照','cam'], time:['時間','clock'], book:['需預約','bookmark'], ok:['已完成','check'], warn:['提醒','alert'], game:['遊戲','star'] };
const LEGK = { jr:'鐵路（藍）', kh:'鐵路（綠）', ei:'鐵路（橘）', sw:'地鐵', bs:'巴士', wk:'步行', ot:'其他' };
const MODES = { transit:'大眾運輸', walking:'步行', driving:'開車' };
const WX = { sun:'晴', sunc:'晴時多雲', cloud:'多雲', cloudrain:'多雲時雨', rain:'雨', snow:'雪' };
const TONES = ['mist','sand','sea','forest','dusk','momiji','ink'];
const ACCENTS = ['#A3473F','#C47A3A','#B08A3E','#5F7A55','#3F7A80','#4A6596','#6B5B8E','#3D3D3D'];

/* ── Dates (local, never UTC) ── */
const pd = s => { const [y,m,d] = (s||'').split('-').map(Number); return new Date(y, (m||1)-1, d||1); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate()+n); return iso(d); };
const diffDays = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
const today = () => iso(new Date());
const fmtDot = s => s ? s.slice(5).replace('-', '.') : '';
const clone = o => JSON.parse(JSON.stringify(o));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ── Storage ── */
const store = {
  load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } },
  save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch (e) { return false; } },
  prefs() { try { return JSON.parse(localStorage.getItem(PREF) || '{}') || {}; } catch (e) { return {}; } },
  setPrefs(p) { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch (e) {} },
};
function normTrip(t) {
  t.days = (t.days || []).map(d => ({ title:'', summary:'', weather:null, photo:null, ...d, stops: d.stops || [], notes: d.notes || [] }));
  t.days.sort((a, b) => a.date.localeCompare(b.date));
  if (t.days.length) { t.start = t.days[0].date; t.end = t.days[t.days.length-1].date; }
  t.checklist = t.checklist || []; t.sections = t.sections || []; t.budget = t.budget || [];
  t.cover = t.cover || { image:null, tone:'mist' }; t.accent = t.accent || '#3D3D3D'; if (!FX[t.fx]) t.fx = 'none';
  return t;
}
const sortStops = stops => stops.map((s, i) => [s, i]).sort((a, b) => ((a[0].time||'99') .localeCompare(b[0].time||'99')) || a[1]-b[1]).map(x => x[0]);

/* ── Routing: plain #names only ── */
function parseHash() {
  const h = decodeURIComponent(location.hash.slice(1)); let m;
  if ((m = h.match(/^d-(.+)--(\d+)$/))) return { v:'day', id:m[1], n:+m[2] };
  if ((m = h.match(/^t-(.+)$/))) return { v:'trip', id:m[1] };
  return { v:'home' };
}
const go = h => { if (('#' + h) === location.hash || (!h && !location.hash)) return; location.hash = h; };
const tripHash = id => 't-' + id;
const dayHash = (id, n) => `d-${id}--${n}`;

/* ── Helpers ── */
/* When a newer built-in version replaces a saved trip, keep what belongs to this phone:
   cover, colour, falling effect, day photos, ticks, checklist items you added, extra costs */
function carryLocal(fresh, old) {
  if (!old) return fresh;
  if (old.cover) fresh.cover = old.cover;
  if (old.accent) fresh.accent = old.accent;
  if (old.fx !== undefined) fresh.fx = old.fx;
  if ((old.budget || []).length) fresh.budget = old.budget;
  const photos = new Map((old.days || []).filter(d => d.photo).map(d => [d.date, d.photo]));
  (fresh.days || []).forEach(d => { if (!d.photo && photos.has(d.date)) d.photo = photos.get(d.date); });
  const done = new Map((old.checklist || []).map(c => [c.id, c.done]));
  const ids = new Set((fresh.checklist || []).map(c => c.id));
  fresh.checklist = (fresh.checklist || []).map(c => done.has(c.id) ? { ...c, done: done.get(c.id) } : c)
    .concat((old.checklist || []).filter(c => !ids.has(c.id) && !/^[cr]\d+$/.test(c.id)));
  delete fresh.newer; delete fresh.edited;
  return fresh;
}
function Fx({ kind, mode }) {
  const r = useRef(null);
  useEffect(() => startFx(r.current, kind, { mode }), [kind, mode]);
  if (!kind || kind === 'none') return null;
  return html`<canvas ref=${r} class=${'fx fx-' + mode} aria-hidden="true"></canvas>`;
}
function budgetIcon(l) {
  l = l || '';
  if (/合計|總|全部/.test(l)) return 'wallet';
  if (/門票|票|入場|門/.test(l)) return 'ticket';
  if (/交通|車|機|船/.test(l)) return 'train';
  if (/住|宿|飯店|旅館/.test(l)) return 'bed';
  if (/餐|食|吃/.test(l)) return 'bowl';
  if (/購|買|禮/.test(l)) return 'bag';
  return 'coin';
}
const yen = v => { let n = 0; String(v || '').replace(/[¥￥]\s?([\d,]+)/g, (_, x) => { n += +x.replace(/,/g, ''); }); return n; };
const fmtYen = n => '¥' + Math.round(n).toLocaleString('en-US');
function dayCost(d) { let fee = 0, move = 0; d.stops.forEach(s => { if (s.backup) return; fee += +s.fee || 0; (s.legs || []).forEach(l => { move += yen(l.time); }); }); return { fee, move }; }
function tripCost(t) {
  let fee = 0, move = 0; t.days.forEach(d => { const c = dayCost(d); fee += c.fee; move += c.move; });
  const extra = (t.budget || []).filter(b => b.label || b.value).map(b => ({ ...b, n: yen(b.value) }));
  return { fee, move, extra, total: fee + move + extra.reduce((a, b) => a + b.n, 0) };
}
const searchUrl = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const Ctx = createContext(null);
const useApp = () => useContext(Ctx);
const Icon = ({ n, cls }) => html`<svg class=${'i' + (cls ? ' ' + cls : '')} aria-hidden="true"><use href=${'#i-' + n}/></svg>`;
const Cover = ({ c, cls }) => c && c.image
  ? html`<div class=${'cov ' + (cls||'')} style=${{ backgroundImage:`url("${c.image}")`, backgroundPosition: c.pos || '50% 50%' }}></div>`
  : html`<div class=${'cov tone tone-' + ((c && c.tone) || 'mist') + ' ' + (cls||'')}></div>`;
function mapUrl(m, trip) {
  const res = v => v === '飯店' ? (trip.stayAddress || trip.stay || '') : v;
  const p = new URLSearchParams({ api:'1' });
  if (m.from) p.set('origin', res(m.from));
  p.set('destination', res(m.to)); p.set('travelmode', m.mode || 'transit');
  if (m.via) p.set('waypoints', m.via);
  return 'https://www.google.com/maps/dir/?' + p.toString();
}
async function fileToImage(file, max = 1400, q = .8) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width*s); c.height = Math.round(img.height*s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  } finally { URL.revokeObjectURL(url); }
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) {
    try { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch (e2) { return false; }
  }
}
function download(name, text) {
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type:'application/json' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); } catch (e) {}
}
function tripStatus(trips) {
  const td = today();
  for (const t of trips) if (t.start <= td && td <= t.end) { const n = diffDays(t.start, td) + 1; return { t, n, text:`旅程第 ${n} 天`, wx: (t.days[n-1] || {}).weather }; }
  const up = trips.filter(t => t.start > td).sort((a, b) => a.start.localeCompare(b.start))[0];
  if (up) return { t: up, text: `${diffDays(td, up.start)} 天後出發` };
  return null;
}
function searchAll(trips, q) {
  q = q.trim().toLowerCase(); if (!q) return null;
  const has = s => (s || '').toLowerCase().includes(q);
  const tr = [], st = [];
  trips.forEach(t => {
    if (has(t.title) || has(t.place) || has(t.subtitle)) tr.push(t);
    t.days.forEach((d, i) => {
      if (has(d.title) || has(d.summary)) st.push({ t, i, d });
      d.stops.forEach((s, j) => { if (has(s.title) || has(s.sub) || has(s.desc) || (s.eats||[]).some(e => has(e.name) || has(e.text)) || (s.tags||[]).some(g => has(g.t))) st.push({ t, i, d, s, j }); });
    });
  });
  return { tr, st };
}
let pendingOpen = null;

/* ── App ── */
function App() {
  const [data, setData] = useState(null);
  const [route, setRoute] = useState(parseHash());
  const [edit, setEdit] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [toast, setToast] = useState('');
  const [prefs, setPrefs] = useState(store.prefs());
  const [journal, setJournal] = useState([]);
  const [viewer, setViewer] = useState(null);
  /* off: no cloud configured (old local-only mode) · loading · out: login · guest: logged in but not on the members list · setpw · in */
  const [auth, setAuth] = useState(C.cloudOn ? 'loading' : 'off');
  const [sync, setSync] = useState({ busy:false, err:'', at:C.lastSync() });
  const authRef = useRef(auth); authRef.current = auth;
  const [people, setPeople] = useState(() => C.cloudOn ? C.cachedMembers() : {});
  const [me, setMe] = useState(null);
  const [whoVer, setWhoVer] = useState(0);
  const refreshPeople = async () => { try { let pm = await C.getMembers(); if (await C.ensureName(pm)) pm = await C.getMembers(); setPeople(pm); } catch (e) {} };
  useEffect(() => { J.all().then(es => setJournal(es || [])).catch(() => {}); }, []);
  const reloadJournal = () => J.all().then(es => setJournal(es || [])).catch(() => {});
  const saveEntry = async e => { await J.put(e); setJournal(js => [...js.filter(x => x.id !== e.id), e]); askPersist(); soon(); };
  const delEntry = async e => { await J.del(e.id); for (const p of e.photos || []) { await J.delPhoto(p); forget(p); } setJournal(js => js.filter(x => x.id !== e.id)); if (C.cloudOn) C.markEntryDeleted(e.id); soon(); };
  const seed = useRef(null), tt = useRef(0);

  const [dir, setDir] = useState('fade');
  const prevR = useRef(route), prevH = useRef(location.hash), scrolls = useRef({});
  useEffect(() => {
    const depth = r => r.v === 'home' ? 0 : r.v === 'trip' ? 1 : 2;
    const f = () => {
      const nr = parseHash(), pr = prevR.current;
      scrolls.current[prevH.current] = window.scrollY;
      let k = depth(nr) - depth(pr); if (!k && nr.v === 'day' && pr.v === 'day') k = nr.n - pr.n;
      setDir(k > 0 ? 'fwd' : k < 0 ? 'back' : 'fade');
      prevR.current = nr; prevH.current = location.hash; setRoute(nr);
      const y = k < 0 ? scrolls.current[location.hash] || 0 : 0;
      requestAnimationFrame(() => window.scrollTo(0, y));
    };
    addEventListener('hashchange', f); return () => removeEventListener('hashchange', f);
  }, []);
  useEffect(() => {
    const local = store.load();
    if (C.cloudOn) { const d = local && Array.isArray(local.trips) ? local : { version:1, trips:[] }; d.trips.forEach(normTrip); setData(d); return; }
    fetch('data/trips.json?t=' + Date.now(), { cache:'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null).then(s => {
      seed.current = s;
      let d = local && Array.isArray(local.trips) ? local : null; const updatedNames = [];
      if (!d) d = s ? clone(s) : { version:1, trips:[] };
      else if (s) { const del = new Set(d.deleted || []), have = new Set(d.trips.map(t => t.id)); s.trips.forEach(t => { if (!have.has(t.id) && !del.has(t.id)) d.trips.push(clone(t)); });
        d.trips = d.trips.map(t => { const st = s.trips.find(x => x.id === t.id); if (!st) return t;
          if (t.fx === undefined && st.fx) t.fx = st.fx;
          if ((st.rev || 1) <= (t.rev || 1)) return t;
          if (t.edited) { t.newer = st.rev || 1; return t; }
          updatedNames.push(st.title); return carryLocal(clone(st), t); }); }
      d.trips.forEach(normTrip); setData(d);
      const pending = d.trips.filter(t => t.newer).map(t => t.id);
      setTimeout(() => {
        if (pending.length) open('newer', { ids: pending });
        else if (updatedNames.length) flash('行程已更新：' + updatedNames.join('、'));
      }, Math.max(400, 2900 - performance.now()));
    });
  }, []);
  useEffect(() => { if (!data) return; const t = setTimeout(() => { if (!store.save(data)) flash('儲存空間不足，照片請換小一點或少放幾張'); }, 250); return () => clearTimeout(t); }, [data]);
  useEffect(() => { const r = document.documentElement; if (prefs.theme === 'dark' || prefs.theme === 'light') r.setAttribute('data-theme', prefs.theme); else r.removeAttribute('data-theme'); store.setPrefs(prefs); }, [prefs]);
  useEffect(() => { if (route.v === 'home') setEdit(false); }, [route.v]);
  useEffect(() => { document.body.style.overflow = sheet || viewer ? 'hidden' : ''; }, [sheet, viewer]);

  function flash(msg) { setToast(msg); clearTimeout(tt.current); tt.current = setTimeout(() => setToast(''), 2600); }
  const commit = fn => setData(d => { const n = clone(d); fn(n); n.trips.forEach(normTrip); return n; });
  const updTrip = (id, fn, soft) => commit(d => { const t = d.trips.find(x => x.id === id); if (t) { fn(t); t.updated = new Date().toISOString(); if (!soft) t.edited = true; } });

  /* ── Cloud sync: pull what the other phone changed, then push what this phone changed ── */
  const dataRef = useRef(data); dataRef.current = data;
  const busy = useRef(false), again = useRef(false), timer = useRef(0), fromSync = useRef(false);
  async function runSync() {
    if (!C.cloudOn || authRef.current !== 'in' || !dataRef.current) return;
    if (busy.current) { again.current = true; return; }
    busy.current = true; setSync(x => ({ ...x, busy:true }));
    try {
      const apply = await C.pullTrips(dataRef.current.trips, normTrip);
      let cur = dataRef.current;
      if (apply.length) {
        cur = clone(cur);
        for (const a of apply) { const k = cur.trips.findIndex(t => t.id === a.id);
          if (a.deleted) { if (k >= 0) cur.trips.splice(k, 1); cur.deleted = [...new Set([...(cur.deleted || []), a.id])]; }
          else if (k >= 0) cur.trips[k] = a.trip; else cur.trips.push(a.trip); }
        fromSync.current = true; dataRef.current = cur; setData(cur);
      }
      await C.pushTrips(cur.trips, cur.deleted);
      if (await C.pullJournal()) await reloadJournal();
      await C.pushJournal();
      setWhoVer(v => v + 1);
      await refreshPeople();
      C.stamp(); setSync({ busy:false, err:'', at:C.lastSync() });
    } catch (e) {
      setSync(x => ({ ...x, busy:false, err: navigator.onLine === false ? '離線中，連上網路會自動同步' : '同步失敗，稍後會再試' + (e && e.message ? '（' + e.message + '）' : '') }));
    } finally { busy.current = false; if (again.current) { again.current = false; soon(300); } }
  }
  function soon(ms = 1200) { if (!C.cloudOn) return; clearTimeout(timer.current); timer.current = setTimeout(runSync, ms); }
  useEffect(() => { if (!data) return; if (fromSync.current) { fromSync.current = false; return; } soon(); }, [data]);
  useEffect(() => { if (auth === 'in' && data) runSync(); }, [auth, !!data]);
  useEffect(() => {
    if (!C.cloudOn) return;
    setRemote(C.fetchPhoto);
    const check = async s => {
      if (!s) return setAuth('out');
      setMe(s.user ? s.user.id : null);
      if (C.needPassword) return setAuth('setpw');
      try { setAuth((await C.isMember()) ? 'in' : 'guest'); } catch (e) { setAuth('in'); }   // offline: trust the saved login
    };
    C.session().then(check, () => setAuth('out'));
    const off = C.onAuth((ev, s) => {
      if (ev === 'PASSWORD_RECOVERY') return setAuth('setpw');
      if (ev === 'SIGNED_OUT') return setAuth('out');
      if (ev === 'SIGNED_IN' && authRef.current !== 'setpw' && authRef.current !== 'in') check(s);
    });
    const stopLive = C.listen(() => soon(400));
    const wake = () => { if (document.visibilityState === 'visible') soon(200); };
    addEventListener('online', wake); document.addEventListener('visibilitychange', wake);
    const iv = setInterval(() => { if (document.visibilityState === 'visible') runSync(); }, 60000);
    return () => { off(); stopLive(); removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); clearInterval(iv); };
  }, []);
  const sheetRef = useRef(null); const [closing, setClosing] = useState(false);
  const show = sh => { sheetRef.current = sh; setClosing(false); setSheet(sh); };
  const open = (kind, props = {}) => show({ kind, props });
  const close = () => { const cur = sheetRef.current; if (!cur) return; setClosing(true);
    setTimeout(() => { if (sheetRef.current === cur) { sheetRef.current = null; setSheet(null); setClosing(false); } }, 200); };
  const confirm = (msg, ok = '確定') => new Promise(res => show({ kind:'confirm', props:{ msg, ok, res } }));

  useEffect(() => { if (!data || auth === 'loading') return; const sp = document.getElementById('splash'); if (!sp) return;
    const wait = Math.max(0, 2700 - performance.now());
    const t = setTimeout(() => { sp.classList.add('out'); setTimeout(() => sp.remove(), 700); }, wait); return () => clearTimeout(t); }, [!!data, auth === 'loading']);
  if (!data) return null;
  const api = { data, commit, updTrip, edit, setEdit, open, close, flash, confirm, prefs, setPrefs, seed, journal, saveEntry, delEntry, reloadJournal, setViewer, auth, setAuth, sync, runSync, people, me, whoVer, refreshPeople };
  if (auth === 'loading') return null;
  if (auth === 'out' || auth === 'guest' || auth === 'setpw') return html`<${Ctx.Provider} value=${api}><${Login} mode=${auth}/>${toast && html`<div class="toast" role="status">${toast}</div>`}<//>`;
  const S = sheet && SHEETS[sheet.kind];
  return html`<${Ctx.Provider} value=${api}>
    <div class=${'page ' + dir} key=${location.hash || '#home'}>
      ${route.v === 'home' && html`<${Home}/>`}
      ${route.v === 'trip' && html`<${Trip} id=${route.id}/>`}
      ${route.v === 'day' && html`<${Day} id=${route.id} n=${route.n}/>`}
    </div>
    ${S && html`<div class=${closing ? 'shwrap out' : 'shwrap'} key=${'sh-' + (prefs.theme || 'auto')}><${S} ...${sheet.props}/></div>`}
    ${viewer && html`<${Viewer} ...${viewer} onClose=${() => setViewer(null)}/>`}
    ${toast && html`<div class="toast" role="status">${toast}</div>`}
  <//>`;
}

/* ── Home ── */
const CATS = { all:['全部旅程','list'], sight:['景點','pin'], food:['吃飯','bowl'], shop:['購物','bag'], move:['交通','train'], stay:['住宿','bed'] };
const catOf = s => ['spot','temple','shrine','nature','night'].includes(s.type) ? 'sight' : s.type === 'food' ? 'food' : s.type === 'shop' ? 'shop' : s.type === 'stay' ? 'stay' : 'move';
const inCat = (s, c) => c === 'food' ? (s.type === 'food' || (s.eats || []).length > 0) : catOf(s) === c;
function TripCard({ t }) {
  const s = pd(t.start);
  return html`<a class="tcard" href=${'#' + tripHash(t.id)}>
    <${Cover} c=${t.cover}/>
    <div class="dt">${s.getDate()}<small>${MON[s.getMonth()]}</small></div>
    <div class="nd">${t.days.length} DAYS</div>
    <div class="ft"><b>${t.title}</b><span>${t.place ? t.place + '・' : ''}${fmtDot(t.start)} - ${fmtDot(t.end)}</span></div>
  </a>`;
}
function Home() {
  const { data, open, commit, setEdit } = useApp();
  const [q, setQ] = useState(''); const [searching, setSearching] = useState(false); const [cat, setCat] = useState('all');
  const td = today();
  const upcoming = data.trips.filter(t => t.end >= td).sort((a, b) => a.start.localeCompare(b.start));
  const past = data.trips.filter(t => t.end < td).sort((a, b) => b.start.localeCompare(a.start));
  const years = [...new Set(past.map(t => t.start.slice(0, 4)))];
  const st = tripStatus(data.trips);
  const hits = useMemo(() => {
    if (!searching) return null;
    const r = searchAll(data.trips, q) || { tr: [...upcoming, ...past], st: [] };
    if (!q.trim() && cat !== 'all') data.trips.forEach(t => t.days.forEach((d, i) => d.stops.forEach((s, j) => { if (inCat(s, cat)) r.st.push({ t, i, d, s, j }); })));
    if (cat !== 'all') { r.tr = []; r.st = r.st.filter(h => h.s && inCat(h.s, cat)); }
    return r;
  }, [q, cat, searching, data]);
  function newTrip() {
    const s = today();
    open('cover', { draft: { id:'t' + uid(), title:'', place:'', subtitle:'', start:s, end:addDays(s, 2), stay:'', stayAddress:'', accent:'#3F7A80', fx:'none', cover:{ image:null, tone:'sea' }, budget:[], edited:true,
      days:[0,1,2].map(i => ({ date:addDays(s, i), title:'', summary:'', weather:null, photo:null, stops:[], notes:[] })), checklist:[], sections:[] } });
  }
  const openHit = h => { pendingOpen = h.s ? { id:h.t.id, n:h.i+1, j:h.j } : null; go(dayHash(h.t.id, h.i+1)); };
  const statusText = st && (st.n ? `旅程第 ${st.n} 天` : (() => { const k = diffDays(td, st.t.start); return k === 0 ? '今天出發' : k === 1 ? '明天出發' : `${k} 天後出發`; })());
  return html`
    <header class="bar">
      <button class="ib" aria-label="設定" onClick=${() => open('settings')}><${Icon} n="menu"/></button>
      <h1 class="brand">旅程手帖</h1>
      <div class="r"><button class="ib" aria-label=${searching ? '關閉搜尋' : '搜尋'} onClick=${() => { setSearching(!searching); setQ(''); setCat('all'); }}><${Icon} n=${searching ? 'close' : 'search'}/></button></div>
    </header>
    <main class="wrap home">
      ${searching ? html`
        <div class="search"><${Icon} n="search"/><input autoFocus type="search" placeholder="搜尋旅程、地點、餐廳…" value=${q} onInput=${e => setQ(e.target.value)} aria-label="搜尋"/></div>
        <div class="chips" role="tablist">${Object.entries(CATS).map(([k, [l, ic]]) => html`<button role="tab" aria-selected=${cat === k} onClick=${() => setCat(k)}><${Icon} n=${ic}/>${l}</button>`)}</div>
        <div class="results">
          ${!hits.tr.length && !hits.st.length && html`<p class="empty">${q ? `找不到「${q}」` : '沒有符合的地點'}</p>`}
          ${hits.tr.length > 0 && html`<h3>旅程</h3>${hits.tr.map(t => html`<a class="res" href=${'#' + tripHash(t.id)}><span class="rt">${pd(t.start).getDate()}<small>${MON[pd(t.start).getMonth()]}</small></span><div><b>${t.title}</b><span>${t.place ? t.place + '・' : ''}${fmtDot(t.start)} - ${fmtDot(t.end)}</span></div></a>`)}`}
          ${hits.st.length > 0 && html`<h3>${cat === 'all' ? '行程' : CATS[cat][0]}・${hits.st.length}</h3>${hits.st.slice(0, 80).map(h => html`<button class="res" onClick=${() => openHit(h)}><span class="rt">${h.s ? h.s.time || '—' : pd(h.d.date).getDate()}<small>${h.s ? fmtDot(h.d.date) : MON[pd(h.d.date).getMonth()]}</small></span><div><b>${h.s ? h.s.title : h.d.title}</b><span>${h.t.title}・第 ${h.i+1} 天${h.s && h.d.title ? '・' + h.d.title : ''}</span></div></button>`)}`}
        </div>`
      : html`
        ${data.trips.some(t => t.newer) && html`<button class="status upd" onClick=${() => open('newer', { ids: data.trips.filter(t => t.newer).map(t => t.id) })}>
          <${Icon} n="load"/><div><b>行程有更新</b><span>點這裡更新，封面和日記都會保留</span></div><${Icon} n="next" cls="go"/></button>`}
        ${st && html`<a class="status" href=${'#' + (st.n ? dayHash(st.t.id, st.n) : tripHash(st.t.id))}>
          <${Icon} n=${st.wx ? st.wx.icon : 'plane'}/><div><b>${statusText}</b><span>${st.t.title}</span></div><${Icon} n="next" cls="go"/></a>`}
        ${upcoming.length > 0 && html`<h2 class="gh">即將出發</h2>${upcoming.map(t => html`<${TripCard} t=${t}/>`)}`}
        ${years.map(y => html`<h2 class="gh">${y}</h2>${past.filter(t => t.start.startsWith(y)).map(t => html`<${TripCard} t=${t}/>`)}`)}
        ${!data.trips.length && html`<button class="tnew" onClick=${newTrip}><${Icon} n="plus"/>新增第一趟旅程</button>`}`}
    </main>
    ${!searching && html`<div class="fabs"><button class="fab" aria-label="新增旅程" onClick=${newTrip}><${Icon} n="plus"/></button></div>`}`;
}

/* ── Trip ── */
function Trip({ id }) {
  const { data, edit, setEdit, open, updTrip, journal } = useApp();
  const t = data.trips.find(x => x.id === id);
  const tripEnts = journal.filter(e => e.tripId === id).sort(byTime);
  const cost = t ? tripCost(t) : null;
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem('tab:' + id) || 'plan'; } catch (e) { return 'plan'; } });
  useEffect(() => { try { sessionStorage.setItem('tab:' + id, tab); } catch (e) {} }, [tab]);
  if (!t) return html`<${NotFound}/>`;
  const s = pd(t.start), td = today();
  const done = t.checklist.filter(c => c.done).length;
  const jump = () => { setTab('plan'); setTimeout(() => { const i = t.days.findIndex(d => d.date === td); const el = document.getElementById('dc' + (i >= 0 ? i+1 : 1)); if (el) el.scrollIntoView({ behavior:'smooth', block:'start' }); }, 30); };
  const addDay = () => updTrip(id, x => x.days.push({ date: x.days.length ? addDays(x.days[x.days.length-1].date, 1) : today(), title:'', summary:'', weather:null, photo:null, stops:[], notes:[] }));
  return html`<div class="th" style=${{ '--accent': t.accent }}>
    <${Fx} kind=${t.fx} mode="bg"/>
    <header class="bar">
      <button class="ib" aria-label="回首頁" onClick=${() => go('')}><${Icon} n="back"/></button>
      <div class="mid">${MON[s.getMonth()]} / ${s.getFullYear()}</div>
      <div class="r"><button class="ib" aria-label="旅程選單" onClick=${() => open('tripmenu', { id })}><${Icon} n="more"/></button></div>
    </header>
    <main class="wrap">
      ${edit && html`<div class="editbar"><${Icon} n="pencil"/>編輯模式：點封面、清單或筆記旁的「編輯」修改，按右下角 ✓ 完成</div>`}
      ${t.newer && html`<${NewerBar} t=${t}/>`}
      <section class="hero">
        <${Cover} c=${t.cover}/>
        <${Fx} kind=${t.fx} mode="hero"/>
        ${edit && html`<button class="sedit editcov" onClick=${() => open('cover', { id })}><${Icon} n="image"/>編輯封面</button>`}
        <h2>${t.title}</h2>
        ${t.subtitle && html`<p>${t.subtitle}</p>`}
        <div class="meta">
          <span><${Icon} n="cal"/>${t.start.replace(/-/g, '.')} - ${fmtDot(t.end)}・${t.days.length} 天</span>
          ${t.stay && html`<span><${Icon} n="bed"/>${t.stay}</span>`}
        </div>
      </section>
      ${tab === 'plan' && cost.total > 0 && html`<div class="budget">
        ${cost.fee > 0 && html`<div><${Icon} n="ticket"/><b>${fmtYen(cost.fee)}</b><span>門票</span></div>`}
        ${cost.move > 0 && html`<div><${Icon} n="train"/><b>≈${fmtYen(cost.move)}</b><span>交通</span></div>`}
        ${cost.extra.map(b => html`<div><${Icon} n=${budgetIcon(b.label)}/><b>${b.value}</b><span>${b.label}</span></div>`)}
        <div><${Icon} n="wallet"/><b>≈${fmtYen(cost.total)}</b><span>合計・每人・不含餐飲</span></div>
      </div>`}
      <div class="seg" role="tablist">
        <button role="tab" aria-selected=${tab === 'plan'} onClick=${() => setTab('plan')}><${Icon} n="cal"/>行程</button>
        <button role="tab" aria-selected=${tab === 'journal'} onClick=${() => setTab('journal')}><${Icon} n="cam"/>日記</button>
        <button role="tab" aria-selected=${tab === 'check'} onClick=${() => setTab('check')}><${Icon} n="list"/>清單 ${t.checklist.length > 0 && html`<small>${done}/${t.checklist.length}</small>`}</button>
        <button role="tab" aria-selected=${tab === 'notes'} onClick=${() => setTab('notes')}><${Icon} n="note"/>筆記</button>
      </div>
      <div class="tabpane" key=${tab}>
      ${tab === 'plan' && html`<div>
        ${t.days.map((d, i) => html`<${DayCard} t=${t} d=${d} i=${i}/>`)}
        ${edit && html`<button class="addday" onClick=${addDay}><${Icon} n="plus"/>新增一天</button>`}
        ${!t.days.length && html`<p class="empty">還沒有任何一天，按右下角 ✎ 開始編輯</p>`}
      </div>`}
      ${tab === 'journal' && html`<${JournalTab} t=${t} ents=${tripEnts}/>`}
      ${tab === 'check' && html`<${Checklist} t=${t}/>`}
      ${tab === 'notes' && html`<${Notes} t=${t}/>`}
      </div>
    </main>
    <div class="fabs">
      <button class=${'fab' + (edit ? ' on' : '')} aria-label=${edit ? '完成編輯' : '編輯'} aria-pressed=${edit} onClick=${() => setEdit(!edit)}><${Icon} n=${edit ? 'check' : 'pencil'}/></button>
      <button class="fab" aria-label="跳到今天" onClick=${jump}><${Icon} n="cal"/></button>
    </div>
  </div>`;
}
function DayCard({ t, d, i }) {
  const dt = pd(d.date), we = dt.getDay() === 0 || dt.getDay() === 6;
  const times = d.stops.map(s => s.time).filter(Boolean);
  return html`<a class="dcard" id=${'dc' + (i+1)} href=${'#' + dayHash(t.id, i+1)}>
    <div class=${'dcol' + (we ? ' we' : '')}><b>${dt.getDate()}</b><span>${WD[dt.getDay()]}</span>${d.date === today() && html`<span class="tdy">TODAY</span>`}${d.weather && html`<${Icon} n=${d.weather.icon}/>`}</div>
    ${d.photo
      ? html`<div class="dphoto" style=${{ backgroundImage:`url("${d.photo}")` }}><b>${d.title}</b></div>`
      : html`<div class="dtext"><b>${d.title || '第 ' + (i+1) + ' 天'}</b>${d.summary && html`<p>${d.summary}</p>`}<small>${times.length ? `${times[0]} - ${times[times.length-1]}・${d.stops.length} 個地點` : '還沒有安排'}</small></div>`}
  </a>`;
}

/* ── Day ── */
function Day({ id, n }) {
  const { data, edit, setEdit, open, journal, updTrip } = useApp();
  const t = data.trips.find(x => x.id === id);
  const [opened, setOpened] = useState(() => new Set());
  const [dtab, setDtab] = useState('plan');
  useEffect(() => {
    if (pendingOpen && pendingOpen.id === id && pendingOpen.n === n) {
      const j = pendingOpen.j; pendingOpen = null; setOpened(new Set([j]));
      setTimeout(() => { const el = document.getElementById('st' + j); if (el) el.scrollIntoView({ block:'center' }); }, 60);
    } else setOpened(new Set());
  }, [id, n]);
  if (!t || !t.days[n-1]) return html`<${NotFound}/>`;
  const d = t.days[n-1], dt = pd(d.date), we = dt.getDay() === 0 || dt.getDay() === 6;
  const prev = t.days[n-2], next = t.days[n];
  const dayEnts = journal.filter(e => e.tripId === id && e.date === d.date).sort(byTime);
  const addEntry = stop => open('entry', { tripId:id, date:d.date, stop });
  const dc = dayCost(d);
  const dayNote = dayEnts.find(e => e.kind === 'day');
  const moments = dayEnts.filter(e => e.kind !== 'day');
  const rem = t.checklist.map((c, i) => ({ ...c, i })).filter(c => c.day === d.date);
  const toggle = j => setOpened(s => { const x = new Set(s); x.has(j) ? x.delete(j) : x.add(j); return x; });
  return html`<div class="th" style=${{ '--accent': t.accent }}>
    <${Fx} kind=${t.fx} mode="bg"/>
    <header class="bar">
      <button class="ib" aria-label="回到旅程" onClick=${() => go(tripHash(id))}><${Icon} n="back"/></button>
      <div class="mid">${MON[dt.getMonth()]} ${dt.getDate()} · ${WD[dt.getDay()]}<small>${t.title}・第 ${n} 天</small></div>
      <div class="r"><button class="ib" aria-label="旅程選單" onClick=${() => open('tripmenu', { id })}><${Icon} n="more"/></button></div>
    </header>
    <main class="wrap">
      ${edit && html`<div class="editbar"><${Icon} n="pencil"/>編輯模式：點地點旁的「編輯」修改內容</div>`}
      ${t.newer && html`<${NewerBar} t=${t}/>`}
      <section class="dhero">
        ${d.photo && html`<div class="ph" style=${{ backgroundImage:`url("${d.photo}")` }}><${Fx} kind=${t.fx} mode="hero"/></div>`}
        <div class="in">
          <div class=${'big' + (we ? ' we' : '')}>${dt.getDate()}<small>${WD[dt.getDay()]}</small></div>
          <h2>${d.title || '第 ' + n + ' 天'}</h2>
          <p>${d.summary}</p>
        </div>
        ${(dc.fee > 0 || dc.move > 0) && html`<div class="dcost">${dc.fee > 0 && html`<span><${Icon} n="ticket"/>門票 ${fmtYen(dc.fee)}</span>`}${dc.move > 0 && html`<span><${Icon} n="train"/>交通 ≈${fmtYen(dc.move)}</span>`}</div>`}
        ${d.weather && html`<div class="wx"><${Icon} n=${d.weather.icon}/><div>${d.weather.text || WX[d.weather.icon]}${d.weather.pop != null && d.weather.pop !== '' && html`<span>・降雨 ${d.weather.pop}%</span>`}</div><b>${d.weather.hi}° / ${d.weather.lo}°</b></div>`}
        ${edit && html`<div style="padding:0 18px 16px"><button class="btn wide" onClick=${() => open('day', { id, n })}><${Icon} n="pencil"/>編輯這一天</button></div>`}
      </section>
      ${rem.length > 0 && html`<section class="remind"><h3><${Icon} n="alert"/>今天要記得</h3><ul>${rem.map(c => html`<li class=${c.done ? 'done' : ''}>
        <input type="checkbox" class="cb" id=${'rm-' + c.i} checked=${!!c.done} onChange=${e => updTrip(id, x => { x.checklist[c.i].done = e.target.checked; }, true)}/>
        <label for=${'rm-' + c.i}><span>${c.text}</span>${c.sub && html`<small>${c.sub}</small>`}</label></li>`)}</ul></section>`}
      <div class="seg dseg" role="tablist">
        <button role="tab" aria-selected=${dtab === 'plan'} onClick=${() => setDtab('plan')}><${Icon} n="cal"/>行程</button>
        <button role="tab" aria-selected=${dtab === 'journal'} onClick=${() => setDtab('journal')}><${Icon} n="cam"/>日記 ${dayNote && MOODS[dayNote.mood] ? MOODS[dayNote.mood][0] : ''} ${moments.length > 0 && html`<small>${moments.length}</small>`}</button>
      </div>
      <div class="tabpane" key=${dtab}>
      ${dtab === 'plan' && html`<div>
      <ol class="stops">
        ${d.stops.map((s, j) => html`<${Stop} t=${t} s=${s} j=${j} open=${opened.has(j)} onToggle=${() => toggle(j)} onEdit=${() => open('stop', { id, n, j })} edit=${edit} ents=${dayEnts.filter(e => e.stop === s.title)} onAdd=${() => addEntry(s.title)}/>`)}
      </ol>
      ${!d.stops.length && html`<p class="empty">這天還沒有安排${edit ? '' : '，按右下角 ✎ 開始編輯'}</p>`}
      ${edit && html`<button class="addstop" onClick=${() => open('stop', { id, n, j:null })}><${Icon} n="plus"/>新增地點</button>`}
      ${d.notes.map(x => html`<div class="dnote"><b>${x.title}</b>${x.text}</div>`)}
      </div>`}
      ${dtab === 'journal' && html`<section class="jday">
        <${DayNote} e=${dayNote} t=${t} d=${d.date} onWrite=${mood => open('daynote', { tripId:id, date:d.date, mood })}/>
        ${!moments.length && html`<p class="empty">還沒有記下的片段。<br/>按右下角「記一筆」，或在行程裡點開地點記在那個景點。</p>`}
        ${moments.length > 0 && html`<${Timeline} ents=${moments} t=${t} day=${d} showStop=${1}/>`}
      </section>`}
      </div>
      <nav class="daynav">
        ${prev ? html`<a href=${'#' + dayHash(id, n-1)}>← 前一天<b>${prev.title || fmtDot(prev.date)}</b></a>` : html`<a href=${'#' + tripHash(id)}>← 回到旅程<b>${t.title}</b></a>`}
        ${next ? html`<a class="nx" href=${'#' + dayHash(id, n+1)}>下一天 →<b>${next.title || fmtDot(next.date)}</b></a>` : html`<a class="nx" href=${'#' + tripHash(id)}>旅程總覽 →<b>${t.title}</b></a>`}
      </nav>
    </main>
    <div class="fabs">
      <button class=${'fab' + (edit ? ' on' : '')} aria-label=${edit ? '完成編輯' : '編輯'} aria-pressed=${edit} onClick=${() => setEdit(!edit)}><${Icon} n=${edit ? 'check' : 'pencil'}/></button>
      <button class="fab ext" onClick=${() => addEntry(null)}><${Icon} n="cam"/><span>記一筆</span></button>
    </div>
  </div>`;
}
function Stop({ t, s, j, open, onToggle, onEdit, edit, ents, onAdd }) {
  const { setViewer } = useApp();
  const pics = ents.flatMap(e => e.photos || []);
  const ty = TYPES[s.type] || TYPES.spot;
  const key = (s.tags || []).filter(g => g.k === 'game' || g.k === 'book' || g.k === 'warn');
  const hasMore = true;
  const q = s.type === 'stay' && t.stayAddress ? t.stayAddress : [s.title, s.sub, t.place].filter(Boolean).join(' ');
  const tagEl = g => html`<span class=${'tag ' + g.k}><${Icon} n=${(TAGS[g.k] || TAGS.time)[1]}/>${g.t}</span>`;
  return html`<li class=${'stop' + (open ? ' open' : '')} id=${'st' + j}>
    <time>${s.time}</time>
    <span class=${'dot' + (HL.has(s.type) ? ' hl' : '')}><${Icon} n=${ty[1]}/></span>
    <div class="sb" onClick=${e => { if (e.target.closest('a,button')) return; if (open && !e.target.closest('h3')) return; if (hasMore) onToggle(); }}>
      <h3><span class="t" role=${hasMore ? 'button' : null} tabindex=${hasMore ? 0 : null} aria-expanded=${hasMore ? open : null}
        onKeyDown=${e => { if (hasMore && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle(); } }}>${s.title}${s.sub && html`<small>${s.sub}</small>`}</span>
        ${edit ? html`<button class="sedit" onClick=${onEdit}><${Icon} n="pencil"/>編輯</button>` : hasMore && html`<${Icon} n="down" cls="cv"/>`}</h3>
      ${s.desc && html`<p class="ds">${s.desc}</p>`}
      ${!open && key.length > 0 && html`<div class="tags">${key.map(tagEl)}</div>`}
      ${!open && ents.length > 0 && html`<div class="jstrip">${pics.slice(0, 4).map((p, i) => html`<${Photo} id=${p} onClick=${() => setViewer({ ids:pics, i })}/>`)}<span><${Icon} n="cam"/>${ents.length} 則${pics.length ? '・' + pics.length + ' 張' : ''}</span></div>`}
      ${open && html`<div class="more">
        ${(s.tags||[]).length > 0 && html`<div class="tags">${s.tags.map(tagEl)}</div>`}
        ${s.extra && html`<p class="x">${s.extra}</p>`}
        ${(s.info||[]).length > 0 && html`<ul class="info">${s.info.map(x => html`<li>${x}</li>`)}</ul>`}
        ${(s.legs||[]).length > 0 && html`<div class="route">${s.legs.map(l => html`<div class="leg"><span class=${'ln ' + (l.k || 'ot')}>${l.line || LEGK[l.k]}</span>${l.text}${l.time && html`<span class="tm">${l.time}</span>`}${l.hint && html`<span class="hint">${l.hint}</span>`}</div>`)}</div>`}
        <div class="maps">${(s.maps||[]).map(m => html`<a class="mapbtn" href=${mapUrl(m, t)} target="_blank" rel="noopener"><${Icon} n="nav"/><span>Google 地圖・${MODES[m.mode] || '導航'}<small>${m.from || '目前位置'} → ${m.to}</small></span></a>`)}
          ${!(s.maps||[]).length && !s.nomap && html`<a class="mapbtn" href=${searchUrl(q)} target="_blank" rel="noopener"><${Icon} n="pin"/><span>在 Google 地圖上看<small>${s.type === 'stay' && t.stay ? t.stay.split('・')[0] : s.title}</small></span></a>`}</div>
        ${(s.eats||[]).length > 0 && html`<div class="eats">${s.eats.map(e => html`<div><b>${e.name}</b>${e.text && html`<span>${e.text}</span>`}</div>`)}</div>`}
        ${(s.links||[]).length > 0 && html`<div class="links">${s.links.map(l => html`<a href=${l.url} target="_blank" rel="noopener">${l.label || l.url}</a>`)}</div>`}
        <div class="jbox">
          ${ents.map(e => html`<${Entry} e=${e} t=${t} compact=${1}/>`)}
          <button class="sedit jadd" onClick=${onAdd}><${Icon} n="cam"/>記一筆</button>
        </div>
      </div>`}
    </div>
  </li>`;
}

/* ── Checklist & notes ── */
function Checklist({ t }) {
  const { edit, updTrip, open } = useApp();
  const items = t.checklist.map((c, i) => ({ ...c, i }));
  const pre = items.filter(c => !c.day);
  const dated = items.filter(c => c.day).sort((a, b) => a.day.localeCompare(b.day) || a.i - b.i);
  const days = [...new Set(dated.map(c => c.day))];
  const done = items.filter(c => c.done).length;
  const td = today(), defDay = t.start <= td && td <= t.end ? td : t.start;
  const swap = (a, b) => updTrip(t.id, x => { const k = x.checklist[a.i]; x.checklist[a.i] = x.checklist[b.i]; x.checklist[b.i] = k; });
  const row = (c, list, k) => html`<li class=${c.done ? 'done' : ''}>
    <input type="checkbox" class="cb" id=${'ck-' + c.i} checked=${!!c.done} onChange=${e => updTrip(t.id, x => { x.checklist[c.i].done = e.target.checked; }, true)}/>
    <label for=${'ck-' + c.i}><span>${c.text}</span>${c.sub && html`<small>${c.sub}</small>`}</label>
    ${edit && html`<div class="ckb">
      <button class="ib sm" aria-label="往上移" disabled=${!list[k-1]} onClick=${() => swap(c, list[k-1])}><${Icon} n="up"/></button>
      <button class="ib sm" aria-label="往下移" disabled=${!list[k+1]} onClick=${() => swap(c, list[k+1])}><${Icon} n="down"/></button>
      <button class="ib sm" aria-label="編輯" onClick=${() => open('check', { id:t.id, i:c.i })}><${Icon} n="pencil"/></button>
    </div>`}
  </li>`;
  return html`<div>
    ${items.length > 0 && html`<div class="prog"><span>${done} / ${items.length}</span><i style=${{ '--p': (100 * done / items.length) + '%' }}></i></div>`}
    <h3 class="ckh"><${Icon} n="list"/>出發前</h3>
    ${pre.length > 0 ? html`<ul class="checks">${pre.map((c, k) => row(c, pre, k))}</ul>` : html`<p class="muted ckempty">還沒有要準備的事</p>`}
    <button class="addrow" onClick=${() => open('check', { id:t.id, i:null, day:'' })}><${Icon} n="plus"/>新增要準備的事</button>
    <h3 class="ckh"><${Icon} n="alert"/>旅途中・當天提醒</h3>
    ${days.map(dd => { const list = dated.filter(c => c.day === dd), dt = pd(dd), k0 = t.days.findIndex(x => x.date === dd);
      return html`<div class="ckday"><a href=${k0 >= 0 ? '#' + dayHash(t.id, k0 + 1) : null}><b>${fmtDot(dd)}</b><span>${WD[dt.getDay()]}</span>${k0 >= 0 && html`<em>${t.days[k0].title}</em>`}</a></div>
        <ul class="checks">${list.map((c, k) => row(c, list, k))}</ul>`; })}
    ${!dated.length && html`<p class="muted ckempty">設定了日期的項目，到那天會出現在當天頁面最上面</p>`}
    <button class="addrow" onClick=${() => open('check', { id:t.id, i:null, day:defDay })}><${Icon} n="plus"/>新增當天提醒</button>
    ${edit && html`<p class="muted ckempty">用 ↑ ↓ 調整順序；要換到別天，點鉛筆改日期。</p>`}
  </div>`;
}
function Notes({ t }) {
  const { edit, open } = useApp();
  return html`<div>
    ${t.sections.map((s, i) => html`<section class="sec"><h3><span>${s.title}</span>${edit && html`<button class="sedit" onClick=${() => open('section', { id:t.id, i })}><${Icon} n="pencil"/>編輯</button>`}</h3>
      <ul>${s.items.map(it => html`<li>${it.title && html`<b>${it.title}</b>${it.text ? '：' : ''}`}${it.text}${it.meta && html`<small>${it.meta}</small>`}</li>`)}</ul></section>`)}
    ${!t.sections.length && html`<p class="empty">還沒有筆記，可以記吃什麼、買什麼、交通票券…</p>`}
    ${edit && html`<button class="addrow" onClick=${() => open('section', { id:t.id, i:null })}><${Icon} n="plus"/>新增分類</button>`}
  </div>`;
}
function NewerSheet({ ids }) {
  const { data, seed, commit, close, flash } = useApp();
  const trips = data.trips.filter(t => ids.includes(t.id) && t.newer);
  const take = () => {
    commit(d => { d.trips = d.trips.map(t => { const st = ids.includes(t.id) && seed.current && seed.current.trips.find(x => x.id === t.id); return st ? carryLocal(clone(st), t) : t; }); });
    close(); flash('已更新到最新行程');
  };
  const later = () => { close(); };
  return html`<${Sheet} title="行程有更新" onClose=${later} footer=${html`<button type="button" class="btn" onClick=${later}>先不要</button><button type="button" class="btn pri" onClick=${take}><${Icon} n="load"/>更新</button>`}>
    <p style="margin:0 0 10px;line-height:1.8">${trips.map(t => t.title).join('、') || '這趟旅程'} 有新的版本。</p>
    <p class="muted">會保留：封面、主題色、飄落效果、清單打勾和你自己加的項目、日記和照片。<br/>會換成新版：每天的行程內容。你在手機上改過的地點會被新版取代。</p>
  <//>`;
}
function NewerBar({ t }) {
  const { seed, commit, flash, confirm } = useApp();
  const take = async () => {
    if (!(await confirm('換成新版行程？你在這支手機上改過的內容會被新版取代（清單打勾會保留）。', '換成新版'))) return;
    const st = seed.current && seed.current.trips.find(x => x.id === t.id); if (!st) return;
    commit(d => { const k = d.trips.findIndex(x => x.id === t.id); d.trips[k] = carryLocal(clone(st), d.trips[k]); }); flash('已換成新版');
  };
  const keep = () => commit(d => { const x = d.trips.find(y => y.id === t.id); x.rev = x.newer; delete x.newer; });
  return html`<div class="newer"><${Icon} n="load"/><span>這趟旅程有更新的版本</span><button class="sedit" onClick=${take}>換成新版</button><button class="sedit" onClick=${keep}>保留我的</button></div>`;
}
const NotFound = () => html`<header class="bar"><button class="ib" aria-label="回首頁" onClick=${() => go('')}><${Icon} n="back"/></button><div class="mid">旅程手帖</div><div></div></header><main class="wrap"><p class="empty">找不到這個旅程，可能已經刪除了</p></main>`;

/* ── Journal ── */
const MOODS = { joy:['😆','超開心'], happy:['😊','開心'], love:['🥰','幸福'], calm:['😌','放鬆'], tired:['😴','好累'], meh:['🥲','有點可惜'] };
const byTime = (a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99') || (a.created || '').localeCompare(b.created || '');
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function Photo({ id, kind = 'thumb', onClick, cls }) {
  const [u, setU] = useState(() => cachedUrl(id, kind));
  useEffect(() => { let on = true; if (!u) photoUrl(id, kind).then(x => { if (on) setU(x); }).catch(() => {}); return () => { on = false; }; }, [id, kind]);
  const st = u ? { backgroundImage:`url("${u}")` } : null, c = 'pic ' + (u ? 'in ' : 'ld ') + (cls || '');
  return onClick ? html`<button type="button" class=${c} style=${st} onClick=${onClick} aria-label="放大照片"></button>` : html`<div class=${c} style=${st}></div>`;
}
function Clamp({ text, cls }) {
  const r = useRef(null), [open, setOpen] = useState(false), [long, setLong] = useState(false);
  useEffect(() => { const el = r.current; if (el && !open) setLong(el.scrollHeight > el.clientHeight + 2); }, [text, open]);
  return html`<div class=${'clamp ' + (cls || '')}><p ref=${r} class=${open ? '' : 'cl'}>${text}</p>${(long || open) && html`<button type="button" class="more" onClick=${() => setOpen(!open)}>${open ? '收起' : '展開'}</button>`}</div>`;
}
function Pics({ ids }) {
  const { setViewer } = useApp();
  const n = ids.length, show = ids.slice(0, 3);
  return html`<div class=${'pics n' + Math.min(n, 3)}>${show.map((p, i) => html`<div class="pw"><${Photo} id=${p} kind=${n === 1 ? 'full' : 'thumb'} onClick=${() => setViewer({ ids, i })}/>${i === 2 && n > 3 && html`<span class="pmore">+${n - 3}</span>`}</div>`)}</div>`;
}
function DayNote({ e, t, d, onWrite }) {
  const { open } = useApp();
  if (!e) return html`<section class="dnotec empty">
    <h3>今天的心得</h3><p class="muted">今天過得怎麼樣？選一個心情，寫幾句。</p>
    <div class="moods">${Object.entries(MOODS).map(([k, [em, l]]) => html`<button type="button" onClick=${() => onWrite(k)}><span>${em}</span><small>${l}</small></button>`)}</div>
  </section>`;
  const m = MOODS[e.mood];
  return html`<section class="dnotec">
    <header>${m && html`<span class="mbig">${m[0]}</span>`}<div><h3>今天的心得</h3>${m && html`<small>${m[1]}</small>`}</div><${Author} id=${e.id}/>
      <button class="ib sm" aria-label="編輯心得" onClick=${() => open('daynote', { tripId:t.id, date:d, id:e.id })}><${Icon} n="pencil"/></button></header>
    ${e.text && html`<${Clamp} text=${e.text}/>`}
  </section>`;
}
/* ── People ── */
function Avatar({ m, size = 24 }) {
  const name = (m && m.name) || '?';
  const st = { width: size + 'px', height: size + 'px', fontSize: Math.round(size * .46) + 'px', background: (m && m.color) || '#83837F' };
  return m && m.avatar ? html`<img class="av" src=${m.avatar} alt="" style=${st}/>` : html`<span class="av" style=${st} aria-hidden="true">${[...name][0].toUpperCase()}</span>`;
}
function Author({ id }) {
  const { people, me, whoVer } = useApp();
  if (!C.cloudOn) return null;
  const w = C.whoWrote(id) || { by: me };
  const by = people[w.by], ed = w.ed && w.ed !== w.by ? people[w.ed] : null;
  if (!by) return null;
  return html`<span class="who" title=${ed ? `${by.name} 寫的，${ed.name} 改過` : `${by.name} 寫的`}><${Avatar} m=${by} size=${20}/><span class="wn">${by.name}${ed ? html`<i>・${ed.name} 改過</i>` : ''}</span></span>`;
}
function Timeline({ ents, t, day, showStop }) {
  const { open, setViewer } = useApp();
  const ic = e => { const st = day && e.stop ? day.stops.find(x => x.title === e.stop) : null; return st && TYPES[st.type] ? TYPES[st.type][1] : (e.stop ? 'pin' : 'note'); };
  return html`<ol class="tl">${ents.map(e => { const ph = e.photos || [], n = ph.length; return html`<li class="tli">
    <div class="tlh"><span class="tld"><${Icon} n=${ic(e)}/></span>${e.time && html`<time>${e.time}</time>`}${showStop && e.stop && html`<span class="tls">${e.stop}</span>`}
      <${Author} id=${e.id}/>
      <button class="ib sm" aria-label="編輯這則日記" onClick=${() => open('entry', { tripId:t.id, id:e.id })}><${Icon} n="pencil"/></button></div>
    ${(e.text || n > 0) && html`<div class=${'tlc' + (e.text ? '' : ' only')}>${e.text ? html`<${Clamp} text=${e.text}/>${n > 0 && html`<button type="button" class="tlth" aria-label="看照片" onClick=${() => setViewer({ ids:ph, i:0 })}><${Photo} id=${ph[0]} kind="thumb"/>${n > 1 && html`<span>+${n - 1}</span>`}</button>`}` : html`<${Pics} ids=${ph}/>`}</div>`}
  </li>`; })}</ol>`;
}
function Entry({ e, t, showStop, compact }) {
  const { open } = useApp();
  const n = (e.photos || []).length;
  const head = e.time || (showStop && e.stop);
  const pen = html`<button class="ib sm" aria-label="編輯這則日記" onClick=${() => open('entry', { tripId:t.id, id:e.id })}><${Icon} n="pencil"/></button>`;
  return html`<article class=${'jent' + (compact ? ' compact' : '') + (n ? '' : ' slim')}>
    ${head && html`<header>
      ${e.time && html`<time>${e.time}</time>`}
      ${showStop && e.stop && html`<span class="jstop"><${Icon} n="pin"/>${e.stop}</span>`}
      <${Author} id=${e.id}/>
      ${pen}
    </header>`}
    ${(e.text || !head) && html`<div class="jtx">${e.text && html`<${Clamp} text=${e.text}/>`}${!head && pen}</div>`}
    ${n > 0 && html`<${Pics} ids=${e.photos}/>`}
  </article>`;
}
function JournalTab({ t, ents: all }) {
  const { open } = useApp();
  const [only, setOnly] = useState('all');
  const ents = all.filter(e => only === 'all' || (only === 'text' ? !!e.text : (e.photos || []).length > 0));
  const td = today(), inTrip = t.start <= td && td <= t.end;
  const dates = new Set(t.days.map(d => d.date));
  const other = ents.filter(e => !dates.has(e.date));
  const photos = ents.reduce((a, e) => a + (e.photos || []).length, 0);
  const jdays = t.days.map(d => { const de = ents.filter(e => e.date === d.date); return de.length ? { d, note: de.find(e => e.kind === 'day') } : null; }).filter(Boolean);
  return html`<div>
    <div class="jtools">
      <button class="btn pri" onClick=${() => open('entry', { tripId:t.id, date: inTrip ? td : t.start, stop:null })}><${Icon} n="cam"/>記一筆</button>
      <button class="btn" onClick=${() => open('jbackup', { tripId:t.id })}><${Icon} n="save"/>備份・合併</button>
    </div>
    ${all.length > 0 && html`<div class="chips jf" role="tablist">${[['all','全部'],['text','只看文字'],['photo','只看照片']].map(([k, l]) => html`<button role="tab" aria-selected=${only === k} onClick=${() => setOnly(k)}>${l}</button>`)}</div>`}
    ${jdays.length > 1 && html`<nav class="jjump" aria-label="跳到某一天">${jdays.map(({ d, note }) => { const dt = pd(d.date); return html`<button type="button" onClick=${() => { const el = document.getElementById('jd-' + d.date); if (el) el.scrollIntoView({ behavior:'smooth', block:'start' }); }}>${dt.getMonth()+1}/${dt.getDate()}${note && MOODS[note.mood] ? ' ' + MOODS[note.mood][0] : ''}</button>`; })}</nav>`}
    ${all.length > 0 && html`<p class="muted jsum">${ents.length} 則・${photos} 張照片，${C.cloudOn ? '兩支手機會同步' : '只存在這支手機上'}</p>`}
    ${!all.length && html`<p class="empty">旅行中，在地點上點「記一筆」，或按上面的按鈕寫下今天的感覺。<br/>${C.cloudOn ? '照片和文字會同步到另一半的手機。' : '照片和文字只會存在這支手機上。'}</p>`}
    ${t.days.map((d, i) => { const de = ents.filter(e => e.date === d.date); if (!de.length) return null; const dt = pd(d.date);
      const note = de.find(e => e.kind === 'day'), rest = de.filter(e => e.kind !== 'day');
      return html`<section class="jdaysec" id=${'jd-' + d.date}><a class="jdh" href=${'#' + dayHash(t.id, i+1)}><b>${dt.getDate()}</b><span>${WD[dt.getDay()]}</span><em>${d.title || '第 ' + (i+1) + ' 天'}</em>${note && MOODS[note.mood] && html`<i class="jmood">${MOODS[note.mood][0]}</i>`}<${Icon} n="next"/></a>
        ${note && html`<${DayNote} e=${note} t=${t} d=${d.date}/>`}
        ${rest.length > 0 && html`<${Timeline} ents=${rest} t=${t} day=${d} showStop=${1}/>`}</section>`; })}
    ${other.length > 0 && html`<section class="jdaysec"><div class="jdh"><em>其他日子</em></div><${Timeline} ents=${other} t=${t} showStop=${1}/></section>`}
  </div>`;
}
function Viewer({ ids, i, onClose }) {
  const ref = useRef(null); const [k, setK] = useState(i);
  useEffect(() => { const el = ref.current; if (el) el.scrollLeft = i * el.clientWidth;
    const key = e => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') el.scrollBy({ left:el.clientWidth, behavior:'smooth' }); if (e.key === 'ArrowLeft') el.scrollBy({ left:-el.clientWidth, behavior:'smooth' }); };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, []);
  return html`<div class="viewer" role="dialog" aria-modal="true" aria-label="照片">
    <div class="vr" ref=${ref} onScroll=${e => setK(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>${ids.map(id => html`<div class="vp"><${FullImg} id=${id}/></div>`)}</div>
    <div class="vbar">${ids.length > 1 && html`<span>${k + 1} / ${ids.length}</span>`}<button class="ib" aria-label="關閉" onClick=${onClose}><${Icon} n="close"/></button></div>
  </div>`;
}
function FullImg({ id }) {
  const [u, setU] = useState(() => cachedUrl(id, 'full'));
  useEffect(() => { let on = true; if (!u) photoUrl(id, 'full').then(x => { if (on) setU(x); }); return () => { on = false; }; }, [id]);
  const [ok, setOk] = useState(false);
  return html`${!ok && html`<span class="spinner" aria-label="載入中"></span>`}${u && html`<img class=${ok ? 'in' : ''} src=${u} alt="" onLoad=${() => setOk(true)}/>`}`;
}
function EntrySheet({ tripId, id, date, stop }) {
  const { data, journal, saveEntry, delEntry, close, confirm, open, flash, prefs } = useApp();
  const t = data.trips.find(x => x.id === tripId);
  const e0 = id ? journal.find(x => x.id === id) : null;
  const [f, setF] = useState(() => e0 ? { ...e0, stop: e0.stop || '', photos:[...(e0.photos || [])] }
    : { id: jid('e'), tripId, date: date || t.start, stop: stop || '', time: nowHM(), text:'', photos:[], created: new Date().toISOString() });
  const added = useRef([]), removed = useRef([]); const [busy, setBusy] = useState(0);
  const u = (k, v) => setF(x => ({ ...x, [k]: v }));
  const day = t.days.find(d => d.date === f.date);
  const stopOpts = { '': '這一天（不對應地點）', ...Object.fromEntries((day ? day.stops : []).map(s => [s.title, `${s.time} ${s.title}`])) };
  if (f.stop && !stopOpts[f.stop]) stopOpts[f.stop] = f.stop;
  const dayOpts = Object.fromEntries(t.days.map((d, i) => [d.date, `第 ${i+1} 天・${fmtDot(d.date)} ${d.title}`]));
  if (!dayOpts[f.date]) dayOpts[f.date] = fmtDot(f.date);
  const [hint, setHint] = useState('');
  const dates = new Set(t.days.map(d => d.date));
  const useTaken = list => {
    const ok = list.filter(Boolean).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    if (!ok.length) return false;
    const first = ok.find(x => x.date === f.date) || ok.find(x => dates.has(x.date));
    if (!first) return false;
    setF(x => ({ ...x, time: first.time, ...(first.date !== x.date ? { date: first.date, stop: '' } : {}) }));
    setHint(`已改成照片拍攝時間 ${first.date !== f.date ? fmtDot(first.date) + ' ' : ''}${first.time}`);
    return true;
  };
  const pick = async ev => {
    const files = [...ev.target.files]; ev.target.value = ''; if (!files.length) return;
    setBusy(files.length); const taken = [];
    for (const file of files) {
      try { const p = await makePhoto(file); taken.push(p.taken); added.current.push(p.id); setF(x => ({ ...x, photos:[...x.photos, p.id] })); }
      catch (err) { flash('有一張照片讀不出來，換一張試試'); }
      setBusy(b => b - 1);
    }
    useTaken(taken);
  };
  const timeFrom = async ev => {
    const files = [...ev.target.files]; ev.target.value = ''; if (!files.length) return;
    const taken = await Promise.all(files.map(exifDate));
    if (!useTaken(taken)) flash('這些照片讀不到拍攝時間');
  };
  const rm = pid => { setF(x => ({ ...x, photos:x.photos.filter(p => p !== pid) })); removed.current.push(pid); };
  const cancel = async () => { close(); for (const p of added.current) { try { await J.delPhoto(p); forget(p); } catch (e) {} } };
  const save = async () => {
    if (busy) return flash('照片還在處理，等一下');
    if (!f.text.trim() && !f.photos.length) return flash('寫點字或放張照片');
    for (const p of removed.current) { try { await J.delPhoto(p); forget(p); } catch (e) {} }
    await saveEntry({ ...f, stop: f.stop || null, text: f.text.trim(), updated: new Date().toISOString() }); close();
  };
  const del = async () => {
    const keep = { tripId, id };
    if (await confirm('刪除這則日記和裡面的照片？', '刪除')) { for (const p of added.current) { try { await J.delPhoto(p); } catch (e) {} } if (e0) await delEntry(e0); }
    else open('entry', keep);
  };
  const dirty = useDirty(f) || busy > 0;
  return html`<${Sheet} title=${e0 ? '編輯日記' : '記一筆'} onClose=${cancel} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save} onDel=${e0 ? del : null}/>`}>
    <${F} label=${f.stop ? '寫在「' + f.stop + '」' : '今天的感覺'}><${Area} v=${f.text} set=${v => u('text', v)} rows="4" ph="寫點什麼…好吃的、好看的、好笑的"/><//>
    ${(f.photos.length > 0 || busy > 0) && html`<div class="jpick">
      ${f.photos.map(p => html`<div class="jpt"><${Photo} id=${p}/><button type="button" aria-label="移除這張照片" onClick=${() => rm(p)}><${Icon} n="close"/></button></div>`)}
      ${Array.from({ length: busy }, () => html`<div class="jpt busy"><span class="spinner sm"></span></div>`)}
    </div>`}
    <div class="jaddrow"><label class="btn filebtn jaddph"><${Icon} n="cam"/>加照片<input type="file" accept="image/*" multiple onChange=${pick}/></label><span class="muted">存壓縮版，原圖還在相簿</span></div>
    <div class="grp">在哪裡・什麼時候</div>
    <${F} label="哪一天"><${Sel} v=${f.date} set=${v => setF(x => ({ ...x, date:v, stop:'' }))} opts=${dayOpts}/><//>
    <div class="grid2"><${F} label="地點"><${Sel} v=${f.stop} set=${v => u('stop', v)} opts=${stopOpts}/><//><${F} label="時間"><${Txt} type="time" v=${f.time} set=${v => { u('time', v); setHint(''); }}/><//></div>
    ${hint && html`<p class="muted jhint"><${Icon} n="clock"/>${hint}</p>`}
    <label class="btn filebtn jtime"><${Icon} n="clock"/>從原始照片抓時間<input type="file" accept="image/*" multiple onChange=${timeFrom}/></label>
    <p class="muted">從相簿再選一次同樣的照片，只會改時間，不會多加照片。</p>
  <//>`;
}
function JBackupSheet({ tripId }) {
  const { data, journal, close, flash, reloadJournal } = useApp();
  const t = data.trips.find(x => x.id === tripId);
  const ents = journal.filter(e => e.tripId === tripId);
  const count = ents.reduce((a, e) => a + (e.photos || []).length, 0);
  const [st, setSt] = useState(''); const [file, setFile] = useState(null);
  const name = `${t.title}-日記-${today()}.json`;
  const build = async () => { setSt('打包中…'); try { const txt = await exportJournal(ents, n => setSt(`打包照片 ${n} / ${count}`)); setFile(new File([txt], name, { type:'application/json' })); setSt(''); } catch (e) { setSt(''); flash('打包失敗'); } };
  const share = async () => {
    try { if (navigator.canShare && navigator.canShare({ files:[file] })) { await navigator.share({ files:[file], title:name }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    download(name, file); flash('這裡不能分享，改成下載');
  };
  const imp = async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    let obj; try { obj = JSON.parse(await f.text()); } catch (e) { return flash('檔案格式不對'); }
    if (!obj || obj.kind !== 'travel-journal') return flash('這不是日記備份檔');
    setSt('匯入中…'); const total = Object.keys(obj.photos || {}).length;
    try { const n = await importJournal(obj, k => setSt(`匯入照片 ${k} / ${total}`)); await reloadJournal(); setSt(''); flash(`加入 ${n} 則日記`); close(); }
    catch (e) { setSt(''); flash('匯入失敗，空間可能不夠'); }
  };
  return html`<${Sheet} title="日記備份・合併" onClose=${close}>
    <p class="muted">這趟旅程有 ${ents.length} 則日記、${count} 張照片。打包成一個檔案，可以存到「檔案」或用 AirDrop、LINE 傳給另一半，對方在這裡「匯入」就會合併，重複的不會多一份。</p>
    <div style="display:grid;gap:10px;margin-top:14px">
      ${!file ? html`<button class="btn pri" disabled=${!ents.length || !!st} onClick=${build}>${st ? html`<span class="spinner sm"></span>` : html`<${Icon} n="save"/>`}${st || '製作備份檔'}</button>`
        : html`<button class="btn pri" onClick=${share}><${Icon} n="save"/>分享或存檔（${Math.max(1, Math.round(file.size / 1048576))} MB）</button><button class="btn" onClick=${() => download(name, file)}>直接下載</button>`}
      <span class="btn wide filebtn"><${Icon} n="load"/>${st && file === null && st.startsWith('匯入') ? st : '匯入日記檔（合併另一支手機的）'}<input type="file" accept="application/json,.json" onChange=${imp}/></span>
    </div>
    <p class="muted" style="margin-top:12px">在預覽頁面裡不能下載或分享，請在加到主畫面的 app 裡操作。</p>
  <//>`;
}

function DayNoteSheet({ tripId, date, id, mood }) {
  const { data, journal, saveEntry, delEntry, close, confirm, open } = useApp();
  const t = data.trips.find(x => x.id === tripId);
  const e0 = id ? journal.find(x => x.id === id) : journal.find(x => x.tripId === tripId && x.date === date && x.kind === 'day');
  const [f, setF] = useState(() => e0 ? { ...e0 } : { id: jid('e'), tripId, date, kind:'day', stop:null, mood: mood || '', time: nowHM(), text:'', photos:[], created: new Date().toISOString() });
  const dirty = useDirty(f);
  const di = t.days.findIndex(d => d.date === date);
  const save = async () => { if (!f.mood && !f.text.trim()) return close(); await saveEntry({ ...f, text: f.text.trim(), updated: new Date().toISOString() }); close(); };
  const del = async () => { if (await confirm('刪除今天的心得？', '刪除')) { if (e0) await delEntry(e0); } else open('daynote', { tripId, date, id }); };
  return html`<${Sheet} title=${'心得・' + (di >= 0 ? '第 ' + (di + 1) + ' 天 ' : '') + fmtDot(date)} onClose=${close} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save} onDel=${e0 ? del : null}/>`}>
    <div class="grp" style="margin-top:0">今天的心情</div>
    <div class="moods pick">${Object.entries(MOODS).map(([k, [em, l]]) => html`<button type="button" aria-pressed=${f.mood === k} onClick=${() => setF(x => ({ ...x, mood: x.mood === k ? '' : k }))}><span>${em}</span><small>${l}</small></button>`)}</div>
    <div class="grp">心得</div>
    <${F} label="今天最喜歡的、最好笑的、下次還想做的…"><${Area} v=${f.text} set=${v => setF(x => ({ ...x, text:v }))} rows="6"/><//>
  <//>`;
}

/* ── Sheet parts ── */
function Sheet({ title, onClose, children, footer, dirty, onSave }) {
  const [ask, setAsk] = useState(false);
  const live = useRef(); live.current = { dirty, onClose };
  const tryClose = () => { if (live.current.dirty && onSave) setAsk(true); else live.current.onClose(); };
  useEffect(() => { const k = e => { if (e.key === 'Escape') tryClose(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return html`<div class="scrim" onClick=${e => { if (e.target === e.currentTarget) tryClose(); }}>
    <div class="sheet" role="dialog" aria-modal="true" aria-label=${title}>
      <div class="sh-h"><h2>${title}</h2><button class="ib" aria-label="關閉" onClick=${tryClose}><${Icon} n="close"/></button></div>
      <div class="sh-b">${children}</div>
      ${ask ? html`<div class="sh-f ask"><span>還沒儲存，要儲存嗎？</span><button type="button" class="btn" onClick=${onClose}>不儲存</button><button type="button" class="btn pri" onClick=${() => { setAsk(false); onSave(); }}><${Icon} n="check"/>儲存</button></div>`
        : footer && html`<div class="sh-f">${footer}</div>`}
    </div></div>`;
}
const useDirty = v => { const first = useRef(JSON.stringify(v)); return JSON.stringify(v) !== first.current; };
function CoverPos({ cover, fx, onPos }) {
  const ref = useRef(null), st = useRef(null);
  const [x, y] = (cover.pos || '50% 50%').split(' ').map(parseFloat);
  const down = e => { if (!cover.image) return; e.preventDefault(); try { ref.current.setPointerCapture(e.pointerId); } catch (err) {} st.current = { sx:e.clientX, sy:e.clientY, x, y }; };
  const move = e => { const s0 = st.current; if (!s0) return; const r = ref.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(100, s0.x - (e.clientX - s0.sx) / r.width * 160));
    const ny = Math.max(0, Math.min(100, s0.y - (e.clientY - s0.sy) / r.height * 160));
    onPos(`${nx.toFixed(1)}% ${ny.toFixed(1)}%`); };
  const up = () => { st.current = null; };
  return html`<div class=${'coverprev' + (cover.image ? ' drag' : '')} ref=${ref} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
    <${Cover} c=${cover}/><${Fx} kind=${fx} mode="hero"/>
    ${cover.image && html`<span class="draghint"><${Icon} n="move"/>拖曳照片調整顯示位置</span>`}
  </div>`;
}
const F = ({ label, help, children }) => html`<label class="fld"><span>${label}</span>${children}${help && html`<span class="help">${help}</span>`}</label>`;
const Txt = ({ v, set, ph, type = 'text', ...r }) => html`<input type=${type} value=${v ?? ''} placeholder=${ph || ''} onInput=${e => set(e.target.value)} ...${r}/>`;
const Area = ({ v, set, ph, rows = 3 }) => html`<textarea rows=${rows} placeholder=${ph || ''} onInput=${e => set(e.target.value)}>${v ?? ''}</textarea>`;
const Sel = ({ v, set, opts }) => html`<select value=${v} onChange=${e => set(e.target.value)}>${Object.entries(opts).map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select>`;
function Rows({ rows, spec, onChange, addLabel, blank }) {
  const set = (i, k, v) => { const r = rows.slice(); r[i] = { ...r[i], [k]: v }; onChange(r); };
  const mv = (i, d) => { const j = i + d; if (j < 0 || j >= rows.length) return; const r = rows.slice(); [r[i], r[j]] = [r[j], r[i]]; onChange(r); };
  return html`<div class="rows">
    ${rows.map((r, i) => html`<div class="row">
      <div class="rf">${spec.map(s => html`<label class=${'fld' + (s.w ? ' w' : '')}><span>${s.l}</span>${
        s.opts ? html`<${Sel} v=${r[s.k] || Object.keys(s.opts)[0]} set=${v => set(i, s.k, v)} opts=${s.opts}/>`
        : s.area ? html`<${Area} v=${r[s.k]} set=${v => set(i, s.k, v)} ph=${s.ph} rows="2"/>`
        : html`<${Txt} v=${r[s.k]} set=${v => set(i, s.k, v)} ph=${s.ph}/>`}</label>`)}</div>
      <div class="rb">
        <button type="button" aria-label="上移" onClick=${() => mv(i, -1)}><${Icon} n="up"/></button>
        <button type="button" aria-label="下移" onClick=${() => mv(i, 1)}><${Icon} n="down"/></button>
        <button type="button" aria-label="刪除" onClick=${() => onChange(rows.filter((_, k) => k !== i))}><${Icon} n="trash"/></button>
      </div></div>`)}
    <button type="button" class="add" onClick=${() => onChange([...rows, { ...blank }])}><${Icon} n="plus"/>${addLabel}</button>
  </div>`;
}
function ImagePick({ value, onChange, label }) {
  const { flash } = useApp();
  const pick = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { onChange(await fileToImage(f)); } catch (err) { flash('這張照片讀不出來，換一張試試'); } };
  return html`<div style="display:flex;gap:8px;flex-wrap:wrap">
    <span class="btn filebtn"><${Icon} n="image"/>${value ? '換照片' : label}<input type="file" accept="image/*" onChange=${pick} aria-label=${label}/></span>
    ${value && html`<button type="button" class="btn dan" onClick=${() => onChange(null)}><${Icon} n="trash"/>移除照片</button>`}
  </div>`;
}
const Foot = ({ onSave, onDel, delLabel = '刪除' }) => html`${onDel && html`<button type="button" class="btn dan" onClick=${onDel}><${Icon} n="trash"/>${delLabel}</button>`}<button type="button" class="btn pri" onClick=${onSave}><${Icon} n="check"/>儲存</button>`;

/* ── Sheets ── */
function CoverSheet({ id, draft }) {
  const { data, updTrip, commit, close, setEdit } = useApp();
  const t0 = draft || data.trips.find(x => x.id === id);
  const [f, setF] = useState(() => ({ title:t0.title, place:t0.place||'', subtitle:t0.subtitle||'', start:t0.start, stay:t0.stay||'', stayAddress:t0.stayAddress||'', accent:t0.accent, fx:t0.fx||'none', cover:{ ...t0.cover }, budget:clone(t0.budget) }));
  const u = (k, v) => setF(x => ({ ...x, [k]: v }));
  const dirty = useDirty(f);
  const apply = t => {
    const delta = diffDays(t.start, f.start || t.start);
    Object.assign(t, { title:f.title.trim() || '未命名旅程', place:f.place, subtitle:f.subtitle, stay:f.stay, stayAddress:f.stayAddress, accent:f.accent, fx:f.fx, cover:f.cover, budget:f.budget.filter(b => b.label || b.value) });
    if (delta) t.days.forEach(d => { d.date = addDays(d.date, delta); });
  };
  const save = () => {
    if (draft) { const t = clone(draft); apply(t); commit(d => { d.trips.push(t); }); close(); setEdit(true); go(tripHash(t.id)); return; }
    updTrip(id, apply); close();
  };
  return html`<${Sheet} title=${draft ? '新增旅程' : '封面與旅程資訊'} onClose=${close} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save}/>`}>
    <${CoverPos} cover=${f.cover} fx=${f.fx} onPos=${pos => u('cover', { ...f.cover, pos })}/>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <${ImagePick} value=${f.cover.image} label="選一張封面照片" onChange=${img => u('cover', { ...f.cover, image:img, pos:'50% 50%' })}/>
      ${f.cover.image && f.cover.pos && f.cover.pos !== '50% 50%' && html`<button type="button" class="btn" onClick=${() => u('cover', { ...f.cover, pos:'50% 50%' })}>置中</button>`}
    </div>
    <div class="grp">沒有照片時的底色</div>
    <div class="sw tones">${TONES.map(tn => html`<button type="button" class=${'cov tone-' + tn} aria-label=${tn} aria-pressed=${f.cover.tone === tn} onClick=${() => u('cover', { ...f.cover, tone:tn })}></button>`)}</div>
    <div class="grp">飄落效果</div>
    <div class="opts fxopts">${Object.entries(FX).map(([k, l]) => html`<button type="button" aria-pressed=${f.fx === k} onClick=${() => u('fx', k)}>${l}</button>`)}</div>
    <p class="muted">只在這趟旅程的頁面出現，也會飄過封面照片。手機開了「減少動態效果」就不會播放。</p>
    <div class="grp">主題色</div>
    <div class="sw">${ACCENTS.map(c => html`<button type="button" style=${{ background:c }} aria-label=${c} aria-pressed=${f.accent === c} onClick=${() => u('accent', c)}></button>`)}<input type="color" value=${f.accent} onInput=${e => u('accent', e.target.value)} aria-label="自訂顏色"/></div>
    <div class="grp">基本資料</div>
    <${F} label="旅程名稱"><${Txt} v=${f.title} set=${v => u('title', v)} ph="例如：京都・錦秋五日"/><//>
    <div class="grid2"><${F} label="地點"><${Txt} v=${f.place} set=${v => u('place', v)} ph="日本・京都"/><//><${F} label="出發日" help="改日期會整趟一起移動"><${Txt} type="date" v=${f.start} set=${v => u('start', v)}/><//></div>
    <${F} label="一句話介紹"><${Txt} v=${f.subtitle} set=${v => u('subtitle', v)}/><//>
    <${F} label="住宿（顯示用）"><${Txt} v=${f.stay} set=${v => u('stay', v)} ph="飯店名稱・離車站幾分鐘"/><//>
    <${F} label="住宿地址" help="導航的起點或終點填「飯店」就會用這個地址"><${Txt} v=${f.stayAddress} set=${v => u('stayAddress', v)}/><//>
    <div class="grp">其他費用</div>
    <p class="muted">門票和交通會從行程自動加總（每人，不算備案）。行程裡沒有的費用，例如機票、住宿，可以加在這裡，一起算進合計。</p>
    <${Rows} rows=${f.budget} onChange=${v => u('budget', v)} addLabel="新增一項" blank=${{ label:'', value:'' }} spec=${[{ k:'label', l:'項目', ph:'機票' }, { k:'value', l:'金額（每人）', ph:'¥12,000' }]}/>
  <//>`;
}
function DaySheet({ id, n }) {
  const { data, updTrip, close, confirm, open } = useApp();
  const t = data.trips.find(x => x.id === id), d0 = t.days[n-1];
  const [f, setF] = useState(() => ({ date:d0.date, title:d0.title, summary:d0.summary, photo:d0.photo, notes:clone(d0.notes), wx:d0.weather ? { ...d0.weather } : { icon:'', text:'', hi:'', lo:'', pop:'' } }));
  const u = (k, v) => setF(x => ({ ...x, [k]: v })); const w = (k, v) => setF(x => ({ ...x, wx: { ...x.wx, [k]: v } }));
  const save = () => {
    let newN = n;
    updTrip(id, x => { const d = x.days[n-1]; Object.assign(d, { date:f.date || d.date, title:f.title, summary:f.summary, photo:f.photo, notes:f.notes.filter(z => z.title || z.text),
      weather: f.wx.icon ? { icon:f.wx.icon, text:f.wx.text, hi:f.wx.hi === '' ? '' : +f.wx.hi, lo:f.wx.lo === '' ? '' : +f.wx.lo, pop:f.wx.pop === '' ? '' : +f.wx.pop } : null });
      const sorted = [...x.days].sort((a, b) => a.date.localeCompare(b.date)); newN = sorted.indexOf(d) + 1; });
    close(); if (newN !== n) setTimeout(() => go(dayHash(id, newN)), 30);
  };
  const del = async () => { if (await confirm(`刪除第 ${n} 天和裡面的 ${d0.stops.length} 個地點？`, '刪除')) { updTrip(id, x => { x.days.splice(n-1, 1); }); go(tripHash(id)); } else open('day', { id, n }); };
  const dirty = useDirty(f);
  return html`<${Sheet} title=${'編輯第 ' + n + ' 天'} onClose=${close} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save} onDel=${t.days.length > 1 ? del : null} delLabel="刪除這天"/>`}>
    <div class="grid2"><${F} label="日期"><${Txt} type="date" v=${f.date} set=${v => u('date', v)}/><//><div></div></div>
    <${F} label="標題"><${Txt} v=${f.title} set=${v => u('title', v)} ph="例如：下鴨神社・銀閣寺"/><//>
    <${F} label="簡介"><${Area} v=${f.summary} set=${v => u('summary', v)} rows="2"/><//>
    <div class="grp">天氣</div>
    <div class="grid2"><${F} label="天氣"><${Sel} v=${f.wx.icon} set=${v => w('icon', v)} opts=${{ '':'不顯示', ...WX }}/><//><${F} label="說明"><${Txt} v=${f.wx.text} set=${v => w('text', v)} ph="晴時多雲"/><//></div>
    <div class="grid3"><${F} label="最高 °C"><${Txt} type="number" inputmode="numeric" v=${f.wx.hi} set=${v => w('hi', v)}/><//><${F} label="最低 °C"><${Txt} type="number" inputmode="numeric" v=${f.wx.lo} set=${v => w('lo', v)}/><//><${F} label="降雨 %"><${Txt} type="number" inputmode="numeric" v=${f.wx.pop} set=${v => w('pop', v)}/><//></div>
    <div class="grp">照片</div>
    ${f.photo && html`<div class="coverprev"><div class="cov" style=${{ backgroundImage:`url("${f.photo}")` }}></div></div>`}
    <${ImagePick} value=${f.photo} label="放一張這天的照片" onChange=${v => u('photo', v)}/>
    <div class="grp">備註・備案</div>
    <${Rows} rows=${f.notes} onChange=${v => u('notes', v)} addLabel="新增備註" blank=${{ title:'', text:'' }} spec=${[{ k:'title', l:'標題', ph:'如果下雨', w:1 }, { k:'text', l:'內容', area:1, w:1 }]}/>
  <//>`;
}
function StopSheet({ id, n, j }) {
  const { data, updTrip, close, confirm, open } = useApp();
  const t = data.trips.find(x => x.id === id);
  const isNew = j == null;
  const s0 = isNew ? { time:'', type:'spot', title:'', sub:'', desc:'' } : t.days[n-1].stops[j];
  const [f, setF] = useState(() => ({ day:n, time:'', type:'spot', title:'', sub:'', desc:'', extra:'', ...clone(s0),
    tags:clone(s0.tags||[]), legs:clone(s0.legs||[]), maps:clone(s0.maps||[]), eats:clone(s0.eats||[]), links:clone(s0.links||[]), infoTxt:(s0.info||[]).join('\n') }));
  const u = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = () => {
    const { day, infoTxt, ...s } = f;
    s.title = s.title.trim() || '未命名地點';
    s.info = infoTxt.split('\n').map(x => x.trim()).filter(Boolean);
    for (const k of ['tags','legs','maps','eats','links','info']) { s[k] = (s[k]||[]).filter(r => typeof r === 'string' ? r : Object.values(r).some(v => v && v !== r.k && v !== r.mode)); if (!s[k].length) delete s[k]; }
    if (!s.extra) delete s.extra;
    if (!s.fee) delete s.fee; else s.fee = +s.fee;
    if (!s.backup) delete s.backup;
    updTrip(id, x => {
      if (!isNew) x.days[n-1].stops.splice(j, 1);
      const target = x.days[(+day || n) - 1];
      target.stops.push(s); target.stops = sortStops(target.stops);
    });
    close(); if (+day !== n) setTimeout(() => go(dayHash(id, +day)), 30);
  };
  const del = async () => { if (await confirm(`刪除「${s0.title}」？`, '刪除')) updTrip(id, x => { x.days[n-1].stops.splice(j, 1); }); else open('stop', { id, n, j }); };
  const dayOpts = Object.fromEntries(t.days.map((d, i) => [String(i+1), `第 ${i+1} 天・${fmtDot(d.date)} ${d.title}`]));
  const dirty = useDirty(f);
  return html`<${Sheet} title=${isNew ? '新增地點' : '編輯地點'} onClose=${close} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save} onDel=${isNew ? null : del}/>`}>
    <div class="grid2"><${F} label="時間"><${Txt} type="time" v=${f.time} set=${v => u('time', v)}/><//><${F} label="類型"><${Sel} v=${f.type} set=${v => u('type', v)} opts=${Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v[0]]))}/><//></div>
    <${F} label="名稱"><${Txt} v=${f.title} set=${v => u('title', v)} ph="例如：三十三間堂"/><//>
    <${F} label="副標（當地名稱等）"><${Txt} v=${f.sub} set=${v => u('sub', v)} ph="蓮華王院本堂"/><//>
    <${F} label="說明"><${Area} v=${f.desc} set=${v => u('desc', v)} rows="4"/><//>
    <${F} label="小提醒" help="展開後才會看到的補充"><${Area} v=${f.extra} set=${v => u('extra', v)} rows="2"/><//>
    <${F} label="排在哪一天"><${Sel} v=${String(f.day)} set=${v => u('day', +v)} opts=${dayOpts}/><//>
    <div class="grid2"><${F} label="門票（每人，日圓）" help="會自動加進預算"><${Txt} type="number" inputmode="numeric" v=${f.fee ?? ''} set=${v => u('fee', v === '' ? '' : +v)} ph="0"/><//>
      <label class="fld chk"><span>備案</span><span class="chkrow"><input type="checkbox" class="cb" checked=${!!f.backup} onChange=${e => u('backup', e.target.checked)}/>不計入預算</span></label></div>
    <div class="grp">標籤</div>
    <${Rows} rows=${f.tags} onChange=${v => u('tags', v)} addLabel="新增標籤" blank=${{ k:'price', t:'' }} spec=${[{ k:'k', l:'種類', opts:Object.fromEntries(Object.entries(TAGS).map(([k, v]) => [k, v[0]])) }, { k:'t', l:'文字', ph:'¥600' }]}/>
    <div class="grp">交通</div>
    <${Rows} rows=${f.legs} onChange=${v => u('legs', v)} addLabel="新增一段" blank=${{ k:'jr', line:'', text:'', time:'', hint:'' }} spec=${[{ k:'k', l:'顏色', opts:LEGK }, { k:'line', l:'路線名稱', ph:'JR 奈良線' }, { k:'text', l:'路段', ph:'京都 → 東福寺', w:1 }, { k:'time', l:'時間・價錢', ph:'3 分・¥150', w:1 }, { k:'hint', l:'提示', ph:'8 - 10 號月台', w:1 }]}/>
    <div class="grp">Google 地圖導航</div>
    <${Rows} rows=${f.maps} onChange=${v => u('maps', v)} addLabel="新增導航" blank=${{ from:'飯店', to:'', mode:'transit' }} spec=${[{ k:'from', l:'起點', ph:'留空 = 目前位置' }, { k:'to', l:'終點', ph:'地點名稱' }, { k:'mode', l:'方式', opts:MODES, w:1 }]}/>
    <p class="muted">起點或終點填「飯店」會用封面設定的住宿地址。</p>
    <div class="grp">吃什麼</div>
    <${Rows} rows=${f.eats} onChange=${v => u('eats', v)} addLabel="新增餐廳" blank=${{ name:'', text:'' }} spec=${[{ k:'name', l:'名稱', w:1 }, { k:'text', l:'說明', area:1, w:1 }]}/>
    <div class="grp">更多</div>
    <${F} label="重點清單" help="一行一點"><${Area} v=${f.infoTxt} set=${v => u('infoTxt', v)} rows="3"/><//>
    <${Rows} rows=${f.links} onChange=${v => u('links', v)} addLabel="新增連結" blank=${{ label:'', url:'' }} spec=${[{ k:'label', l:'連結文字' }, { k:'url', l:'網址', ph:'https://' }]}/>
  <//>`;
}
function CheckSheet({ id, i, day: day0 }) {
  const { data, updTrip, close } = useApp();
  const t = data.trips.find(x => x.id === id), c0 = i == null ? { text:'', sub:'', day: day0 || '' } : t.checklist[i];
  const [text, setText] = useState(c0.text); const [sub, setSub] = useState(c0.sub || ''); const [day, setDay] = useState(c0.day || '');
  const save = () => { if (!text.trim()) return close(); updTrip(id, x => { if (i == null) x.checklist.push({ id:'c' + uid(), text, sub, day: day || undefined, done:false }); else { Object.assign(x.checklist[i], { text, sub }); if (day) x.checklist[i].day = day; else delete x.checklist[i].day; } }); close(); };
  const dayOpts = { '':'不用，出發前做就好', ...Object.fromEntries(t.days.map((d, k) => [d.date, `第 ${k+1} 天・${fmtDot(d.date)} ${d.title}`])) };
  const del = () => { updTrip(id, x => { x.checklist.splice(i, 1); }); close(); };
  const dirty = useDirty([text, sub, day]);
  return html`<${Sheet} title=${i == null ? '新增項目' : '編輯項目'} onClose=${close} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save} onDel=${i == null ? null : del}/>`}>
    <${F} label="要做的事"><${Txt} v=${text} set=${setText} ph="例如：買水族館門票"/><//>
    <${F} label="補充"><${Area} v=${sub} set=${setSub} rows="2"/><//>
    <${F} label="哪天提醒" help="選了日期，那天的頁面最上面會出現「今天要記得」"><${Sel} v=${day} set=${setDay} opts=${dayOpts}/><//>
  <//>`;
}
function SectionSheet({ id, i }) {
  const { data, updTrip, close } = useApp();
  const t = data.trips.find(x => x.id === id), s0 = i == null ? { title:'', items:[{ title:'', text:'' }] } : t.sections[i];
  const [title, setTitle] = useState(s0.title); const [items, setItems] = useState(clone(s0.items));
  const save = () => { updTrip(id, x => { const s = { title:title.trim() || '筆記', items:items.filter(r => r.title || r.text || r.meta) }; if (i == null) x.sections.push(s); else x.sections[i] = s; }); close(); };
  const del = () => { updTrip(id, x => { x.sections.splice(i, 1); }); close(); };
  const dirty = useDirty([title, items]);
  return html`<${Sheet} title=${i == null ? '新增筆記分類' : '編輯筆記'} onClose=${close} dirty=${dirty} onSave=${save} footer=${html`<${Foot} onSave=${save} onDel=${i == null ? null : del} delLabel="刪除分類"/>`}>
    <${F} label="分類名稱"><${Txt} v=${title} set=${setTitle} ph="例如：伴手禮"/><//>
    <${Rows} rows=${items} onChange=${setItems} addLabel="新增一條" blank=${{ title:'', text:'' }} spec=${[{ k:'title', l:'標題', w:1 }, { k:'text', l:'內容', area:1, w:1 }, { k:'meta', l:'小字（地點、價格）', w:1 }]}/>
  <//>`;
}
function TripMenu({ id }) {
  const { data, commit, close, open, confirm, flash } = useApp();
  const t = data.trips.find(x => x.id === id);
  const dup = () => { const nid = 't' + uid(); commit(d => { const c = clone(t); c.id = nid; c.title = t.title + '（副本）'; d.trips.push(c); }); close(); go(tripHash(nid)); };
  const del = async () => { if (await confirm(`刪除「${t.title}」整趟旅程？刪除後無法復原。`, '刪除旅程')) { commit(d => { d.trips = d.trips.filter(x => x.id !== id); d.deleted = [...(d.deleted || []), id]; }); go(''); } };
  return html`<${Sheet} title=${t.title} onClose=${close}><div class="menu">
    <button onClick=${() => open('cover', { id })}><${Icon} n="image"/>編輯封面與旅程資訊</button>
    <button onClick=${() => open('export', { ids:[id] })}><${Icon} n="save"/>匯出這趟旅程</button>
    <button onClick=${dup}><${Icon} n="copy"/>複製一份當範本</button>
    <button class="dan" onClick=${del}><${Icon} n="trash"/>刪除旅程</button>
  </div><//>`;
}
function ExportSheet({ ids }) {
  const { data, close, flash } = useApp();
  const trips = ids ? data.trips.filter(t => ids.includes(t.id)) : data.trips;
  const text = JSON.stringify({ version:1, trips }, null, 1);
  const name = (ids && trips[0] ? trips[0].title : '全部旅程') + '-' + today() + '.json';
  return html`<${Sheet} title="匯出" onClose=${close}>
    <p class="muted">把行程存成一份 JSON 檔，用來備份，或在另一支手機「匯入」。${trips.length} 趟旅程，約 ${Math.max(1, Math.round(text.length / 1024))} KB。</p>
    <div style="display:grid;gap:10px;margin-top:12px">
      <button class="btn pri" onClick=${() => download(name, text)}><${Icon} n="save"/>下載檔案</button>
      <button class="btn" onClick=${async () => flash(await copyText(text) ? '已複製，可以貼到備忘錄或傳給自己' : '複製失敗')}><${Icon} n="copy"/>複製內容</button>
    </div>
    <p class="muted" style="margin-top:12px">在預覽頁面裡不能下載，請用「複製內容」。</p>
  <//>`;
}
function ImportSheet() {
  const { commit, close, flash } = useApp();
  const [txt, setTxt] = useState('');
  const { reloadJournal } = useApp();
  const apply = async raw => { let d; try { d = JSON.parse(raw); } catch (e) { return flash('格式不對，請貼上匯出的內容'); }
    if (d && d.kind === 'travel-journal') { flash('匯入日記中…'); const n = await importJournal(d); await reloadJournal(); close(); return flash(`加入 ${n} 則日記`); }
    const list = Array.isArray(d) ? d : d && Array.isArray(d.trips) ? d.trips : d && d.days ? [d] : null;
    if (!list || !list.length) return flash('裡面沒有旅程');
    commit(x => { list.forEach(t => { if (!t.id) t.id = 't' + uid(); const k = x.trips.findIndex(y => y.id === t.id); if (k >= 0) x.trips[k] = t; else x.trips.push(t); }); });
    close(); flash(`匯入 ${list.length} 趟旅程`); };
  const pick = e => { const f = e.target.files[0]; if (!f) return; f.text().then(apply); };
  return html`<${Sheet} title="匯入" onClose=${close} footer=${html`<button class="btn pri" disabled=${!txt.trim()} onClick=${() => apply(txt)}><${Icon} n="load"/>匯入貼上的內容</button>`}>
    <p class="muted">同一趟旅程（id 相同）會被覆蓋，其他的會新增。</p>
    <span class="btn wide filebtn" style="margin:10px 0 14px"><${Icon} n="load"/>選擇 JSON 檔<input type="file" accept="application/json,.json" onChange=${pick}/></span>
    <${F} label="或貼上匯出的內容"><${Area} v=${txt} set=${setTxt} rows="6"/><//>
  <//>`;
}
function CloudPanel() {
  const { sync, runSync, confirm, flash, open } = useApp();
  const [email, setEmail] = useState(''); const [up, setUp] = useState('');
  useEffect(() => { C.session().then(s => setEmail(s && s.user ? s.user.email : '')); }, []);
  const when = sync.at ? new Date(sync.at).toLocaleString('zh-TW', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '還沒同步過';
  const upload = async () => {
    if (!(await confirm('把這支手機上的所有日記和照片上傳到雲端？手機上的資料會留著，雲端已有的不會重複。', '上傳'))) return open('settings');
    open('settings'); C.reuploadAll(); setUp('上傳中…');
    try { await C.pushJournal((n, all) => setUp(`上傳日記 ${n} / ${all}`)); setUp(''); flash('日記都上傳好了'); runSync(); }
    catch (e) { setUp(''); flash('上傳中斷，連上網路後再按一次'); }
  };
  const out = async () => { if (!(await confirm('登出這支手機？手機上的資料會留著，下次登入會再同步。', '登出'))) return open('settings'); await C.signOut(); };
  return html`<div class="grp">雲端同步</div>
    <p class="muted" style="margin:0 0 10px">${sync.busy ? '同步中…' : sync.err || '上次同步 ' + when}${C.env !== 'prod' ? '・測試環境' : ''}</p>
    <div class="menu">
      <button onClick=${() => open('activity')}><${Icon} n="clock"/>最近的修改</button>
      <button onClick=${() => runSync()}><${Icon} n="sync"/>立即同步</button>
      <button disabled=${!!up} onClick=${upload}><${Icon} n="load"/>${up || '上傳這支手機的日記到雲端'}</button>
      <button class="dan" onClick=${out}><${Icon} n="close"/>登出</button>
    </div>`;
}
async function squareAvatar(file, px = 160) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = px;
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, px, px);
    return c.toDataURL('image/jpeg', .82);
  } finally { URL.revokeObjectURL(url); }
}
function ProfileSheet() {
  const { people, me, close, flash, refreshPeople, open } = useApp();
  const m0 = people[me] || {};
  const [f, setF] = useState({ name: m0.name || '', avatar: m0.avatar || null, color: m0.color || ACCENTS[5] });
  const [busy, setBusy] = useState(false);
  const pick = async ev => { const file = ev.target.files[0]; ev.target.value = ''; if (!file) return;
    try { const a = await squareAvatar(file); setF(x => ({ ...x, avatar: a })); } catch (e) { flash('這張照片讀不出來'); } };
  const save = async () => {
    const name = f.name.trim(); if (!name) return flash('名字不能空白');
    setBusy(true);
    try { await C.saveProfile({ name: name.slice(0, 40), avatar: f.avatar, color: f.color }); await refreshPeople(); flash('已更新'); open('settings'); }
    catch (e) { flash(navigator.onLine === false ? '沒有網路，連上後再存' : '儲存失敗'); }
    setBusy(false);
  };
  return html`<${Sheet} title="個人資料" onClose=${() => open('settings')} footer=${html`<button class="btn" onClick=${() => open('settings')}>取消</button><button class="btn pri" disabled=${busy} onClick=${save}>${busy ? html`<span class="spinner sm"></span>` : '儲存'}</button>`}>
    <div class="pfav"><${Avatar} m=${{ ...f, name: f.name || '?' }} size=${96}/>
      <div class="pfbtn"><label class="btn filebtn"><${Icon} n="cam"/>換頭像<input type="file" accept="image/*" onChange=${pick}/></label>
      ${f.avatar && html`<button class="btn" onClick=${() => setF(x => ({ ...x, avatar: null }))}>改用文字</button>`}</div></div>
    <${F} label="顯示名稱" help="寫日記、改行程時，另一半會看到這個名字"><${Txt} v=${f.name} set=${v => setF(x => ({ ...x, name: v }))} maxlength="40"/><//>
    <div class="grp">顏色</div>
    <div class="swatches">${ACCENTS.map(c => html`<button type="button" aria-label=${'顏色 ' + c} aria-pressed=${f.color === c} style=${{ background: c }} onClick=${() => setF(x => ({ ...x, color: c }))}></button>`)}</div>
  <//>`;
}
const ago = iso => { const d = new Date(iso), s = (Date.now() - d) / 1000;
  if (s < 60) return '剛剛'; if (s < 3600) return Math.floor(s / 60) + ' 分鐘前';
  const hm = d.toLocaleTimeString('zh-TW', { hour:'2-digit', minute:'2-digit', hour12:false });
  if (new Date().toDateString() === d.toDateString()) return '今天 ' + hm;
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm; };
function ActivitySheet() {
  const { people, data, open } = useApp();
  const [rows, setRows] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { C.getActivity(150).then(setRows, () => setErr(navigator.onLine === false ? '沒有網路，連上後再看' : '讀不到紀錄')); }, []);
  const tname = id => { const t = data.trips.find(x => x.id === id); return t ? t.title : ''; };
  return html`<${Sheet} title="最近的修改" onClose=${() => open('settings')}>
    ${err && html`<p class="muted">${err}</p>`}
    ${!rows && !err && html`<p class="muted"><span class="spinner sm"></span> 讀取中…</p>`}
    ${rows && !rows.length && html`<p class="muted">還沒有任何修改紀錄。</p>`}
    ${rows && rows.length > 0 && html`<ol class="acts">${rows.map(r => { const m = people[r.user_id]; return html`<li>
      ${m ? html`<${Avatar} m=${m} size=${32}/>` : html`<span class="av sys" aria-hidden="true">✎</span>`}
      <div><p><b>${m ? m.name : '系統'}</b> ${r.summary}</p><small>${ago(r.at)}${r.trip_id && tname(r.trip_id) ? '・' + tname(r.trip_id) : ''}</small></div>
    </li>`; })}</ol>`}
    <p class="muted" style="margin-top:12px">紀錄由資料庫自動寫入，只能看、不能改。「系統」是直接在資料庫更新的內容（例如 Claude 幫忙改的行程）。</p>
  <//>`;
}
function AccountRow() {
  const { people, me, open } = useApp(); const mine = people[me];
  const [email, setEmail] = useState('');
  useEffect(() => { C.session().then(s => setEmail(s && s.user ? s.user.email : '')); }, []);
  return html`<button class="prow" onClick=${() => open('profile')}><${Avatar} m=${mine || { name: email || '?' }} size=${48}/><span class="pt"><b>${(mine && mine.name) || email.split('@')[0]}</b><small>${email}</small></span><${Icon} n="next"/></button>`;
}
function Login({ mode }) {
  const { flash, setAuth, prefs, setPrefs } = useApp();
  const sysDark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = prefs.theme === 'dark' || (prefs.theme !== 'light' && sysDark);
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [forgot, setForgot] = useState(false); const [sent, setSent] = useState(false);
  const msg = e => { const m = (e && e.message) || '';
    if (/email rate limit|over_email_send/i.test(m + (e && e.code || ''))) return '寄信次數到上限了（免費方案每小時只能寄幾封），大約一小時後再試';
    if (/Invalid login/i.test(m)) return 'Email 或密碼不對';
    if (/rate|too many/i.test(m)) return '試太多次了，等一下再試';
    if (navigator.onLine === false) return '沒有網路，連上後再試';
    return m || '登入失敗'; };
  const login = async ev => { ev.preventDefault(); if (!email || !pw) return; setBusy(true); setErr('');
    try { await C.signIn(email, pw); } catch (e) { setErr(msg(e)); } setBusy(false); };
  const savePw = async ev => { ev.preventDefault(); if (pw.length < 8) return setErr('密碼至少 8 個字'); if (pw !== pw2) return setErr('兩次輸入的密碼不一樣');
    setBusy(true); setErr('');
    try { await C.setPassword(pw); flash('密碼設好了'); setAuth((await C.isMember()) ? 'in' : 'guest'); } catch (e) { setErr(msg(e)); } setBusy(false); };
  const reset = async ev => { ev.preventDefault(); if (!email) return setErr('請填 Email'); setBusy(true); setErr('');
    try { await C.sendReset(email); setSent(true); } catch (e) { setErr(msg(e)); } setBusy(false); };
  const toForgot = v => { setForgot(v); setErr(''); setSent(false); };
  const out = async () => { await C.signOut(); };
  return html`<main class="login">
    <button type="button" class="ib lgtheme" aria-label=${dark ? '換成淺色' : '換成深色'} onClick=${() => setPrefs({ ...prefs, theme: dark ? 'light' : 'dark' })}><${Icon} n=${dark ? 'sun' : 'moon'}/></button>
    <div class="lgcard">
      <svg class="lgmark" viewBox="0 0 120 120" aria-hidden="true"><path d="M30 96 C 30 60, 90 70, 84 34" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="2 9"/><circle cx="30" cy="96" r="5" fill="currentColor"/><path d="M84 12c-9 0-16 7-16 16 0 12 16 28 16 28s16-16 16-28c0-9-7-16-16-16z" fill="#C9734A"/><circle cx="84" cy="28" r="5.5" fill="var(--card)"/></svg>
      <h1>旅程手帖</h1>
      ${mode === 'guest' ? html`
        <p class="muted">這個帳號還沒加入成員名單，加進去之後重新登入就能用。</p>
        <button class="btn wide" onClick=${out}>換個帳號登入</button>`
      : mode === 'setpw' ? html`
        <p class="muted">幫這個帳號設定密碼，之後用 Email 和這組密碼登入。</p>
        <form onSubmit=${savePw}>
          <${F} label="新密碼"><${Txt} type="password" v=${pw} set=${setPw} autocomplete="new-password"/><//>
          <${F} label="再輸入一次"><${Txt} type="password" v=${pw2} set=${setPw2} autocomplete="new-password"/><//>
          ${err && html`<p class="lgerr" role="alert">${err}</p>`}
          <button class="btn pri wide" disabled=${busy}>${busy ? html`<span class="spinner sm"></span>` : '設定密碼'}</button>
        </form>`
      : forgot ? html`
        <p class="muted">填登入用的 Email，會寄一封信，點信裡的連結就能設定新密碼。</p>
        ${sent ? html`<p class="lgok" role="status">信寄出了，去收信吧。沒看到的話也看一下垃圾郵件。</p>` : html`<form onSubmit=${reset}>
          <${F} label="Email"><${Txt} type="email" v=${email} set=${setEmail} autocomplete="username" inputmode="email"/><//>
          ${err && html`<p class="lgerr" role="alert">${err}</p>`}
          <button class="btn pri wide" disabled=${busy}>${busy ? html`<span class="spinner sm"></span>` : '寄重設密碼的信'}</button>
        </form>`}
        <button class="lglink" type="button" onClick=${() => toForgot(false)}>回到登入</button>`
      : html`
        <form onSubmit=${login}>
          <${F} label="Email"><${Txt} type="email" v=${email} set=${setEmail} autocomplete="username" inputmode="email"/><//>
          <${F} label="密碼"><${Txt} type="password" v=${pw} set=${setPw} autocomplete="current-password"/><//>
          ${err && html`<p class="lgerr" role="alert">${err}</p>`}
          <button class="btn pri wide" disabled=${busy}>${busy ? html`<span class="spinner sm"></span>` : '登入'}</button>
        </form>
        <button class="lglink" type="button" onClick=${() => toForgot(true)}>忘記密碼・第一次設定密碼</button>`}
      ${C.env !== 'prod' && html`<p class="lgenv">測試環境</p>`}
    </div>
  </main>`;
}
function Settings() {
  const { data, close, open, prefs, setPrefs, confirm, commit, seed, flash } = useApp();
  let size = 0; try { size = (localStorage.getItem(KEY) || '').length; } catch (e) {}
  const hardUpdate = async () => {
    flash('更新中…');
    try { const ks = await caches.keys(); await Promise.all(ks.map(k => caches.delete(k))); } catch (e) {}
    try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map(r => r.unregister())); } catch (e) {}
    if (!C.cloudOn) try { const s = await fetch('data/trips.json?t=' + Date.now(), { cache:'no-store' }).then(r => r.json());
      commit(d => { d.trips = d.trips.map(t => { const st = s.trips.find(x => x.id === t.id); return st && (st.rev || 1) > (t.rev || 1) ? carryLocal(clone(st), t) : t; }); }); } catch (e) {}
    setTimeout(() => location.replace(location.pathname + '?v=' + Date.now() + location.hash), 400);
  };
  const reset = async () => { if (!(await confirm('把所有旅程換回內建的原始資料？你在這台手機上的修改都會不見。', '重設'))) return open('settings');
    if (!seed.current) return flash('讀不到原始資料');
    commit(d => { d.trips = clone(seed.current.trips); d.deleted = []; }); flash('已重設'); go(''); };
  return html`<${Sheet} title="設定" onClose=${close}>
    ${C.cloudOn && html`<${AccountRow}/>`}
    <div class="grp">外觀</div>
    <div class="opts">${[['auto','跟隨系統'],['light','淺色'],['dark','深色']].map(([k, l]) => html`<button aria-pressed=${(prefs.theme || 'auto') === k} onClick=${() => setPrefs({ ...prefs, theme:k })}>${l}</button>`)}</div>
    ${C.cloudOn && html`<${CloudPanel}/>`}
    <div class="grp">資料</div>
    <div class="menu">
      <button onClick=${() => open('export', {})}><${Icon} n="save"/>匯出全部旅程</button>
      <button onClick=${() => open('import')}><${Icon} n="load"/>匯入旅程</button>
      <button onClick=${hardUpdate}><${Icon} n="load"/>更新到最新版</button>
      ${!C.cloudOn && html`<button class="dan" onClick=${reset}><${Icon} n="trash"/>重設為原始資料</button>`}
    </div>
    <p class="muted">${C.cloudOn ? `這支手機也存了一份（約 ${Math.round(size / 1024)} KB），沒網路時照樣能看。` : `資料存在這支手機的瀏覽器裡（約 ${Math.round(size / 1024)} KB），不會自動同步到其他裝置；換手機前先匯出。`}${data.trips.length} 趟旅程。</p>
    <p class="muted">加到主畫面：iPhone 用 Safari 的「分享 → 加入主畫面」，Android 用 Chrome 選單的「安裝應用程式」。</p>
  <//>`;
}
function ConfirmSheet({ msg, ok, res }) {
  const { close } = useApp();
  const done = v => { close(); res(v); };
  return html`<${Sheet} title="確認" onClose=${() => done(false)} footer=${html`<button class="btn" onClick=${() => done(false)}>取消</button><button class="btn pri" style="background:#B3412F;border-color:#B3412F" onClick=${() => done(true)}>${ok}</button>`}>
    <p style="margin:4px 0 8px;line-height:1.75">${msg}</p><//>`;
}
const SHEETS = { newer:NewerSheet, daynote:DayNoteSheet, entry:EntrySheet, jbackup:JBackupSheet, cover:CoverSheet, day:DaySheet, stop:StopSheet, check:CheckSheet, section:SectionSheet, tripmenu:TripMenu, export:ExportSheet, import:ImportSheet, settings:Settings, confirm:ConfirmSheet, profile:ProfileSheet, activity:ActivitySheet };

render(html`<${App}/>`, document.getElementById('app'));

if ('serviceWorker' in navigator && location.protocol === 'https:' && !/claude|anthropic/.test(location.hostname)) {
  try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {}
}
