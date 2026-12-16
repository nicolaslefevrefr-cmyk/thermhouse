// Parametric floor plan: a planar graph of nodes and walls carrying doors and windows.
// Rooms are the closed loops of the graph. All lengths in metres, y upwards, wall axes at mid-thickness.
import { inPoly } from './mesher.js';
import { fine } from './units.js';

let uid = 1;
export const newId = (p = 'o') => p + (uid++).toString(36) + Math.random().toString(36).slice(2, 6);
const EPS = 0.01, R = v => Math.round(v * 1e5) / 1e5, clone = o => JSON.parse(JSON.stringify(o));

export const emptyPlan = () => ({ height: 2.5, wall: { t: 0.2, material: 'framewall' }, partition: { t: 0.1, material: 'plaster' }, nodes: [], walls: [], openings: [], rooms: [], dims: [],
  slab: { on: true, t: 0.2, material: 'slab', faces: {} }, roof: { on: true, t: 0.25, material: 'roof', faces: {} } });

export const nodeOf = (P, id) => P.nodes.find(n => n.id === id);
// Axis of a wall: end points, length, unit direction u and left normal n
export function geo(P, w) {
  const a = nodeOf(P, w.a), b = nodeOf(P, w.b), dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1e-9, ux = dx / L, uy = dy / L;
  return { a, b, L, ux, uy, nx: -uy, ny: ux, ang: Math.atan2(dy, dx), at: s => [a.x + ux * s, a.y + uy * s] };
}
// Projection of a point on a wall axis: position s along the wall and signed distance d to the left
export function project(P, w, x, y) { const g = geo(P, w), dx = x - g.a.x, dy = y - g.a.y; return { s: dx * g.ux + dy * g.uy, d: dx * g.nx + dy * g.ny, g }; }
export const nextName = (list, base) => { let m = 0; for (const o of list) { const q = new RegExp('^' + base + ' (\\d+)$').exec(o.name); if (q) m = Math.max(m, +q[1]); } return `${base} ${m + 1}`; };

function splitAt(P, w, n) { // split wall w at node n, which lies on its axis
  const { s, g } = project(P, w, n.x, n.y); if (s < EPS || s > g.L - EPS) return null;
  const v = { ...clone(w), id: newId('w'), name: nextName(P.walls, 'Wall'), a: n.id }; w.b = n.id; P.walls.push(v);
  for (const o of P.openings) if (o.wall === w.id && o.s > s) { o.wall = v.id; o.s = R(o.s - s); }
  return v;
}
export function addNode(P, x, y) {
  for (const n of P.nodes) if (Math.hypot(n.x - x, n.y - y) < EPS) return n;
  const n = { id: newId('n'), x: R(x), y: R(y) }; P.nodes.push(n);
  for (const w of [...P.walls]) { const { s, d, g } = project(P, w, x, y); if (Math.abs(d) < EPS && s > EPS && s < g.L - EPS) splitAt(P, w, n); }
  return n;
}
export const splitWall = (P, w, s) => { const g = geo(P, w), [x, y] = g.at(s), n = { id: newId('n'), x: R(x), y: R(y), keep: true }; P.nodes.push(n); return splitAt(P, w, n); };
const joined = (P, a, b) => P.walls.find(w => (w.a === a && w.b === b) || (w.a === b && w.b === a));
function cross(p, q, a, b) { // proper intersection of two segments
  const rx = q.x - p.x, ry = q.y - p.y, sx = b.x - a.x, sy = b.y - a.y, D = rx * sy - ry * sx; if (Math.abs(D) < 1e-9) return null;
  const t = ((a.x - p.x) * sy - (a.y - p.y) * sx) / D, u = ((a.x - p.x) * ry - (a.y - p.y) * rx) / D; return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6 ? [p.x + t * rx, p.y + t * ry] : null;
}
// Draw a wall between two points. Existing walls are split where they meet; overlapping parts are reused.
export function addWall(P, p, q, props = {}) {
  const a = addNode(P, ...p), b = addNode(P, ...q); if (a === b) return [];
  for (const w of [...P.walls]) { const x = cross(a, b, nodeOf(P, w.a), nodeOf(P, w.b)); if (x) addNode(P, ...x); }
  const L = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, on = [];
  for (const n of P.nodes) { const s = (n.x - a.x) * ux + (n.y - a.y) * uy, d = -(n.x - a.x) * uy + (n.y - a.y) * ux; if (Math.abs(d) < EPS && s > -EPS && s < L + EPS) on.push({ n, s }); }
  on.sort((i, j) => i.s - j.s); const out = [];
  for (let i = 0; i + 1 < on.length; i++) { const m = on[i].n.id, n = on[i + 1].n.id; if (joined(P, m, n)) continue; const w = { id: newId('w'), name: nextName(P.walls, 'Wall'), a: m, b: n, t: P.wall.t, h: null, material: P.wall.material, hMode: 'auto', hVal: 10, faces: {}, ...clone(props) }; P.walls.push(w); out.push(w.id); }
  return out;
}
// Rectangular room given by two opposite corners of the wall axes
export function addRoom(P, p, q, props) { const [x0, x1] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])], [y0, y1] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])], c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; return c.flatMap((v, i) => addWall(P, v, c[(i + 1) % 4], props)); }

