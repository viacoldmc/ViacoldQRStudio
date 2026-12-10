// End-to-end test: builds the site, serves it under a sub-path (like GitHub Pages) and drives it with a real
// browser (the Chrome/Edge already installed; no browser download). Exported PNG/SVG files are decoded again
// outside the app, with a different pipeline (pngjs + jsQR in Node, or a bare <canvas> for the SVG).
//
//   npm run test:e2e                 build + test
//   npm run test:e2e -- --no-build   reuse ./dist
//   BROWSER_PATH="C:\\...\\chrome.exe" npm run test:e2e
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveSubpath } from '../scripts/serve-subpath.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'tests', 'out');
const PREFIX = '/qr-studio/';
const URL_TO_ENCODE = 'https://example.com/cafe-altiplano';

/* ---------------- tiny harness ---------------- */
const results = [];
let section = '';
const log = (...a) => console.log(...a);
function check(name, ok, detail = '') {
  results.push({ section, name, ok: !!ok, detail });
  log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  — ' + detail : ''}`);
}
async function run(name, fn) {
  section = name; log(`\n# ${name}`);
  try { await fn(); } catch (e) { check('section completed without throwing', false, String(e && e.message || e).split('\n').filter(Boolean).slice(0, 6).join(' | ')); }
}

/* ---------------- helpers ---------------- */
function findBrowser() {
  const c = [process.env.BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return c.find((p) => p && existsSync(p));
}
const decodeRaw = (png) => {
  const r = jsQR(new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), png.width, png.height, { inversionAttempts: 'attemptBoth' });
  return r ? r.data : null;
};
const decodePng = (file) => { const png = PNG.sync.read(readFileSync(file)); return { w: png.width, h: png.height, text: decodeRaw(png), png }; };
const decodeDataUrl = (u) => { const png = PNG.sync.read(Buffer.from(u.split(',')[1], 'base64')); return { w: png.width, h: png.height, text: decodeRaw(png), png }; };
function gray(png, N) {
  const out = new Float64Array(N * N), sx = png.width / N, sy = png.height / N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0, c = 0;
    for (let yy = Math.floor(y * sy); yy < Math.ceil((y + 1) * sy); yy++) for (let xx = Math.floor(x * sx); xx < Math.ceil((x + 1) * sx); xx++) {
      const i = (yy * png.width + xx) * 4; s += 0.299 * png.data[i] + 0.587 * png.data[i + 1] + 0.114 * png.data[i + 2]; c++;
    }
    out[y * N + x] = s / c;
  }
  return out;
}
const meanAbsDiff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

function makeDarkPhoto(file) {
  const W = 900, H = 700, png = new PNG({ width: W, height: H });
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, g = y / H, blob = Math.exp(-(((x - 600) / 160) ** 2 + ((y - 240) / 110) ** 2)) * 38;
    const n = (rnd() - 0.5) * 10;
    png.data[i] = Math.max(0, 12 + 16 * g + blob * 0.9 + n); png.data[i + 1] = Math.max(0, 16 + 8 * g + blob * 0.7 + n); png.data[i + 2] = Math.max(0, 26 + 4 * g + blob * 0.5 + n); png.data[i + 3] = 255;
  }
  writeFileSync(file, PNG.sync.write(png));
}

const settle = (page, timeout = 40000) => page.waitForFunction(() => {
  const s = window.__qrs && window.__qrs.editor.state, r = s && s.results.original;
  return !!r && r.status !== 'checking' && !s.searching;
}, null, { timeout });
const state = (page, fn) => page.evaluate(fn);
const pickRes = (page, v) => page.locator(`label.chip-radio:has(input[name="res"][value="${v}"])`).click();
async function download(page, selector, name) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(selector)]);
  const file = join(OUT, 'dl', name);
  await d.saveAs(file);
  await page.waitForSelector('#dlCheck:not([hidden])', { timeout: 60000 });
  const chk = await page.evaluate(() => ({ ok: document.getElementById('dlCheck').dataset.ok, text: document.getElementById('dlCheck').textContent }));
  return { file, name: d.suggestedFilename(), chk };
}
function watch(page, bag) {
  page.on('console', (m) => { if (m.type() === 'error') bag.errors.push(m.text()); });
  page.on('pageerror', (e) => bag.errors.push('pageerror: ' + e.message));
  page.on('response', (r) => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1') { bag.urls.push(u.pathname); if (r.status() >= 400) bag.bad.push(`${r.status()} ${u.pathname}`); } });
  page.on('requestfailed', (r) => bag.bad.push('failed ' + r.url()));
}

/* ---------------- main ---------------- */
const noBuild = process.argv.includes('--no-build');
if (!noBuild) { log('Building…'); execSync('npx vite build', { cwd: ROOT, stdio: 'inherit' }); }
rmSync(OUT, { recursive: true, force: true }); mkdirSync(join(OUT, 'dl'), { recursive: true });
const darkPhoto = join(OUT, 'dark-photo.png'); makeDarkPhoto(darkPhoto);

const site = await serveSubpath({ prefix: PREFIX, port: 0 });
const exe = findBrowser();
if (!exe) { console.error('No Chrome/Edge found. Set BROWSER_PATH.'); process.exit(2); }
const browser = await chromium.launch({ executablePath: exe, headless: true });
log(`Browser: ${exe}\nSite:    ${site.url}`);
const bag = { errors: [], urls: [], bad: [] };
const newCtx = (opts = {}) => browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 }, locale: 'es-ES', ...opts });

