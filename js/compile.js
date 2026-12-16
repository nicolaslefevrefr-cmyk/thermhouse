// Turns the editable project (plan + objects + groups) into the flat list of shapes used by the mesher and solver.
import { geo, analyse, syncRooms, bbox } from './plan.js';
import { hydrate, levelOf, above, slabOf, polyDiff } from './levels.js';
import { leakArea } from './library.js';
import { aabb, fitLevel, MESH_LEVELS } from './mesher.js';

const deg = a => Math.round(a * 180 / Math.PI * 1e4) / 1e4, round = v => Math.round(v * 1e6) / 1e6;
// Disabled / hidden state inherited from the parent groups
export function inherited(scene, o, key) { if (o[key]) return true; let g = scene.groups.find(q => q.id === o.group), n = 0; while (g && n++ < 20) { if (g[key]) return true; g = scene.groups.find(q => q.id === g.parent); } return false; }

// How far a wall extends past its end node so that corners are full
function cornerExt(P, w, n, g) {
  const V = P.walls.filter(v => v !== w && (v.a === n || v.b === n)); if (!V.length) return 0;
  const dirs = V.map(v => { const f = geo(P, v), s = v.a === n ? 1 : -1; return { v, x: f.ux * s, y: f.uy * s }; });
  if (dirs.some((a, i) => dirs.some((b, j) => j > i && a.x * b.x + a.y * b.y < -0.999))) return 0; // T junction: the other wall runs through
  if (dirs.some(a => Math.abs(a.x * g.uy - a.y * g.ux) < 1e-3)) return 0; // straight continuation
  return Math.max(...V.map(v => v.t)) / 2;
}
export function wallBox(P, w) { // placed box of a wall: local x along the wall, local y to its left
  const g = geo(P, w), e0 = cornerExt(P, w, w.a, g), e1 = cornerExt(P, w, w.b, g), L = g.L + e0 + e1, h = w.h || P.height, m = g.at((g.L + e1 - e0) / 2);
  return { pos: [m[0], m[1], h / 2], size: [L, w.t, h], rotZ: deg(g.ang), e0, e1, g };
}
export function openingBox(P, o) { const w = P.walls.find(q => q.id === o.wall), g = geo(P, w), m = g.at(o.s), top = Math.min(w.h || P.height, o.sill + o.h); return { pos: [m[0], m[1], (o.sill + top) / 2], size: [o.w, w.t, Math.max(0.01, top - o.sill)], rotZ: deg(g.ang), w, g }; }
// Steps climb along local +x; size = footprint and total height. detail: 'simple' (a few blocks), 'full' or 'hole' (no steps)
export function stairBoxes(o) {
  if (o.detail === 'hole') return []; const [L, W, H] = o.size, n = o.detail === 'full' || !o.link ? Math.max(1, Math.round(o.steps || 10)) : 4, t = (o.rotZ || 0) * Math.PI / 180, out = [], last = o.link ? n + 1 : n;
  for (let i = 0; i < n; i++) { const x = -L / 2 + (i + 0.5) * L / n, top = (i + 1) * H / last, z0 = o.open ? Math.max(0, top - Math.max(0.06, n < 8 ? 0.15 : 0)) : 0; out.push({ pos: [o.pos[0] + x * Math.cos(t), o.pos[1] + x * Math.sin(t), o.pos[2] - H / 2 + (z0 + top) / 2], size: [L / n, W, top - z0] }); }
  return out;
}

