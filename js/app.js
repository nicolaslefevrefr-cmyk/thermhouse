// Application shell: project state, model tree, properties, transport bar. The solver runs in the engine (worker).
import { MATERIALS, MATERIAL_GROUPS, H_PRESETS, LEAKS, CRACKS, QUALITY, leakArea, solidProps } from './library.js';
import { aabb, applyFix, inPoly, countCells, MESH_LEVELS } from './mesher.js';
import { analyse, syncRooms, cleanup, geo, clearEnds, setLength, splitWall, planIssues, moveNodes, nextName, newId } from './plan.js';
import { compile, geoSig, inherited } from './compile.js';
import { hydrate, syncLevels, levelOf, above, below, slabOf, setAltitude, setHeight, setSlab, addLevel, removeLevel } from './levels.js';
import { encodeState, decodeState, fingerprint, pack } from './results.js';
import { PRESETS, TEMPLATES, LIBRARY, OPENINGS, emptyScene, fromTemplate, applyQuality, fromLibrary, make, sanitize, typeOf, retype, retypeOpening, isStandard, standardSize } from './presets.js';
import { View3D } from './view3d.js';
import { ARView, arSupported } from './ar.js';
import { Plan2D } from './plan2d.js';
import { FIELDS, MAPS, css, fieldUnit, fieldTo, fieldFrom } from './colormap.js';
import { Chart, num, duration } from './chart.js';
import { startEngine } from './host.js';
import { U, LENGTHS, TEMPS, Q, setUnits, show, fL, fT, fine, edit, parse, rnd } from './units.js';

