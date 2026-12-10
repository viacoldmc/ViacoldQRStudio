/**
 * Composition engine. One geometry description (`buildScene`) feeds both the
 * canvas renderer (preview + PNG) and the SVG exporter, so every output is the same design.
 *
 * Layers, bottom to top:
 *   background → photo (clipped to the symbol) → light "contrast" layer →
 *   flat plates under functional patterns → modules + finder eyes → logo plate + logo.
 *
 * The QR area (symbol + 4-module quiet zone on every side) is centred in the canvas and
 * sized by `qrScale`, so the quiet zone can never be smaller than four modules.
 */
import { encode, hasCenterAlignment } from './matrix.js';

export const SHAPES = ['square', 'rounded', 'dot', 'diamond'];
export const EYES = ['square', 'rounded', 'circle', 'leaf'];
export const QUIET = 4;

export function defaultDesign() {
  return {
    fg: '#0B0C0E', bg: '#FFFFFF',
    gradient: false, fg2: '#1B2BD1', angle: 45,
    shape: 'square', fill: 100, eye: 'square',
    qrScale: 84,
    logo: null, logoScale: 20,
    photo: null, photoX: 0, photoY: 0, photoScale: 100, photoIntensity: 100, veil: 0,
  };
}

const f = (v) => { const r = Math.round(v * 1000) / 1000; return r === 0 ? 0 : r; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- path helpers (SVG path syntax; Path2D accepts the same strings) ---------- */
const P = {
  rect: (x, y, w, h) => `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z`,
  rr(x, y, w, h, [tl, tr, br, bl], ccw = false) {
    if (!ccw) {
      let s = `M${f(x + tl)} ${f(y)}H${f(x + w - tr)}`;
      if (tr) s += `A${f(tr)} ${f(tr)} 0 0 1 ${f(x + w)} ${f(y + tr)}`;
      s += `V${f(y + h - br)}`;
      if (br) s += `A${f(br)} ${f(br)} 0 0 1 ${f(x + w - br)} ${f(y + h)}`;
      s += `H${f(x + bl)}`;
      if (bl) s += `A${f(bl)} ${f(bl)} 0 0 1 ${f(x)} ${f(y + h - bl)}`;
      s += `V${f(y + tl)}`;
      if (tl) s += `A${f(tl)} ${f(tl)} 0 0 1 ${f(x + tl)} ${f(y)}`;
      return s + 'Z';
    }
    let s = `M${f(x + tl)} ${f(y)}`;
    if (tl) s += `A${f(tl)} ${f(tl)} 0 0 0 ${f(x)} ${f(y + tl)}`;
    s += `V${f(y + h - bl)}`;
    if (bl) s += `A${f(bl)} ${f(bl)} 0 0 0 ${f(x + bl)} ${f(y + h)}`;
    s += `H${f(x + w - br)}`;
    if (br) s += `A${f(br)} ${f(br)} 0 0 0 ${f(x + w)} ${f(y + h - br)}`;
    s += `V${f(y + tr)}`;
    if (tr) s += `A${f(tr)} ${f(tr)} 0 0 0 ${f(x + w - tr)} ${f(y)}`;
    return s + `H${f(x + tl)}Z`;
  },
  circle(cx, cy, r, ccw = false) {
    const k = ccw ? 0 : 1;
    return `M${f(cx - r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 ${k} ${f(cx + r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 ${k} ${f(cx - r)} ${f(cy)}Z`;
  },
};

const four = (v) => [v, v, v, v];

/** Finder "eye": outer ring, hole (opposite winding) and 3×3 core, as one non-zero-winding path. */
function eyePath(x, y, u, style) {
  const o = 7 * u, h = 5 * u, c = 3 * u;
  switch (style) {
    case 'rounded':
      return P.rr(x, y, o, o, four(1.9 * u)) + P.rr(x + u, y + u, h, h, four(1.0 * u), true) + P.rr(x + 2 * u, y + 2 * u, c, c, four(0.9 * u));
    case 'circle':
      return P.circle(x + 3.5 * u, y + 3.5 * u, 3.5 * u) + P.circle(x + 3.5 * u, y + 3.5 * u, 2.5 * u, true) + P.circle(x + 3.5 * u, y + 3.5 * u, 1.5 * u);
    case 'leaf':
      return P.rr(x, y, o, o, [3 * u, 0.5 * u, 3 * u, 0.5 * u]) + P.rr(x + u, y + u, h, h, [2 * u, 0.2 * u, 2 * u, 0.2 * u], true) + P.rr(x + 2 * u, y + 2 * u, c, c, [1.5 * u, 0.2 * u, 1.5 * u, 0.2 * u]);
    default:
      return P.rect(x, y, o, o) + `M${f(x + u)} ${f(y + u)}v${f(h)}h${f(h)}v${f(-h)}z` + P.rect(x + 2 * u, y + 2 * u, c, c);
  }
}

function modPath(shape, x, y, u, fill) {
  const s = u * fill, o = (u - s) / 2, cx = x + u / 2, cy = y + u / 2;
  if (shape === 'dot') return P.circle(cx, cy, s / 2);
  if (shape === 'diamond') {
    const h = s * 0.62;
    return `M${f(cx)} ${f(cy - h)}L${f(cx + h)} ${f(cy)}L${f(cx)} ${f(cy + h)}L${f(cx - h)} ${f(cy)}Z`;
  }
  if (shape === 'rounded') { const r = s * 0.3; return P.rr(x + o, y + o, s, s, four(r)); }
  return P.rect(x + o, y + o, s, s);
}

/* ---------- layout ---------- */
export function layout(n, size, qrScale) {
  const cells = n + QUIET * 2;
  const raw = (size * qrScale) / cells;
  let unit = raw;
  if (raw >= 2) { unit = Math.round(raw); if (unit * cells > size) unit = Math.floor(raw); }
  const area = unit * cells;
  const ax = raw >= 2 ? Math.round((size - area) / 2) : (size - area) / 2;
  const o = ax + QUIET * unit;
  return { unit, cells, area, ax, ox: o, oy: o, symbol: n * unit, size };
}

/** Square block of modules cleared for the logo; never touches finders, timing or format info. */
export function logoClear(qr, d) {
  if (!d.logo) return null;
  const n = qr.n;
  let lm = Math.round((d.logoScale / 100) * n);
  lm = Math.min(lm, Math.max(3, n - 18), Math.round(n * 0.3));
  if (hasCenterAlignment(qr.version)) lm = Math.max(lm, 5);
  lm = Math.max(3, lm);
  if (lm % 2 === 0) lm -= 1;
  const c0 = (n - lm) / 2;
  return { lm, c0, c1: c0 + lm };
}

/** Error-correction level required by the chosen features. */
export function wantedLevel(d) { return d.logo ? 'H' : d.photo ? 'Q' : 'M'; }

export function createModel(text, design) {
  return { qr: encode(text, wantedLevel(design)), design, text };
}

/* ---------- scene ---------- */
export function buildScene(model, size) {
  const { qr, design: d } = model;
  const n = qr.n;
  const L = layout(n, size, d.qrScale / 100);
  const { unit: u, ox, oy } = L;
  const fill = clamp(d.fill / 100, 0.5, 1);
  const clear = logoClear(qr, d);
  const mods = [], flat = [];
  const isFinder = (x, y) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);

  for (let y = 0; y < n; y++) {
    let run = -1;
    for (let x = 0; x <= n; x++) {
      const fn = x < n && qr.fn[y * n + x];
      if (fn && run < 0) run = x;
      if (!fn && run >= 0) { flat.push(P.rect(ox + run * u, oy + y * u, (x - run) * u, u)); run = -1; }
      if (x === n) break;
      const i = y * n + x;
      if (!qr.dark[i] || isFinder(x, y)) continue;
      if (clear && x >= clear.c0 && x < clear.c1 && y >= clear.c0 && y < clear.c1) continue;
      mods.push(modPath(d.shape, ox + x * u, oy + y * u, u, qr.fn[i] ? Math.max(fill, 0.94) : fill));
    }
  }
  for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) mods.push(eyePath(ox + fx * u, oy + fy * u, u, d.eye));

  const sym = { x: ox, y: oy, w: L.symbol, h: L.symbol };
  const sc = {
    size, bg: d.bg, unit: u, layout: L, symbol: sym,
    modules: mods.join(''), flat: '', photo: null, veil: 0, logo: null, paint: null,
  };

  if (d.photo) {
    const p = d.photo;
    const base = Math.max(sym.w / p.w, sym.h / p.h) * (d.photoScale / 100);
    const dw = p.w * base, dh = p.h * base;
    const mx = Math.max(0, (dw - sym.w) / 2), my = Math.max(0, (dh - sym.h) / 2);
    const cx = sym.x + sym.w / 2 + (d.photoX / 100) * mx;
    const cy = sym.y + sym.h / 2 + (d.photoY / 100) * my;
    sc.photo = { x: cx - dw / 2, y: cy - dh / 2, w: dw, h: dh, alpha: clamp(d.photoIntensity / 100, 0, 1) };
    sc.veil = clamp(d.veil / 100, 0, 1);
    sc.flat = flat.join('');
  }

  if (d.gradient) {
    const a = (d.angle * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a);
    const half = ((Math.abs(dx) + Math.abs(dy)) * sym.w) / 2;
    const cx = sym.x + sym.w / 2, cy = sym.y + sym.h / 2;
    sc.paint = { c1: d.fg, c2: d.fg2, x1: cx - dx * half, y1: cy - dy * half, x2: cx + dx * half, y2: cy + dy * half };
  } else sc.paint = { c1: d.fg };

  if (clear) {
    const px = ox + clear.c0 * u, pw = clear.lm * u;
    const box = pw * 0.8, lg = d.logo;
    const k = Math.min(box / lg.w, box / lg.h);
    const iw = lg.w * k, ih = lg.h * k;
    sc.logo = {
      plate: { x: px, y: px, w: pw, h: pw, r: pw * 0.2 },
      img: { x: px + (pw - iw) / 2, y: px + (pw - ih) / 2, w: iw, h: ih },
    };
  }
  return sc;
}