// Repair the graph after an edit: merge nodes, split crossings, drop degenerate walls, rejoin useless splits
export function cleanup(P) {
  for (const n of [...P.nodes]) { if (!P.nodes.includes(n)) continue; for (const m of [...P.nodes]) if (m !== n && Math.hypot(m.x - n.x, m.y - n.y) < EPS) { for (const w of P.walls) { if (w.a === m.id) w.a = n.id; if (w.b === m.id) w.b = n.id; } for (const d of P.dims) for (const r of d.r) if (r.n === m.id) r.n = n.id; P.nodes = P.nodes.filter(k => k !== m); } }
  const dead = new Set(); P.walls.forEach((w, i) => { if (w.a === w.b) dead.add(w.id); else for (let j = 0; j < i; j++) { const v = P.walls[j]; if (!dead.has(v.id) && ((v.a === w.a && v.b === w.b) || (v.a === w.b && v.b === w.a))) { const L = geo(P, v).L; for (const o of P.openings) if (o.wall === w.id) { o.wall = v.id; if (v.a !== w.a) o.s = L - o.s; } dead.add(w.id); } } });
  P.walls = P.walls.filter(w => !dead.has(w.id));
  for (const n of [...P.nodes]) for (const w of [...P.walls]) { if (w.a === n.id || w.b === n.id) continue; const { s, d, g } = project(P, w, n.x, n.y); if (Math.abs(d) < EPS && s > EPS && s < g.L - EPS) splitAt(P, w, n); }
  for (let i = 0; i < P.walls.length; i++) for (let j = 0; j < i; j++) { const v = P.walls[i], w = P.walls[j], x = cross(nodeOf(P, v.a), nodeOf(P, v.b), nodeOf(P, w.a), nodeOf(P, w.b)); if (x) addNode(P, ...x); }
  for (const n of [...P.nodes]) { // rejoin collinear identical walls
    if (n.keep) continue; const W = P.walls.filter(w => w.a === n.id || w.b === n.id); if (W.length !== 2) continue; const [v, w] = W, k = o => JSON.stringify([o.t, o.h, o.material, o.hMode, o.hVal, o.T0, o.group, o.hidden, o.disabled]), g = geo(P, v), f = geo(P, w);
    if (Math.abs(g.ux * f.uy - g.uy * f.ux) > 1e-4 || k(v) !== k(w)) continue; const flip = (v.b === n.id) !== (w.a === n.id) && (v.a === n.id) !== (w.b === n.id);
    const F = flip ? Object.fromEntries(Object.entries(w.faces || {}).map(([q, c]) => [{ 'y+': 'y-', 'y-': 'y+' }[q] || q, c])) : w.faces || {}; if (JSON.stringify(v.faces || {}) !== JSON.stringify(F)) continue;
    const pos = P.openings.filter(o => o.wall === v.id || o.wall === w.id).map(o => [o, geo(P, o.wall === v.id ? v : w).at(o.s)]), e1 = v.a === n.id ? v.b : v.a, e2 = w.a === n.id ? w.b : w.a; if (joined(P, e1, e2)) continue;
    if (v.a === n.id) v.a = e2; else v.b = e2; P.walls = P.walls.filter(q => q !== w); for (const [o, p] of pos) { o.wall = v.id; o.s = R(project(P, v, ...p).s); }
  }
  const used = new Set(P.walls.flatMap(w => [w.a, w.b])); P.nodes = P.nodes.filter(n => used.has(n.id)); P.openings = P.openings.filter(o => P.walls.some(w => w.id === o.wall)); P.openings.forEach(o => fit(P, o));
  P.dims = P.dims.filter(d => d.r.every(r => refPoint(P, r)));
}
// Keep an opening inside its wall
export function fit(P, o) { const w = P.walls.find(q => q.id === o.wall), L = geo(P, w).L, [e0, e1] = clearEnds(P, w), m = Math.max(0.1, L - e0 - e1); o.w = Math.min(o.w, m); o.s = R(Math.min(L - e1 - o.w / 2, Math.max(e0 + o.w / 2, o.s))); }
// Length lost at both ends of a wall because of the thickness of the neighbouring walls
export function clearEnds(P, w) { const g = geo(P, w); return [w.a, w.b].map(n => { let m = 0; for (const v of P.walls) if (v !== w && (v.a === n || v.b === n)) { const f = geo(P, v), s = Math.abs(g.ux * f.uy - g.uy * f.ux); if (s > 0.2) m = Math.max(m, v.t / 2 / s); } return Math.min(m, g.L * 0.45); }); }

