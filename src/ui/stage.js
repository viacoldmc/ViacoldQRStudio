/**
 * Scroll choreography. One canvas ("fly") holds the QR for the whole page:
 *   cover slot  →  label slot (photo revealed between modules)  →  editor preview slot.
 * It always interpolates between the live rectangles of those slots and falls back to static
 * canvases without motion.
 *
 * Time-based chapters: the scroll position only decides which chapter is "on" (with a little
 * hysteresis so it never flickers at a threshold). Each chapter then plays on its own clock, so a
 * slow scroller and a fling end in the same place, and nothing is ever left half-drawn.
 *   hd  cover → label (copy swap and the QR flying to the label)
 *   rv  the photo showing between the modules (starts once the label has arrived)
 *   de  label → editor preview (starts as the preview comes into view)
 */
import { clamp, lerp, smooth, drawArt } from './art.js';
import { buildScene, drawScene, layout } from '../qr/compose.js';

const $ = (id) => document.getElementById(id);

/** Seconds a chapter takes to run 0 → 1 (and 1 → 0 when you scroll back). */
const RUN = { hd: 1.25, rv: 1.4, de: 0.95 };
const KEYS = Object.keys(RUN);

export function createStage({ qr, art }) {
  const root = document.documentElement;
  const el = {
    scene: $('top'), stage: $('stage'), heroCopy: $('heroCopy'), demoCopy: $('demoCopy'), label: $('label'),
    slotHero: $('slotHero'), slotDemo: $('slotDemo'), slotEditor: $('slotEditor'), fly: $('fly'), flyCanvas: $('flyCanvas'),
    heroStatic: $('heroStatic'), demoStatic: $('demoStatic'), header: $('siteHeader'),
  };
  const motion = () => root.classList.contains('motion');
  const fctx = el.flyCanvas.getContext('2d');
  const M = { sceneTop: 0, sceneH: 1, vh: 1 };
  let B = 1000, dpr = 1, raf = 0, intro = null, pointer = null;
  let models = null, variantMix = 0, variantTarget = 0, variantT0 = 0, variantFrom = 0;
  let last = { key: '' };
  const cur = { hd: 0, rv: 0, de: 0 };
  const on = { hd: false, rv: false, de: false };
  const aim = { hd: 0, rv: 0, de: 0 };
  let primed = false, lastT = 0;
  const listeners = [];

  const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const mixRect = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });

  function measure() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = el.scene.getBoundingClientRect();
    M.sceneTop = r.top + window.scrollY; M.sceneH = r.height; M.vh = window.innerHeight;
    const sw = el.slotHero.getBoundingClientRect().width || 600;
    const nb = clamp(Math.ceil(sw * dpr), 560, 1400);
    if (nb !== B || el.flyCanvas.width !== nb) {
      B = nb; el.flyCanvas.width = el.flyCanvas.height = B;
      el.fly.style.width = el.fly.style.height = B + 'px';
      last.key = '';
    }
    request();
  }

  /** Lattice for the page grid: slot position relative to the pinned stage. */
  function anchor() {
    const st = el.stage.getBoundingClientRect(), s = el.slotHero.getBoundingClientRect();
    const rel = (e) => { const b = e.getBoundingClientRect(); return { left: b.left - st.left, top: b.top - st.top, right: b.right - st.left, bottom: b.bottom - st.top }; };
    const slotRel = rel(el.slotHero);
    return {
      x: slotRel.left, y: slotRel.top, u: s.width / (qr.n + 2), n: qr.n, hdr: el.header.offsetHeight,
      exclude: [rel(el.heroCopy), rel(el.demoCopy), slotRel],
    };
  }

  function request() { if (!raf) raf = requestAnimationFrame(frame); }

  function setVariant(v, animate = true) {
    const target = v === 'suggested' ? 1 : 0;
    variantFrom = variantMix; variantTarget = target; variantT0 = performance.now();
    if (!animate || !motion()) { variantMix = target; variantFrom = target; }
    request();
  }

  function frame() {
    raf = 0;
    const now = performance.now();
    if (variantMix !== variantTarget) {
      const k = clamp((now - variantT0) / 380);
      const e = 1 - Math.pow(1 - k, 3);
      variantMix = k >= 1 ? variantTarget : lerp(variantFrom, variantTarget, e);
      if (variantMix !== variantTarget) request();
    }
    if (!motion()) { drawStatic(); return; }

    // 1) Scroll only picks the chapters that are on (thresholds are on/off, so there is a dead band).
    const y = window.scrollY, vh = M.vh;
    const p = clamp((y - M.sceneTop) / Math.max(1, M.sceneH - vh));
    const er = rect(el.slotEditor);
    on.hd = p > (on.hd ? 0.03 : 0.06);
    on.rv = p > (on.rv ? 0.24 : 0.3);
    on.de = er.w > 0 && er.y < vh * (on.de ? 0.97 : 0.9);
    const goal = {
      hd: on.hd || on.de ? 1 : 0,
      rv: (on.rv && cur.hd >= 0.8) || on.de ? 1 : 0,
      de: on.de ? 1 : 0,
    };
    Object.assign(aim, goal);

    // 2) Every chapter walks to its goal at a fixed speed. The first frame snaps (reload mid-page, #editor links).
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0;
    let moving = false;
    for (const k of KEYS) {
      if (!primed) cur[k] = goal[k];
      else if (cur[k] !== goal[k]) {
        const step = dt / RUN[k], d = goal[k] - cur[k];
        cur[k] = Math.abs(d) <= step ? goal[k] : cur[k] + Math.sign(d) * step;
      }
      if (cur[k] !== goal[k]) moving = true;
    }
    primed = true;
    lastT = moving ? now : 0;
    if (moving) request();

    // 3) Everything drawn comes from the chapters, never from the scroll position.
    const { hd, rv, de } = cur;
    const s = el.stage.style;
    const hc = 1 - smooth(0, 0.35, hd);
    s.setProperty('--hc-o', hc.toFixed(3));
    s.setProperty('--hc-y', (-smooth(0, 0.5, hd) * 40).toFixed(1) + 'px');
    const lb = smooth(0.25, 0.8, hd);
    s.setProperty('--lb-o', lb.toFixed(3));
    s.setProperty('--lb-y', ((1 - lb) * 34).toFixed(1) + 'px');
    s.setProperty('--lb-s', (0.95 + 0.05 * lb).toFixed(3));
    s.setProperty('--lb-pe', lb > 0.6 ? 'auto' : 'none');
    const dc = smooth(0.55, 1, hd);
    s.setProperty('--dc-o', dc.toFixed(3));
    s.setProperty('--dc-y', ((1 - dc) * 26).toFixed(1) + 'px');
    s.setProperty('--dc-pe', dc > 0.6 ? 'auto' : 'none');

    const tHD = smooth(0, 1, hd);
    const reveal = smooth(0, 1, rv);
    const tDE = smooth(0, 1, de);
    const land = smooth(0.8, 1, tDE);
    el.slotEditor.style.setProperty('--land', land.toFixed(3));

    const visible = land < 1;
    root.classList.toggle('fly-on', visible);
    if (visible) {
      let r = mixRect(rect(el.slotHero), rect(el.slotDemo), tHD);
      if (tDE > 0) r = mixRect(r, rect(el.slotEditor), tDE);
      el.fly.style.transform = `translate3d(${r.x.toFixed(2)}px,${r.y.toFixed(2)}px,0) scale(${(r.w / B).toFixed(5)})`;
      el.fly.style.setProperty('--fo', (1 - land).toFixed(3));
      const key = [tHD.toFixed(3), reveal.toFixed(3), variantMix.toFixed(3), intro ? intro.a.toFixed(3) + intro.glow.toFixed(2) : 'x', pointer ? pointer.x.toFixed(1) + pointer.y.toFixed(1) : 'n', B].join('|');
      if (key !== last.key) { last.key = key; drawFly(tHD, reveal); }
    }
  }

  function drawFly(mix, reveal) {
    const ctx = fctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, B, B);
    if (mix < 0.999) {
      const L = layout(qr.n, B, 1);
      const ratio = (L.unit * (qr.n + 2)) / B;
      drawArt(ctx, B, qr, art, {
        a: intro ? intro.a : 1, glow: intro ? intro.glow : 1,
        alpha: 1 - smooth(0.45, 0.9, mix), shrink: lerp(1, ratio, smooth(0, 1, mix)),
        pointer: mix < 0.02 && !intro ? pointer : null,
      });
    }
    if (mix > 0.02 && models) {
      const ca = smooth(0.15, 0.7, mix);
      drawScene(ctx, buildScene(models.a, B), models.a, { alpha: ca, reveal });
      if (variantMix > 0.002) drawScene(ctx, buildScene(models.b, B), models.b, { alpha: ca * variantMix, reveal });
    }
  }

  function drawStatic() {
    for (const [cv, kind] of [[el.heroStatic, 'art'], [el.demoStatic, 'demo']]) {
      const w = Math.max(2, Math.round(cv.clientWidth * dpr));
      if (!cv.clientWidth) continue;
      if (cv.width !== w) { cv.width = cv.height = w; }
      const ctx = cv.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, w);
      if (kind === 'art') drawArt(ctx, w, qr, art, { a: 1, glow: 1 });
      else if (models) {
        drawScene(ctx, buildScene(models.a, w), models.a, { alpha: 1 });
        if (variantMix > 0.002) drawScene(ctx, buildScene(models.b, w), models.b, { alpha: variantMix });
      }
    }
  }

  function bind() {
    const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); listeners.push(() => t.removeEventListener(ev, fn, o)); };
    on(window, 'scroll', () => { if (motion()) request(); }, { passive: true });
    on(window, 'resize', () => { measure(); document.dispatchEvent(new CustomEvent('stage:resize')); });
    if ('ResizeObserver' in window) new ResizeObserver(() => { measure(); }).observe(el.stage);
    on(el.slotHero, 'pointermove', (e) => {
      if (!motion() || intro) return;
      const r = el.slotHero.getBoundingClientRect();
      pointer = { x: ((e.clientX - r.left) / r.width) * (qr.n + 2) - 1, y: ((e.clientY - r.top) / r.height) * (qr.n + 2) - 1 };
      request();
    });
    on(el.slotHero, 'pointerleave', () => { pointer = null; last.key = ''; request(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { measure(); document.dispatchEvent(new CustomEvent('stage:resize')); });
  }

  bind();
  measure();

  return {
    el, measure, request, anchor,
    setModels(a, b) { models = { a, b }; last.key = ''; request(); },
    setVariant,
    setIntro(v) { intro = v; last.key = ''; request(); },
    scrollToDemo() {
      if (motion()) window.scrollTo({ top: M.sceneTop + 0.5 * (M.sceneH - M.vh), behavior: 'smooth' });
      else el.label.scrollIntoView({ behavior: 'auto', block: 'center' });
    },
    redraw() { last.key = ''; request(); },
    /** Where each chapter is (0–1) and which are on. For tests and debugging. */
    state() { return { ...cur, goal: { ...aim }, moving: KEYS.some((k) => cur[k] !== aim[k]) }; },
  };
}
