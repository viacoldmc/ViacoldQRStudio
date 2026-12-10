import en from './en.js';
import es from './es.js';
import pt from './pt.js';
import fr from './fr.js';
import it from './it.js';
import ru from './ru.js';

export const LANGS = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'fr', name: 'Français' },
  { code: 'it', name: 'Italiano' },
  { code: 'ru', name: 'Русский' },
];
export const dictionaries = { en, es, pt, fr, it, ru };

const STORE = 'qrstudio.lang';
let lang = 'en';

export const getLang = () => lang;

/** Translates a key; falls back to English, then to the key itself. */
export function t(key, vars) {
  let s = dictionaries[lang][key] ?? en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}

/** Locale-aware number, e.g. 12,4 in Spanish and 12.4 in English. */
export function num(n, digits = 1) {
  try { return n.toLocaleString(lang, { maximumFractionDigits: digits, minimumFractionDigits: 0 }); } catch (e) { return String(n); }
}

/** Wraps each word in a masked span so the headline can rise word by word. */
function splitWords(el) {
  const words = el.textContent.trim().split(/\s+/);
  el.textContent = '';
  words.forEach((w, i) => {
    const outer = document.createElement('span');
    outer.className = 'w';
    const inner = document.createElement('span');
    inner.className = 'wi';
    inner.textContent = w;
    if (/^QR/i.test(w)) inner.className += ' accent';
    outer.appendChild(inner);
    el.appendChild(outer);
    if (i < words.length - 1) el.appendChild(document.createTextNode(' '));
  });
}

export function apply(root = document) {
  document.documentElement.lang = lang;
  document.title = t('meta.title');
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', t('meta.desc'));
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    let vars;
    if (el.dataset.i18nVars) { try { vars = JSON.parse(el.dataset.i18nVars); } catch (e) { /* ignore */ } }
    el.textContent = t(el.dataset.i18n, vars);
    if (el.hasAttribute('data-split')) splitWords(el);
  });
  root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    el.dataset.i18nAttr.split(';').forEach((pair) => {
      const [attr, key] = pair.split(':').map((s) => s.trim());
      if (attr && key) el.setAttribute(attr, t(key));
    });
  });
  const sel = document.getElementById('langSelect');
  if (sel && sel.value !== lang) sel.value = lang;
}

export function initLang() {
  let saved = null;
  try { saved = localStorage.getItem(STORE); } catch (e) { /* storage blocked */ }
  lang = saved && dictionaries[saved] ? saved : 'en'; // first visit is always English
  apply();
}

export function setLang(code) {
  if (!dictionaries[code] || code === lang) return;
  lang = code;
  try { localStorage.setItem(STORE, code); } catch (e) { /* storage blocked */ }
  apply();
  document.dispatchEvent(new CustomEvent('langchange', { detail: code }));
}