const $ = s => document.querySelector(s), KEY = 'thermaison.scene.v2', CKEY = 'thermaison.components';
const SIDES = { xmin: 'West (X min)', xmax: 'East (X max)', ymin: 'South (Y min)', ymax: 'North (Y max)', zmin: 'Bottom (Z min)', zmax: 'Top (Z max)' };
const KCOL = { fan: '#0b7a75', heat: '#d9622b', opening: '#3b82c4', refine: '#7c5cc4', probe: '#17242e', stairs: '#8a6a44' };
const COND = { temp: ['Set temperature', '#d8431f'], power: ['Heating power', '#e8890c'], flux: ['Heat flux', '#f2b200'], conv: ['Convection', '#2f74c9'], adiabatic: ['Adiabatic', '#8794a0'], supply: ['Air supply', '#0b7a75'], extract: ['Air extract', '#6a4ce2'], leak: ['Air leak', '#0e8fb0'] };
const IC = { ar: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M9 10l3-1.8 3 1.8v3.6L12 15.4 9 13.6z"/>', eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>', off: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM4 4l16 16"/>', del: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', play: '<path d="M7 4v16l13-8z"/>', stop: '<path d="M6 6h12v12H6z"/>', eq: '<path d="M3 19C7 19 7 8 13 8h8M13 3.500h8"/>', pause: '<path d="M7 5h3v14H7zM14 5h3v14h-3z"/>', chev: '<path d="m8 5 8 7-8 7"/>',
  select: '<path d="m6 4 12 8-6 1.500L9 19z"/>', wall: '<path d="M4 20 20 4M7.500 20.500l13-13M3.500 16.500l13-13"/>', room: '<path d="M4 5h16v14H4z"/>', door: '<path d="M4 20h16M6 20V4l9 3v13"/>', window: '<path d="M4 5h16v14H4zM12 5v14M4 12h16"/>', opening: '<path d="M3 12h5m8 0h5M8 8v8m8-8v8"/>', dim: '<path d="M4 8v8m16-8v8M4 12h16m-13-3-3 3 3 3m10-6 3 3-3 3"/>', add: '<path d="M12 5v14M5 12h14"/>', slice: '<path d="M5 8l7-4 7 4v8l-7 4-7-4zM5 12l7 4 7-4"/>', zones: '<path d="M12 3c3 4 5 6 5 9a5 5 0 0 1-10 0c0-3 2-5 5-9zM4 21h16"/>', cloud: '<path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.500 4.300 4.300 0 0 0 7 18z"/>', trails: '<path d="M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7"/>', fit: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>', face: '<path d="m12 3 8 4.500v9L12 21l-8-4.500v-9zM12 12l8-4.500M12 12v9M12 12 4 7.500"/>' };
const svg = p => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`; return t.content.firstChild; };
function h(tag, p = {}, ...ch) {
  const e = document.createElement(tag);
  for (const k in p) { const v = p[k]; if (v === undefined || v === null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') e.style.cssText = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...ch.flat(9).filter(c => c !== null && c !== undefined && c !== false)); return e;
}
const clone = o => JSON.parse(JSON.stringify(o)), r3 = v => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ state
let scene, A, maps = {}, C, cut = false, sel = { ids: [], face: null }, mode = 'model', sub = 'plan', rtab = 'props', surfMode = false, undo = [], redo = [], preview = null, running = false, req = 0, hist, pend = null, sig = '', seeking = false;
let sim = { mesh: null, data: null, rep: null, sig: null, probes: [], C: null };
const open = { 'Augmented reality': true, Calculation: true, Mesh: true, Rooms: true, Project: false, Model: true, Solver: true, Environment: true, 'Displayed field': true, Slices: true, 'Hot and cold zones': true, Cloud: true, 'Air flow': true, Checks: true, Curves: true, 'Power balance': true, 'Air leaks': true, 'Between levels': true }, openT = new Set(['house', 'walls', 'rooms', 'objects']);
const opSize = Object.fromEntries(Object.entries(OPENINGS).map(([k, o]) => [k, { w: o.w, h: o.h, sill: o.sill }]));
const resetHist = () => { hist = { x: [], air: [], in: [], out: [], st: [], p: {} }; };
const snap = () => JSON.stringify(scene); let lastSnap = '';
const P = () => scene.plan, house = () => scene.domain.mode === 'house';
const oneId = () => sel.ids.length === 1 ? sel.ids[0] : null;

// Any element of the model by id
function find(id) {
  if (!id) return null; let e;
  if ((e = scene.objects.find(o => o.id === id))) return { type: 'object', e, l: levelOf(scene, e) }; if ((e = scene.groups.find(o => o.id === id))) return { type: 'group', e }; if (id === 'house') return { type: 'house', e: {} };
  const [k, lid] = String(id).split(':'); if (lid) { const l = scene.levels.find(q => q.id === lid); return !l ? null : k === 'level' ? { type: 'level', e: l, l, p: l.plan, a: maps[l.id] } : k === 'slab' || k === 'roof' ? { type: k, e: l.plan[k], l, p: l.plan, a: maps[l.id] } : null; }
  for (const l of scene.levels) { const p = l.plan, m = maps[l.id], base = { l, p, m }; if ((e = p.walls.find(o => o.id === id))) return { type: 'wall', e, ...base }; if ((e = p.openings.find(o => o.id === id))) return { type: 'opening', e, ...base, w: p.walls.find(q => q.id === e.wall) }; if ((e = p.rooms.find(o => o.id === id))) return { type: 'room', e, ...base, a: m && m.rooms.find(r => r.id === id) }; if ((e = p.dims.find(o => o.id === id))) return { type: 'dim', e, ...base }; }
  return null;
}
const multi = () => scene.levels.length > 1, lz = o => levelOf(scene, o).z, world = o => ({ ...o, pos: [o.pos[0], o.pos[1], o.pos[2] + lz(o)] });
const nameOf = id => { const f = find(id); return !f ? '' : { slab: 'Floor', roof: 'Roof', house: 'House', dim: 'Dimension' }[f.type] || f.e.name; };

// Recompute everything derived from the project: rooms, flat 3D model, views
function refresh() {
  setUnits(scene.units || (scene.units = { len: 'm', temp: 'C' }));
  hydrate(scene); maps = {}; for (const l of scene.levels) maps[l.id] = syncRooms(l.plan, analyse(l.plan)); A = maps[scene.level]; C = compile(scene, maps); sig = geoSig(C);
  const out = {}, wallOf = {}, rooms = {}, top = cut && mode === 'model' ? scene.levels.findIndex(l => l.id === scene.level) : Infinity, off = new Set(scene.levels.filter((l, i) => l.hidden || i > top).map(l => l.id));
  scene.levels.forEach((l, i) => { const p = l.plan, m = maps[l.id]; for (const w of p.walls) { const q = m.side[w.id]; if (q && q.out) { const g = geo(p, w), k = q.out === 'y+' ? 1 : -1; out[w.id] = [g.nx * k, g.ny * k]; } } for (const o of p.openings) { wallOf[o.id] = o.wall; out[o.id] = out[o.wall]; } for (const r of m.rooms) rooms[r.id] = { ...r, floor: `slab:${l.id}`, ceil: scene.levels[i + 1] && scene.levels[i + 1].plan.slab.on && scene.levels[i + 1].plan.walls.length ? `slab:${scene.levels[i + 1].id}` : `roof:${l.id}` }; });
  view.setModel(C, { house: house(), wallOf: id => wallOf[id], outward: id => out[id], room: id => rooms[id], hidden: id => { const f = find(id); if (!f) return false; if (f.l && off.has(f.l.id)) return true; return inherited(scene, f.type === 'opening' ? f.w : f.e, 'hidden'); } });
}
// Every user edit goes through commit(): undo stack, autosave, refresh, live update of the running simulation
function commit(fn, full = true) { const b = snap(); fn(); syncLevels(scene); if (snap() === b) return; undo.push(b); if (undo.length > 100) undo.shift(); redo = []; changed(full); }
function commitFrom(s0, graph) { if (graph) cleanup(P()); syncLevels(scene); if (snap() === s0) return; undo.push(s0); redo = []; changed(); }
function restore(s0, quiet) { scene = hydrate(JSON.parse(s0)); if (!quiet) { refresh(); renderAll(); } else A = maps[scene.level] = syncRooms(P(), analyse(P())); }
function changed(full = true) {
  lastSnap = snap(); try { localStorage.setItem(KEY, lastSnap); } catch (e) { /* storage may be unavailable */ }
  refresh(); sel.ids = sel.ids.filter(i => find(i)); if (!sel.ids.length) sel.face = null; view.select(oneId(), sel.face, sel.ids); plan.draw();
  if (full) renderAll(); levelBar(); chip(); check(); scaleCss(); if (view.data) range(...view.range);
  if (sim.C) engine.send({ type: 'setProbes', probes: probes(sim.C.origin) });
  if (sim.sig) { if (sim.sig === sig) engine.send({ type: 'cond', scene: C }); else if (running) toast('Geometry changed: press Update to carry on with the new mesh.'); } transport();
}
let ct = 0; const check = () => { clearTimeout(ct); ct = setTimeout(() => { if (!C.empty) engine.send({ type: 'check', scene: C, req: ++req }); else { preview = null; renderIssues(); } }, 200); };
const probes = O => scene.objects.filter(o => o.kind === 'probe' && !inherited(scene, o, 'disabled')).map(o => ({ id: o.id, pos: world(o).pos.map((v, i) => v - O[i]) }));
function travel(from, to) { if (!from.length) return; to.push(snap()); scene = hydrate(JSON.parse(from.pop())); changed(); levelBar(); }
function setScene(s, keep, own = true) { // own: keep the units in use (false for a file, which brings its own)
  if (keep && scene) undo.push(snap()); stop(); if (scene && own) s.units = { ...scene.units }; scene = hydrate(s); cut = false; openLevels(); sel = { ids: [], face: null }; sim = { mesh: null, data: null, rep: null, sig: null, probes: [], C: null }; resetHist(); if (s.display) { Object.assign(view.opt, s.display); delete s.display; } view.dkey = null; view.refit = true; changed(); syncMesh(true); plan.fit(); levelBar(); renderMonitor(true);
}
function openLevels() { const n = scene.levels.length; for (const l of scene.levels) { if (n === 1 || l.id === scene.level) openT.add(`level:${l.id}`); openT.add(`rooms:${l.id}`); if (n === 1) openT.add(`walls:${l.id}`); } }

// ------------------------------------------------------------------ selection
function select(id, additive, quiet, face = null) {
  if (additive && id) { sel.ids = sel.ids.includes(id) ? sel.ids.filter(i => i !== id) : [...sel.ids, id]; sel.face = null; } else sel = { ids: id ? [id] : [], face };
  const f0 = find(id), jump = f0 && f0.l && f0.l.id !== scene.level; if (jump) { scene.level = f0.l.id; refresh(); }
  for (const i of sel.ids) { const f = find(i); if (!f) continue; if (f.l && f.type !== 'object' && f.type !== 'level') { openT.add('house'); openT.add(`level:${f.l.id}`); if (f.type === 'wall' || f.type === 'opening') openT.add(`walls:${f.l.id}`); if (f.type === 'room') openT.add(`rooms:${f.l.id}`); } let g = f.type === 'opening' ? null : f.e.group, n = 0; if (f.type === 'opening') openT.add(f.e.wall); if (sel.face && f.type !== 'room') openT.add(i); while (g && n++ < 20) { openT.add(g); g = (scene.groups.find(q => q.id === g) || {}).parent; } }
  view.select(oneId(), sel.face, sel.ids); if (quiet) return; if (mode !== 'model') setMode('model'); if (id) rtab = 'props'; renderAll(); plan.draw(); levelBar(); chip(); const t = $('#left .tr.sel'); if (t && id) t.scrollIntoView({ block: 'nearest' });
}
function pick3d(p, e) { // click in the 3D view
  if (!p) { select(null); return; } let id = p.id, key = p.key; const add = e && (e.ctrlKey || e.metaKey || e.shiftKey);
  const q = find(id); if (q && ((q.type === 'slab' && (key === 'z+' || key === 'z-')) || (q.type === 'roof' && key === 'z-'))) { const up = key === 'z+', l = q.type === 'slab' && !up ? below(scene, q.l) : q.l, r = l && maps[l.id].rooms.find(r => view.inPoly(r.axis, p.point.x, p.point.y)); if (r) { select(r.id, add, false, surfMode || oneId() === r.id ? (up ? 'floor' : 'ceil') : null); return; } }
  const same = oneId() === id && !sel.face, f = find(id); const surf = !p.ghost && f && f.type !== 'dim' && !['fan', 'heat', 'refine', 'probe', 'opening'].includes(f.e.kind) && !(f.type === 'opening' && (f.e.open || f.e.type === 'opening'));
  select(id, add, false, !add && surf && (surfMode || same) ? key : null);
}
const movable = id => { const f = find(id); return !!f && f.type === 'object'; };

// Faces of every part, used for snapping. One list per axis: {v: coordinate, a, b: extent, c: centre line}
function snapLines(skip, lv) { // lv: only the parts of this level (plan)
  const L = [[], [], []], O = C.origin; for (const o of C.objects) { if (o.disabled || o.kind === 'probe' || o.kind === 'refine' || o.src === 'room' || (lv && o.lv !== lv) || o.id === skip || o.parent === skip) continue; const b = aabb(o), q = i => [b.min[i] + O[i], b.max[i] + O[i]];
    if (o.src === 'opening') { const i = b.max[0] - b.min[0] > b.max[1] - b.min[1] ? 0 : 1, [u, v] = q(i), [s, t] = q(1 - i); L[i].push({ v: (u + v) / 2, a: s, b: t, c: 1 }); continue; }
    for (let i = 0; i < 3; i++) { const [u, v] = q(i), [s, t] = q(i === 0 ? 1 : 0); if (o.shape === 'poly' && i < 2) continue; L[i].push({ v: u, a: s, b: t }, { v, a: s, b: t }); if (!o.src) L[i].push({ v: (u + v) / 2, a: s, b: t, c: 1 }); } }
  for (const r of A.rooms) { const b = r.box; L[0].push({ v: (b[0] + b[2]) / 2, a: b[1], b: b[3], c: 1 }); L[1].push({ v: (b[1] + b[3]) / 2, a: b[0], b: b[2], c: 1 }); } return L;
}
// Dragging in 3D: move the object, or pull one of its surfaces, with snapping on the other faces
function drag3d(D, m) {
  restore(D.s0, true); const f = find(D.h.id), o = f.e, z0 = lz(o), T = Math.max(0.03, 0.012 * view.camera.position.distanceTo(view.orbit.target)); const L = snapLines(o.id), hit = (i, c, ctr) => { let b = null; for (const l of L[i]) if (!!l.c === !!ctr && Math.abs(l.v - c) < T && (!b || Math.abs(l.v - c) < Math.abs(b - c))) b = l.v; return b; };
  if (m.move) for (let i = 0; i < 3; i++) { if (!m.move[i]) continue; o.pos[i] += m.move[i]; const b = aabb(world(o)); let d = null, g = null; for (const [c, k] of [[b.min[i], 0], [b.max[i], 0], [world(o).pos[i], 1]]) { const v = hit(i, c, k); if (v !== null && (d === null || Math.abs(v - c) < Math.abs(d))) { d = v - c; g = v; } } if (d === null) { const u = b.min[i] - (i === 2 ? z0 : 0); d = rnd(u) - u; } o.pos[i] = r3(o.pos[i] + d); if (g !== null) view.guide(i, g, aabb(world(o))); }
  else { const i = 'xyz'.indexOf(m.key[0]), s0 = o.size[i]; let L1 = s0 + m.pull; const j = m.n.findIndex(v => Math.abs(v) > 0.999); let g = null; if (j >= 0) { const w = world(o).pos[j], c = w + m.n[j] * (L1 - s0 / 2); g = hit(j, c); if (g !== null) L1 = (g - w) * m.n[j] + s0 / 2; } if (g === null) L1 = rnd(L1); L1 = Math.max(0.02, r3(L1)); o.size[i] = L1; for (let q = 0; q < 3; q++) o.pos[q] = r3(o.pos[q] + m.n[q] * (L1 - s0) / 2); if (g !== null) view.guide(j, g, aabb(world(o))); }
  refresh();
}
function align(stretch) { // bring the selected surface into the plane of another one
  const id = oneId(), key = sel.face; hint({ text: `Click the surface to ${stretch ? 'stretch' : 'move'} to.`, cancel: true });
  view.picking = p => {
    const o = find(id).e, n = view.worldNormal(o, key), i = 'xyz'.indexOf(key[0]); if (p.id === id) { toast('Choose a surface of another object.'); return; } if (!p.wn || Math.abs(p.wn.dot(n)) < 0.99) { toast('These two surfaces are not parallel.'); return; }
    const d = n.x * (p.point.x - o.pos[0]) + n.y * (p.point.y - o.pos[1]) + n.z * (p.point.z - o.pos[2] - lz(o)) - o.size[i] / 2; view.picking = null; hint(); if (stretch && o.size[i] + d < 0.01) { toast('That would flatten the object. Use Move instead.'); return; }
    commit(() => { if (stretch) o.size[i] = r3(o.size[i] + d); [n.x, n.y, n.z].forEach((v, q) => { o.pos[q] = r3(o.pos[q] + v * d * (stretch ? 0.5 : 1)); }); });
  };
}

// ------------------------------------------------------------------ surfaces and conditions
const faceStore = (id, key) => { const f = find(id); return f.type === 'room' ? [f.e, key] : [f.e.faces || (f.e.faces = {}), key]; };
const getCond = (id, key) => { const [s, k] = faceStore(id, key); return s[k] || null; };
const setCond = (id, key, c) => { const [s, k] = faceStore(id, key); if (c) s[k] = c; else if (find(id).type === 'room') s[k] = null; else delete s[k]; };
const condColor = c => (COND[c.type] || ['', '#888'])[1];
const condText = c => { const n = COND[c.type][0]; return { temp: fT(c.T), power: `${num(c.P, 0)} W`, flux: `${num(c.q, 0)} W/m²`, conv: 'Convection', adiabatic: n, supply: `Supply ${show('speed', c.v)}`, extract: c.auto ? 'Extract (auto)' : `Extract ${show('speed', c.v)}`, leak: `Leak ${num(c.area * 1e4, 0)} cm²` }[c.type]; };
function faceName(id, key) {
  const f = find(id); if (f.type === 'room') return key === 'floor' ? 'Floor' : 'Ceiling'; if (f.type === 'slab') return key === 'z+' ? 'Top' : below(scene, f.l) ? 'Underside' : 'Underside, on the ground'; if (f.type === 'roof') return key === 'z-' ? 'Ceiling side' : 'Top, outdoors';
  if (f.type === 'wall' || f.type === 'opening') { const w = f.type === 'wall' ? f.e : f.w, s = f.m.side[w.id]; if (key === 'y+' || key === 'y-') { const r = s && f.m.rooms[s[key]]; return r ? `${r.name} side` : s && s.out === key ? 'Outdoor side' : key === 'y+' ? 'Left side' : 'Right side'; } return { 'x+': 'End', 'x-': 'Start', 'z+': 'Top', 'z-': 'Bottom' }[key] || key; }
  return { 'y+': 'Front', 'y-': 'Back', 'x+': 'Right side', 'x-': 'Left side', 'z+': 'Top', 'z-': 'Bottom', side: 'Side', 'end+': 'End +', 'end-': 'End −', surface: 'Whole surface' }[key] || key;
}
function faceKeys(id) { const f = find(id), o = f.e; if (f.type === 'room') return ['floor', 'ceil']; if (f.type === 'slab') return below(scene, f.l) ? [] : ['z-']; if (f.type === 'roof') return ['z+']; if (f.type === 'wall') return ['y+', 'y-']; if (f.type === 'opening') return o.open || o.type === 'opening' ? [] : ['y+', 'y-']; if (o.kind === 'stairs') return ['z+', 'x-', 'y+', 'y-']; if (o.kind !== 'solid') return []; return o.shape === 'sphere' ? ['surface'] : o.shape === 'cyl' ? ['side', 'end+', 'end-'] : ['y+', 'y-', 'x+', 'x-', 'z+', 'z-']; }
const outside = (id, key) => { const f = find(id); if (f.type === 'slab') return true; if (f.type === 'roof') return key === 'z+'; if (f.type === 'wall' || f.type === 'opening') { const w = f.type === 'wall' ? f.e : f.w; return f.m.side[w.id] && f.m.side[w.id].out === key; } return false; };

// ------------------------------------------------------------------ groups and edits on the selection
const section = id => { const f = find(id); return f.type === 'wall' ? 'walls' : f.type === 'object' ? 'objects' : f.type === 'group' ? f.e.section : null; };
function makeGroup() {
  const ids = sel.ids.filter(i => section(i)), s = ids.length ? section(ids[0]) : 'objects'; if (ids.some(i => section(i) !== s)) { toast('Walls and objects go in separate groups.'); return; }
  commit(() => { const g = { id: newId('g'), name: nextName(scene.groups, 'Group'), section: s, parent: ids.length ? (find(ids[0]).type === 'group' ? find(ids[0]).e.parent : find(ids[0]).e.group) || null : null }; scene.groups.push(g); for (const i of ids) setParent(i, g.id); openT.add(g.id); sel = { ids: [g.id], face: null }; });
}
function setParent(id, g) { const f = find(id); if (f.type === 'group') { let q = g, n = 0; while (q && n++ < 50) { if (q === id) return; q = (scene.groups.find(x => x.id === q) || {}).parent; } f.e.parent = g; } else f.e.group = g; }
const members = g => [...scene.groups.filter(q => q.parent === g).flatMap(q => [q.id, ...members(q.id)]), ...scene.levels.flatMap(l => l.plan.walls).filter(w => w.group === g).map(w => w.id), ...scene.objects.filter(o => o.group === g).map(o => o.id)];
const spread = ids => [...new Set(ids.flatMap(i => find(i) && find(i).type === 'group' ? [i, ...members(i)] : [i]))]; // a group stands for everything in it
function remove(ids = sel.ids) {
  const S = new Set(spread(ids)); const F = [...S].map(find).filter(Boolean); if (F.length === 1 && F[0].type === 'level') { dropLevel(F[0].e); return; } if (F.some(f => ['slab', 'roof', 'house', 'level'].includes(f.type))) { toast('Switch a floor or roof off in its properties. Delete a level from its own properties.'); return; } if ([...S].every(i => find(i) && find(i).type === 'room')) { toast('A room disappears when one of its walls is deleted.'); return; }
  commit(() => { for (const { plan: p } of scene.levels) { const n = p.walls.length + p.openings.length + p.dims.length; p.walls = p.walls.filter(w => !S.has(w.id)); p.openings = p.openings.filter(o => !S.has(o.id)); p.dims = p.dims.filter(o => !S.has(o.id)); if (p.walls.length + p.openings.length + p.dims.length < n) cleanup(p); } scene.objects = scene.objects.filter(o => !S.has(o.id)); scene.groups = scene.groups.filter(o => !S.has(o.id)); sel = { ids: [], face: null }; });
}
function duplicate(ids = sel.ids, dx = 0.3, dy = -0.3) {
  const S = spread(ids).filter(i => ['object', 'group'].includes(find(i).type)); if (!S.length) { const f = find(ids[0]); if (f && f.type === 'opening') commit(() => { const o = { ...clone(f.e), id: newId('d'), name: nextName(P().openings, OPENINGS[f.e.type].name), s: f.e.s + f.e.w + 0.2 }; P().openings.push(o); cleanup(P()); sel = { ids: [o.id], face: null }; }); else toast('Walls are drawn in the plan; only doors, windows and objects can be duplicated.'); return; }
  commit(() => { const map = new Map(S.map(i => [i, newId(find(i).type === 'group' ? 'g' : 'o')])), out = []; for (const i of S) { const f = find(i), o = { ...clone(f.e), id: map.get(i) }; if (f.type === 'group') { o.parent = map.get(o.parent) || o.parent; scene.groups.push(o); } else { o.group = map.get(o.group) || o.group; o.name = nextName(scene.objects, o.name.replace(/ \d+$/, '')); o.pos = [o.pos[0] + dx, o.pos[1] + dy, o.pos[2]]; scene.objects.push(o); } if (ids.includes(i)) out.push(o.id); } sel = { ids: out, face: null }; });
}
function nudge(dx, dy, dz) { const S = spread(sel.ids).filter(movable), w = oneId() && find(oneId()).type === 'wall'; if (w) { commit(() => { const g = find(oneId()).e, f = geo(P(), g), t = dx * f.nx + dy * f.ny; moveNodes(P(), new Set([g.a, g.b]), f.nx * t, f.ny * t); cleanup(P()); }); return; } if (S.length) commit(() => S.forEach(i => { const p = find(i).e.pos; p[0] = r3(p[0] + dx); p[1] = r3(p[1] + dy); p[2] = r3(p[2] + dz); })); }
// Reusable components kept in this browser
const components = () => { try { return JSON.parse(localStorage.getItem(CKEY)) || []; } catch (e) { return []; } };
function saveComponent() { const S = spread(sel.ids).filter(i => ['object', 'group'].includes(find(i).type)), O = S.filter(movable).map(i => clone(find(i).e)); if (!O.length) { toast('Select objects or a group of objects first.'); return; } const b = O.map(o => aabb({ ...o, shape: o.kind === 'probe' ? 'box' : o.shape })), lo = [0, 1].map(i => Math.min(...b.map(q => q.min[i]))), hi = [0, 1].map(i => Math.max(...b.map(q => q.max[i]))), c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]; O.forEach(o => { o.pos[0] -= c[0]; o.pos[1] -= c[1]; }); const n = nameOf(sel.ids[0]), L = components().filter(q => q.name !== n); L.push({ name: n, size: [hi[0] - lo[0], hi[1] - lo[1], 1], objects: O }); try { localStorage.setItem(CKEY, JSON.stringify(L)); toast(`“${n}” saved. Find it in Add, under My components.`); } catch (e) { toast('This browser blocks storage, so the component could not be saved.'); } }
const componentItem = c => ({ n: c.name, k: 'solid', s: c.size, object: q => { const g = { id: newId('g'), name: c.name, section: 'objects', parent: null }; if (c.objects.length > 1) scene.groups.push(g); return c.objects.map(o => ({ ...clone(o), id: newId(), level: scene.level, group: c.objects.length > 1 ? g.id : null, pos: [o.pos[0] + q.x, o.pos[1] + q.y, o.pos[2]] })); } });

// ------------------------------------------------------------------ engine
// Files of two releases mixed by a browser cache: empty the caches, download everything again, reload once.
const BUILD = 15; let sane = false;
async function repair() {
  const K = 'thermaison-repair'; try { if (sessionStorage.getItem(K) === String(BUILD)) { toast('The app is only partly updated. Close it, wait ten minutes and open it again.'); return; } sessionStorage.setItem(K, String(BUILD)); } catch (e) { return; }
  toast('Finishing the update…'); try {
    if ('serviceWorker' in navigator) for (const r of await navigator.serviceWorker.getRegistrations()) if (new URL(r.scope).pathname === new URL('./', location.href).pathname) await r.unregister();
    if ('caches' in window) for (const k of await caches.keys()) if (k.startsWith('thermaison-')) await caches.delete(k);
    const L = new Set([location.href.split('#')[0], new URL('js/worker.js', document.baseURI).href, ...performance.getEntriesByType('resource').map(e => e.name).filter(u => u.startsWith(location.origin))]); await Promise.all([...L].map(u => fetch(u, { cache: 'reload' }).catch(() => {})));
  } catch (e) { /* the reload may still be enough */ }
  location.reload();
}
const engine = startEngine(m => {
  if (!sane) { sane = true; if (m.type !== 'hello' || m.build !== BUILD) { repair(); return; } }
  if (m.type !== 'hello') onMsg(m);
});
function onMsg(m) {
  if (m.type === 'mesh') { if (m.req) { if (m.req !== req) return; preview = m; } else { preview = m; pend = m; } syncMesh(); renderIssues(); transport(); }
  else if (m.type === 'ready') { sim.mesh = pend.mesh; sim.data = null; syncMesh(true); }
  else if (m.type === 'blocked') { running = seeking = view.running = false; sim.sig = null; transport(); setMode('model'); open['Geometry check'] = true; renderLeft(); openPanel('left', true); toast(m.text || 'Simulation blocked: fix the errors listed under Geometry check.'); }
  else if (m.type === 'swap') { sim.mesh = m.mesh; sim.data = null; syncMesh(true); }
  else if (m.type === 'settled') { running = seeking = view.running = false; transport(); rtab = 'monitor'; renderRhead(); if (innerWidth >= 1100) openPanel('right', true); renderMonitor(true); const r = sim.rep; toast(m.ok ? `Equilibrium found${Number.isFinite(r.Tair) ? `: mean air ${fT(r.Tair)}` : ''}. Press Run to carry on in real time from here.` : 'The air keeps fluctuating: this is the best average found. Details in the Monitor.'); }
  else if (m.type === 'never') { running = seeking = view.running = false; transport(); toast(`No equilibrium exists: ${num(Math.abs(m.W), 0)} W go in and no heat can leave. Add outdoor conditions or a fixed temperature.`); }
  else if (m.type === 'snapshot') { const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(m); } }
  else if (m.type === 'restored') { if (!m.ok) { sim.sig = null; resetHist(); toast('Project opened, but its results could not be loaded: press Run to compute them again.'); return; } rtab = 'monitor'; renderRhead(); renderMonitor(true); renderLeft(); const r = sim.rep; toast(`Project and results opened${r && Number.isFinite(r.Tair) ? `: mean air ${fT(r.Tair)}` : ''}. ${m.eq ? 'Equilibrium state.' : `After ${duration(r ? r.tTh : 0)} simulated.`} Press Run to carry on.`); }
  else if (m.type === 'note') toast(m.text);
  else if (m.type === 'frame') { engine.send({ type: 'received' }); if (!sim.sig || !sim.mesh) return; const first = !sim.rep; sim.data = m.data; sim.rep = m.report; sim.ids = m.ids; sim.probes = m.probes; view.umax = m.report.umax; if (view.m === sim.mesh && view.m) view.setData(m.data); record(); transport(); renderMonitor(); if (first && mode === 'results') renderLeft(); }
  else if (m.type === 'diverged') { running = seeking = view.running = false; transport(); toast('The simulation diverged despite smaller time steps. Lower the CFL number or the thermal acceleration.'); }
  else if (m.type === 'error') { running = seeking = view.running = false; transport(); toast('Solver error: ' + m.text); }
}
function record() {
  if (sim.rep.eq && !sim.rep.eq.done) return; const r = sim.rep, H = hist, last = H.x[H.x.length - 1]; if (last !== undefined && r.tTh <= last) { if (r.tTh < last) resetHist(); else return; }
  H.x.push(r.tTh); H.air.push(Number.isFinite(r.Tair) ? r.Tair : r.Tsol); let i = 0, o = 0; r.pow.forEach(w => w > 0 ? i += w : o -= w); H.in.push(i); H.out.push(o); H.st.push(r.stored);
  for (const p of sim.probes) { const a = H.p[p.id] || (H.p[p.id] = Array(H.x.length - 1).fill(NaN)); a.push(p.T); } for (const k in H.p) if (H.p[k].length < H.x.length) H.p[k].push(NaN);
  if (H.x.length > 1600) { const d = a => a.filter((_, q) => q % 2); for (const k of ['x', 'air', 'in', 'out', 'st']) H[k] = d(H[k]); for (const k in H.p) H.p[k] = d(H.p[k]); }
}
function syncMesh(force) { const same = sim.sig === sig, want = sim.mesh && (mode === 'results' || running || same) ? sim.mesh : preview && preview.mesh; if (want && !want.tooBig && (force || view.m !== want)) { view.setMesh(want); if (want === sim.mesh && sim.data) view.setData(sim.data); } $('#scale').hidden = mode !== 'results' || !view.data; }
function start(fresh, stay) { // stay: keep the current module on screen
  if (C.empty) { toast('Draw a room first.'); return; }
  if (sim.sig !== sig || fresh) { const keep = !fresh && !!sim.rep; if (!keep) resetHist(); sim.sig = sig; sim.C = C; engine.send({ type: 'load', scene: C, probes: probes(C.origin), run: true, keep }); } else engine.send({ type: 'run', on: true });
  seeking = false; if (sim.rep && sim.rep.eq && !sim.rep.eq.done) { resetHist(); sim.rep.eq = null; } running = true; view.running = true; if (!stay) { if (mode !== 'results') setMode('results'); if (innerWidth < 1100) openPanel('left', false); } transport();
}
// Final state, without following the warm-up. Starts from the current temperatures when there are some.
function seek(stay) {
  if (C.empty) { toast('Draw a room first.'); return; } const keep = !!sim.rep && !!sim.sig, coarse = compile({ ...scene, mesh: { ...scene.mesh, level: 'draft' } }, maps);
  sim.sig = sig; sim.C = C; resetHist(); engine.send({ type: 'equilibrium', scene: C, coarse, probes: probes(C.origin), keep }); seeking = running = view.running = true; if (!stay) { if (mode !== 'results') setMode('results'); if (innerWidth < 1100) openPanel('left', false); } transport();
}
function stop() { seeking = false; if (running) engine.send({ type: 'run', on: false }); running = false; if (view) view.running = false; transport(); }
function resetSim() { const r = running; stop(); sim.rep = null; sim.sig = null; if (r) start(true); else if (!C.empty) { resetHist(); sim.sig = sig; sim.C = C; engine.send({ type: 'load', scene: C, probes: probes(C.origin), run: false }); } renderMonitor(true); transport(); }

// ------------------------------------------------------------------ transport and status
function transport() {
  if (!scene) return; const r = sim.rep, p = $('#play'), stale = r && sim.sig && sim.sig !== sig, lab = stale ? 'Update' : seeking ? 'Run' : running ? 'Pause' : r && r.step && !(r.eq && r.eq.done) ? 'Resume' : 'Run';
  if (p.dataset.l !== lab) { p.dataset.l = lab; const on = lab === 'Pause'; p.className = on ? 'go on' : 'go'; p.title = stale ? 'Remesh and continue from the current temperatures' : ''; p.replaceChildren(svg(on ? IC.pause : IC.play), lab); }
  const q = $('#seek'), ql = seeking ? 'Stop' : 'Find equilibrium', E = r && r.eq; if (q.dataset.l !== ql) { q.dataset.l = ql; q.className = seeking ? 'go2 on' : 'go2'; q.setAttribute('aria-label', ql); q.replaceChildren(svg(seeking ? IC.stop : IC.eq), h('span', {}, ql)); }
  $('#undo').disabled = !undo.length; $('#redo').disabled = !redo.length;
  $('#l-t').textContent = E || seeking ? 'Equilibrium' : 'Simulated time'; $('#b-t').textContent = seeking ? (E ? `Step ${E.index} of ${E.total}` : 'Starting') : E ? (E.settled ? 'Found' : E.done ? 'Approximate' : 'Stopped') : r ? duration(r.tTh) : '0 s'; $('#l-d').textContent = E ? 'Heat balance gap' : 'Trend'; $('#b-a').textContent = r && Number.isFinite(r.Tair) ? fT(r.Tair) : '–'; $('#b-d').textContent = E ? (E.gap === null ? '–' : num(100 * E.gap, 1) + ' %') : r && r.step && Number.isFinite(r.Tair) ? (r.dTdt >= 0 ? '+' : '−') + show('dtemp', Math.abs(r.dTdt)) + '/h' : '–'; $('#b-r').textContent = running && r && !E && !seeking ? '×' + num(r.rate, r.rate < 10 ? 1 : 0) + ' real time' : '–';
  const c = checks(), w = c.some(q => q.s === 'error') ? 'error' : c.some(q => q.s === 'warn') ? 'warn' : c.length ? 'ok' : '', s = $('#status'); if (s.dataset.k !== w) { s.dataset.k = w; s.replaceChildren(stIcon(w), h('span', {}, { ok: 'Reliable', warn: 'To watch', error: 'Problem', '': 'Checks' }[w])); }
  if (r && view.data) { const [a, b] = view.range, v = view.opt.field === 'T' ? r.Tair : NaN, m = $('#smark'); m.hidden = !(v >= a && v <= b); if (!m.hidden) m.style.bottom = (v - a) / (b - a) * 100 + '%'; }
}
const stIcon = s => h('i', { className: 'st ' + s, style: 'font-style:normal', 'aria-label': { ok: 'OK', warn: 'Warning', error: 'Error', info: 'Information', '': 'Waiting' }[s] }, { ok: '✓', warn: '!', error: '×', info: 'i', '': '–' }[s]);
const sci = v => v < 1e-12 ? '0' : v.toExponential(1).replace(/e-(\d+)/, (_, d) => '·10⁻' + [...d].map(c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c]).join('')).replace('e+0', '');
function checks() {
  const r = sim.rep; if (!r || !r.step || !Number.isFinite(r.resT)) return []; const g = Math.max(1, r.gross / 2), lv = (v, a, b) => !(v <= b) ? 'error' : v <= a ? 'ok' : 'warn', L = [], LIM = { cfl: 'air speed', visc: 'turbulent diffusion', buoy: 'buoyancy', acc: 'acceleration of warm air', max: 'the maximum step', ramp: 'the progressive ramp-up' };
  if (r.dead) L.push({ s: 'error', n: 'Divergence', v: '', d: 'The simulation stopped.' });
  if (Number.isFinite(r.Tair)) { L.push({ s: lv(r.cfl, 1, 1.5), n: 'CFL (advection)', v: num(r.cfl, 2) + ' / 1', d: `Target ${num(r.cflTarget, 2)}. Time step ${num(r.dt * 1000, 1)} ms, limited by ${LIM[r.lim] || '–'}.` }, { s: lv(r.visc, 0.5, 0.6), n: 'Diffusive stability (Fourier)', v: num(r.visc, 2) + ' / 0.5', d: 'Laminar and turbulent viscosity. Heat transfer is implicit, so it has no limit.' }, { s: lv(r.div, 2e-3, 2e-2), n: 'Mass conservation', v: sci(r.div), d: `Largest divergence per step, after ${r.itP} pressure iterations.` }); }
  L.push({ s: lv(r.perr / g, 0.01, 0.05), n: 'Power conservation', v: num(100 * r.perr / g, 3) + ' %', d: `Gap between stored and exchanged power: ${num(r.perr, 2)} W.` }, { s: lv(r.Ecum / Math.max(1, r.Egross), 0.005, 0.03), n: 'Cumulated energy drift', v: num(100 * r.Ecum / Math.max(1, r.Egross), 3) + ' %', d: 'Since the start, relative to all the energy exchanged.' });
  L.push(r.bounded ? { s: lv(r.over, 0.05, 0.5), n: 'Physical temperatures', v: show('dtemp', r.over), d: 'Excess over the set and initial temperatures (must stay at zero).' } : { s: 'info', n: 'Physical temperatures', v: 'no bound', d: 'A source in watts is active: there is no theoretical maximum.' }, { s: r.resT <= 1 || r.resT / g < 0.005 ? 'ok' : 'warn', n: 'Heat equation solve', v: num(r.resT, 3) + ' W', d: `Residual of the implicit system after ${r.itT} iterations.` });
  for (const f of r.fans) L.push({ s: f.sat ? 'warn' : 'ok', n: nameOf(f.id) || 'Fan', v: show('speed', f.mean), d: f.sat ? `Target ${show('speed', f.target)} not reached at its maximum pressure. The air path may be blocked.` : `Target ${show('speed', f.target)}, pressure rise ${num(Math.max(0, f.dp), 1)} Pa.` });
  if (r.rejects) L.push({ s: 'info', n: 'Repeated time steps', v: String(r.rejects), d: 'Rejected, then computed again with a smaller step.' }); if (r.accel > 200 && !r.eq && Number.isFinite(r.Tair)) L.push({ s: 'info', n: 'Thermal acceleration', v: '×' + r.accel, d: 'Reliable for the final state; the warm-up time is approximate.' }); return L;
}
const EQ = { rough: 'light mesh', approach: 'chosen mesh', settle: 'averaging' };
function regime(r) {
  const E = r.eq; if (E) {
    const pc = num(100 * (E.gap || 0), 1) + ' %'; if (!E.done) return [seeking ? `Searching for the equilibrium: ${EQ[E.stage]} (${E.index} of ${E.total})` : 'Search stopped', E.gap === null ? 'Warm-up of the air flow.' : `Gains ${num(E.in, 0)} W, losses ${num(E.out, 0)} W: ${pc} apart, goal ${num(100 * E.goal, 0)} %.`];
    let i = 0; r.pow.forEach(w => { if (w > 0) i += w; }); return [E.settled ? 'Equilibrium found' : 'Approximate equilibrium', `${num(i, 0)} W go in and come out${Number.isFinite(r.Tair) ? `, mean air ${fT(r.Tair)}${E.spread !== null ? `, steady within ±${show('dtemp', Math.max(0.1, E.spread))}` : ''}` : ''}. ${E.settled ? 'These are the values after a very long time.' : `The air keeps fluctuating: gains and losses stay ${pc} apart.`}`];
  }
  let i = 0, o = 0; r.pow.forEach(w => w > 0 ? i += w : o -= w); const g = Math.max(i, o), f = Math.abs(r.stored) / Math.max(1e-9, g), d = r.dTdt, up = r.stored > 0; if (!r.step) return ['Ready to run', '']; if (g < 0.5) return ['Equilibrium reached', 'No more heat is exchanged with the sources or outdoors.']; if (f < 0.01) return ['Steady state reached', `Gains balance losses (${num(g, 0)} W exchanged).`];
  return [up ? 'Heat is building up' : 'Heat is leaving', `${num(Math.abs(r.stored), 0)} W ${up ? `stored in the air and solids, out of ${num(i, 0)} W received` : `released, out of ${num(o, 0)} W lost`}. ${Number.isFinite(r.Tair) ? `Air: ${d >= 0 ? '+' : '−'}${show('dtemp', Math.abs(d))} per hour. ` : ''}Not at equilibrium yet.`];
}

// ------------------------------------------------------------------ form helpers
const field = (label, ctl, wide) => h('label', { className: 'f' + (wide ? ' wide' : '') }, h('span', { className: 'lab' }, label), ctl);
// Numeric input. v and set() are in SI; what is shown and typed follows the display units, and a unit can be typed too ("250 cm").
const QOF = { m: 'len', '°C': 'temp', 'm/s': 'speed' };
function nin(v, unit, set, o = {}) {
  const w = unit.split(' '), q = o.len ? 'len' : QOF[w[w.length - 1]] || null, tag = q ? (o.len ? `${unit} ${Q.len.unit()}` : [...w.slice(0, -1), Q[q].unit()].join(' ')) : unit, txt = q ? edit(q, v) : v ?? '';
  const i = h('input', { type: 'text', value: String(txt), inputMode: 'decimal', autocomplete: 'off', placeholder: o.ph || '', 'aria-label': o.aria });
  i.addEventListener('change', () => { if (i.value.trim() === '' && o.empty) { commit(() => set(null)); return; } if (i.value === String(txt)) return; let x = parse(q, i.value); if (!Number.isFinite(x)) { toast(`“${i.value}” is not a valid value here.`); i.value = txt; return; } if (o.min !== undefined) x = Math.max(o.min, x); if (o.max !== undefined) x = Math.min(o.max, x); if (q === 'len') x = Math.round(x * 1e6) / 1e6; i.value = q ? edit(q, x) : x; commit(() => set(x)); });
  i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); }); const b = h('div', { className: 'u' }, i, h('span', {}, tag)); i.style.paddingRight = 14 + tag.length * 6.6 + 'px'; return b;
}
// Length field that is not part of the project (tool settings)
function lenBox(v, tag, set, aria) { const t = `${tag} ${U.len}`, i = h('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', value: edit('len', v), 'aria-label': aria, style: `padding-right:${14 + t.length * 6.6}px`, onchange: e => { const x = parse('len', e.target.value); if (Number.isFinite(x) && x >= 0) { v = x; set(x); } e.target.value = edit('len', v); } }); return h('div', { className: 'u', style: 'min-width:80px' }, i, h('span', {}, t)); }
const pickv = (v, opts, set) => { const s = h('select', { onchange: e => commit(() => set(e.target.value)) }, Object.entries(opts).map(([k, n]) => h('option', { value: k }, n))); s.value = v; return s; };
const tick = (label, v, set) => h('label', { className: 'ck' }, h('input', { type: 'checkbox', checked: !!v, onchange: e => set(e.target.checked) }), label);
const seg = (v, opts, set) => h('div', { className: 'seg' }, Object.entries(opts).map(([k, n]) => h('button', { 'aria-pressed': String(String(v) === k), onclick: () => set(k) }, n)));
const trio = (v, lab, set, o = {}) => h('div', { className: 'row' }, lab.map((a, i) => nin(v[i], a, x => set(i, x), { ...o, aria: a })));
const sect = (t, ...c) => h('details', { open: !!open[t], ontoggle: e => { open[t] = e.target.open; } }, h('summary', {}, t), h('div', { className: 'sec' }, c));
const btn = (t, f, c = '') => h('button', { className: 'b ' + c, onclick: f }, t), icb = (i, t, f, c = '') => h('button', { className: 'ic ' + c, title: t, 'aria-label': t, onclick: f }, svg(IC[i]));
const head = (t, side) => h('div', { className: 'close' }, h('b', {}, t), icb('x', 'Close', () => openPanel(side, false)));
const names = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.h ? `${v.name} (${num(v.h, v.h % 1 ? 1 : 0)})` : v.name]));
const hint1 = t => h('p', { className: 'hint' }, t), h4 = t => h('h4', {}, t);

// ------------------------------------------------------------------ left panel
function renderAll() { renderLeft(); renderProps(); }
function renderLeft() { const L = $('#left'), y = L.scrollTop; L.replaceChildren(...({ model: panelModel, simulation: panelSim, results: panelResults })[mode]().filter(Boolean)); L.scrollTop = y; renderIssues(); }
let tpl = { key: 'room', W: 4, D: 3, H: 2.5 };
function panelModel() {
  const T = TEMPLATES[tpl.key], ti = (k, u) => lenBox(tpl[k], k, v => { tpl[k] = Math.max(1, v); }, u);
  return [head('Model', 'left'),
    sect('Project', field('Name', h('input', { className: 'txt', value: scene.name, onchange: e => commit(() => { scene.name = e.target.value; }, false) }), true),
      h('div', { className: 'row' }, btn('New', () => { setScene(emptyScene(), true); setSub('plan'); tool('room'); }), btn('Save', save), btn('Open', () => fileIn.click())), hint1('The file keeps the plan, every condition and setting, and the results of the last step. Open reloads all of it: results show up at once, and Run carries on from them.'),
      h4('Units'), h('div', { className: 'row' }, pickv(scene.units.len, Object.fromEntries(Object.entries(LENGTHS).map(([k, u]) => [k, u.name])), v => { scene.units.len = v; }), pickv(scene.units.temp, Object.fromEntries(Object.entries(TEMPS).map(([k, u]) => [k, u.name])), v => { scene.units.temp = v; })), hint1('Used everywhere in the project. You can also type another unit in any length field: 250 cm, 8 ft, 5\'6". Files always store metres and °C.'),
      h4('Start from a template'), (() => { const s = h('select', { className: 'txt', 'aria-label': 'Template', onchange: e => { tpl = { key: e.target.value, W: TEMPLATES[e.target.value].size[0], D: TEMPLATES[e.target.value].size[1], H: 2.5 }; renderLeft(); } }, Object.entries(TEMPLATES).map(([k, t]) => h('option', { value: k }, t.name))); s.value = tpl.key; return s; })(),
      h('div', { className: 'row' }, ti('W', 'width'), ti('D', 'depth'), ti('H', 'height')), btn('Create', () => { setScene(fromTemplate(tpl.key, tpl.W, tpl.D, tpl.H), true); setSub('plan'); }, 'p'),
      field('Open an example', h('select', { onchange: e => { const p = PRESETS[e.target.value]; if (p) { const s = p.make(); setScene(s, true); if (s.domain.mode === 'box') setSub('3d'); toast(p.note); } } }, h('option', { value: '' }, 'Choose…'), Object.entries(PRESETS).map(([k, p]) => h('option', { value: k }, p.name))), true)),
    sect('Model', tree()), sect('Geometry check', h('div', { id: 'issues' }))];
}
function row(id, lv, o) { // one line of the tree
  const on = sel.ids.includes(o.sel || id) && (o.face ? sel.face === o.face : !sel.face || !o.faces), f = o.virtual ? null : find(id);
  const n = h('div', { className: 'tr' + (on ? ' sel' : '') + (o.off ? ' off' : '') + (o.root ? ' root' : ''), style: `--lv:${lv};--c:${o.c || '#999'}`, draggable: !!o.drag, 'data-id': id },
    o.kids ? h('button', { className: 'tw' + (openT.has(id) ? ' o' : ''), 'aria-label': openT.has(id) ? 'Collapse' : 'Expand', onclick: () => { openT.has(id) ? openT.delete(id) : openT.add(id); renderLeft(); } }, svg(IC.chev)) : h('span', { className: 'tw' }),
    h('button', { className: 'nm', onclick: e => {
      const now = performance.now(), twice = lastRow.id === id && now - lastRow.t < 450; lastRow = { id, t: now }; // the tree is redrawn between two clicks, so dblclick never fires
      if (twice && o.rename) { rename(n, f.e); return; } o.click ? o.click(e) : select(id, e.ctrlKey || e.metaKey || e.shiftKey);
    } }, o.c || o.gr ? h('i', { className: o.gr ? 'gr' : o.face ? 'sf' : '' }) : null, h('span', {}, o.name), o.note ? h('small', {}, o.note) : null),
    o.eye ? icb(f.e.hidden ? 'off' : 'eye', f.e.hidden ? 'Show' : 'Hide', () => commit(() => { f.e.hidden = !f.e.hidden; }), f.e.hidden ? '' : 'q') : null, o.del ? icb('del', 'Delete', () => o.del === true ? remove([id]) : o.del(), 'q') : null);
  if (o.drag) n.addEventListener('dragstart', e => { const S = sel.ids.includes(id) ? sel.ids : [id]; e.dataTransfer.setData('text/plain', S.join()); e.dataTransfer.effectAllowed = 'move'; dragSec = section(id); });
  if (o.drop) { n.addEventListener('dragover', e => { if (dragSec === o.drop.s) { e.preventDefault(); n.classList.add('drop'); } }); n.addEventListener('dragleave', () => n.classList.remove('drop')); n.addEventListener('drop', e => { e.preventDefault(); n.classList.remove('drop'); const ids = e.dataTransfer.getData('text/plain').split(',').filter(i => find(i)); commit(() => ids.forEach(i => setParent(i, o.drop.g))); if (o.drop.g) openT.add(o.drop.g); renderLeft(); }); }
  return n;
}
let dragSec = null, lastRow = {};
function rename(n, e) { const i = h('input', { value: e.name, 'aria-label': 'Name' }); n.replaceChildren(h('span', { className: 'tw' }), i); n.draggable = false; i.focus(); i.select(); let done = false; const ok = s => { if (done) return; done = true; if (s && i.value.trim()) commit(() => { e.name = i.value.trim(); }); renderLeft(); }; i.addEventListener('blur', () => ok(true)); i.addEventListener('keydown', k => { if (k.key === 'Enter') ok(true); if (k.key === 'Escape') ok(false); }); }
function faceRows(id, lv) { const f = find(id), s = f.type === 'room' ? { floor: f.e.floor, ceil: f.e.ceil } : f.e.faces || {}; return Object.entries(s).filter(q => q[1] && q[1].type).map(([k, c]) => row(id, lv, { sel: id, face: k, name: faceName(id, k), note: condText(c), c: condColor(c), click: () => select(id, false, false, k), del: () => commit(() => setCond(id, k, null)) })); }
const hasFaces = id => faceRows(id, 0).length > 0;
function tree() {
  let p = P(), m = A; const L = [], ocol = o => o.kind === 'solid' ? (o.thermal !== 'free' ? '#d8573a' : MATERIALS[o.material]?.color || '#aaa') : KCOL[o.kind];
  const wallRow = (w, lv) => { const O = p.openings.filter(o => o.wall === w.id), kids = O.length || hasFaces(w.id), g = geo(p, w); L.push(row(w.id, lv, { name: w.name, note: fL(g.L), c: m.ext.has(w.id) ? '#1d2b36' : '#8a9aa6', kids, faces: true, eye: true, del: true, drag: true, rename: true, off: inherited(scene, w, 'disabled') })); if (kids && openT.has(w.id)) { for (const o of O) { const k = hasFaces(o.id); L.push(row(o.id, lv + 1, { name: o.name, note: o.open ? 'open' : o.type === 'opening' ? '' : o.leak && o.leak.mode !== 'none' ? 'leaks' : 'closed', c: o.type === 'window' ? '#8fc3d9' : '#b98a5a', kids: k, faces: true, del: true, rename: true })); if (k && openT.has(o.id)) L.push(...faceRows(o.id, lv + 2)); } L.push(...faceRows(w.id, lv + 1)); } };
  const objRow = (o, lv) => { const k = hasFaces(o.id); const val = o.thermal === 'temp' && o.kind === 'solid' ? fT(o.T, 0) : (o.thermal === 'power' && o.kind === 'solid') || o.kind === 'heat' ? num(o.P, 0) + ' W' : o.kind === 'fan' ? show('speed', o.speed, 1) : ''; L.push(row(o.id, lv, { name: o.name, c: ocol(o), note: val || (multi() ? levelOf(scene, o).name : ''), kids: k, faces: true, eye: true, del: true, drag: true, rename: true, off: inherited(scene, o, 'disabled') })); if (k && openT.has(o.id)) L.push(...faceRows(o.id, lv + 1)); };
  const groups = (s, parent, lv) => { for (const g of scene.groups.filter(g => g.section === s && (g.parent || null) === parent)) { const M = members(g.id), n = M.length; if (s === 'walls' && n ? !M.some(i => p.walls.some(w => w.id === i)) : s === 'walls' && p !== P()) continue; L.push(row(g.id, lv, { name: g.name, note: String(n), gr: true, kids: n > 0, eye: true, del: true, drag: true, rename: true, drop: { s, g: g.id }, off: inherited(scene, g, 'disabled') })); if (openT.has(g.id)) level(s, g.id, lv + 1); } };
  const known = g => scene.groups.some(q => q.id === g) ? g : null, level = (s, parent, lv) => { groups(s, parent, lv); if (s === 'walls') p.walls.filter(w => known(w.group) === parent).forEach(w => wallRow(w, lv)); else scene.objects.filter(o => known(o.group) === parent).forEach(o => objRow(o, lv)); };
  if (house() || p.walls.length) {
    L.push(row('house', 0, { name: 'House', root: true, kids: true }));
    if (openT.has('house')) for (const l of [...scene.levels].reverse()) {
      p = l.plan; m = maps[l.id]; const id = l.id, tg = k => () => { openT.has(k) ? openT.delete(k) : openT.add(k); renderLeft(); };
      L.push(row(`level:${id}`, 1, { name: l.name, note: fL(l.z), kids: true, eye: true, rename: true, root: id === scene.level, del: multi() })); if (!openT.has(`level:${id}`)) continue;
      L.push(row(`walls:${id}`, 2, { virtual: true, name: 'Walls', note: String(p.walls.length), kids: p.walls.length > 0, click: tg(`walls:${id}`), drop: { s: 'walls', g: null } })); if (openT.has(`walls:${id}`)) level('walls', null, 3);
      L.push(row(`rooms:${id}`, 2, { virtual: true, name: 'Rooms', note: String(p.rooms.length), kids: p.rooms.length > 0, click: tg(`rooms:${id}`) })); if (openT.has(`rooms:${id}`)) for (const r of p.rooms) { const k = hasFaces(r.id), a = m.rooms.find(q => q.id === r.id); L.push(row(r.id, 3, { name: r.name, note: a ? show('area', a.area) : '', kids: k, faces: true, rename: true })); if (k && openT.has(r.id)) L.push(...faceRows(r.id, 4)); }
      if (house()) for (const k of ['slab', 'roof']) { if (k === 'roof' && p.roof.on && !C.objects.some(o => o.id === `roof:${id}`)) continue; L.push(row(`${k}:${id}`, 2, { name: nameOf(`${k}:${id}`), c: p[k].on ? MATERIALS[p[k].material].color : '#e3e8ec', note: p[k].on ? fL(p[k].t) : 'off', off: !p[k].on, eye: true })); }
      if (p.dims.length) { const q = p; L.push(row(`dims:${id}`, 2, { virtual: true, name: 'Dimensions', note: String(p.dims.length), click: () => {}, del: () => commit(() => { q.dims = []; }) })); }
    }
  }
  L.push(row('objects', 0, { virtual: true, name: 'Objects', root: true, kids: scene.objects.length + scene.groups.length > 0, note: String(scene.objects.length), click: () => { openT.has('objects') ? openT.delete('objects') : openT.add('objects'); renderLeft(); }, drop: { s: 'objects', g: null } })); if (openT.has('objects')) level('objects', null, 1);
  return [h('div', { className: 'treebar' }, btn('Group', makeGroup, 's'), btn('Duplicate', () => sel.ids.length ? duplicate() : toast('Select something first.'), 's'), btn('Delete', () => sel.ids.length ? remove() : toast('Select something first.'), 's d')), h('div', { role: 'tree' }, L), hint1('Ctrl or Shift + click selects several items. Double-click renames. Drag an item onto a group to move it.')];
}
// Stairs must arrive in the open: inside the level above and clear of its walls
function stairIssues() {
  const out = []; for (const o of scene.objects) { if (o.kind !== 'stairs' || !o.link || inherited(scene, o, 'disabled')) continue; const l = levelOf(scene, o), up = above(scene, l); if (!up) { out.push({ level: 'info', ids: [o.id], text: `“${o.name}” has no level above to connect to.` }); continue; }
    const t = (o.rotZ || 0) * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), M = maps[up.id], pt = (u, v) => [o.pos[0] + u * o.size[0] / 2 * C - v * o.size[1] / 2 * S, o.pos[1] + u * o.size[0] / 2 * S + v * o.size[1] / 2 * C];
    if (M.outlines.length && ![[0, 0], [-.95, -.9], [.95, -.9], [.95, .9], [-.95, .9]].every(q => M.outlines.some(p => view.inPoly(p, ...pt(...q))))) out.push({ level: 'warn', ids: [o.id], text: `“${o.name}” goes beyond the outline of ${up.name}.` });
    for (const w of up.plan.walls) { const g = geo(up.plan, w); let hit = false; for (let i = 0; i <= 40 && !hit; i++) { const [x, y] = g.at(g.L * i / 40), dx = x - o.pos[0], dy = y - o.pos[1]; const m = w.t / 2 + 0.03; hit = Math.abs(dx * C + dy * S) < o.size[0] / 2 - m && Math.abs(-dx * S + dy * C) < o.size[1] / 2 - m; /* a wall along the edge is fine */ } if (hit) out.push({ level: 'warn', ids: [o.id, w.id], text: `“${w.name}” of ${up.name} crosses the opening of “${o.name}”.` }); } }
  return out;
}
// Passages are always open: on an outside wall they let outdoor air in for good, which is rarely intended
const toOutdoors = () => scene.levels.flatMap(l => l.plan.openings.filter(o => o.type === 'opening' && maps[l.id].ext.has(o.wall) && !inherited(scene, o, 'disabled')).map(o => ({ level: 'warn', ids: [o.id], text: `${multi() ? `${l.name}: ` : ''}“${o.name}” is on an outside wall, so the house is permanently open to outdoor air (${fT(scene.env.T)}). Stairs do not need a passage: they already connect the levels.`, door: o, lp: l.plan })));
const fixGap = i => { for (const f of i.fix) { const o = scene.objects.find(q => q.id === f.id); if (o) applyFix(scene, [f], [C.origin[0], C.origin[1], C.origin[2] - lz(o)]); } };
function renderIssues() {
  const c = document.getElementById('issues'), m = document.getElementById('meshinfo'); if (m) m.replaceChildren(...(preview ? meshInfo() : [])); if (!c) return; const pi = house() ? scene.levels.flatMap(l => planIssues(l.plan, maps[l.id]).map(i => ({ ...i, text: multi() ? `${l.name}: ${i.text}` : i.text, lp: l.plan }))) : [], L = [...pi, ...(house() ? [...toOutdoors(), ...stairIssues()] : []), ...(preview ? preview.issues : [])], V = (preview && preview.volumes) || [], fx = L.filter(i => i.fix && !i.plan), id = i => i.ids.map(q => String(q).split('#')[0]).find(q => find(q));
  const fix = i => commit(() => { if (i.plan) { const n = i.lp.nodes.find(q => q.id === i.plan.node); moveNodes(i.lp, new Set([n.id]), i.plan.to[0] - n.x, i.plan.to[1] - n.y); cleanup(i.lp); } else fixGap(i); });
  c.replaceChildren(...(C.empty ? [hint1('Nothing to check yet.')] : L.some(i => i.level !== 'info') ? [] : [h('div', { className: 'issue' }, stIcon('ok'), h('span', {}, 'No stray gap found.'))]), ...(fx.length > 1 ? [btn(`Close all ${fx.length} gaps`, () => commit(() => fx.forEach(fixGap)), 'p')] : []),
    ...L.map(i => h('div', { className: 'issue' }, stIcon(i.level), h('span', {}, i.text), id(i) || i.fix ? h('div', { className: 'act' }, i.door ? [btn('Wall it up', () => remove([i.door.id]), 's'), btn('Make it a door', () => commit(() => { Object.assign(i.door, { type: 'door', open: false, name: nextName(i.lp.openings, 'Door') }); }), 's')] : null, i.fix ? btn(i.plan ? 'Connect' : 'Close the gap', () => fix(i), 's') : null, id(i) ? btn('Select', () => select(id(i)), 's') : null) : null)),
    ...(V.length ? [hint1(V.length === 1 ? `One continuous air volume of ${show('vol', V[0].volume)}, ${V[0].open ? 'open to outdoors' : 'closed'}.` : `${V.length} separate air volumes: ${V.slice(0, 8).map(v => show('vol', v.volume) + (v.open ? ' (open)' : '')).join(', ')}.`)] : []));
}
function meshInfo() {
  const m = preview.mesh; if (m.tooBig) return [h('div', { className: 'issue' }, stIcon('error'), h('span', {}, preview.issues[0].text))]; let mn = Infinity, mx = 0, gr = 1, air = 0; m.owner.forEach(o => { if (o !== -2) air++; });
  m.f.forEach(f => { for (let i = 0; i + 1 < f.length; i++) { const a = f[i + 1] - f[i]; mn = Math.min(mn, a); mx = Math.max(mx, a); if (i) gr = Math.max(gr, a / (f[i] - f[i - 1]), (f[i] - f[i - 1]) / a); } });
  return [h('table', {}, [['Cells in the grid', `${m.n.join(' × ')} = ${m.N.toLocaleString('en-US')}`], ['Of which computed', air.toLocaleString('en-US')], ['Smallest / largest', `${fine(+mn.toFixed(4))} / ${fine(+mx.toFixed(4))}`], ['Largest ratio between neighbours', num(gr, 2)]].map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b)))), air > 120000 ? hint1('Above 120,000 cells the simulation runs well below real-time smoothness.') : null].filter(Boolean);
}

// ------------------------------------------------------------------ properties (right panel, Model module)
function renderRhead() { $('#rhead').replaceChildren(seg(rtab, { props: 'Properties', monitor: 'Monitor' }, k => { rtab = k; renderProps(); renderMonitor(true); }), icb('x', 'Close', () => openPanel('right', false))); $('#props').hidden = rtab !== 'props'; $('#monitor').hidden = rtab !== 'monitor'; }
function renderProps() { renderRhead(); if (rtab !== 'props') return; const c = $('#props'); c.replaceChildren(h('div', { className: 'sec' }, props().flat(9).filter(Boolean))); }
// Menu of materials, by use; extra: first entry of a mixed selection
function matPick(v, set, extra) { const s = h('select', { onchange: e => commit(() => set(e.target.value)) }, extra ? h('option', { value: '' }, extra) : null, MATERIAL_GROUPS.map(([t, L]) => h('optgroup', { label: t }, L.map(k => h('option', { value: k }, MATERIALS[k].name))))); s.value = v; return s; }
const matSel = (o, k = 'material') => field('Material', matPick(o[k], v => { if (v === 'custom') { const q = solidProps({ ...o, size: o.size || [1, 1, o.t || 0.2] }); o.k = +q.k.toPrecision(3); o.rho = q.rho; o.cp = q.cp; } o[k] = v; }), true);
const matInfo = (o, size) => { if (o.material === 'custom') return [field('Conductivity', nin(o.k, 'W/m·K', v => { o.k = v; }, { min: 0 })), field('Density', nin(o.rho, 'kg/m³', v => { o.rho = v; }, { min: 1 })), field('Heat capacity', nin(o.cp, 'J/kg·K', v => { o.cp = v; }, { min: 1 }))]; const p = solidProps({ ...o, size }); return hint1(`λ ${num(p.k, p.k < 1 ? 3 : 1)} W/m·K${MATERIALS[o.material]?.U ? ' equivalent for this thickness' : ''}, ρ ${num(p.rho, 0)} kg/m³, cp ${num(p.cp, 0)} J/kg·K`); };
const hSel = o => [field('Coefficient h with the air (W/m²·K)', pickv(o.hMode || 'auto', names(H_PRESETS), v => { o.hMode = v; }), true), o.hMode === 'custom' ? field('Value of h', nin(o.hVal, 'W/m²K', v => { o.hVal = v; }, { min: 0 })) : null];
const title = (id, e) => h('div', { className: 'pt' }, h('input', { className: 'txt', value: nameOf(id), disabled: !e || e.name === undefined, 'aria-label': 'Name', onchange: q => commit(() => { e.name = q.target.value || e.name; }) }));
const surfList = id => { const K = faceKeys(id), all = [...new Set([...K, ...Object.keys((find(id).type !== 'room' && find(id).e.faces) || {})])]; return K.length ? [h4('Surfaces'), all.map(k => { const c = getCond(id, k); return h('button', { className: 'surf', style: `--c:${c ? condColor(c) : '#d6dee4'}`, onclick: () => select(id, false, false, k) }, h('i'), faceName(id, k), h('small', {}, c ? condText(c) : 'no condition')); })] : []; };
const groupSel = e => { const s = section(e.id), G = scene.groups.filter(g => g.section === s && g.id !== e.id && !members(e.id).includes(g.id)); return G.length ? field('Group', pickv((e.parent !== undefined && find(e.id).type === 'group' ? e.parent : e.group) || '', { '': 'None', ...Object.fromEntries(G.map(g => [g.id, g.name])) }, v => setParent(e.id, v || null))) : null; };
const active = e => tick('Included in the simulation', !e.disabled, v => commit(() => { e.disabled = !v; }));
const actions = (...a) => h('div', { className: 'row' }, a);
function props() {
  if (!sel.ids.length) return [h('p', { className: 'hint', style: 'padding-top:14px' }, 'Select something in the plan, the 3D view or the tree to edit it.'), h4('Good to know'), hint1('Plan: select an element, then click an orange dimension to type its value.'), hint1('3D: click a selected object again, or use Surfaces, to pick one of its faces and give it a condition.'), btn('House settings', () => select('house'))];
  if (sel.ids.length > 1) return propsMany(); const id = oneId(), f = find(id), e = f.e; if (sel.face) return propsFace(id, sel.face); const p = P();
  if (f.type === 'house') return [title(id), h4('Levels'), [...scene.levels].reverse().map(l => h('button', { className: 'surf', style: '--c:#1d2b36', onclick: () => select(`level:${l.id}`) }, h('i'), l.name, h('small', {}, `floor at ${fL(l.z)}`))), btn('Add a level', () => levelMenu(true)),
    h4('Insulation and air tightness'), h('div', { className: 'grid2' }, Object.entries(QUALITY).map(([k, q]) => h('button', { className: 'b', style: `--c:${{ high: '#157f3c', standard: '#8fb339', old: '#e8890c', bad: '#c22525' }[k]}`, onclick: () => { commit(() => applyQuality(scene, k)); toast(`${q.name}: walls, windows, doors, floor, roof and leaks updated.`); } }, q.name))), hint1('Sets the outside walls, windows, doors, ground floor, roof and air leaks of the whole house in one go. Everything stays editable piece by piece.')];
  if (f.type === 'level') { const i = scene.levels.indexOf(e), up = above(scene, e), M = maps[e.id]; return [title(id, e), field('Altitude of the floor', nin(e.z, 'm', v => setAltitude(scene, e, v))), field('Wall height', nin(p.height, 'm', v => setHeight(scene, e, v), { min: 0.5, max: 12 })), hint1(up ? `${up.name} sits ${fL(up.z - e.z)} higher, its floor ${fL(slabOf(up))} thick. Changing this height moves the levels above.` : i ? 'Altitude is measured at the top of the floor. Levels above move together.' : 'The ground is at altitude 0. A floor below it is in contact with the ground.'),
    ...[['wall', 'Exterior walls', w => M.ext.has(w.id)], ['partition', 'Partitions', w => !M.ext.has(w.id)]].flatMap(([k, t, fn]) => [h4(t), field('Thickness', nin(p[k].t, 'm', v => { p[k].t = v; p.walls.filter(fn).forEach(w => { w.t = v; }); }, { min: 0.01, max: 2 })), field('Material', matPick(p[k].material, v => { p[k].material = v; p.walls.filter(fn).forEach(w => { w.material = v; }); }), true)]), hint1('Applied to the walls of this level and to the next ones you draw here.'),
    h4('Floor and roof'), actions(btn('Edit floor', () => select(`slab:${e.id}`)), btn('Edit roof', () => select(`roof:${e.id}`))), up && !C.objects.some(o => o.id === `roof:${e.id}`) ? hint1(`Fully covered by ${up.name}: no roof of its own.`) : null, stairsOf(e), btn('Add a level', () => levelMenu(true)), multi() ? btn('Delete this level', () => dropLevel(e), 'd') : null]; }
  if (f.type === 'slab' || f.type === 'roof') return [title(id), tick('Present', e.on, v => commit(() => { e.on = v; })), field('Thickness', nin(e.t, 'm', v => { if (f.type === 'slab') setSlab(scene, f.l, v); else e.t = v; }, { min: 0.01, max: 2 })), matSel(e), matInfo(e, [9, 9, e.t]), hSel(e), surfList(id), hint1(f.type === 'slab' ? 'To heat the floor of one room, select that room.' : 'The ceiling of each room is edited from the room.')];
  if (f.type === 'room') { const a = f.a, b = a.box, rect = Math.abs(a.area - (b[2] - b[0]) * (b[3] - b[1])) < 0.02, D = plan.dimsFor(id); return [title(id, e), hint1(`${show('area', a.area, 2)} inside, ${show('vol', a.area * p.height)}`), rect && D.length === 2 ? h('div', { className: 'row' }, nin(D[0].v, 'width m', v => D[0].raw(v), { min: 0.3 }), nin(D[1].v, 'depth m', v => D[1].raw(v), { min: 0.3 })) : null, surfList(id), h4('Internal gains'), field('Heat released in the air', nin(e.gain || 0, 'W', v => { e.gain = v; })), hint1('People, appliances, lighting. Spread over the lower part of the room.'), h4('Walls'), h('div', { className: 'row', style: 'flex-wrap:wrap' }, a.walls.map(w => btn(nameOf(w), () => select(w), 's')))]; }
  if (f.type === 'dim') return [title(id), hint1('Drag the line to move it. If both ends are wall corners, click its value to change the distance.'), btn('Delete', () => remove(), 'd')];
  if (f.type === 'wall') { const g = geo(p, e), [a, b] = clearEnds(p, e); return [title(id, e), field('Inside length', nin(g.L - a - b, 'm', v => { setLength(p, e, Math.max(0.1, v + a + b)); cleanup(p); }, { min: 0.05 })), field('Thickness', nin(e.t, 'm', v => { e.t = v; }, { min: 0.01, max: 2 })), field('Height', nin(e.h, 'm', v => { e.h = v; }, { empty: true, min: 0.05, ph: edit('len', p.height) })), matSel(e), matInfo(e, [9, e.t, 9]), hSel(e), surfList(id),
    h4('Add to this wall'), actions(btn('Door', () => { setSub('plan'); tool('door'); }), btn('Window', () => { setSub('plan'); tool('window'); })), btn('Split in two', () => commit(() => { const n = splitWall(p, e, g.L / 2); if (n) sel = { ids: [n.id], face: null }; })), hint1('Splitting lets each half have its own material or conditions. Drag the new node to move the limit.'), field('Initial temperature', nin(e.T0, '°C', v => { e.T0 = v; }, { empty: true, ph: 'auto' })), groupSel(e), active(e), btn('Delete', () => remove(), 'd')]; }
  if (f.type === 'opening') { const w = p.walls.find(q => q.id === e.wall), fitted = k => v => { e[k] = v; cleanup(p); }; return [title(id, e), field('Type', (() => { const s = h('select', { id: 'otype', onchange: q => setOpeningType(p, e, q.target.value) }, Object.entries(OPENINGS).map(([k, d]) => h('option', { value: k }, d.name))); s.value = e.type; return s; })(), true), e.type !== 'opening' ? seg(e.open ? 'open' : 'closed', { closed: 'Closed', open: 'Open' }, k => commit(() => { e.open = k === 'open'; })) : null, field('Width', nin(e.w, 'm', fitted('w'), { min: 0.1 })), field('Height', nin(e.h, 'm', v => { e.h = v; }, { min: 0.1 })), field('Height above floor', nin(e.sill, 'm', v => { e.sill = v; }, { min: 0 })), field('Distance from wall start', nin(e.s - e.w / 2 - clearEnds(p, w)[0], 'm', v => { e.s = v + e.w / 2 + clearEnds(p, w)[0]; cleanup(p); })), e.type !== 'opening' && !e.open ? [matSel(e), matInfo(e, [e.w, w.t, e.h]), hSel(e)] : null, e.type === 'door' ? field('Swing (drawing only)', pickv(String(e.flip || 0), { 0: 'Left, in', 1: 'Right, in', 2: 'Left, out', 3: 'Right, out' }, v => { e.flip = +v; })) : null, leakBox(e), surfList(id), hint1(A.side[w.id] && A.side[w.id].out ? 'When open, air flows between the room and outdoors.' : 'When open, air flows between the two rooms.'), btn(`Wall: ${w.name}`, () => select(w.id), 's'), actions(btn('Duplicate', () => duplicate()), btn('Delete', () => remove(), 'd'))]; }
  if (f.type === 'group') { const M = members(id), off = k => !!e[k]; return [title(id, e), hint1(`${M.length} item${M.length === 1 ? '' : 's'}.`), groupSel(e), tick('Visible', !off('hidden'), v => commit(() => { e.hidden = !v; })), active(e), e.section === 'objects' ? [h4('Move the whole group'), moveBox(M), btn('Save as component', saveComponent)] : null, ...batch(M), btn('Select all items', () => { sel = { ids: M.filter(i => find(i).type !== 'group'), face: null }; renderAll(); view.select(null, null, sel.ids); plan.draw(); }), actions(btn('Ungroup', () => commit(() => { for (const i of [...scene.groups.filter(g => g.parent === id).map(g => g.id), ...M.filter(i => find(i).e.group === id)]) setParent(i, e.parent || null); scene.groups = scene.groups.filter(g => g.id !== id); sel = { ids: [], face: null }; })), btn('Duplicate', () => duplicate()), btn('Delete', () => remove(), 'd'))]; }
  return propsObject(e);
}
// Air leak around a closed door or window
function leakBox(e) {
  if (e.open || e.type === 'opening') return []; const k = e.leak || { mode: 'none', where: 'frame' }, put = o => { e.leak = { ...k, ...o }; }, a = leakArea(k, e.w, e.h);
  return [h4('Air leak'), field('Seals', pickv(k.mode, Object.fromEntries(Object.entries(LEAKS).map(([q, l]) => [q, l.a ? `${l.name} (${l.a} cm²/m)` : l.name])), v => put({ mode: v, gap: k.gap || 0.002 })), true), k.mode === 'none' ? null : field('Where', pickv(k.where || 'frame', { frame: 'All around the frame', bottom: 'Along the bottom', top: 'Along the top' }, v => put({ where: v })), true), k.mode === 'gap' ? field('Width of the gap', nin(k.gap || 0.002, 'm', v => put({ gap: v }), { min: 0, max: 0.05 })) : null,
    a ? hint1(`Equivalent to a ${num(a * 1e4, a < 1e-3 ? 1 : 0)} cm² hole, about ${show('flow', a * Math.sqrt(2 * 4 / 1.2))} under 4 Pa. The flow follows the wind and the chimney effect; read it in Monitor while it runs.`) : null];
}
// Connections of a level with the next one
function stairsOf(l) {
  const up = above(scene, l), dn = below(scene, l), L = scene.objects.filter(o => o.kind === 'stairs' && o.link && !o.disabled), to = q => L.filter(o => levelOf(scene, o) === q);
  return [h4('Connections'), up ? (to(l).length ? to(l).map(o => h('button', { className: 'surf', style: '--c:#8a6a44', onclick: () => select(o.id) }, h('i'), o.name, h('small', {}, `up to ${up.name}`))) : hint1(`No stairs to ${up.name}: the two levels only exchange heat through the floor.`)) : null, dn ? to(dn).map(o => h('button', { className: 'surf', style: '--c:#8a6a44', onclick: () => select(o.id) }, h('i'), o.name, h('small', {}, `down to ${dn.name}`))) : null,
    up ? actions(btn('Add stairs up', () => { setSub('plan'); addItem(libItem('Stairs')); }), btn('Add floor opening', () => { setSub('plan'); addItem(libItem('Floor opening')); })) : null];
}
const libItem = n => LIBRARY.flatMap(c => c[1]).find(i => i.n === n);
function dropLevel(l) { const n = scene.objects.filter(o => o.level === l.id).length; commit(() => { removeLevel(scene, l); sel = { ids: [], face: null }; }); toast(`${l.name} deleted${n ? ` with its ${n} object${n > 1 ? 's' : ''}` : ''}. Undo brings it back.`); levelBar(); plan.fit(); }
let step = 0.1;
function moveBox(M) { const mv = (x, y, z) => commit(() => M.filter(movable).forEach(i => { const o = find(i).e; o.pos = [r3(o.pos[0] + x * step), r3(o.pos[1] + y * step), r3(o.pos[2] + z * step)]; })); return h('div', { className: 'row', style: 'flex-wrap:wrap' }, [['−X', -1, 0, 0], ['+X', 1, 0, 0], ['−Y', 0, -1, 0], ['+Y', 0, 1, 0], ['Down', 0, 0, -1], ['Up', 0, 0, 1]].map(([t, ...d]) => btn(t, () => mv(...d), 's')), lenBox(step, 'step', v => { step = v || 0.1; }, 'Step')); }
function batch(ids) { // edits shared by several elements
  const E = ids.map(i => find(i)).filter(Boolean), M = E.filter(f => f.e.material !== undefined), W = E.filter(f => f.type === 'wall'), out = [], same = (L, k) => L.every(f => f.e[k] === L[0].e[k]) ? L[0].e[k] : '';
  if (M.length) out.push(field('Material for all', matPick(same(M, 'material'), v => { if (v && v !== 'custom') M.forEach(f => { f.e.material = v; }); }, 'Mixed'), true));
  if (W.length) out.push(field('Thickness for all', nin(same(W, 't'), 'm', v => W.forEach(f => { f.e.t = v; }), { min: 0.01, ph: 'mixed' })), field('Height for all', nin(same(W, 'h'), 'm', v => W.forEach(f => { f.e.h = v; }), { empty: true, min: 0.05, ph: 'house' }))); const O = E.filter(f => f.type === 'opening' && f.e.type !== 'opening'); if (O.length) out.push(actions(btn('Close all', () => commit(() => O.forEach(f => { f.e.open = false; }))), btn('Open all', () => commit(() => O.forEach(f => { f.e.open = true; }))))); return out;
}
// Type of one or several objects. During a run, the calculation carries on with the new object.
const typeMemo = new Map();
function setType(ids, name) {
  const live = running && sim.sig === sig, search = seeking; commit(() => { for (const id of ids) { if (!typeMemo.has(id)) typeMemo.set(id, {}); const f = find(id); retype(f.e, name, scene.objects, typeMemo.get(id), levelOf(scene, f.e).plan.height); } sel.face = null; }); carryOn(live, search);
}
function setOpeningType(p, e, type) { const live = running && sim.sig === sig, search = seeking; commit(() => { retypeOpening(p, e, type); sel.face = null; }); carryOn(live, search); }
function carryOn(live, search) { if (live && sim.sig !== sig && !C.empty) { search ? seek(true) : start(false, true); $('#toast').hidden = true; } }
function typeSel(ids) {
  const T = new Set(ids.map(i => typeOf(find(i).e).n)), one = T.size === 1 ? [...T][0] : '', s = h('select', { id: 'otype', onchange: e => e.target.value && setType(ids, e.target.value) }, one ? null : h('option', { value: '' }, 'Several types'), LIBRARY.map(([t, L]) => h('optgroup', { label: t }, L.map(i => h('option', { value: i.n }, i.n))))); s.value = one; return field('Type', s, true);
}
function propsMany() { const O = spread(sel.ids).filter(movable); return [h('p', { style: 'padding-top:14px;margin:0;font-weight:700;font-size:16px' }, `${sel.ids.length} items selected`), O.length ? typeSel(O) : null, ...batch(spread(sel.ids)), btn('Group', makeGroup, 'p'), sel.ids.some(movable) ? [h4('Move'), moveBox(spread(sel.ids)), btn('Save as component', saveComponent)] : null, tick('Included in the simulation', sel.ids.every(i => !find(i).e.disabled), v => commit(() => sel.ids.forEach(i => { find(i).e.disabled = !v; }))), actions(btn('Duplicate', () => duplicate()), btn('Delete', () => remove(), 'd'))]; }
function propsFace(id, key) {
  const c = getCond(id, key), out = outside(id, key), f = find(id), o = f.e, set = k => v => { c[k] = v; }, can = { '': 'None', temp: COND.temp[0], power: COND.power[0], flux: COND.flux[0], conv: COND.conv[0], adiabatic: COND.adiabatic[0], ...(out ? {} : { supply: COND.supply[0], extract: COND.extract[0], ...(f.type === 'wall' && f.m.side[id].out || (f.type === 'room' && key === 'ceil') ? { leak: COND.leak[0] } : {}) }) };
  const L = [h('button', { className: 'back', onclick: () => select(id) }, `‹ ${nameOf(id)}`), h('b', { style: 'font-size:16px' }, faceName(id, key)), field('Condition on this surface', pickv(c ? c.type : '', can, t => setCond(id, key, t ? { T: t === 'conv' ? scene.env.T : 28, q: 50, P: 500, hMode: t === 'conv' ? (out ? 'ext' : 'wallInt') : 'auto', h: 10, airT: !out, v: 0.5, auto: true, area: 0.005, ...(c || {}), type: t } : null)), true)];
  if (!c) L.push(hint1(out ? 'Without a condition, this surface exchanges heat with the outdoor air or the ground, as set in Simulation.' : 'Without a condition, this surface exchanges heat with the air of the room through its coefficient h.'));
  else if (c.type === 'temp') L.push(field('Temperature', nin(c.T, '°C', set('T'))), hint1('Underfloor heating, heated wall, chilled ceiling…'));
  else if (c.type === 'power') L.push(field('Total power', nin(c.P, 'W', set('P'))), hint1('Spread evenly over the surface. Negative values cool.'));
  else if (c.type === 'flux') L.push(field('Flux', nin(c.q, 'W/m²', set('q'))), hint1('For example the sun on a facade or through a window.'));
  else if (c.type === 'conv') L.push(tick(out ? 'Use the outdoor temperature' : 'Use the computed air temperature', c.airT, v => commit(() => { c.airT = v; })), c.airT ? null : field('Fluid temperature', nin(c.T, '°C', set('T'))), field('Coefficient h (W/m²·K)', pickv(c.hMode || 'auto', names(H_PRESETS), set('hMode')), true), c.hMode === 'custom' ? field('Value of h', nin(c.h, 'W/m²K', set('h'), { min: 0 })) : null);
  else if (c.type === 'adiabatic') L.push(hint1('No heat crosses this surface.'));
  else if (c.type === 'leak') L.push(field('Leakage area', nin(+(c.area * 1e4).toFixed(2), 'cm²', v => { c.area = v * 1e-4; }, { min: 0 })), hint1('A hole or cracks towards outdoors, spread over this surface: vent, cable passage, poor joints.'));
  else if (c.type === 'supply') L.push(field('Air speed', nin(c.v, 'm/s', set('v'), { min: 0, max: 20 })), field('Air temperature', nin(c.T, '°C', set('T'))), hint1('Blows air into the room through the whole surface. The air must be able to leave: an extract surface, or an open door or window.'));
  else if (c.type === 'extract') L.push(tick('Balance the supplied air automatically', c.auto, v => commit(() => { c.auto = v; })), c.auto ? null : field('Air speed', nin(c.v, 'm/s', set('v'), { min: 0, max: 20 })));
  if (f.type === 'object' && /^[xyz]/.test(key) && o.kind !== 'probe') L.push(h4('Position of this surface'), actions(btn('Move to align', () => { setSub('3d'); align(false); }), btn('Stretch to align', () => { setSub('3d'); align(true); })), hint1('Then click the surface of another object. You can also drag this surface in the 3D view to resize the object.'));
  return L;
}
function propsObject(o) {
  const s = k => v => { o[k] = v; }, out = [title(o.id, o), typeSel([o.id])], up = o.kind === 'probe' ? 0 : o.size[2] / 2;
  out.push(h4('Position'), h('div', { className: 'row' }, nin(o.pos[0], 'X m', v => { o.pos[0] = v; }, { aria: 'X' }), nin(o.pos[1], 'Y m', v => { o.pos[1] = v; }, { aria: 'Y' })), field('Height above floor', nin(o.pos[2] - up, 'm', v => { o.pos[2] = v + up; })));
  if (o.kind !== 'probe') { out.push(h4('Size'), trio(o.size, o.kind === 'stairs' ? ['run', 'W', 'H'] : ['W', 'D', 'H'], (i, v) => { if (i === 2) o.pos[2] += (v - o.size[2]) / 2; o.size[i] = v; }, { min: 0.005, len: true }), o.kind === 'stairs' || isStandard(o) ? null : btn('Use the usual size', () => commit(() => standardSize(o, levelOf(scene, o).plan.height)), 's'), o.shape !== 'sphere' ? field('Rotation', nin(o.rotZ || 0, '°', s('rotZ'), { min: -360, max: 360 })) : null); if (o.kind !== 'stairs') out.push(field('Shape', pickv(o.shape, { box: 'Box', cyl: 'Cylinder', sphere: 'Sphere' }, s('shape')))); if (o.shape === 'cyl') out.push(field('Axis', pickv(o.axis || 'z', { x: 'Width', y: 'Depth', z: 'Vertical' }, s('axis')))); }
  if (o.kind === 'stairs') {
    const l = levelOf(scene, o), up = above(scene, l), hole = o.detail === 'hole'; out.push(h4('Connection'), tick(up ? `Connect ${l.name} to ${up.name}` : 'Connect to the level above', o.link, v => commit(() => { o.link = v; })));
    if (o.link) out.push(up ? hint1(`Pierces the floor of ${up.name} over its whole length, so air and heat move between the levels. Its height (${fL(up.z - l.z)}) follows the altitudes.`) : hint1('There is no level above yet. Add one and the stairs will connect to it.'), up ? null : btn('Add a level', () => levelMenu(true)), field('Representation', pickv(o.detail || 'simple', { simple: 'Simplified (faster)', full: 'Every step', hole: 'Opening only' }, s('detail')), true));
    if (!hole) out.push(h4('Steps'), field('Number of steps', nin(o.steps, '', v => { o.steps = Math.max(1, Math.round(v)); }, { min: 1, max: 60 })), tick('Open underneath', o.open, v => commit(() => { o.open = v; })), hint1(`Rise ${fine(+(o.size[2] / o.steps).toFixed(3))}, tread ${fine(+(o.size[0] / o.steps).toFixed(3))}.`), matSel(o), hSel(o), surfList(o.id));
  }
  if (o.kind === 'solid') { out.push(h4('Heat'), field('Behaviour', pickv(o.thermal, { free: 'Passive (conducts and stores)', temp: 'Fixed temperature', power: 'Heating power' }, s('thermal')), true)); if (o.thermal === 'temp') out.push(field('Temperature', nin(o.T, '°C', s('T')))); else out.push(field('Initial temperature', nin(o.T0, '°C', s('T0'), { empty: true, ph: 'auto' }))); if (o.thermal === 'power') out.push(field('Total power', nin(o.P, 'W', s('P')))); out.push(matSel(o), matInfo(o, o.size), hSel(o), surfList(o.id)); }
  if (o.kind === 'fan') { const d = (a, e, t) => btn(t, () => commit(() => { o.az = a; o.el = e; }), 's'); out.push(h4('Air flow'), field('Speed', nin(o.speed, 'm/s', s('speed'), { min: 0, max: 30 })), h('div', { className: 'row' }, d(90, 0, 'Front'), d(-90, 0, 'Back'), d(180, 0, 'Left'), d(0, 0, 'Right')), h('div', { className: 'row' }, d(90, 90, 'Up'), d(90, -90, 'Down')), field('Tilt', nin(o.el, '°', s('el'), { min: -90, max: 90 })), field('Angle in plan', nin(o.az, '°', s('az'))), field('Maximum pressure', nin(o.dpMax, 'Pa', s('dpMax'), { min: 0.1 })), tick('Set the temperature of the blown air', o.tempOn, v => commit(() => { o.tempOn = v; }))); if (o.tempOn) out.push(field('Blown air', nin(o.T, '°C', s('T')))); }
  if (o.kind === 'heat') out.push(h4('Heat'), field('Power', nin(o.P, 'W', s('P'))), hint1('Warms the air of this volume without blocking it. Seated person 90 W, computer 100 W, cooking 1,500 W.'));
  if (o.kind === 'opening') out.push(hint1('Cuts through the solid parts listed before it. For doors and windows in walls, use the plan tools.'));
  if (o.kind === 'refine') out.push(field('Cell size', nin(o.cell, 'm', s('cell'), { min: 0.005 }))); else if (o.kind !== 'probe') out.push(field('Local cell size', nin(o.localCell || null, 'm', s('localCell'), { empty: true, min: 0.005, ph: 'auto' })));
  if (multi()) out.push(field('Level', pickv(levelOf(scene, o).id, Object.fromEntries([...scene.levels].reverse().map(l => [l.id, l.name])), v => { o.level = v; scene.level = v; })));
  out.push(groupSel(o), active(o), btn('Save as component', saveComponent), actions(btn('Duplicate', () => duplicate()), btn('Delete', () => remove(), 'd'))); return out;
}

// ------------------------------------------------------------------ simulation and results panels
// Mesh levels with the number of cells and cell size they give on this model. Time is relative to Medium:
// more cells per step, and smaller cells need shorter steps.
let lvKey = '', lvRows = null;
function meshLevels() {
  const k = geoSig({ ...C, mesh: { ...C.mesh, level: 0, size: 0, growth: 0, cells: 0, solidCells: 0 }, objects: C.objects.filter(o => o.src !== 'stairs' || o.kind === 'opening') });
  if (k !== lvKey) { lvKey = k; lvRows = Object.entries(MESH_LEVELS).map(([id, L]) => { const q = compile({ ...scene, mesh: { ...scene.mesh, level: id } }, maps).mesh; return { id, name: L.name, n: q.cells, s: q.size }; }); }
  const cN = MESH_LEVELS[scene.mesh.level] ? 0 : countCells(C), R = lvRows, M = R[2], m = scene.mesh, on = MESH_LEVELS[m.level] ? m.level : 'custom', row = (id, name, a, b, c) => h('button', { role: 'radio', 'aria-checked': String(on === id), onclick: () => { if (on !== id) commit(() => { if (id === 'custom') Object.assign(m, { size: C.mesh.size, growth: C.mesh.growth, solidCells: C.mesh.solidCells }); m.level = id; }); } }, h('b', {}, name), h('span', {}, a), h('span', {}, b), h('span', {}, c));
  return h('div', { className: 'mlev', role: 'radiogroup', 'aria-label': 'Mesh level' }, h('div', { className: 'mh' }, ['Level', 'Cells', 'Cell size', 'Time'].map(t => h('span', {}, t))), R.map(r => { const t = r.n / M.n * M.s / r.s; return row(r.id, r.name, num(r.n / 1000, 0) + 'k', fine(r.s), '×' + num(t, t < 0.95 ? 1 : t < 9.5 ? 1 : 0)); }), row('custom', 'Custom', cN ? num(cN / 1000, 0) + 'k' : '–', on === 'custom' ? fine(m.size) : '–', cN ? '×' + num(cN / M.n * M.s / m.size, 1) : ''), hint1('Cell sizes are worked out for this model. Time is the computing time compared with Medium. Walls, doors and furniture always get finer cells around them.'));
}
function panelSim() {
  const s = scene.solver, m = scene.mesh, v = scene.env, S = (o, k) => x => { o[k] = x; }, D = scene.domain;
  const bc = k => { const b = D.bounds[k], t = b.type, r = [field(SIDES[k], pickv(t, { adiabatic: 'Adiabatic', conv: 'Convection', temp: 'Temperature', flux: 'Heat flux', open: 'Open', inlet: 'Incoming air', slip: 'Symmetry' }, S(b, 'type')))]; if (t === 'conv') { r.push(field('Coefficient h (W/m²·K)', pickv(b.hMode, names(H_PRESETS), S(b, 'hMode')), true)); if (b.hMode === 'custom') r.push(field('Value of h', nin(b.h, 'W/m²K', S(b, 'h'), { min: 0 }))); } if (['conv', 'temp', 'open', 'inlet'].includes(t)) r.push(field(t === 'temp' ? 'Temperature' : 'Outside temperature', nin(b.T, '°C', S(b, 'T')))); if (t === 'inlet') r.push(field('Incoming speed', nin(b.v, 'm/s', S(b, 'v'), { min: 0, max: 30 }))); if (t === 'flux') r.push(field('Incoming flux', nin(b.q, 'W/m²', S(b, 'q')))); return h('div', { className: 'bc' }, r); };
  return [head('Simulation', 'left'),
    sect('Calculation', h('div', { className: 'row' }, btn('Run in real time', () => start())), hint1('Follows the warm-up minute by minute: how long it takes, how the air moves.'), h('div', { className: 'row' }, btn('Find equilibrium', () => seek())), hint1('Goes straight to the state reached after a very long time: final temperatures and heating need. It does not tell how long the warm-up takes.')),
    sect('Mesh', meshLevels(), ...(MESH_LEVELS[m.level] ? [] : [field('Cell size', nin(m.size, 'm', S(m, 'size'), { min: 0.01, max: 2 })), field('Cells across walls', nin(m.solidCells, '', x => { m.solidCells = Math.round(x); }, { min: 1, max: 12 })), field('Largest growth', nin(m.growth, '', S(m, 'growth'), { min: 1.05, max: 4 }))]), field('Merge gaps under', nin(m.tol, 'm', x => { m.tol = x; }, { min: 1e-4, max: 0.2 })), h('div', { id: 'meshinfo' }), tick('Show the mesh on the slices', view.opt.mesh, x => { view.opt.mesh = x; view.setMode(mode); }), btn('Add a refinement zone', () => { setMode('model'); addItem(LIBRARY[5][1][1]); })),
    sect('Environment', house() ? [field('Outdoor temperature', nin(v.T, '°C', S(v, 'T'))), field('Outdoor coefficient h (W/m²·K)', pickv(v.hMode, names(H_PRESETS), S(v, 'hMode')), true), v.hMode === 'custom' ? field('Value of h', nin(v.h, 'W/m²K', S(v, 'h'), { min: 0 })) : null, field('Under the slab', pickv(v.ground, { temp: 'Ground', air: 'Outdoor air', adiabatic: 'Adiabatic' }, S(v, 'ground'))), v.ground === 'temp' ? field('Ground temperature', nin(v.groundT, '°C', S(v, 'groundT'))) : null, h4('Wind and air leaks'), field('Wind speed', nin(v.wind || 0, 'm/s', S(v, 'wind'), { min: 0, max: 40 })), v.wind > 0 ? field('Wind from', pickv(String(v.windFrom || 0), { 0: 'North (top of plan)', 45: 'North-east', 90: 'East', 135: 'South-east', 180: 'South', 225: 'South-west', 270: 'West', 315: 'North-west' }, x => { v.windFrom = +x; })) : null, field('Cracks in walls and roof', pickv(String(v.crack || 0), CRACKS[v.crack || 0] ? CRACKS : { ...CRACKS, [v.crack]: `${v.crack} cm²/m²` }, x => { v.crack = +x; }), true), hint1('Leaks around a door or window are set on that door or window. House settings can fill in everything at once.')] : [hint1('What happens on the other side of the box.'), Object.keys(SIDES).map(bc)],
      h4('Simulated volume'), seg(D.mode, { house: 'House from plan', box: 'Free box' }, k => commit(() => { D.mode = k; view.refit = true; })), D.mode === 'box' ? field('Size of the box', trio(D.size, ['X m', 'Y m', 'Z m'], (i, x) => { D.size[i] = x; }, { min: 0.05, max: 60 }), true) : null),
    sect('Solver', field('Thermal acceleration', pickv(String(s.accel), { 1: '×1 (exact time)', 2: '×2', 5: '×5', 10: '×10', 20: '×20', 50: '×50', 100: '×100', 200: '×200', 500: '×500', 2000: '×2,000', 5000: '×5,000' }, x => { s.accel = +x; })), hint1('A room takes hours to warm up. Heat advances faster than air here, without changing the final state. ×10 to ×50 follows the real evolution well; higher values are mostly for finding the equilibrium.'),
      field('Initial temperature', nin(scene.T0, '°C', x => { scene.T0 = x; })), tick('Walls already at equilibrium at the start', s.steadyWalls, x => commit(() => { s.steadyWalls = x; })), tick('Gravity (warm air rises)', s.gravity, x => commit(() => { s.gravity = x; })), hint1('Initial conditions apply at the next restart from zero. Everything else acts while it runs.')),
    sect('Advanced settings', field('Target CFL', nin(s.cfl, '', S(s, 'cfl'), { min: 0.05, max: 0.9 })), field('Maximum time step', nin(s.dtMax, 's', S(s, 'dtMax'), { min: 0.001, max: 5 })), field('Advection scheme', pickv(s.scheme, { tvd: 'TVD, 2nd order', upwind: 'Upwind, 1st order' }, S(s, 'scheme'))), field('Heat capacity of solids', pickv(String(s.solidInertia), { 1: 'Real', 10: 'Divided by 10', 100: 'Divided by 100' }, x => { s.solidInertia = +x; })), tick('Turbulence (Smagorinsky)', s.turbulence, x => commit(() => { s.turbulence = x; })), hint1('The time step adjusts itself. A step that breaks the criteria is rejected and computed again.'))];
}
function panelResults() {
  const o = view.opt, set = (k, v) => { o[k] = v; view.applyOpt(); }, rg = (v, f, a = 0, b = 1, st = 0.005) => h('input', { type: 'range', min: a, max: b, step: st, value: v, oninput: e => f(+e.target.value) }), F = FIELDS[o.field], M = sim.C || C;
  const slice = d => { const L = M.domain[d], at = v => fL(M.origin[d] + v * L), lab = h('span', { className: 'muted' }, at(o.pos[d])); return h('div', {}, h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, tick(['Slice across X', 'Slice across Y', 'Horizontal slice'][d], o.slices[d], v => { o.slices[d] = v; view.applyOpt(); view.upload(); toolbar(); }), lab), rg(o.pos[d], v => { o.pos[d] = v; lab.textContent = at(v); view.applyOpt(); })); };
  return [head('Results', 'left'), !sim.rep ? h('p', { className: 'hint', style: 'padding-top:12px' }, 'Press Run to see the air move.') : null, arSection(),
    sect('Displayed field', field('Quantity', (() => { const s = h('select', { onchange: e => { o.auto = true; o.zMode = 'share'; view.setField(e.target.value); renderLeft(); } }, Object.entries(FIELDS).map(([k, f]) => h('option', { value: k }, f.name))); s.value = o.field; return s; })(), true), field('Colours', (() => { const s = h('select', { onchange: e => { o.map = e.target.value; view.applyOpt(); scaleCss(); } }, Object.entries(MAPS).map(([k, f]) => h('option', { value: k }, f.name))); s.value = o.map || F.map; return s; })()), tick('Automatic scale', o.auto, v => { o.auto = v; if (!v) [o.lo, o.hi] = view.range.map(q => fieldFrom(F, +fieldTo(F, q).toFixed(F.digits))); view.upload(); renderLeft(); }),
      !o.auto ? h('div', { className: 'row' }, ['lo', 'hi'].map(k => h('div', { className: 'u' }, h('input', { type: 'text', inputMode: 'decimal', value: String(+fieldTo(F, o[k]).toFixed(3)), 'aria-label': k === 'lo' ? 'Minimum' : 'Maximum', onchange: e => { const v = parse(F.q || null, e.target.value); if (Number.isFinite(v)) { o[k] = v; view.upload(); } } }), h('span', {}, fieldUnit(F))))) : null),
    sect('Slices', slice(0), slice(1), slice(2), multi() ? h('div', { className: 'row', style: 'flex-wrap:wrap' }, [...scene.levels].reverse().map(l => btn(l.name, () => { o.slices[2] = true; o.pos[2] = Math.min(1, Math.max(0, (l.z + 1.2 - M.origin[2]) / M.domain[2])); view.applyOpt(); view.upload(); toolbar(); renderLeft(); }, 's'))) : null, field('Opacity', rg(o.opacity, v => set('opacity', v), 0.1, 1)), tick('Smooth between cells', o.smooth, v => set('smooth', v)), tick('Show the mesh', o.mesh, v => set('mesh', v))),
    sect('Hot and cold zones', tick(`Show the ${o.field === 'T' ? 'hottest and coldest' : 'highest and lowest'} zones in 3D`, o.zones, v => { set('zones', v); toolbar(); renderLeft(); }),
      ...(o.zones ? [seg(o.zMode, { share: 'Share of the air', value: 'By value' }, k => { if (k === 'value' && view.zoneStats) { o.zHi = view.zoneStats[0].thr; o.zLo = view.zoneStats[1].thr; } set('zMode', k); renderLeft(); }),
        ...(o.zMode === 'share' ? [['zHot', o.field === 'T' ? 'Hottest' : 'Highest'], ['zCold', o.field === 'T' ? 'Coldest' : 'Lowest']].map(([k, t]) => { const lab = h('span', { className: 'muted' }, num(o[k], 0) + ' %'); return h('div', {}, h('div', { style: 'display:flex;justify-content:space-between' }, t, lab), rg(o[k], v => { lab.textContent = num(v, 0) + ' %'; set(k, v); }, 0, 50, 1)); })
          : [['zHi', 'Above'], ['zLo', 'Below']].map(([k, t]) => field(t, h('div', { className: 'u' }, h('input', { type: 'text', inputMode: 'decimal', value: String(+fieldTo(F, o[k]).toFixed(2)), onchange: e => { const v = parse(F.q || null, e.target.value); if (Number.isFinite(v)) set(k, v); } }), h('span', {}, fieldUnit(F)))))),
        field('Opacity', rg(o.zOpacity, v => set('zOpacity', v), 0.1, 1)), hint1('Percentages are shares of the air volume of the whole house. Zones follow the simulation live.')] : [])),
    sect('Cloud', tick('Show the whole volume as a cloud', o.cloud, v => { set('cloud', v); toolbar(); renderLeft(); }), ...(o.cloud ? [field('Density', rg(o.density, v => set('density', v), 0.05, 1)), field('Fade middle values', rg(o.focus, v => set('focus', v))), hint1('Fading the middle values makes the warm and cold air stand out. Works with the slices and the zones.')] : [])),
    sect('Air flow', tick('Animated air trails', o.part, v => { set('part', v); toolbar(); }), field('Number of trails', rg(o.nPart, v => { o.nPart = v; if (view.m) view.initParticles(); }, 200, 5000, 100)), field('Animation speed', rg(o.partSpeed, v => { o.partSpeed = v; }, 0.2, 4, 0.1)), tick('Arrows on the slices', o.vec, v => set('vec', v)), hint1('Without a slice, trails take the colour of the displayed field. Slow currents are sped up on screen so they stay visible; read real speeds on a slice.')),
    sect('Walls', tick('Colour the surface of solids', o.surf, v => set('surf', v)), field('Opacity of objects', rg(o.solids, v => set('solids', v)))),
    sect('Probes', hint1('Click a slice to read a value, then add a probe there.'), h('table', {}, scene.objects.filter(q => q.kind === 'probe').map(q => { const p = (sim.probes || []).find(x => x.id === q.id); return h('tr', {}, h('td', {}, q.name), h('td', { 'data-probe': q.id }, p ? fT(p.T) : '–')); })), btn('Export the curves (CSV)', exportCsv))];
}

// ------------------------------------------------------------------ monitor (right panel)
let cT, cP, lastR = 0;
function buildMonitor() { const a = h('div'), b = h('div'); $('#monitor').replaceChildren(h('div', { className: 'regime', id: 'regime' }), sect('Rooms', h('div', { id: 'roomT' })), sect('Checks', h('div', { id: 'checks' })), sect('Curves', a, b), sect('Power balance', h('div', { id: 'balance' })), sect('Between levels', h('div', { id: 'wells' }, hint1('Run the simulation to read the exchanges through the stairs.'))), sect('Air leaks', h('div', { id: 'leaks' }, hint1('Run the simulation to read the flows.')))); cT = new Chart(a, 'Temperatures', '°C'); cP = new Chart(b, 'Powers', 'W'); }
// Mean air temperature of each room, from the displayed field
let rcMesh = null, rcCell = null, rcList = null;
const roomMeans = d => rcCell.map(([p, w]) => { let s = 0, v = 0; for (let i = 0; i < p.length; i++) { s += d[5 * p[i]] * w[i]; v += w[i]; } return v ? s / v : NaN; });
// Cells of each room, on the given mesh
function roomIndex(m) {
  if (rcMesh !== m || rcList.sig !== sig) {
    rcMesh = m; rcList = []; rcList.sig = sig; rcCell = []; const O = m.origin, [nx, ny, nz] = m.n, c = m.f.map(f => Array.from({ length: f.length - 1 }, (_, i) => (f[i] + f[i + 1]) / 2));
    for (const l of scene.levels) for (const r of maps[l.id].rooms) { const e = l.plan.rooms.find(q => q.id === r.id); if (!e) continue; const p = [], w = [], kz = c[2].map((z, k) => [z + O[2], k]).filter(([z]) => z > l.z && z < l.z + l.plan.height).map(q => q[1]); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (inPoly(r.axis, c[0][i] + O[0], c[1][j] + O[1])) for (const k of kz) { const q = i + nx * (j + ny * k); if (m.owner[q] === -1) { p.push(q); w.push((m.f[0][i + 1] - m.f[0][i]) * (m.f[1][j + 1] - m.f[1][j]) * (m.f[2][k + 1] - m.f[2][k])); } } rcList.push({ name: e.name, lv: l.name }); rcCell.push([p, w]); }
  }
}
function renderRooms() {
  const box = $('#roomT'); if (!box || !open.Rooms) return; const m = sim.mesh, d = sim.data; if (!house() || !m || !d || !sim.C) { box.replaceChildren(hint1(house() ? 'Run the simulation to read the mean temperature of each room.' : 'Rooms come from the floor plan.')); return; }
  roomIndex(m);
  const T = roomMeans(d);
  box.replaceChildren(rcList.length ? h('table', {}, rcList.map((r, i) => h('tr', {}, h('td', {}, multi() ? `${r.name} (${r.lv})` : r.name), h('td', {}, Number.isFinite(T[i]) ? fT(T[i]) : '–')))) : hint1('No closed room in this plan.'));
}
// Name of a compiled element, with its level when there are several
function labeller() { const nm = new Map(sim.C.objects.map(o => [o.id, o])); return id => { const o = nm.get(id); if (!o) return '?'; const l = multi() && !['slab', 'roof'].includes(o.src) && scene.levels.find(q => q.id === o.lv); return l ? `${o.name} (${l.name})` : o.name; }; }
// Power of each source and exchange with outdoors of each element, by name (W)
function balanceLists(r) {
  const n = sim.ids.length, add = (M, k, w) => M.set(k, (M.get(k) || 0) + w), src = new Map(), los = new Map(), label = labeller();
  r.pow.forEach((w, i) => add(src, i < n ? label(sim.ids[i]) : i === n + 6 ? 'Outdoors' : house() ? (i === n + 4 ? 'Ground' : 'Outdoors') : 'Side ' + Object.values(SIDES)[i - n], w)); (r.loss || []).forEach((w, i) => add(los, i < n ? label(sim.ids[i]) : 'Other', w)); return { src, los };
}
// Part of a project file meant for other tools: grid, fields at cell centres, named balances. SI units, degrees Celsius.
async function exportBlock(st, g) {
  const N = st.N, [nx, ny, nz] = st.n, F = g.fields, pick = k => { const a = new Float32Array(N); for (let q = 0; q < N; q++) a[q] = F[5 * q + k]; return a; }, type = new Uint8Array(N);
  for (let q = 0; q < N; q++) type[q] = g.owner[q] === -1 ? 0 : g.owner[q] === -2 ? 2 : 1;
  const r = { ...st.rep, ...(st.end || {}) }, list = M => [...M].filter(q => Math.abs(q[1]) > 0.05).map(([name, W]) => ({ name, W: +W.toFixed(2) })), { src, los } = balanceLists(r), pk = await Promise.all([0, 1, 2, 3, 4].map(k => pack(pick(k))));
  let rooms = []; if (house() && sim.mesh && sim.mesh.N === N) { roomIndex(sim.mesh); const T = roomMeans(F); rooms = rcList.map((q, i) => ({ name: q.name, level: q.lv, T: Number.isFinite(T[i]) ? +T[i].toFixed(3) : null })); }
  const byId = new Map(scene.objects.map(o => [o.id, o]));
  return { format: 1, units: { length: 'm', temperature: 'degC', velocity: 'm/s', pressure: 'Pa', power: 'W' },
    grid: { n: [nx, ny, nz], x: Array.from(g.f[0], v => +(v + g.origin[0]).toFixed(6)), y: Array.from(g.f[1], v => +(v + g.origin[1]).toFixed(6)), z: Array.from(g.f[2], v => +(v + g.origin[2]).toFixed(6)), order: 'index = i + nx * (j + ny * k)' },
    cells: { type: await pack(type), T: pk[0], vx: pk[1], vy: pk[2], vz: pk[3], p: pk[4] },
    time: { simulated: r.tTh || 0, equilibrium: !!(st.end && st.end.eq), settled: !!(st.end && st.end.eq && st.end.eq.settled) },
    summary: { airMean: Number.isFinite(r.Tair) ? +r.Tair.toFixed(3) : null, solidMean: Number.isFinite(r.Tsol) ? +r.Tsol.toFixed(3) : null, Tmin: +r.Tmin.toFixed(3), Tmax: +r.Tmax.toFixed(3), speedMax: +(r.umax || 0).toFixed(4), heating: +r.pow.reduce((t, w) => t + Math.max(0, w), 0).toFixed(2), net: +(r.net || 0).toFixed(2), stored: +(r.stored || 0).toFixed(2) },
    sources: list(src), outdoorExchange: list(los), rooms,
    probes: (g.probes || []).filter(q => byId.has(q.id)).map(q => ({ name: byId.get(q.id).name, pos: world(byId.get(q.id)).pos.map(v => +v.toFixed(4)), T: +q.T.toFixed(3), speed: +q.v.toFixed(4) })) };
}
function renderMonitor(force) {
  document.querySelectorAll('[data-probe]').forEach(e => { const p = (sim.probes || []).find(x => x.id === e.dataset.probe); e.textContent = p ? fT(p.T) : '–'; });
  if (rtab !== 'monitor' || !$('#right').classList.contains('open')) return; const now = performance.now(); if (!force && now - lastR < 250) return; lastR = now; const r = sim.rep, g = r ? regime(r) : ['Ready to run', 'Start the simulation to follow the checks live.']; $('#regime').replaceChildren(h('b', {}, g[0]), g[1]);
  const K = checks(); $('#checks').replaceChildren(...(K.length ? K.map(c => h('div', { className: 'chk' }, stIcon(c.s), h('b', {}, c.n), h('span', { className: 'v' }, c.v), h('small', {}, c.d))) : [hint1('CFL, mass, power and energy are checked at every step.')]));
  renderRooms();
  if (open.Curves) { const cv = a => U.temp === 'C' ? a : a.map(Q.temp.to); cT.setUnit(Q.temp.unit()); const R7 = scene.objects.filter(o => o.kind === 'probe' && hist.p[o.id]).slice(0, 7); cT.set(hist.x, [{ name: r && !Number.isFinite(r.Tair) ? 'Mean of solids' : 'Mean air', values: cv(hist.air), i: 0 }, ...R7.map((o, i) => ({ name: o.name, values: cv(hist.p[o.id]), i: i + 1 }))]); cP.set(hist.x, [{ name: 'Gains', values: hist.in, i: 1 }, { name: 'Losses', values: hist.out, i: 0 }, { name: 'Stored', values: hist.st, i: 6 }]); }
  const label = sim.C ? labeller() : null;
  if (r && r.pow.length && sim.C) {
    const { src, los } = balanceLists(r), w1 = w => (w > 0 ? '+' : '−') + num(Math.abs(w), 1) + ' W'; const rows = M => [...M].filter(q => Math.abs(q[1]) > 0.05).sort((a, b) => b[1] - a[1]).map(q => h('tr', {}, h('td', {}, q[0]), h('td', {}, w1(q[1])))), lr = [...los].filter(q => Math.abs(q[1]) > 0.5).sort((a, b) => a[1] - b[1]).slice(0, 14);
    $('#balance').replaceChildren(h('table', {}, rows(src), h('tr', { className: 'sum' }, h('td', {}, 'Total received'), h('td', {}, num(r.net, 1) + ' W')), h('tr', {}, h('td', {}, 'Stored (air and solids)'), h('td', {}, num(r.stored, 1) + ' W'))), hint1('The last two lines must be equal.'), ...(house() && lr.length ? [h4('Exchange with outdoors, by element'), h('table', {}, lr.map(q => h('tr', {}, h('td', {}, q[0]), h('td', {}, w1(q[1])))))] : []));
    const ws = r.wells || []; $('#wells').replaceChildren(...(ws.length ? [h('table', {}, ws.flatMap(w => [h('tr', { className: 'sum' }, h('td', {}, label(sim.ids[w.own])), h('td', {}, '')), h('tr', {}, h('td', {}, 'Air going up'), h('td', {}, show('flow', w.up))), h('tr', {}, h('td', {}, 'Air coming down'), h('td', {}, show('flow', w.down))), h('tr', {}, h('td', {}, w.heat >= 0 ? 'Heat carried up' : 'Heat carried down'), h('td', {}, num(Math.abs(w.heat), 0) + ' W'))])), hint1('In a closed house both flows are equal: warm air climbs on one side while cooler air comes down on the other.')] : [hint1('No connected stairs or floor opening in this model.')]));
    const K = (r.leaks || []).filter(l => !l.inner), G = new Map(); for (const l of K) { const k = label(sim.ids[l.own]), g = G.get(k) || { in: 0, out: 0 }; g.in += l.in; g.out += l.out; G.set(k, g); } const ti = K.reduce((a, l) => a + l.in, 0), big = [...G].sort((a, b) => b[1].in + b[1].out - a[1].in - a[1].out).slice(0, 14); // biggest leaks first
    $('#leaks').replaceChildren(...(K.length ? [h('p', { className: 'hint' }, h('b', {}, `${show('flow', ti)} of outdoor air enters`), `, or ${num(ti * 3600 / Math.max(1e-9, r.volAir), 2)} air changes per hour.`), h('table', {}, h('tr', {}, h('th', {}, 'Element'), h('th', { style: 'text-align:right' }, 'In'), h('th', { style: 'text-align:right' }, 'Out')), big.map(([k, g]) => h('tr', {}, h('td', {}, k), h('td', { style: 'text-align:right' }, num(Q.flow.to(g.in), 1)), h('td', {}, num(Q.flow.to(g.out), 1)))), h('tr', {}, h('td', { colSpan: 3 }, Q.flow.unit())))] : [hint1('No leak in this model. Set one on a door or window, or choose an insulation level in the house settings.')]));
  }
}

// ------------------------------------------------------------------ toolbars and overlays
function openPanel(s, on) { const p = $('#' + s), v = on === undefined ? !p.classList.contains('open') : on; p.classList.toggle('open', v); if (v && innerWidth < 1100) $(s === 'left' ? '#right' : '#left').classList.remove('open'); if (v && s === 'right') renderMonitor(true); chip(); }
function chip() { const c = $('#chip'), id = oneId(), wide = $('#right').classList.contains('open') && rtab === 'props'; c.hidden = !id || mode !== 'model' || wide || plan.tool !== 'select' || !!view.picking; if (!c.hidden) c.replaceChildren(h('b', {}, sel.face ? faceName(id, sel.face) : nameOf(id)), btn('Edit', () => { rtab = 'props'; renderProps(); openPanel('right', true); }, 's'), btn('Delete', () => remove(), 's d')); }
const TOOLS = [['select', 'Select', 'V'], ['wall', 'Wall', 'W'], ['room', 'Room', 'R'], ['door', 'Door', 'D'], ['window', 'Window', 'N'], ['opening', 'Passage', 'P'], ['dim', 'Dimension', 'M']];
function toolbar() {
  const v = $('#viewbar'), B = (ic, t, f, on, k) => h('button', { onclick: f, 'aria-pressed': on === undefined ? null : String(!!on), title: k ? `${t} (${k})` : t, 'aria-label': t, className: ic ? '' : 'lbl' }, ic ? svg(IC[ic]) : null, h('span', {}, t)), lib = () => { $('#lib').hidden = !$('#lib').hidden; if (!$('#lib').hidden) renderLib(); };
  if (mode === 'model' && sub === 'plan') v.replaceChildren(...TOOLS.map(([k, t, s]) => B(k, t, () => tool(k), plan.tool === k, s)), B('add', 'Add', lib, plan.tool === 'place'), h('button', { title: 'Fit to view', 'aria-label': 'Fit to view', onclick: () => plan.fit() }, svg(IC.fit)));
  else { const V = [B(null, '3D', () => view.fit()), B(null, 'Top', () => view.fit([0, -0.001, 1])), B(null, 'Front', () => view.fit([0, -1, 0.02])), B(null, 'Side', () => view.fit([1, 0, 0.02]))]; v.replaceChildren(...(mode === 'model' ? [B('select', 'Objects', () => { surfMode = false; toolbar(); }, !surfMode), B('face', 'Surfaces', () => { surfMode = true; toolbar(); }, surfMode), B('add', 'Add', lib)] : mode === 'results' ? quick() : []), ...V); }
  $('#sub').replaceChildren(...[['plan', 'Plan'], ['3d', '3D']].map(([k, t]) => h('button', { 'aria-pressed': String(sub === k), onclick: () => setSub(k) }, t))); $('#sub').hidden = mode !== 'model';
}
// One-click display modes of the Results module
let lastSlices = [false, true, false];
// ------------------------------------------------------------------ augmented reality
let arOK = null, arView = null;
arSupported().then(v => { arOK = v; if (mode === 'results') { renderLeft(); toolbar(); } });
// Rooms of every level, with what the AR view needs: inner outline, walls and openings of the level (plan coordinates)
function arRooms() {
  const out = [];
  for (const l of scene.levels) { const P = l.plan, M = maps[l.id]; if (!M) continue;
    const walls = P.walls.map(w => { const g = geo(P, w); return { id: w.id, a: [g.a.x, g.a.y], b: [g.b.x, g.b.y], t: w.t, g }; });
    for (const r of M.rooms) { const e = P.rooms.find(q => q.id === r.id); if (!e || r.clear.length < 3) continue; const on = new Set(r.walls);
      const openings = P.openings.filter(o => on.has(o.wall)).map(o => { const w = walls.find(q => q.id === o.wall), g = w.g, s = (r.c[0] - g.a.x) * g.nx + (r.c[1] - g.a.y) * g.ny > 0 ? 1 : -1, d = s * w.t / 2, at = v => { const p = g.at(v); return [p[0] + g.nx * d, p[1] + g.ny * d]; }; return { type: o.type, a: at(o.s - o.w / 2), b: at(o.s + o.w / 2) }; });
      out.push({ id: r.id, name: e.name, level: l.name, lz: l.z, H: P.height, clear: r.clear, area: r.area, walls: walls.map(({ a, b, t }) => ({ a, b, t })), openings, lv: l.id }); } }
  return out;
}
// Colour range: temperatures of the air, without the extremes
function arRange() { const d = sim.data, o = sim.mesh.owner, T = []; for (let q = 0; q < o.length; q++) if (o[q] === -1) T.push(d[5 * q]); T.sort((a, b) => a - b); if (!T.length) return [15, 30]; const lo = T[Math.floor(0.02 * (T.length - 1))], hi = T[Math.floor(0.98 * (T.length - 1))]; return hi - lo < 0.5 ? [lo - 0.5, hi + 0.5] : [lo, hi]; }
async function startAR() {
  if (arView) return; if (!sim.data || !sim.mesh) { toast('Run the simulation or open a project with results first.'); return; }
  const rooms = arRooms(); if (!rooms.length) { toast('Augmented reality needs at least one closed room in the plan.'); return; }
  const pick = rooms.find(r => sel.ids.includes(r.id)) || rooms.filter(r => r.lv === scene.level).sort((a, b) => b.area - a.area)[0] || rooms[0];
  arView = new ARView({ rooms, room: pick.id, results: () => ({ mesh: sim.mesh, data: sim.data }), scene: () => sim.C, map: view.opt.map || 'thermal', field: view.opt.field, share: view.opt.zHot || 10, units: { T: v => fT(v) }, onExit: () => { arView = null; view.off = false; view.dirty = true; } });
  view.off = true; try { await arView.start(); } catch (e) { arView = null; view.off = false; view.dirty = true; toast(`The camera view could not start${e && e.message ? ': ' + e.message.replace(/\.$/, '') : ''}.`); }
}
function arSection() {
  const why = !window.isSecureContext || location.protocol === 'file:' ? 'Open the app from its web address (your GitHub Pages site) in Chrome on an Android phone: augmented reality does not work from a downloaded file.' : 'Needs Chrome on an Android phone with Google Play Services for AR.';
  return sect('Augmented reality', arOK ? [hint1('See the results over the camera of your phone: stand in a room, mark two to four of its floor corners, then watch the warm and cool air move around you.'), sim.data && house() ? btn('View in augmented reality', startAR, 'p') : hint1(house() ? 'Run the simulation first.' : 'Needs a house drawn with the plan.')] : hint1(arOK === null ? 'Checking whether this device supports augmented reality…' : why));
}
function quick() {
  const o = view.opt, b = (ic, t, on, f) => h('button', { 'aria-pressed': String(!!on), title: t, 'aria-label': t, onclick: () => { f(); view.applyOpt(); view.upload(); toolbar(); renderLeft(); } }, svg(IC[ic]), h('span', {}, t));
  return [b('slice', 'Slices', o.slices.some(Boolean), () => { if (o.slices.some(Boolean)) { lastSlices = [...o.slices]; o.slices = [false, false, false]; } else o.slices = [...lastSlices]; }), b('zones', 'Zones', o.zones, () => { o.zones = !o.zones; }), b('cloud', 'Cloud', o.cloud, () => { o.cloud = !o.cloud; }), b('trails', 'Trails', o.part, () => { o.part = !o.part; }), ...(arOK && sim.data && house() ? [h('button', { title: 'View in augmented reality', 'aria-label': 'View in augmented reality', onclick: startAR }, svg(IC.ar), h('span', {}, 'AR'))] : [])];
}
function zoneLegend(Z) {
  const e = $('#zones'); e.hidden = !Z || mode !== 'results'; if (e.hidden) return; const F = FIELDS[view.opt.field], v = x => `${num(fieldTo(F, x), F.digits)} ${fieldUnit(F)}`;
  e.replaceChildren(...Z.map((z, i) => z.on ? h('div', {}, h('i', { style: `background:${z.color}` }), h('b', {}, `${i ? 'Below' : 'Above'} ${v(z.thr)}`), h('span', { className: 'muted' }, `${show('vol', z.volume)}, ${num(100 * z.share, 0)} %`)) : ''));
}
function renderLib() {
  const it = i => h('button', { className: 'b s', onclick: () => addItem(i) }, i.n), my = components();
  $('#lib').replaceChildren(h('div', { className: 'close', style: 'margin:-4px -14px 0' }, h('b', {}, 'Add an object'), icb('x', 'Close', () => { $('#lib').hidden = true; })), ...LIBRARY.flatMap(([t, L]) => [h4(t), h('div', { className: 'items' }, L.map(it))]), ...(my.length ? [h4('My components'), h('div', { className: 'items' }, my.map(c => h('span', {}, it(componentItem(c)), h('button', { className: 'b s d', 'aria-label': `Remove ${c.name}`, onclick: () => { localStorage.setItem(CKEY, JSON.stringify(components().filter(q => q.name !== c.name))); renderLib(); } }, '×'))))] : []), h('p', { className: 'hint', style: 'margin-top:10px' }, sub === 'plan' ? 'Pick an object, then click where it goes. Radiators, air conditioners and furniture line up against walls by themselves.' : 'The object lands in the selected room. Then drag it.'));
}
function addItem(i) {
  $('#lib').hidden = true; if (sub === 'plan') { select(null); plan.setTool('place', i); toolbar(); return; }
  const r = A.rooms.find(q => sel.ids.includes(q.id)) || A.rooms[0], c = r ? r.c : [C.origin[0] + C.domain[0] / 2, C.origin[1] + C.domain[1] / 2]; commit(() => { const o = [].concat(i.object ? i.object({ x: c[0], y: c[1] }) : fromLibrary(i, scene.objects, c[0], c[1])); o.forEach(q => { q.level = scene.level; }); scene.objects.push(...o); sel = { ids: [o[0].id], face: null }; });
}
function tool(t) { plan.setTool(t); $('#lib').hidden = true; if (t !== 'select') { select(null); if (innerWidth < 1100) { openPanel('left', false); openPanel('right', false); } } toolbar(); chip(); }
function hint(o) { // bar shown while drawing
  const b = $('#hint'); if (o && o.cancel) { b.hidden = false; b.replaceChildren(o.text, btn('Cancel', () => { view.picking = null; hint(); }, 's')); return; } const t = plan.tool; b.hidden = mode !== 'model' || sub !== 'plan' || t === 'select'; if (b.hidden) return;
  const N = (label, v, set, enter) => { const get = e => parse('len', e.target.value), i = h('input', { type: 'text', value: edit('len', v), inputMode: 'decimal', autocomplete: 'off', onchange: e => { const x = get(e); if (Number.isFinite(x) && set) set(Math.max(0, x)); }, onkeydown: e => { if (e.key === 'Enter' && enter) { e.preventDefault(); const x = get(e); if (Number.isFinite(x)) enter(x); else toast('Type a length, for example ' + fL(2.5) + '.'); } e.stopPropagation(); } }); return h('label', {}, label, i, h('span', { className: 'muted' }, U.len)); }, done = btn('Done', () => tool('select'), 's');
  if (t === 'wall') { const ty = h('select', { onchange: e => { plan.wallType = e.target.value; } }, [['auto', 'Automatic type'], ['ext', 'Exterior wall'], ['partition', 'Partition']].map(([k, n]) => h('option', { value: k }, n))); ty.value = plan.wallType; b.replaceChildren(h('span', {}, plan.pts.length ? 'Click the next corner, or type a length and press Enter.' : 'Click where the wall starts.'), ty, plan.pts.length ? Object.assign(N('Length', null, null, v => { const a = plan.pts[plan.pts.length - 1], c = plan.cur && Math.hypot(plan.cur[0] - a[0], plan.cur[1] - a[1]) > 0.05 ? plan.cur : [a[0] + 1, a[1]], L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; if (v > 0) { const q = [a[0] + (c[0] - a[0]) / L * v, a[1] + (c[1] - a[1]) / L * v]; plan.wallTo(q); plan.cur = plan.pts[0] || q; hint(); plan.draw(); } }), { id: 'len' }) : '', done); }
  else if (t === 'room') { const s = hint.s || (hint.s = { w: 4, d: 3 }), go = () => { const th = P().wall.t, B = P().nodes.length ? Math.max(...P().nodes.map(n => n.x)) : 0, y = P().nodes.length ? Math.min(...P().nodes.map(n => n.y)) : 0, a = plan.pts[0] || [B, y]; plan.roomTo(a, [a[0] + s.w + th, a[1] + s.d + th]); plan.fit(); }; b.replaceChildren(h('span', {}, plan.pts.length ? 'Click the opposite corner.' : 'Click two opposite corners, or type the inside size.'), N('Width', s.w, v => { s.w = v; }, v => { s.w = v; go(); }), N('Depth', s.d, v => { s.d = v; }, v => { s.d = v; go(); }), btn('Create', go, 's p'), done); }
  else if (t === 'dim') b.replaceChildren(h('span', {}, ['Click the first point.', 'Click the second point.', 'Click where the dimension goes.'][plan.pts.length]), tick('Outside dimensions', plan.showDims, v => { plan.showDims = v; plan.draw(); }), done);
  else if (t === 'place') b.replaceChildren(h('span', {}, `Click where to place: ${plan.item.n}.`), btn('Cancel', () => tool('select'), 's'));
  else { const s = opSize[t]; b.replaceChildren(h('span', {}, 'Click on a wall.'), N('Width', s.w, v => { s.w = Math.max(0.1, v); }), N('Height', s.h, v => { s.h = Math.max(0.1, v); }), t !== 'door' ? N('Above floor', s.sill, v => { s.sill = v; }) : '', done); }
}
// Level selector of the Model module
function levelBar() {
  const b = $('#levels'); b.hidden = mode !== 'model' || !house(); if (b.hidden) { $('#lvmenu').hidden = true; return; } const d3 = sub === '3d', L = [...scene.levels].reverse();
  b.replaceChildren(...(d3 && multi() ? [h('button', { 'aria-pressed': String(!cut), onclick: () => { cut = false; refresh(); levelBar(); } }, 'All levels')] : []), ...L.map(l => h('button', { 'aria-pressed': String(l.id === scene.level && (!d3 || cut || !multi())), title: d3 ? 'Hide the levels above' : 'Edit this level', onclick: () => { if (d3) cut = true; $('#lvmenu').hidden = true; const same = l.id === scene.level; scene.level = l.id; if (!same) openT.add(`level:${l.id}`); refresh(); select(`level:${l.id}`); } }, h('b', {}, l.name), h('small', {}, fL(l.z)))), h('button', { className: 'plus', 'aria-label': 'Add a level', title: 'Add a level', onclick: () => levelMenu() }, '+'));
}
function levelMenu(show1) {
  const m = $('#lvmenu'); if (!show1 && !m.hidden) { m.hidden = true; return; } if (mode !== 'model') setMode('model'); const add = (up, k) => { m.hidden = true; let l; commit(() => { l = addLevel(scene, up, k); sel = { ids: [`level:${l.id}`], face: null }; }); setSub('plan'); openT.add(`level:${l.id}`); openT.add(`rooms:${l.id}`); renderAll(); levelBar(); plan.fit(); toast(up ? 'Level added. The level below shows through in grey; add stairs on it to connect both.' : 'Basement added. Its walls touch the ground.'); };
  m.hidden = false; m.replaceChildren(h('div', { className: 'close', style: 'margin:-4px -14px 0' }, h('b', {}, 'Add a level'), icb('x', 'Close', () => { m.hidden = true; })), h4('Above'), btn('With the same outside walls', () => add(true, 'walls')), btn('Copy of the top level', () => add(true, 'all')), btn('Empty', () => add(true, 'empty')), h4('Below'), btn('Basement with the same outside walls', () => add(false, 'walls')));
}
let asker = null; function closeInput() { if (asker) { const a = asker; asker = null; a.remove(); } }
function ask(x, y, v, set) { closeInput(); const i = asker = h('input', { className: 'ask', type: 'text', inputMode: 'decimal', autocomplete: 'off', value: edit('len', v), style: `left:${x}px;top:${y}px`, 'aria-label': `New dimension (${U.len})` }); $('#stage').append(i); i.focus(); i.select(); const ok = () => { const n = i.value === edit('len', v) ? v : parse('len', i.value); if (asker !== i) return; closeInput(); if (Number.isFinite(n) && n >= 0 && Math.abs(n - v) > 1e-4) set(n); }; i.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') ok(); if (e.key === 'Escape') closeInput(); }); i.addEventListener('blur', ok); }
function setSub(s) { sub = s; const p = mode === 'model' && s === 'plan'; $('#plan').hidden = !p; plan.active = p; view.off = p; if (!p) { view.fitIfNew(); view.dirty = true; if (plan.tool !== 'select') plan.setTool('select'); } else { view.picking = null; plan.resize(); plan.draw(); } $('#lib').hidden = true; closeInput(); hint(); toolbar(); levelBar(); chip(); }
function setMode(m) {
  mode = m; if (scene && cut) refresh(); document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === m))); if (m !== 'results') readout(null); rtab = m === 'model' ? 'props' : 'monitor'; view.picking = null;
  view.setMode(m); syncMesh(); view.setMode(m); setSub(sub); renderAll(); $('#left').scrollTop = 0; scaleCss(); renderMonitor(true);
}
function scaleCss() { const f = FIELDS[view.opt.field]; $('#sname').textContent = `${f.name} (${fieldUnit(f)})`; $('#sgrad').style.background = css(view.opt.map || f.map); $('#smark').hidden = view.opt.field !== 'T'; }
function range(a, b) { const f = FIELDS[view.opt.field], lo = fieldTo(f, a), hi = fieldTo(f, b), n = 5, d = Math.max(f.digits, hi - lo < 1 ? 2 : 0); $('#scale').hidden = mode !== 'results'; $('#sticks').replaceChildren(...Array.from({ length: n }, (_, i) => h('span', {}, num(hi - (hi - lo) * i / (n - 1), d)))); scaleCss(); }
let pinned = false;
function readout(p, e, pin) {
  const r = $('#readout'); if (!p) { if (!pinned || mode !== 'results') { r.hidden = true; pinned = false; } return; } if (pinned && !pin) return;
  pinned = !!pin; r.className = pin ? 'pin' : ''; r.replaceChildren(h('b', {}, fT(p.T, 2)), p.solid ? ' inside a solid' : `, ${show('speed', p.v)}`, h('div', { className: 'muted' }, p.pos.map(v => fL(v)).join(', ')), pin ? h('div', { className: 'row' }, btn('Add a probe', () => { commit(() => scene.objects.push((() => { const l = [...scene.levels].reverse().find(l => p.pos[2] >= l.z - 0.05) || scene.levels[0]; return { ...make('probe', nextName(scene.objects, 'Probe'), [p.pos[0], p.pos[1], p.pos[2] - l.z].map(v => Math.round(v * 100) / 100)), level: l.id }; })())); pinned = false; r.hidden = true; }, 's'), btn('Close', () => { pinned = false; r.hidden = true; }, 's')) : '');
  r.hidden = false; const s = $('#stage').getBoundingClientRect(), x = e.clientX - s.left, y = e.clientY - s.top; r.style.left = Math.min(Math.max(8, x + 14), s.width - r.offsetWidth - 8) + 'px'; r.style.top = Math.min(Math.max(8, y + 14), s.height - r.offsetHeight - 8) + 'px';
}
let tt = 0; function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(tt); tt = setTimeout(() => { e.hidden = true; }, 4500); }

// ------------------------------------------------------------------ files
function download(name, text, type) { const u = URL.createObjectURL(new Blob([text], { type })), a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); }
const fname = () => (scene.name || 'project').normalize('NFD').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'project';
// A project file holds the model, every condition and setting, the display, and the results of the last step when there are some
const display = () => { const { field, map, slices, pos, opacity, surf, part, nPart, partSpeed, vec, mesh, smooth, solids, auto, lo, hi, zones, zMode, zHot, zCold, zHi, zLo, zOpacity, cloud, density, focus } = view.opt; return { field, map, slices, pos, opacity, surf, part, nPart, partSpeed, vec, mesh, smooth, solids, auto, lo, hi, zones, zMode, zHot, zCold, zHi, zLo, zOpacity, cloud, density, focus }; };
const waiting = new Map(); let snapId = 0;
const snapshot = () => new Promise(r => { const id = ++snapId; waiting.set(id, r); engine.send({ type: 'snapshot', id }); setTimeout(() => { if (waiting.delete(id)) r(null); }, 20000); });
const size = n => n > 1e6 ? `${num(n / 1e6, 1)} MB` : `${num(n / 1e3, 0)} kB`;
async function save() {
  const doc = { ...scene, display: display() }; let note = 'Project saved. There are no results to save yet.';
  if (sim.rep && sim.sig) { // curves are cut at the saved state: the run may go on while saving
    if (sim.sig !== sig) note = 'Project saved without results: the model has changed since the last calculation. Press Update, then save again.';
    else { const r = await snapshot(), st = r && r.state; if (st) { const n = hist.x.filter(x => x <= st.tTh + 1e-6).length, cut = a => a.slice(0, n), H = { x: cut(hist.x), air: cut(hist.air), in: cut(hist.in), out: cut(hist.out), st: cut(hist.st), p: Object.fromEntries(Object.entries(hist.p).map(([k, v]) => [k, cut(v)])) }; doc.results = { format: 1, saved: new Date().toISOString(), app: BUILD, sig: fingerprint(sig), N: st.N, hist: H, state: await encodeState(st), export: await exportBlock(st, r.grid) }; note = 'Project and results saved'; } else note = 'Project saved without results: wait until the search works on the chosen mesh (step 2).'; }
  }
  const text = JSON.stringify(doc); download(fname() + '.json', text, 'application/json'); toast(doc.results ? `${note} (${size(text.length)}).` : note);
}
const unnull = a => Array.isArray(a) ? a.map(v => typeof v === 'number' ? v : NaN) : [];
// One command opens everything: the model, and the results when the file has them
async function openFile(text) {
  let raw; try { raw = JSON.parse(text); setScene(sanitize(raw), true, false); } catch (x) { toast('This file is not a Thermaison project.'); return; }
  const R = raw.results; if (!R || !R.state) { toast('Project opened. Press Run to start the analysis.'); return; }
  if (R.sig !== fingerprint(sig)) { toast('Project opened without its results: they no longer match the model, which was changed after they were saved. Press Run to compute them again.'); return; }
  let st; try { st = await decodeState(R.state); } catch (x) { toast('Project opened, but its results are damaged: press Run to compute them again.'); return; }
  const H = R.hist || {}; hist = { x: unnull(H.x), air: unnull(H.air), in: unnull(H.in), out: unnull(H.out), st: unnull(H.st), p: Object.fromEntries(Object.entries(H.p || {}).map(([k, v]) => [k, unnull(v)])) };
  sim.sig = sig; sim.C = C; engine.send({ type: 'restore', scene: C, probes: probes(C.origin), state: st }); setMode('results'); if (innerWidth < 1100) openPanel('left', false); toast('Loading the results…');
}
const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(await f.text()); } }); document.body.append(fileIn);
function exportCsv() { if (!hist.x.length) { toast('Run the simulation first: there is no curve yet.'); return; } const L = scene.objects.filter(o => hist.p[o.id]), tu = Q.temp.unit(), tc = Q.temp.to, esc = s => '"' + s.replace(/"/g, '""').replace(/^[=+\-@]/, ' $&') + '"', f = v => Number.isFinite(v) ? v.toFixed(3) : ''; download(fname() + '.csv', '﻿' + [['Time (s)', `Mean air (${tu})`, ...L.map(o => `${o.name} (${tu})`), 'Gains (W)', 'Losses (W)', 'Stored (W)'].map(esc).join(','), ...hist.x.map((t, i) => [t, tc(hist.air[i]), ...L.map(o => tc(hist.p[o.id][i])), hist.in[i], hist.out[i], hist.st[i]].map(f).join(','))].join('\n'), 'text/csv'); }

// ------------------------------------------------------------------ boot
let view, plan;
try { view = new View3D($('#view'), { pick: pick3d, hover: readout, range, zones: zoneLegend, movable, faceMode: () => surfMode, condColor, begin: snap, drag: drag3d, endDrag: s0 => commitFrom(s0) }); }
catch (e) { $('#stage').replaceChildren(h('p', { style: 'padding:24px' }, 'The 3D view cannot start: WebGL 2 is required. Turn on hardware acceleration or try another browser.')); throw e; }
plan = new Plan2D($('#plan'), { scene: () => scene, objects: () => scene.objects.filter(o => !multi() || o.level === scene.level), under: () => below(scene, scene.levels.find(l => l.id === scene.level)), over: () => above(scene, scene.levels.find(l => l.id === scene.level)),  analysis: () => A, sel: () => sel.ids, select, snap, restore, refresh: () => { refresh(); view.select(oneId(), sel.face, sel.ids); }, commit, commitFrom, snapLines: skip => snapLines(skip, scene.level), hint, toolbar, toast, ask, closeInput, openingSize: t => opSize[t], condColor, live: () => {} });
buildMonitor(); resetHist();
let first = null; try { first = JSON.parse(localStorage.getItem(KEY)); first = first && sanitize(first); } catch (e) { first = null; }
scene = hydrate(first || PRESETS.house.make());
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => { const again = mode === b.dataset.mode; setMode(b.dataset.mode); if (innerWidth < 1100 && again) openPanel('left'); }));
$('#openL').onclick = () => openPanel('left'); $('#openR').onclick = () => openPanel('right'); $('#status').onclick = () => { rtab = 'monitor'; renderRhead(); openPanel('right', true); };
$('#play').onclick = () => running && !seeking && sim.sig === sig ? stop() : start(); $('#seek').onclick = () => seeking ? stop() : seek(); $('#reset').onclick = resetSim; $('#undo').onclick = () => travel(undo, redo); $('#redo').onclick = () => travel(redo, undo);
if (innerWidth >= 1100) { $('#left').classList.add('open'); $('#right').classList.add('open'); }
openLevels(); refresh(); if (!house()) sub = '3d'; changed(); setMode('model'); new ResizeObserver(() => plan.resize()).observe($('#stage')); plan.resize(); plan.fit();
addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return; const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === 'z') { e.preventDefault(); e.shiftKey ? travel(redo, undo) : travel(undo, redo); return; } if (c && k === 'y') { e.preventDefault(); travel(redo, undo); return; } if (k === 'escape') { if (view.picking) { view.picking = null; hint(); } else if (plan.tool !== 'select') { if (plan.pts.length) { plan.pts = []; hint(); plan.draw(); } else tool('select'); } else select(null); $('#lib').hidden = true; return; } if (mode !== 'model') return;
  if ((k === 'delete' || k === 'backspace') && sel.ids.length) { e.preventDefault(); sel.face ? commit(() => { setCond(oneId(), sel.face, null); sel.face = null; }) : remove(); return; } if (c && k === 'g') { e.preventDefault(); makeGroup(); return; } if (c && k === 'd') { e.preventDefault(); if (sel.ids.length) duplicate(); return; } if (c) return;
  const s = e.shiftKey ? 0.01 : 0.05, A4 = { arrowleft: [-s, 0, 0], arrowright: [s, 0, 0], arrowup: [0, s, 0], arrowdown: [0, -s, 0], pageup: [0, 0, s], pagedown: [0, 0, -s] }[k]; if (A4 && sel.ids.length) { e.preventDefault(); nudge(...A4); return; }
  if (sub === 'plan') { if (/^[\d.]$/.test(k) && plan.tool === 'wall' && plan.pts.length) { const i = $('#len input'); if (i) { e.preventDefault(); i.focus(); i.value = k; } return; } const t = TOOLS.find(q => q[2].toLowerCase() === k); if (t) tool(t[0]); }
});
window.__app = { view, plan, get sim() { return sim; }, get scene() { return scene; }, get A() { return A; }, get C() { return C; }, get sel() { return sel; }, setScene, PRESETS, TEMPLATES, start, stop, setMode, setSub, select, tool, get preview() { return preview; }, get hist() { return hist; }, get arView() { return arView; }, save, commit };

// Installable app (only in the deployed version)
if (document.querySelector('link[rel=manifest]')) {
  let ev = null; const b = $('#install'); addEventListener('beforeinstallprompt', e => { e.preventDefault(); ev = e; b.hidden = false; }); addEventListener('appinstalled', () => { b.hidden = true; }); b.onclick = async () => { if (!ev) return; ev.prompt(); await ev.userChoice; ev = null; b.hidden = true; };
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const had = !!navigator.serviceWorker.controller; // a new release has just been installed: reload, unless results would be lost
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) return; if (!sim.rep && !running) location.reload(); else toast('A new version is ready. Close and reopen the app to use it.'); });
    navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).catch(() => {});
  }
}
