/** Procedural sample photo and the graphite-tile QR art used on the cover. */

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeBack = (t) => { const c = 1.35; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let photoSeq = 100;

/** Dusk mountain scene drawn in code: a dark, busy photo that really does hurt QR reading. */
export function makeSamplePhoto() {
  const S = 1400, r = rng(11);
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, S * 0.8);
  sky.addColorStop(0, '#070e1b'); sky.addColorStop(0.42, '#12304b'); sky.addColorStop(0.72, '#3b6068'); sky.addColorStop(1, '#d08a4f');
  g.fillStyle = sky; g.fillRect(0, 0, S, S);
  const sun = g.createRadialGradient(S * 0.66, S * 0.6, 0, S * 0.66, S * 0.6, S * 0.5);
  sun.addColorStop(0, 'rgba(255,214,150,0.95)'); sun.addColorStop(0.25, 'rgba(255,160,90,0.55)'); sun.addColorStop(1, 'rgba(255,120,70,0)');
  g.fillStyle = sun; g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(255,255,255,0.8)';
  for (let i = 0; i < 90; i++) { const y = r() * S * 0.4; g.globalAlpha = 0.15 + r() * 0.6 * (1 - y / (S * 0.4)); g.fillRect(r() * S, y, 1.6, 1.6); }
  g.globalAlpha = 1;
  const layers = [
    { base: 0.58, amp: 0.1, col: '#2c4c5c', mist: 0.22 },
    { base: 0.66, amp: 0.12, col: '#1d3745', mist: 0.2 },
    { base: 0.75, amp: 0.13, col: '#10222d', mist: 0.18 },
    { base: 0.86, amp: 0.1, col: '#08131a', mist: 0.1 },
    { base: 0.96, amp: 0.07, col: '#03080c', mist: 0 },
  ];
  layers.forEach((L, li) => {
    const ph = [r() * 6, r() * 6, r() * 6, r() * 6];
    g.beginPath(); g.moveTo(0, S);
    for (let x = 0; x <= S; x += 4) {
      const u = x / S;
      const y = L.base + L.amp * (0.5 * Math.sin(u * 5 + ph[0]) + 0.28 * Math.sin(u * 11 + ph[1]) + 0.15 * Math.sin(u * 23 + ph[2]) + 0.07 * Math.sin(u * 47 + ph[3]));
      g.lineTo(x, y * S);
    }
    g.lineTo(S, S); g.closePath(); g.fillStyle = L.col; g.fill();
    if (L.mist) {
      const m = g.createLinearGradient(0, (L.base - 0.06) * S, 0, (L.base + 0.12) * S);
      m.addColorStop(0, 'rgba(210,225,235,0)'); m.addColorStop(0.5, `rgba(210,225,235,${L.mist})`); m.addColorStop(1, 'rgba(210,225,235,0)');
      g.fillStyle = m; g.fillRect(0, (L.base - 0.06) * S, S, 0.2 * S);
    }
  });
  g.fillStyle = 'rgba(255,255,255,0.035)';
  for (let i = 0; i < 9000; i++) g.fillRect(r() * S, r() * S, 1.4, 1.4);
  let url = null;
  return {
    id: ++photoSeq, img: c, w: S, h: S, sample: true,
    get url() { return url || (url = c.toDataURL('image/jpeg', 0.88)); },
  };
}

/* ---------- Cover art: QR as graphite and cold-metal tiles ---------- */
export function createArt(qr, seed = 7) {
  const n = qr.n, r = rng(seed);
  const gx = Math.ceil(n / 4), G = gx * gx;
  const order = Array.from({ length: G }, (_, i) => i);
  for (let i = G - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const rank = new Float32Array(G);
  order.forEach((g, i) => { rank[g] = i / (G - 1); });
  const start = new Float32Array(n * n), flash = new Uint8Array(n * n), accent = new Uint8Array(n * n);
  const fin = (x, y) => (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x, g = Math.floor(y / 4) * gx + Math.floor(x / 4);
      start[i] = fin(x, y) ? r() * 0.08 : 0.1 + rank[g] * 0.5 + r() * 0.1;
      flash[i] = r() < 0.32 ? 1 : 0;
      accent[i] = qr.dark[i] ? (r() < 0.07 ? 1 : 0) : (r() < 0.02 ? 1 : 0);
    }
  }
  return { n, start, flash, accent };
}

