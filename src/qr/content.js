/**
 * Guided destinations. Each builder returns one of:
 *   { empty: true }                      nothing typed yet
 *   { ok: true, url }                    destination to encode (static QR, direct)
 *   { ok: false, error, fix? }           i18n error key (+ optional one-click fix)
 */
export const TYPES = ['url', 'whatsapp', 'instagram', 'menu', 'maps', 'reviews'];

const err = (error, fix) => ({ ok: false, error, ...(fix ? { fix } : {}) });
const ASCII = /^[\x21-\x7e]+$/;

export function parseHttp(raw) {
  const s = String(raw || '').trim();
  if (!s) return { empty: true };
  if (/\s/.test(s)) return err('err.spaces');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    if (/^[^\s/:]+\.[a-z]{2,}([/?#:].*)?$/i.test(s)) return err('err.noScheme', 'https://' + s);
    return err('err.invalidUrl');
  }
  let u;
  try { u = new URL(s); } catch (e) { return err('err.invalidUrl'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return err('err.protocol');
  const h = u.hostname;
  if (!h || (!h.includes('.') && h !== 'localhost')) return err('err.invalidUrl');
  return { ok: true, url: ASCII.test(s) ? s : u.href, host: h.toLowerCase(), path: u.pathname };
}

const isGoogleMapsHost = (h) =>
  /(^|\.)maps\.app\.goo\.gl$/.test(h) || /(^|\.)goo\.gl$/.test(h) || /^maps\.google\.[a-z.]+$/.test(h) ||
  /^(www\.)?google\.[a-z.]+$/.test(h) || h === 'g.co' || h === 'g.page';

function whatsapp(f) {
  const raw = String(f.phone || '').trim();
  if (!raw) return { empty: true };
  if (/[^\d\s()+.\-]/.test(raw)) return err('err.phone');
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('00') || digits.startsWith('00')) digits = digits.replace(/^00/, '');
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return err('err.phone');
  const msg = String(f.message || '').trim();
  if (msg.length > 500) return err('err.message');
  return { ok: true, url: `https://wa.me/${digits}${msg ? '?text=' + encodeURIComponent(msg) : ''}` };
}

function instagram(f) {
  let s = String(f.user || '').trim();
  if (!s) return { empty: true };
  if (/^(https?:\/\/)?(www\.)?instagram\.com\//i.test(s)) {
    s = s.replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').split(/[/?#]/)[0];
  }
  s = s.replace(/^@/, '');
  if (!/^[A-Za-z0-9._]{1,30}$/.test(s)) return err('err.user');
  return { ok: true, url: `https://instagram.com/${s}` };
}

function menu(f) {
  const r = parseHttp(f.menu);
  return r.ok ? { ok: true, url: r.url } : r;
}

function maps(f) {
  const s = String(f.place || '').trim();
  if (!s) return { empty: true };
  if (/^https?:\/\//i.test(s)) {
    const r = parseHttp(s);
    if (!r.ok) return r;
    if (!isGoogleMapsHost(r.host) || (/^(www\.)?google\./.test(r.host) && !/^\/maps/.test(r.path))) return err('err.notMaps');
    return { ok: true, url: r.url };
  }
  if (s.length < 3) return err('err.short');
  return { ok: true, url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s)}` };
}

function reviews(f) {
  const s = String(f.review || '').trim();
  if (!s) return { empty: true };
  if (/^https?:\/\//i.test(s)) {
    const r = parseHttp(s);
    if (!r.ok) return r;
    const ok = r.host === 'g.page' || r.host === 'g.co' || r.host === 'search.google.com' || /(^|\.)goo\.gl$/.test(r.host) ||
      (/^(www\.)?google\./.test(r.host) && /^\/(maps|search|local)/.test(r.path));
    return ok ? { ok: true, url: r.url } : err('err.notReviews');
  }
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return { ok: true, url: `https://search.google.com/local/writereview?placeid=${s}` };
  return err('err.notReviews');
}

export function buildDestination(type, fields) {
  switch (type) {
    case 'whatsapp': return whatsapp(fields);
    case 'instagram': return instagram(fields);
    case 'menu': return menu(fields);
    case 'maps': return maps(fields);
    case 'reviews': return reviews(fields);
    default: {
      const r = parseHttp(fields.url);
      return r.ok ? { ok: true, url: r.url } : r;
    }
  }
}
