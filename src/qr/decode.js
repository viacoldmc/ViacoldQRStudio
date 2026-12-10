/** Local QR decoding (jsQR) in a Web Worker, with a main-thread fallback. Nothing leaves the browser. */
let worker = null;
let broken = false;
let seq = 0;
const pending = new Map();
let jsqrPromise = null;

function startWorker() {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL('./decode.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (p) { pending.delete(e.data.id); p.resolve(e.data.text); }
    };
    worker.onerror = () => {
      broken = true;
      worker = null;
      for (const [, p] of pending) p.fallback();
      pending.clear();
    };
  } catch (e) { broken = true; worker = null; }
  return worker;
}

async function decodeInline(img) {
  jsqrPromise = jsqrPromise || import('jsqr');
  const jsQR = (await jsqrPromise).default;
  const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  return r ? r.data : null;
}

/** @param {ImageData} img @returns {Promise<string|null>} decoded text or null */
export function decodeImageData(img) {
  const w = startWorker();
  if (!w) return decodeInline(img);
  return new Promise((resolve) => {
    const id = ++seq;
    const copy = img.data.slice(); // keep the original usable for the fallback path
    pending.set(id, { resolve, fallback: () => decodeInline(img).then(resolve) });
    w.postMessage({ id, w: img.width, h: img.height, buf: copy.buffer }, [copy.buffer]);
  });
}
