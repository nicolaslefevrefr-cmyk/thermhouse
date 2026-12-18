// Project model helpers, component library, house templates and worked examples
import { newId, emptyPlan, addRoom, addWall, cleanup, analyse, syncRooms, geo, fit, nextName } from './plan.js';
import { hydrate, syncLevels, addLevel, above } from './levels.js';
import { QUALITY } from './library.js';
export { newId };

const K = {
  solid:   { kind: 'solid', shape: 'box', material: 'concrete', thermal: 'free', T: 55, P: 1000, hMode: 'auto', hVal: 10, T0: null, faces: {}, size: [1, 1, 1] },
  stairs:  { kind: 'stairs', shape: 'box', material: 'wood', steps: 14, open: false, link: false, detail: 'simple', hMode: 'auto', hVal: 10, faces: {}, size: [3.6, 0.9, 2.5] },
  fan:     { kind: 'fan', shape: 'box', speed: 1.5, az: 90, el: 0, tempOn: false, T: 16, dpMax: 100, size: [0.5, 0.2, 0.5] },
  heat:    { kind: 'heat', shape: 'box', P: 100, size: [0.4, 0.4, 1.2] },
  opening: { kind: 'opening', shape: 'box', size: [0.9, 0.3, 2.05] },
  refine:  { kind: 'refine', shape: 'box', cell: 0.08, size: [1, 1, 1] },
  probe:   { kind: 'probe', shape: 'point', size: [0, 0, 0] }
};
export function make(kind, name, pos, size, extra = {}) { return JSON.parse(JSON.stringify({ ...K[kind], id: newId(), name, pos, rotZ: 0, axis: 'z', ...(size ? { size } : {}), ...extra })); }
export const box = (kind, name, a, b, extra) => make(kind, name, a.map((v, i) => (v + b[i]) / 2), a.map((v, i) => Math.abs(b[i] - v)), extra); // from two corners

