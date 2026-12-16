// Floor plan editor: drawing tools, snapping, drag editing and live dimensions (click a value to change it).
import { geo, project, nodeOf, addWall, addRoom, cleanup, moveNodes, lineNodes, setLength, sideNodes, clearEnds, fit, refPoint, bbox, newId } from './plan.js';
import { inPoly, aabb } from './mesher.js';
import { wallBox, inherited } from './compile.js';
import { makeOpening, fromLibrary } from './presets.js';
import { MATERIALS } from './library.js';
import { U, fL, show, rnd } from './units.js';

const INK = '#1d2b36', SEL = '#d9480f', GUIDE = '#c2255c', DIM = '#4d6170', KC = { fan: '#0b7a75', heat: '#d9622b', opening: '#3b82c4', refine: '#7c5cc4', probe: '#17242e', stairs: '#8a6a44' };
const clone = o => JSON.parse(JSON.stringify(o));

export class Plan2D {
  constructor(canvas, api) {
    this.c = canvas; this.g = canvas.getContext('2d'); this.api = api; this.k = 60; this.ox = 100; this.oy = 400; this.tool = 'select'; this.wallType = 'auto'; this.pts = []; this.cur = null; this.guides = []; this.ptrs = new Map(); this.labels = []; this.active = false; this.showDims = true; this.bind();
  }
  get P() { return this.api.scene().plan; }
  get A() { return this.api.analysis(); }
  // Corners to align with: this level, then the ones just below and above
  refs() { const u = this.api.under(), o = this.api.over(); return [...this.P.nodes, ...(u ? u.plan.nodes : []), ...(o ? o.plan.nodes : [])]; }
  X(x) { return this.ox + x * this.k; } Y(y) { return this.oy - y * this.k; }
  world(e) { const r = this.c.getBoundingClientRect(); return [(e.clientX - r.left - this.ox) / this.k, (this.oy - (e.clientY - r.top)) / this.k]; }
  tol(px = 10) { return px / this.k; }
  fit() {
    const pts = [...this.P.nodes.map(n => [n.x, n.y]), ...(this.P.nodes.length || !this.api.under() ? [] : this.api.under().plan.nodes.map(n => [n.x, n.y])), ...this.api.objects().flatMap(o => [[o.pos[0] - o.size[0] / 2, o.pos[1] - o.size[1] / 2], [o.pos[0] + o.size[0] / 2, o.pos[1] + o.size[1] / 2]])], b = pts.length ? bbox(pts) : [0, 0, 6, 5], W = this.w || 600, H = this.h || 500, bar = this.api.scene().domain.mode === 'house' ? 80 : 0;
    this.k = Math.min(170, Math.max(14, Math.min((W - 130 - bar) / Math.max(1, b[2] - b[0]), (H - 200) / Math.max(1, b[3] - b[1])))); this.ox = (W + bar) / 2 - this.k * (b[0] + b[2]) / 2; this.oy = H / 2 + 4 + this.k * (b[1] + b[3]) / 2; this.draw();
  }
  resize() { const r = this.c.parentElement.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), w = Math.round(r.width), h = Math.round(r.height); if (!w || (w === this.w && h === this.h)) return; const first = !this.w; if (!first) { this.ox += (w - this.w) / 2; this.oy += (h - this.h) / 2; } this.w = w; this.h = h; this.c.width = w * d; this.c.height = h * d; this.d = d; first ? this.fit() : this.draw(); }
  setTool(t, item) { this.tool = t; this.item = item || null; this.pts = []; this.cur = null; this.guides = []; this.drag = null; this.c.style.cursor = t === 'select' ? 'default' : 'crosshair'; this.api.hint(); this.draw(); }

  // ------------------------------------------------------------- input
  bind() {
    const c = this.c; c.style.touchAction = 'none';
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId); this.ptrs.set(e.pointerId, [e.clientX, e.clientY]); this.api.closeInput();
      if (this.ptrs.size === 2) { this.cancelDrag(); this.pinch = this.gauge(); return; } if (this.ptrs.size > 2) return;
      this.start = [e.clientX, e.clientY]; this.moved = false;
      if (e.button === 1 || e.button === 2) { this.drag = { pan: true, ox: this.ox, oy: this.oy }; return; }
      this.down(e);
    });
    c.addEventListener('pointermove', e => {
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.pinch && this.ptrs.size === 2) { const q = this.gauge(), p = this.pinch, f = q.d / p.d, r = c.getBoundingClientRect(), x = p.x - r.left, y = p.y - r.top, k = Math.min(400, Math.max(8, this.k * f)), s = k / this.k; this.ox = q.x - r.left - (x - this.ox) * s; this.oy = q.y - r.top - (y - this.oy) * s; this.k = k; this.pinch = q; this.draw(); return; }
      if (this.start && Math.hypot(e.clientX - this.start[0], e.clientY - this.start[1]) > (e.pointerType === 'mouse' ? 3 : 8)) this.moved = true;
      this.move(e);
    });
    const up = e => { const had = this.ptrs.delete(e.pointerId); if (this.pinch) { if (!this.ptrs.size) this.pinch = null; this.start = null; return; } if (had && this.start) this.up(e); this.start = null; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); this.pinch = null; this.cancelDrag(); });
    c.addEventListener('wheel', e => { e.preventDefault(); const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, k = Math.min(400, Math.max(8, this.k * Math.exp(-e.deltaY * 0.0014))), s = k / this.k; this.ox = x - (x - this.ox) * s; this.oy = y - (y - this.oy) * s; this.k = k; this.api.closeInput(); this.draw(); }, { passive: false });
    c.addEventListener('contextmenu', e => { e.preventDefault(); if (this.pts.length) { this.pts = []; this.api.hint(); this.draw(); } });
    c.addEventListener('dblclick', () => { if (this.tool === 'wall') { this.pts = []; this.api.hint(); this.draw(); } });
  }
  gauge() { const [a, b] = [...this.ptrs.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1])) }; }
  cancelDrag() { if (this.drag && this.drag.s0) { this.api.restore(this.drag.s0); } this.drag = null; this.guides = []; this.draw(); }

  down(e) {
    const p = this.world(e), t = this.tool;
    if (t === 'select') { this.drag = this.grab(e, p); return; }
    if (t === 'room') { if (!this.pts.length) { this.pts = [this.snap(p).p]; this.fresh = true; } else this.fresh = false; this.cur = this.snap(p, null, this.pts[0]).p; }
    else if (e.pointerType !== 'mouse') this.move(e);
  }
  move(e) {
    const p = this.world(e), t = this.tool, D = this.drag;
    if (D && D.pan) { if (this.start) { this.ox = D.ox + e.clientX - this.start[0]; this.oy = D.oy + e.clientY - this.start[1]; this.draw(); } return; }
    if (t === 'select') { if (D && this.start) { if (this.moved) this.dragTo(D, p, e); } else if (e.pointerType === 'mouse') { const h = this.hit(p, e); const q = h ? h.id + (h.node || '') + (h.handle || '') : null; this.c.style.cursor = h ? (h.handle || h.node ? 'grab' : 'pointer') : 'default'; if (q !== this.hq) { this.hq = q; this.hov = h; this.draw(); } } return; }
    if (t === 'wall') { const s = this.snap(p, this.pts[this.pts.length - 1]); this.cur = s.p; this.api.live(this.pts.length ? { L: Math.hypot(s.p[0] - this.pts[0][0], s.p[1] - this.pts[0][1]) } : null); }
    else if (t === 'room') { const s = this.snap(p, null, this.pts[0]); this.cur = s.p; }
    else if (t === 'dim') { if (this.pts.length < 2) { const r = this.dimRef(p); this.cur = refPoint(this.P, r); this.curRef = r; } else this.cur = p; }
    else if (t === 'door' || t === 'window' || t === 'opening') this.cur = this.onWall(p, this.api.openingSize(t).w, 1.2);
    else if (t === 'place') this.cur = this.placed(p);
    this.draw();
  }
  up(e) {
    const p = this.world(e), t = this.tool, D = this.drag; this.drag = null;
    if (D && D.pan) return;
    if (t === 'select') {
      if (D && this.moved && D.s0) { this.guides = []; this.api.commitFrom(D.s0, D.graph); return; }
      if (!this.moved) { const l = this.labels.find(q => q.set && Math.abs(q.x - this.X(p[0])) < q.w / 2 + 5 && Math.abs(q.y - this.Y(p[1])) < 13); if (l) { this.api.ask(l.x, l.y, l.v, l.set); return; } const h = this.hit(p, e); this.api.select(h ? h.id : null, e.ctrlKey || e.metaKey || e.shiftKey); } return;
    }
    if (t === 'wall') {
      const s = this.snap(p, this.pts[this.pts.length - 1]), q = s.p; if (!this.pts.length) { this.pts = [q]; } else this.wallTo(q, s.on); this.cur = q; this.api.hint();
    } else if (t === 'room') {
      const q = this.snap(p, null, this.pts[0]).p, a = this.pts[0]; if (Math.abs(q[0] - a[0]) > 0.4 && Math.abs(q[1] - a[1]) > 0.4) this.roomTo(a, q); else if (!this.fresh) { this.pts = []; }
      this.api.hint();
    } else if (t === 'dim') {
      if (this.pts.length < 2) { this.pts.push(this.dimRef(p)); if (this.pts.length === 2 && JSON.stringify(this.pts[0]) === JSON.stringify(this.pts[1])) this.pts.pop(); }
      else { const [a, b] = this.pts, A = refPoint(this.P, a), B = refPoint(this.P, b), L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, off = ((p[0] - A[0]) * -(B[1] - A[1]) + (p[1] - A[1]) * (B[0] - A[0])) / L; this.api.commit(() => this.P.dims.push({ id: newId('c'), r: [a, b], off })); this.pts = []; }
      this.api.hint();
    } else if (t === 'door' || t === 'window' || t === 'opening') {
      const q = this.onWall(p, this.api.openingSize(t).w, 1.2); if (!q) { this.api.toast('Click on a wall to place it.'); return; }
      this.api.commit(() => { const o = makeOpening(this.P, t, q.w.id, q.s, { ...this.api.openingSize(t) }); this.P.openings.push(o); this.api.select(o.id); });
    } else if (t === 'place') { const q = this.placed(p), it = this.item; this.api.commit(() => { const o = it.object ? it.object(q) : fromLibrary(it, this.api.scene().objects, q.x, q.y, q.rot); for (const v of [].concat(o)) v.level = this.api.scene().level; this.api.scene().objects.push(...[].concat(o)); this.api.select([].concat(o)[0].id); }); this.setTool('select'); this.api.toolbar(); return; }
    this.draw();
  }
  wallTo(q, on) {
    const a = this.pts[this.pts.length - 1]; if (Math.hypot(q[0] - a[0], q[1] - a[1]) < 0.05) { this.pts = []; return; }
    const P = this.P, mid = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], inner = this.wallType === 'partition' || (this.wallType === 'auto' && this.A.outlines.some(o => inPoly(o, ...mid))), had = this.A.outlines.length;
    this.api.commit(() => { addWall(P, a, q, { ...(inner ? P.partition : P.wall) }); cleanup(P); }); this.pts = on || (!had && this.A.outlines.length) ? [] : [q];
  }
  roomTo(a, q) { this.api.commit(() => { addRoom(this.P, a, q, { ...this.P.wall }); cleanup(this.P); }); this.pts = []; const c = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], r = this.A.rooms.find(r => inPoly(r.axis, ...c)); this.setTool('select'); this.api.toolbar(); if (r) this.api.select(r.id); }

  // ------------------------------------------------------------- snapping
  step() { const i = this.k > 90 ? 0 : this.k > 30 ? 1 : 2; return U.len === 'ft' ? [0.3048 / 12, 0.3048 / 4, 0.3048][i] : [0.05, 0.1, 0.25][i]; }
  // Snap a point while drawing. from: previous point (locks horizontal, vertical and 45 degree directions)
  snap(p, from, corner) {
    const P = this.P, N = this.refs(), T = this.tol(12), st = this.step(), rd = v => Math.round(Math.round(v / st) * st * 1e4) / 1e4; this.guides = []; let best = null;
    for (const n of N) { const d = Math.hypot(n.x - p[0], n.y - p[1]); if (d < T && (!best || d < best.d)) best = { d, n }; } if (best) return { p: [best.n.x, best.n.y], on: P.nodes.includes(best.n) };
    let dir = null;
    if (from) { const a = Math.atan2(p[1] - from[1], p[0] - from[0]), q = Math.round(a / (Math.PI / 4)) * Math.PI / 4, lim = Math.round(a / (Math.PI / 4)) % 2 ? 0.07 : 0.13; if (Math.abs(a - q) < lim) dir = [Math.cos(q), Math.sin(q)].map(v => Math.abs(v) < 1e-9 ? 0 : v); }
    if (dir) {
      let t = (p[0] - from[0]) * dir[0] + (p[1] - from[1]) * dir[1], b = null; // position along the locked direction
      for (const w of P.walls) { const g = geo(P, w), D = dir[0] * g.uy - dir[1] * g.ux; if (Math.abs(D) < 1e-6) continue; const s = ((g.a.x - from[0]) * g.uy - (g.a.y - from[1]) * g.ux) / D, q = [from[0] + dir[0] * s, from[1] + dir[1] * s], r = project(P, w, ...q).s; if (s > 0.05 && r > -1e-6 && r < g.L + 1e-6 && Math.abs(s - t) < T && (!b || Math.abs(s - t) < b.d)) b = { d: Math.abs(s - t), s, on: true }; }
      if (!b) for (const n of N) for (let i = 0; i < 2; i++) { if (Math.abs(dir[i]) < 1e-6) continue; const s = ((i ? n.y : n.x) - from[i]) / dir[i]; if (s > 0.05 && Math.abs(s - t) < T && (!b || Math.abs(s - t) < b.d)) b = { d: Math.abs(s - t), s, n }; }
      t = b ? b.s : rd(t); const q = [from[0] + dir[0] * t, from[1] + dir[1] * t]; this.guides.push([from, q]); if (b && b.n) this.guides.push([[b.n.x, b.n.y], q]); return { p: q, on: !!(b && b.on) };
    }
    for (const w of P.walls) { const { s, d, g } = project(P, w, ...p); if (s > 0 && s < g.L && Math.abs(d) < T && (!best || Math.abs(d) < best.d)) best = { d: Math.abs(d), g, s }; }
    const ax = [0, 1].map(i => { let b = null; for (const n of N) { const v = i ? n.y : n.x; if (Math.abs(v - p[i]) < T * 0.7 && (!b || Math.abs(v - p[i]) < b.d) && !(corner && Math.abs(v - corner[i]) < 0.3)) b = { d: Math.abs(v - p[i]), v, n }; } return b; });
    if (best) { const g = best.g, i = Math.abs(g.ux) > Math.abs(g.uy) ? 0 : 1; let s = best.s; if (ax[i]) { s = (ax[i].v - (i ? g.a.y : g.a.x)) / (i ? g.uy : g.ux); this.guides.push([[ax[i].n.x, ax[i].n.y], g.at(s)]); } else s = Math.min(g.L, Math.max(0, rd(s))); return { p: g.at(s), on: true }; }
    const q = p.map((v, i) => ax[i] ? ax[i].v : rd(v)); ax.forEach(a => { if (a) this.guides.push([[a.n.x, a.n.y], q]); }); return { p: q };
  }
  onWall(p, w, lim) { // position of a door or window on the nearest wall
    const P = this.P; let b = null; for (const v of P.walls) { const { s, d, g } = project(P, v, ...p), c = Math.max(0, Math.min(g.L, s)), q = g.at(c), D = Math.hypot(q[0] - p[0], q[1] - p[1]); if (D < lim && (!b || D < b.D)) b = { w: v, s, D, g }; } if (!b) return null;
    const [e0, e1] = clearEnds(P, b.w), L = b.g.L, mid = (e0 + L - e1) / 2; b.s = Math.abs(b.s - mid) < this.tol(9) ? mid : e0 + w / 2 + rnd(b.s - e0 - w / 2); b.mid = b.s === mid; b.s = Math.min(L - e1 - w / 2, Math.max(e0 + w / 2, b.s)); if (L - e0 - e1 < 0.15) return null; return b;
  }
  lines(skip) { return this.api.snapLines(skip); }
  // Snap the edges or the centre of a box [x0,y0,x1,y1] on the faces of other objects
  snapBox(b, skip) {
    const L = this.lines(skip), T = this.tol(9), out = [0, 0];
    for (let i = 0; i < 2; i++) { let best = null; for (const v of L[i]) for (const [c, kind] of [[b[i], 0], [b[i + 2], 0], [(b[i] + b[i + 2]) / 2, 1]]) { if (kind !== (v.c ? 1 : 0)) continue; const d = v.v - c; if (Math.abs(d) < T && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, v }; } if (best) { out[i] = best.d; const y = [Math.min(best.v.a, b[1 - i]), Math.max(best.v.b, b[3 - i])]; this.guides.push(i ? [[y[0], best.v.v], [y[1], best.v.v]] : [[best.v.v, y[0]], [best.v.v, y[1]]]); } else { const r = rnd(b[i]) - b[i]; out[i] = r; } }
    return out;
  }
  placed(p, o) { // position of a component: mounted on a wall when close enough, otherwise aligned with neighbours
    const it = this.item, s = o ? o.size : it.s || [1, 1, 1], gap = o ? o.wall : it.wall, P = this.P; this.guides = [];
    if (gap !== undefined) { let b = null; for (const w of P.walls) { const { s: u, d, g } = project(P, w, ...p), f = Math.abs(d) - w.t / 2; if (u > 0 && u < g.L && f < s[1] / 2 + 0.45 && (!b || f < b.f)) b = { f, w, g, u, sd: d >= 0 ? 1 : -1 }; }
      if (b) { const { g, w, sd } = b, off = (w.t / 2 + gap + s[1] / 2) * sd, [e0, e1] = clearEnds(P, w); let u = rnd(b.u); const near = P.openings.filter(q => q.wall === w.id).find(q => Math.abs(q.s - b.u) < this.tol(12)); if (near) u = near.s; else if (Math.abs(g.L / 2 - b.u) < this.tol(9)) u = g.L / 2; u = Math.min(g.L - e1 - s[0] / 2, Math.max(e0 + s[0] / 2, u)); const a = g.at(u); return { x: a[0] + g.nx * off, y: a[1] + g.ny * off, rot: Math.round((g.ang * 180 / Math.PI + (sd > 0 ? 0 : 180)) * 10) / 10 }; } }
    const rot = o ? o.rotZ || 0 : 0, h = aabb({ shape: 'box', pos: [p[0], p[1], 0], size: s, rotZ: rot }), d = this.snapBox([h.min[0], h.min[1], h.max[0], h.max[1]], o && o.id); return { x: p[0] + d[0], y: p[1] + d[1], rot };
  }
  dimRef(p) { const P = this.P, T = this.tol(13); let b = null; const t = (r, q) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < T && (!b || d < b.d)) b = { d, r }; }; for (const n of P.nodes) t({ n: n.id }, [n.x, n.y]); for (const o of P.openings) for (const e of [-1, 1]) t({ o: o.id, e }, refPoint(P, { o: o.id, e })); if (b) return b.r; const L = this.lines(), q = [...p]; for (let i = 0; i < 2; i++) { let m = T * 0.8; for (const v of L[i]) if (!v.c && Math.abs(v.v - p[i]) < m) { m = Math.abs(v.v - p[i]); q[i] = v.v; } if (m === T * 0.8) q[i] = rnd(p[i]); } return { p: q }; }

  // ------------------------------------------------------------- selection and dragging
  handles(id) { // resize / rotate handles of the selected element, in world coordinates
    const s = this.api.scene(), o = s.objects.find(q => q.id === id), P = this.P;
    if (o && o.kind !== 'probe') { const t = (o.rotZ || 0) * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), at = (x, y) => [o.pos[0] + x * C - y * S, o.pos[1] + x * S + y * C], [a, b] = o.size; return [['x+', at(a / 2, 0)], ['x-', at(-a / 2, 0)], ['y+', at(0, b / 2)], ['y-', at(0, -b / 2)], ['rot', at(0, b / 2 + this.tol(26))]].map(q => ({ h: q[0], p: q[1], o })); }
    const d = P.openings.find(q => q.id === id); if (d) return [-1, 1].map(e => ({ h: e < 0 ? 'o-' : 'o+', p: refPoint(P, { o: id, e }), d }));
    const w = P.walls.find(q => q.id === id); if (w) return [w.a, w.b].map(n => { const q = nodeOf(P, n); return { h: 'node', p: [q.x, q.y], node: n }; }); return [];
  }
  hit(p, e) {
    const s = this.api.scene(), P = this.P, T = this.tol(e && e.pointerType !== 'mouse' ? 16 : 9), one = this.api.sel(), id = one.length === 1 ? one[0] : null, vis = o => !inherited(s, o, 'hidden');
    if (id) for (const h of this.handles(id)) if (Math.hypot(h.p[0] - p[0], h.p[1] - p[1]) < T) return { id, handle: h.h, node: h.node, ref: h };
    const over = o => { const t = -(o.rotZ || 0) * Math.PI / 180, x = p[0] - o.pos[0], y = p[1] - o.pos[1], u = x * Math.cos(t) - y * Math.sin(t), v = x * Math.sin(t) + y * Math.cos(t), m = o.kind === 'probe' ? T * 1.3 : T * 0.35; return Math.abs(u) <= o.size[0] / 2 + m && Math.abs(v) <= o.size[1] / 2 + m; };
    const objs = this.api.objects().filter(o => vis(o) && over(o)).sort((a, b) => (a.kind === 'refine') - (b.kind === 'refine') || a.size[0] * a.size[1] - b.size[0] * b.size[1]); if (objs.length && id && objs.some(o => o.id === id)) return { id, o: s.objects.find(o => o.id === id) };
    const onW = w => { const { s: u, d, g } = project(P, w, ...p); return u > -w.t / 2 && u < g.L + w.t / 2 && Math.abs(d) < w.t / 2 + T * 0.4; };
    for (const d of P.openings) { const w = P.walls.find(q => q.id === d.wall); if (vis(w) && onW(w) && Math.abs(project(P, w, ...p).s - d.s) < d.w / 2) return { id: d.id, d }; }
    if (objs.length && objs[0].kind !== 'refine') return { id: objs[0].id, o: objs[0] };
    const W = P.walls.filter(w => vis(w) && onW(w)), w = W.find(q => q.id === id) || W[0]; if (w) return { id: w.id, w };
    for (const d of P.dims) { const [a, b] = this.dimLine(d); const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L, v = Math.abs(((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L); if (u > 0 && u < L && v < T) return { id: d.id, dim: d }; }
    if (objs.length) return { id: objs[0].id, o: objs[0] };
    const r = this.A.rooms.find(q => inPoly(q.clear, ...p)); return r ? { id: r.id, room: r } : null;
  }
  grab(e, p) {
    const h = this.hit(p, e), pan = { pan: true, ox: this.ox, oy: this.oy }; if (!h || h.room) return this.labels.some(q => q.set && Math.abs(q.x - this.X(p[0])) < q.w / 2 && Math.abs(q.y - this.Y(p[1])) < 11) ? {} : pan;
    const base = { s0: this.api.snap(), p0: p, h, id: h.id }; if (h.handle) return { ...base, graph: h.handle === 'node' }; return { ...base, graph: !!h.w };
  }
  dragTo(D, p, e) {
    const api = this.api, d = [p[0] - D.p0[0], p[1] - D.p0[1]]; api.restore(D.s0, true); const s = api.scene(), P = this.P, h = D.h; this.guides = []; if (!api.sel().includes(D.id)) api.select(D.id, false, true);
    if (h.handle === 'node') { const n = nodeOf(P, h.node), q0 = [n.x + d[0], n.y + d[1]]; let best = null; for (const m of P.nodes) { if (m === n) continue; const D2 = Math.hypot(m.x - q0[0], m.y - q0[1]); if (D2 < this.tol(12) && (!best || D2 < best.d)) best = { d: D2, p: [m.x, m.y] }; } let q = best ? best.p : null; if (!q) { q = [0, 1].map(i => { let b = null; for (const m of P.nodes) { if (m === n) continue; const v = i ? m.y : m.x; if (Math.abs(v - q0[i]) < this.tol(8) && (!b || Math.abs(v - q0[i]) < b.d)) b = { d: Math.abs(v - q0[i]), v, m }; } if (b) this.guides.push([[b.m.x, b.m.y], q0]); return b ? b.v : rnd(q0[i]); }); } moveNodes(P, new Set([n.id]), q[0] - n.x, q[1] - n.y); }
    else if (h.w) { const w = P.walls.find(q => q.id === h.id), g = geo(P, w), N = this.refs(); let t = d[0] * g.nx + d[1] * g.ny; const S = lineNodes(P, w), c = g.a.x * g.nx + g.a.y * g.ny; let b = null; for (const m of N) { if (S.has(m.id)) continue; const v = m.x * g.nx + m.y * g.ny - c; if (Math.abs(v - t) < this.tol(8) && (!b || Math.abs(v - t) < b.d)) b = { d: Math.abs(v - t), v, m }; } if (b) { t = b.v; this.guides.push([[b.m.x, b.m.y], [g.a.x + g.nx * t, g.a.y + g.ny * t]]); } else t = rnd(t); moveNodes(P, S, g.nx * t, g.ny * t); }
    else if (h.d) { const o = P.openings.find(q => q.id === h.id), q = this.onWall(p, o.w, 2.5); if (q) { o.wall = q.w.id; o.s = q.s; fit(P, o); } }
    else if (h.handle === 'o+' || h.handle === 'o-') { const o = P.openings.find(q => q.id === h.id), w = P.walls.find(q => q.id === o.wall), [e0, e1] = clearEnds(P, w), L = geo(P, w).L, r = h.handle === 'o+' ? 1 : -1, fixed = o.s - r * o.w / 2, u = Math.min(L - e1, Math.max(e0, project(P, w, ...p).s)), W = Math.max(0.3, rnd((u - fixed) * r)); o.w = Math.min(W, r > 0 ? L - e1 - fixed : fixed - e0); o.s = fixed + r * o.w / 2; }
    else if (h.dim) { const x = P.dims.find(q => q.id === h.id), A = refPoint(P, x.r[0]), B = refPoint(P, x.r[1]), L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1; x.off += (d[0] * -(B[1] - A[1]) + d[1] * (B[0] - A[0])) / L; }
    else if (h.handle === 'rot') { const o = s.objects.find(q => q.id === h.id), a = Math.atan2(p[1] - o.pos[1], p[0] - o.pos[0]) * 180 / Math.PI - 90, r = Math.round(a / 15) * 15; o.rotZ = ((e.altKey ? Math.round(a) : r) % 360 + 360) % 360; }
    else if (h.handle) { const o = s.objects.find(q => q.id === h.id), i = h.handle[0] === 'x' ? 0 : 1, r = h.handle[1] === '+' ? 1 : -1, t = (o.rotZ || 0) * Math.PI / 180, u = i ? [-Math.sin(t), Math.cos(t)] : [Math.cos(t), Math.sin(t)]; let v = o.size[i] / 2 + (d[0] * u[0] + d[1] * u[1]) * r; const j = Math.abs(u[0]) > 0.999 ? 0 : Math.abs(u[1]) > 0.999 ? 1 : -1; let sn = false; if (j >= 0) { const sg = Math.sign(u[j]) * r, w = o.pos[j] + sg * v; for (const l of this.lines(o.id)[j]) if (!l.c && Math.abs(l.v - w) < this.tol(9)) { v += (l.v - w) * sg; sn = true; this.guides.push(j ? [[l.a, l.v], [l.b, l.v]] : [[l.v, l.a], [l.v, l.b]]); break; } } const L = Math.max(0.02, sn ? v + o.size[i] / 2 : rnd(v + o.size[i] / 2)), dl = (L - o.size[i]) / 2 * r; o.size[i] = L; o.pos[0] += u[0] * dl; o.pos[1] += u[1] * dl; }
    else if (h.o) { const ids = api.sel().filter(i => s.objects.some(o => o.id === i)), o = s.objects.find(q => q.id === h.id); const q = this.placed([o.pos[0] + d[0], o.pos[1] + d[1]], o), dx = q.x - o.pos[0], dy = q.y - o.pos[1]; if (ids.length > 1) for (const i of ids) { const v = s.objects.find(x => x.id === i); v.pos[0] += dx; v.pos[1] += dy; } else { o.pos[0] = q.x; o.pos[1] = q.y; o.rotZ = q.rot; } }
    api.refresh(); this.draw();
  }

  // ------------------------------------------------------------- live dimensions of the selection: {a, b, v, set}
  ray(p, u, skip) { // nearest wall face from p in direction u
    const P = this.P; let b = null; for (const w of P.walls) { if (skip && skip.has(w.id)) continue; const g = geo(P, w), D = u[0] * g.uy - u[1] * g.ux; if (Math.abs(D) < 0.2) continue; const t = ((g.a.x - p[0]) * g.uy - (g.a.y - p[1]) * g.ux) / D, q = [p[0] + u[0] * t, p[1] + u[1] * t], s = project(P, w, ...q).s; if (t < 0 || s < -0.01 || s > g.L + 0.01) continue; const f = t - w.t / 2 / Math.abs(D); if (f > -0.02 && (!b || f < b.d)) b = { w, d: Math.max(0, f) }; } return b;
  }
  dimsFor(id) {
    const s = this.api.scene(), P = this.P, out = [], ed = f => v => this.api.commit(() => { f(v); cleanup(P); });
    const o = s.objects.find(q => q.id === id);
    if (o && !((o.rotZ || 0) % 90)) { const b = aabb({ ...o, shape: 'box' }), c = [o.pos[0], o.pos[1]]; for (const [i, r] of [[0, -1], [0, 1], [1, -1], [1, 1]]) { const u = [0, 0]; u[i] = r; const h = this.ray(c, u); if (!h) continue; const e = Math.abs((r > 0 ? b.max : b.min)[i] - c[i]), v = h.d - e; if (v < 0.005) continue; const A = [...c], B = [...c]; A[i] = c[i] + r * e; B[i] = c[i] + r * h.d; out.push({ a: A, b: B, v, set: ed(x => { o.pos[i] += r * (v - x); }) }); } return out; }
    const d = P.openings.find(q => q.id === id);
    if (d) { const w = P.walls.find(q => q.id === d.wall), g = geo(P, w), [e0, e1] = clearEnds(P, w), sd = this.A.side[w.id], k = (w.t / 2 + this.tol(20)) * (sd && sd.out === 'y+' ? -1 : 1), at = u => { const q = g.at(u); return [q[0] + g.nx * k, q[1] + g.ny * k]; }, l = d.s - d.w / 2 - e0, r = g.L - e1 - d.s - d.w / 2; out.push({ a: at(e0), b: at(d.s - d.w / 2), v: l, set: ed(x => { d.s = e0 + x + d.w / 2; }) }, { a: at(d.s - d.w / 2), b: at(d.s + d.w / 2), v: d.w, set: ed(x => { d.w = Math.max(0.1, x); }) }, { a: at(d.s + d.w / 2), b: at(g.L - e1), v: r, set: ed(x => { d.s = g.L - e1 - x - d.w / 2; }) }); return out; }
    const w = P.walls.find(q => q.id === id);
    if (w) { const g = geo(P, w), m = g.at(g.L * 0.5), k = w.t / 2 + this.tol(20), sd = this.A.side[w.id], q = sd && sd.out === 'y-' ? -1 : 1, [e0, e1] = clearEnds(P, w), at = u => { const z = g.at(u); return [z[0] - g.nx * k * q, z[1] - g.ny * k * q]; };
      out.push({ a: at(e0), b: at(g.L - e1), v: g.L - e0 - e1, set: ed(x => setLength(P, w, Math.max(0.1, x + e0 + e1))) });
      for (const r of [1, -1]) { if (sd && sd[r > 0 ? 'y+' : 'y-'] < 0) continue; const h = this.ray([m[0] + g.nx * r * (w.t / 2 + 0.01), m[1] + g.ny * r * (w.t / 2 + 0.01)], [g.nx * r, g.ny * r], new Set([w.id])); if (!h) continue; const v = h.d + 0.01, A = [m[0] + g.nx * r * w.t / 2, m[1] + g.ny * r * w.t / 2]; out.push({ a: A, b: [A[0] + g.nx * r * v, A[1] + g.ny * r * v], v, set: ed(x => { const f = (v - x) * r; moveNodes(P, lineNodes(P, w), g.nx * f, g.ny * f); }) }); } return out; }
    const r = this.A.rooms.find(q => q.id === id);
    if (r) for (const i of [0, 1]) { const u = [0, 0]; u[i] = 1; const a = this.ray(r.c, u), b = this.ray(r.c, u.map(v => -v)); if (!a || !b) continue; const A = [...r.c], B = [...r.c], o2 = this.tol(34); A[1 - i] -= o2; B[1 - i] -= o2; A[i] -= b.d; B[i] += a.d; const raw = x => { const v = x - a.d - b.d; moveNodes(P, lineNodes(P, a.w), u[0] * v, u[1] * v); cleanup(P); }; out.push({ a: A, b: B, v: a.d + b.d, raw, set: ed(raw) }); }
    return out;
  }
  dimLine(d) { const P = this.P, A = refPoint(P, d.r[0]), B = refPoint(P, d.r[1]), L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, n = [-(B[1] - A[1]) / L, (B[0] - A[0]) / L]; return [[A[0] + n[0] * d.off, A[1] + n[1] * d.off], [B[0] + n[0] * d.off, B[1] + n[1] * d.off], A, B, L]; }

  // ------------------------------------------------------------- drawing
  path(p, close = true) { const g = this.g; g.beginPath(); p.forEach((q, i) => i ? g.lineTo(this.X(q[0]), this.Y(q[1])) : g.moveTo(this.X(q[0]), this.Y(q[1]))); if (close) g.closePath(); }
  text(t, x, y, o = {}) { const g = this.g; g.font = `${o.w || 500} ${o.s || 12}px "Avenir Next","Segoe UI",Roboto,system-ui,sans-serif`; g.textAlign = o.a || 'center'; g.textBaseline = 'middle'; if (o.halo !== false) { g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineJoin = 'round'; g.strokeText(t, x, y); } g.fillStyle = o.c || INK; g.fillText(t, x, y); }
  dim(a, b, v, o = {}) { // dimension line with ticks; registers its label when it can be edited
    const g = this.g, x0 = this.X(a[0]), y0 = this.Y(a[1]), x1 = this.X(b[0]), y1 = this.Y(b[1]), L = Math.hypot(x1 - x0, y1 - y0); if (L < 8 && !o.set) return; const ux = (x1 - x0) / (L || 1), uy = (y1 - y0) / (L || 1), c = o.c || DIM;
    g.strokeStyle = c; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); for (const [x, y] of [[x0, y0], [x1, y1]]) { g.moveTo(x - (ux - uy) * 4, y - (uy + ux) * 4); g.lineTo(x + (ux - uy) * 4, y + (uy + ux) * 4); } g.stroke();
    const t = fL(v); g.font = '600 12px "Avenir Next","Segoe UI",Roboto,system-ui,sans-serif'; const w = g.measureText(t).width + 10; let mx = (x0 + x1) / 2, my = (y0 + y1) / 2; if (!o.set && L < w * 0.8) return;
    if (!o.set) { this.text(t, mx, my, { w: 600, c }); return; }
    // Editable value: pushed sideways when it would cover a neighbour
    const hit = () => this.labels.some(q => Math.abs(q.x - mx) < (q.w + w) / 2 + 2 && Math.abs(q.y - my) < 22); for (let i = 0; i < 4 && hit(); i++) { mx += uy * (Math.abs(uy) > 0.5 ? w * 0.6 : 24); my -= ux * 24; }
    g.fillStyle = '#fff'; g.strokeStyle = SEL; g.lineWidth = 1.2; g.beginPath(); g.roundRect(mx - w / 2, my - 10, w, 20, 4); g.fill(); g.stroke(); this.text(t, mx, my + 0.5, { w: 600, c: SEL, halo: false }); this.labels.push({ x: mx, y: my, w, v, set: o.set });
  }
  draw() {
    if (!this.active || !this.w) return; const g = this.g, P = this.P, A = this.A, s = this.api.scene(), sel = this.api.sel(); g.setTransform(this.d, 0, 0, this.d, 0, 0); g.fillStyle = '#fbfcfd'; g.fillRect(0, 0, this.w, this.h); this.labels = [];
    const grid = (st, c) => { if (st * this.k < 7) return; g.strokeStyle = c; g.lineWidth = 1; g.beginPath(); for (let x = Math.floor(-this.ox / this.k / st) * st; this.X(x) < this.w; x += st) { const u = Math.round(this.X(x)) + 0.5; g.moveTo(u, 0); g.lineTo(u, this.h); } for (let y = Math.floor((this.oy - this.h) / this.k / st) * st; this.Y(y) > 0; y += st) { const u = Math.round(this.Y(y)) + 0.5; g.moveTo(0, u); g.lineTo(this.w, u); } g.stroke(); }; const gu = U.len === 'ft' ? 0.3048 : 1; grid(gu / (gu < 1 ? 4 : 10), '#f2f5f7'); grid(gu / 2, '#ebf0f3'); grid(gu, '#dde5ea'); if (gu < 1) grid(gu * 10, '#c9d5dc');
    if (s.domain.mode === 'box') { g.strokeStyle = '#7d8e9b'; g.lineWidth = 1.5; g.setLineDash([7, 5]); g.strokeRect(this.X(0), this.Y(s.domain.size[1]), s.domain.size[0] * this.k, s.domain.size[1] * this.k); g.setLineDash([]); }
    for (const r of A.rooms) { const q = P.rooms.find(x => x.id === r.id); this.path(r.clear); g.fillStyle = sel.includes(r.id) ? '#fdeee6' : q && q.floor && q.floor.type ? '#fff4ea' : '#ffffff'; g.fill(); }
    this.ghost(); const under = this.api.objects().filter(o => !inherited(s, o, 'hidden')); for (const o of under) if (o.kind !== 'probe') this.object(o, sel.includes(o.id));
    const W = P.walls.filter(w => !inherited(s, w, 'hidden')).sort((a, b) => A.ext.has(a.id) - A.ext.has(b.id)), quad = (b, e = 0) => { const t = b.rotZ * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), a = b.size[0] / 2 + e, h = b.size[1] / 2 + e; return [[-a, -h], [a, -h], [a, h], [-a, h]].map(([x, y]) => [b.pos[0] + x * C - y * S, b.pos[1] + x * S + y * C]); };
    for (const w of W) { this.path(quad(wallBox(P, w))); g.fillStyle = A.ext.has(w.id) || !A.outlines.length ? INK : '#6c7f8c'; g.globalAlpha = inherited(s, w, 'disabled') ? 0.25 : 1; g.fill(); g.globalAlpha = 1; }
    for (const w of W) { const f = geo(P, w); for (const k of ['y+', 'y-']) if (w.faces && w.faces[k]) { const r = k === 'y+' ? 1 : -1, o = w.t / 2 * r, a = f.at(0), b = f.at(f.L); g.strokeStyle = this.api.condColor(w.faces[k]); g.lineWidth = 4; g.beginPath(); g.moveTo(this.X(a[0] + f.nx * o), this.Y(a[1] + f.ny * o)); g.lineTo(this.X(b[0] + f.nx * o), this.Y(b[1] + f.ny * o)); g.stroke(); } }
    for (const w of W) if (sel.includes(w.id) || (this.hov && this.hov.id === w.id)) { this.path(quad(wallBox(P, w))); if (sel.includes(w.id)) { g.fillStyle = SEL; g.fill(); } else { g.strokeStyle = SEL; g.lineWidth = 2; g.stroke(); } }
    for (const o of P.openings) { const w = P.walls.find(q => q.id === o.wall); if (w && !inherited(s, w, 'hidden')) this.opening(o, w, geo(P, w), sel.includes(o.id), this.hov && this.hov.id === o.id); }
    for (const o of under) if (o.kind === 'probe') { const x = this.X(o.pos[0]), y = this.Y(o.pos[1]); g.fillStyle = sel.includes(o.id) ? SEL : INK; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); if (this.k > 46) this.text(o.name, x + 9, y, { a: 'left', s: 11 }); }
    for (const r of A.rooms) { if (r.area * this.k * this.k < 2600) continue; const x = this.X(r.c[0]), y = this.Y(r.c[1]); this.text(r.name, x, y - 8, { w: 650, s: 14 }); this.text(show('area', r.area), x, y + 9, { c: DIM }); }
    if (this.showDims) { for (const o of A.outlines) this.outlineDims(o); }
    for (const d of P.dims) { const [a, b, p, q, L] = this.dimLine(d), on = sel.includes(d.id); g.strokeStyle = on ? SEL : '#9fb0bb'; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(this.X(p[0]), this.Y(p[1])); g.lineTo(this.X(a[0]), this.Y(a[1])); g.moveTo(this.X(q[0]), this.Y(q[1])); g.lineTo(this.X(b[0]), this.Y(b[1])); g.stroke(); g.setLineDash([]); const both = d.r[0].n && d.r[1].n; this.dim(a, b, L, { c: on ? SEL : INK, set: on && both ? v => this.api.commit(() => { const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L]; moveNodes(P, sideNodes(P, d.r[1].n, ...u, d.r[0].n), u[0] * (v - L), u[1] * (v - L)); cleanup(P); }) : null }); }
    if (this.tool === 'select' && sel.length === 1) { if (!this.drag || !this.drag.pan) for (const q of this.dimsFor(sel[0])) this.dim(q.a, q.b, q.v, { c: SEL, set: q.set }); for (const h of this.handles(sel[0])) { g.fillStyle = '#fff'; g.strokeStyle = SEL; g.lineWidth = 2; g.beginPath(); h.h === 'rot' || h.h === 'node' ? g.arc(this.X(h.p[0]), this.Y(h.p[1]), 5.5, 0, 7) : g.rect(this.X(h.p[0]) - 4.5, this.Y(h.p[1]) - 4.5, 9, 9); g.fill(); g.stroke(); } }
    this.preview(quad);
    for (const [a, b] of this.guides) { g.strokeStyle = GUIDE; g.lineWidth = 1; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(this.X(a[0]), this.Y(a[1])); g.lineTo(this.X(b[0]), this.Y(b[1])); g.stroke(); g.setLineDash([]); }
    if (!P.walls.length && this.api.under()) { this.text('Draw this level over the one below, shown in grey.', this.w / 2, 80, { s: 14, w: 600 }); } else if (!P.walls.length && !s.objects.length && s.domain.mode === 'house') { this.text('Start with the Room tool: click two opposite corners.', this.w / 2, this.h / 2 - 12, { s: 15, w: 600 }); this.text('Or pick a house template in the Project menu.', this.w / 2, this.h / 2 + 12, { c: DIM }); }
  }
  // Level below in light grey, and the openings its stairs cut in this floor
  ghost() {
    const u = this.api.under(), s = this.api.scene(), g = this.g; if (!u) return; const quad = (b, e = 0) => { const t = (b.rotZ || 0) * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), a = b.size[0] / 2 + e, h = b.size[1] / 2 + e; return [[-a, -h], [a, -h], [a, h], [-a, h]].map(([x, y]) => [b.pos[0] + x * C - y * S, b.pos[1] + x * S + y * C]); };
    g.fillStyle = 'rgba(60,84,102,.15)'; for (const w of u.plan.walls) { this.path(quad(wallBox(u.plan, w))); g.fill(); }
    for (const o of s.objects) if (o.kind === 'stairs' && o.link && o.level === u.id && !inherited(s, o, 'disabled')) { const q = quad(o); this.path(q); g.fillStyle = '#eaf0f4'; g.fill(); g.strokeStyle = '#8a6a44'; g.lineWidth = 1.5; g.setLineDash([6, 4]); g.stroke(); g.beginPath(); g.moveTo(this.X(q[0][0]), this.Y(q[0][1])); g.lineTo(this.X(q[2][0]), this.Y(q[2][1])); g.moveTo(this.X(q[1][0]), this.Y(q[1][1])); g.lineTo(this.X(q[3][0]), this.Y(q[3][1])); g.stroke(); g.setLineDash([]); if (this.k > 30) this.text(o.detail === 'hole' ? 'Floor opening' : `Stairs from ${u.name}`, this.X(Math.min(...q.map(v => v[0]))) + 5, this.Y(Math.max(...q.map(v => v[1]))) + 10, { s: 11, c: '#6d5233', a: 'left' }); }
  }
  outlineDims(o) { // outside lengths, straight runs merged
    const done = new Set(), n = o.length, dir = i => { const a = o[i], b = o[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; }; let s = 0; for (let i = 0; i < n; i++) { const a = dir((i - 1 + n) % n), b = dir(i); if (Math.abs(a[0] * b[1] - a[1] * b[0]) > 0.01) { s = i; break; } }
    for (let i = 0; i < n;) { const a = o[(s + i) % n], u = dir((s + i) % n); let j = i + 1; while (j < n) { const v = dir((s + j) % n); if (Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.01) break; j++; } const b = o[(s + j) % n], k = this.tol(24), q = [-u[1] * k, u[0] * k], len = Math.hypot(b[0] - a[0], b[1] - a[1]), key = `${Math.abs(u[0]).toFixed(2)} ${len.toFixed(3)}`; if (!done.has(key)) this.dim([a[0] + q[0], a[1] + q[1]], [b[0] + q[0], b[1] + q[1]], len); done.add(key); i = j; } // equal opposite sides are shown once
  }
  opening(o, w, f, on, hov) {
    const g = this.g, P = (u, v) => { const q = f.at(o.s + u); return [q[0] + f.nx * v, q[1] + f.ny * v]; }, a = o.w / 2, t = w.t / 2, L = (p, q) => { g.beginPath(); g.moveTo(this.X(p[0]), this.Y(p[1])); g.lineTo(this.X(q[0]), this.Y(q[1])); g.stroke(); }, c = on ? SEL : hov ? SEL : INK;
    this.path([P(-a, -t - 0.005), P(a, -t - 0.005), P(a, t + 0.005), P(-a, t + 0.005)]); g.fillStyle = o.type === 'window' ? '#d8ecf6' : '#fff'; g.fill(); g.strokeStyle = c; g.lineWidth = on ? 2 : 1.2; g.stroke();
    if (o.type === 'opening' && this.A.ext.has(w.id) && !on) { g.strokeStyle = '#c22525'; g.lineWidth = 2.5; this.path([P(-a, -t), P(a, -t), P(a, t), P(-a, t)]); g.stroke(); const q = P(0, t + this.tol(14)); this.text('open to outdoors', this.X(q[0]), this.Y(q[1]), { c: '#c22525', w: 650, s: 11 }); }
    if (o.type === 'window') { L(P(-a, 0), P(a, 0)); if (o.open) { g.strokeStyle = '#257de0'; g.lineWidth = 2; L(P(-a, 0), P(-a + o.w * 0.3, t + o.w * 0.35)); L(P(a, 0), P(a - o.w * 0.3, t + o.w * 0.35)); } }
    else if (o.type === 'door') { const h = o.flip & 1 ? 1 : -1, v = o.flip & 2 ? -1 : 1, H = P(h * a, v * t), E = P(h * a, v * (t + o.w)); g.lineWidth = 2; g.strokeStyle = o.open ? '#257de0' : c; L(H, E); const a0 = Math.atan2(this.Y(E[1]) - this.Y(H[1]), this.X(E[0]) - this.X(H[0])), F = P(-h * a, v * t), a1 = Math.atan2(this.Y(F[1]) - this.Y(H[1]), this.X(F[0]) - this.X(H[0])); let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; g.lineWidth = 1; g.globalAlpha = 0.6; g.beginPath(); g.arc(this.X(H[0]), this.Y(H[1]), o.w * this.k, a0, a1, da < 0); g.stroke(); g.globalAlpha = 1; }
  }
  object(o, on) {
    const g = this.g, s = this.api.scene(), x = this.X(o.pos[0]), y = this.Y(o.pos[1]), w = o.size[0] * this.k, h = o.size[1] * this.k, solid = o.kind === 'solid', c = solid ? (o.thermal !== 'free' ? '#c94a2b' : '#71838f') : KC[o.kind]; g.save(); g.translate(x, y); g.rotate(-(o.rotZ || 0) * Math.PI / 180); if (inherited(s, o, 'disabled')) g.globalAlpha = 0.3;
    g.beginPath(); o.shape === 'sphere' || (o.shape === 'cyl' && (o.axis || 'z') === 'z') ? g.ellipse(0, 0, w / 2, h / 2, 0, 0, 7) : g.rect(-w / 2, -h / 2, w, h); g.fillStyle = solid ? (o.thermal !== 'free' ? '#f6cfc2' : MATERIALS[o.material]?.color || '#ccc') : c; if (!solid) g.globalAlpha *= o.kind === 'refine' ? 0.06 : 0.2; else g.globalAlpha *= 0.75; g.fill(); g.globalAlpha = inherited(s, o, 'disabled') ? 0.3 : 1;
    g.strokeStyle = on || (this.hov && this.hov.id === o.id) ? SEL : c; g.lineWidth = on ? 2.5 : 1.3; if (o.kind === 'refine') g.setLineDash([6, 4]); g.stroke(); g.setLineDash([]);
    if (o.kind === 'stairs' && o.detail === 'hole') { g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(w / 2, h / 2); g.moveTo(w / 2, -h / 2); g.lineTo(-w / 2, h / 2); g.stroke(); }
    else if (o.kind === 'stairs') { const n = o.steps || 10; g.lineWidth = 1; g.beginPath(); for (let i = 1; i < n; i++) { const u = -w / 2 + w * i / n; g.moveTo(u, -h / 2); g.lineTo(u, h / 2); } g.moveTo(-w / 2 + 6, 0); g.lineTo(w / 2 - 6, 0); g.lineTo(w / 2 - 13, -5); g.moveTo(w / 2 - 6, 0); g.lineTo(w / 2 - 13, 5); g.stroke(); }
    if (o.kind === 'fan') { const a = -(+o.az || 0) * Math.PI / 180, L = Math.max(18, Math.min(60, this.k * 0.5)) * Math.max(0.25, Math.cos((+o.el || 0) * Math.PI / 180)); g.lineWidth = 2; g.strokeStyle = on ? SEL : c; g.rotate(a); g.beginPath(); g.moveTo(0, 0); g.lineTo(L, 0); g.lineTo(L - 6, -4); g.moveTo(L, 0); g.lineTo(L - 6, 4); g.stroke(); }
    g.restore(); if ((this.k > 46 && Math.max(w, h) > 46) || on) this.text(o.name, x, y + (o.kind === 'fan' || Math.min(w, h) < 16 ? Math.min(h, w) / 2 + 11 : 0), { s: 11, c: on ? SEL : '#33444f' });
  }
  preview(quad) {
    const g = this.g, t = this.tool, c = this.cur, P = this.P; if (t === 'select') return; g.globalAlpha = 1;
    const dot = p => { g.fillStyle = SEL; g.beginPath(); g.arc(this.X(p[0]), this.Y(p[1]), 5, 0, 7); g.fill(); };
    const ghost = (a, b, th) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.01) return; this.path(quad({ pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], size: [L + th, th], rotZ: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI })); g.fillStyle = 'rgba(217,72,15,.4)'; g.fill(); };
    if (t === 'wall' && c) { if (this.pts.length) { const a = this.pts[this.pts.length - 1]; ghost(a, c, this.wallType === 'partition' ? P.partition.t : P.wall.t); dot(a); const L = Math.hypot(c[0] - a[0], c[1] - a[1]); this.text(fL(L), this.X((a[0] + c[0]) / 2), this.Y((a[1] + c[1]) / 2) - 20, { c: SEL, w: 700, s: 14 }); } dot(c); }
    if (t === 'room' && c) { if (this.pts.length) { const a = this.pts[0], th = P.wall.t, q = [[a[0], a[1]], [c[0], a[1]], [c[0], c[1]], [a[0], c[1]]]; q.forEach((p, i) => ghost(p, q[(i + 1) % 4], th)); const w = Math.abs(c[0] - a[0]) - th, h = Math.abs(c[1] - a[1]) - th; if (w > 0 && h > 0) { this.text(`${fL(w)} × ${fL(h)} inside`, this.X((a[0] + c[0]) / 2), this.Y((a[1] + c[1]) / 2) - 9, { c: SEL, w: 700, s: 14 }); this.text(show('area', w * h), this.X((a[0] + c[0]) / 2), this.Y((a[1] + c[1]) / 2) + 10, { c: SEL }); } } dot(c); }
    if ((t === 'door' || t === 'window' || t === 'opening') && c && c.w) { const z = this.api.openingSize(t), o = { type: t, s: c.s, w: z.w, flip: 0 }, [e0, e1] = clearEnds(P, c.w); this.opening(o, c.w, c.g, true); const k = c.w.t / 2 + this.tol(20), at = u => { const q = c.g.at(u); return [q[0] + c.g.nx * k, q[1] + c.g.ny * k]; }; this.dim(at(e0), at(c.s - z.w / 2), c.s - z.w / 2 - e0, { c: SEL }); this.dim(at(c.s + z.w / 2), at(c.g.L - e1), c.g.L - e1 - c.s - z.w / 2, { c: SEL }); }
    if (t === 'place' && c) { const it = this.item; this.object({ ...(it.x || {}), id: '?', kind: it.k, shape: (it.x && it.x.shape) || 'box', thermal: (it.x && it.x.thermal) || 'free', name: it.n, size: it.s, pos: [c.x, c.y, 0], rotZ: c.rot, az: (it.x && it.x.az) ?? 90, steps: 14 }, true); if (it.k === 'probe') dot([c.x, c.y]); }
    if (t === 'dim' && c) { const p = this.pts.map(r => refPoint(P, r)); if (p.length === 2) { const L = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) || 1, n = [-(p[1][1] - p[0][1]) / L, (p[1][0] - p[0][0]) / L], off = (c[0] - p[0][0]) * n[0] + (c[1] - p[0][1]) * n[1]; this.dim([p[0][0] + n[0] * off, p[0][1] + n[1] * off], [p[1][0] + n[0] * off, p[1][1] + n[1] * off], L, { c: SEL }); } else { if (p.length) { g.strokeStyle = SEL; g.beginPath(); g.moveTo(this.X(p[0][0]), this.Y(p[0][1])); g.lineTo(this.X(c[0]), this.Y(c[1])); g.stroke(); } dot(c); } p.forEach(dot); }
  }
}
