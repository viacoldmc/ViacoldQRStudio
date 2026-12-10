/**
 * Page-wide reticle drawn on a fixed canvas. Its pitch equals the cover QR's module size, so the
 * grid, the giant QR and the layout all share one lattice. During the intro it also draws the
 * three emerald corner brackets, the tiles that snap in by groups and the scan that builds the header.
 */
import { clamp, easeOut, smooth, rng } from './art.js';

export function createBg(canvas) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, u = 20, ox = 0, oy = 0, decor = [], fins = [], hdr = 64, anchor = null;
  let t = null; // intro time in seconds, or null once settled

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (anchor) setAnchor(anchor);
    else draw();
  }

  /** anchor: { x, y, u, n, exclude: [{left, top, right, bottom}], hdr } */
  function setAnchor(a) {
    anchor = a; u = Math.max(8, a.u); hdr = a.hdr || 64;
    ox = ((a.x % u) + u) % u - u; oy = ((a.y % u) + u) % u - u;
    const r = rng(3), ex = a.exclude || [];
    const hit = (x, y) => ex.some((e) => x + u > e.left - 12 && x < e.right + 12 && y + u > e.top - 12 && y < e.bottom + 12);
    decor = [];
    for (let y = oy; y < H + u; y += u) {
      for (let x = ox; x < W + u; x += u) {
        const roll = r(), start = r() * 0.75, flash = r() < 0.3, acc = r() < 0.1;
        if (roll < 0.03 && y > hdr && !hit(x, y)) decor.push({ x, y, start, flash, acc });
      }
    }
    const s = 7 * u;
    fins = [[0, 0], [a.n - 7, 0], [0, a.n - 7]].map(([fx, fy]) => ({ x: a.x + (fx + 1) * u, y: a.y + (fy + 1) * u, s }));
    draw();
  }

  function setTime(v) { t = v; draw(); }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const intro = t != null;
    const ga = intro ? easeOut(clamp(t / 0.5)) : 1;
    if (!anchor) return;

    // reticle lines
    const minor = new Path2D(), major = new Path2D();
    const x0 = anchor.x, y0 = anchor.y;
    for (let x = ox, i = Math.round((ox - x0) / u); x < W + u; x += u, i++) {
      const px = Math.round(x) + 0.5;
      (((i % 4) + 4) % 4 === 0 ? major : minor).moveTo(px, 0), (((i % 4) + 4) % 4 === 0 ? major : minor).lineTo(px, H);
    }
    for (let y = oy, j = Math.round((oy - y0) / u); y < H + u; y += u, j++) {
      const py = Math.round(y) + 0.5;
      (((j % 4) + 4) % 4 === 0 ? major : minor).moveTo(0, py), (((j % 4) + 4) % 4 === 0 ? major : minor).lineTo(W, py);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(242,244,245,${0.03 * ga})`; ctx.stroke(minor);
    ctx.strokeStyle = `rgba(242,244,245,${0.062 * ga})`; ctx.stroke(major);

    // tiles that snap into the reticle by groups
    const a = intro ? clamp((t - 0.5) / 0.9) : 1;
    for (const d of decor) {
      const p = clamp((a - d.start) / 0.25);
      if (p <= 0) continue;
      const s = (u - 4) * (0.6 + 0.4 * p), c = d.x + u / 2, m = d.y + u / 2;
      ctx.fillStyle = `rgba(37,40,44,${0.6 * p})`;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(c - s / 2, m - s / 2, s, s, u * 0.16) : ctx.rect(c - s / 2, m - s / 2, s, s); ctx.fill();
      let ca = 0;
      if (d.flash && p > 0.5 && p < 1) ca = 0.9 * (1 - (p - 0.5) / 0.5);
      if (d.acc && p >= 1) ca = 0.32;
      if (ca > 0.02) { ctx.strokeStyle = `rgba(66,232,255,${ca})`; ctx.lineWidth = 1.5; ctx.stroke(); }
    }

    if (!intro) return;

    // header band built by a scan of cyan cells
    if (t > 1.35 && t < 2.5) {
      const front = clamp((t - 1.4) / 0.9) * (W + u * 9), trail = u * 8;
      const rows = Math.ceil(hdr / u);
      ctx.lineWidth = 1.5;
      for (let r = 0; r < rows; r++) {
        const y = oy + u * Math.ceil((0 - oy) / u) + r * u;
        for (let x = ox; x < W; x += u) {
          const d = front - x;
          if (d < 0 || d > trail) continue;
          const al = (1 - d / trail) * (1 - smooth(2.1, 2.5, t));
          ctx.fillStyle = `rgba(66,232,255,${al * 0.09})`; ctx.fillRect(x + 2, y + 2, u - 4, u - 4);
          ctx.strokeStyle = `rgba(66,232,255,${al * 0.75})`; ctx.strokeRect(x + 2, y + 2, u - 4, u - 4);
        }
      }
    }

    // three emerald brackets define the lattice, then hand over to the QR markers
    if (t < 1.05) {
      const out = Math.min(W, H) * 0.4;
      fins.forEach((f, k) => {
        const e = easeOut(clamp((t - k * 0.07) / 0.42));
        const fade = 1 - smooth(0.62, 1.0, t);
        const al = e * fade;
        if (al <= 0.01) return;
        const cx = f.x + f.s / 2, cy = f.y + f.s / 2;
        const dx = Math.sign(cx - W / 2) || 1, dy = Math.sign(cy - H / 2) || 1;
        const sc = 1 + (1 - e) * 0.8;
        ctx.save();
        ctx.translate(cx + dx * (1 - e) * out, cy + dy * (1 - e) * out);
        ctx.scale(sc, sc);
        const h = f.s / 2, arm = f.s * 0.36, th = u * 0.55;
        ctx.shadowColor = `rgba(15,148,96,${0.8 * al})`; ctx.shadowBlur = 18;
        ctx.fillStyle = `rgba(15,148,96,${al})`;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const px = sx * h, py = sy * h;
          ctx.fillRect(sx < 0 ? px : px - arm, sy < 0 ? py : py - th, arm, th);
          ctx.fillRect(sx < 0 ? px : px - th, sy < 0 ? py : py - arm, th, arm);
        }
        ctx.restore();
      });
    }
  }

  return { resize, setAnchor, setTime, draw, get pitch() { return u; } };
}
