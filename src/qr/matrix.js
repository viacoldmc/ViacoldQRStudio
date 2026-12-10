import qrcode from 'qrcode-generator';

const LEVELS = ['L', 'M', 'Q', 'H'];

/** Alignment pattern centre coordinates for a QR version (ISO 18004). */
export function alignmentPositions(version) {
  if (version === 1) return [];
  const size = version * 4 + 17;
  const num = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (num * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < num; pos -= step) out.splice(1, 0, pos);
  return out;
}

/** True when an alignment pattern sits exactly on the symbol centre (versions 7–13, 21–27, 35–40). */
export function hasCenterAlignment(version) {
  const p = alignmentPositions(version);
  return p.length % 2 === 1 && p.length > 1;
}

/**
 * Marks every function module: finders + separators + format info,
 * timing lines, alignment patterns and version info.
 */
export function functionMask(n, version) {
  const m = new Uint8Array(n * n);
  const rect = (x0, y0, w, h) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m[y * n + x] = 1;
  };
  rect(0, 0, 9, 9);
  rect(n - 8, 0, 8, 9);
  rect(0, n - 8, 9, 8);
  for (let i = 0; i < n; i++) { m[6 * n + i] = 1; m[i * n + 6] = 1; }
  const pos = alignmentPositions(version);
  const last = pos.length - 1;
  pos.forEach((cy, i) => pos.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    rect(cx - 2, cy - 2, 5, 5);
  }));
  if (version >= 7) { rect(n - 11, 0, 3, 6); rect(0, n - 11, 6, 3); }
  return m;
}

const cache = new Map();

/**
 * Encodes text as a static QR. Starts at the preferred error-correction level and
 * steps down only when the payload does not fit. Throws Error('toolong') if nothing fits.
 */
export function encode(text, preferred = 'M') {
  const key = `${preferred}|${text}`;
  if (cache.has(key)) return cache.get(key);
  for (let i = LEVELS.indexOf(preferred); i >= 0; i--) {
    try {
      const qr = qrcode(0, LEVELS[i]);
      qr.addData(text, 'Byte');
      qr.make();
      const n = qr.getModuleCount();
      const dark = new Uint8Array(n * n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) dark[y * n + x] = qr.isDark(y, x) ? 1 : 0;
      const version = (n - 17) / 4;
      const res = { n, version, level: LEVELS[i], wanted: preferred, dark, fn: functionMask(n, version), text };
      if (cache.size > 24) cache.clear();
      cache.set(key, res);
      return res;
    } catch (e) { /* payload too big for this level, try the next lower one */ }
  }
  throw new Error('toolong');
}
