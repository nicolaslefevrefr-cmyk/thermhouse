// 3D conjugate heat transfer solver.
//  - air:    incompressible Navier-Stokes + Boussinesq buoyancy, staggered (MAC) grid, Smagorinsky turbulence
//  - energy: finite volumes in air and solids, implicit and strictly conservative (every watt leaving a cell enters its neighbour)
//  - walls:  heat-transfer coefficient h at each solid/air face (automatic correlation or user value)
import { AIR, solidProps, resolveH } from './library.js';
import { airVolumes, cellRange, inside, surfaceAt, conditionAt } from './mesher.js';
import { show } from './units.js';
import { PressureSolver } from './multigrid.js';

const GH = 2, G0 = 9.81, CW = 0.003, PRT = 0.85;
export const SIDES = ['xmin', 'xmax', 'ymin', 'ymax', 'zmin', 'zmax'];
const FLUID = 0, SOLID = 1, FIXED = 2, GHOST = 3, VOID = 4; // VOID: outdoors, not simulated

// Natural convection correlations for building surfaces (ASHRAE), turbulent / stable
// orient: 0 vertical, +1 surface below the air, -1 surface above the air
function hNatural(dTs, orient) { // dTs = Tsurface - Tair
  const a = Math.abs(dTs);
  if (!orient) return 1.31 * Math.cbrt(a);
  return dTs * orient > 0 ? 1.52 * Math.cbrt(a) : 0.59 * Math.sqrt(Math.sqrt(a));
}