const HEAD = {
  en: ['Make your QR part of the design.', 'Create my QR code', 'English'],
  es: ['El QR también es diseño.', 'Crear mi QR', 'Español'],
  pt: ['O código QR também faz parte do design.', 'Criar código QR', 'Português'],
  fr: ['Le code QR fait aussi partie du design.', 'Créer mon code QR', 'Français'],
  it: ['Anche il codice QR fa parte del design.', 'Crea il mio codice QR', 'Italiano'],
  ru: ['QR-код — часть дизайна.', 'Создать QR-код', 'Русский'],
};
const heroText = (page) => page.evaluate(() => ({
  h1: document.querySelector('#heroCopy h1').textContent.replace(/\s+/g, ' ').trim(),
  cta: document.getElementById('ctaMain').textContent.replace(/\s+/g, ' ').replace('→', '').trim(),
  lang: document.documentElement.lang, stored: localStorage.getItem('qrstudio.lang'), marker: window.__marker || 0,
}));

/* ===== 1. Intro, first visit, language ===== */
await run('Intro and first visit from a Spanish browser', async () => {
  const ctx = await newCtx(); const page = await ctx.newPage(); watch(page, bag);
  const t0 = Date.now();
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
  check('"Skip intro" is visible from the first frame', await page.locator('#skipIntro').isVisible());
  check('intro is running', await page.evaluate(() => document.documentElement.classList.contains('intro-run')));
  check('first visit from es-ES opens in English', (await page.evaluate(() => document.documentElement.lang)) === 'en');
  for (const [i, ms] of [[0, 250], [1, 800], [2, 1900], [3, 2800]]) {
    await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0)));
    await page.screenshot({ path: join(OUT, `intro-${i}.png`) });
  }
  await page.waitForFunction(() => !document.documentElement.classList.contains('intro-run'), null, { timeout: 8000 });
  const dur = Date.now() - t0;
  check('intro ends by itself in about 3 s', dur > 2500 && dur < 5500, `${dur} ms`);
  const hero = await heroText(page);
  check('English headline and button on first visit', hero.h1 === HEAD.en[0] && hero.cta === HEAD.en[1], `${hero.h1} / ${hero.cta}`);
  await page.reload({ waitUntil: 'load' });
  check('intro plays once per session', !(await page.evaluate(() => document.documentElement.classList.contains('intro-run'))));
  await ctx.close();

  const c2 = await newCtx(); const p2 = await c2.newPage(); watch(p2, bag);
  await p2.goto(site.url, { waitUntil: 'domcontentloaded' });
  await p2.waitForTimeout(700);
  await p2.click('#skipIntro');
  await p2.waitForFunction(() => !document.documentElement.classList.contains('intro-run'), null, { timeout: 1500 }).then(() => check('Skip intro (click) lands on the cover at once', true), () => check('Skip intro (click) lands on the cover at once', false));
  check('cover is visible after skipping', await p2.locator('#heroCopy h1').isVisible() && await p2.locator('#ctaMain').isVisible());
  check('signature "by Viacold" is visible on the desktop cover', await p2.locator('#heroCopy .signature').isVisible() && await p2.locator('.brand-by').isVisible());
  await p2.screenshot({ path: join(OUT, 'cover-desktop.png') });
  await c2.close();

  const c3 = await newCtx(); const p3 = await c3.newPage(); watch(p3, bag);
  await p3.goto(site.url, { waitUntil: 'domcontentloaded' });
  await p3.waitForTimeout(300);
  check('keyboard focus starts on "Skip intro"', (await p3.evaluate(() => document.activeElement.id)) === 'skipIntro');
  await p3.keyboard.press('Shift+Tab'); await p3.keyboard.press('Tab');
  check('"Skip intro" stays in the tab cycle', (await p3.evaluate(() => document.activeElement.id)) === 'skipIntro');
  await p3.keyboard.press('Enter');
  await p3.waitForFunction(() => !document.documentElement.classList.contains('intro-run'), null, { timeout: 1500 }).then(() => check('Enter on "Skip intro" finishes the intro', true), () => check('Enter on "Skip intro" finishes the intro', false));
  await c3.close();

  const c4 = await newCtx(); const p4 = await c4.newPage(); watch(p4, bag);
  await p4.goto(site.url, { waitUntil: 'domcontentloaded' });
  await p4.waitForTimeout(500); await p4.keyboard.press('Escape');
  await p4.waitForFunction(() => !document.documentElement.classList.contains('intro-run'), null, { timeout: 1500 }).then(() => check('Esc finishes the intro', true), () => check('Esc finishes the intro', false));
  await c4.close();
});

