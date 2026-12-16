// Search of the final (steady) state, without following the real warm-up.
// The final temperatures do not depend on how much heat the walls can store, nor on how fast time goes by. So:
//  1. solids have almost no heat capacity: they are always in balance with the air around them;
//  2. heat advances much faster than air, first on a light mesh (rough), then on the chosen one (approach);
//  3. the remaining imbalance in watts is turned into a correction of the air temperature (Newton step);
//  4. the end is computed with a moderate acceleration (settle), because indoor air never stops moving:
//     the result is an average over several windows, accepted only when gains balance losses.
import { Solver } from './solver.js';

const INERTIA = 1e4, FAST = 300, SLOW = 50, MAXW = 40;
const FLUID = 0, VOID = 4, STAGES = {
  rough: { accel: FAST, tol: 0.03, drift: 0.25, air: 4, min: 60, max: 250 },
  approach: { accel: FAST, tol: 0.03, drift: 0.2, air: 4, min: 60, max: 250 },
  settle: { accel: SLOW, tol: 0.01, drift: 0.12, hold: 3, air: 8, min: 150, max: 500 }
};
const tuned = (s, accel) => ({ ...s, solver: { ...s.solver, accel, solidInertia: INERTIA } });

export class Equilibrium {
  // fine, coarse: { scene, mesh }. coarse is optional. old: solver to start from.
  constructor(fine, coarse, old, opt = {}) {
    this.fine = fine; this.cfg = { ...STAGES, ...opt.stages }; this.queue = [...(coarse ? [['rough', coarse]] : []), ['approach', fine], ['settle', fine]]; this.count = this.queue.length; this.windows = 0; this.shifts = 0; this.ua = 0; this.peak = 0; this.gap = null; this.S = old || null; this.done = false; this.settled = false; this.next();
  }
  get total() { return this.count; }
  next() { // enter the next stage; returns true when the mesh has changed
    const [k, g] = this.queue.shift(), old = this.S; this.stage = k; this.index = this.count - this.queue.length; this.p = this.cfg[k]; this.list = []; this.last = null; this.nw = 0; this.skip = 1; this.clear(); this.mean = null;
    const sc = tuned(g.scene, this.p.accel);
    if (old && old.mesh === g.mesh) { old.setConditions(sc, false); old.resetEnergy(); this.changed = false; } else { this.S = new Solver(sc, g.mesh); if (old && !old.dead) this.S.inherit(old); this.changed = true; }
    const S = this.S, z = (sc.footprints || []).map(f => f.z0).sort((a, b) => a - b), id = new Map(); // zones: one per air volume and level
    this.zone = Int32Array.from(S.fluid, p => { const h = S.xc[2][((p / S.S[2]) | 0) - 2]; let l = 0; while (l + 1 < z.length && h > z[l + 1]) l++; const key = S.lab[p] * 64 + l; if (!id.has(key)) id.set(key, id.size); return id.get(key); });
    this.zV = new Float64Array(id.size); S.fluid.forEach((p, i) => { this.zV[this.zone[i]] += S.V[p]; });
    if (!S.fluid.length) this.solidOnly = true;
    // Heat put in a model that nothing can leave: temperatures would rise forever
    let Q = 0; for (const p of S.cells) Q += S.Q[p]; if (Math.abs(Q) > 1e-6 && !S.lk.m && !S.open.length) this.never = Math.abs(Q);
    return this.changed;
  }
  clear() { this.a = { n: 0, in: 0, out: 0, sto: 0, T: 0, m: 0, z: null }; this.steps = 0; this.air = 0; }
  zones() { const S = this.S, o = new Float64Array(this.zV.length); for (let i = 0; i < S.fluid.length; i++) { const p = S.fluid[i]; o[this.zone[i]] += S.T[p] * S.V[p]; } return o.map((v, i) => v / this.zV[i]); }
  // One time step. Returns false when the solver diverged.
  advance() {
    const S = this.S;
    if (this.solidOnly) { // conduction only: solved directly
      let ok = true; for (let i = 0; i < 12 && ok; i++) { ok = S.thermalStep(1e9); S.step++; if (S.en.dmax < 1e-4) break; } this.sample(1); this.finish(true); return ok;
    }
    if (!S.advance()) return false;
    this.steps++; this.air += S.dt; this.sample(0);
    if (this.steps >= this.p.max || (this.air >= this.p.air && this.steps >= this.p.min)) this.window();
    return true;
  }
  sample(all) {
    const S = this.S, a = this.a; let i = 0, o = 0; for (const w of S.pow) w > 0 ? i += w : o -= w; a.n++; a.in += i; a.out += o; a.sto += S.en.stored; a.T += S.Tm;
    if (all || this.steps % 10 === 0) { const z = this.zones(); a.z = a.z ? a.z.map((v, q) => v + z[q]) : z; a.m++; }
    if (this.stage === 'settle' && (all || this.steps % 5 === 0)) this.collect();
  }
  // Averages of everything displayed at the end
  collect() {
    const S = this.S, M = this.mean || (this.mean = { n: 0, T: new Float64Array(S.size), uc: [0, 1, 2].map(() => new Float64Array(S.size)), pow: new Float64Array(S.pow.length), loss: new Float64Array(S.loss.length), sto: 0, wells: null, leaks: null }); M.n++;
    for (const p of S.cells) M.T[p] += S.T[p]; for (const p of S.fluid) for (let d = 0; d < 3; d++) M.uc[d][p] += S.uc[d][p];
    S.pow.forEach((w, i) => { M.pow[i] += w; }); S.loss.forEach((w, i) => { M.loss[i] += w; }); M.sto += S.en.stored;
    const sum = (k, L, f) => { if (!M[k]) M[k] = L.map(q => ({ ...q })); else L.forEach((q, i) => { for (const n of f) M[k][i][n] += q[n]; }); }; sum('wells', S.wells(), ['up', 'down', 'heat']); sum('leaks', S.leakReport(), ['in', 'out']);
  }
  window() {
    const S = this.S, p = this.p, a = this.a, w = { in: a.in / a.n, out: a.out / a.n, sto: a.sto / a.n, T: a.T / a.n, z: a.z ? a.z.map(v => v / a.m) : this.zones() }, L = this.last; this.clear(); this.windows++; this.nw++;
    const ref = Math.max(w.in, w.out); this.peak = Math.max(this.peak, ref); const lim = Math.max(1, ref, 0.2 * this.peak); this.gap = Math.abs(w.sto) / lim;
    if (this.skip > 0) { this.skip--; this.mean = null; this.last = w; this.now = w; return; } // transient after a change
    const drift = L ? Math.max(...w.z.map((v, i) => Math.abs(v - L.z[i]))) : Infinity; this.drift = drift; this.now = w; this.last = w;
    if (L && Math.abs(w.T - L.T) > 0.15) { const k = (L.sto - w.sto) / (w.T - L.T); if (k > 0) this.ua = this.ua ? (this.ua + k) / 2 : k; } // watts per degree
    const away = q => this.ua > 0 ? Math.abs(q) / this.ua : 0; // distance to the final temperature (K), from the remaining imbalance
    if (this.stage !== 'settle') {
      const err = away(w.sto); if (drift < p.drift && err < 0.5 && (this.gap < p.tol || (this.ua > 0 && err < 0.25))) { this.next(); return; }
      if (err > 0.25) this.correct(w.sto);
    } else { // indoor air fluctuates: the test bears on the average of all windows since the last correction
      const W = this.list; W.push(w); const n = W.length, sto = W.reduce((t, q) => t + q.sto, 0) / n, err = away(sto), half = n >> 1, part = (a, b, i) => W.slice(a, b).reduce((t, q) => t + q.z[i], 0) / (b - a);
      const trend = n > 1 ? Math.max(...w.z.map((_, i) => Math.abs(part(0, half, i) - part(n - half, n, i)))) : Infinity; this.gap = Math.abs(sto) / lim;
      if (n >= p.hold && trend < p.drift && err < 0.15 && (this.gap < p.tol || (this.ua > 0 && err < 0.05))) { this.spread = Math.max(err, ...w.z.map((_, i) => { const v = W.map(q => q.z[i]); return (Math.max(...v) - Math.min(...v)) / 2; })); this.finish(true); return; }
      if (n >= 2 && err > 0.15) { this.correct(sto); this.list = []; this.mean = null; } else if (n >= 8) { this.list = []; this.mean = null; }
    }
    if (this.nw >= MAXW) { if (this.queue.length) this.next(); else this.finish(false); }
  }
  correct(W) { if (this.shifts++ < 15) { this.shift(Math.max(-6, Math.min(6, W / this.ua))); this.skip = 1; } }
  shift(d) { const S = this.S, b = S.bounds; for (const p of S.fluid) S.T[p] = Math.min(b.hi, Math.max(b.lo, S.T[p] + d)); }
  // Ends the search. The solver keeps the mean fields, ready for a real-time run from this state.
  finish(ok) {
    this.done = true; this.settled = ok; const S = this.S; if (!this.mean) this.collect(); const M = this.mean, k = 1 / M.n; S.setConditions(this.fine.scene, false); // real heat capacities again
    for (const p of S.cells) if (S.ty[p] !== VOID) S.T[p] = M.T[p] * k; let um = 0; for (const p of S.fluid) { for (let d = 0; d < 3; d++) S.uc[d][p] = M.uc[d][p] * k; um = Math.max(um, Math.hypot(S.uc[0][p], S.uc[1][p], S.uc[2][p])); }
    const sc = L => (L || []).map(q => { const o = { ...q }; for (const f of ['up', 'down', 'heat', 'in', 'out']) if (typeof o[f] === 'number') o[f] *= k; return o; }), pow = Array.from(M.pow, v => v * k), net = pow.reduce((a, b) => a + b, 0), sto = M.sto * k;
    S.pow.set(pow); S.loss.set(M.loss.map(v => v * k)); S.del.fill(0); S.umax = um; S.t = 0; S.tTh = 0; S.resetEnergy(); this.result = { pow, loss: Array.from(M.loss, v => v * k), wells: sc(M.wells), leaks: sc(M.leaks), stored: sto, net, gross: pow.reduce((a, b) => a + Math.abs(b), 0), perr: Math.abs(sto - net), umax: um, dTdt: 0, tTh: 0 };
  }
  // Interrupted: leave the solver on the chosen mesh
  stop() { while (!this.done && this.S.mesh !== this.fine.mesh) this.next(); this.S.setConditions(this.fine.scene, false); this.S.resetEnergy(); this.S.t = this.S.tTh = 0; return this.S; }
  status() { const n = this.now; return { stage: this.stage, index: this.index, total: this.count, gap: this.gap, goal: this.p.tol, windows: this.windows, done: this.done, settled: this.settled, spread: this.spread, in: n ? n.in : 0, out: n ? n.out : 0 }; }
}