// Component library. z: height of the underside above the floor; wall: gap to keep when mounted against a wall.
// Objects have their back on local -y and face +y.
export const LIBRARY = [
  ['Heating and cooling', [
    { n: 'Radiator', k: 'solid', s: [1, 0.1, 0.6], z: 0.12, wall: 0.05, x: { thermal: 'temp', T: 55, material: 'steel', hMode: 'custom', hVal: 10 } },
    { n: 'Electric heater', k: 'solid', s: [0.7, 0.1, 0.45], z: 0.15, wall: 0.05, x: { thermal: 'power', P: 1000, material: 'heater' } },
    { n: 'Wood stove', k: 'solid', s: [0.5, 0.5, 1], z: 0, wall: 0.25, x: { thermal: 'power', P: 3000, material: 'heater' } },
    { n: 'Air conditioner', k: 'fan', s: [0.8, 0.2, 0.25], z: 2, wall: 0, x: { tempOn: true, T: 14, el: -20 } },
    { n: 'Warm air blower', k: 'fan', s: [0.4, 0.2, 0.4], z: 0.2, wall: 0.05, x: { tempOn: true, T: 45, speed: 1 } }]],
  ['Air movement', [
    { n: 'Fan', k: 'fan', s: [0.5, 0.2, 0.5], z: 1 }, { n: 'Ceiling fan', k: 'fan', s: [1.2, 1.2, 0.2], z: 2.1, x: { el: -90, speed: 0.8 } }]],
  ['People and appliances', [
    { n: 'Person', k: 'heat', s: [0.4, 0.4, 1.3], z: 0, x: { P: 90 } }, { n: 'Computer', k: 'heat', s: [0.5, 0.4, 0.5], z: 0.75, x: { P: 120 } },
    { n: 'Fridge', k: 'solid', s: [0.6, 0.6, 1.8], z: 0, wall: 0.05, x: { thermal: 'power', P: 80, material: 'furniture' } }, { n: 'Cooking', k: 'heat', s: [0.6, 0.6, 0.4], z: 0.9, wall: 0, x: { P: 1500 } }]],
  ['Furniture', [
    { n: 'Sofa', k: 'solid', s: [2, 0.9, 0.5], z: 0, wall: 0.05, x: { material: 'furniture' } }, { n: 'Bed', k: 'solid', s: [1.6, 2, 0.5], z: 0, wall: 0, x: { material: 'furniture' } }, { n: 'Table', k: 'solid', s: [1.6, 0.9, 0.06], z: 0.7, x: { material: 'wood' } },
    { n: 'Wardrobe', k: 'solid', s: [1.8, 0.6, 2.1], z: 0, wall: 0, x: { material: 'furniture' } }, { n: 'Kitchen unit', k: 'solid', s: [2.4, 0.6, 0.9], z: 0, wall: 0, x: { material: 'wood' } }, { n: 'Bathtub', k: 'solid', s: [1.7, 0.75, 0.55], z: 0, wall: 0, x: { material: 'furniture' } }]],
  ['Structure', [
    { n: 'Stairs', k: 'stairs', s: [3, 0.9, 2.5], z: 0, x: { link: true } }, { n: 'Floor opening', k: 'stairs', s: [2, 1.5, 2.5], z: 0, x: { link: true, detail: 'hole' } }, { n: 'Block', k: 'solid', s: [1, 1, 1], z: 0 }, { n: 'Column', k: 'solid', s: [0.3, 0.3, 2.5], z: 0, x: { shape: 'cyl' } }, { n: 'Sphere', k: 'solid', s: [0.5, 0.5, 0.5], z: 1, x: { shape: 'sphere' } }, { n: 'Cut-out', k: 'opening', s: [0.9, 0.4, 2], z: 0 }]],
  ['Analysis', [
    { n: 'Probe', k: 'probe', s: [0, 0, 0], z: 1.2 }, { n: 'Refinement zone', k: 'refine', s: [1, 1, 1], z: 0.2 }]]
];
export function fromLibrary(item, list, x = 0, y = 0, rotZ = 0) { return make(item.k, nextName(list, item.n), [x, y, item.z + item.s[2] / 2], item.s, { ...(item.x || {}), model: item.n, rotZ, ...(item.wall !== undefined ? { wall: item.wall } : {}) }); }
export const item = n => LIBRARY.flatMap(c => c[1]).find(i => i.n === n);