await run('Six languages: copy, selector, persistence, no reload', async () => {
  const ctx = await newCtx(); const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  await page.click('#skipIntro').catch(() => {});
  await page.waitForFunction(() => !document.documentElement.classList.contains('intro-run'));
  await page.evaluate(() => { window.__marker = 42; });
  check('language selector is visible on desktop', await page.locator('#langSelect').isVisible());
  const names = await page.$$eval('#langSelect option', (o) => o.map((x) => x.textContent));
  check('selector lists the six languages by their own name', JSON.stringify(names) === JSON.stringify(['English', 'Español', 'Português', 'Français', 'Italiano', 'Русский']), names.join(', '));
  for (const code of ['es', 'pt', 'fr', 'it', 'ru', 'en']) {
    await page.selectOption('#langSelect', code);
    await page.waitForFunction((c) => document.documentElement.lang === c, code);
    const h = await heroText(page);
    check(`${code}: headline + button exact`, h.h1 === HEAD[code][0] && h.cta === HEAD[code][1], `${h.h1} / ${h.cta}`);
    check(`${code}: lang attribute, storage, no reload`, h.lang === code && h.stored === code && h.marker === 42);
    const missing = await page.evaluate(() => Array.from(document.querySelectorAll('[data-i18n]')).filter((e) => !e.textContent.trim() && !e.hasAttribute('data-i18n-attr')).map((e) => e.dataset.i18n));
    check(`${code}: no empty translated nodes`, missing.length === 0, missing.join(','));
    const left = await page.evaluate(() => {
      const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) {
        const t = n.nodeValue.trim(), p = n.parentElement;
        if (!t || !/[A-Za-zА-Яа-я]{3,}/.test(t) || p.closest('[data-i18n],[data-i18n-attr],script,style,.wi,option,output,dd,.contrast,.chip,.read-status,#readStatus,[aria-live]')) continue;
        if (/^(QR Studio|ALTIPLANO|LOT 24-118)/.test(t)) continue;
        out.push(t.slice(0, 40));
      }
      const attrs = Array.from(document.querySelectorAll('[aria-label],[alt],[title],[placeholder]')).filter((e) => !e.hasAttribute('data-i18n-attr') && !/^(QR Studio by Viacold)$/.test(e.getAttribute('aria-label') || '')).map((e) => e.tagName + '#' + e.id);
      return out.concat(attrs);
    });
    check(`${code}: no static text or accessible names left untranslated`, left.length === 0, left.slice(0, 4).join(' | '));
    if (code === 'ru') await page.screenshot({ path: join(OUT, 'cover-ru.png') });
  }
  await page.selectOption('#langSelect', 'fr'); await page.reload({ waitUntil: 'load' });
  check('language persists after reload (Français)', (await heroText(page)).lang === 'fr');
  await ctx.close();
});

