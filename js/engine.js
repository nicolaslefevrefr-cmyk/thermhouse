// Simulation engine: owns the solver and the run loop. Runs in a Web Worker, or on the
// main thread as a fallback when workers are not allowed by the host page.
import { buildMesh, checkGeometry } from './mesher.js';
import { Solver } from './solver.js';
import { Equilibrium } from './equilibrium.js';
import { setUnits } from './units.js';

export const ENGINE_BUILD = 15; // same number as BUILD in app.js: tells when a browser mixes files of two releases
export class Engine {
  constructor(post, inline = false) {
    this.post = post; this.slice = inline ? 14 : 60; this.period = inline ? 120 : 70;
    this.solver = null; this.on = false; this.probes = []; this.last = 0; this.ack = true; this.timer = 0; this.rate = 0; this.eq = null; this.end = null;
    this.post({ type: 'hello', build: ENGINE_BUILD });
  }
  handle(m) {
    try { this[m.type](m); } catch (e) { this.on = false; this.post({ type: 'error', text: String(e && e.message || e) }); }
  }
  check({ scene, req }) { // mesh + geometry report, without touching a running simulation
    setUnits(scene.units); const mesh = buildMesh(scene); mesh.origin = scene.origin || [0, 0, 0]; const g = mesh.tooBig ? { issues: [{ level: 'error', ids: [], text: `${mesh.N.toLocaleString('en-US')} cells: over the limit. Use a larger cell size or smaller refinement zones.` }], volumes: [] } : checkGeometry(scene, mesh);
    this.post({ type: 'mesh', req, mesh: this.pack(mesh), ...g });
    return { mesh, g };
  }
  pack(m) { return { f: m.f, n: m.n, N: m.N, owner: m.owner, tooBig: m.tooBig, origin: m.origin }; }
  load({ scene, probes, run, keep }) {
    this.held = null;
    this.leaveEq(true); this.end = null; this.on = false; const old = keep ? this.solver : null; const { mesh, g } = this.check({ scene });
    if (mesh.tooBig || g.issues.some(i => i.level === 'error')) { this.solver = null; this.post({ type: 'blocked' }); return; }
    this.scene = scene; this.probes = probes || []; this.solver = new Solver(scene, mesh); if (old && !old.dead) this.solver.inherit(old); this.ack = true; this.rate = 0;
    if (this.solver.issues.length) { const text = this.solver.issues[0]; this.solver = null; this.post({ type: 'blocked', text }); return; }
    this.post({ type: 'ready' }); this.frame(true);
    if (run) this.run({ on: true });
  }
  // Results read from a project file: same mesh, saved fields, ready to display or to carry on
  restore({ scene, probes, state }) {
    this.leaveEq(true); this.end = null; this.on = false; clearTimeout(this.timer); const { mesh, g } = this.check({ scene });
    if (mesh.tooBig || g.issues.some(i => i.level === 'error')) { this.solver = null; this.post({ type: 'blocked' }); return; }
    const S = new Solver({ ...scene, solver: { ...scene.solver, steadyWalls: false } }, mesh); S.scene = scene; // the saved state replaces the initial one
    if (S.issues.length || !S.loadState(state)) { this.solver = null; this.post({ type: 'restored', ok: false }); return; }
    this.scene = scene; this.probes = probes || []; this.solver = S; this.end = state.end || null; this.held = state.rep || null; this.ack = true; // held: balances of the saved step, shown until the next one this.rate = 0;
    this.post({ type: 'ready' }); this.frame(true); this.post({ type: 'restored', ok: true, eq: !!this.end });
  }
  // State of the current calculation, for a project file. None during the first stage of an equilibrium search (light mesh).
  snapshot({ id }) {
    const S = this.solver, ok = S && !S.dead && (!this.eq || S.mesh === this.eq.fine.mesh);
    this.post({ type: 'snapshot', id, state: ok ? { ...S.saveState(), N: S.mesh.N, end: this.end, rep: { ...S.report(), ...(this.held || {}) } } : null, grid: ok ? { f: S.mesh.f, origin: S.mesh.origin, owner: S.mesh.owner, fields: S.fields(), probes: this.probes.map(p => ({ id: p.id, ...S.sample(p.pos) })) } : null });
  }
  // Search of the final state. coarse: same project on a light mesh, used as a first guess
  equilibrium({ scene, coarse, probes, keep }) {
    this.held = null;
    const settled = !!this.end; this.leaveEq(true); this.end = null; this.on = false; clearTimeout(this.timer); const old = keep ? this.solver : null, { mesh, g } = this.check({ scene });
    if (mesh.tooBig || g.issues.some(i => i.level === 'error')) { this.solver = null; this.post({ type: 'blocked' }); return; }
    const same = old && old.mesh.n.every((v, d) => v === mesh.n[d] && old.mesh.f[d].every((x, i) => Math.abs(x - mesh.f[d][i]) < 1e-9)), fine = { scene, mesh }; let rough = null;
    if (coarse && !(settled && same)) { const m = buildMesh(coarse); m.origin = coarse.origin || [0, 0, 0]; if (!m.tooBig && m.N < mesh.N / 1.6 && !checkGeometry(coarse, m).issues.some(i => i.level === 'error')) rough = { scene: coarse, mesh: m }; }
    this.probes = probes || []; this.begin(fine, rough, old && !old.dead ? old : null);
  }
  begin(fine, rough, old) {
    this.eq = new Equilibrium(fine, rough, old); this.solver = this.eq.S; this.scene = this.eq.S.scene; this.ack = true; this.rate = 0;
    if (this.solver.issues.length) { const text = this.solver.issues[0]; this.solver = this.eq = null; this.post({ type: 'blocked', text }); return; }
    if (this.eq.never) { const W = this.eq.never; this.solver = this.eq.stop(); this.scene = fine.scene; this.eq = null; this.swap(); this.frame(true); this.post({ type: 'never', W }); return; }
    this.swap(); this.frame(true); this.run({ on: true, eq: true });
  }
  swap() { this.post({ type: 'swap', mesh: this.pack(this.solver.mesh) }); } // the displayed mesh changes during the search
  // Interrupted search: carry on from here, on the chosen mesh and with the real settings
  leaveEq(drop) { const e = this.eq; if (!e) return; this.eq = null; this.rate = 0; if (drop) { this.solver = e.S; return; } const m = this.solver.mesh; this.solver = e.stop(); this.scene = e.fine.scene; if (this.solver.mesh !== m) this.swap(); }
  cond({ scene }) { // live change of materials, sources, boundary conditions or numerical settings
    if (!this.solver) return; setUnits(scene.units); this.held = null;
    const by = new Map(scene.objects.map(o => [o.id, o])); // object indices must stay stable
    this.scene = { ...scene, objects: this.scene.objects.map(o => by.get(o.id) || o) };
    this.end = null; if (this.eq) { const e = this.eq, by = new Map(scene.objects.map(o => [o.id, o])); this.begin({ scene: { ...scene, objects: e.fine.scene.objects.map(o => by.get(o.id) || o) }, mesh: e.fine.mesh }, null, e.S); return; }
    this.solver.setConditions(this.scene, false); if (this.solver.issues.length) this.post({ type: 'note', text: this.solver.issues[0] }); if (!this.on) this.frame(true);
  }
  setProbes({ probes }) { this.probes = probes; if (this.solver && !this.on) this.frame(true); }
  run({ on, eq }) { if (!eq) this.leaveEq(); if (on) this.end = this.held = null; this.on = on && !!this.solver; this.clock = performance.now(); clearTimeout(this.timer); if (this.on) this.loop(); else if (this.solver) this.frame(true); }
  received() { this.ack = true; }
  loop() {
    if (!this.on) return;
    const t0 = performance.now(), s0 = this.solver.tTh; let n = 0, t = t0;
    do {
      if (!(this.eq ? this.eq : this.solver).advance()) { this.leaveEq(); this.on = false; this.frame(true); this.post({ type: 'diverged' }); return; }
      n++; t = performance.now();
      if (this.eq && this.eq.S !== this.solver) { this.solver = this.eq.S; this.scene = this.solver.scene; this.swap(); this.ack = true; this.frame(true); }
      if (this.eq && this.eq.done) { const e = this.eq; this.eq = null; this.scene = e.fine.scene; this.on = false; this.ms = (t - t0) / n; this.end = { ...e.result, eq: e.status() }; this.frame(true); this.post({ type: 'settled', ok: e.settled }); return; }
    } while (t - t0 < this.slice);
    const dt = Math.max(1, t - this.clock); this.clock = t;
    const r = (this.solver.tTh - s0) / dt * 1000; this.rate = this.rate ? this.rate * 0.9 + r * 0.1 : r; this.ms = (t - t0) / n;
    this.frame(false);
    this.timer = setTimeout(() => { try { this.loop(); } catch (e) { this.on = false; this.post({ type: 'error', text: String(e.message || e) }); } }, 0);
  }
  frame(force) {
    const now = performance.now(); if (!force && (!this.ack || now - this.last < this.period)) return;
    this.last = now; this.ack = false; const S = this.solver, data = S.fields();
    this.post({ type: 'frame', data, report: { ...S.report(), ...(this.held || {}), rate: this.rate, ms: this.ms || 0, N: S.mesh.N, ...(this.eq ? { eq: this.eq.status() } : this.end || {}) }, ids: this.scene.objects.map(o => o.id), probes: this.probes.map(p => ({ id: p.id, ...S.sample(p.pos) })) }, [data.buffer]);
  }
}