// ---------------------------------------------------------------- type of an object
// model: name of the library entry the object comes from. Files saved before it existed: deduced from the name, then from the behaviour.
export function typeOf(o) {
  const ok = i => i && i.k === o.kind ? i : null, t = ok(item(o.model)) || ok(item(String(o.name || '').replace(/ \d+$/, ''))); if (t) return t;
  return item({ solid: o.thermal === 'power' ? 'Electric heater' : o.thermal === 'temp' ? 'Radiator' : o.shape === 'cyl' ? 'Column' : o.shape === 'sphere' ? 'Sphere' : 'Block', fan: !o.tempOn ? 'Fan' : o.T < 20 ? 'Air conditioner' : 'Warm air blower', heat: 'Person', opening: 'Cut-out', refine: 'Refinement zone', probe: 'Probe', stairs: o.detail === 'hole' ? 'Floor opening' : 'Stairs' }[o.kind]);
}
const near = (a, b) => Math.abs(a - b) < 1e-6, stdSize = (o, t) => o.size.every((v, i) => near(v, t.s[i])), KEEP = ['id', 'level', 'group', 'hidden', 'disabled', 'localCell', 'rotZ'];
export const isStandard = o => stdSize(o, typeOf(o));
// New size, with the back, the underside and the sideways position unchanged
function resize(o, size, z, top = Infinity) { // top: ceiling height, so that a taller type does not go through it
  const t = (o.rotZ || 0) * Math.PI / 180, d = (size[1] - o.size[1]) / 2, low = z ?? o.pos[2] - o.size[2] / 2, under = low + size[2] > top + 1e-6 ? Math.max(Math.min(low, 0), top - size[2]) : low, r = v => +v.toFixed(4); // local +y is the front
  o.pos = [r(o.pos[0] - Math.sin(t) * d), r(o.pos[1] + Math.cos(t) * d), r(under + size[2] / 2)]; o.size = [...size];
}
export const standardSize = (o, top) => resize(o, typeOf(o).s, null, top);
// Door, window or passage: same place in the wall, usual size of the new type unless it was changed by hand
export function retypeOpening(P, e, type) {
  const a = OPENINGS[e.type], b = OPENINGS[type]; if (!b || a === b) return; if (['w', 'h', 'sill'].every(k => near(e[k], a[k]))) Object.assign(e, { w: b.w, h: b.h }); e.sill = near(e.sill, a.sill) ? b.sill : e.sill; e.h = Math.max(0.1, Math.min(e.h, P.height - e.sill));
  if (new RegExp(`^${a.name}( \\d+)?$`).test(e.name)) e.name = nextName(P.openings.filter(q => q !== e), b.name); e.type = type; e.material = b.material; e.open = false; if (type === 'opening') e.faces = {}; cleanup(P);
}
// Turns an object into another type, in place: same identity, position, orientation and level; settings of the new type.
// The usual size of the new type is used; a size set by hand is kept between heating, cooling and air devices. memo remembers the settings of each type already tried.
export function retype(o, name, list, memo = {}, top) {
  const to = item(name), from = typeOf(o); if (!to || to === from) return false;
  memo[from.n] = JSON.parse(JSON.stringify(o)); const old = memo[name], raw = o.kind === 'probe' || to.k === 'probe' || o.kind === 'stairs' || to.k === 'stairs', dev = LIBRARY.slice(0, 2).flatMap(c => c[1]), std = raw || stdSize(o, from) || !(dev.includes(from) && dev.includes(to));
  const moved = Math.abs(o.pos[2] - o.size[2] / 2 - (from.z + o.size[2] > top ? Math.max(0, top - o.size[2]) : from.z)) > 1e-3, n = old ? { ...old } : make(to.k, '', [0, 0, 0], null, { ...(to.x || {}), ...(to.wall !== undefined ? { wall: to.wall } : {}) });
  for (const k of KEEP) if (o[k] !== undefined) n[k] = o[k]; else delete n[k];
  n.model = name; n.name = new RegExp(`^${from.n}( \\d+)?$`).test(o.name) ? nextName(list.filter(q => q !== o), name) : o.name;
  if (o.kind === 'solid' && to.k === 'solid' && !old) n.faces = o.faces || {}; // surface conditions stay with a solid
  n.pos = [...o.pos]; n.size = [...o.size]; resize(n, old && std ? old.size : std ? to.s : o.size, moved ? null : to.z, top);
  for (const k of Object.keys(o)) delete o[k]; Object.assign(o, n); return true;
}

export const OPENINGS = { door: { name: 'Door', w: 0.9, h: 2.1, sill: 0, material: 'door' }, window: { name: 'Window', w: 1.2, h: 1.2, sill: 0.9, material: 'glass2' }, opening: { name: 'Passage', w: 1.2, h: 2.1, sill: 0, material: 'door' } };
export function makeOpening(P, type, wall, s, x = {}) { const d = OPENINGS[type], o = { id: newId('d'), type, wall, s, w: d.w, h: d.h, sill: d.sill, material: d.material, open: false, flip: 0, faces: {}, ...x, name: x.name || nextName(P.openings, d.name) }; fit(P, o); return o; }

