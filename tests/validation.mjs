// Solver validation. Run with: node tests/validation.mjs
import { PRESETS, emptyScene, bounds, box, make } from '../js/presets.js';
import * as PL from '../js/plan.js';
import { compile, geoSig } from '../js/compile.js';
import { TEMPLATES, fromTemplate, sanitize, LIBRARY, fromLibrary, item, retype, typeOf } from '../js/presets.js';
import { buildMesh, checkGeometry, applyFix } from '../js/mesher.js';
import { Solver } from '../js/solver.js';
import { encodeState, decodeState } from '../js/results.js';
import { Equilibrium } from '../js/equilibrium.js';
import { Engine } from '../js/engine.js';
// Projects (with a plan) are compiled first; low-level scenes are used as they are
const mk = s => { const m = buildMesh(s); m.origin = s.origin || [0, 0, 0]; return m; };
import { zoneMesh, quantile, zoneSurface } from '../js/zones.js';
import { hydrate, addLevel, setAltitude, setHeight, removeLevel, polyDiff, syncLevels } from '../js/levels.js';
import { setUnits, parse, edit, fine } from '../js/units.js';
let bad = 0; const ok = (n, c, d) => { if (!c) bad++; console.log((c ? 'OK   ' : 'FAIL ') + n + '  ' + d); };
const low = k => compile(PRESETS[k].make());
const flat = o => ({ ...emptyScene(), domain: [4, 3, 2.5], bounds: bounds(), ...o });
const sim = s => new Solver(s, mk(s)), run = (S, f) => { while (!f(S)) if (!S.advance()) throw new Error('diverged'); return S.report(); };

{ // 1. Multilayer wall, exact flux
  const s = low('wall'), S = sim(s), r = run(S, S => S.step >= 400), q = 20 / (1 / 7.7 + .2 / 1.75 + .04 / .038 + .11 / .77 + 1 / 25), f = -r.pow[s.objects.length + 1];
  ok('Conduction, multilayer wall', Math.abs(f / q - 1) < 1e-3, `${f.toFixed(3)} W/m2, exact ${q.toFixed(3)}`); }
{ // 2. Transient conduction in a semi-infinite solid (erf solution)
  const s = flat({}); s.domain = [1, .01, .01]; s.T0 = 0; s.solver = { ...s.solver, accel: 100, dtMax: .5, steadyWalls: false }; s.mesh = { size: .01, growth: 1.3, tol: 1e-3, solidCells: 1 };
  s.objects = [box('solid', 'C', [0, 0, 0], [1, .01, .01])]; s.bounds = bounds({ xmin: { type: 'temp', T: 100 } });
  const S = sim(s), r = run(S, S => S.tTh >= 7200), a = 1.75 / 2.3e6, x = .105, z = x / Math.sqrt(4 * a * r.tTh), erf = v => { let t = 0; for (let i = 0; i < 2000; i++) { const u = v * (i + .5) / 2000; t += Math.exp(-u * u); } return t * v / 2000 * 2 / Math.sqrt(Math.PI); };
  const T = S.sample([x, .005, .005]).T, e = 100 * (1 - erf(z)); ok('Transient conduction (erf)', Math.abs(T - e) < .5, `${T.toFixed(2)} degC, exact ${e.toFixed(2)}`); }
