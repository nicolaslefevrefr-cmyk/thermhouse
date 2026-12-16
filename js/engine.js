// Simulation engine: owns the solver and the run loop. Runs in a Web Worker, or on the
// main thread as a fallback when workers are not allowed by the host page.
import { buildMesh, checkGeometry } from './mesher.js';
import { Solver } from './solver.js';
import { setUnits } from './units.js';

export class Engine {
  constructor(post, inline = false) {
    this.post = post; this.slice = inline ? 14 : 60; this.period = inline ? 120 : 70;
    this.solver = null; this.on = false; this.probes = []; this.last = 0; this.ack = true; this.timer = 0; this.rate = 0;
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
    this.on = false; const old = keep ? this.solver : null; const { mesh, g } = this.check({ scene });
    if (mesh.tooBig || g.issues.some(i => i.level === 'error')) { this.solver = null; this.post({ type: 'blocked' }); return; }
    this.scene = scene; this.probes = probes || []; this.solver = new Solver(scene, mesh); if (old && !old.dead) this.solver.inherit(old); this.ack = true; this.rate = 0;
    if (this.solver.issues.length) { const text = this.solver.issues[0]; this.solver = null; this.post({ type: 'blocked', text }); return; }
    this.post({ type: 'ready' }); this.frame(true);
    if (run) this.run({ on: true });
  }
  cond({ scene }) { // live change of materials, sources, boundary conditions or numerical settings
    if (!this.solver) return; setUnits(scene.units);
    const by = new Map(scene.objects.map(o => [o.id, o])); // object indices must stay stable
    this.scene = { ...scene, objects: this.scene.objects.map(o => by.get(o.id) || o) };
    this.solver.setConditions(this.scene, false); if (this.solver.issues.length) this.post({ type: 'note', text: this.solver.issues[0] }); if (!this.on) this.frame(true);
  }
  setProbes({ probes }) { this.probes = probes; if (this.solver && !this.on) this.frame(true); }
  run({ on }) { this.on = on && !!this.solver; this.clock = performance.now(); clearTimeout(this.timer); if (this.on) this.loop(); else if (this.solver) this.frame(true); }
  received() { this.ack = true; }
  loop() {
    if (!this.on) return;
    const t0 = performance.now(), s0 = this.solver.tTh; let n = 0, t = t0;
    do {
      if (!this.solver.advance()) { this.on = false; this.frame(true); this.post({ type: 'diverged' }); return; }
      n++; t = performance.now();
    } while (t - t0 < this.slice);
    const dt = Math.max(1, t - this.clock); this.clock = t;
    const r = (this.solver.tTh - s0) / dt * 1000; this.rate = this.rate ? this.rate * 0.9 + r * 0.1 : r; this.ms = (t - t0) / n;
    this.frame(false);
    this.timer = setTimeout(() => { try { this.loop(); } catch (e) { this.on = false; this.post({ type: 'error', text: String(e.message || e) }); } }, 0);
  }
  frame(force) {
    const now = performance.now(); if (!force && (!this.ack || now - this.last < this.period)) return;
    this.last = now; this.ack = false; const S = this.solver, data = S.fields();
    this.post({ type: 'frame', data, report: { ...S.report(), rate: this.rate, ms: this.ms || 0 }, ids: this.scene.objects.map(o => o.id), probes: this.probes.map(p => ({ id: p.id, ...S.sample(p.pos) })) }, [data.buffer]);
  }
}