function revealPath(model, sc, r) {
  const { qr } = model, n = qr.n, u = sc.unit, { x: ox, y: oy } = sc.symbol;
  const out = [];
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.fn[y * n + x]) continue;
      const dist = (x + y) / (2 * (n - 1));
      const lp = clamp((r - dist * 0.6) / 0.4, 0, 1);
      if (lp <= 0) continue;
      const s = u * ease(lp), o = (u - s) / 2;
      out.push(P.rect(ox + x * u + o, oy + y * u + o, s, s));
    }
  }
  return out.join('');
}

/** Paints a scene on a canvas context. `opts.reveal` (0–1) animates the photo appearing between modules. */
export function drawScene(ctx, sc, model, opts = {}) {
  const d = model.design, A = opts.alpha ?? 1, rv = opts.reveal ?? 1;
  ctx.save();
  ctx.globalAlpha = A;
  ctx.fillStyle = sc.bg;
  ctx.fillRect(0, 0, sc.size, sc.size);
  if (sc.photo && d.photo && d.photo.img) {
    ctx.save();
    const clip = new Path2D();
    if (rv >= 1) clip.rect(sc.symbol.x, sc.symbol.y, sc.symbol.w, sc.symbol.h);
    else clip.addPath(new Path2D(revealPath(model, sc, rv)));
    ctx.clip(clip);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = A * sc.photo.alpha;
    ctx.drawImage(d.photo.img, sc.photo.x, sc.photo.y, sc.photo.w, sc.photo.h);
    if (sc.veil > 0) {
      ctx.globalAlpha = A * sc.veil;
      ctx.fillStyle = sc.bg;
      ctx.fillRect(sc.symbol.x, sc.symbol.y, sc.symbol.w, sc.symbol.h);
    }
    ctx.restore();
  }
  ctx.globalAlpha = A;
  if (sc.flat) { ctx.fillStyle = sc.bg; ctx.fill(new Path2D(sc.flat)); }
  const pt = sc.paint;
  if (pt.c2) {
    const g = ctx.createLinearGradient(pt.x1, pt.y1, pt.x2, pt.y2);
    g.addColorStop(0, pt.c1); g.addColorStop(1, pt.c2);
    ctx.fillStyle = g;
  } else ctx.fillStyle = pt.c1;
  ctx.fill(new Path2D(sc.modules));
  if (sc.logo && d.logo && d.logo.img) {
    const { plate: pl, img } = sc.logo;
    ctx.fillStyle = sc.bg;
    ctx.fill(new Path2D(P.rr(pl.x, pl.y, pl.w, pl.h, four(pl.r))));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(d.logo.img, img.x, img.y, img.w, img.h);
  }
  ctx.restore();
}

