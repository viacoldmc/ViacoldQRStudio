// Pure-logic tests. Run: npm run test:unit
import assert from 'node:assert/strict';
import { encode, functionMask, alignmentPositions, hasCenterAlignment } from '../src/qr/matrix.js';
import { buildDestination, parseHttp } from '../src/qr/content.js';
import { cmToPx, parsePx } from '../src/qr/units.js';
import { layout, buildScene, defaultDesign, sceneToSvg, logoClear, createModel, QUIET } from '../src/qr/compose.js';
import { contrast, mix } from '../src/qr/color.js';
import { buildCandidates } from '../src/qr/suggest.js';
import { dictionaries } from '../src/i18n/index.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ok  ' + name); };

// ISO 18004 raw data modules per version (data + EC + remainder bits).
const RAW = [208, 359, 567, 807, 1079, 1383, 1568, 1936, 2336, 2768, 3232, 3728, 4256, 4651, 5243, 5867, 6523, 7211, 7931, 8683];

test('function-pattern mask matches the standard for versions 1-20', () => {
  RAW.forEach((raw, i) => {
    const v = i + 1, n = v * 4 + 17;
    const m = functionMask(n, v);
    const fn = m.reduce((a, b) => a + b, 0);
    assert.equal(n * n - fn, raw, `version ${v}`);
  });
});

test('alignment positions and centre detection', () => {
  assert.deepEqual(alignmentPositions(2), [6, 18]);
  assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
  assert.equal(hasCenterAlignment(7), true);
  assert.equal(hasCenterAlignment(6), false);
  assert.equal(hasCenterAlignment(14), false);
});

test('encoder produces valid finder patterns and steps ECC down only when needed', () => {
  const q = encode('https://example.com/menu', 'H');
  assert.equal(q.level, 'H');
  assert.equal(q.n, q.version * 4 + 17);
  for (let i = 0; i < 7; i++) assert.equal(q.dark[i], 1); // top row of finder
  assert.equal(q.dark[7 * q.n + 7], 0 + q.dark[7 * q.n + 7]); // sanity access
  const big = encode('https://example.com/' + 'a'.repeat(1400), 'H');
  assert.notEqual(big.level, 'H');
  assert.throws(() => encode('x'.repeat(4000), 'M'), /toolong/);
});

test('content builders: link, whatsapp, instagram, maps, reviews', () => {
  assert.equal(buildDestination('url', { url: 'https://viacold.com/a?b=1' }).url, 'https://viacold.com/a?b=1');
  assert.equal(buildDestination('url', { url: 'viacold.com' }).error, 'err.noScheme');
  assert.equal(buildDestination('url', { url: 'viacold.com' }).fix, 'https://viacold.com');
  assert.equal(buildDestination('url', { url: 'ftp://x.com' }).error, 'err.protocol');
  assert.equal(buildDestination('url', { url: 'javascript:alert(1)' }).error, 'err.protocol');
  assert.equal(buildDestination('url', { url: 'https://a b.com' }).error, 'err.spaces');
  assert.equal(buildDestination('url', { url: 'hola' }).error, 'err.invalidUrl');
  assert.equal(buildDestination('url', { url: '' }).empty, true);
  assert.equal(buildDestination('whatsapp', { phone: '+52 55 1234 5678' }).url, 'https://wa.me/525512345678');
  assert.equal(buildDestination('whatsapp', { phone: '+52 55 1234 5678', message: 'Hola mundo' }).url, 'https://wa.me/525512345678?text=Hola%20mundo');
  assert.equal(buildDestination('whatsapp', { phone: '123' }).error, 'err.phone');
  assert.equal(buildDestination('whatsapp', { phone: 'abc' }).error, 'err.phone');
  assert.equal(buildDestination('instagram', { user: '@viacold' }).url, 'https://instagram.com/viacold');
  assert.equal(buildDestination('instagram', { user: 'https://www.instagram.com/viacold/' }).url, 'https://instagram.com/viacold');
  assert.equal(buildDestination('instagram', { user: 'no spaces' }).error, 'err.user');
  assert.match(buildDestination('maps', { place: 'Av. Reforma 100, CDMX' }).url, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Av\.%20Reforma/);
  assert.equal(buildDestination('maps', { place: 'https://maps.app.goo.gl/abc123' }).ok, true);
  assert.equal(buildDestination('maps', { place: 'https://example.com/x' }).error, 'err.notMaps');
  assert.equal(buildDestination('reviews', { review: 'https://g.page/r/CabcdEFG/review' }).ok, true);
  assert.equal(buildDestination('reviews', { review: 'ChIJN1t_tDeuEmsRUsoyG83frY4' }).url, 'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4');
  assert.equal(buildDestination('reviews', { review: 'https://example.com' }).error, 'err.notReviews');
  assert.equal(buildDestination('menu', { menu: 'https://menu.example.com/carta.pdf' }).ok, true);
  assert.equal(parseHttp('https://münchen.de/straße').url, new URL('https://münchen.de/straße').href);
});

