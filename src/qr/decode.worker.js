import jsQR from 'jsqr';

self.onmessage = (e) => {
  const { id, w, h, buf } = e.data;
  let text = null;
  try {
    const r = jsQR(new Uint8ClampedArray(buf), w, h, { inversionAttempts: 'attemptBoth' });
    text = r ? r.data : null;
  } catch (err) { text = null; }
  self.postMessage({ id, text });
};
