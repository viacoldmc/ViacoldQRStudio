/**
 * Product-label demo. Both versions are real compositions and both are decoded in the browser;
 * the chip under the label shows what those tests returned, nothing is scripted.
 */
import { createModel, defaultDesign } from '../qr/compose.js';
import { readTest } from '../qr/verify.js';
import { t } from '../i18n/index.js';

export const DEMO_SUGGESTED = { photoIntensity: 80, veil: 42 };

export function createDemo({ stage, photo, url }) {
  const $ = (id) => document.getElementById(id);
  const group = $('demoCompare'), chip = $('demoChip'), detail = $('demoDetail'), slot = $('slotDemo');
  const btns = Array.from(group.querySelectorAll('button'));
  const original = {
    ...defaultDesign(), qrScale: 100, shape: 'rounded', fill: 100, eye: 'rounded', fg: '#0B0C0E', bg: '#FFFFFF',
    photo, photoIntensity: 100, veil: 0, photoScale: 118, photoX: 16, photoY: 0,
  };
  const suggested = { ...original, ...DEMO_SUGGESTED };
  const models = { original: createModel(url, original), suggested: createModel(url, suggested) };
  const results = { original: null, suggested: null };
  let variant = 'original';

  stage.setModels(models.original, models.suggested);

  const stateText = { ok: 'r.ok', fail: 'r.fail', fragile: 'r.fragile', checking: 'r.testing' };

  function render() {
    const r = results[variant];
    const st = r ? r.status : 'checking';
    chip.dataset.state = st;
    chip.textContent = t(stateText[st]);
    if (!r) detail.textContent = '';
    else if (variant === 'suggested') detail.textContent = t('demo.changes', { a: original.photoIntensity, b: suggested.photoIntensity, c: original.veil, d: suggested.veil });
    else detail.textContent = `${r.n}×${r.n} · ${r.size} px`;
    group.dataset.v = variant;
    btns.forEach((b) => {
      const on = b.dataset.variant === variant;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }

  function set(v, focus) {
    variant = v;
    stage.setVariant(v);
    render();
    if (focus) btns.find((b) => b.dataset.variant === v).focus();
  }

  btns.forEach((b, i) => {
    b.addEventListener('click', () => set(b.dataset.variant));
    b.addEventListener('keydown', (e) => {
      if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        set(btns[(i + 1) % btns.length].dataset.variant, true);
      }
    });
  });
  slot.addEventListener('click', () => set(variant === 'original' ? 'suggested' : 'original'));
  document.addEventListener('langchange', render);
  render();

  async function test() {
    const out = {};
    for (const k of ['original', 'suggested']) {
      try { results[k] = await readTest(models[k], 640, url); } catch (e) { results[k] = { status: 'fail', n: models[k].qr.n, size: 640 }; }
      render();
    }
    return out;
  }
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 500));
  idle(() => test(), { timeout: 2500 });

  return { models, results, set, get variant() { return variant; }, test };
}