for (const [Ra, N, ref] of [[1e3, 40, 1.118], [1e4, 40, 2.243], [1e5, 60, 4.519]]) { // 3. Differentially heated cavity (de Vahl Davis 1983)
  const s = flat({}); s.domain = [1, 1 / N, 1]; s.T0 = .5; s.mesh = { size: 1 / N, growth: 1.3, tol: 1e-4, solidCells: 1 }; s.bounds = bounds({ xmin: { type: 'temp', T: 1 }, xmax: { type: 'temp', T: 0 }, ymin: { type: 'slip' }, ymax: { type: 'slip' } }); Object.assign(s.solver, { accel: 1, dtMax: 10 });
  const nu = Math.sqrt(.71 / Ra), al = nu / .71, S = new Solver(s, mk(s), { wallModel: false, g: 1, air: { rho: 1, cp: 1, k: al, nu, beta: 1 } }), r = run(S, S => S.step >= 6000), Nu = r.pow[0] / al * N;
  ok(`Natural convection, Ra = ${Ra}`, Math.abs(Nu / ref - 1) < .03, `Nu ${Nu.toFixed(3)}, reference ${ref}`); }
{ // 4. Closed adiabatic room with a 60 degC source: the air must reach the source temperature
  const s = low('closed'); s.solver.accel = 200; const S = sim(s), r = run(S, S => S.tTh > 4 * 86400);
  ok('Closed room reaches the source temperature', r.Tair > 59.95 && r.over < 1e-3, `${r.Tair.toFixed(3)} degC for a 60 degC source, energy drift ${(100 * r.Ecum / r.Egross).toFixed(4)} %`); }
{ // 5. Power source in a closed room: exact energy budget
  const s = low('closed'); s.objects = [box('heat', 'H', [1, 1, 0], [1.5, 1.5, 1], { P: 100 })]; s.solver.accel = 10; const S = sim(s), r = run(S, S => S.tTh > 1800), e = 20 + 100 * r.tTh / (1.204 * 1006 * 30);
  ok('100 W in a closed room', Math.abs(r.Tair - e) < .02, `${r.Tair.toFixed(3)} degC, exact ${e.toFixed(3)}`); }
{ // 6. Fans: target velocity, then a blocked fan must stay bounded
  const s = flat({}); s.domain = [3, 2, 2]; s.objects = [make('fan', 'F', [1, 1, 1], [.2, .6, .6], { speed: 2, az: 30 })]; let r = run(sim(s), S => S.t > 8);
  ok('Fan reaches its target', Math.abs(r.fans[0].mean - 2) < .05, `${r.fans[0].mean.toFixed(3)} m/s for 2`);
  s.objects = [make('fan', 'F', [1.5, 1, 1], [.4, 2, 2], { speed: 2, dpMax: 50, az: 0 })]; r = run(sim(s), S => S.t > 5);
  ok('Blocked fan stays bounded', r.umax < .3 && r.fans[0].sat, `umax ${r.umax.toFixed(3)} m/s, pressure rise ${r.fans[0].dp.toFixed(1)} Pa`); }
{ // 7. Geometry: small gaps detected and closed
  const s = flat({}); s.domain = [4, 3, 2.5]; s.objects = [box('solid', 'A', [2, 0, 0], [2.1, 1.496, 2.5]), box('solid', 'B', [2, 1.5, 0], [2.1, 3, 2.5])]; let g = checkGeometry(s, mk(s));
  ok('4 mm gap detected and sealed by the mesh', g.issues.some(i => i.fix) && g.volumes.length === 2, g.issues.map(i => i.level).join());
  s.mesh.tol = .001; g = checkGeometry(s, mk(s)); ok('Same gap reported when wider than the tolerance', g.issues.some(i => i.fix && i.level === 'warn') && g.volumes.length === 1, g.issues.map(i => i.level).join());
  for (const i of g.issues) if (i.fix) applyFix(s, i.fix); g = checkGeometry(s, mk(s)); ok('Gap closed by the automatic fix', !g.issues.length && g.volumes.length === 2, ''); }
{ // 8. An oblique wall must be airtight on the Cartesian mesh
  const s = flat({}); s.domain = [4, 3, 1]; let r = []; for (const a of [10, 30, 45, 70]) { s.objects = [make('solid', 'W', [2, 1.5, .5], [8, .1, 1], { rotZ: a })]; r.push(checkGeometry(s, mk(s)).volumes.length); }
  ok('Oblique walls are airtight', r.every(v => v === 2), `air volumes: ${r.join()}`); }
{ // 9. Surface conditions on a wall: exact powers
  const base = () => { const s = flat({}); s.domain = [1.2, 1, 1]; s.T0 = 20; s.solver = { ...s.solver, accel: 2000, dtMax: 1, steadyWalls: false, gravity: false }; s.mesh = { ...s.mesh, size: .5 }; s.objects = [box('solid', 'W', [0, 0, 0], [.2, 1, 1], { material: 'concrete', hMode: 'custom', hVal: 10 })]; return s; };
  let s = base(); s.objects[0].faces = { 'x+': { type: 'power', P: 80 } }; s.bounds = bounds({ xmin: { type: 'temp', T: 0 }, xmax: { type: 'adiabatic' } }); let S = sim(s), r = run(S, S => S.step > 400); const T = S.sample([.1, .5, .5]).T, e = 80 * .1 / 1.75;
  ok('Power applied on a surface', Math.abs(r.pow[0] - 80) < 1e-6 && Math.abs(r.pow[1] + 80) < .1 && Math.abs(T - e) < .05, `${(-r.pow[1]).toFixed(2)} W crosses the wall, mid-wall ${T.toFixed(2)} degC, exact ${e.toFixed(2)}`);
  s = base(); s.objects[0].faces = { 'x+': { type: 'temp', T: 30 } }; s.bounds = bounds({ xmin: { type: 'temp', T: 0 } }); S = sim(s); r = run(S, S => S.step > 3000); ok('Temperature set on a surface', Math.abs(r.pow[1] + 30 * 1.75 / .2) < .2 && Math.abs(r.Tair - 30) < .1, `${(-r.pow[1]).toFixed(1)} W through the wall (exact 262.5), air ${r.Tair.toFixed(2)} degC`);
  s = base(); s.objects[0].faces = { 'x+': { type: 'adiabatic' } }; s.bounds = bounds({ xmin: { type: 'temp', T: 0 } }); S = sim(s); r = run(S, S => S.step > 500); ok('Adiabatic surface', Math.abs(r.Tair - 20) < 1e-6, `air stays at ${r.Tair.toFixed(3)} degC`);
  s = base(); s.objects[0].faces = { 'x-': { type: 'conv', T: 50, hMode: 'custom', h: 25 }, 'x+': { type: 'conv', T: 10, airT: false, hMode: 'custom', h: 10 } }; S = sim(s); r = run(S, S => S.step > 800); const q = 40 / (1 / 25 + .2 / 1.75 + .1); ok('Convection with an external fluid', Math.abs(r.pow[1] / q - 1) < .005, `${r.pow[1].toFixed(2)} W, exact ${q.toFixed(2)}`); }
{ // 10. Supply and automatic extract in a closed room
  const s = flat({ mesh: { ...emptyScene().mesh, size: .2 }, solver: { ...emptyScene().solver, accel: 20 } }); s.objects = [box('solid', 'Supply', [0, 1, 2], [.2, 1.5, 2.2], { faces: { 'x+': { type: 'supply', v: 1, T: 30 } }, material: 'insulator' }), box('solid', 'Extract', [3.8, 1, .2], [4, 1.5, .4], { faces: { 'x-': { type: 'extract', auto: true } }, material: 'insulator' })];
  let S = sim(s), r = run(S, S => S.tTh > 3600); ok('Supply and extract', !S.issues.length && Math.abs(r.Tair - 30) < .1 && r.div < 1e-3 && r.over < .05, `0.1 m3/s at 30 degC: air ${r.Tair.toFixed(2)} degC, divergence ${r.div.toExponential(1)}`);
  s.objects.pop(); S = sim(s); ok('Unbalanced ventilation is refused', S.issues.length === 1, S.issues[0]); }
{ // 11. Floor plan graph
  const P = PL.emptyPlan(), an = () => PL.syncRooms(P, PL.analyse(P)), area = () => an().rooms.map(r => r.area.toFixed(2)).sort().join();
  PL.addRoom(P, [0, 0], [5, 4]); PL.addWall(P, [2, 0], [2, 4], P.partition); PL.cleanup(P); ok('Partition splits walls and rooms', P.walls.length === 7 && an().rooms.length === 2 && area() === '10.83,7.03', area());
  const right = P.walls.find(w => PL.nodeOf(P, w.a).x === 5 && PL.nodeOf(P, w.b).x === 5); P.openings.push({ id: 'd', type: 'door', name: 'Door 1', wall: P.walls.find(w => Math.abs(PL.geo(P, w).at(.5)[1]) < .01 && PL.geo(P, w).L === 3).id, s: 1.5, w: .9, h: 2.1, sill: 0 }); const dx = () => { const o = P.openings[0]; return PL.geo(P, P.walls.find(w => w.id === o.wall)).at(o.s)[0]; }, x0 = dx(); PL.moveNodes(P, PL.lineNodes(P, right), 1, 0); PL.cleanup(P); ok('Moving a wall stretches the house, doors stay put', area() === '14.63,7.03' && Math.abs(dx() - x0) < 1e-6, area());
  P.walls = P.walls.filter(w => w.t !== .1); PL.cleanup(P); ok('Removing the partition rejoins the walls', P.walls.length === 4 && an().rooms.length === 1 && Math.abs(dx() - x0) < 1e-6, `${P.walls.length} walls, ${area()} m2`);
  PL.addWall(P, [1, -1], [1, 5]); PL.cleanup(P); ok('Crossing wall', an().rooms.length === 2 && an().outlines.length === 1, `${P.walls.length} walls`); }
{ // Units: typed values come back in SI
  const c = [['2.5', 2.5], ['2,5', 2.5], ['250 cm', 2.5], ['2500mm', 2.5], ['8 ft', 2.4384], ["8'6\"", 2.5908], ['5 ft 6 in', 1.6764]]; setUnits({ len: 'm' }); let good = c.every(([t, v]) => Math.abs(parse('len', t) - v) < 1e-9) && Number.isNaN(parse('len', 'abc')) && parse(null, '1,500') === 1500 && parse('temp', '68 F') === 20; setUnits({ len: 'mm', temp: 'F' }); good = good && parse('len', '200') === .2 && edit('len', .2) === '200' && edit('temp', 20) === '68' && fine(.004) === '4 mm'; setUnits(); ok('Units and typed values', good, 'm, cm, mm, ft, feet and inches, degC, degF'); }
{ // 3D zones on the L-shaped house: closed surfaces holding the requested share of the air
  const s = compile(PRESETS.ell.make()), m = mk(s), z = zoneMesh(m), v = new Float32Array(m.N), [nx, ny] = m.n; for (let p = 0; p < m.N; p++) v[p] = m.c[2][Math.floor(p / nx / ny)] + .2 * Math.sin(m.c[0][p % nx]) * Math.cos(m.c[1][Math.floor(p / nx) % ny]);
  let worst = 0, open = 0; for (const [q, g] of [[.9, 1], [.1, -1], [.6, 1]]) { const r = zoneSurface(m, z, v, quantile(m, z, v, q), g), E = new Map(); for (let t = 0; t < r.idx.length; t += 3) for (let i = 0; i < 3; i++) { const a = r.idx[t + i], b = r.idx[t + (i + 1) % 3]; E.set(`${a},${b}`, (E.get(`${a},${b}`) || 0) + 1); } for (const [k, n] of E) { const [a, b] = k.split(','); if (E.get(`${b},${a}`) !== n) open++; } worst = Math.max(worst, Math.abs(r.volume / z.air - (g > 0 ? 1 - q : q))); }
  ok('Hot and cold zones', !open && worst < .015, `closed surfaces, share of the air within ${(100 * worst).toFixed(1)} points`); }
{ // Storeys: geometry
  const s = PRESETS.duplex.make(), [g, u] = s.levels; let c = compile(s), m = mk(c), v = checkGeometry(c, m).volumes; const st = s.objects.find(o => o.kind === 'stairs'); ok('Stairs join the air of both storeys', v.length === 2 && !v.some(q => q.open), v.map(q => q.volume.toFixed(0) + ' m3').join()); st.link = false; st.disabled = true; c = compile(s); v = checkGeometry(c, mk(c)).volumes; ok('Without stairs the storeys are separate', v.length === 3, `${v.length} air volumes`); st.link = true; st.disabled = false;
  setHeight(s, g, 3); ok('Altitudes follow the height of the storey below', Math.abs(u.z - 3.25) < 1e-9 && Math.abs(st.size[2] - 3.25) < 1e-9, `first floor at ${u.z} m`); const b = addLevel(s, false); syncLevels(s); ok('Basement', s.levels[0] === b && b.z < 0 && compile(s).origin[2] < b.z && Math.abs(b.plan.height - (0 - .2 - b.z)) < 1e-9, `altitude ${b.z} m, height ${b.plan.height} m`); const A = [[[0, 0], [6, 0], [6, 4], [0, 4]]], B = [[[2, 1], [4, 1], [5, 3], [2, 3]]], ar = L => L.reduce((t, p) => t + Math.abs(p.reduce((q, a, i) => { const z = p[(i + 1) % p.length]; return q + (a[0] * z[1] - z[0] * a[1]) / 2; }, 0)), 0); ok('Partial roofs', Math.abs(ar(polyDiff(A, B)) - (24 - 5)) < 1e-9, `${ar(polyDiff(A, B)).toFixed(3)} m2 of roof left around the upper storey`); }
{ // Upper storey smaller than the ground floor: the terrace gets a roof and every room stays airtight
  const s = emptyScene(), P = s.plan; PL.addRoom(P, [0, 0], [8, 5]); const u = addLevel(s, true, 'empty'); PL.addRoom(u.plan, [0, 0], [4, 5]); let c = compile(s), m = mk(c), g = checkGeometry(c, m); ok('Set-back upper storey', g.volumes.length === 2 && !g.volumes.some(v => v.open) && c.objects.filter(o => o.src === 'roof').length === 2, g.volumes.map(v => v.volume.toFixed(1) + ' m3').join()); PL.addRoom(u.plan, [4, 0], [10, 5]); c = compile(s); g = checkGeometry(c, mk(c)); ok('Overhanging upper storey', g.volumes.length === 3 && !g.volumes.some(v => v.open), g.volumes.map(v => v.volume.toFixed(1) + ' m3').join()); }
{ // Air leaks against the orifice equation
  const s = emptyScene(); PL.addRoom(s.plan, [0, 0], [4, 4]); PL.cleanup(s.plan); const P = s.plan, W = ['x', 'y'].flatMap(k => [0, 4].map(v => P.walls.find(w => Math.abs(PL.nodeOf(P, w.a)[k] - v) < .01 && Math.abs(PL.nodeOf(P, w.b)[k] - v) < .01))); // west, east, south, north
  const win = (w, leak) => P.openings.push({ id: 'o' + P.openings.length, type: 'window', name: 'W', wall: w.id, s: 2, w: 1, h: 1, sill: 1, material: 'glass1', faces: {}, leak }); win(W[0], { mode: 'gap', gap: .002, where: 'frame' }); win(W[1], { mode: 'gap', gap: .002, where: 'frame' });
  Object.assign(s, { T0: 20 }); Object.assign(s.env, { T: 20, groundT: 20, wind: 5, windFrom: 270 }); Object.assign(s.solver, { accel: 1 }); let S = sim(compile(s)), r = run(S, S => S.t > 8); const a = .6 * .002 * 4, dp = (.6 + .3) * .5 * 25, q = a * Math.sqrt(2 * dp / 2); let I = r.leaks.reduce((t, l) => t + l.in, 0), O = r.leaks.reduce((t, l) => t + l.out, 0);
  ok('Wind through two leaking windows', Math.abs(I / q - 1) < .03 && Math.abs(I - O) < 1e-6, `${(I * 3600).toFixed(1)} m3/h in, orifice equation ${(q * 3600).toFixed(1)}`);
  Object.assign(s, { T0: 25 }); Object.assign(s.env, { T: 5, wind: 0 }); P.openings[1].sill = 0; P.openings[1].h = .3; P.openings[0].sill = 2; P.openings[0].h = .3; P.openings.forEach(o => { o.leak.where = 'top'; }); for (const w of P.walls) w.material = 'insulator'; P.slab.material = P.roof.material = 'insulator'; P.openings.forEach(o => { o.material = 'insulator'; }); S = sim(compile(s)); r = run(S, S => S.t > 30); const up = r.leaks.find(l => l.out > l.in), dn = r.leaks.find(l => l.in > l.out), g2 = 9.81 / 293.15 * (S.report().Tair - 5) * 2, e = .6 * .002 * Math.sqrt(2 * g2 / 2); ok('Chimney effect', up.own !== dn.own && up.own < dn.own && Math.abs(dn.in / e - 1) < .12 && Math.abs(dn.in - up.out) < 1e-6, `${(dn.in * 3600).toFixed(1)} m3/h in at the bottom, out at the top; theory ${(e * 3600).toFixed(1)}`);
  P.walls.find(w => w.id === W[2].id).faces = { 'y+': { type: 'extract', v: .01, auto: false } }; S = sim(compile(s)); r = run(S, S => S.t > 10); I = r.leaks.reduce((t, l) => t + l.in - l.out, 0); const ex = .01 * S.open.filter(q => q.c && q.c.type === 'extract').reduce((t, q) => t + q.A, 0); ok('Extractor fed by the leaks', !S.issues.length && ex > 0 && Math.abs(I / ex - 1) < 1e-3, `${(I * 3600).toFixed(0)} m3/h drawn in, ${(ex * 3600).toFixed(0)} extracted`); }