export class Solver {
  constructor(scene, mesh, opt = {}) {
    this.scene = scene; this.mesh = mesh; this.air = { ...AIR, ...opt.air };
    this.wallModel = opt.wallModel !== false; this.turb = scene.solver.turbulence !== false && this.wallModel;
    this.g = opt.g ?? G0;
    const n = this.n = mesh.n;
    const S = this.S = [1, n[0] + 2 * GH, (n[0] + 2 * GH) * (n[1] + 2 * GH)];
    const size = this.size = S[2] * (n[2] + 2 * GH);
    const A = () => new Float64Array(size), A3 = () => [A(), A(), A()];
    // Padded widths and centre distances
    this.h = []; this.dc = []; this.xc = []; this.xf = [];
    for (let d = 0; d < 3; d++) {
      const f = mesh.f[d], m = n[d], h = new Float64Array(m + 2 * GH), dc = new Float64Array(m + 2 * GH + 1);
      for (let i = -GH; i < m + GH; i++) { const q = Math.min(m - 1, Math.max(0, i)); h[i + GH] = f[q + 1] - f[q]; }
      for (let i = -GH + 1; i < m + GH; i++) dc[i + GH] = i === 0 || i === m ? h[i + GH] / 2 : (h[i + GH] + h[i + GH - 1]) / 2;
      this.h.push(h); this.dc.push(dc); this.xc.push(mesh.c[d]); this.xf.push(f);
    }
    this.ty = new Uint8Array(size).fill(GHOST); this.own = new Int16Array(size).fill(-1); this.opn = new Int16Array(size).fill(-1);
    this.V = A(); this.invV = A(); this.C = A(); this.K = A(); this.T = A(); this.Q = A();
    this.u = A3(); this.un = A3(); this.uc = A3(); this.psi = A(); this.nut = A();
    this.fl = [0, 1, 2].map(() => new Uint8Array(size));
    this.gc = A3(); this.lo = A3(); this.up = A3(); this.diag = A(); this.rhs = A(); this.dil = A(); this.del = A();
    this.kv = {}; for (const k of ['r', 'r0', 'p', 'v', 's', 't', 'y', 'z']) this.kv[k] = A();
    this.bak = { T: A(), u: A3() };
    const ijk = [], fluid = [], solid = [];
    const { owner } = mesh; let c = 0;
    for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++, c++) {
      const p = this.id(i, j, k), o = owner[c];
      this.own[p] = o; this.ty[p] = o === -2 ? VOID : o < 0 ? FLUID : SOLID; this.opn[p] = mesh.opn ? mesh.opn[c] : -1;
      this.V[p] = this.h[0][i + GH] * this.h[1][j + GH] * this.h[2][k + GH]; this.invV[p] = 1 / this.V[p];
      if (o >= 0) solid.push(p); else if (o === -1) fluid.push(p); ijk.push(p);
    }
    this.cells = Int32Array.from(ijk); this.fluid = Int32Array.from(fluid); this.solid = Int32Array.from(solid);
    // Face areas depend on two indices only; kept as per-cell arrays for simple loops
    this.Af = A3();
    this.each(1, (p, i, j, k) => {
      const a = this.h[0][i + GH], b = this.h[1][j + GH], z = this.h[2][k + GH];
      this.Af[0][p] = b * z; this.Af[1][p] = a * z; this.Af[2][p] = a * b;
    });
    this.Tref = scene.T0;
    const av = airVolumes(scene, mesh); this.volumes = av.list; this.lab = new Int32Array(size).fill(-1);
    for (let q = 0; q < mesh.N; q++) this.lab[this.cells[q]] = av.label[q];
    this.t = 0; this.tTh = 0; this.step = 0; this.dt = 1e-3; this.rejects = 0;
    this.accel = Math.max(1, scene.solver.accel || 1);
    this.setConditions(scene, true);
    if (scene.solver.steadyWalls) this.steadyWalls();
    this.resetEnergy();
  }
  // Start with walls already in equilibrium between indoor (T0) and outdoor conditions:
  // conduction only, air held at T0, internal sources off.
  steadyWalls() {
    const C = this.C.slice(), Q = this.Q.slice(), ob = this.scene.objects, set = o => o.T0 !== null && o.T0 !== undefined && o.T0 !== '';
    for (const p of this.fluid) this.C[p] = 1e18;
    for (const p of this.solid) { const o = ob[this.own[p]]; if (o.thermal === 'power') this.Q[p] = 0; if (set(o)) this.C[p] = 1e18; }
    for (let i = 0; i < 4; i++) this.thermalStep(1e9);
    this.C.set(C); this.Q.set(Q); this.en = null; this.del.fill(0); this.pow.fill(0);
  }
  id(i, j, k) { return i + GH + this.S[1] * (j + GH) + this.S[2] * (k + GH); }
  each(g, fn) {
    const n = this.n;
    for (let k = -g; k < n[2] + g; k++) for (let j = -g; j < n[1] + g; j++) for (let i = -g; i < n[0] + g; i++) fn(this.id(i, j, k), i, j, k);
  }

  // (Re)apply materials, sources and boundary conditions. Keeps T and u when init = false.
  setConditions(scene, init) {
    this.scene = scene; const { n, S, T, ty, own, V, h, dc } = this, obj = scene.objects;
    this.accel = Math.max(1, scene.solver.accel || 1); this.inertia = Math.max(1, scene.solver.solidInertia || 1);
    this.cfl = Math.min(0.9, Math.max(0.05, scene.solver.cfl || 0.5)); this.tvd = scene.solver.scheme !== 'upwind';
    this.gOn = scene.solver.gravity === false ? 0 : 1;
    const props = obj.map(o => o.kind === 'solid' ? solidProps(o) : null), oh = obj.map(o => o.kind === 'solid' ? resolveH(o.hMode, o.hVal) : null);
    const vol = new Float64Array(obj.length); this.Q.fill(0);
    if (init) for (const p of this.fluid) T[p] = scene.T0;
    for (const p of this.fluid) { this.C[p] = this.air.rho * this.air.cp * V[p]; this.K[p] = this.air.k; }
    for (const p of this.solid) {
      const o = obj[own[p]], m = props[own[p]]; vol[own[p]] += V[p];
      this.K[p] = m.k; this.C[p] = m.rho * m.cp * V[p] / this.inertia;
      if (o.thermal === 'temp') { ty[p] = FIXED; T[p] = +o.T; } else { ty[p] = SOLID; if (init) T[p] = o.T0 === null || o.T0 === undefined || o.T0 === '' ? scene.T0 : +o.T0; }
    }
    for (const p of this.solid) { const o = obj[own[p]]; if (o.thermal === 'power') this.Q[p] += (+o.P || 0) * V[p] / vol[own[p]]; }
    // Boundary condition per side of the box, plus the outdoor air around the house
    const bc = this.bc = SIDES.map(s => scene.bounds[s]), nob = obj.length, OUT = nob + 6;
    const outdoor = scene.outdoor || { type: 'open', T: scene.T0, hMode: 'ext' };
    if (init) for (const p of this.cells) if (ty[p] === VOID) T[p] = outdoor.T;
    // --- external conductance links: {cell, area, T, h, series resistance, category, orientation}
    const L = { p: [], A: [], T: [], h: [], R: [], c: [], o: [], d: [], z: [] }; // z: 1 = direct conductance
    const add = (p, Ar, Tx, hx, R, c, o, d, z = 0) => { L.p.push(p); L.A.push(Ar); L.T.push(Tx); L.h.push(hx === null ? -1 : hx); L.R.push(R); L.c.push(c); L.o.push(o); L.d.push(d); L.z.push(z); };
    this.srcOf = new Float64Array(nob + 7);
    const half = (d, i) => h[d][i + GH] / 2;
    const plain = obj.map(o => o.kind === 'solid' && !o.leak && !o.crack && !o.patches && !(o.faces && Object.keys(o.faces).length) && o.shape === 'box' && !((o.rotZ || 0) % 90)); // no surface lookup needed
    const O0 = { w: 1, c: null, key: '' }, surf = (s, d, e, ix) => { // surface condition of solid cell s on its side (d, e)
      const o = obj[own[s]]; if (plain[own[s]]) return O0;
      const q = [this.xc[0][ix[0]], this.xc[1][ix[1]], this.xc[2][ix[2]]]; q[d] += (e ? 1 : -1) * half(d, ix[d]);
      const r = surfaceAt(o, d, e, ...q); return { w: Math.max(0.05, r.w), c: conditionAt(o, r.key, q[0], q[1]), key: r.key };
    };
    // --- faces
    for (let d = 0; d < 3; d++) this.fl[d].fill(0);
    const sf = { p: [], d: [], h: [], o: [], s: [], R: [], a: [], w: [] }, open = [], watts = new Map(), flows = [], leaks = new Map();
    const gz = scene.ground, under = (d, e, ix) => { // buried parts touch the ground instead of the outdoor air
      if (!gz || gz.type === 'open') return false; const z = d === 2 ? this.xf[2][ix[2] + e] : this.xc[2][ix[2]]; return d === 2 ? z <= gz.z + 1e-3 : z < gz.z - 0.5;
    };
    const outdoors = (p, fp, d, e, B, cat, ix) => ty[p] !== FLUID && under(d, e, ix) ? outer(p, fp, d, e, gz, nob + 4, ix) : outer(p, fp, d, e, B, cat, ix);
    const G = this.gc; for (let d = 0; d < 3; d++) G[d].fill(0);
    this.ffl = [[], [], []];
    // Heat applied on a surface: goes to the solid, or to the air when the solid does not conduct
    const inject = (c, s, f, Ar) => {
      const t = ty[s] === SOLID && this.K[s] > 0 ? s : f; if (t === null) return;
      if (c.type === 'flux') { this.Q[t] += (+c.q || 0) * Ar; this.srcOf[own[s]] += (+c.q || 0) * Ar; }
      else { if (!watts.has(c)) watts.set(c, []); watts.get(c).push([t, Ar, own[s]]); }
    };
    // Solid cell s or air cell in contact with something outside the computed volume
    const outer = (p, fp, d, e, B, cat, ix) => {
      const Ar = this.Af[d][p], r = half(d, ix[d]), ori = d === 2 ? (e ? -1 : 1) : 0;
      if (ty[p] === FLUID && (B.type === 'open' || B.type === 'inlet')) {
        this.fl[d][fp] = B.type === 'open' ? 2 : 3; if (B.type === 'inlet') this.u[d][fp] = (e ? -1 : 1) * Math.abs(+B.v || 0);
        open.push({ p, fp, d, e, T: +B.T || 0, cat, dist: r }); return;
      }
      if (ty[p] === FIXED) return;
      const fl = ty[p] === FLUID, R = fl ? 0 : this.K[p] > 0 ? r / this.K[p] : Infinity, q = fl ? O0 : surf(p, d, e, ix), A = Ar * q.w; let c = q.c;
      if (c && (c.type === 'flux' || c.type === 'power')) { inject(c, p, null, A); c = null; }
      if (c && (c.type === 'supply' || c.type === 'extract' || c.type === 'leak')) c = null; // air terminals only make sense on an indoor surface
      if (R === Infinity) return;
      if (c) {
        if (c.type === 'temp') add(p, A, +c.T, 1e12, R, cat, 0, r, 1);
        else if (c.type === 'conv') add(p, A, c.airT ? +B.T : +c.T, resolveH(c.hMode || 'ext', c.h), R, cat, ori, r);
        return; // adiabatic: nothing
      }
      if (B.type === 'temp') fl ? add(p, A, +B.T, resolveH(B.hMode || 'auto', B.h), R, cat, ori, r) : add(p, A, +B.T, 1e12, R, cat, 0, r, 1);
      else if (B.type === 'conv') add(p, A, +B.T, resolveH(B.hMode || 'ext', B.h), R, cat, ori, r);
      else if (B.type === 'flux') { this.Q[p] += (+B.q || 0) * A; this.srcOf[cat] += (+B.q || 0) * A; }
      else if (B.type === 'open' || B.type === 'inlet') add(p, A, +B.T, resolveH(B.hMode || 'ext', B.h), R, cat, ori, r); // solid in contact with outdoor air
    };
    const leakFace = (gid, area, key, f, fp, d, e, ra, Ar, ix, own = gid) => {
      this.fl[d][fp] = 3; const en = { p: f, fp, d, e, T: outdoor.T, cat: OUT, own, dist: ra, A: Ar, inner: true, leak: true, z: d === 2 ? this.xf[2][ix[2]] : this.xc[2][ix[2]], vol: this.lab[f], v: 0 };
      open.push(en); if (!leaks.has(gid)) leaks.set(gid, { area, own, sides: {} }); const g = leaks.get(gid); (g.sides[key] || (g.sides[key] = [])).push(en);
    };
    this.each(0, (p, i, j, k) => {
      const ix = [i, j, k];
      for (let d = 0; d < 3; d++) {
        // Interior face between q (lower) and p (upper)
        if (ix[d] > 0) {
          const q = p - S[d], a = ty[q], b = ty[p], Ar = this.Af[d][p], iq = [i, j, k]; iq[d]--;
          const Rq = half(d, ix[d] - 1), Rp = half(d, ix[d]);
          if (a === VOID || b === VOID) { if (a !== b) a === VOID ? outdoors(p, p, d, 0, outdoor, OUT, ix) : outdoors(q, p, d, 1, outdoor, OUT, iq); }
          else if (a === FLUID && b === FLUID) { this.fl[d][p] = 1; this.ffl[d].push(p); }
          else if (a === FIXED && b === FIXED) { /* nothing to solve */ }
          else if (a !== FLUID && b !== FLUID) { // two solids
            if (a === SOLID && b === SOLID) G[d][p] = this.K[q] > 0 && this.K[p] > 0 ? Ar / (Rq / this.K[q] + Rp / this.K[p]) : 0;
            else { const F = a === FIXED ? q : p, X = a === FIXED ? p : q, r = a === FIXED ? Rp : Rq; if (this.K[X] > 0) add(X, Ar, T[F], 1e12, r / this.K[X], own[F], 0, r, 1); }
          } else { // solid s against air f
            const low = a !== FLUID, s = low ? q : p, f = low ? p : q, e = low ? 1 : 0, ks = this.K[s], Rs = low ? Rq : Rp, ra = low ? Rp : Rq, ori = d === 2 ? (low ? 1 : -1) : 0, id = own[s];
            const { w, c, key } = surf(s, d, e, low ? iq : ix), A = Ar * w; let hh = oh[id];
            if (obj[id].leak && !(c && (c.type === 'supply' || c.type === 'extract')) && (key === 'y+' || key === 'y-') && this.onFrame(obj[id], low ? iq : ix)) leakFace(id, obj[id].leak.area, key, f, p, d, low ? 0 : 1, ra, Ar, ix);
            else if (obj[id].crack && key === obj[id].crack.key && !(c && ['supply', 'extract', 'leak'].includes(c.type))) { leakFace(`${id}:crack`, 0, key, f, p, d, low ? 0 : 1, ra, Ar, ix, id); leaks.get(`${id}:crack`).area += obj[id].crack.a * A; }
            else if (c && c.type === 'leak' && c.area > 0) leakFace(`${id}:${key}`, +c.area, key, f, p, d, low ? 0 : 1, ra, Ar, ix, id);
            if (c) {
              if (c.type === 'temp') { add(f, A, +c.T, hh, 0, id, ori, ra); if (ty[s] === SOLID && ks > 0) add(s, A, +c.T, 1e12, Rs / ks, id, 0, Rs, 1); continue; }
              if (c.type === 'adiabatic') continue;
              if (c.type === 'conv') { if (!c.airT) { if (ty[s] === SOLID && ks > 0) add(s, A, +c.T, resolveH(c.hMode, c.h), Rs / ks, id, ori, Rs); continue; } hh = resolveH(c.hMode, c.h); }
              if (c.type === 'flux' || c.type === 'power') inject(c, s, f, A);
              if (c.type === 'supply' || c.type === 'extract') { // ventilation grille: prescribed normal velocity
                this.fl[d][p] = 3; const en = { p: f, fp: p, d, e: low ? 0 : 1, T: +c.T || 0, cat: id, dist: ra, A: Ar, c, inner: true }; open.push(en); flows.push(en); continue;
              }
            }
            if (ty[s] === FIXED) add(f, A, T[s], hh, 0, id, ori, ra);
            else if (ks > 0) { sf.p.push(p); sf.d.push(d); sf.h.push(hh === null ? -1 : hh); sf.o.push(ori); sf.s.push(low ? 1 : 0); sf.R.push(Rs / ks); sf.a.push(ra); sf.w.push(w); }
          }
        }
        for (let e = 0; e < 2; e++) {
          if (ix[d] !== (e ? n[d] - 1 : 0)) continue;
          const side = 2 * d + e, g = p + (e ? S[d] : -S[d]); ty[g] = GHOST; T[g] = +bc[side].T || 0;
          if (ty[p] !== VOID) outdoors(p, e ? g : p, d, e, bc[side], nob + side, ix);
        }
      }
    });
    for (const [c, list] of watts) { let A = 0; for (const q of list) A += q[1]; for (const [t, a, id] of list) { const w = (+c.P || 0) * a / A; this.Q[t] += w; this.srcOf[id] += w; } }
    this.setLeaks(leaks, outdoor);
    // Ventilation terminals: 'extract' in automatic mode balances the supplied flow of its air volume
    this.issues = []; const vols = new Map();
    for (const f of flows) { const l = this.lab[f.p], v = vols.get(l) || { in: 0, out: 0, auto: 0 }; vols.set(l, v); const q = Math.abs(+f.c.v || 0) * f.A; if (f.c.type === 'supply') v.in += q; else if (f.c.auto) v.auto += f.A; else v.out += q; }
    for (const [l, v] of vols) { v.v = v.auto ? Math.max(0, v.in - v.out) / v.auto : 0; const net = v.in - v.out - v.v * v.auto; if (!this.volumes[l].open && !this.leakVols.has(l) && Math.abs(net) > 0.01 * Math.max(v.in, v.out)) this.issues.push(`Ventilation is not balanced in a closed air volume: ${show('flow', v.in)} supplied, ${show('flow', v.out + v.v * v.auto)} extracted. Add an extract surface in automatic mode, or open a door or window.`); }
    for (const [l, v] of vols) if (this.leakVols.has(l)) this.fixed.set(l, v.in - v.out - v.v * v.auto); // unbalanced fans are fed by the leaks
    for (const f of flows) { const sp = f.c.type === 'supply' ? Math.abs(+f.c.v || 0) : -(f.c.auto ? vols.get(this.lab[f.p]).v : Math.abs(+f.c.v || 0)); this.u[f.d][f.fp] = (f.e ? -1 : 1) * sp; }
    // Air zones: fans and heat sources in the air volume
    this.fans = [];
    obj.forEach((o, id) => {
      if (o.disabled || (o.kind !== 'fan' && o.kind !== 'heat')) return;
      const r = cellRange(this.mesh, o), list = []; let v = 0;
      for (let k = r[2][0]; k < r[2][1]; k++) for (let j = r[1][0]; j < r[1][1]; j++) for (let i = r[0][0]; i < r[0][1]; i++) {
        const p = this.id(i, j, k); if (ty[p] === FLUID && inside(o, this.xc[0][i], this.xc[1][j], this.xc[2][k])) { list.push(p); v += V[p]; }
      }
      if (!list.length) return;
      if (o.kind === 'heat') for (const p of list) this.Q[p] += (+o.P || 0) * V[p] / v;
      if (o.kind === 'fan') {
        if (o.tempOn) for (const p of list) add(p, this.C[p] / 0.02, +o.T, 1e12, 1, id, 0, 1, 1);
        const a = (+o.az || 0) * Math.PI / 180, e = (+o.el || 0) * Math.PI / 180, dir = [Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)].map(q => Math.abs(q) < 1e-9 ? 0 : q);
        const faces = [0, 1, 2].map(d => { const s = new Set(); for (const p of list) for (const f of [p, p + S[d]]) { const t = this.fl[d][f]; if (t === 1 || t === 2) s.add(f); } return Int32Array.from(s); });
        const len = Math.max(0.01, dir.reduce((s, q, d) => s + Math.abs(q) * o.size[d], 0)), old = (this.fanMem || {})[o.id];
        const same = old && faces.every((f, d) => f.length === old.faces[d].length), z = () => faces.map(f => new Float64Array(f.length));
        this.fans.push({ id, oid: o.id, dir, faces, target: Math.max(0, +o.speed || 0), I: same ? old.I : z(), F: same ? old.F : z(), mean: same ? old.mean : 0, push: 0, fmax: (+o.dpMax || 100) / (this.air.rho * len), len });
      }
    });
    obj.forEach((o, id) => { if (!o.disabled && ((o.kind === 'solid' && o.thermal === 'power') || o.kind === 'heat')) { this.srcOf[id] = 0; } });
    for (const p of this.cells) if (this.Q[p] && this.own[p] >= 0 && obj[this.own[p]].thermal === 'power') this.srcOf[this.own[p]] += (+obj[this.own[p]].P || 0) * V[p] / vol[this.own[p]];
    obj.forEach((o, id) => { if (!o.disabled && o.kind === 'heat') { const r = this.zoneHas(o); if (r) this.srcOf[id] = +o.P || 0; } });
    const f64 = a => Float64Array.from(a), m = L.p.length;
    this.lk = { m, p: Int32Array.from(L.p), A: f64(L.A), T: f64(L.T), h: f64(L.h), R: f64(L.R), c: Int32Array.from(L.c), o: Int8Array.from(L.o), d: f64(L.d), z: Uint8Array.from(L.z), G: new Float64Array(m), last: new Float64Array(m).fill(3) };
    const ms = sf.p.length;
    this.sf = { m: ms, p: Int32Array.from(sf.p), d: Uint8Array.from(sf.d), h: f64(sf.h), o: Int8Array.from(sf.o), s: Uint8Array.from(sf.s), R: f64(sf.R), a: f64(sf.a), w: f64(sf.w), last: new Float64Array(ms).fill(3) };
    this.ffl = this.ffl.map(a => Int32Array.from(a)); this.open = open;
    this.act = Int32Array.from(Array.from(this.cells).filter(p => ty[p] !== FIXED && ty[p] !== VOID));
    // Transverse ghost flags: 9 = free slip (symmetry, open sides)
    for (let s = 0; s < 6; s++) {
      const d = s >> 1, e = s & 1, t = bc[s].type; if (t !== 'slip' && t !== 'open' && t !== 'inlet') continue;
      this.each(1, (p, i, j, k) => { const x = [i, j, k]; if (x[d] === (e ? n[d] : -1)) for (let c = 0; c < 3; c++) if (c !== d && !this.fl[c][p]) this.fl[c][p] = 9; });
    }
    // Closed faces must carry no velocity (a condition may have changed during a run)
    for (let d = 0; d < 3; d++) for (let p = 0; p < this.size; p++) { const f = this.fl[d][p]; if (f === 0 || f === 9) this.u[d][p] = 0; }
    this.buildPressure();
    // Temperature bounds allowed by the maximum principle
    let lo = Infinity, hi = -Infinity;
    for (const p of this.cells) if (ty[p] !== VOID) { lo = Math.min(lo, T[p]); hi = Math.max(hi, T[p]); }
    for (let i = 0; i < m; i++) { lo = Math.min(lo, L.T[i]); hi = Math.max(hi, L.T[i]); }
    for (const q of open) if ((!q.c || q.c.type === 'supply') && !q.twin) { lo = Math.min(lo, q.T); hi = Math.max(hi, q.T); }
    let pos = false, neg = false; for (const p of this.cells) { if (this.Q[p] > 0) pos = true; if (this.Q[p] < 0) neg = true; }
    this.bounds = { lo: neg ? -Infinity : lo, hi: pos ? Infinity : hi };
    this.center();
  }
  // ---------------------------------------------------------------- air leaks
  // Leaks are far smaller than a cell, so their flow is not resolved but computed from the pressure difference:
  // Q = A sqrt(2 dp / rho). In a closed air volume the mean pressure adjusts so that as much air enters as leaves.
  onFrame(o, ix) { // is this cell of a door or window on the leaking part of its frame?
    const t = -(o.rotZ || 0) * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), dx = this.xc[0][ix[0]] - o.pos[0], dy = this.xc[1][ix[1]] - o.pos[1], u = Math.abs(dx * C - dy * S), z = this.xc[2][ix[2]] - o.pos[2];
    const hz = this.h[2][ix[2] + GH] / 2 + 2e-3, hu = (Math.abs(C) * this.h[0][ix[0] + GH] + Math.abs(S) * this.h[1][ix[1] + GH]) / 2 + 2e-3, top = z + hz >= o.size[2] / 2, bot = z - hz <= -o.size[2] / 2, w = o.leak.where; return w === 'bottom' ? bot : w === 'top' ? top : top || bot || u + hu >= o.size[0] / 2;
  }
  // Kinematic wind pressure on a face. Coefficients for a low-rise building: windward +0.6, sides -0.5, leeward -0.3, roof -0.5
  windPressure(w, d, e) { const q = 0.5 * w.v * w.v; if (d === 2) return -0.5 * q; const a = w.from * Math.PI / 180, c = (e ? 1 : -1) * (d ? Math.cos(a) : Math.sin(a)); return q * (c > 0 ? -0.5 + 1.1 * c : -0.5 - 0.2 * c); }
  setLeaks(groups, outdoor) {
    this.links = []; this.leakVols = new Set(); this.fixed = new Map(); const gb = this.g * this.air.beta * this.gOn;
    for (const g of groups.values()) {
      const S = Object.values(g.sides), sum = L => L.reduce((s, q) => s + q.A, 0); for (const L of S) for (const q of L) this.leakVols.add(q.vol);
      if (S.length === 1) { // one path per height, orientation and room
        const by = new Map(), A = sum(S[0]); for (const q of S[0]) { const k = `${q.z.toFixed(4)} ${q.d}${q.e} ${q.vol}`; by.has(k) ? by.get(k).push(q) : by.set(k, [q]); }
        for (const a of by.values()) { const q = a[0]; this.links.push({ a, area: g.area * sum(a) / A, own: g.own, pOut: gb * (outdoor.T - this.Tref) * q.z + (outdoor.wind ? this.windPressure(outdoor.wind, q.d, q.e) : 0) }); }
      }
      else { // between two rooms: an upper and a lower path, so that air can cross both ways
        const z = S[0].map(q => q.z).sort((a, b) => a - b), m = (z[0] + z[z.length - 1]) / 2 + 1e-6, two = z[z.length - 1] - z[0] > 0.3 && S.every(L => L.some(q => q.z > m) && L.some(q => q.z <= m));
        for (const f of two ? [q => q.z > m, q => q.z <= m] : [() => true]) { const a = S[0].filter(f), b = S[1].filter(f); for (const q of [...a, ...b]) { q.cat = g.own; q.twin = true; q.T = this.T[q.p]; } this.links.push({ a, b, area: g.area / (two ? 2 : 1), own: g.own }); }
      }
    }
    const old = this.leakP || new Map(); this.leakP = new Map([...this.leakVols].map(v => [v, old.get(v) || 0])); this.leakQ = this.links.map(() => 0);
  }
  updateLeaks(dt) {
    if (!this.links.length) return; const { psi, T, leakP: P0 } = this, gb = this.g * this.air.beta * this.gOn, k = Math.min(1, dt / 0.5), L = this.links;
    for (const l of L) for (const q of l.b ? [...l.a, ...l.b] : l.a) { const p = psi[q.p] / dt + (q.d === 2 ? gb * (T[q.p] - this.Tref) * (q.e ? 1 : -1) * q.dist : 0); q.S = q.S === undefined ? p : q.S + (p - q.S) * k; } // smoothed local pressure
    const mean = a => { let s = 0, A = 0; for (const q of a) { s += q.S * q.A; A += q.A; } return s / A; }, phi = (x, a) => a * Math.SQRT2 * x / Math.sqrt(Math.sqrt(x * x + 1e-6));
    for (const l of L) { l.pa = mean(l.a); if (l.b) l.pb = mean(l.b); l.va = l.a[0].vol; l.vb = l.b ? l.b[0].vol : -1; }
    const at = v => this.volumes[v].open ? 0 : P0.get(v), flow = l => phi(l.b ? l.pb + at(l.vb) - l.pa - at(l.va) : l.pOut - l.pa - at(l.va), l.area); // > 0: into side a
    const vols = [...this.leakVols].filter(v => !this.volumes[v].open), by = new Map(vols.map(v => [v, L.filter(l => (l.va === v) !== (l.vb === v))]));
    const net = v => { let s = this.fixed.get(v) || 0; for (const l of by.get(v)) s += l.va === v ? flow(l) : -flow(l); return s; };
    for (let it = 0; it < 60; it++) { let move = 0;
      for (const v of vols) { if (!by.get(v).length) continue; const p0 = P0.get(v); let w = 0.05, a = p0 - w, b = p0 + w; P0.set(v, a); while (net(v) < 0 && w < 1e5) { w *= 4; a = p0 - w; P0.set(v, a); } w = 0.05; P0.set(v, b); while (net(v) > 0 && w < 1e5) { w *= 4; b = p0 + w; P0.set(v, b); } for (let i = 0; i < 44; i++) { const m = (a + b) / 2; P0.set(v, m); net(v) > 0 ? a = m : b = m; } P0.set(v, (a + b) / 2); move = Math.max(move, Math.abs(P0.get(v) - p0)); }
      if (vols.length < 2 || move < 1e-7) break; }
    L.forEach((l, i) => { const Q = flow(l); this.leakQ[i] = Q; const set = (a, f) => { let A = 0; for (const q of a) A += q.A; for (const q of a) q.v = f / A; }, avg = a => { let s = 0, A = 0; for (const q of a) { s += T[q.p] * q.A; A += q.A; } return s / A; }; set(l.a, Q); if (l.b) { set(l.b, -Q); const ta = avg(l.a), tb = avg(l.b); for (const q of l.a) q.T = tb; for (const q of l.b) q.T = ta; } });
  }
  // Air and heat crossing the stairwells, measured at mid-thickness of the floor. Heat is relative to the mean air temperature.
  wells() {
    const obj = this.scene.objects, out = [], rc = this.air.rho * this.air.cp, sz = this.S[2];
    obj.forEach((o, id) => {
      if (o.disabled || o.src !== 'stairs' || o.kind !== 'opening') return; const r = cellRange(this.mesh, o); let k = r[2][0]; while (k < r[2][1] - 1 && this.xf[2][k] < o.pos[2] - 1e-6) k++;
      const w = { own: id, up: 0, down: 0, heat: 0 };
      for (let j = r[1][0]; j < r[1][1]; j++) for (let i = r[0][0]; i < r[0][1]; i++) { const p = this.id(i, j, k); if (this.fl[2][p] !== 1 || !inside(o, this.xc[0][i], this.xc[1][j], o.pos[2])) continue; const F = this.u[2][p] * this.Af[2][p]; if (F > 0) w.up += F; else w.down -= F; w.heat += rc * F * ((F > 0 ? this.T[p - sz] : this.T[p]) - (this.Tm || 0)); }
      out.push(w);
    }); return out;
  }
  leakReport() { const m = new Map(); this.links.forEach((l, i) => { const q = this.leakQ[i], r = m.get(l.own) || { own: l.own, in: 0, out: 0, inner: !!l.b }; m.set(l.own, r); if (q > 0) r.in += q; else r.out -= q; }); return [...m.values()]; }
  zoneHas(o) {
    const r = cellRange(this.mesh, o);
    for (let k = r[2][0]; k < r[2][1]; k++) for (let j = r[1][0]; j < r[1][1]; j++) for (let i = r[0][0]; i < r[0][1]; i++)
      if (this.ty[this.id(i, j, k)] === FLUID && inside(o, this.xc[0][i], this.xc[1][j], this.xc[2][k])) return true;
    return false;
  }
  buildPressure() {
    const a = [0, 1, 2].map(() => new Float64Array(this.size)), e = new Float64Array(this.size);
    this.each(0, (p, i, j, k) => {
      const ix = [i, j, k];
      for (let d = 0; d < 3; d++) if (this.fl[d][p] === 1) a[d][p] = this.Af[d][p] / this.dc[d][ix[d] + GH];
    });
    for (const q of this.open) if (this.fl[q.d][q.fp] === 2) e[q.p] += this.Af[q.d][q.p] / q.dist;
    this.pa = a; this.ps = new PressureSolver(this.n, a, e, [0, 1, 2].map(d => Array.from(this.h[d]).slice(GH, GH + this.n[d])));
    // Closed air volumes have a singular pressure system: remember their cells
    this.closed = this.volumes.map((v, l) => ({ v, l })).filter(q => !q.v.open).map(q => {
      const c = []; let V = 0; for (const p of this.fluid) if (this.lab[p] === q.l) { c.push(p); V += this.V[p]; } return { c: Int32Array.from(c), V };
    });
  }

  // ---------------------------------------------------------------- energy
  surfaceH(dT, speed, orient, last, R, dist) {
    // Surface temperature estimated from the series network solid core / film
    const share = R > 0 ? 1 / (1 + last * R) : 1;
    const hn = hNatural(dT * share, orient), hf = 3.8 * speed, hc = this.air.k / dist;
    return Math.max(Math.cbrt(hn * hn * hn + hf * hf * hf), hc);
  }
  conductances() {
    const { T, uc, S, gc, nut, lk, sf } = this, rc = this.air.rho * this.air.cp, ka = this.air.k;
    for (let d = 0; d < 3; d++) {
      const L = this.ffl[d], g = gc[d], A = this.Af[d], s = S[d], h = this.h[d], sy = S[1], sz = S[2];
      for (let q = 0; q < L.length; q++) {
        const p = L[q], i = d === 0 ? p % sy : d === 1 ? ((p / sy) | 0) % (sz / sy) : (p / sz) | 0;
        g[p] = A[p] * (ka + rc * 0.5 * (nut[p] + nut[p - s]) / PRT) / this.dc[d][i];
      }
    }
    const sp = p => Math.sqrt(uc[0][p] * uc[0][p] + uc[1][p] * uc[1][p] + uc[2][p] * uc[2][p]);
    for (let q = 0; q < sf.m; q++) {
      const p = sf.p[q], d = sf.d[q], m = p - S[d], s = sf.s[q] ? m : p, f = sf.s[q] ? p : m;
      let h = sf.h[q];
      if (!this.wallModel) h = ka / sf.a[q]; else if (h < 0) h = this.surfaceH(T[s] - T[f], sp(f), sf.o[q], sf.last[q], sf.R[q], sf.a[q]);
      sf.last[q] = h; gc[d][p] = h > 0 ? this.Af[d][p] * sf.w[q] / (1 / h + sf.R[q]) : 0;
    }
    for (let q = 0; q < lk.m; q++) {
      const p = lk.p[q]; let h = lk.h[q];
      if (lk.z[q]) { lk.G[q] = lk.A[q] / lk.R[q]; continue; }
      if (!this.wallModel) h = ka / lk.d[q]; else if (h < 0) h = this.ty[p] === FLUID ? this.surfaceH(lk.T[q] - T[p], sp(p), lk.o[q], lk.last[q], 0, lk.d[q]) : Math.max(1, hNatural((lk.T[q] - T[p]) / (1 + lk.last[q] * lk.R[q]), 0));
      lk.last[q] = h; lk.G[q] = h > 0 ? lk.A[q] / (1 / h + lk.R[q]) : 0;
    }
  }
  thermalStep(dt) {
    const { T, C, ty, S, u, Af, gc, lo, up, diag, rhs, act, lk, del } = this, rc = this.air.rho * this.air.cp;
    this.conductances();
    // Advected temperature is measured from the air mean: the residual divergence then has no energy effect at first order
    let sT = 0, sV = 0; for (const p of this.fluid) { sT += T[p] * this.V[p]; sV += this.V[p]; }
    const Tm = this.Tm = sV ? sT / sV : 0;
    for (let q = 0; q < act.length; q++) { const p = act[q]; diag[p] = C[p] / dt; rhs[p] = this.Q[p]; }
    const n = this.n; let exch = 0;
    for (let d = 0; d < 3; d++) {
      const s = S[d], L = lo[d], U = up[d], g = gc[d], uu = u[d], A = Af[d], fl = this.fl[d]; L.fill(0); U.fill(0);
      const m = [n[0], n[1], n[2]]; m[d]++;
      for (let k = 0; k < m[2]; k++) for (let j = 0; j < m[1]; j++) {
        let p = this.id(0, j, k);
        for (let i = 0; i < m[0]; i++, p++) {
          const q = p - s, G = g[p], f = fl[p]; let F = 0;
          if (f === 1) F = rc * uu[p] * A[p]; else if (G === 0) continue;
          if (G === 0 && F === 0) continue;
          const a = ty[q], b = ty[p], Tq = T[q], Tp = T[p], Fp = F > 0 ? F : 0, Fm = F < 0 ? F : 0;
          let Q = Fp * (Tq - Tm) + Fm * (Tp - Tm) + G * (Tq - Tp);
          if (this.tvd && f === 1 && F !== 0) {
            // Deferred second-order correction (van Leer), faded out beyond thermal CFL = 1
            const ix = d === 0 ? i : d === 1 ? j : k, c = Math.abs(uu[p]) * dt / this.dc[d][ix + GH];
            if (c < 2) {
              const UU = F > 0 ? q - s : p + s;
              if (ty[UU] === FLUID) {
                const x = (F > 0 ? Tq : Tp) - T[UU], y = F > 0 ? Tp - Tq : Tq - Tp;
                if (x * y > 0) Q += F * (c < 1 ? 1 : 2 - c) * x * y / (x + y);
              }
            }
          }
          if (a !== GHOST) { rhs[q] -= Q; diag[q] += Fp + G; }
          if (b !== GHOST) { rhs[p] += Q; diag[p] += G - Fm; }
          if (a !== GHOST && b !== GHOST) { L[p] = -(Fp + G); U[p] = Fm - G; }
        }
      }
    }
    for (let q = 0; q < lk.m; q++) { const p = lk.p[q], G = lk.G[q], Q = G * (lk.T[q] - T[p]); diag[p] += G; rhs[p] += Q; if (!lk.z[q] || lk.R[q] !== 1) exch += Math.abs(Q); }
    for (const p of act) exch += Math.abs(this.Q[p]);
    for (const q of this.open) { // air entering (F > 0) or leaving through openings and grilles
      const F = rc * u[q.d][q.fp] * Af[q.d][q.p] * (q.e ? -1 : 1), p = q.p;
      if (F > 0) rhs[p] += F * (q.T - Tm); else { rhs[p] += F * (T[p] - Tm); diag[p] -= F; } exch += Math.abs(F > 0 ? F * (q.T - Tm) : F * (T[p] - Tm));
    }
    const tol = 2e-4 * exch + 1e-3;
    const res = this.bicgstab(del, rhs, tol, 200);
    // --- power balance with the updated temperature
    if (!this.pow) (this.pow = new Float64Array(this.scene.objects.length + 7)); if (this.pow.length !== this.srcOf.length) this.pow = new Float64Array(this.srcOf.length);
    const W = this.pow; W.set(this.srcOf);
    const nob = this.scene.objects.length, X = this.loss && this.loss.length === nob + 1 ? this.loss : (this.loss = new Float64Array(nob + 1)); X.fill(0); // exchange with outdoors, per element
    for (let q = 0; q < lk.m; q++) { const p = lk.p[q], w = lk.G[q] * (lk.T[q] - T[p] - del[p]), c = lk.c[q]; W[c] += w; if (c >= nob) X[this.own[p] >= 0 ? this.own[p] : nob] += w; }
    for (const q of this.open) {
      const p = q.p, F = rc * u[q.d][q.fp] * Af[q.d][p] * (q.e ? -1 : 1), w = F > 0 ? F * (q.T - Tm) : F * (T[p] + del[p] - Tm);
      W[q.cat] += w; if (q.cat >= nob) X[q.own !== undefined ? q.own : this.opn[p] >= 0 ? this.opn[p] : nob] += w;
    }
    let sto = 0, dmax = 0; for (let q = 0; q < act.length; q++) { const p = act[q]; sto += C[p] * del[p]; const a = Math.abs(del[p]); if (a > dmax) dmax = a; T[p] += del[p]; }
    sto /= dt;
    let net = 0, gross = 0; for (const w of W) { net += w; gross += Math.abs(w); }
    this.en = { stored: sto, net, gross, err: sto - net, it: res.it, res: res.err, tol, dmax };
    this.Estore += sto * dt; this.Eext += net * dt; this.Egross += gross * dt;
    return res.ok;
  }
  bicgstab(x, b, tol, maxIt) {
    const { act, lo, up, diag, dil } = this, [L0, L1, L2] = lo, [U0, U1, U2] = up, sy = this.S[1], sz = this.S[2], m = act.length;
    const { r, r0, p: pv, v, s: sv, t, y, z } = this.kv;
    const mul = (a, o) => { for (let q = 0; q < m; q++) { const i = act[q]; o[i] = diag[i] * a[i] + L0[i] * a[i - 1] + U0[i + 1] * a[i + 1] + L1[i] * a[i - sy] + U1[i + sy] * a[i + sy] + L2[i] * a[i - sz] + U2[i + sz] * a[i + sz]; } };
    for (let q = 0; q < m; q++) { const i = act[q]; dil[i] = 1 / (diag[i] - L0[i] * U0[i] * dil[i - 1] - L1[i] * U1[i] * dil[i - sy] - L2[i] * U2[i] * dil[i - sz]); }
    const prec = (a, o) => {
      for (let q = 0; q < m; q++) { const i = act[q]; o[i] = dil[i] * (a[i] - L0[i] * o[i - 1] - L1[i] * o[i - sy] - L2[i] * o[i - sz]); }
      for (let q = m - 1; q >= 0; q--) { const i = act[q]; o[i] -= dil[i] * (U0[i + 1] * o[i + 1] + U1[i + sy] * o[i + sy] + U2[i + sz] * o[i + sz]); }
    };
    const l1 = a => { let e = 0; for (let q = 0; q < m; q++) e += Math.abs(a[act[q]]); return e; };
    const dot = (a, c) => { let e = 0; for (let q = 0; q < m; q++) { const i = act[q]; e += a[i] * c[i]; } return e; };
    x.fill(0); for (let q = 0; q < m; q++) { const i = act[q]; r[i] = r0[i] = b[i]; pv[i] = v[i] = 0; }
    let rho = 1, al = 1, om = 1, e = l1(r), it = 0;
    // Always iterate at least once: skipping the solve near equilibrium would freeze the temperature
    while ((e > tol || (!it && e > 0)) && it < maxIt) {
      const r1 = dot(r0, r); if (!r1) break;
      const be = (r1 / rho) * (al / om); rho = r1;
      for (let q = 0; q < m; q++) { const i = act[q]; pv[i] = r[i] + be * (pv[i] - om * v[i]); }
      prec(pv, y); mul(y, v); al = rho / dot(r0, v);
      for (let q = 0; q < m; q++) { const i = act[q]; sv[i] = r[i] - al * v[i]; }
      prec(sv, z); mul(z, t); const tt = dot(t, t); om = tt > 0 ? dot(t, sv) / tt : 0;
      for (let q = 0; q < m; q++) { const i = act[q]; x[i] += al * y[i] + om * z[i]; r[i] = sv[i] - om * t[i]; }
      e = l1(r); it++;
      if (!isFinite(e)) return { it, err: e, ok: false };
      if (!om) break;
    }
    return { it, err: e, ok: e <= tol * 5 };
  }

  // ---------------------------------------------------------------- momentum
  center() {
    const { u, uc, S } = this; let m = 0;
    for (let d = 0; d < 3; d++) { const a = u[d], o = uc[d], s = S[d]; for (const p of this.fluid) o[p] = 0.5 * (a[p] + a[p + s]); }
    for (const p of this.fluid) { const v = uc[0][p] ** 2 + uc[1][p] ** 2 + uc[2][p] ** 2; if (v > m) m = v; }
    this.umax = Math.sqrt(m);
  }
  turbulence() {
    const { uc, S, nut, T, n } = this; this.nuMax = 0; if (!this.turb) return;
    const [U, V, W] = uc, sy = S[1], sz = S[2], gb = this.g * this.air.beta * this.gOn, ty = this.ty;
    for (let k = 0; k < n[2]; k++) { const kz = k + GH, iz = 1 / (this.dc[2][kz] + this.dc[2][kz + 1]);
      for (let j = 0; j < n[1]; j++) { const iy = 1 / (this.dc[1][j + GH] + this.dc[1][j + GH + 1]); let p = this.id(0, j, k);
        for (let i = 0; i < n[0]; i++, p++) {
          if (ty[p] !== FLUID) continue;
          const ix = 1 / (this.dc[0][i + GH] + this.dc[0][i + GH + 1]);
          const a = (U[p + 1] - U[p - 1]) * ix, b = (V[p + sy] - V[p - sy]) * iy, c = (W[p + sz] - W[p - sz]) * iz;
          const e = (U[p + sy] - U[p - sy]) * iy + (V[p + 1] - V[p - 1]) * ix, f = (U[p + sz] - U[p - sz]) * iz + (W[p + 1] - W[p - 1]) * ix, g = (V[p + sz] - V[p - sz]) * iz + (W[p + sy] - W[p - sy]) * iy;
          const up = ty[p + sz] === FLUID ? T[p + sz] : T[p], dn = ty[p - sz] === FLUID ? T[p - sz] : T[p];
          const S2 = 2 * (a * a + b * b + c * c) + e * e + f * f + g * g - gb * (up - dn) * iz / PRT;
          const l2 = 0.0289 * Math.cbrt(this.V[p] * this.V[p]); // (0.17 * filter width)^2
          const v = S2 > 0 ? l2 * Math.sqrt(S2) : 0; nut[p] = v; if (v > this.nuMax) this.nuMax = v;
        } } }
  }
  predict(c, dt) {
    const { S, n, T, nut, gOn } = this, nu = this.air.nu, u = this.u[c], fl = this.fl[c], sc = S[c], du = this.kv.r; du.fill(0);
    if (this.links.length) for (const q of this.open) if (q.leak && q.d === c) u[q.fp] = (q.e ? -1 : 1) * q.v;
    for (const q of this.open) if (q.d === c && !q.inner) { const o = q.fp + (q.e ? sc : -sc); if (fl[o] === 0 || fl[o] === 9) u[o] = u[q.fp]; }
    const ix = [0, 0, 0], cw = this.wallModel ? CW : 0;
    for (let d = 0; d < 3; d++) {
      const s = S[d], va = this.u[d], hd = this.h[d], dcd = this.dc[d], hc = this.h[c], own = d === c;
      for (let k = -1; k <= n[2]; k++) { ix[2] = k; for (let j = -1; j <= n[1]; j++) { ix[1] = j; let q = this.id(-1, j, k);
        for (let i = -1; i <= n[0]; i++, q++) {
          const r = q + s, fa = fl[q], fb = fl[r], A = fa === 1 || fa === 2, B = fb === 1 || fb === 2; if (!A && !B) continue;
          ix[0] = i; const id = ix[d] + GH; let Fv, wq, wr, flux;
          const uq = u[q], ur = u[r];
          if (own) { Fv = 0.5 * (uq + ur); wq = dcd[id]; wr = dcd[id + 1]; flux = -(nu + nut[q]) * (ur - uq) / hd[id]; }
          else {
            const ic = ix[c] + GH, h1 = hc[ic], h0 = hc[ic - 1]; Fv = (va[r] * h1 + va[r - sc] * h0) / (h1 + h0); wq = hd[id]; wr = hd[id + 1];
            if (A && B) flux = -(nu + 0.25 * (nut[q] + nut[r] + nut[q - sc] + nut[r - sc])) * (ur - uq) / dcd[id + 1];
            else if (A) { if (fb === 9) { du[q] -= Fv * uq / wq; continue; } flux = (2 * nu / wq + cw * Math.abs(uq)) * uq; }
            else { if (fa === 9) { du[r] += Fv * ur / wr; continue; } flux = -(2 * nu / wr + cw * Math.abs(ur)) * ur; }
          }
          // Second-order upwind with van Leer limiter
          let x, y, v;
          if (Fv > 0) { v = uq; x = uq - u[q - s]; y = ur - uq; } else { v = ur; x = ur - u[r + s]; y = uq - ur; }
          if (x * y > 0 && (own || (A && B))) v += x * y / (x + y);
          flux += Fv * v;
          if (A) du[q] -= flux / wq; if (B) du[r] += flux / wr;
        } } }
    }
    const o = this.un[c]; o.set(u);
    const gb = c === 2 ? this.g * this.air.beta * gOn : 0, hz = this.h[2], Tr = this.Tref, sz = S[2];
    const L = this.ffl[c];
    for (let q = 0; q < L.length; q++) {
      const p = L[q]; let a = du[p];
      if (gb) { const k = (p / sz) | 0, h1 = hz[k], h0 = hz[k - 1]; a += gb * ((T[p] * h0 + T[p - sc] * h1) / (h0 + h1) - Tr); }
      o[p] = u[p] + dt * a;
    }
    for (const { p, fp, d } of this.open) if (d === c && fl[fp] === 2) o[fp] = u[fp] + dt * (du[fp] + (gb ? gb * (T[p] - Tr) : 0));
    for (const f of this.fans) { const P = f.faces[c], F = f.F[c]; for (let q = 0; q < P.length; q++) o[P[q]] += dt * F[q]; }
  }
  project(dt) {
    const { S, un, u, Af, psi, open, fl } = this, b = this.kv.y, [a, v, w] = un, sy = S[1], sz = S[2];
    for (const p of this.fluid) b[p] = -((a[p + 1] - a[p]) * Af[0][p] + (v[p + sy] - v[p]) * Af[1][p] + (w[p + sz] - w[p]) * Af[2][p]);
    const gb = this.g * this.air.beta * this.gOn;
    const wd = (this.scene.outdoor || {}).wind, pOpen = ({ p, fp, d, e, T, cat }) => {
      const k = ((p / sz) | 0) - GH, z = d === 2 ? this.xf[2][k + e] : this.xc[2][k], vn = u[d][fp] * (e ? -1 : 1);
      return dt * (gb * (T - this.Tref) * z + (wd && cat >= this.scene.objects.length ? this.windPressure(wd, d, e) : 0) - (vn > 0 ? 0.5 * vn * vn : 0));
    };
    for (const o of open) if (fl[o.d][o.fp] === 2) b[o.p] += Af[o.d][o.p] / o.dist * pOpen(o);
    for (const { c, V } of this.closed) { let s = 0; for (const p of c) s += b[p]; s /= V; for (const p of c) b[p] -= s * this.V[p]; }
    const tol = Math.min(2e-4 / dt, 4e-3 / (dt * this.accel));
    const R = this.ps.solve(psi, b, this.invV, tol, 80);
    for (let d = 0; d < 3; d++) {
      const L = this.ffl[d], o = u[d], s = S[d], m = un[d], dc = this.dc[d];
      for (let q = 0; q < L.length; q++) { const p = L[q], i = d === 0 ? p % sy : d === 1 ? ((p / sy) | 0) % (sz / sy) : (p / sz) | 0; o[p] = m[p] - (psi[p] - psi[p - s]) / dc[i]; }
    }
    const val = open.map(o => fl[o.d][o.fp] === 2 ? pOpen(o) : 0);
    open.forEach((o, i) => { if (fl[o.d][o.fp] === 2) u[o.d][o.fp] = un[o.d][o.fp] - (o.e ? val[i] - psi[o.p] : psi[o.p] - val[i]) / o.dist; });
    let div = 0; const [x, y, z] = u;
    for (const p of this.fluid) { const q = Math.abs((x[p + 1] - x[p]) * Af[0][p] + (y[p + sy] - y[p]) * Af[1][p] + (z[p + sz] - z[p]) * Af[2][p]) * this.invV[p]; if (q > div) div = q; }
    this.pr = { it: R.it, div: div * dt, tol: tol * dt };
  }
  // Each face of the fan volume gets a body force driven by a PI controller towards the requested
  // velocity vector. The force is capped by the maximum pressure rise, so a blocked fan cannot diverge.
  controlFans(dt) {
    const g = 1 / Math.max(dt, 0.005);
    for (const f of this.fans) {
      let m = 0, push = 0;
      for (let d = 0; d < 3; d++) {
        const P = f.faces[d], I = f.I[d], F = f.F[d], u = this.u[d], ut = f.target * f.dir[d], cap = f.fmax; let s = 0, sf = 0;
        for (let q = 0; q < P.length; q++) {
          const v = u[P[q]], e = (ut - v) * g; s += v;
          I[q] = Math.min(cap, Math.max(-cap, I[q] + 0.15 * e)); F[q] = Math.min(cap, Math.max(-cap, I[q] + 0.5 * e)); sf += F[q];
        }
        if (P.length) { m += f.dir[d] * s / P.length; push += f.dir[d] * sf / P.length; }
      }
      f.mean = m; f.push = push; (this.fanMem || (this.fanMem = {}))[f.oid] = f;
    }
  }

  // ---------------------------------------------------------------- time step
  localCFL() { // sum |u|/h over the three directions
    const { u, S, n, ty } = this; let m = 0;
    for (let k = 0; k < n[2]; k++) { const iz = 1 / this.h[2][k + GH]; for (let j = 0; j < n[1]; j++) { const iy = 1 / this.h[1][j + GH]; let p = this.id(0, j, k);
      for (let i = 0; i < n[0]; i++, p++) { if (ty[p] !== FLUID) continue;
        const c = Math.max(Math.abs(u[0][p]), Math.abs(u[0][p + 1])) / this.h[0][i + GH] + Math.max(Math.abs(u[1][p]), Math.abs(u[1][p + S[1]])) * iy + Math.max(Math.abs(u[2][p]), Math.abs(u[2][p + S[2]])) * iz;
        if (c > m) m = c; } } }
    return m;
  }
  pickDt() {
    const { T, S } = this, gb = this.g * this.air.beta * this.gOn; const rate = this.localCFL();
    let grad = 0, acc = 0; const L = this.ffl[2];
    for (let q = 0; q < L.length; q++) { const p = L[q], k = (p / S[2]) | 0, d = (T[p] - T[p - S[2]]); const g = d / this.dc[2][k]; if (g > grad) grad = g; const a = Math.abs(d); if (a > acc) acc = a; }
    const hm = this.hmin || (this.hmin = Math.min(...[0, 1, 2].filter(d => this.n[d] > 1).map(d => Math.min(...this.h[d]))));
    const nt = this.air.nu + (this.nuMax || 0), lap = [0, 1, 2].reduce((s, d) => { if (this.n[d] < 2) return s; const m = Math.min(...this.h[d]); return s + 1 / (m * m); }, 0);
    const lim = {
      cfl: rate > 0 ? this.cfl / rate : Infinity,
      visc: 0.4 / (nt * lap),
      buoy: gb && grad > 0 ? 1.2 / Math.sqrt(gb * grad * this.accel) : Infinity,
      acc: gb && acc > 0 ? Math.sqrt(hm / (gb * acc)) : Infinity,
      max: this.scene.solver.dtMax || 0.5
    };
    let k = 'max'; for (const q in lim) if (lim[q] < lim[k]) k = q;
    let dt = lim[k]; if (dt > this.dt * 1.25) { dt = this.dt * 1.25; k = 'ramp'; }
    this.lim = k; this.visc = dt * nt * lap; return Math.max(1e-6, dt);
  }
  advance() {
    const { T, u, bak } = this; let dt = this.pickDt(), tries = 0;
    bak.T.set(T); for (let d = 0; d < 3; d++) bak.u[d].set(u[d]);
    const E = [this.Estore, this.Eext, this.Egross], still = !this.fluid.length;
    for (;;) {
      let ok = this.thermalStep(dt * this.accel), c = 0;
      if (ok && !still && !this.frozen) {
        this.turbulence();
        for (let d = 0; d < 3; d++) this.predict(d, dt);
        for (let q = 0, f = dt / this.dt; q < this.fluid.length; q++) this.psi[this.fluid[q]] *= f;
        this.project(dt); c = this.localCFL() * dt; this.cflNow = c;
        ok = isFinite(c) && c < 2 * Math.max(0.5, this.cfl) && isFinite(this.pr.div);
      }
      if (ok || tries++ > 6) { if (!ok) { this.dead = true; } break; }
      // Rejected step: restore the previous state and retry with a smaller time step
      this.rejects++; dt *= 0.4; T.set(bak.T); for (let d = 0; d < 3; d++) u[d].set(bak.u[d]); this.psi.fill(0);[this.Estore, this.Eext, this.Egross] = E;
    }
    this.dt = dt; this.t += dt; this.tTh += dt * this.accel; this.step++;
    if (!still) { this.center(); this.controlFans(dt); this.updateLeaks(dt); }
    return !this.dead;
  }
  resetEnergy() { this.Estore = 0; this.Eext = 0; this.Egross = 0; }

  // Continue from the state of another solver (after a change of geometry)
  inherit(o) {
    const same = [0, 1, 2].every(d => o.n[d] === this.n[d] && o.xf[d].every((v, i) => Math.abs(v + o.mesh.origin[d] - this.xf[d][i] - this.mesh.origin[d]) < 1e-9));
    this.each(0, (p, i, j, k) => {
      const ty = this.ty[p]; if (ty === FIXED || ty === VOID) return;
      const x = [this.xc[0][i] + this.mesh.origin[0] - o.mesh.origin[0], this.xc[1][j] + this.mesh.origin[1] - o.mesh.origin[1], this.xc[2][k] + this.mesh.origin[2] - o.mesh.origin[2]];
      if ([0, 1, 2].some(d => x[d] < 0 || x[d] > o.xf[d][o.n[d]])) return;
      const q = same ? p : o.cellAt(x); if (o.ty[q] !== VOID) this.T[p] = o.T[q];
      if (same) { for (let d = 0; d < 3; d++) if (this.fl[d][p] === 1 && o.fl[d][p] === 1) this.u[d][p] = o.u[d][p]; }
      else for (let d = 0; d < 3; d++) if (this.fl[d][p] === 1) { const y = x.slice(); y[d] -= this.h[d][[i, j, k][d] + GH] / 2; const r = o.cellAt(y); if (o.ty[r] === FLUID) this.u[d][p] = o.uc[d][r]; } // made divergence-free by the next projection
    });
    this.t = o.t; this.tTh = o.tTh; this.step = o.step; this.fanMem = o.fanMem; this.setConditions(this.scene, false); this.resetEnergy();
  }

  // ---------------------------------------------------------------- state saved in a project file
  saveState() {
    const f = a => Float32Array.from(a), F = this.fans || [];
    return { format: 1, size: this.size, n: [...this.n], T: f(this.T), u: this.u.map(f), psi: f(this.psi), nut: f(this.nut), del: f(this.del),
      t: this.t, tTh: this.tTh, step: this.step, dt: this.dt, rejects: this.rejects, Estore: this.Estore, Eext: this.Eext, Egross: this.Egross, en: this.en ? { ...this.en } : null,
      pow: Array.from(this.pow || []), loss: Array.from(this.loss || []), leakP: this.leakP ? [...this.leakP] : [], leakQ: Array.from(this.leakQ || []),
      fans: F.map(q => ({ oid: q.oid, n: q.faces.map(x => x.length), I: q.I.map(a => Array.from(a)), F: q.F.map(a => Array.from(a)), mean: q.mean })) };
  }
  // Restores a saved state on the same mesh. Returns false when it does not fit.
  loadState(s) {
    if (s.size !== this.size || !s.n || s.n.some((v, d) => v !== this.n[d])) return false;
    this.T.set(s.T); for (let d = 0; d < 3; d++) this.u[d].set(s.u[d]); this.psi.set(s.psi); if (s.nut) this.nut.set(s.nut); if (s.del) this.del.set(s.del);
    for (const p of this.cells) if (!Number.isFinite(this.T[p])) return false;
    Object.assign(this, { t: s.t || 0, tTh: s.tTh || 0, step: s.step || 0, dt: s.dt || 1e-3, rejects: s.rejects || 0 });
    this.fanMem = Object.fromEntries((s.fans || []).map(q => [q.oid, { faces: q.n.map(length => ({ length })), I: q.I.map(a => Float64Array.from(a)), F: q.F.map(a => Float64Array.from(a)), mean: q.mean || 0 }]));
    this.setConditions(this.scene, false);
    if (this.leakP) for (const [k, v] of s.leakP || []) if (this.leakP.has(k)) this.leakP.set(k, v);
    if (this.leakQ && s.leakQ && s.leakQ.length === this.leakQ.length) this.leakQ = s.leakQ.slice();
    if (this.pow && s.pow && s.pow.length === this.pow.length) this.pow.set(s.pow); if (this.loss && s.loss && s.loss.length === this.loss.length) this.loss.set(s.loss);
    this.en = s.en || null; this.Estore = s.Estore || 0; this.Eext = s.Eext || 0; this.Egross = s.Egross || 0; this.center(); return true;
  }

  // ---------------------------------------------------------------- reporting
  report() {
    const { T } = this; let lo = Infinity, hi = -Infinity, s = 0, v = 0, cs = 0, stT = 0, sv = 0;
    for (const p of this.cells) { if (this.ty[p] === VOID) continue; const t = T[p]; if (t < lo) lo = t; if (t > hi) hi = t; }
    for (const p of this.fluid) { s += T[p] * this.V[p]; v += this.V[p]; cs += this.C[p] * this.del[p]; }
    for (const p of this.solid) { stT += T[p] * this.V[p]; sv += this.V[p]; }
    const e = this.en || { stored: 0, net: 0, gross: 0, err: 0, it: 0, dmax: 0 }, pr = this.pr || { it: 0, div: 0 };
    const b = this.bounds, dth = this.dt * this.accel;
    return {
      t: this.t, tTh: this.tTh, step: this.step, dt: this.dt, lim: this.lim, cfl: this.cflNow || 0, cflTarget: this.cfl, cflTh: (this.cflNow || 0) * this.accel, visc: this.visc || 0,
      div: pr.div, itP: pr.it, itT: e.it, resT: e.res, Tmin: lo, Tmax: hi, Tair: v ? s / v : NaN, Tsol: sv ? stT / sv : NaN, umax: this.umax || 0,
      over: Math.max(0, hi - b.hi, b.lo - lo), bounded: isFinite(b.hi) && isFinite(b.lo),
      stored: e.stored, net: e.net, gross: e.gross, perr: Math.abs(e.err), Ecum: Math.abs(this.Estore - this.Eext), Egross: this.Egross,
      dTdt: v && this.step ? cs / (this.air.rho * this.air.cp * v) / dth * 3600 : 0,
      wells: this.wells(), leaks: this.leakReport(), leakP: Math.max(0, ...[...this.leakP.values()].map(Math.abs)) * this.air.rho, volAir: v,
      pow: Array.from(this.pow || []), loss: Array.from(this.loss || []), fans: this.fans.map(f => ({ id: f.oid, mean: f.mean, target: f.target, dp: f.push * this.air.rho * f.len, sat: f.mean < 0.8 * f.target && f.push > 0.8 * f.fmax })),
      rejects: this.rejects, dead: !!this.dead, accel: this.accel
    };
  }
  cellAt(pos) { return this.id(...[0, 1, 2].map(d => { const f = this.xf[d]; let i = 0; while (i < this.n[d] - 1 && pos[d] > f[i + 1]) i++; return i; })); }
  sample(pos) { // cell containing a point
    const ix = [0, 1, 2].map(d => { const f = this.xf[d]; let i = 0; while (i < this.n[d] - 1 && pos[d] > f[i + 1]) i++; return i; });
    const p = this.id(...ix); return { T: this.T[p], v: this.ty[p] === FLUID ? Math.hypot(this.uc[0][p], this.uc[1][p], this.uc[2][p]) : 0 };
  }
  // Cell-centred fields for display (interleaved Float32: T, u, v, w, p)
  fields() {
    const N = this.cells.length, o = new Float32Array(5 * N), k = this.air.rho / this.dt;
    for (let q = 0; q < N; q++) { const p = this.cells[q], a = 5 * q, f = this.ty[p] === FLUID; o[a] = this.T[p]; if (f) { o[a + 1] = this.uc[0][p]; o[a + 2] = this.uc[1][p]; o[a + 3] = this.uc[2][p]; o[a + 4] = this.psi[p] * k; } }
    return o;
  }
}
