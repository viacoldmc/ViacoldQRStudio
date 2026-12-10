import '@fontsource-variable/tektur/wdth.css';
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './styles/base.css';
import './styles/stage.css';
import './styles/editor.css';

import { initLang, setLang, getLang } from './i18n/index.js';
import { VIACOLD_URL } from './config.js';
import { encode } from './qr/matrix.js';
import { createArt, makeSamplePhoto } from './ui/art.js';
import { createStage } from './ui/stage.js';
import { createBg } from './ui/bggrid.js';
import { createDemo } from './ui/demo.js';
import { createEditor } from './ui/editor.js';
import { runIntro } from './ui/intro.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;

// Language first, so the very first frame (including "Skip intro") is already translated.
$('year').dataset.i18nVars = JSON.stringify({ year: new Date().getFullYear() });
initLang();
const select = $('langSelect');
select.value = getLang();
select.addEventListener('change', () => setLang(select.value));

// Official Viacold link: only shown when a valid URL is configured.
if (VIACOLD_URL) {
  const link = $('viacoldLink');
  link.href = VIACOLD_URL;
  link.hidden = false;
}

// One QR payload drives the cover art and the demo label, so both share the same module grid.
const demoUrl = location.href.split('#')[0].slice(0, 180);
const heroQR = encode(demoUrl, 'Q');
const art = createArt(heroQR);
const stage = createStage({ qr: heroQR, art });
const bg = createBg($('bg'));
const samplePhoto = makeSamplePhoto();
const demo = createDemo({ stage, photo: samplePhoto, url: demoUrl });
const editor = createEditor({ samplePhoto });

function layoutBg() { bg.resize(); bg.setAnchor(stage.anchor()); }
layoutBg();
document.addEventListener('stage:resize', () => { bg.resize(); bg.setAnchor(stage.anchor()); });
document.addEventListener('langchange', () => requestAnimationFrame(() => { stage.measure(); bg.setAnchor(stage.anchor()); }));

// Header gets a surface once the page scrolls.
const header = $('siteHeader');
const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// In-page navigation
document.querySelectorAll('a[href="#demo"]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); stage.scrollToDemo(); }));
document.querySelectorAll('a[href="#top"]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: root.classList.contains('motion') ? 'smooth' : 'auto' }); }));
$('ctaMain').addEventListener('click', () => {
  if (window.matchMedia('(hover: hover)').matches) setTimeout(() => editor.focusContent(), root.classList.contains('motion') ? 1100 : 50);
});

// Intro: once per session, never with reduced motion or a deep link.
if (root.classList.contains('intro-run') && !location.hash) {
  runIntro({ stage, bg });
} else {
  root.classList.remove('intro-run');
  bg.setTime(null);
}

window.__qrs = { demo, editor, stage };