for (const k in TEMPLATES) { const s = fromTemplate(k), c = compile(s), m = mk(c), g = checkGeometry(c, m), A = PL.analyse(s.plan), back = compile(sanitize(JSON.parse(JSON.stringify(s)))); ok(`Template "${k}"`, !g.issues.length && !PL.planIssues(s.plan, A).length && g.volumes.length && !g.volumes.some(v => v.open) && geoSig(back) === geoSig(c), `${s.levels.length} level(s), ${s.levels.reduce((t, l) => t + l.plan.rooms.length, 0)} rooms, ${m.N} cells, same model after saving and reading back`); }
{ // 12. Non-rectangular house: steady losses equal gains, and the state survives a change of geometry
  const p = PRESETS.ell.make(); p.solver.accel = 2000; p.solver.solidInertia = 100; let S = sim(compile(p)), r = run(S, S => S.step > 900); let i = 0, o = 0; r.pow.forEach(w => w > 0 ? i += w : o -= w); ok('L-shaped house reaches a steady balance', Math.abs(r.stored) < .02 * i && r.perr < .01 * i, `${i.toFixed(0)} W in, ${o.toFixed(0)} W out, air ${r.Tair.toFixed(1)} degC`);
  p.plan.openings.find(q => q.type === 'window').open = true; const S2 = sim(compile(p)); S2.inherit(S); const r2 = S2.report(); ok('Opening a window keeps the temperatures', Math.abs(r2.Tair - r.Tair) < .3 && r2.tTh === r.tTh, `${r.Tair.toFixed(2)} then ${r2.Tair.toFixed(2)} degC`); for (let q = 0; q < 200; q++) S2.advance(); const r3 = S2.report(); ok('Cold air comes in through the open window', r3.Tair < r.Tair - .5 && !r3.dead, `${r3.Tair.toFixed(2)} degC`); }