const side = () => ({ type: 'adiabatic', T: 20, hMode: 'ext', h: 25, v: 0.5, q: 100 });
export const bounds = (o = {}) => Object.fromEntries(['xmin', 'xmax', 'ymin', 'ymax', 'zmin', 'zmax'].map(s => [s, { ...side(), ...(o.all || {}), ...(o[s] || {}) }]));
export const emptyScene = () => hydrate({
  app: 'thermaison', version: 2, name: 'New house', units: { len: 'm', temp: 'C' }, // display only: values below are always in metres and degrees Celsius
  T0: 20, env: { T: 5, hMode: 'ext', h: 25, ground: 'temp', groundT: 12, wind: 0, windFrom: 0, crack: 0 }, domain: { mode: 'house', size: [5, 4, 2.5], bounds: bounds() },
  plan: emptyPlan(), groups: [], objects: [], mesh: { level: 'medium', size: 0.2, growth: 1.3, tol: 0.02, solidCells: 1 }, solver: { accel: 50, cfl: 0.5, dtMax: 0.5, solidInertia: 1, steadyWalls: true, turbulence: true, gravity: true, scheme: 'tvd' }
});
const scene = (name, o) => { const e = emptyScene(); if (o.levels) delete e.level; return hydrate({ ...e, name, ...o, env: { ...e.env, ...o.env }, domain: { ...e.domain, ...o.domain }, mesh: { ...e.mesh, ...o.mesh }, solver: { ...e.solver, ...o.solver } }); };

