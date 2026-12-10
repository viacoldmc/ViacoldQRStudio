/**
 * Official Viacold website.
 * Set it here, or at build time with VITE_VIACOLD_URL=https://example.com npm run build.
 * While empty or invalid, every link to the Viacold site stays hidden.
 */
const OFFICIAL_URL = '';

function valid(u) {
  try {
    const x = new URL(String(u).trim());
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : '';
  } catch (e) { return ''; }
}

export const VIACOLD_URL = valid(import.meta.env.VITE_VIACOLD_URL || OFFICIAL_URL);