for (const k of ['room', 'house', 'ell', 'duplex', 'ac', 'vent']) { const s = compile(PRESETS[k].make()), m = mk(s), g = checkGeometry(s, m), S = new Solver(s, m), r = run(S, S => S.step >= 500); ok(`Example "${k}"`, !g.issues.some(i => i.level !== 'info') && r.perr / Math.max(1, r.gross) < .01 && r.cfl <= 1, `${g.issues.filter(i => i.level !== 'info').map(i => i.text).join()} air ${r.Tair.toFixed(2)} degC, imbalance ${r.perr.toFixed(3)} W, rejected steps ${r.rejects}`); }
{ // Equilibrium search and mesh levels
  const seek = (p, extra = {}) => { const s = p.domain.mode ? compile(p) : p, E = new Equilibrium({ scene: s, mesh: mk(s) }, null, null, extra); while (!E.done) if (!E.advance()) throw new Error('diverged'); return E; };
  const w = seek(PRESETS.wall.make()), q = 20 / (1 / 7.7 + .2 / 1.75 + .04 / .038 + .11 / .77 + 1 / 25), f = Math.max(...w.result.pow); ok('Equilibrium, multilayer wall', w.settled && Math.abs(f / q - 1) < 1e-3, `${f.toFixed(3)} W/m2, exact ${q.toFixed(3)}`);
  const c = seek(PRESETS.closed.make()); ok('Equilibrium, closed room with a 60 degC source', c.settled && Math.abs(c.S.report().Tair - 60) < .4, `${c.S.report().Tair.toFixed(2)} degC`);
  const P = PRESETS.room.make(); Object.assign(P.mesh, { level: 'custom', size: .25, growth: 1.8 }); const E = seek(P), T = E.S.report().Tair, S = E.S, n = S.step; let m = 0, k = 0; while (S.step < n + 2500) { S.advance(); if (S.step > n + 1500) { m += S.Tm; k++; } } m /= k;
  const s = compile(P), R = new Solver({ ...s, solver: { ...s.solver, accel: 50, solidInertia: 100 } }, mk(s)); let a = 0, b = 0; while (R.tTh < 24 * 3600) { R.advance(); if (R.tTh > 22 * 3600) { a += R.Tm; b++; } } a /= b;
  ok('Equilibrium = real-time run over 24 h', E.settled && Math.abs(T - a) < .3, `${T.toFixed(2)} degC against ${a.toFixed(2)} degC`); ok('Real time carries on from the equilibrium', Math.abs(T - m) < .3, `${T.toFixed(2)} -> ${m.toFixed(2)} degC`);
  const msg = [], en = new Engine(q => msg.push(q), true), bx = flat({ bounds: bounds() }); bx.objects = [box('solid', 'Heater', [1, 1, 0], [1.5, 1.5, .5], { thermal: 'power', P: 500 })]; bx.mesh = { size: .4, growth: 2, tol: .02, solidCells: 1 }; en.handle({ type: 'equilibrium', scene: bx, probes: [] }); ok('No equilibrium when heat cannot leave', msg.some(q => q.type === 'never'), msg.map(q => q.type).join());
  const L = ['draft', 'coarse', 'medium', 'fine', 'vfine'].map(l => { const p = PRESETS.house.make(); p.mesh.level = l; return mk(compile(p)).N; }), G = [25e3, 5e4, 1e5, 2e5, 4e5]; ok('Mesh levels reach their number of cells', L.every((v, i) => Math.abs(v / G[i] - 1) < .3), L.join(' '));
}
{ // Changing the type of an object
  const R = PRESETS.room.make(), names = LIBRARY.flatMap(c => c[1]).map(i => i.n); let bad1 = '';
  for (const a of names) for (const b of names) if (a !== b) { const s = JSON.parse(JSON.stringify(R)), q = fromLibrary(item(a), s.objects, 2, 1.5, 90), id = q.id; q.level = s.levels[0].id; s.objects.push(q); const ref = JSON.stringify(fromLibrary(item(b), [], 2, 1.5, 90).size), back = JSON.stringify(q), memo = {};
    retype(q, b, s.objects, memo, 2.5); if (q.id !== id || typeOf(q).n !== b || !q.name.startsWith(b) || !Number.isFinite(q.pos[0] + q.pos[1] + q.pos[2]) || JSON.stringify(q.size) !== ref) bad1 += ` ${a}>${b}`;
    retype(q, a, s.objects, memo, 2.5); const o = JSON.parse(back); for (const k in o) if (!['name', 'pos'].includes(k) && JSON.stringify(o[k]) !== JSON.stringify(q[k])) bad1 += ` ${a}<${b}:${k}`; if (o.pos.some((v, i) => Math.abs(v - q.pos[i]) > .002)) bad1 += ` ${a}<${b}:pos`; }
  ok(`Object types: ${names.length} x ${names.length} changes and back`, !bad1, bad1.slice(0, 200));
  { const q = fromLibrary(item('Radiator'), [], 2, 1.5), m = {}; q.size[0] = 1.8; const z = q.pos[2], go = t => retype(q, t, [q], m, 2.5); go('Fan'); const a = q.size[0]; go('Air conditioner'); go('Person'); const b = q.size[0], g = q.pos[2] - q.size[2] / 2; go('Radiator'); ok('Size set by hand kept between devices only', a === 1.8 && b === .4 && Math.abs(g) < 1e-3 && q.size[0] === 1.8 && Math.abs(q.pos[2] - z) < 2e-3, `${a} ${b} ${g} ${q.size[0]} ${q.pos[2]}`); }
  let bad2 = ''; for (const b of names) { const s = JSON.parse(JSON.stringify(R)); s.mesh.level = 'draft'; const q = s.objects.find(o => o.thermal === 'power' || o.thermal === 'temp' || o.kind === 'fan'); retype(q, b, s.objects, {}, 2.5); const c = compile(sanitize(JSON.parse(JSON.stringify(s)))), S = new Solver(c, mk(c)); for (let i = 0; i < 5; i++) if (!S.advance()) bad2 += ' ' + b; if (!Number.isFinite(S.report().Tair)) bad2 += ' ' + b; } ok('Every type can be simulated after a change', !bad2, bad2);
}
{ // Results saved in a project file and read back
  const P = PRESETS.vent.make(); P.mesh.level = 'draft'; const c = compile(P), A = new Solver(c, mk(c)); for (let i = 0; i < 150; i++) A.advance();
  const st = await decodeState(JSON.parse(JSON.stringify(await encodeState(A.saveState())))), B = new Solver({ ...c, solver: { ...c.solver, steadyWalls: false } }, mk(c)); B.scene = c; const okL = B.loadState(st);
  const f0 = A.fields(), f1 = B.fields(); let d = 0; for (let i = 0; i < f0.length; i++) d = Math.max(d, Math.abs(f0[i] - f1[i]));
  for (let i = 0; i < 100; i++) { A.advance(); B.advance(); } const e = Math.abs(A.report().Tair - B.report().Tair);
  const Q = PRESETS.vent.make(); Q.mesh.level = 'coarse'; const c2 = compile(Q), W = new Solver(c2, mk(c2));
  ok('Saved results read back identical, and the run carries on the same', okL && d < 1e-5 && e < 1e-3, `field gap ${d.toExponential(1)}, after 100 steps ${e.toExponential(1)} K`); ok('Results refused on another mesh', !W.loadState(st));
}
console.log(bad ? `${bad} failure(s)` : 'All checks passed'); process.exitCode = bad ? 1 : 0;