// ---------------------------------------------------------------- house templates
// Small builder: rooms by inside corners on the wall axes, partitions, openings located by a point
function build(fn) {
  const P = emptyPlan(), at = (type, x, y, o) => { let b = null; for (const w of P.walls) { const g = geo(P, w), s = (x - g.a.x) * g.ux + (y - g.a.y) * g.uy, d = Math.abs((x - g.a.x) * g.nx + (y - g.a.y) * g.ny); if (s > 0 && s < g.L && (!b || d < b.d)) b = { w, s, d }; } P.openings.push(makeOpening(P, type, b.w.id, b.s, o)); };
  fn({ P, room: (a, b) => addRoom(P, a, b), part: (a, b) => addWall(P, a, b, P.partition), at, names: () => { cleanup(P); return syncRooms(P, analyse(P)); } }); cleanup(P); syncRooms(P, analyse(P)); return P;
}
const label = (P, list) => { const A = syncRooms(P, analyse(P)); for (const [x, y, n] of list) { let b = null; for (const r of A.rooms) { const d = Math.hypot(r.c[0] - x, r.c[1] - y); if (!b || d < b.d) b = { r, d }; } P.rooms.find(r => r.id === b.r.id).name = n; } };
export const TEMPLATES = {
  duplex: { name: 'Two-storey house with stairs', size: [8, 6], make: (W = 8, D = 6, H = 2.5) => build(b => { b.P.height = H; const x = W * 0.62; b.room([0, 0], [W, D]); b.part([x, 0], [x, D]); b.names(); b.at('door', 0, D * 0.4); b.at('window', W * 0.3, 0, { w: 2.4, h: 2.1, sill: 0 }); b.at('window', W, D * 0.5); b.at('door', x, D * 0.4, { open: true }); b.at('window', W * 0.8, 0); label(b.P, [[x / 2, D / 2, 'Living room'], [W * 0.8, D / 2, 'Kitchen']]); }),
    more: (s, W = 8, D = 6, H = 2.5) => { // upper floor: landing along the north wall, two bedrooms, bathroom
      const up = addLevel(s, true, 'empty'), y = D - 1.35, P = up.plan = Object.assign(build(b => { b.P.height = H; b.room([0, 0], [W, D]); b.part([0, y], [W, y]); b.part([W * 0.4, 0], [W * 0.4, y]); b.part([W * 0.75, 0], [W * 0.75, y]); b.names(); b.at('window', W * 0.2, 0); b.at('window', W * 0.57, 0); b.at('window', W, y / 2, { w: 0.6, h: 0.6, sill: 1.4 }); b.at('door', W * 0.33, y, { w: 0.8, open: true }); b.at('door', W * 0.68, y, { w: 0.8, open: true }); b.at('door', W * 0.87, y, { w: 0.8 }); label(b.P, [[W * 0.2, y / 2, 'Bedroom 1'], [W * 0.57, y / 2, 'Bedroom 2'], [W * 0.87, y / 2, 'Bathroom'], [W / 2, D - 0.6, 'Landing']]); }), { slab: up.plan.slab, roof: up.plan.roof }); void P;
      s.objects.push(Object.assign(fromLibrary(item('Stairs'), s.objects, W * 0.62 - 1.75, D - 0.1 - 0.45 - 0.02, 180), { level: s.levels[0].id })); s.level = s.levels[0].id; } },
  room: { name: 'Single room', size: [4, 3], make: (W = 4, D = 3, H = 2.5) => build(b => { b.P.height = H; b.room([-0.1, -0.1], [W + 0.1, D + 0.1]); b.names(); b.at('window', W / 2, 0); b.at('door', W, D / 2); label(b.P, [[W / 2, D / 2, 'Living room']]); }) },
  studio: { name: 'Studio with bathroom', size: [6, 4.5], make: (W = 6, D = 4.5, H = 2.5) => build(b => { b.P.height = H; b.room([0, 0], [W, D]); b.part([W * 0.65, D], [W * 0.65, D * 0.5]); b.part([W * 0.65, D * 0.5], [W, D * 0.5]); b.names(); b.at('window', W * 0.3, 0, { w: 1.8, h: 2.1, sill: 0 }); b.at('door', 0, D * 0.75); b.at('door', W * 0.65, D * 0.8, { w: 0.8 }); b.at('window', W, D * 0.8, { w: 0.6, h: 0.6, sill: 1.4 }); label(b.P, [[W * 0.35, D * 0.4, 'Main room'], [W * 0.82, D * 0.75, 'Bathroom']]); }) },
  two: { name: 'One-bedroom house', size: [8, 6], make: (W = 8, D = 6, H = 2.6) => build(b => { b.P.height = H; const x = W * 0.58; b.room([0, 0], [W, D]); b.part([x, 0], [x, D]); b.part([x, D * 0.45], [W, D * 0.45]); b.names(); b.at('door', 0, D * 0.75); b.at('window', W * 0.28, 0, { w: 2.4, h: 2.1, sill: 0 }); b.at('window', W * 0.28, D); b.at('window', W, D * 0.72); b.at('window', W, D * 0.22, { w: 0.6, h: 0.6, sill: 1.4 }); b.at('door', x, D * 0.6, { open: true }); b.at('door', x, D * 0.2, { w: 0.8 }); label(b.P, [[x / 2, D / 2, 'Living room'], [W * 0.8, D * 0.72, 'Bedroom'], [W * 0.8, D * 0.2, 'Bathroom']]); }) },
  ell: { name: 'L-shaped two-bedroom house', size: [10, 8], make: (W = 10, D = 8, H = 2.6) => build(b => { b.P.height = H; const x = W * 0.5, y = D * 0.5; addRoom(b.P, [0, 0], [W, y]); addRoom(b.P, [0, y], [x, D]); b.part([W * 0.68, 0], [W * 0.68, y]); b.part([W * 0.84, 0], [W * 0.84, y]); b.part([x * 0.5, y], [x * 0.5, D]); b.names(); for (const w of b.P.walls) { const g = geo(b.P, w); if (Math.abs(g.a.y - y) < 0.01 && Math.abs(g.b.y - y) < 0.01 && Math.max(g.a.x, g.b.x) < x + 0.01) Object.assign(w, b.P.partition); }
    b.at('door', W * 0.6, y); b.at('window', W * 0.2, 0, { w: 2.4, h: 2.1, sill: 0 }); b.at('window', W * 0.5, 0); b.at('window', W * 0.76, 0, { w: 0.6, h: 0.6, sill: 1.4 }); b.at('window', W, y * 0.5); b.at('window', 0, D * 0.75); b.at('window', x, D * 0.75); b.at('door', x * 0.25, y, { open: true }); b.at('door', x * 0.75, y, { open: true }); b.at('door', W * 0.68, y * 0.75, { w: 0.8, open: true }); b.at('door', W * 0.84, y * 0.6, { w: 0.8, open: true });
    label(b.P, [[W * 0.34, y / 2, 'Living room'], [W * 0.76, y / 2, 'Bathroom'], [W * 0.92, y / 2, 'Study'], [x * 0.25, D * 0.75, 'Bedroom 1'], [x * 0.75, D * 0.75, 'Bedroom 2']]); }) }
};
export function fromTemplate(key, W, D, H) { const t = TEMPLATES[key], s = emptyScene(); s.name = t.name; s.levels[0].plan = t.make(W, D, H); if (t.more) t.more(s, W, D, H); return syncLevels(s); }
// Materials and air tightness of the whole envelope in one go
export function applyQuality(s, key) {
  const q = QUALITY[key]; s.env.crack = q.crack; s.levels.forEach((l, i) => { const P = l.plan, A = analyse(P), leak = { mode: q.leak, where: 'frame' }; P.wall.material = q.wall; for (const w of P.walls) if (A.ext.has(w.id)) w.material = q.wall; if (!i) P.slab.material = q.slab; P.roof.material = q.roof;
    for (const o of P.openings) { if (o.type === 'opening' || !A.ext.has(o.wall)) continue; o.material = o.type === 'window' ? q.window : q.door; o.leak = { ...leak }; } });
}