test('print maths: 4 cm at 300 ppi is about 472 px', () => {
  assert.equal(cmToPx(4, 300), 472);
  assert.equal(cmToPx(10, 150), 591);
  assert.deepEqual(parsePx('1024'), { ok: true, px: 1024 });
  assert.equal(parsePx('63').ok, false);
  assert.equal(parsePx('9000').ok, false);
  assert.equal(parsePx('12.5').ok, false);
  assert.equal(parsePx('').ok, false);
});

test('layout always keeps a quiet zone of at least four modules', () => {
  for (const n of [21, 25, 29, 33, 57, 81, 177]) {
    for (const size of [256, 472, 512, 1024, 2048, 4096]) {
      for (const sc of [0.4, 0.6, 0.84, 1]) {
        const L = layout(n, size, sc);
        assert.ok(L.ox - L.ax >= QUIET * L.unit - 1e-9, `${n}/${size}/${sc}`);
        assert.ok(L.ax >= -1e-9, 'area inside canvas');
        assert.ok(L.ax + L.area <= size + 1e-9, 'area inside canvas');
        assert.ok(L.ox + L.symbol + QUIET * L.unit <= size + 1e-9, 'quiet zone inside canvas');
      }
    }
  }
});

test('scene + svg share one geometry and protect functional patterns', () => {
  const d = { ...defaultDesign(), shape: 'dot', eye: 'leaf', gradient: true, fill: 80 };
  const model = createModel('https://viacold.com', d);
  const sc = buildScene(model, 1024);
  const svg = sceneToSvg(sc, model);
  assert.ok(svg.includes(`d="${sc.modules}"`));
  assert.ok(svg.includes('linearGradient'));
  assert.ok(svg.startsWith('<?xml'));
  // logo clearing never reaches finders
  const withLogo = { ...d, logo: { w: 100, h: 100, id: 1, url: 'data:image/png;base64,AA==' }, logoScale: 30 };
  const m2 = createModel('https://viacold.com/menu/very/long/path/to/make/it/bigger', withLogo);
  const c = logoClear(m2.qr, withLogo);
  assert.ok(c.c0 >= 9 && c.c1 <= m2.qr.n - 9, 'logo keeps clear of finders');
  assert.equal(m2.qr.level, 'H');
});

test('colour maths', () => {
  assert.ok(Math.abs(contrast('#000000', '#FFFFFF') - 21) < 0.01);
  assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080');
});

test('suggestion candidates keep the photo and never touch the content', () => {
  const d = { ...defaultDesign(), photo: { w: 10, h: 10, id: 1 }, photoIntensity: 100, veil: 0 };
  const c = buildCandidates(d);
  assert.ok(c.length > 8);
  assert.ok(c[0].patch.photoIntensity !== undefined || c[0].patch.veil !== undefined);
  for (const x of c) {
    assert.ok(!('photo' in x.patch) && !('text' in x.patch));
    if (x.patch.photoIntensity !== undefined) assert.ok(x.patch.photoIntensity >= 25);
  }
});

test('all six dictionaries share the same keys and placeholders', () => {
  const base = dictionaries.en;
  const keys = Object.keys(base);
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
  for (const [code, dict] of Object.entries(dictionaries)) {
    assert.deepEqual(Object.keys(dict).sort(), [...keys].sort(), `keys in ${code}`);
    for (const k of keys) {
      assert.ok(dict[k] && dict[k].length, `${code}:${k} empty`);
      assert.equal(ph(dict[k]), ph(base[k]), `${code}:${k} placeholders`);
    }
  }
});

test('headline and button copy match the brief exactly', () => {
  const D = dictionaries;
  assert.equal(D.en['hero.title'], 'Make your QR part of the design.');
  assert.equal(D.en['hero.cta'], 'Create my QR code');
  assert.equal(D.es['hero.title'], 'El QR también es diseño.');
  assert.equal(D.es['hero.cta'], 'Crear mi QR');
  assert.equal(D.pt['hero.title'], 'O código QR também faz parte do design.');
  assert.equal(D.pt['hero.cta'], 'Criar código QR');
  assert.equal(D.fr['hero.title'], 'Le code QR fait aussi partie du design.');
  assert.equal(D.fr['hero.cta'], 'Créer mon code QR');
  assert.equal(D.it['hero.title'], 'Anche il codice QR fa parte del design.');
  assert.equal(D.it['hero.cta'], 'Crea il mio codice QR');
  assert.equal(D.ru['hero.title'], 'QR-код — часть дизайна.');
  assert.equal(D.ru['hero.cta'], 'Создать QR-код');
  assert.equal(D.en['r.ok'], 'Read successfully in this test');
  assert.equal(D.es['r.ok'], 'Lectura confirmada en esta prueba');
  assert.equal(D.en['r.contrastTitle'], 'Adjust contrast');
  assert.equal(D.es['r.contrastTitle'], 'Ajusta el contraste');
  assert.equal(D.en['intro.skip'], 'Skip intro');
});

console.log(`\n${passed} test groups passed`);
