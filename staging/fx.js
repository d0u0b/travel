/* Falling effects drawn on a canvas: maple, ginkgo, sakura, snow, rain.
   startFx(canvas, kind, { mode:'bg'|'hero' }) → stop() */
export const FX = { none:'不要', momiji:'楓葉', ginkgo:'銀杏', sakura:'櫻花', snow:'雪', rain:'雨絲' };

const SPR = 128;
const reduce = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
  r = Math.min(255, Math.round(r * k)); g = Math.min(255, Math.round(g * k)); b = Math.min(255, Math.round(b * k));
  return `rgb(${r},${g},${b})`;
}
function canvas() { const c = document.createElement('canvas'); c.width = c.height = SPR; return [c, c.getContext('2d')]; }

/* Japanese maple: seven serrated lobes cut deep toward the centre */
const LOBES = [[0,1],[-38,.92],[38,.92],[-76,.74],[76,.74],[-118,.42],[118,.42]];
function lobe(g, L, w) {
  const teeth = 9, pts = [];
  for (let i = 0; i <= teeth * 2; i++) {
    const t = i / (teeth * 2);
    const hw = w * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.08)), .85) * (1 - t * .35);
    const tooth = (t > .25 && t < .97 && i % 2 === 1) ? w * .16 * (1 - t * .5) : 0;
    pts.push([hw + tooth, -t * L]);
  }
  g.moveTo(0, 0); pts.forEach(p => g.lineTo(-p[0], p[1])); g.lineTo(0, -L * 1.04);
  for (let b = pts.length - 1; b >= 0; b--) g.lineTo(pts[b][0], pts[b][1]);
  g.closePath();
}
function maple(base, inner, v) {
  const [c, g] = canvas(), R = SPR * .42;
  g.translate(SPR / 2, SPR * .56);
  g.strokeStyle = shade(base, .72); g.lineWidth = SPR * .018; g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(SPR * .02, R * .35, -SPR * .03, R * .6); g.stroke();
  const gr = g.createRadialGradient(0, 0, R * .05, 0, 0, R);
  gr.addColorStop(0, inner); gr.addColorStop(.55, base); gr.addColorStop(1, shade(base, .9));
  g.fillStyle = gr; g.beginPath();
  LOBES.forEach(l => { g.save(); g.rotate((l[0] + (v - 1) * 3) * Math.PI / 180); lobe(g, R * l[1], R * .2 * (l[1] > .5 ? 1 : .9)); g.restore(); });
  g.fill();
  g.strokeStyle = shade(base, .78); g.globalAlpha = .45; g.lineWidth = SPR * .008;
  LOBES.forEach(l => { g.save(); g.rotate((l[0] + (v - 1) * 3) * Math.PI / 180); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -R * l[1] * .92); g.stroke(); g.restore(); });
  return c;
}
function ginkgo(base, inner) {
  const [c, g] = canvas(), R = SPR * .42;
  g.translate(SPR / 2, SPR * .62);
  g.strokeStyle = shade(base, .7); g.lineWidth = SPR * .02; g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, -R * .05); g.lineTo(0, R * .55); g.stroke();
  const gr = g.createRadialGradient(0, 0, R * .1, 0, -R * .5, R);
  gr.addColorStop(0, inner); gr.addColorStop(1, base);
  g.fillStyle = gr; g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(-R * .95, -R * .62);
  g.quadraticCurveTo(-R * .6, -R * 1.05, -R * .1, -R * .95);
  g.lineTo(0, -R * .72);
  g.lineTo(R * .1, -R * .95);
  g.quadraticCurveTo(R * .6, -R * 1.05, R * .95, -R * .62);
  g.closePath(); g.fill();
  g.strokeStyle = shade(base, .85); g.globalAlpha = .35; g.lineWidth = SPR * .006;
  for (let a = -50; a <= 50; a += 12.5) { const r = a * Math.PI / 180; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(r) * R * .85, -Math.cos(r) * R * .85); g.stroke(); }
  return c;
}
function petal(base, inner) {
  const [c, g] = canvas(), R = SPR * .42;
  g.translate(SPR / 2, SPR / 2);
  const gr = g.createLinearGradient(0, R * .6, 0, -R * .8);
  gr.addColorStop(0, inner); gr.addColorStop(1, base);
  g.fillStyle = gr; g.beginPath();
  g.moveTo(0, R * .62);
  g.bezierCurveTo(-R * .62, R * .2, -R * .58, -R * .62, -R * .16, -R * .78);
  g.lineTo(0, -R * .56); g.lineTo(R * .16, -R * .78);
  g.bezierCurveTo(R * .58, -R * .62, R * .62, R * .2, 0, R * .62);
  g.fill();
  return c;
}
function flake() {
  const [c, g] = canvas();
  const gr = g.createRadialGradient(SPR / 2, SPR / 2, 0, SPR / 2, SPR / 2, SPR / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.45, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, SPR, SPR);
  return c;
}
function sprites(kind) {
  if (kind === 'momiji') return [maple('#B9483A', '#D0733A', 0), maple('#8E3436', '#B9483A', 1), maple('#D0733A', '#C4973F', 2), maple('#C4973F', '#F3D79A', 1), maple('#B9483A', '#C4973F', 2), maple('#8E3436', '#D0733A', 0)];
  if (kind === 'ginkgo') return [ginkgo('#D9A42A', '#F2D06B'), ginkgo('#E3B53C', '#F7E08F'), ginkgo('#C99A2E', '#EBC65A'), ginkgo('#B88B26', '#E3B53C')];
  if (kind === 'sakura') return [petal('#F2B3C2', '#FBE3E8'), petal('#EDA2B5', '#F9D5DE'), petal('#F6C6D0', '#FFF1F3'), petal('#E58FA6', '#F6C6D0')];
  if (kind === 'snow') return [flake()];
  return [];
}