/* ===== 2. Editor, photo, suggestion, downloads ===== */
await run('Editor: dark photo, suggested adjustment, language switch mid-edit', async () => {
  const ctx = await newCtx(); const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  await page.click('#skipIntro').catch(() => {});
  await page.waitForFunction(() => !document.documentElement.classList.contains('intro-run'));
  check('editor starts in English although the browser is Spanish', (await page.evaluate(() => document.documentElement.lang)) === 'en');

  // content validation
  await page.fill('#fUrl', 'viacold');
  check('invalid link shows a clear message', (await page.locator('#eUrl').textContent()).length > 10, await page.locator('#eUrl').textContent());
  await page.fill('#fUrl', 'ftp://example.com');
  check('non-HTTP(S) link is rejected', (await page.locator('#eUrl').textContent()).length > 10);
  await page.fill('#fUrl', URL_TO_ENCODE);
  await settle(page);
  check('valid link → destination encoded directly (static QR)', (await page.locator('#destOut').textContent()) === URL_TO_ENCODE);
  check('plain QR reads successfully', (await state(page, () => window.__qrs.editor.state.results.original.status)) === 'ok');

  // shortcuts
  await page.locator('label.chip-radio:has(input[name="ctype"][value="whatsapp"])').click();
  await page.fill('#fPhone', '12');
  check('WhatsApp: short phone rejected', (await page.locator('#ePhone').textContent()).length > 5);
  await page.fill('#fPhone', '+52 33 1234 5678'); await page.fill('#fMsg', 'Hola');
  check('WhatsApp builds a wa.me link', (await page.locator('#destOut').textContent()).startsWith('https://wa.me/523312345678'), await page.locator('#destOut').textContent());
  await page.locator('label.chip-radio:has(input[name="ctype"][value="instagram"])').click();
  await page.fill('#fUser', '@viacold.mx');
  check('Instagram builds a profile link', (await page.locator('#destOut').textContent()) === 'https://instagram.com/viacold.mx', await page.locator('#destOut').textContent());
  await page.locator('label.chip-radio:has(input[name="ctype"][value="url"])').click();
  await settle(page);

  // dark photo, uploaded from disk
  await page.click('#tab-design');
  await page.setInputFiles('#photoFile', darkPhoto);
  await page.waitForFunction(() => !!window.__qrs.editor.state.design.photo);
  await settle(page);
  const s1 = await state(page, () => { const s = window.__qrs.editor.state; return { st: s.results.original.status, sg: s.suggestion && { found: s.suggestion.found, patch: s.suggestion.patch, st: s.suggestion.result && s.suggestion.result.status } }; });
  check('dark photo: original is not read', s1.st !== 'ok', s1.st);
  check('a suggested version is found and verified', !!(s1.sg && s1.sg.found && s1.sg.st === 'ok'), JSON.stringify(s1.sg));
  check('suggestion changes only image/light layer first', !!s1.sg && Object.keys(s1.sg.patch || {}).every((k) => ['photoIntensity', 'veil'].includes(k)), Object.keys(s1.sg ? s1.sg.patch : {}).join(','));
  check('English title "Adjust contrast"', (await page.locator('#sgTitle').textContent()) === 'Adjust contrast');
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await page.locator('#readSuggest').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, 'editor-suggestion-en.png') });

  // download BEFORE applying: the file is the original, and must report what it really is
  await page.click('#tab-download');
  const before = await download(page, '#dlPng', 'before-apply-1024.png');
  const dBefore = decodePng(before.file);
  check('original PNG export checked as not readable, consistent with an outside decoder', before.chk.ok === 'false' && dBefore.text !== URL_TO_ENCODE, `app=${before.chk.ok}, outside=${JSON.stringify(dBefore.text)}`);

  // switch language mid-edit
  await page.selectOption('#langSelect', 'fr');
  await page.waitForFunction(() => document.documentElement.lang === 'fr');
  const mid = await state(page, () => { const s = window.__qrs.editor.state; return { photo: !!s.design.photo, dest: s.dest.url, sg: !!(s.suggestion && s.suggestion.found), fUrl: document.getElementById('fUrl').value, title: document.getElementById('sgTitle').textContent }; });
  check('switch to Français keeps photo, destination, suggestion', mid.photo && mid.dest === URL_TO_ENCODE && mid.sg && mid.fUrl === URL_TO_ENCODE);
  check('suggestion text is now French', mid.title === 'Ajustez le contraste', mid.title);
  await page.click('#tab-design');
  await page.locator('#readSuggest').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, 'editor-suggestion-fr.png') });

  // compare + apply
  await page.click('#edCompare button[data-variant="suggested"]');
  const shown = await state(page, () => ({ v: window.__qrs.editor.state.variant, chip: document.getElementById('previewChip').dataset.state }));
  check('"Suggested" in the preview shows a confirmed reading', shown.v === 'suggested' && shown.chip === 'ok', JSON.stringify(shown));
  await page.click('#applyBtn');
  await settle(page);
  const applied = await state(page, () => { const s = window.__qrs.editor.state; return { st: s.results.original.status, veil: s.design.veil, int: s.design.photoIntensity, hidden: document.getElementById('readSuggest').hidden }; });
  check('after "Apply", the design itself reads successfully', applied.st === 'ok' && applied.hidden, JSON.stringify(applied));
  check('French status text when confirmed', (await page.locator('#readStatus').textContent()) === 'Lecture confirmée lors de ce test');

  // PNG at several sizes, decoded outside the app
  await page.selectOption('#langSelect', 'en'); await page.waitForFunction(() => document.documentElement.lang === 'en');
  await page.click('#tab-download');
  const previewUrl = await page.evaluate(() => document.getElementById('previewCanvas').toDataURL('image/png'));
  for (const px of [512, 1024, 2048, 4096]) {
    await pickRes(page, px); await settle(page);
    const pr = await state(page, () => { const s = window.__qrs.editor.state, r = s.results.original; return `${r.status}(full=${r.full},half=${r.half}) design=${s.design.photoIntensity}/${s.design.veil}`; }); const panel = pr.split('(')[0];
    const r = await download(page, '#dlPng', `qr-${px}.png`);
    const d = decodePng(r.file);
    check(`PNG ${px}: size, outside decoder reads it, panel and file check agree`, d.w === px && d.h === px && d.text === URL_TO_ENCODE && r.chk.ok === 'true' && panel === 'ok', `${d.w}×${d.h} → ${d.text}; panel=${pr}; file=${r.chk.ok}; ${r.name}`);
    if (px === 1024) {
      const a = gray(decodeDataUrl(previewUrl).png, 96), b = gray(d.png, 96), diff = meanAbsDiff(a, b);
      check('preview and PNG are the same composition', diff < 12, `mean abs diff ${diff.toFixed(2)}/255`);
    }
  }
  await pickRes(page, 'custom');
  await page.fill('#customPx', '777'); await settle(page);
  const rc = await download(page, '#dlPng', 'qr-custom-777.png'); const dc = decodePng(rc.file);
  check('custom 777 px PNG decodes', dc.w === 777 && dc.text === URL_TO_ENCODE, `${dc.w}×${dc.h}`);
  await page.fill('#customPx', 'abc');
  check('custom size: invalid value shows an error and blocks download', (await page.locator('#ePx').textContent()).length > 5 && await page.locator('#dlPng').isDisabled());
  await page.fill('#customPx', '20');
  check('custom size: too small is rejected', (await page.locator('#ePx').textContent()).length > 5);
  await pickRes(page, 'print');
  await page.fill('#printCm', '4'); await page.selectOption('#printPpi', '300'); await settle(page);
  const eq = await page.locator('#printEquiv').textContent();
  check('4 cm at 300 ppi shows ≈472 px', /472/.test(eq), eq);
  const pst = await state(page, () => { const s = window.__qrs.editor.state, r = s.results.original, g = s.suggestion; return { st: r.status, size: r.size, unit: r.unit, design: `${s.design.photoIntensity}/${s.design.veil}`, sg: g ? (g.found ? { found: true, patch: g.patch, st: g.result.status } : { found: false, reason: g.reason }) : null, panel: document.getElementById('readStatus').textContent }; });
  log('    · at 472 px the applied design reports:', JSON.stringify(pst));
  const rp0 = await download(page, '#dlPng', 'qr-print-4cm-300-before.png'); const dp0 = decodePng(rp0.file);
  check('472 px: the in-app test and the outside decoder agree on the file', (pst.st === 'ok') === (dp0.text === URL_TO_ENCODE) && (rp0.chk.ok === 'true') === (dp0.text === URL_TO_ENCODE), `panel=${pst.st}, file=${rp0.chk.ok}, outside=${JSON.stringify(dp0.text)}`);
  if (pst.st !== 'ok') {
    check('472 px: the app either offers a verified adjustment or explains what to change', !!pst.sg && (pst.sg.found ? pst.sg.st === 'ok' : !!(await page.locator('#readNone').isVisible())), JSON.stringify(pst.sg));
    if (pst.sg && pst.sg.found) { await page.click('#applyBtn'); await settle(page); }
  }
  const rp = await download(page, '#dlPng', 'qr-print-4cm-300.png'); const dp = decodePng(rp.file);
  check('print PNG is 472 px and reads at that size', dp.w === 472 && dp.text === URL_TO_ENCODE && rp.chk.ok === 'true', `${dp.w}px → ${dp.text}; app: ${rp.chk.text}`);
  check('summary separates canvas size, file resolution and print size', (await page.locator('#sumQr').textContent()).length > 3 && /472/.test(await page.locator('#sumFile').textContent()) && /4/.test(await page.locator('#sumPrint').textContent()), `${await page.locator('#sumQr').textContent()} | ${await page.locator('#sumFile').textContent()} | ${await page.locator('#sumPrint').textContent()}`);

  // SVG: vector pattern + embedded photo, rasterised outside the app and decoded
  await pickRes(page, 1024); await settle(page);
  const rs = await download(page, '#dlSvg', 'qr.svg');
  const svg = readFileSync(rs.file, 'utf8');
  check('SVG: valid root, vector paths, embedded photo', /^(<\?xml[^>]*\?>\s*)?<svg[^>]+xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(svg.trim()) && /<path /.test(svg) && /<image [^>]*href="data:image\//.test(svg), `${svg.length} bytes`);
  check('SVG: no external references', !/(href|src)="(?!data:|#)/.test(svg));
  check('app verified the SVG after export', rs.chk.ok === 'true', rs.chk.text);
  for (const px of [1024, 300]) {
    const url = await page.evaluate(async ({ text, size }) => {
      const u = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      const img = new Image(); img.src = u; await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.drawImage(img, 0, 0, size, size); return c.toDataURL('image/png');
    }, { text: svg, size: px });
    const d = decodeDataUrl(url);
    check(`SVG rasterised at ${px} px decodes`, d.text === URL_TO_ENCODE, JSON.stringify(d.text));
  }
  await pickRes(page, 'print'); await page.fill('#printCm', '4'); await settle(page);
  const rs2 = await download(page, '#dlSvg', 'qr-4cm.svg');
  check('SVG for print carries the physical size', /width="4cm"/.test(readFileSync(rs2.file, 'utf8')));
  check('no Viacold link after download while no URL is configured', await page.locator('#afterDl').isHidden());
  await page.screenshot({ path: join(OUT, 'editor-download.png') });
  await ctx.close();
});

