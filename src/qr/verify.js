/**
 * Reading tests on the final composition. A result is only ever "ok" when the decoded
 * text equals the encoded content. Every result carries the size and version it was tested at.
 */
import { createModel, renderToCanvas, buildScene, sceneToSvg, layout } from './compose.js';
import { decodeImageData } from './decode.js';

export const TEST_CAP = 2048;

const grab = (canvas) => canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);

/**
 * Decodes a canvas in two views: the full-size composition and a half-size copy
 * (a smaller print, or a camera that softens the image).
 *   ok       both views decode to the expected content
 *   fragile  only one of the two views decodes
 *   fail     neither view decodes (or the decoded content is different)
 */
export async function readCanvas(canvas, expected) {
  const t0 = performance.now();
  const a = await decodeImageData(grab(canvas));
  const s2 = Math.max(48, Math.round(canvas.width * 0.5));
  const c2 = document.createElement('canvas');
  c2.width = c2.height = s2;
  const x2 = c2.getContext('2d', { willReadFrequently: true });
  x2.imageSmoothingQuality = 'high';
  x2.drawImage(canvas, 0, 0, s2, s2);
  const b = await decodeImageData(grab(c2));
  const full = a === expected, half = b === expected;
  return {
    status: full && half ? 'ok' : full || half ? 'fragile' : 'fail',
    full, half,
    wrong: (a != null && a !== expected) || (b != null && b !== expected),
    ms: Math.round(performance.now() - t0),
  };
}

export async function readTest(model, size, expected, opts) {
  const canvas = renderToCanvas(model, size);
  const r = await readCanvas(canvas, expected, opts);
  const L = layout(model.qr.n, size, model.design.qrScale / 100);
  return { ...r, size, unit: L.unit, n: model.qr.n, version: model.qr.version, level: model.qr.level };
}

/** Test at the chosen file resolution (capped for speed; the design scales without change). */
export async function verifyDesign(text, design, size) {
  const model = createModel(text, design);
  const tested = Math.min(size, TEST_CAP);
  const r = await readTest(model, tested, text);
  return { ...r, requested: size, capped: tested < size };
}

/** Rasterises the real SVG output (photo and logo embedded) and decodes it. */
export async function verifySvg(model, size, expected) {
  const tested = Math.min(size, TEST_CAP);
  const svg = sceneToSvg(buildScene(model, tested), model);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = tested;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, tested, tested);
    const r = await readCanvas(c, expected);
    return { ...r, size: tested, requested: size, capped: tested < size };
  } finally { URL.revokeObjectURL(url); }
}