// maps: room analysis of each level, by level id (computed when missing)
export function compile(scene, maps) {
  hydrate(scene); if (!maps) { maps = {}; for (const l of scene.levels) maps[l.id] = syncRooms(l.plan, analyse(l.plan)); }
  const lev = MESH_LEVELS[scene.mesh.level], house = scene.domain.mode === 'house', out = [], off = o => inherited(scene, o, 'disabled'), multi = scene.levels.length > 1, e = scene.env;
  const wall = { kind: 'solid', shape: 'box', thermal: 'free', T: 20, P: 0 };
  // Contour of each level. Without a closed contour, the bounding rectangle of the walls is used.
  const L = scene.levels.map(l => {
    const P = l.plan, A = maps[l.id], foot = A.outlines; let box = null;
    if (foot.length) box = bbox(foot.flat()); else if (P.walls.length) { const B = P.walls.map(w => aabb({ ...wallBox(P, w), shape: 'box' })); box = [Math.min(...B.map(b => b.min[0])), Math.min(...B.map(b => b.min[1])), Math.max(...B.map(b => b.max[0])), Math.max(...B.map(b => b.max[1]))]; }
    return { l, P, A, box, closed: foot.length > 0, polys: foot.length ? foot : box ? [[[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]] : [], H: above(scene, l) ? P.height : Math.max(P.height, ...P.walls.map(w => w.h || 0)) };
  });
  // Floors and roofs first: walls, openings and stairs are then cut into or placed over them
  if (house) L.forEach((q, i) => {
    if (!q.box) return; const { l, P, A, H } = q, up = L[i + 1] && L[i + 1].box ? L[i + 1] : null, dn = L[i - 1];
    const patch = (M, f, key) => M ? M.A.rooms.map(r => { const x = M.P.rooms.find(o => o.id === r.id), v = x && x[f]; return v && v.type ? { key, poly: r.axis, cond: v, room: r.id } : null; }).filter(Boolean) : [];
    const plate = (p, kind, name, polys, z, patches) => { const b = bbox(polys.flat()); return { ...wall, shape: 'poly', polys, id: `${kind}:${l.id}`, src: kind, lv: l.id, name: multi ? `${name}, ${l.name}` : name, pos: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, z], size: [b[2] - b[0], b[3] - b[1], p.t], rotZ: 0, material: p.material, k: p.k, rho: p.rho, cp: p.cp, hMode: p.hMode || 'auto', hVal: p.hVal, T0: p.T0 ?? null, faces: p.faces || {}, disabled: !!p.disabled, patches }; };
    if (P.slab.on) out.push(plate(P.slab, 'slab', 'Floor', q.polys, l.z - P.slab.t / 2, [...patch(q, 'floor', 'z+'), ...patch(dn, 'ceil', 'z-')]));
    q.top = up ? polyDiff(q.polys, up.polys) : q.polys; // what the next level does not cover needs a roof
    if (P.roof.on && q.top.length) out.push({ ...plate(P.roof, 'roof', 'Roof', q.top, l.z + H + P.roof.t / 2, patch(q, 'ceil', 'z-')), ...(e.crack > 0 ? { crack: { key: 'z-', a: e.crack * 1e-4 } } : {}) });
  });
  for (const { l, P, A } of L) {
    const rank = w => (A.ext.has(w.id) ? 10 : 0) + w.t, up = p => [p[0], p[1], p[2] + l.z]; // exterior and thick walls win at junctions
    for (const w of [...P.walls].sort((a, b) => rank(a) - rank(b))) { const b = wallBox(P, w); out.push({ ...wall, id: w.id, src: 'wall', lv: l.id, name: w.name, pos: up(b.pos), size: b.size, rotZ: b.rotZ, material: w.material, k: w.k, rho: w.rho, cp: w.cp, hMode: w.hMode || 'auto', hVal: w.hVal, T0: w.T0 ?? null, faces: w.faces || {}, localCell: w.localCell, ...(house && e.crack > 0 && A.side[w.id] && A.side[w.id].out ? { crack: { key: A.side[w.id].out === 'y+' ? 'y-' : 'y+', a: e.crack * 1e-4 } } : {}), disabled: off(w) }); }
    for (const o of P.openings) { const b = openingBox(P, o), open = o.open || o.type === 'opening', area = open ? 0 : leakArea(o.leak, b.size[0], b.size[2]); out.push({ ...wall, id: o.id, src: 'opening', lv: l.id, name: o.name, kind: open ? 'opening' : 'solid', pos: up(b.pos), size: b.size, rotZ: b.rotZ, material: o.material, hMode: o.hMode || 'auto', hVal: o.hVal, T0: null, faces: o.faces || {}, ...(area > 0 ? { leak: { area, where: o.leak.where || 'frame' } } : {}), disabled: off(o) || off(b.w) }); }
    if (house) for (const r of P.rooms) { const q = A.rooms.find(x => x.id === r.id); if (q && r.gain) { const b = q.box; out.push({ id: r.id, src: 'room', lv: l.id, name: `${r.name} (gains)`, kind: 'heat', shape: 'poly', polys: [q.clear], pos: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, l.z + 0.75], size: [b[2] - b[0], b[3] - b[1], 1.5], P: r.gain, rotZ: 0 }); } }
  }
  for (const o0 of scene.objects) {
    const disabled = off(o0), l = levelOf(scene, o0), o = { ...o0, pos: [o0.pos[0], o0.pos[1], o0.pos[2] + l.z], lv: l.id };
    if (o.kind === 'stairs') {
      const n = above(scene, l), t = slabOf(n); // the floor above is pierced over the whole flight
      if (o.link && n && t) out.push({ id: `${o.id}#hole`, parent: o.id, src: 'stairs', lv: l.id, name: o.name, kind: 'opening', shape: 'box', pos: [o.pos[0], o.pos[1], n.z - t / 2], size: [o.size[0], o.size[1], t], rotZ: o.rotZ || 0, disabled });
      stairBoxes(lev && lev.simple && o.link && o.detail === 'full' ? { ...o, detail: 'simple' } : o).forEach((b, i) => out.push({ ...wall, ...b, id: `${o.id}#${i}`, parent: o.id, src: 'stairs', lv: l.id, name: o.name, rotZ: o.rotZ || 0, material: o.material, k: o.k, rho: o.rho, cp: o.cp, hMode: o.hMode || 'auto', hVal: o.hVal, T0: o.T0 ?? null, faces: o.faces || {}, disabled }));
    } else out.push({ ...o, ...(o.kind === 'fan' ? { az: (+o.az || 0) + (o.rotZ || 0) } : {}), disabled }); // fan direction is stored relative to the object
  }
  const D = [0, 0, 0], O = [0, 0, 0], B = L.filter(q => q.box), empty = house && !B.length; let footprints = null;
  if (empty) { D[0] = D[1] = 4; D[2] = 2.5; }
  else if (house) {
    const lo = [0, 1].map(i => Math.min(...B.map(q => q.box[i]))), hi = [2, 3].map(i => Math.max(...B.map(q => q.box[i]))), z0 = Math.min(...B.map(q => q.l.z - slabOf(q.l))), z1 = Math.max(...B.map(q => q.l.z + q.H + (q.P.roof.on && q.top.length ? q.P.roof.t : 0)));
    O[0] = lo[0]; O[1] = lo[1]; O[2] = z0; D[0] = hi[0] - lo[0]; D[1] = hi[1] - lo[1]; D[2] = z1 - z0;
    if (B.length > 1 || B[0].closed) footprints = B.map(q => ({ z0: q.l.z - slabOf(q.l), z1: q.l.z + q.H, polys: q.polys }));
  } else scene.domain.size.forEach((v, i) => { D[i] = v; });
  const side = { type: 'open', T: e.T, hMode: e.hMode, h: e.h, wind: +e.wind > 0 ? { v: +e.wind, from: +e.windFrom || 0 } : null }, ground = e.ground === 'adiabatic' ? { type: 'adiabatic' } : e.ground === 'air' ? side : { type: 'temp', T: e.groundT };
  const bounds = house ? { xmin: side, xmax: side, ymin: side, ymax: side, zmax: side, zmin: ground } : scene.domain.bounds;
  const move = p => p.map((v, i) => round(v - O[i])), movePoly = p => p.map(q => [round(q[0] - O[0]), round(q[1] - O[1])]);
  const flat = { name: scene.name, units: scene.units, T0: scene.T0, domain: D.map(round), origin: O.map(round), empty, footprints: footprints && footprints.map(q => ({ z0: round(q.z0 - O[2]), z1: round(q.z1 - O[2]), polys: q.polys.map(movePoly) })), outdoor: side, ground: house ? { ...ground, z: round(-O[2]) } : null, bounds, mesh: scene.mesh, solver: scene.solver,
    objects: out.map(o => ({ ...o, pos: move(o.pos), ...(o.polys ? { polys: o.polys.map(movePoly) } : {}), ...(o.patches ? { patches: o.patches.map(q => ({ ...q, poly: movePoly(q.poly) })) } : {}) })) };
  if (lev) flat.mesh = fitLevel(flat, scene.mesh.level); return flat;
}
// Signature of everything that changes the mesh
export const geoSig = c => JSON.stringify([c.domain, c.origin, c.footprints, c.mesh, c.objects.filter(o => o.kind !== 'probe').map(o => [o.id, o.kind, o.shape, o.pos, o.size, o.rotZ || 0, o.axis, !!o.disabled, o.polys, o.cell, o.localCell || 0])]);