// ---------------------------------------------------------------- worked examples
const add = (L, n, x, y, rot = 0, extra = {}) => { const o = fromLibrary(item(n), L, x, y, rot); Object.assign(o, extra); L.push(o); return o; };
const probe = (L, n, x, y, z = 1.2) => L.push(make('probe', n, [x, y, z]));
export const PRESETS = {
  house: { name: 'One-bedroom house in winter', note: 'A stove heats the living room; a fan and an open door spread the heat. 2 °C outside.', make: () => { const O = []; add(O, 'Wood stove', 0.6, 1.2, -90, { P: 2500 }); add(O, 'Fan', 1.5, 3.6, -90, { speed: 1 }); add(O, 'Sofa', 2.3, 2.4); add(O, 'Bed', 6.8, 4.75, 180); probe(O, 'Living', 2.3, 1.5); probe(O, 'Bedroom', 6.3, 3.6); return scene('One-bedroom house in winter', { plan: TEMPLATES.two.make(), objects: O, T0: 15, env: { T: 2 }, mesh: { level: 'coarse' }, solver: { accel: 100 } }); } },
  duplex: { name: 'Two-storey old house: stairs and draughts', note: 'Single glazing, worn seals and wind. Warm air climbs the stairs and leaks out upstairs, cold air enters downstairs.', make: () => { const s = fromTemplate('duplex'), O = s.objects, g = s.levels[0].id, u = s.levels[1].id, on = (o, l) => { o.level = l; }; applyQuality(s, 'old'); on(add(O, 'Wood stove', 0.6, 1.1, -90, { P: 5000 }), g); on(add(O, 'Sofa', 2.6, 2.6), g); on(add(O, 'Bed', 1.2, 1.1), u); probe(O, 'Living', 2.5, 1.6); on(O[O.length - 1], g); probe(O, 'Kitchen', 6.5, 3); on(O[O.length - 1], g); probe(O, 'Bedroom 1', 2.3, 3); on(O[O.length - 1], u); probe(O, 'Landing', 5, 5.3); on(O[O.length - 1], u); Object.assign(s, { name: 'Two-storey old house', T0: 14 }); Object.assign(s.env, { T: 2, wind: 3, windFrom: 270 }); s.mesh.level = 'coarse'; s.solver.accel = 100; return syncLevels(s); } },
  ell: { name: 'L-shaped house with underfloor heating', note: 'Floor surfaces heated room by room, no object needed. 0 °C outside.', make: () => { const P = TEMPLATES.ell.make(); for (const r of P.rooms) r.floor = { type: 'temp', T: r.name === 'Living room' ? 28 : 25 }; const O = []; probe(O, 'Living', 3, 2); probe(O, 'Bed 1', 1.2, 6); return scene('L-shaped house with underfloor heating', { plan: P, objects: O, T0: 16, env: { T: 0 }, mesh: { level: 'coarse' }, solver: { accel: 100 } }); } },
  room: { name: 'Room in winter: radiator and window', note: 'Insulated walls, double glazing, 0 °C outside.', make: () => { const P = TEMPLATES.room.make(4, 3.4, 2.5), O = []; add(O, 'Radiator', 2, 0.1, 0, { size: [1.2, 0.1, 0.6] }); add(O, 'Sofa', 2, 2.5, 180); probe(O, 'Centre', 2, 1.6); probe(O, 'Under ceiling', 2, 1.6, 2.3); return scene('Room in winter', { plan: P, objects: O, T0: 16, env: { T: 0 }, mesh: { level: 'coarse' } }); } },
  ac: { name: 'Air conditioning in summer', note: '14 °C supply air, 35 °C outside.', make: () => { const P = TEMPLATES.room.make(4.6, 3.6, 2.5), O = []; P.openings[0].w = 2; add(O, 'Air conditioner', 0.1, 1.8, -90); add(O, 'Person', 2.8, 1.8); probe(O, 'Centre', 2.3, 1.8); return scene('Air conditioning in summer', { plan: P, objects: O, T0: 29, env: { T: 35, groundT: 22 }, mesh: { level: 'coarse' }, solver: { accel: 20 } }); } },
  vent: { name: 'Cross ventilation', note: 'Two open windows at different heights: warm air leaves at the top, fresh air enters at the bottom.', make: () => { const P = TEMPLATES.room.make(4, 3, 2.6), O = []; P.openings = []; const w = (x, y) => P.walls.find(q => { const g = geo(P, q), m = g.at(g.L / 2); return Math.hypot(m[0] - x, m[1] - y) < 0.2; }).id; P.openings.push(makeOpening(P, 'window', w(-0.1, 1.5), 1.6, { w: 1, h: 0.6, sill: 0.3, open: true })); P.openings.push(makeOpening(P, 'window', w(4.1, 1.5), 1.6, { w: 1, h: 0.5, sill: 1.9, open: true })); add(O, 'Cooking', 2, 1.5, 0, { name: 'Internal gains', P: 600, pos: [2, 1.5, 0.5] }); probe(O, 'Centre', 2, 1.5); return scene('Cross ventilation', { plan: P, objects: O, T0: 26, env: { T: 18 }, mesh: { level: 'coarse' }, solver: { accel: 2 } }); } },
  closed: { name: 'Check: closed room with a hot source', note: 'Adiabatic box: the air must end at the source temperature (60 °C).', make: () => scene('Closed room with a hot source', { domain: { mode: 'box', size: [4, 3, 2.5] }, mesh: { level: 'custom', size: 0.17 }, solver: { accel: 50 }, objects: [box('solid', '60 °C source', [0.3, 1, 0.2], [0.5, 2, 0.8], { thermal: 'temp', T: 60, material: 'steel' }), make('probe', 'Centre', [2, 1.5, 1.2])] }) },
  wall: { name: 'Check: multilayer wall', note: 'Pure conduction. Exact answer: 13.52 W/m².', make: () => scene('Multilayer wall', { T0: 10, domain: { mode: 'box', size: [0.35, 1, 1], bounds: bounds({ xmin: { type: 'conv', T: 20, hMode: 'custom', h: 7.7 }, xmax: { type: 'conv', T: 0, hMode: 'custom', h: 25 } }) }, mesh: { level: 'custom', size: 0.25, solidCells: 4 }, solver: { accel: 500, dtMax: 1 },
    objects: [box('solid', 'Concrete', [0, 0, 0], [0.2, 1, 1], { material: 'concrete' }), box('solid', 'Insulation', [0.2, 0, 0], [0.24, 1, 1], { material: 'wool' }), box('solid', 'Brick', [0.24, 0, 0], [0.35, 1, 1], { material: 'brick' })] }) }
};

