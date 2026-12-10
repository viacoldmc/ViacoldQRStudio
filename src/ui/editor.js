import { t, num } from '../i18n/index.js';
import { buildDestination } from '../qr/content.js';
import { defaultDesign, createModel, renderToCanvas, buildScene, sceneToSvg, layout } from '../qr/compose.js';
import { verifyDesign, readCanvas, verifySvg, TEST_CAP } from '../qr/verify.js';
import { findAdjustment } from '../qr/suggest.js';
import { cmToPx, parsePx, parseNum, MIN_PX, MAX_PX } from '../qr/units.js';
import { contrast, luminance, isHex, parseHex, toHex } from '../qr/color.js';
import { clamp } from './art.js';
import { VIACOLD_URL } from '../config.js';

const $ = (id) => document.getElementById(id);
const PLACEHOLDER_URL = 'https://example.com';
const TYPE_INPUT = { url: 'fUrl', whatsapp: 'fPhone', instagram: 'fUser', menu: 'fMenu', maps: 'fPlace', reviews: 'fReview' };
const TYPE_ERR = { url: 'eUrl', whatsapp: 'ePhone', instagram: 'eUser', menu: 'eMenu', maps: 'ePlace', reviews: 'eReview' };
const FIELD_KEY = { fUrl: 'url', fPhone: 'phone', fMsg: 'message', fUser: 'user', fMenu: 'menu', fPlace: 'place', fReview: 'review' };

