// Conjugate gradient preconditioned by an aggregation multigrid V-cycle.
// Solves  sum_faces a (x_p - x_nb) + e x_p = b  on the active cells of a padded grid.
const GH = 2; // ghost layers on every side

class Level {
  constructor(n) {
    this.n = n; this.S = [1, n[0] + 2 * GH, (n[0] + 2 * GH) * (n[1] + 2 * GH)];
    this.size = this.S[2] * (n[2] + 2 * GH);
    this.a = [0, 1, 2].map(() => new Float64Array(this.size)); // face between p - S[d] and p
    this.e = new Float64Array(this.size);
  }
  finish() {
    const { n, S, a, e } = this, d = this.inv = new Float64Array(this.size), act = [];
    for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
      const p = i + GH + S[1] * (j + GH) + S[2] * (k + GH);
      const s = a[0][p] + a[0][p + 1] + a[1][p] + a[1][p + S[1]] + a[2][p] + a[2][p + S[2]] + e[p];
      if (s > 0) { d[p] = 1 / s; act.push(p); }
    }
    this.act = Int32Array.from(act);
    this.x = new Float64Array(this.size); this.b = new Float64Array(this.size); this.r = new Float64Array(this.size);
  }
  // Symmetric pair: forward sweep before, backward sweep after coarse correction
  smooth(x, b, fwd) {
    const { act, inv, a } = this, ax = a[0], ay = a[1], az = a[2], sy = this.S[1], sz = this.S[2], m = act.length;
    for (let q = 0; q < m; q++) {
      const p = act[fwd ? q : m - 1 - q];
      x[p] = inv[p] * (b[p] + ax[p] * x[p - 1] + ax[p + 1] * x[p + 1] + ay[p] * x[p - sy] + ay[p + sy] * x[p + sy] + az[p] * x[p - sz] + az[p + sz] * x[p + sz]);
    }
  }
  apply(x, y) {
    const { act, inv, a } = this, ax = a[0], ay = a[1], az = a[2], sy = this.S[1], sz = this.S[2], m = act.length;
    for (let q = 0; q < m; q++) {
      const p = act[q];
      y[p] = x[p] / inv[p] - (ax[p] * x[p - 1] + ax[p + 1] * x[p + 1] + ay[p] * x[p - sy] + ay[p + sy] * x[p + sy] + az[p] * x[p - sz] + az[p + sz] * x[p + sz]);
    }
  }
}

export class PressureSolver {
  // widths: cell sizes per axis, used to decide along which axes to coarsen
  constructor(n, a, e, widths) {
    const L0 = new Level(n); L0.a = a; L0.e = e; L0.finish();
    this.levels = [L0]; let w = widths.map(h => h.reduce((s, v) => s + v, 0) / h.length);
    while (this.levels.length < 10) {
      const F = this.levels[this.levels.length - 1], nf = F.n;
      if (F.act.length < 60) break;
      const can = [0, 1, 2].filter(d => nf[d] > 1); if (!can.length) break;
      const wm = Math.min(...can.map(d => w[d]));
      const co = [0, 1, 2].map(d => nf[d] > 1 && w[d] <= 1.6 * wm ? 1 : 0);
      const C = new Level(nf.map((v, d) => co[d] ? (v + 1) >> 1 : v));
      const map = new Int32Array(F.size).fill(-1);
      for (let k = 0; k < nf[2]; k++) for (let j = 0; j < nf[1]; j++) for (let i = 0; i < nf[0]; i++)
        map[i + GH + F.S[1] * (j + GH) + F.S[2] * (k + GH)] = (i >> co[0]) + GH + C.S[1] * ((j >> co[1]) + GH) + C.S[2] * ((k >> co[2]) + GH);
      for (const p of F.act) {
        const P = map[p]; C.e[P] += F.e[p] * 0.5;
        // Factor 1/2 along coarsened axes: distance between centres doubles
        for (let d = 0; d < 3; d++) { const q = p - F.S[d]; if (F.a[d][p] && map[q] !== P) C.a[d][P] += F.a[d][p] * (co[d] ? 0.5 : 1); }
      }
      C.finish(); F.map = map; w = w.map((v, d) => co[d] ? 2 * v : v); this.levels.push(C);
    }
    this.r = new Float64Array(L0.size); this.z = new Float64Array(L0.size); this.d = new Float64Array(L0.size); this.q = new Float64Array(L0.size);
  }
  cycle(l, x, b) {
    const L = this.levels[l]; x.fill(0);
    if (l === this.levels.length - 1) { for (let i = 0; i < 12; i++) { L.smooth(x, b, true); L.smooth(x, b, false); } return; }
    L.smooth(x, b, true); L.smooth(x, b, true);
    const C = this.levels[l + 1], { act, map, r } = L;
    L.apply(x, r); C.b.fill(0);
    for (let q = 0; q < act.length; q++) { const p = act[q]; C.b[map[p]] += b[p] - r[p]; }
    this.cycle(l + 1, C.x, C.b);
    for (let q = 0; q < act.length; q++) { const p = act[q]; x[p] += C.x[map[p]]; }
    L.smooth(x, b, false); L.smooth(x, b, false);
  }
  // invV: 1/volume per cell; stops when max |r|/V < tol
  solve(x, b, invV, tol, maxIt) {
    const L = this.levels[0], act = L.act, m = act.length, { r, z, d, q } = this;
    L.apply(x, q);
    const err = () => { let e = 0; for (let i = 0; i < m; i++) { const p = act[i], v = Math.abs(r[p]) * invV[p]; if (v > e) e = v; } return e; };
    for (let i = 0; i < m; i++) { const p = act[i]; r[p] = b[p] - q[p]; }
    let e = err(), it = 0, rho = 0;
    while (e > tol && it < maxIt) {
      this.cycle(0, z, r);
      let rz = 0; for (let i = 0; i < m; i++) { const p = act[i]; rz += r[p] * z[p]; }
      const be = it ? rz / rho : 0; rho = rz;
      for (let i = 0; i < m; i++) { const p = act[i]; d[p] = z[p] + be * d[p]; }
      L.apply(d, q);
      let dq = 0; for (let i = 0; i < m; i++) { const p = act[i]; dq += d[p] * q[p]; }
      if (!(Math.abs(dq) > 1e-300)) break;
      const al = rz / dq;
      for (let i = 0; i < m; i++) { const p = act[i]; x[p] += al * d[p]; r[p] -= al * q[p]; }
      e = err(); it++;
      if (!isFinite(e)) break;
    }
    return { it, err: e };
  }
}
