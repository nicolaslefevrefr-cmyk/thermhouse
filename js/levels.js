// Storeys. A project holds a list of levels, each with its own floor plan and the altitude of its finished floor.
// scene.plan is a shortcut to the plan of the active level; it is not stored in files.
import { newId, emptyPlan, cleanup, analyse, syncRooms, nextName } from './plan.js';

const r4 = v => Math.round(v * 1e4) / 1e4;
export const activeLevel = s => s.levels.find(l => l.id === s.level) || s.levels[0];
export const levelOf = (s, o) => s.levels.find(l => l.id === o.level) || s.levels[0];
export const above = (s, l) => s.levels[s.levels.indexOf(l) + 1] || null;
export const below = (s, l) => s.levels[s.levels.indexOf(l) - 1] || null;
export const slabOf = l => l && l.plan.slab.on ? l.plan.slab.t : 0;

// Upgrade single-storey projects and restore the shortcut after JSON.parse
export function hydrate(s) {
  const d = Object.getOwnPropertyDescriptor(s, 'plan'), p = d && 'value' in d ? d.value : null;
  if (!s.levels || !s.levels.length) s.levels = [{ id: newId('l'), name: 'Ground floor', z: 0, plan: p || emptyPlan() }]; else if (p) s.levels[0].plan = p;
  if (d) delete s.plan; Object.defineProperty(s, 'plan', { configurable: true, enumerable: false, get() { return activeLevel(this).plan; } });
  if (!s.levels.some(l => l.id === s.level)) s.level = s.levels[0].id; return syncLevels(s);
}
// Altitudes drive everything: rooms end under the slab of the next level, and connecting stairs fit in between
export function syncLevels(s) {
  s.levels.sort((a, b) => a.z - b.z);
  s.levels.forEach((l, i) => { const n = s.levels[i + 1]; if (n) l.plan.height = Math.max(0.5, r4(n.z - slabOf(n) - l.z)); });
  for (const o of s.objects) { if (!s.levels.some(l => l.id === o.level)) o.level = s.levels[0].id; if (o.kind === 'stairs' && o.link) { const l = levelOf(s, o), n = above(s, l); if (n) { o.size[2] = r4(n.z - l.z); o.pos[2] = o.size[2] / 2; } } }
  return s;
}
// Change an altitude; the levels above follow so that their own heights are kept
export function setAltitude(s, l, z) { const b = below(s, l), min = b ? b.z + slabOf(l) + 0.5 : -Infinity, d = Math.max(min, z) - l.z; for (const q of s.levels) if (q.z >= l.z && q !== l) q.z = r4(q.z + d); l.z = r4(l.z + d); syncLevels(s); }
export function setHeight(s, l, h) { const n = above(s, l); if (n) { setAltitude(s, n, l.z + h + slabOf(n)); } else l.plan.height = h; syncLevels(s); }
export function setSlab(s, l, t) { const b = below(s, l), h = b && b.plan.height; l.plan.slab.t = t; if (b) setHeight(s, b, h); syncLevels(s); } // the room below keeps its height