// Move nodes; doors and windows stay where they are unless their whole wall moves
export function moveNodes(P, ids, dx, dy) {
  const keep = []; for (const o of P.openings) { const w = P.walls.find(q => q.id === o.wall); if (ids.has(w.a) !== ids.has(w.b)) keep.push([o, w, geo(P, w).at(o.s)]); }
  for (const n of P.nodes) if (ids.has(n.id)) { n.x = R(n.x + dx); n.y = R(n.y + dy); }
  for (const [o, w, p] of keep) { o.s = project(P, w, ...p).s; fit(P, o); }
}
const along = (g, f) => Math.abs(g.ux * f.uy - g.uy * f.ux) < 1e-3;
// Nodes of the straight line of walls containing w
export function lineNodes(P, w) { const g = geo(P, w), S = new Set([w.a, w.b]); for (let n = 0; n !== S.size;) { n = S.size; for (const v of P.walls) if ((S.has(v.a) || S.has(v.b)) && along(g, geo(P, v))) { S.add(v.a); S.add(v.b); } } return S; }
// Nodes dragged along when node n moves in direction (ux, uy): everything tied to it by walls not parallel to the move
export function sideNodes(P, n, ux, uy, stop) { const S = new Set([n]); for (let k = 0; k !== S.size;) { k = S.size; for (const v of P.walls) { if (!S.has(v.a) && !S.has(v.b)) continue; const f = geo(P, v); if (Math.abs(ux * f.uy - uy * f.ux) > 1e-3 && Math.abs(ux * f.ux + uy * f.uy) < 1e-3) { S.add(v.a); S.add(v.b); } } } return stop && S.has(stop) ? new Set([n]) : S; }
export function setLength(P, w, L, fixed = 'a') { const g = geo(P, w), s = fixed === 'a' ? 1 : -1, n = fixed === 'a' ? w.b : w.a, d = (L - g.L) * s; moveNodes(P, sideNodes(P, n, g.ux, g.uy, fixed === 'a' ? w.a : w.b), g.ux * d, g.uy * d); }