await run('Editor: center logo (official Viacold logo) keeps the QR readable', async () => {
  const ctx = await newCtx(); const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  await page.click('#skipIntro').catch(() => {});
  await page.fill('#fUrl', URL_TO_ENCODE);
  await page.click('#tab-design');
  await page.setInputFiles('#logoFile', join(ROOT, 'src', 'assets', 'viacold-logo.webp'));
  await page.waitForFunction(() => !!window.__qrs.editor.state.design.logo);
  await settle(page);
  const st = await state(page, () => { const s = window.__qrs.editor.state; return { level: s.model.qr.level, st: s.results.original.status }; });
  check('logo uses error-correction level H', st.level === 'H', st.level);
  await page.click('#tab-download');
  const r = await download(page, '#dlPng', 'logo-1024.png'); const d = decodePng(r.file);
  check('logo PNG decodes outside the app', d.text === URL_TO_ENCODE, `${d.w}px, status ${st.st}`);
  const rs = await download(page, '#dlSvg', 'logo.svg');
  check('SVG embeds the logo', /<image [^>]*href="data:image\//.test(readFileSync(rs.file, 'utf8')));
  await page.screenshot({ path: join(OUT, 'editor-logo.png') });
  await ctx.close();
});

await run('Editor: low-contrast colors and content that is too long', async () => {
  const ctx = await newCtx(); const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  await page.click('#skipIntro').catch(() => {});
  await page.fill('#fUrl', URL_TO_ENCODE);
  await page.click('#tab-design');
  await page.fill('#cFgHex', '#D2D2D2'); await page.fill('#cBgHex', '#FFFFFF'); await settle(page);
  const s1 = await state(page, () => { const s = window.__qrs.editor.state; return { st: s.results.original.status, sg: s.suggestion && { found: s.suggestion.found, keys: Object.keys(s.suggestion.patch || {}), st: s.suggestion.result && s.suggestion.result.status } }; });
  check('pale pattern on white is not confirmed', s1.st !== 'ok', s1.st);
  check('suggestion changes colors (no photo) and is verified', !!(s1.sg && s1.sg.found && s1.sg.st === 'ok' && s1.sg.keys.every((k) => ['fg', 'bg', 'fg2'].includes(k))), JSON.stringify(s1.sg));
  check('contrast warning is shown', await page.locator('#contrastWarn').isVisible());
  await page.click('#applyBtn'); await settle(page);
  check('after applying, colors read', (await state(page, () => window.__qrs.editor.state.results.original.status)) === 'ok');
  await page.click('#tab-download');
  const r = await download(page, '#dlPng', 'lowcontrast-fixed.png'); const d = decodePng(r.file);
  check('exported PNG with the applied colors decodes outside the app', d.text === URL_TO_ENCODE, JSON.stringify(d.text));
  await page.click('#tab-content');
  await page.fill('#fUrl', 'https://example.com/' + 'a'.repeat(3200));
  await page.waitForTimeout(300);
  check('content too long: clear message, no crash', (await page.locator('#eUrl').textContent()).length > 10 && await page.locator('#dlPng').isDisabled(), await page.locator('#eUrl').textContent());
  await page.fill('#fUrl', 'https://example.com/' + 'a'.repeat(300));
  await settle(page);
  const big = await state(page, () => { const q = window.__qrs.editor.state.model.qr; return `v${q.version} ${q.level}`; });
  check('long link still encodes (version grows, level steps down only if needed)', /^v\d+ [HQML]$/.test(big), big);
  await ctx.close();
});

/* ===== 3. Reduced motion, keyboard, mobile ===== */
await run('Reduced motion', async () => {
  const ctx = await newCtx({ reducedMotion: 'reduce' }); const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  const c = await page.evaluate(() => document.documentElement.className);
  check('no intro and no scroll choreography', !/intro-run/.test(c) && !/\bmotion\b/.test(c), c);
  check('cover is complete at once', await page.locator('#heroCopy h1').isVisible() && await page.locator('#ctaMain').isVisible());
  await page.screenshot({ path: join(OUT, 'cover-reduced.png') });
  await page.evaluate(() => document.getElementById('demoStatic') && document.getElementById('demoStatic').scrollIntoView());
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, 'demo-reduced.png') });
  check('static demo is shown with its two versions available', await page.locator('#demoCompare').isVisible());
  await ctx.close();
});

