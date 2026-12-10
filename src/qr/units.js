export const MIN_PX = 64;
export const MAX_PX = 8192;
export const PNG_PRESETS = [512, 1024, 2048, 4096];
export const PPI_PRESETS = [72, 150, 300, 600];

/** Pixels needed to print `cm` centimetres at `ppi` pixels per inch (full printed area). */
export const cmToPx = (cm, ppi) => Math.round((cm / 2.54) * ppi);

/** @returns {{ok:true, px:number} | {ok:false}} */
export function parsePx(raw) {
  const s = String(raw).trim();
  if (!/^\d{2,5}$/.test(s)) return { ok: false };
  const px = parseInt(s, 10);
  return px >= MIN_PX && px <= MAX_PX ? { ok: true, px } : { ok: false };
}

/** Decimal number with comma or dot. */
export function parseNum(raw) {
  const n = parseFloat(String(raw).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