// ---------------------------------------------------------------- rooms and outline
const areaOf = p => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + (a[0] * b[1] - b[0] * a[1]) / 2; }, 0);
export function analyse(P) {
  const out = {}, side = {}; for (const n of P.nodes) out[n.id] = [];
  for (const w of P.walls) { const g = geo(P, w); out[w.a].push({ w, to: w.b, ang: g.ang, dir: 1 }); out[w.b].push({ w, to: w.a, ang: Math.atan2(-g.uy, -g.ux), dir: -1 }); side[w.id] = { 'y+': -1, 'y-': -1 }; }
  for (const k in out) out[k].sort((a, b) => a.ang - b.ang);
  const seen = new Set(), rooms = [], outlines = [];
  for (const s in out) for (const h0 of out[s]) {
    let key = h0.w.id + h0.dir; if (seen.has(key)) continue; let loop = [], from = s, h = h0;
    while (!seen.has(key)) { seen.add(key); loop.push({ n: from, w: h.w, dir: h.dir }); const v = h.to, L = out[v], i = L.findIndex(q => q.w === h.w && q.dir === -h.dir); from = v; h = L[(i - 1 + L.length) % L.length]; key = h.w.id + h.dir; }
    const all = loop; // remove dead-end walls from the contour
    for (let again = true; again && loop.length;) { again = false; for (let i = 0; i < loop.length; i++) { const j = (i + 1) % loop.length; if (loop.length > 1 && loop[i].w === loop[j].w) { loop = loop.filter((_, q) => q !== i && q !== j); again = true; break; } } }
    if (loop.length < 3) continue; const axis = loop.map(e => { const n = nodeOf(P, e.n); return [n.x, n.y]; }), A = areaOf(axis); if (Math.abs(A) < 1e-4) continue;
    const pts = []; for (let i = 0; i < loop.length; i++) { // contour shifted to the wall faces (always to the left of the walk)
      const e0 = loop[(i - 1 + loop.length) % loop.length], e1 = loop[i], p = axis[i], l = e => { const g = geo(P, e.w); return { ux: g.ux * e.dir, uy: g.uy * e.dir, o: e.w.t / 2 }; }, a = l(e0), b = l(e1), D = a.ux * b.uy - a.uy * b.ux;
      const pa = [p[0] - a.uy * a.o, p[1] + a.ux * a.o], pb = [p[0] - b.uy * b.o, p[1] + b.ux * b.o]; if (Math.abs(D) < 1e-3) { pts.push(pa); if (Math.abs(a.o - b.o) > 1e-6) pts.push(pb); continue; }
      const t = ((pb[0] - pa[0]) * b.uy - (pb[1] - pa[1]) * b.ux) / D; pts.push([pa[0] + a.ux * t, pa[1] + a.uy * t]);
    }
    const clean = pts.map(q => q.map(R));
    if (A > 0) { const c = centroid(clean); rooms.push({ axis, clear: clean, area: Math.abs(areaOf(clean)), c, box: bbox(clean), walls: [...new Set(loop.map(e => e.w.id))] }); for (const e of all) side[e.w.id][e.dir > 0 ? 'y+' : 'y-'] = rooms.length - 1; }
    else outlines.push(clean);
  }
  // Outlines nested in a room (free-standing closed loops) are not outdoors
  const outer = outlines.filter((o, i) => !outlines.some((q, j) => j !== i && inPoly(q, ...o[0])));
  const ext = new Set(); for (const w of P.walls) { const g = geo(P, w), m = g.at(g.L / 2), e = w.t / 2 + 0.03; w.ext = undefined; const L = outer.length && !outer.some(o => inPoly(o, m[0] + g.nx * e, m[1] + g.ny * e)), Rr = outer.length && !outer.some(o => inPoly(o, m[0] - g.nx * e, m[1] - g.ny * e)); delete w.ext; if (L || Rr) ext.add(w.id); side[w.id].out = L && !Rr ? 'y+' : Rr && !L ? 'y-' : null; }
  return { rooms, outlines: outer, side, ext };
}
export const bbox = p => [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))];
function centroid(p) { // area centroid, replaced by an interior point for concave rooms
  const A = areaOf(p); let x = 0, y = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length], k = a[0] * b[1] - b[0] * a[1]; x += (a[0] + b[0]) * k; y += (a[1] + b[1]) * k; }); x /= 6 * A; y /= 6 * A; if (inPoly(p, x, y)) return [x, y];
  const b = bbox(p); let best = [p[0][0], p[0][1]], m = -1; for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) { const q = [b[0] + (b[2] - b[0]) * i / 20, b[1] + (b[3] - b[1]) * j / 20]; if (!inPoly(p, ...q)) continue; const d = Math.min(...p.map((a, k) => segDist(q, a, p[(k + 1) % p.length]))); if (d > m) { m = d; best = q; } } return best;
}
const segDist = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); };
// Attach names and conditions to detected rooms (matched by their walls, then by a point stored inside each room)
export function syncRooms(P, A) {
  const old = P.rooms, out = []; A.rooms.forEach(r => { const rest = old.filter(o => !out.includes(o)), share = o => (o.walls || []).filter(w => r.walls.includes(w)).length, best = rest.reduce((a, o) => share(o) > (a ? share(a) : 0) ? o : a, null);
    const m = rest.find(o => inPoly(r.axis, o.x, o.y) && share(o) > 0) || (best && share(best) * 2 > r.walls.length ? best : null) || rest.find(o => inPoly(r.axis, o.x, o.y)); const o = m || { id: newId('r'), name: nextName([...old, ...out], 'Room'), floor: null, ceil: null, gain: 0 }; o.x = r.c[0]; o.y = r.c[1]; o.walls = r.walls; r.id = o.id; r.name = o.name; out.push(o); }); P.rooms = out; return A;
}
// Problems that would leave a room open by accident
export function planIssues(P, A) {
  const L = []; if (!P.walls.length) return L; const deg = {}; for (const w of P.walls) { deg[w.a] = (deg[w.a] || 0) + 1; deg[w.b] = (deg[w.b] || 0) + 1; }
  for (const w of P.walls) for (const k of ['a', 'b']) { if (deg[w[k]] !== 1) continue; const n = nodeOf(P, w[k]); let best = null;
    for (const v of P.walls) { if (v === w) continue; const { s, g } = project(P, v, n.x, n.y), c = Math.max(0, Math.min(g.L, s)), p = g.at(c), d = Math.hypot(p[0] - n.x, p[1] - n.y); if (!best || d < best.d) best = { v, p, d }; }
    if (best && best.d < 0.35) L.push({ level: 'warn', ids: [w.id, best.v.id], text: `“${w.name}” stops ${fine(best.d)} away from “${best.v.name}”.`, fix: 'Connect', plan: { node: n.id, to: best.p } });
    else if (A.outlines.length) L.push({ level: 'info', ids: [w.id], text: `“${w.name}” has a free end. Fine for a half wall; otherwise connect it.` }); }
  if (!A.outlines.length) L.push({ level: 'warn', ids: [], text: 'The walls do not form a closed house yet: no room was found, so outdoor air is not separated from indoor air.' });
  return L;
}
export function refPoint(P, r) { if (r.p) return r.p; if (r.n) { const n = nodeOf(P, r.n); return n ? [n.x, n.y] : null; } const o = P.openings.find(q => q.id === r.o), w = o && P.walls.find(q => q.id === o.wall); return w ? geo(P, w).at(o.s + r.e * o.w / 2) : null; }