function rrect(path, x, y, w, h, rad) {
  if (path.roundRect) path.roundRect(x, y, w, h, rad); else path.rect(x, y, w, h);
}

/**
 * st: { a: assembly 0-1, glow, alpha, shrink, pointer:{x,y} in cell units }
 * The board uses a one-cell margin, so unit = W / (n + 2).
 */
export function drawArt(ctx, W, qr, art, st = {}) {
  const { a = 1, glow = 1, alpha = 1, shrink = 1, pointer = null } = st;
  const n = qr.n, u = W / (n + 2), inset = u * 0.075, rad = u * 0.16;
  const isFin = (x, y) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(W / 2, W / 2); ctx.scale(shrink, shrink); ctx.translate(-W / 2, -W / 2);

  // soft emerald glow behind the three finder markers
  const gl = clamp(a * 3) * glow;
  if (gl > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      const cx = (fx + 1 + 3.5) * u, cy = (fy + 1 + 3.5) * u;
      const rg = ctx.createRadialGradient(cx, cy, u, cx, cy, u * 7.5);
      rg.addColorStop(0, `rgba(15,148,96,${0.2 * gl})`); rg.addColorStop(1, 'rgba(15,148,96,0)');
      ctx.fillStyle = rg; ctx.fillRect(cx - u * 8, cy - u * 8, u * 16, u * 16);
    }
    ctx.restore();
  }

  const gGraph = new Path2D(), gLit = new Path2D(), gFinder = new Path2D(), gHi = new Path2D(), gEdge = new Path2D();
  const cyan = [];
  const pr = 3.4;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const p = clamp((a - art.start[i]) / 0.3);
      if (p <= 0) continue;
      const e = clamp(easeBack(p), 0, 1.12);
      const sc = 0.5 + 0.5 * e;
      let lift = 0;
      if (pointer) {
        const d = Math.hypot(x + 0.5 - pointer.x, y + 0.5 - pointer.y);
        if (d < pr) lift = 1 - d / pr;
      }
      const s = (u - inset * 2) * sc * (1 + lift * 0.06);
      const cx = (x + 1.5) * u, cy = (y + 1.5) * u;
      const dark = qr.dark[i] === 1, f = isFin(x, y);
      const tx = cx - s / 2, ty = cy - s / 2;
      const target = dark ? (f ? gFinder : gLit) : gGraph;
      rrect(target, tx, ty, s, s, rad);
      if (dark) rrect(gHi, tx + s * 0.1, ty + s * 0.06, s * 0.8, Math.max(1, s * 0.07), 1);
      else rrect(gEdge, tx + 0.5, ty + 0.5, s - 1, s - 1, rad);
      let ca = 0;
      if (art.flash[i] && p > 0.55 && p < 1) ca = (1 - (p - 0.55) / 0.45) * 0.95;
      if (art.accent[i] && p >= 1) ca = Math.max(ca, 0.5);
      if (lift > 0) ca = Math.max(ca, lift * 0.95);
      if (ca > 0.02) cyan.push([tx, ty, s, ca]);
    }
  }
  ctx.fillStyle = '#16181c'; ctx.fill(gGraph);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = Math.max(1, u * 0.04); ctx.stroke(gEdge);
  const lg = ctx.createLinearGradient(0, 0, W, W);
  lg.addColorStop(0, '#ffffff'); lg.addColorStop(1, '#bcc3c9');
  ctx.fillStyle = lg; ctx.fill(gLit);
  const ng = ctx.createLinearGradient(0, 0, W, W);
  ng.addColorStop(0, '#2bc48a'); ng.addColorStop(1, '#0f9460');
  ctx.fillStyle = ng; ctx.fill(gFinder);
  ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.fill(gHi);
  if (cyan.length) {
    ctx.lineWidth = Math.max(1.5, u * 0.07);
    for (const [x, y, s, al] of cyan) {
      const p2 = new Path2D(); rrect(p2, x, y, s, s, rad);
      ctx.strokeStyle = `rgba(66,232,255,${al})`; ctx.stroke(p2);
    }
  }
  ctx.restore();
}
