// Small time-series chart: thin lines, direct end labels, crosshair with tooltip.
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const color = i => SERIES[i % 8];
export const num = (v, d = 1) => Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
export function duration(s) {
  if (!Number.isFinite(s)) return '–'; if (s < 60) return num(s, 1) + ' s'; if (s < 3600) return Math.floor(s / 60) + ' min ' + String(Math.floor(s % 60)).padStart(2, '0') + ' s';
  if (s < 172800) return Math.floor(s / 3600) + ' h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0'); return num(s / 86400, 1) + ' d';
}
function ticks(a, b, n) { const r = (b - a) / n, m = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 2.5, 5, 10].find(k => k * m >= r) * m, o = []; for (let v = Math.ceil(a / s) * s; v <= b + 1e-9 * s; v += s) o.push(+v.toPrecision(10)); return { v: o, d: Math.max(0, Math.min(3, -Math.floor(Math.log10(s) + 1e-9) + (s / m === 2.5 ? 1 : 0))) }; }

export class Chart {
  constructor(root, title, unit) {
    root.classList.add('chart'); root.innerHTML = `<div class="chart-h"><b>${title}</b><span class="muted u1">${unit}</span></div><div class="chart-b"><canvas></canvas><div class="tip" hidden></div></div><div class="legend"></div>`;
    this.root = root; this.unit = unit; this.cv = root.querySelector('canvas'); this.tip = root.querySelector('.tip'); this.lg = root.querySelector('.legend'); this.x = []; this.s = []; this.hx = null;
    const mv = e => { const r = this.cv.getBoundingClientRect(); this.hx = e.clientX - r.left; this.draw(); }; this.cv.addEventListener('pointermove', mv); this.cv.addEventListener('pointerdown', mv); this.cv.addEventListener('pointerleave', () => { this.hx = null; this.draw(); });
  }
  setUnit(u) { if (u !== this.unit) { this.unit = u; this.root.querySelector('.u1').textContent = u; } }
  set(x, series) { // series: [{name, values, i}]
    this.x = x; this.s = series; const k = series.map(s => s.name).join('|');
    if (k !== this.k) { this.k = k; this.lg.replaceChildren(...(series.length > 1 ? series.map(s => { const e = document.createElement('span'), i = document.createElement('i'); i.style.background = color(s.i); e.append(i, s.name); return e; }) : [])); }
    this.draw();
  }
  draw() {
    const c = this.cv, w = c.clientWidth, h = c.clientHeight, r = Math.min(2, devicePixelRatio || 1); if (!w) return; if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); const X = this.x, n = X.length; g.font = '11px system-ui, sans-serif';
    if (n < 2) { g.fillStyle = '#5b6b77'; g.fillText('Curves appear while the simulation runs.', 8, h / 2); this.tip.hidden = true; return; }
    let lo = Infinity, hi = -Infinity; for (const s of this.s) for (const v of s.values) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } if (!(hi > lo)) { hi = lo + 1; lo -= 1; } const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const L = 42, R = 8, T = 6, B = 18, x0 = X[0], x1 = X[n - 1] || 1, div = x1 > 172800 ? 86400 : x1 > 7200 ? 3600 : x1 > 180 ? 60 : 1, un = { 86400: 'd', 3600: 'h', 60: 'min', 1: 's' }[div];
    const px = t => L + (t - x0) / Math.max(1e-9, x1 - x0) * (w - L - R), py = v => T + (hi - v) / (hi - lo) * (h - T - B);
    const ty = ticks(lo, hi, 4), tx = ticks(x0 / div, x1 / div, 4); g.lineWidth = 1; g.textBaseline = 'middle'; g.textAlign = 'right';
    for (const v of ty.v) { g.strokeStyle = '#e3e9ed'; g.beginPath(); g.moveTo(L, py(v)); g.lineTo(w - R, py(v)); g.stroke(); g.fillStyle = '#5b6b77'; g.fillText(num(v, ty.d), L - 5, py(v)); }
    g.textBaseline = 'alphabetic'; g.textAlign = 'center'; for (const v of tx.v) { const p = px(v * div); if (p < L + 8 || p > w - 24) continue; g.fillText(num(v, tx.d) + ' ' + un, p, h - 4); }
    g.lineWidth = 2; g.lineJoin = 'round'; for (const s of this.s) { g.strokeStyle = color(s.i); g.beginPath(); let pen = false; for (let i = 0; i < n; i++) { const v = s.values[i]; if (!Number.isFinite(v)) { pen = false; continue; } pen ? g.lineTo(px(X[i]), py(v)) : g.moveTo(px(X[i]), py(v)); pen = true; } g.stroke(); }
    if (this.hx === null || this.hx < L) { this.tip.hidden = true; return; }
    const t = x0 + (this.hx - L) / (w - L - R) * (x1 - x0); let i = X.findIndex(v => v >= t); if (i < 0) i = n - 1; const p = px(X[i]); g.strokeStyle = '#8a9aa6'; g.lineWidth = 1; g.beginPath(); g.moveTo(p, T); g.lineTo(p, h - B); g.stroke();
    for (const s of this.s) { const v = s.values[i]; if (!Number.isFinite(v)) continue; g.fillStyle = '#fff'; g.beginPath(); g.arc(p, py(v), 5, 0, 7); g.fill(); g.fillStyle = color(s.i); g.beginPath(); g.arc(p, py(v), 3.5, 0, 7); g.fill(); }
    this.tip.replaceChildren(Object.assign(document.createElement('b'), { textContent: duration(X[i]) }), ...this.s.map(s => Object.assign(document.createElement('div'), { textContent: `${s.name}: ${num(s.values[i], 1)} ${this.unit}` }))); this.tip.hidden = false; this.tip.style.left = p > w / 2 ? '' : p + 10 + 'px'; this.tip.style.right = p > w / 2 ? w - p + 10 + 'px' : '';
  }
}