export function startFx(cv, kind, opt = {}) {
  if (!cv || !cv.getContext || !kind || kind === 'none' || reduce()) return () => {};
  const hero = opt.mode === 'hero';
  const ctx = cv.getContext('2d'), spr = sprites(kind);
  let W = 0, H = 0, items = [], raf = 0, t = 0, alive = true;
  function make(initial) {
    const y = initial ? Math.random() * H : -30 - Math.random() * H * .3;
    if (kind === 'rain') return { x: Math.random() * (W + 80), y, len: 10 + Math.random() * 14, vy: 7 + Math.random() * 5, a: .12 + Math.random() * .2 };
    if (kind === 'snow') return { x: Math.random() * W, y, s: (hero ? 3 : 4) + Math.random() * (hero ? 5 : 7), vy: .35 + Math.random() * .6, ph: Math.random() * 6.3, amp: .3 + Math.random() * .6, a: .55 + Math.random() * .4 };
    const s = (kind === 'sakura' ? 9 : 14) + Math.random() * (kind === 'sakura' ? 9 : hero ? 14 : 20);
    return { x: Math.random() * W, y, s, rot: Math.random() * 6.3, vr: (Math.random() - .5) * .014, vy: (kind === 'sakura' ? .35 : .25) + Math.random() * .45,
      ph: Math.random() * 6.3, amp: .5 + Math.random() * .9, flip: Math.random() * 6.3, fs: .008 + Math.random() * .016, k: Math.floor(Math.random() * spr.length), a: hero ? .75 + Math.random() * .25 : .45 + Math.random() * .35 };
  }
  function count() {
    const base = kind === 'rain' ? W / 9 : kind === 'snow' ? W / 18 : W / 70;
    return Math.round(Math.max(hero ? 5 : 7, Math.min(kind === 'rain' ? 90 : kind === 'snow' ? 50 : hero ? 9 : 16, base)));
  }
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = hero ? cv.getBoundingClientRect() : { width: innerWidth, height: innerHeight };
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = count(); while (items.length < n) items.push(make(true)); items.length = n;
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    if (kind === 'rain') {
      ctx.lineCap = 'round'; ctx.lineWidth = 1.1;
      const col = hero || document.documentElement.matches('[data-theme=dark]') || (matchMedia('(prefers-color-scheme: dark)').matches && !document.documentElement.matches('[data-theme=light]')) ? '220,230,240' : '90,110,135';
      items.forEach(p => { ctx.strokeStyle = `rgba(${col},${p.a})`; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.len * .18, p.y + p.len); ctx.stroke(); });
      return;
    }
    items.forEach(p => {
      const sp = spr[p.k || 0]; if (!sp) return;
      ctx.save(); ctx.translate(p.x, p.y);
      if (kind === 'snow') { ctx.globalAlpha = p.a * (hero ? 1 : .9); ctx.drawImage(sp, -p.s, -p.s, p.s * 2, p.s * 2); ctx.restore(); return; }
      const fx = Math.cos(p.flip); ctx.rotate(p.rot);
      ctx.scale((Math.abs(fx) < .12 ? .12 * Math.sign(fx || 1) : fx) * p.s / SPR * 1.9, p.s / SPR * 1.9);
      ctx.globalAlpha = p.a * (.75 + .25 * Math.abs(fx));
      ctx.drawImage(sp, -SPR / 2, -SPR / 2); ctx.restore();
    });
  }
  function step() {
    if (!alive) return;
    t++;
    items.forEach((p, i) => {
      if (kind === 'rain') { p.y += p.vy; p.x -= p.vy * .18; if (p.y > H + 20) items[i] = make(false); return; }
      if (kind === 'snow') { p.y += p.vy; p.x += Math.sin(t * .01 + p.ph) * p.amp * .4; if (p.y > H + 10) items[i] = make(false); return; }
      p.y += p.vy; p.x += Math.sin(t * .012 + p.ph) * p.amp * .5 + .12; p.rot += p.vr; p.flip += p.fs;
      if (p.y > H + 40 || p.x > W + 40) items[i] = make(false);
    });
    draw(); raf = requestAnimationFrame(step);
  }
  const ro = hero && window.ResizeObserver ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(cv); else addEventListener('resize', resize);
  const vis = () => { cancelAnimationFrame(raf); if (!document.hidden && alive) raf = requestAnimationFrame(step); };
  document.addEventListener('visibilitychange', vis);
  resize(); raf = requestAnimationFrame(step);
  return () => { alive = false; cancelAnimationFrame(raf); if (ro) ro.disconnect(); else removeEventListener('resize', resize); document.removeEventListener('visibilitychange', vis); };
}