// Copy a plan with fresh ids. mode: 'all', 'walls' (exterior walls and their windows) or 'empty'
export function copyPlan(P, mode) {
  const Q = JSON.parse(JSON.stringify(P)), A = analyse(P), map = new Map(), id = (o, p) => { const n = newId(p); map.set(o.id, n); o.id = n; };
  if (mode === 'empty') { Q.nodes = []; Q.walls = []; Q.openings = []; }
  if (mode === 'walls') { const ext = new Set(P.walls.filter(w => A.ext.has(w.id)).map(w => w.id)); Q.walls = Q.walls.filter(w => ext.has(w.id)); Q.openings = Q.openings.filter(o => ext.has(o.wall) && o.type === 'window'); }
  Q.rooms = []; Q.dims = []; Q.nodes.forEach(o => { id(o, 'n'); delete o.keep; }); Q.walls.forEach(o => { id(o, 'w'); o.a = map.get(o.a); o.b = map.get(o.b); o.group = null; }); Q.openings.forEach(o => { id(o, 'd'); o.wall = map.get(o.wall); if (o.sill < 0.3 && o.type === 'window') { o.h = Math.min(o.h, 1.2); o.sill = 0.9; } });
  cleanup(Q); syncRooms(Q, analyse(Q)); return Q;
}
export function addLevel(s, up, mode = 'walls') {
  const ref = up ? s.levels[s.levels.length - 1] : s.levels[0], plan = copyPlan(ref.plan, mode), l = { id: newId('l'), name: '', z: 0, plan };
  if (up) { plan.height = 2.5; plan.slab = { on: true, t: 0.25, material: 'floor', faces: {} }; plan.roof = { ...JSON.parse(JSON.stringify(ref.plan.roof)), faces: {} }; l.z = r4(ref.z + ref.plan.height + 0.25); const n = s.levels.filter(q => q.z > 0.5).length; l.name = ['First floor', 'Second floor', 'Third floor'][n] || nextName(s.levels, 'Level'); }
  else { l.z = r4(ref.z - slabOf(ref) - 2.3); l.name = s.levels.some(q => q.z < -0.5) ? nextName(s.levels, 'Basement') : 'Basement'; plan.slab = { ...plan.slab, on: true, faces: {} }; plan.openings = []; ref.plan.slab = { on: true, t: ref.plan.slab.t, material: 'floor', faces: {} }; }
  s.levels.push(l); s.level = l.id; syncLevels(s); return l;
}
export function removeLevel(s, l) {
  if (s.levels.length < 2) return false; const i = s.levels.indexOf(l), n = s.levels[i + 1]; s.levels.splice(i, 1); s.objects = s.objects.filter(o => o.level !== l.id);
  if (n && i > 0) { const b = s.levels[i - 1], d = n.z - l.z; for (const q of s.levels) if (q.z >= n.z) q.z = r4(q.z - d); void b; } s.level = (s.levels[i] || s.levels[i - 1]).id; syncLevels(s); return true;
}

// A minus B for lists of simple polygons, as convex pieces (trapezoids between horizontal lines)
export function polyDiff(A, B) {
  if (!B.length) return A; const edges = L => L.flatMap(p => p.map((a, i) => [a, p[(i + 1) % p.length]])), ea = edges(A), eb = edges(B), Y = [...ea, ...eb].map(e => e[0][1]);
  for (const [a, b] of ea) for (const [c, d] of eb) { const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], D = rx * sy - ry * sx; if (Math.abs(D) < 1e-12) continue; const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / D, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / D; if (t > 0 && t < 1 && u > 0 && u < 1) Y.push(a[1] + t * ry); }
  Y.sort((a, b) => a - b); const ys = Y.filter((y, i) => !i || y - Y[i - 1] > 1e-7), X = (e, y) => e[0][0] + (e[1][0] - e[0][0]) * (y - e[0][1]) / (e[1][1] - e[0][1]), out = [];
  for (let i = 0; i + 1 < ys.length; i++) {
    const y0 = ys[i], y1 = ys[i + 1], m = (y0 + y1) / 2, spans = E => { const c = E.filter(([a, b]) => (a[1] > m) !== (b[1] > m)).sort((a, b) => X(a, m) - X(b, m)), r = []; for (let q = 0; q + 1 < c.length; q += 2) r.push([c[q], c[q + 1]]); return r; };
    let S = spans(ea); for (const [p, q] of spans(eb)) S = S.flatMap(([a, b]) => { const x0 = X(a, m), x1 = X(b, m), u = X(p, m), v = X(q, m); if (v <= x0 || u >= x1) return [[a, b]]; return [...(u > x0 ? [[a, p]] : []), ...(v < x1 ? [[q, b]] : [])]; });
    for (const [a, b] of S) { if (X(b, m) - X(a, m) < 1e-3) continue; const q = [[X(a, y0), y0], [X(b, y0), y0], [X(b, y1), y1], [X(a, y1), y1]], same = (u, v) => Math.abs(u - v) < 1e-7, prev = out.find(o => same(o[2][1], y0) && same(o[3][0], q[0][0]) && same(o[2][0], q[1][0]) && same(o[0][0], o[3][0]) && same(o[1][0], o[2][0]) && same(q[0][0], q[3][0]) && same(q[1][0], q[2][0])); if (prev) { prev[2] = q[2]; prev[3] = q[3]; } else out.push(q); }
  }
  return out;
}
