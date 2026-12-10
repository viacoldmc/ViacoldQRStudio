/**
 * ~3 s intro that assembles the real interface (not a loader):
 *   0.0–0.5  three emerald brackets land where a QR's finder markers sit and define the reticle
 *   0.5–1.4  modules fill the reticle by groups; some snap in with a cyan edge, others become graphite surfaces
 *   1.4–2.3  the reticle builds the Viacold signature, the header and the giant QR; the headline rises
 *   2.3–3.0  glow settles, the primary button appears, the cover is ready
 * Runs once per session. Skip button + Esc + any scroll/touch finish it instantly and keep the UI usable.
 */
import { clamp, easeOut } from './art.js';

const KEY = 'qrs.intro';
export const INTRO_MS = 3000;

export function runIntro({ stage, bg, onDone }) {
  const root = document.documentElement;
  const intro = document.getElementById('intro');
  const skip = document.getElementById('skipIntro');
  const stageEl = stage.el.stage;
  let raf = 0, done = false, t0 = 0, guard = 0;

  try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* storage blocked */ }
  intro.hidden = false;
  intro.classList.add('on');
  stage.setIntro({ a: 0, glow: 1 });
  bg.setTime(0);
  try { skip.focus({ preventScroll: true }); } catch (e) { /* ignore */ }

  const words = () => Array.from(document.querySelectorAll('#heroTitle .wi'));

  function apply(t) {
    bg.setTime(t);
    const a = clamp((t - 0.5) / 0.9);
    const glow = 1 + 0.9 * easeOut(clamp((t - 1.0) / 1.3)) * (1 - clamp((t - 2.3) / 0.7));
    stage.setIntro({ a: easeOut(a), glow });
    const ws = words();
    ws.forEach((w, k) => w.style.setProperty('--p', easeOut(clamp((t - 1.5 - k * 0.09) / 0.5)).toFixed(3)));
    const st = stageEl.style;
    st.setProperty('--i-sub', clamp((t - 2.0) / 0.4).toFixed(3));
    st.setProperty('--i-cta', easeOut(clamp((t - 2.35) / 0.45)).toFixed(3));
    root.style.setProperty('--i-head', easeOut(clamp((t - 1.4) / 0.7)).toFixed(3));
  }

  function finish() {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(guard);
    const hadFocus = document.activeElement === skip;
    root.classList.remove('intro-run');
    document.querySelectorAll('#heroTitle .wi').forEach((w) => w.style.removeProperty('--p'));
    stageEl.style.removeProperty('--i-sub'); stageEl.style.removeProperty('--i-cta');
    root.style.removeProperty('--i-head');
    bg.setTime(null);
    stage.setIntro(null);
    intro.classList.remove('on');
    intro.hidden = true;
    off();
    if (hadFocus) { const c = document.getElementById('ctaMain'); if (c) c.focus({ preventScroll: true }); }
    if (onDone) onDone();
  }

  function tick(now) {
    if (done) return;
    if (!t0) t0 = now;
    const t = (now - t0) / 1000;
    if (t >= INTRO_MS / 1000) { finish(); return; }
    try { apply(t); } catch (e) { finish(); return; }
    raf = requestAnimationFrame(tick);
  }

  const onKey = (e) => { if (e.key === 'Escape') finish(); };
  const onUser = () => finish();
  skip.addEventListener('click', finish);
  document.addEventListener('keydown', onKey);
  window.addEventListener('wheel', onUser, { passive: true });
  window.addEventListener('touchmove', onUser, { passive: true });
  function off() {
    skip.removeEventListener('click', finish);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('wheel', onUser);
    window.removeEventListener('touchmove', onUser);
  }

  guard = setTimeout(finish, INTRO_MS + 1800); // if rAF is throttled (hidden tab) the page still opens
  apply(0);
  raf = requestAnimationFrame(tick);
  return { skip: finish };
}