export function createEditor({ samplePhoto }) {
  const dpr = () => Math.min(2, window.devicePixelRatio || 1);
  const S = {
    type: 'url',
    fields: { url: '', phone: '', message: '', user: '', menu: '', place: '', review: '' },
    design: defaultDesign(),
    variant: 'original',
    dest: { empty: true },
    model: null,
    toolong: false,
    results: { original: null },
    suggestion: null,
    searching: false,
    note: null,
    token: 0,
    res: { mode: '1024', custom: 1500, cm: 4, ppi: 300 },
    dl: { status: null, check: null, err: null, busy: false },
    idSeq: 0,
  };
  let verifyTimer = 0;

  /* ================= Tabs ================= */
  const tabs = ['content', 'design', 'download'].map((n) => ({ name: n, btn: $('tab-' + n), panel: $('panel-' + n) }));
  function selectTab(name, focus) {
    tabs.forEach((x) => {
      const on = x.name === name;
      x.btn.setAttribute('aria-selected', String(on));
      x.btn.tabIndex = on ? 0 : -1;
      x.panel.hidden = !on;
      if (on && focus) x.btn.focus();
    });
    if (name === 'download') renderSummary();
  }
  tabs.forEach((x, i) => {
    x.btn.addEventListener('click', () => selectTab(x.name));
    x.btn.addEventListener('keydown', (e) => {
      let j = -1;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') j = (i + tabs.length - 1) % tabs.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = tabs.length - 1;
      if (j >= 0) { e.preventDefault(); selectTab(tabs[j].name, true); }
    });
  });

  /* ================= Content ================= */
  document.querySelectorAll('input[name="ctype"]').forEach((r) => r.addEventListener('change', () => {
    S.type = r.value;
    document.querySelectorAll('.field[data-type]').forEach((f) => { f.hidden = f.dataset.type !== S.type; });
    onContent();
  }));
  Object.keys(FIELD_KEY).forEach((id) => {
    $(id).addEventListener('input', () => { S.fields[FIELD_KEY[id]] = $(id).value; onContent(); });
  });

  function onContent() {
    S.dest = buildDestination(S.type, S.fields);
    update();
  }

  function renderContentFeedback() {
    Object.values(TYPE_ERR).concat('eMsg').forEach((id) => { $(id).textContent = ''; });
    Object.values(TYPE_INPUT).concat('fMsg').forEach((id) => $(id).removeAttribute('aria-invalid'));
    let key = null, fix = null;
    if (S.dest.ok === false) { key = S.dest.error; fix = S.dest.fix; }
    else if (S.dest.ok && S.toolong) key = 'err.toolong';
    if (!key) return;
    const isMsg = key === 'err.message';
    const box = $(isMsg ? 'eMsg' : TYPE_ERR[S.type]);
    $(isMsg ? 'fMsg' : TYPE_INPUT[S.type]).setAttribute('aria-invalid', 'true');
    box.textContent = t(key);
    if (fix) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = t('err.fix', { value: fix });
      b.addEventListener('click', () => {
        const input = $(TYPE_INPUT[S.type]);
        input.value = fix; S.fields[FIELD_KEY[input.id]] = fix; input.focus(); onContent();
      });
      box.appendChild(b);
    }
  }

  function renderDest() {
    const out = $('destOut'), info = $('destInfo');
    if (S.dest.ok && S.model) {
      out.textContent = S.dest.url; out.classList.remove('empty');
      const q = S.model.qr;
      info.textContent = `${t('dest.info', { v: q.version, n: q.n, l: q.level })} · ${t('dest.chars', { c: S.dest.url.length })}`;
    } else {
      out.textContent = t('dest.empty'); out.classList.add('empty'); info.textContent = '';
    }
  }

  /* ================= Design controls ================= */
  const slider = (el) => {
    const min = +el.min, max = +el.max;
    el.style.setProperty('--v', (((+el.value - min) / (max - min)) * 100).toFixed(1) + '%');
  };
  const RANGES = {
    gAngle: ['angle', (v) => `${v}°`], dFill: ['fill', (v) => `${v}%`], logoSize: ['logoScale', (v) => `${v}%`],
    qrScale: ['qrScale', (v) => t('d.sizeValue', { p: v })], pIntensity: ['photoIntensity', (v) => `${v}%`],
    pVeil: ['veil', (v) => `${v}%`], pScale: ['photoScale', (v) => `${v}%`], pX: ['photoX', (v) => String(v)], pY: ['photoY', (v) => String(v)],
  };
  Object.entries(RANGES).forEach(([id, [key]]) => {
    $(id).addEventListener('input', () => { S.design[key] = Number($(id).value); renderRangeOutputs(); update(); });
  });
  function renderRangeOutputs() {
    Object.entries(RANGES).forEach(([id, [key, fmt]]) => {
      const el = $(id);
      el.value = S.design[key]; slider(el);
      $(id + 'Out').textContent = fmt(S.design[key]);
    });
  }

  const COLORS = [['cFg', 'cFgHex', 'fg'], ['cBg', 'cBgHex', 'bg'], ['cFg2', 'cFg2Hex', 'fg2']];
  const norm = (h) => toHex(parseHex(h) || [0, 0, 0]);
  COLORS.forEach(([cid, hid, key]) => {
    $(cid).addEventListener('input', () => { S.design[key] = $(cid).value.toUpperCase(); $(hid).value = S.design[key]; $(hid).removeAttribute('aria-invalid'); update(); });
    $(hid).addEventListener('input', () => {
      let v = $(hid).value.trim();
      if (v && v[0] !== '#') v = '#' + v;
      if (isHex(v)) { S.design[key] = norm(v).toUpperCase(); $(cid).value = norm(v); $(hid).removeAttribute('aria-invalid'); update(); } else $(hid).setAttribute('aria-invalid', 'true');
    });
    $(hid).addEventListener('blur', () => { $(hid).value = S.design[key]; $(hid).removeAttribute('aria-invalid'); });
  });
  $('gradOn').addEventListener('change', () => { S.design.gradient = $('gradOn').checked; $('gradBox').hidden = !S.design.gradient; update(); });
  document.querySelectorAll('input[name="shape"]').forEach((r) => r.addEventListener('change', () => { S.design.shape = r.value; update(); }));
  document.querySelectorAll('input[name="eye"]').forEach((r) => r.addEventListener('change', () => { S.design.eye = r.value; update(); }));

  function renderContrast() {
    const d = S.design;
    const ratio = Math.min(contrast(d.fg, d.bg), d.gradient ? contrast(d.fg2, d.bg) : 21);
    $('contrastOut').textContent = t('d.contrast', { r: num(ratio, 1) });
    const w = $('contrastWarn');
    const inverted = luminance(d.fg) > luminance(d.bg);
    if (ratio < 3) { w.hidden = false; w.textContent = t('d.contrastLow'); }
    else if (inverted) { w.hidden = false; w.textContent = t('d.inverted'); }
    else w.hidden = true;
  }

  function syncUI() {
    const d = S.design;
    COLORS.forEach(([cid, hid, key]) => { $(cid).value = norm(d[key]); $(hid).value = d[key].toUpperCase(); $(hid).removeAttribute('aria-invalid'); });
    $('gradOn').checked = d.gradient; $('gradBox').hidden = !d.gradient;
    document.querySelectorAll('input[name="shape"]').forEach((r) => { r.checked = r.value === d.shape; });
    document.querySelectorAll('input[name="eye"]').forEach((r) => { r.checked = r.value === d.eye; });
    renderRangeOutputs();
    $('photoBox').hidden = !d.photo; $('photoRemove').hidden = !d.photo;
    $('photoBtn').firstElementChild.textContent = t(d.photo ? 'p.change' : 'p.add');
    $('logoBox').hidden = !d.logo; $('logoRemove').hidden = !d.logo;
    $('logoBtn').firstElementChild.textContent = t(d.logo ? 'd.logoChange' : 'd.logoAdd');
    renderContrast();
  }

  $('resetDesign').addEventListener('click', () => { S.design = defaultDesign(); syncUI(); update(); });

  /* ---------- Photo and logo (processed locally) ---------- */
  async function decodeFile(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* fall through */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode(); return img;
    } finally { URL.revokeObjectURL(url); }
  }
  const dims = (im) => [im.width || im.naturalWidth, im.height || im.naturalHeight];

  async function loadPhoto(file) {
    const err = $('ePhoto'); err.textContent = '';
    if (!file || !/^image\/(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.type)) { err.textContent = t('p.errType'); return; }
    try {
      const im = await decodeFile(file);
      const [w, h] = dims(im), k = Math.min(1, 2048 / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
      if (im.close) im.close();
      let url = null;
      setPhoto({ id: ++S.idSeq + 1000, img: c, w: c.width, h: c.height, get url() { return url || (url = c.toDataURL('image/jpeg', 0.88)); } });
    } catch (e) { err.textContent = t('p.errRead'); }
  }
  function setPhoto(p) {
    S.design.photo = p; S.design.photoX = 0; S.design.photoY = 0; S.design.photoScale = 100;
    syncUI(); update();
  }
  $('photoBtn').addEventListener('click', () => $('photoFile').click());
  $('photoFile').addEventListener('change', (e) => { loadPhoto(e.target.files[0]); e.target.value = ''; });
  $('photoSample').addEventListener('click', () => { $('ePhoto').textContent = ''; setPhoto(samplePhoto); });
  $('photoRemove').addEventListener('click', () => { S.design.photo = null; syncUI(); update(); });

  async function loadLogo(file) {
    const err = $('eLogo'); err.textContent = '';
    if (!file || !/^image\/(png|jpe?g|webp|gif|svg\+xml)$/i.test(file.type)) { err.textContent = t('p.errType'); return; }
    try {
      let img, url, w, h;
      if (file.type === 'image/svg+xml') {
        url = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
        img = new Image(); img.src = url; await img.decode();
        w = img.naturalWidth || 512; h = img.naturalHeight || 512;
      } else {
        const im = await decodeFile(file);
        const [iw, ih] = dims(im), k = Math.min(1, 512 / Math.max(iw, ih));
        img = document.createElement('canvas');
        img.width = Math.max(1, Math.round(iw * k)); img.height = Math.max(1, Math.round(ih * k));
        img.getContext('2d').drawImage(im, 0, 0, img.width, img.height);
        if (im.close) im.close();
        w = img.width; h = img.height; url = img.toDataURL('image/png');
      }
      S.design.logo = { id: ++S.idSeq + 2000, img, url, w, h };
      syncUI(); update();
    } catch (e) { err.textContent = t('p.errRead'); }
  }
  $('logoBtn').addEventListener('click', () => $('logoFile').click());
  $('logoFile').addEventListener('change', (e) => { loadLogo(e.target.files[0]); e.target.value = ''; });
  $('logoRemove').addEventListener('click', () => { S.design.logo = null; $('eLogo').textContent = ''; syncUI(); update(); });

  /* ================= Download settings ================= */
  document.querySelectorAll('input[name="res"]').forEach((r) => r.addEventListener('change', () => {
    S.res.mode = r.value;
    $('customBox').hidden = r.value !== 'custom'; $('printBox').hidden = r.value !== 'print';
    update();
  }));
  $('customPx').addEventListener('input', () => { S.res.custom = $('customPx').value; update(); });
  $('printCm').addEventListener('input', () => { S.res.cm = $('printCm').value; update(); });
  $('printPpi').addEventListener('change', () => { S.res.ppi = +$('printPpi').value; update(); });

  /** Pixel size of the file (and of the reading test). */
  function size() {
    const m = S.res.mode;
    if (m === 'custom') { const r = parsePx(S.res.custom); return r.ok ? { ok: true, px: r.px } : { ok: false, err: 'err.px', box: 'ePx' }; }
    if (m === 'print') {
      const cm = parseNum(S.res.cm);
      if (!(cm >= 0.5 && cm <= 300)) return { ok: false, err: 'err.cm', box: 'eCm' };
      const px = cmToPx(cm, S.res.ppi);
      if (px < MIN_PX || px > MAX_PX) return { ok: false, err: 'err.cm', box: 'eCm' };
      return { ok: true, px, cm, ppi: S.res.ppi, print: true };
    }
    return { ok: true, px: parseInt(m, 10) };
  }

  function renderSummary() {
    const sz = size();
    $('ePx').textContent = ''; $('eCm').textContent = '';
    $('customPx').toggleAttribute('aria-invalid', !sz.ok && sz.box === 'ePx');
    $('printCm').toggleAttribute('aria-invalid', !sz.ok && sz.box === 'eCm');
    if (!sz.ok) $(sz.box).textContent = t(sz.err);
    const d = S.design, q = S.model ? S.model.qr : null;
    const px = sz.ok ? sz.px : 0;
    const unit = q && px ? layout(q.n, px, d.qrScale / 100).unit : 0;
    $('sumQr').textContent = t('dl.sum.qrVal', { p: d.qrScale, u: unit ? num(unit, 1) : '—' });
    $('sumFile').textContent = sz.ok ? t('dl.sum.fileVal', { px }) : '—';
    $('sumPrint').textContent = sz.ok && sz.print ? t('dl.sum.printVal', { cm: num(sz.cm, 2), ppi: sz.ppi }) : t('dl.sum.printNone');
    const eq = $('printEquiv'), mod = $('printModule'), warn = $('printWarn');
    if (S.res.mode === 'print' && sz.ok) {
      eq.textContent = t('dl.equiv', { px });
      if (unit) {
        const mm = (unit / sz.ppi) * 25.4;
        mod.textContent = t('dl.module', { mm: num(mm, 2) });
        warn.hidden = mm >= 0.4; warn.textContent = t('dl.moduleWarn');
      } else { mod.textContent = ''; warn.hidden = true; }
    } else { eq.textContent = ''; mod.textContent = ''; warn.hidden = true; }
  }

  /* ================= Update cycle ================= */
  function activeDesign() {
    const sg = S.suggestion;
    return S.variant === 'suggested' && sg && sg.found ? { ...S.design, ...sg.patch } : S.design;
  }
  const versionLabel = () => t(S.variant === 'suggested' ? 'r.suggested' : 'r.original');

  function update(opts = {}) {
    S.token++; clearTimeout(verifyTimer);
    S.suggestion = null; S.variant = 'original'; S.searching = false; S.note = opts.note || null;
    S.dl.check = null; S.dl.status = null; S.dl.err = null;
    S.toolong = false; S.model = null;
    if (S.dest.ok) {
      try { S.model = createModel(S.dest.url, S.design); } catch (e) { S.toolong = true; }
    }
    renderContentFeedback(); renderDest(); renderContrast(); renderSummary();
    const sz = size();
    S.results.original = S.model && sz.ok ? { status: 'checking' } : null;
    renderPreview(); renderReading(); renderDownloadMessages();
    if (S.model && sz.ok) verifyTimer = setTimeout(runVerify, 300);
  }

  async function runVerify() {
    const token = S.token, sz = size();
    if (!S.model || !sz.ok) return;
    const url = S.dest.url, design = S.design;
    let r;
    try { r = await verifyDesign(url, design, sz.px); } catch (e) { r = { status: 'fail', size: sz.px, n: S.model.qr.n }; }
    if (token !== S.token) return;
    S.results.original = r;
    renderReading(); renderPreviewChip();
    if (r.status === 'ok') return;
    S.searching = true; renderReading();
    let res;
    try {
      res = await findAdjustment(url, design, sz.px, { isCancelled: () => token !== S.token });
    } catch (e) { res = { found: false, reason: 'none', unit: 0 }; }
    if (res === null || token !== S.token) return;
    S.searching = false; S.suggestion = res;
    renderReading(); renderPreviewChip();
  }

  /* ================= Preview ================= */
  const frame = $('slotEditor'), canvas = $('previewCanvas');
  function renderPreview() {
    const px = clamp(Math.round((frame.clientWidth || 480) * dpr()), 240, 1400);
    let model = S.model, placeholder = false;
    if (!model) { try { model = createModel(PLACEHOLDER_URL, S.design); } catch (e) { return; } placeholder = true; }
    const d = activeDesign();
    if (d !== S.design && !placeholder) model = createModel(S.dest.url, d);
    renderToCanvas(model, px, canvas);
    canvas.classList.toggle('placeholder', placeholder);
    $('previewEmpty').hidden = !placeholder;
    const sz = size();
    $('metaFile').textContent = sz.ok ? `${sz.px} × ${sz.px} px` : '—';
    const L = layout(model.qr.n, sz.ok ? sz.px : 1024, d.qrScale / 100);
    $('metaMod').textContent = placeholder ? '—' : t('prev.mod', { n: model.qr.n, u: num(L.unit, 1) });
    renderPreviewChip();
  }
  new ResizeObserver(() => { if (frame.clientWidth) renderPreview(); }).observe(frame);

  const STATE_KEY = { ok: 'r.ok', fail: 'r.fail', fragile: 'r.fragile', checking: 'r.testing' };
  const resultFor = (v) => (v === 'suggested' ? (S.suggestion && S.suggestion.found ? S.suggestion.result : null) : S.results.original);
  function renderPreviewChip() {
    const chip = $('previewChip');
    const r = S.model ? resultFor(S.variant) : null;
    chip.hidden = !r;
    if (!r) return;
    chip.dataset.state = r.status; chip.textContent = t(STATE_KEY[r.status]);
  }

  /* ================= Reading panel ================= */
  const dotOf = (row) => row.querySelector('.dot');
  function statusText(r) {
    if (!r) return t('r.pending');
    if (r.status === 'fail' && r.wrong) return t('r.wrong');
    return t(STATE_KEY[r.status]);
  }
  function boundText(r, version) {
    if (!r || !r.n) return '';
    let s = t('r.bound', { version, px: r.size, n: r.n });
    if (r.capped) s += ' · ' + t('r.capped', { px: r.size });
    return s;
  }
  const changeVal = (k, v) => (k === 'photoIntensity' || k === 'veil' ? String(v) : String(v).toUpperCase());

  function renderReading() {
    const R = S.model ? S.results.original : null;
    const st = R ? R.status : 'idle';
    dotOf($('readOriginal')).dataset.state = st;
    $('readStatus').textContent = statusText(R);
    $('readBound').textContent = R && R.status !== 'checking' ? boundText(R, t('r.original')) : '';

    const sg = S.suggestion, hasSg = !!(sg && sg.found && R && R.status !== 'ok' && R.status !== 'checking');
    const none = !!(sg && sg.found === false && R && R.status !== 'ok' && R.status !== 'checking');
    $('readSuggest').hidden = !hasSg; $('readNone').hidden = !none;
    if (hasSg) {
      $('sgTitle').textContent = t('r.contrastTitle');
      $('sgBody').textContent = t(S.design.photo ? 'r.contrastBody' : 'r.colorBody');
      const ul = $('sgChanges'); ul.textContent = '';
      sg.changes.forEach((c) => { const li = document.createElement('li'); li.textContent = t('r.ch.' + c.key, { a: changeVal(c.key, c.from), b: changeVal(c.key, c.to) }); ul.appendChild(li); });
      const grp = $('edCompare'); grp.dataset.v = S.variant;
      grp.querySelectorAll('button').forEach((b) => { const on = b.dataset.variant === S.variant; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
      dotOf($('readSuggested')).dataset.state = sg.result.status;
      $('sgStatus').textContent = statusText(sg.result);
      $('sgBound').textContent = boundText(sg.result, t('r.suggested'));
    }
    if (none) {
      $('noneTitle').textContent = t(sg.reason === 'size' ? 'r.sizeTitle' : 'r.noneTitle');
      $('noneBody').textContent = sg.reason === 'size' ? t('r.sizeBody', { u: num(sg.unit || R.unit || 0, 1) }) : t('r.noneBody');
      const tips = $('noneTips'); tips.textContent = '';
      const list = sg.reason === 'size' ? ['r.tip.size', 'r.tip.link'] : ['r.tip.size', 'r.tip.link'];
      if (sg.reason !== 'size') {
        if (S.design.shape !== 'square' || S.design.fill < 100) list.push('r.tip.shape');
        if (S.design.logo) list.push('r.tip.logo');
        if (S.design.photo) list.push('r.tip.photo');
      }
      list.forEach((k) => { const li = document.createElement('li'); li.textContent = t(k); tips.appendChild(li); });
    }
    const note = $('readNote');
    let msg = null;
    if (S.searching) msg = t('r.searching');
    else if (S.note) msg = t(S.note);
    else if (R && R.status === 'fragile') msg = t('r.fragileBody');
    else if (S.model && luminance(S.design.fg) > luminance(S.design.bg)) msg = t('r.inverted');
    note.hidden = !msg; note.textContent = msg || '';
    note.style.color = S.searching || S.note ? 'var(--cyan)' : '';
  }

  const edGroup = $('edCompare');
  const edBtns = Array.from(edGroup.querySelectorAll('button'));
  function setVariant(v, focus) {
    S.variant = v; renderPreview(); renderReading(); renderDownloadMessages();
    if (focus) edBtns.find((b) => b.dataset.variant === v).focus();
  }
  edBtns.forEach((b, i) => {
    b.addEventListener('click', () => setVariant(b.dataset.variant));
    b.addEventListener('keydown', (e) => {
      if (['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); setVariant(edBtns[(i + 1) % edBtns.length].dataset.variant, true); }
    });
  });
  $('applyBtn').addEventListener('click', () => {
    const sg = S.suggestion;
    if (!sg || !sg.found) return;
    Object.assign(S.design, sg.patch);
    syncUI(); update({ note: 'r.applied' });
  });

  /* ================= Downloads ================= */
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  function slug() {
    try { return new URL(S.dest.url).hostname.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 28) || S.type; } catch (e) { return S.type; }
  }
  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function renderDownloadMessages() {
    const dls = $('dlStatus'), chk = $('dlCheck'), er = $('dlErr');
    const ok = !!(S.model && size().ok);
    $('dlPng').disabled = !ok || S.dl.busy; $('dlSvg').disabled = !ok || S.dl.busy;
    dls.textContent = S.dl.busy ? t('dl.working') : S.dl.status ? t('dl.done', { name: S.dl.status }) : (!S.model ? t('dl.needValid') : '');
    er.textContent = S.dl.err ? t(S.dl.err) : '';
    const c = S.dl.check;
    chk.hidden = !c;
    if (c) {
      chk.dataset.ok = String(c.state === 'ok'); chk.dataset.state = c.state;
      const key = { ok: 'dl.checkedOk', fragile: 'dl.checkedFragile', fail: 'dl.checkedFail' }[c.state];
      chk.textContent = `${t(c.version === 'suggested' ? 'r.suggested' : 'r.original')} · ${t(key)}${c.capped ? ' ' + t('r.capped', { px: c.size }) : ''}`;
    }
    const after = $('afterDl');
    after.hidden = !(VIACOLD_URL && S.dl.status);
  }

  async function download(kind) {
    const sz = size();
    if (!S.model || !sz.ok || S.dl.busy) return;
    const url = S.dest.url, design = activeDesign(), px = sz.px;
    S.dl = { busy: true, status: null, check: null, err: null };
    renderDownloadMessages();
    await nextFrame();
    try {
      const model = createModel(url, design);
      let name, res;
      if (kind === 'png') {
        const cv = renderToCanvas(model, px);
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
        if (!blob) throw new Error('blob');
        name = `qr-${slug()}-${px}px.png`;
        save(blob, name);
        let target = cv;
        if (px > TEST_CAP) { target = document.createElement('canvas'); target.width = target.height = TEST_CAP; const g = target.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, TEST_CAP, TEST_CAP); }
        res = await readCanvas(target, url);
        res.size = target.width; res.capped = px > TEST_CAP;
      } else {
        const dim = sz.print ? { width: `${sz.cm}cm`, height: `${sz.cm}cm` } : {};
        const svg = sceneToSvg(buildScene(model, px), model, { title: `QR · ${url}`, ...dim });
        name = `qr-${slug()}.svg`;
        save(new Blob([svg], { type: 'image/svg+xml' }), name);
        res = await verifySvg(model, px, url);
      }
      S.dl = { busy: false, status: name, err: null, check: { state: res.full ? (res.half ? 'ok' : 'fragile') : 'fail', version: S.variant, size: res.size, capped: res.capped } };
    } catch (e) {
      S.dl = { busy: false, status: null, check: null, err: 'dl.err' };
    }
    renderDownloadMessages();
  }
  $('dlPng').addEventListener('click', () => download('png'));
  $('dlSvg').addEventListener('click', () => download('svg'));

  /* ================= Language: re-render dynamic text, keep all state ================= */
  document.addEventListener('langchange', () => {
    syncUI();
    renderContentFeedback(); renderDest(); renderSummary(); renderReading(); renderPreview(); renderDownloadMessages();
  });

  // Initial state
  if (VIACOLD_URL) $('afterLink').href = VIACOLD_URL;
  syncUI();
  update();

  return {
    state: S, selectTab, focusContent() { selectTab('content'); $(TYPE_INPUT[S.type]).focus({ preventScroll: true }); },
    get landed() { return true; },
  };
}