await run('If the animation is interrupted the UI stays usable', async () => {
  const ctx = await newCtx(); const page = await ctx.newPage();
  await page.route('**/*.js', (r) => r.abort());
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7200);
  check('intro overlay is gone after the failsafe delay (JS blocked)', await page.locator('#intro').isHidden() || !(await page.evaluate(() => getComputedStyle(document.getElementById('intro')).visibility === 'visible' && getComputedStyle(document.getElementById('intro')).opacity > 0.01)));
  check('headline and editor are reachable', await page.locator('#heroCopy h1').isVisible());
  await page.screenshot({ path: join(OUT, 'no-js.png') });
  await ctx.close();
});

/* ===== 3c. Scroll chapters play on their own clock, whatever the scroll speed ===== */
await run('Scroll chapters: slow, fast, back up, deep links', async () => {
  const ctx = await newCtx({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => sessionStorage.setItem('qrs.intro', '1'));
  const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__qrs && window.__qrs.stage && !document.documentElement.classList.contains('intro-run'));
  await page.waitForTimeout(400);
  const len = await page.evaluate(() => document.getElementById('top').offsetHeight - innerHeight);
  const read = (pg = page) => pg.evaluate(() => { const s = window.__qrs.stage.state(); return { hd: s.hd, rv: s.rv, de: s.de, moving: s.moving, fly: document.documentElement.classList.contains('fly-on') }; });
  // A hand on the scrollbar: 6 px every 20 ms (~300 px/s), then it stops.
  const slowTo = (frac) => page.evaluate(async (goal) => {
    while (Math.abs(scrollY - goal) > 1) { window.scrollBy(0, Math.sign(goal - scrollY) * Math.min(6, Math.abs(goal - scrollY))); await new Promise((r) => setTimeout(r, 20)); }
  }, Math.round(frac * len));
  // Time until nothing moves any more once the scroll has stopped (the page keeps animating by itself).
  // The page uses smooth scrolling, so the scroll position itself must be still for 150 ms before we trust "not moving".
  const settled = async (pg = page, limit = 5200) => {
    const t0 = Date.now();
    await pg.waitForTimeout(80);
    await pg.waitForFunction(() => {
      const now = performance.now();
      if (window.__lastY !== window.scrollY) { window.__lastY = window.scrollY; window.__lastYT = now; return false; }
      return now - window.__lastYT > 150 && !window.__qrs.stage.state().moving;
    }, null, { timeout: limit, polling: 40 }).catch(() => {});
    return { ...(await read(pg)), ms: Date.now() - t0 };
  };
  const stops = [
    [0.045, { hd: 0, rv: 0 }, 'just short of the first threshold nothing moves'],
    [0.08, { hd: 1, rv: 0 }, 'a hair past it the label arrives complete', 'chap-label'],
    [0.28, { hd: 1, rv: 0 }, 'short of the second threshold the photo stays hidden'],
    [0.34, { hd: 1, rv: 1 }, 'a hair past it the photo is fully revealed', 'chap-revealed'],
    [0.6, { hd: 1, rv: 1 }, 'in the middle of the pinned stretch everything stays on'],
    [0.27, { hd: 1, rv: 1 }, 'back up inside the dead band: still revealed (no flicker)'],
    [0.2, { hd: 1, rv: 0 }, 'back above the threshold: the photo hides again'],
    [0.045, { hd: 1, rv: 0 }, 'back inside the first dead band: the label stays'],
    [0.01, { hd: 0, rv: 0 }, 'back on the cover: it returns complete', 'chap-cover'],
  ];
  for (const [frac, want, label, shot] of stops) {
    await slowTo(frac);
    const s = await settled();
    if (shot) await page.screenshot({ path: join(OUT, shot + '.png') });
    check(`${label} (${Math.round(frac * 100)} %)`, s.hd === want.hd && s.rv === want.rv && s.de === 0 && s.ms <= 3000, `hd ${s.hd} · rv ${s.rv} · de ${s.de} · settled ${s.ms} ms`);
  }

  // A fling (straight to the middle in one frame) ends where the slow scroll ended.
  await page.evaluate(() => scrollTo(0, 0)); await settled();
  await page.evaluate((y) => scrollTo(0, y), Math.round(0.6 * len));
  const fl = await settled();
  check('a fling ends in the same state as the slow scroll', fl.hd === 1 && fl.rv === 1 && fl.de === 0 && fl.ms <= 3600, `hd ${fl.hd} · rv ${fl.rv} · settled ${fl.ms} ms`);
  const lbOpacity = await page.evaluate(() => +getComputedStyle(document.getElementById('label')).opacity);
  const hcOpacity = await page.evaluate(() => +getComputedStyle(document.getElementById('heroCopy')).opacity);
  check('copy swapped: label visible, cover text gone', lbOpacity > 0.99 && hcOpacity < 0.01, `label ${lbOpacity} · cover text ${hcOpacity}`);

  // Reaching the editor: the QR lands on the preview and the flying copy steps aside; coming back restores it.
  await page.evaluate(() => document.getElementById('editor').scrollIntoView());
  const ed = await settled();
  const land = await page.evaluate(() => +getComputedStyle(document.getElementById('slotEditor')).getPropertyValue('--land'));
  check('editor reached: QR landed on the preview, flying copy hidden', ed.de === 1 && !ed.fly && land > 0.99, `de ${ed.de} · fly ${ed.fly} · land ${land} · settled ${ed.ms} ms`);
  await page.evaluate((y) => scrollTo(0, y), Math.round(0.6 * len));
  const back = await settled();
  check('back up from the editor: the QR returns to the label', back.de === 0 && back.fly && back.hd === 1 && back.rv === 1, `de ${back.de} · fly ${back.fly} · settled ${back.ms} ms`);

  // Reload in the middle of the page: browser restores the scroll and the page ends complete.
  await page.evaluate((y) => scrollTo(0, y), Math.round(0.6 * len)); await settled();
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__qrs && window.__qrs.stage);
  const rl = await settled();
  check('reload mid-page ends complete (label and photo)', rl.hd === 1 && rl.rv === 1 && rl.ms <= 3600, `hd ${rl.hd} · rv ${rl.rv} · settled ${rl.ms} ms`);
  await ctx.close();

  // A link straight to #editor in a fresh tab.
  const ctx2 = await newCtx({ viewport: { width: 1280, height: 800 } });
  await ctx2.addInitScript(() => sessionStorage.setItem('qrs.intro', '1'));
  const p2 = await ctx2.newPage(); watch(p2, bag);
  await p2.goto(site.url + '#editor', { waitUntil: 'load' });
  await p2.waitForFunction(() => window.__qrs && window.__qrs.stage);
  const dl = await settled(p2);
  check('opening the page on #editor ends complete, nothing stuck mid-way', dl.hd === 1 && dl.rv === 1 && dl.de === 1 && !dl.fly, `hd ${dl.hd} · rv ${dl.rv} · de ${dl.de} · fly ${dl.fly}`);
  await ctx2.close();
});

