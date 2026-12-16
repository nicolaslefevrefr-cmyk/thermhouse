import { Q } from './units.js';
// Scalar colour maps (sRGB stops) and field metadata
export const MAPS = {
  thermal: { name: 'Cold / hot', stops: ['#1b3f8f', '#2f74c9', '#79b4e6', '#d3e4ec', '#f3e3c2', '#f4ad6b', '#e0603a', '#a11a2b'] },
  inferno: { name: 'Inferno', stops: ['#000004', '#320a5e', '#781c6d', '#bc3754', '#ed6925', '#fbb61a', '#fcffa4'] },
  viridis: { name: 'Viridis', stops: ['#440154', '#46327e', '#365c8d', '#277f8e', '#1fa187', '#4ac16d', '#a0da39', '#fde725'] },
  blues:   { name: 'Blues', stops: ['#eef5fd', '#b6d5f8', '#6aabf1', '#257de0', '#1757ac', '#0b2c5c'] }
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export function table(id, n = 256) {
  const s = MAPS[id].stops.map(hex), o = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1) * (s.length - 1), a = Math.min(s.length - 2, Math.floor(t)), f = t - a;
    for (let c = 0; c < 3; c++) o[4 * i + c] = Math.round(s[a][c] * (1 - f) + s[a + 1][c] * f); o[4 * i + 3] = 255;
  }
  return o;
}
export const css = id => `linear-gradient(to top, ${MAPS[id].stops.join(', ')})`;
export const FIELDS = {
  T: { name: 'Temperature', q: 'temp', map: 'thermal', digits: 1, get: (d, a) => d[a] },
  V: { name: 'Air speed', q: 'speed', map: 'viridis', digits: 2, air: true, get: (d, a) => Math.sqrt(d[a + 1] * d[a + 1] + d[a + 2] * d[a + 2] + d[a + 3] * d[a + 3]) },
  W: { name: 'Vertical speed', q: 'speed', map: 'thermal', digits: 2, air: true, sym: true, get: (d, a) => d[a + 3] },
  P: { name: 'Relative pressure', unit: 'Pa', map: 'viridis', digits: 2, air: true, get: (d, a) => d[a + 4] }
};
// Unit and conversion of a field in the current display units
export const fieldUnit = F => F.q ? Q[F.q].unit() : F.unit;
export const fieldTo = (F, v) => F.q ? Q[F.q].to(v) : v;
export const fieldFrom = (F, v) => F.q ? Q[F.q].from(v) : v;