export function renderToCanvas(model, size, canvas) {
  const c = canvas || document.createElement('canvas');
  if (c.width !== size) c.width = size;
  if (c.height !== size) c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: !canvas });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  drawScene(ctx, buildScene(model, size), model);
  return c;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** SVG document with vector pattern; photo and logo are embedded as data URLs. */
export function sceneToSvg(sc, model, { title = 'QR code', width, height } = {}) {
  const d = model.design, S = sc.size, bg = sc.bg;
  let defs = '', body = `<rect width="${S}" height="${S}" fill="${bg}"/>`;
  if (sc.photo && d.photo && d.photo.url) {
    const s = sc.symbol, p = sc.photo;
    defs += `<clipPath id="qs-sym"><rect x="${f(s.x)}" y="${f(s.y)}" width="${f(s.w)}" height="${f(s.h)}"/></clipPath>`;
    body += `<g clip-path="url(#qs-sym)"><image xlink:href="${d.photo.url}" x="${f(p.x)}" y="${f(p.y)}" width="${f(p.w)}" height="${f(p.h)}" preserveAspectRatio="none" opacity="${f(p.alpha)}"/>`;
    if (sc.veil > 0) body += `<rect x="${f(s.x)}" y="${f(s.y)}" width="${f(s.w)}" height="${f(s.h)}" fill="${bg}" fill-opacity="${f(sc.veil)}"/>`;
    body += '</g>';
  }
  if (sc.flat) body += `<path d="${sc.flat}" fill="${bg}"/>`;
  const pt = sc.paint;
  let fillAttr = pt.c1;
  if (pt.c2) {
    defs += `<linearGradient id="qs-g" gradientUnits="userSpaceOnUse" x1="${f(pt.x1)}" y1="${f(pt.y1)}" x2="${f(pt.x2)}" y2="${f(pt.y2)}"><stop offset="0" stop-color="${pt.c1}"/><stop offset="1" stop-color="${pt.c2}"/></linearGradient>`;
    fillAttr = 'url(#qs-g)';
  }
  body += `<path d="${sc.modules}" fill="${fillAttr}"/>`;
  if (sc.logo && d.logo && d.logo.url) {
    const { plate: pl, img } = sc.logo;
    body += `<rect x="${f(pl.x)}" y="${f(pl.y)}" width="${f(pl.w)}" height="${f(pl.h)}" rx="${f(pl.r)}" fill="${bg}"/>`;
    body += `<image xlink:href="${d.logo.url}" x="${f(img.x)}" y="${f(img.y)}" width="${f(img.w)}" height="${f(img.h)}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${S} ${S}" width="${width || S}" height="${height || S}" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title>${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`;
}

/** Cache key that changes whenever anything affecting the output changes. */
export function designKey(d) {
  const o = { ...d, photo: d.photo ? d.photo.id : null, logo: d.logo ? d.logo.id : null };
  return JSON.stringify(o);
}