await run('Keyboard navigation', async () => {
  const ctx = await newCtx(); await ctx.addInitScript(() => sessionStorage.setItem('qrs.intro', '1'));
  const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  const order = [];
  for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => { const a = document.activeElement; return a ? (a.id || a.getAttribute('href') || a.tagName) : ''; })); }
  check('tab order: skip link → brand → nav → language → main button', order.slice(0, 2).join() === '#editor,#top' && order.indexOf('langSelect') > 1 && order.indexOf('ctaMain') > order.indexOf('langSelect'), order.join(' → '));
  check('focus ring is visible on focused element', await page.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; }));
  await page.focus('#langSelect'); await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.documentElement.lang !== 'en', null, { timeout: 2000 }).then(() => check('language changes with the keyboard', true), () => check('language changes with the keyboard', false));
  await page.selectOption('#langSelect', 'en');
  await page.focus('#ctaMain'); await page.keyboard.press('Enter');
  await page.waitForTimeout(1800);
  const top = await page.evaluate(() => Math.round(document.getElementById('editor').getBoundingClientRect().top));
  check('main button (Enter) takes you to the editor', top < 200 && top > -400, `editor top at ${top}px`);
  await page.focus('#tab-content'); await page.keyboard.press('ArrowRight');
  check('editor tabs: ArrowRight → Design', (await page.getAttribute('#tab-design', 'aria-selected')) === 'true');
  await page.keyboard.press('End');
  check('editor tabs: End → Download', (await page.getAttribute('#tab-download', 'aria-selected')) === 'true');
  const names = await page.evaluate(() => Array.from(document.querySelectorAll('button, input, select, a[href]')).filter((e) => e.offsetParent !== null && !e.closest('[hidden]') && !(e.labels && e.labels.length) && !e.getAttribute('aria-label') && !e.textContent.trim() && e.type !== 'hidden' && e.type !== 'file').map((e) => e.outerHTML.slice(0, 80)));
  check('every visible control has an accessible name', names.length === 0, names.join(' | '));
  await ctx.close();
});

await run('Mobile layout (390×844, touch)', async () => {
  const ctx = await newCtx({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const page = await ctx.newPage(); watch(page, bag);
  await page.goto(site.url, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  check('"Skip intro" visible on mobile', await page.locator('#skipIntro').isVisible());
  await page.tap('#skipIntro');
  await page.waitForFunction(() => !document.documentElement.classList.contains('intro-run'));
  await page.waitForTimeout(500);
  check('language selector visible on mobile', await page.locator('#langSelect').isVisible());
  const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  check('no horizontal overflow', ov.sw <= ov.iw, `${ov.sw} ≤ ${ov.iw}`);
  const box = await page.locator('#ctaMain').boundingBox();
  check('main button inside the first screen and ≥44 px high', box && box.y + box.height < 844 && box.height >= 44, JSON.stringify(box));
  const sig = await page.locator('#heroCopy .signature').boundingBox();
  check('signature "by Viacold" is visible on the mobile cover', !!sig && sig.y + sig.height < 844 && await page.locator('#heroCopy .signature').isVisible(), JSON.stringify(sig));
  await page.screenshot({ path: join(OUT, 'm-cover.png') });
  await page.evaluate(() => window.__qrs.stage.scrollToDemo());
  await page.waitForFunction(() => { const s = window.__qrs.stage.state(); return s.hd === 1 && s.rv === 1 && !s.moving; }, null, { timeout: 9000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, 'm-demo-original.png') });
  const before = await page.locator('#demoChip').textContent();
  await page.getByRole('button', { name: /label|etiqueta/i }).first().tap();
  await page.waitForTimeout(900);
  const after = await page.locator('#demoChip').textContent();
  check('tap on the label compares Original / Suggested', before !== after, `${before} → ${after}`);
  await page.screenshot({ path: join(OUT, 'm-demo-suggested.png') });
  await page.fill('#fUrl', URL_TO_ENCODE);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await page.evaluate(() => document.getElementById('editor').scrollIntoView());
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT, 'm-editor.png') });
  const ed = await page.evaluate(() => ({ prev: document.getElementById('previewCard').getBoundingClientRect().top, form: document.getElementById('panel-content').getBoundingClientRect().top, sw: document.documentElement.scrollWidth }));
  check('preview comes before the controls on mobile', ed.prev < ed.form, `${Math.round(ed.prev)} < ${Math.round(ed.form)}`);
  check('editor has no horizontal overflow', ed.sw <= 390, `${ed.sw}`);
  const wd = await page.evaluate(() => ['previewCard', 'readStatus'].map((id) => Math.round(document.getElementById(id).closest('.preview-card, .read-card').getBoundingClientRect().width)).concat(Math.round(document.querySelector('.tabs').getBoundingClientRect().width)));
  check('preview, tabs and reading card share the same width on mobile', Math.max(...wd) - Math.min(...wd) <= 2, wd.join(' / '));
  await page.click('#tab-design'); await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, 'm-design.png') });
  await ctx.close();
});

