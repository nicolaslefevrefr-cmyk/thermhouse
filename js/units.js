// Display units. The project, the solver and the saved files always use SI (metres, degrees Celsius, seconds, watts):
// only what is shown and typed is converted here.
const FT = 0.3048;
export const LENGTHS = { m: { name: 'Metres (m)', k: 1, d: 2, fine: 4 }, cm: { name: 'Centimetres (cm)', k: 100, d: 1, fine: 2 }, mm: { name: 'Millimetres (mm)', k: 1000, d: 0, fine: 1 }, ft: { name: 'Feet (ft)', k: 1 / FT, d: 2, fine: 3 } };
export const TEMPS = { C: { name: 'Celsius (°C)', unit: '°C' }, F: { name: 'Fahrenheit (°F)', unit: '°F' } };
export const U = { len: 'm', temp: 'C' };
export function setUnits(u) { U.len = u && LENGTHS[u.len] ? u.len : 'm'; U.temp = u && TEMPS[u.temp] ? u.temp : 'C'; }
const us = () => U.len === 'ft', trim = s => s.includes('.') ? s.replace(/\.?0+$/, '') : s;
const fix = (v, d) => Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';

// A quantity: unit label, conversion from SI and back, default decimals
export const Q = {
  len: { unit: () => U.len, to: v => v * LENGTHS[U.len].k, from: v => v / LENGTHS[U.len].k, d: () => LENGTHS[U.len].d },
  temp: { unit: () => TEMPS[U.temp].unit, to: v => U.temp === 'F' ? v * 1.8 + 32 : v, from: v => U.temp === 'F' ? (v - 32) / 1.8 : v, d: () => 1 },
  dtemp: { unit: () => U.temp === 'F' ? '°F' : 'K', to: v => U.temp === 'F' ? v * 1.8 : v, from: v => U.temp === 'F' ? v / 1.8 : v, d: () => 2 },
  speed: { unit: () => us() ? 'ft/s' : 'm/s', to: v => us() ? v / FT : v, from: v => us() ? v * FT : v, d: () => 2 },
  area: { unit: () => us() ? 'ft²' : 'm²', to: v => us() ? v / FT / FT : v, from: v => v, d: () => 1 },
  vol: { unit: () => us() ? 'ft³' : 'm³', to: v => us() ? v / FT / FT / FT : v, from: v => v, d: () => 1 },
  flow: { unit: () => us() ? 'cfm' : 'm³/h', to: v => us() ? v * 60 / (FT * FT * FT) : v * 3600, from: v => v, d: () => 0 }
};
export const show = (q, v, d) => `${fix(Q[q].to(v), d ?? Q[q].d())} ${Q[q].unit()}`;
export const fL = (v, d) => show('len', v, d), fT = (v, d) => show('temp', v, d);
export const fine = v => { const u = LENGTHS[U.len]; return `${trim((v * u.k).toFixed(u.fine))} ${U.len}`; }; // small lengths, without losing digits
export const edit = (q, v) => v === null || v === undefined || v === '' ? '' : trim(Q[q].to(+v).toFixed(q === 'len' ? LENGTHS[U.len].fine : 3));
// Rounding step used when drawing and dragging: 5 cm, or 1 inch when working in feet
export const snapStep = () => us() ? FT / 12 : 0.05;
export const rnd = v => { const s = snapStep(); return Math.round(Math.round(v / s) * s * 1e6) / 1e6; };

const LU = { m: 1, cm: 0.01, mm: 0.001, ft: FT, "'": FT, in: FT / 12, '"': FT / 12 };
// Reads what was typed: "2.5" (current unit), "250 cm", "8 ft", 8'6", 5 ft 6 in, "68 F", "20 °C". Returns SI, or NaN.
export function parse(q, text) {
  let s = String(text).trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"'); if (q !== 'len' && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ''); s = s.replace(',', '.'); if (!s) return NaN; // 1,500 W but 2,5 m
  if (q === 'len') {
    s = s.replace(/met(er|re)s?/g, 'm').replace(/feet|foot/g, 'ft').replace(/inch(es)?/g, 'in'); const sign = /^[-−]/.test(s) ? -1 : 1; s = s.replace(/^[-−]\s*/, ''); if (/^(\d+\.?\d*|\.\d+)(e-?\d+)?$/.test(s)) return sign * Q.len.from(+s);
    let t = 0, rest = s.replace(/(\d+\.?\d*|\.\d+)\s*(mm|cm|m|ft|in|'|")/g, (_, n, u) => { t += n * LU[u]; return ''; }).trim(); if (/^(\d+\.?\d*)$/.test(rest) && /'|ft/.test(s)) { t += rest * LU.in; rest = ''; } return rest ? NaN : sign * t;
  }
  const m = /^([-−]?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)\s*(.*)$/.exec(s); if (!m) return NaN; const v = +m[1].replace('−', '-'), u = m[2].replace('°', '').trim();
  if (q === 'temp') return u === 'c' ? v : u === 'f' ? (v - 32) / 1.8 : u === 'k' ? v - 273.15 : u ? NaN : Q.temp.from(v);
  if (q === 'speed') return u === 'm/s' ? v : u === 'km/h' ? v / 3.6 : u === 'ft/s' ? v * FT : u === 'mph' ? v * 0.44704 : u ? NaN : Q.speed.from(v);
  return u ? NaN : q && Q[q] ? Q[q].from(v) : v;
}
