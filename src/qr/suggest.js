/**
 * Looks for a separate "suggested" version of the design that decodes. The destination and
 * the photo are never changed. Order of attempts, smallest change first:
 *   1. photo intensity and the light layer behind the pattern,
 *   2. higher-contrast colours (combined with a calmer photo),
 *   3. the strongest combination of both.
 * Every candidate is verified before it is offered: full + half-size decode at the chosen size
 * and at a smaller and a larger neighbouring size, so a design that only passes by a hair at one
 * exact size (and would flip between renderers or after a small resize) is not offered.
 */
import { createModel, defaultDesign, layout } from './compose.js';
import { readTest, TEST_CAP } from './verify.js';
import { mix, luminance } from './color.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const uniq = (a) => [...new Set(a)];

function contrastPatch(d, k) {
  const inverted = luminance(d.fg) > luminance(d.bg);
  const toward = inverted ? '#FFFFFF' : '#000000';
  const away = inverted ? '#000000' : '#FFFFFF';
  const p = { fg: mix(d.fg, toward, k), bg: mix(d.bg, away, k) };
  if (d.gradient) p.fg2 = mix(d.fg2, toward, k);
  return p;
}

const differs = (d, p) => Object.keys(p).some((k) => String(d[k]).toLowerCase() !== String(p[k]).toLowerCase());

export function buildCandidates(d) {
  const out = [];
  if (d.photo) {
    const I0 = d.photoIntensity, V0 = d.veil;
    const Is = uniq([I0, I0 * 0.85, I0 * 0.7, I0 * 0.55, I0 * 0.42, 30].map(Math.round)).filter((i) => i <= I0 && i >= 25);
    const Vs = uniq([V0, 25, 40, 55, 70, 85]).filter((v) => v >= V0);
    const combos = [];
    for (const i of Is) for (const v of Vs) {
      if (i === I0 && v === V0) continue;
      combos.push({ patch: { photoIntensity: i, veil: v }, cost: ((I0 - i) / 100) * 1.0 + ((v - V0) / 100) * 1.1 });
    }
    combos.sort((a, b) => a.cost - b.cost);
    out.push(...combos.slice(0, 10));
    for (const k of [0.5, 0.8, 1]) {
      const c = contrastPatch(d, k);
      if (differs(d, c)) out.push({ patch: { ...c, photoIntensity: Math.min(I0, 55), veil: Math.max(V0, 45) } });
    }
    const c = contrastPatch(d, 1);
    out.push({ patch: { ...c, photoIntensity: Math.min(I0, 30), veil: Math.max(V0, 80) } });
  } else {
    for (const k of [0.4, 0.7, 1]) {
      const c = contrastPatch(d, k);
      if (differs(d, c)) out.push({ patch: c });
    }
  }
  return out;
}

export function describeChanges(d, patch) {
  return Object.keys(patch).filter((k) => String(d[k]).toLowerCase() !== String(patch[k]).toLowerCase())
    .map((k) => ({ key: k, from: d[k], to: patch[k] }));
}

/**
 * @returns {Promise<null | {found:true, patch, changes, result} | {found:false, reason:'size'|'none'}>}
 * null means the search was cancelled.
 */
export async function findAdjustment(text, design, size, { isCancelled = () => false, onStep = () => {} } = {}) {
  const probe = Math.min(size, 1024);
  const ideal = { ...defaultDesign(), qrScale: design.qrScale };
  const base = await readTest(createModel(text, ideal), probe, text);
  if (base.status !== 'ok') return { found: false, reason: 'size', unit: base.unit };

  const target = Math.min(size, TEST_CAP);
  const around = uniq([target, Math.round(target * 0.62), Math.min(TEST_CAP, Math.round(target * 1.45))]).filter((s) => s >= 96);
  const list = buildCandidates(design);
  let i = 0;
  for (const c of list) {
    if (isCancelled()) return null;
    onStep(++i, list.length);
    const model = createModel(text, { ...design, ...c.patch });
    const r = await readTest(model, probe, text);
    if (r.status === 'ok') {
      let atTarget = target === probe ? r : null, good = true;
      for (const s of around) {
        if (s === probe && target === probe) continue;
        const x = await readTest(model, s, text);
        if (s === target) atTarget = x;
        if (x.status !== 'ok') { good = false; break; }
        if (isCancelled()) return null;
      }
      if (good && atTarget) {
        return { found: true, patch: c.patch, changes: describeChanges(design, c.patch), result: { ...atTarget, requested: size, capped: target < size } };
      }
    }
    await tick();
  }
  return { found: false, reason: 'none', unit: layout(createModel(text, design).qr.n, probe, design.qrScale / 100).unit };
}