/* ===== 3a. Every language on the narrowest phone: no overflow, no clipped text ===== */
await run('Translations fit on a 360 px phone (all tabs, all languages)', async () => {
  for (const code of Object.keys(HEAD)) {
    const ctx = await newCtx({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await ctx.addInitScript((c) => { localStorage.setItem('qrstudio.lang', c); sessionStorage.setItem('qrs.intro', '1'); }, code);
    const page = await ctx.newPage(); watch(page, bag);
    await page.goto(site.url, { waitUntil: 'load' });
    await page.fill('#fUrl', URL_TO_ENCODE);
    const problems = [];
    const scan = async (where) => {
      const r = await page.evaluate(() => {
        const bad = [];
        const visible = (e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed';
        document.querySelectorAll('button, label, .chip, .chip-radio > span, h1, h2, h3, .tabs button, a.btn, option').forEach((e) => {
          if (!visible(e) || e.closest('[hidden]') || e.tagName === 'OPTION' || e.getBoundingClientRect().width < 6) return;
          if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') bad.push(`${e.tagName.toLowerCase()}:${(e.textContent || '').trim().slice(0, 28)}`);
        });
        if (document.documentElement.scrollWidth > innerWidth) bad.push(`PAGE ${document.documentElement.scrollWidth}>${innerWidth}`);
        return bad;
      });
      r.forEach((x) => problems.push(`${where}: ${x}`));
    };
    await scan('cover');
    for (const tab of ['content', 'design', 'download']) { await page.click(`#tab-${tab}`); await page.waitForTimeout(150); await scan(tab); }
    await page.click('#tab-content'); await page.locator('label.chip-radio:has(input[name="ctype"][value="whatsapp"])').click(); await scan('whatsapp');
    await page.locator('label.chip-radio:has(input[name="ctype"][value="url"])').click();
    await page.click('#tab-design'); await page.click('#photoSample'); await settle(page); await scan('design+photo+reading');
    await page.screenshot({ path: join(OUT, `m360-${code}.png`), fullPage: false });
    check(`${code}: no overflow or clipped text`, problems.length === 0, problems.slice(0, 5).join(' | '));
    await ctx.close();
  }
});

/* ===== 3b. Official Viacold link: only with a valid configured URL ===== */
await run('Viacold link appears only when a valid URL is configured', async () => {
  for (const [url, shouldShow] of [['https://viacold.example/', true], ['javascript:alert(1)', false]]) {
    const dir = join(OUT, shouldShow ? 'dist-url' : 'dist-badurl');
    execSync(`npx vite build --outDir "${dir}" --emptyOutDir`, { cwd: ROOT, stdio: 'ignore', env: { ...process.env, VITE_VIACOLD_URL: url } });
    const s2 = await serveSubpath({ root: dir, prefix: PREFIX, port: 0 });
    const ctx = await newCtx(); const page = await ctx.newPage();
    await page.goto(s2.url, { waitUntil: 'load' }); await page.click('#skipIntro').catch(() => {});
    const href = await page.getAttribute('#viacoldLink', 'href');
    const vis = await page.locator('#viacoldLink').isVisible();
    check(`URL "${url}": closing link ${shouldShow ? 'visible with that address' : 'stays hidden'}`, shouldShow ? vis && href === url : !vis && !(href || '').startsWith('javascript'), `visible=${vis} href=${href}`);
    await page.fill('#fUrl', URL_TO_ENCODE); await settle(page);
    await page.click('#tab-download'); await download(page, '#dlPng', 'x.png');
    const after = await page.locator('#afterDl').isVisible();
    check(`URL "${url}": link after download ${shouldShow ? 'is shown' : 'is not shown'}`, after === shouldShow, `visible=${after}`);
    await ctx.close(); await s2.close();
  }
});

/* ===== 4. GitHub Pages sub-path ===== */
await run(`Sub-path hosting (${PREFIX})`, async () => {
  check('every request stayed under the sub-path', bag.urls.every((u) => u.startsWith(PREFIX)), bag.urls.filter((u) => !u.startsWith(PREFIX)).slice(0, 3).join(', '));
  check('no 4xx/5xx or failed requests', bag.bad.length === 0, bag.bad.slice(0, 4).join(' | '));
  check('decode worker, fonts and logo were served', bag.urls.some((u) => /decode\.worker/.test(u)) && bag.urls.some((u) => /\.woff2$/.test(u)) && bag.urls.some((u) => /viacold-logo/.test(u)));
  check('no console errors during the whole run', bag.errors.length === 0, bag.errors.slice(0, 3).join(' | '));
});

await browser.close(); await site.close();
const failed = results.filter((r) => !r.ok);
log(`\n${results.length - failed.length}/${results.length} checks passed.  Screenshots and exported files: tests/out/`);
if (failed.length) { log('\nFailed:'); failed.forEach((f) => log(`  [${f.section}] ${f.name}  ${f.detail}`)); process.exit(1); }