// Checks an imported file, fills the missing values and upgrades version 1 projects
export function sanitize(s) {
  if (!s || typeof s !== 'object' || !(s.domain || Array.isArray(s.levels) || s.plan)) throw new Error('format'); // a plan written by another tool needs levels only
  s = { objects: [], ...s, domain: s.domain || { mode: 'house' } };
  const e = emptyScene(), n = (v, d) => Number.isFinite(+v) && v !== null && v !== '' ? +v : d, v1 = Array.isArray(s.domain), str = (v, d) => String(v ?? d).slice(0, 80);
  const out = { ...e, name: str(s.name, e.name), T0: n(s.T0, 20), env: { ...e.env, ...s.env }, mesh: { ...e.mesh, level: 'custom', ...s.mesh }, solver: { ...e.solver, ...s.solver }, display: s.display }; delete out.level;
  if (s.units) out.units = { len: ['m', 'cm', 'mm', 'ft'].includes(s.units.len) ? s.units.len : 'm', temp: s.units.temp === 'F' ? 'F' : 'C' };
  const size = v1 ? s.domain : s.domain.size || e.domain.size; out.domain = { mode: v1 ? 'box' : s.domain.mode === 'box' ? 'box' : 'house', size: [0, 1, 2].map(i => Math.max(0.05, n(size[i], e.domain.size[i]))), bounds: bounds() };
  const B = (v1 ? s.bounds : s.domain.bounds) || {}; for (const k in out.domain.bounds) Object.assign(out.domain.bounds[k], B[k] || {});
  const fixPlan = p => { const d = emptyPlan(), P = { ...d, ...p, slab: { ...d.slab, ...p.slab }, roof: { ...d.roof, ...p.roof } }; P.nodes = p.nodes.filter(q => q && Number.isFinite(q.x) && Number.isFinite(q.y)); const ids = new Set(P.nodes.map(q => q.id)); P.walls = p.walls.filter(w => w && ids.has(w.a) && ids.has(w.b)).map((w, i) => ({ faces: {}, material: P.wall.material, h: null, hMode: 'auto', hVal: 10, name: `Wall ${i + 1}`, ...w, id: String(w.id), t: Math.max(0.01, n(w.t, P.wall.t)) })); for (const k of ['openings', 'rooms', 'dims']) P[k] = Array.isArray(p[k]) ? p[k] : [];
    const wid = new Set(P.walls.map(w => w.id)), cnt = {}; P.openings = P.openings.filter(o => o && wid.has(String(o.wall)) && OPENINGS[o.type]).map(o => { const d = OPENINGS[o.type]; cnt[o.type] = (cnt[o.type] || 0) + 1; return { id: newId('d'), w: d.w, h: d.h, sill: d.sill, material: d.material, open: false, flip: 0, faces: {}, name: `${d.name} ${cnt[o.type]}`, ...o, wall: String(o.wall), s: n(o.s, 0) }; }); cleanup(P); return P; }, good = p => p && Array.isArray(p.nodes) && Array.isArray(p.walls);
  if (Array.isArray(s.levels) && s.levels.some(l => l && good(l.plan))) { out.levels = s.levels.filter(l => l && good(l.plan)).map((l, i) => ({ id: String(l.id || newId('l')), name: str(l.name, `Level ${i + 1}`), z: n(l.z, i * 2.8), plan: fixPlan(l.plan) })); out.level = s.level; }
  else out.levels = [{ id: newId('l'), name: 'Ground floor', z: 0, plan: good(s.plan) ? fixPlan(s.plan) : emptyPlan() }];
  out.groups = Array.isArray(s.groups) ? s.groups.filter(g => g && g.id).map(g => ({ section: 'objects', ...g, name: str(g.name, 'Group') })) : [];
  out.objects = s.objects.filter(o => o && K[o.kind]).map(o => { const b = make(o.kind, '', [0, 0, 0]); return { ...b, ...o, id: v1 || !o.id ? newId() : String(o.id), name: str(o.name, 'Object'), faces: o.faces || {}, pos: [0, 1, 2].map(i => n((o.pos || [])[i], 0)), size: [0, 1, 2].map(i => Math.max(o.kind === 'probe' ? 0 : 0.001, Math.abs(n((o.size || [])[i], b.size[i])))) }; });
  return hydrate(out);
}
