// Augmented reality view of the results: Chrome on Android (WebXR + ARCore), over https.
// The plan is laid on the camera image by marking a few floor corners of the room the user stands in;
// then air trails coloured by temperature, a temperature slice and the outline of the room are drawn over the camera.
import * as THREE from '../vendor/three.js';
import { inPoly } from './mesher.js';
import { table, FIELDS, MAPS, fieldUnit, fieldTo } from './colormap.js';
import { zoneMesh, quantile, zoneSurface } from './zones.js';

export async function arSupported() {
  try { return !!(window.isSecureContext && navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch (e) { return false; }
}

// ---------------------------------------------------------------- registration
// Rigid fit in the horizontal plane. P: plan points [x, y]; Q: marked floor points [X, Z] in the AR frame.
// The plan is seen from above with y away from the user, so plan (x, y) goes to AR (x, -y) before rotation.
export function fitFloor(P, Q) {
  const n = P.length; if (n < 2) return null; const u = P.map(([x, y]) => [x, -y]), cu = [0, 1].map(d => u.reduce((s, p) => s + p[d], 0) / n), cq = [0, 1].map(d => Q.reduce((s, p) => s + p[d], 0) / n);
  let a = 0, b = 0; for (let i = 0; i < n; i++) { const p = [u[i][0] - cu[0], u[i][1] - cu[1]], q = [Q[i][0] - cq[0], Q[i][1] - cq[1]]; a += p[0] * q[0] + p[1] * q[1]; b += p[0] * q[1] - p[1] * q[0]; }
  const t = Math.atan2(b, a), c = Math.cos(t), s = Math.sin(t), tx = cq[0] - (c * cu[0] - s * cu[1]), tz = cq[1] - (s * cu[0] + c * cu[1]);
  let e = 0; for (let i = 0; i < n; i++) { const X = c * u[i][0] - s * u[i][1] + tx, Z = s * u[i][0] + c * u[i][1] + tz; e += (X - Q[i][0]) ** 2 + (Z - Q[i][1]) ** 2; }
  return { c, s, tx, tz, rms: Math.sqrt(e / n), angle: t };
}
// General fit: corners (2 equations each) and points on walls (1 equation each: distance to the wall line).
// obs: { k: 'c', p: [x, y], q: [X, Z] } or { k: 'e', a: [x, y], b: [x, y], q: [X, Z] }. Unknowns: rotation and translation.
// Returns null when the marks do not fix the position yet (for example points on a single wall).
export function fitPlan(obs, room, cams) { // room: plan polygon; cams: [X, Z] of the phone at each mark
  if (!obs.length) return null; const U = p => [p[0], -p[1]], O = obs.map(o => o.k === 'c' ? { k: 'c', u: U(o.p), q: o.q } : (() => { const a = U(o.a), b = U(o.b), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; return { k: 'e', a, n, q: o.q }; })());
  const rows = (th, tx, tz) => { const c = Math.cos(th), s = Math.sin(th), R = u => [c * u[0] - s * u[1], s * u[0] + c * u[1]], dR = u => [-s * u[0] - c * u[1], c * u[0] - s * u[1]], out = [];
    for (const o of O) { if (o.k === 'c') { const r = R(o.u), d = dR(o.u); out.push([r[0] + tx - o.q[0], d[0], 1, 0], [r[1] + tz - o.q[1], d[1], 0, 1]); }
      else { const m = R(o.n), dm = dR(o.n), w = [o.q[0] - tx, o.q[1] - tz], d0 = o.n[0] * o.a[0] + o.n[1] * o.a[1]; out.push([m[0] * w[0] + m[1] * w[1] - d0, dm[0] * w[0] + dm[1] * w[1], -m[0], -m[1]]); } }
    return out; };
  const normal = R => { const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], g = [0, 0, 0]; let e = 0; for (const [r, ...J] of R) { e += r * r; for (let i = 0; i < 3; i++) { g[i] += J[i] * r; for (let j = 0; j < 3; j++) A[i][j] += J[i] * J[j]; } } return { A, g, e }; };
  const solve3 = (A, b) => { const M = A.map((r, i) => [...r, b[i]]); for (let i = 0; i < 3; i++) { let p = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k; [M[i], M[p]] = [M[p], M[i]]; if (Math.abs(M[i][i]) < 1e-12) return null; for (let k = 0; k < 3; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j < 4; j++) M[k][j] -= f * M[i][j]; } } return M.map((r, i) => r[3] / r[i]); };
  const run = th => { let tx = 0, tz = 0; { const { A, g } = normal(rows(th, 0, 0)), x = solve3([[1, 0, 0], [0, A[1][1] + 1e-9, A[1][2]], [0, A[2][1], A[2][2] + 1e-9]], [0, -g[1], -g[2]]); if (x) { tx = x[1]; tz = x[2]; } } // best translation for this angle
    for (let it = 0; it < 30; it++) { const { A, g } = normal(rows(th, tx, tz)), x = solve3(A.map((r, i) => r.map((v, j) => v + (i === j ? 1e-9 : 0))), g.map(v => -v)); if (!x) break; th += x[0]; tx += x[1]; tz += x[2]; if (Math.abs(x[0]) < 1e-10 && Math.abs(x[1]) + Math.abs(x[2]) < 1e-9) break; }
    th = ((th % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI; return { e: normal(rows(th, tx, tz)).e, th, tx, tz }; };
  const n = rows(0, 0, 0).length, sols = [], noise = 0.02; // 2 cm per aimed point
  for (let k = 0; k < 12; k++) { const r = run(k * Math.PI / 6); if (!sols.some(q => Math.abs(Math.atan2(Math.sin(q.th - r.th), Math.cos(q.th - r.th))) < 0.05 && Math.hypot(q.tx - r.tx, q.tz - r.tz) < 0.1)) sols.push(r); }
  const emin = Math.min(...sols.map(q => q.e)), fits = sols.filter(q => q.e <= emin + Math.max(4 * n * noise * noise, 1e-4)); // solutions that explain the marks as well as the best one
  // The phone was inside the room at every mark: that rules out mirrored solutions
  const inside = q => { if (!room || !cams || !cams.length) return 0; const c = Math.cos(q.th), s = Math.sin(q.th); return cams.filter(w => { const d = [w[0] - q.tx, w[1] - q.tz], u = [c * d[0] + s * d[1], -s * d[0] + c * d[1]]; return inPoly(room, u[0], -u[1]); }).length; };
  fits.forEach(q => { q.in = inside(q); }); const top = Math.max(...fits.map(q => q.in)), keep = fits.filter(q => q.in === top).sort((a, b) => a.e - b.e), best = keep[0];
  // Uncertainty of the position, from the normal matrix, at the scale of the room
  const { A } = normal(rows(best.th, best.tx, best.tz)), col = k => solve3(A, [0, 1, 2].map(i => i === k ? 1 : 0)), inv = [0, 1, 2].map(col), pts = O.flatMap(o => o.k === 'c' ? [o.u] : [o.a]), cx = pts.reduce((t, p) => t + p[0], 0) / pts.length, cz = pts.reduce((t, p) => t + p[1], 0) / pts.length, Rr = Math.max(1, ...pts.map(p => Math.hypot(p[0] - cx, p[1] - cz)));
  const err = inv.every(Boolean) && n >= 3 ? noise * Math.sqrt(Math.max(0, inv[1][1]) + Math.max(0, inv[2][2]) + Math.max(0, inv[0][0]) * Rr * Rr) : Infinity, two = keep.length > 1;
  return { c: Math.cos(best.th), s: Math.sin(best.th), tx: best.tx, tz: best.tz, angle: best.th, rms: Math.sqrt(best.e / n), err, ok: err < 0.08 && !two, ambiguous: two, spare: n - 3 };
}
// Model (x, y, z), z up, to the AR frame (y up). lz: altitude of the floor of the level in the model; floorY: in AR.
export function placement(f, floorY, lz) {
  return new THREE.Matrix4().set(f.c, f.s, 0, f.tx, 0, 0, 1, floorY - lz, f.s, -f.c, 0, f.tz, 0, 0, 0, 1);
}

// ---------------------------------------------------------------- fields
// Cell-centred results on the rectilinear grid, in model coordinates (metres)
class Field {
  constructor(mesh) {
    this.m = mesh; this.n = mesh.n; this.F = mesh.f.map((f, d) => Array.from(f, v => v + mesh.origin[d])); this.C = this.F.map(f => f.slice(1).map((v, i) => (v + f[i]) / 2)); this.data = null;
  }
  find(d, x) { const f = this.F[d]; let a = 0, b = f.length - 1; if (x <= f[0]) return -1; if (x >= f[b]) return this.n[d]; while (b - a > 1) { const m = (a + b) >> 1; if (f[m] <= x) a = m; else b = m; } return a; }
  cell(x, y, z) { const i = this.find(0, x), j = this.find(1, y), k = this.find(2, z), n = this.n; if (i < 0 || j < 0 || k < 0 || i >= n[0] || j >= n[1] || k >= n[2]) return -1; return i + n[0] * (j + n[1] * k); }
  air(q) { return q >= 0 && this.m.owner[q] === -1; }
  // Trilinear interpolation between air cell centres. ch: 0 temperature, 1-3 velocity.
  get(x, y, z, ch, out) {
    const n = this.n, I = [0, 0, 0], W = [0, 0, 0], p = [x, y, z], d = this.data;
    for (let a = 0; a < 3; a++) { const c = this.C[a]; let i = this.find(a, p[a]); if (i < 0) i = 0; if (i >= n[a]) i = n[a] - 1; if (p[a] < c[i]) i--; i = Math.max(0, Math.min(n[a] - 2, i)); I[a] = i; W[a] = n[a] < 2 ? 0 : Math.max(0, Math.min(1, (p[a] - c[i]) / (c[i + 1] - c[i]))); }
    let s = 0; out[0] = out[1] = out[2] = 0;
    for (let q = 0; q < 8; q++) { const i = q & 1, j = q >> 1 & 1, k = q >> 2, c = Math.min(n[0] - 1, I[0] + i) + n[0] * (Math.min(n[1] - 1, I[1] + j) + n[1] * Math.min(n[2] - 1, I[2] + k)); if (this.m.owner[c] !== -1) continue;
      const w = (i ? W[0] : 1 - W[0]) * (j ? W[1] : 1 - W[1]) * (k ? W[2] : 1 - W[2]); if (w <= 0) continue; s += w; if (ch) { out[0] += w * d[5 * c + 1]; out[1] += w * d[5 * c + 2]; out[2] += w * d[5 * c + 3]; } else out[0] += w * d[5 * c]; }
    if (s > 0) { out[0] /= s; out[1] /= s; out[2] /= s; } return s > 0;
  }
}

// ---------------------------------------------------------------- drawing helpers
const POINT_V = `attribute vec4 rgba; uniform float size; uniform float uH; varying vec4 vC;
void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(size * projectionMatrix[1][1] * uH / max(0.05, -mv.z), 1.0, 22.0); vC = rgba; }`;
const POINT_F = `precision mediump float; varying vec4 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d); if (r > 0.25) discard; gl_FragColor = vec4(vC.rgb, vC.a * smoothstep(0.25, 0.1, r)); }`;
function bar(a, b, w, color, opacity = 1) { // thin box from a to b: visible lines on a phone screen
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B), m = new THREE.Mesh(new THREE.BoxGeometry(w, w, Math.max(1e-3, L)), new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: false }));
  m.position.copy(A).add(B).multiplyScalar(0.5); m.lookAt(B); return m;
}
// Many thin boxes in one mesh, with colours and transparency per segment
class Bars {
  constructor() { this.p = []; this.c = []; }
  add(a, b, w, color, alpha = 1) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A); if (d.length() < 1e-4) return; d.normalize(); const t = Math.abs(d.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0), u = t.clone().cross(d).normalize().multiplyScalar(w / 2), v = d.clone().cross(u).normalize().multiplyScalar(w / 2), col = new THREE.Color(color);
    const P = [A, B].flatMap(e => [e.clone().add(u).add(v), e.clone().add(u).sub(v), e.clone().sub(u).sub(v), e.clone().sub(u).add(v)]), F = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [0, 3, 2, 1], [4, 5, 6, 7]];
    for (const [i, j, k, l] of F) for (const q of [i, j, k, i, k, l]) { this.p.push(P[q].x, P[q].y, P[q].z); this.c.push(col.r, col.g, col.b, alpha); }
  }
  mesh() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 4)); return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide })); }
}
function quad(c, e1, e2, color, alpha) { // rectangle of centre c and half-sides e1, e2
  const P = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [0, 1, 2].map(d => c[d] + i * e1[d] + j * e2[d])), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(k => P[k]), 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: alpha, side: THREE.DoubleSide, depthWrite: false }));
}
function label(lines, color) { // name tag that always faces the camera, same size on screen at any distance
  const c = document.createElement('canvas'), g = c.getContext('2d'), f = 'bold 30px system-ui, sans-serif', f2 = '26px system-ui, sans-serif'; g.font = f; const W = Math.ceil(Math.max(...lines.map((t, i) => { g.font = i ? f2 : f; return g.measureText(t).width; }))) + 36, H = 22 + lines.length * 36; c.width = W; c.height = H;
  g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.roundRect(0, 0, W, H, 14); g.fill(); g.fillStyle = color; g.fillRect(0, 0, 10, H); g.fillStyle = '#17242e'; lines.forEach((t, i) => { g.font = i ? f2 : f; g.fillText(t, 22, 40 + 36 * i); });
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true, sizeAttenuation: false })); const k = 0.0005; sp.scale.set(W * k, H * k, 1); sp.renderOrder = 10; return sp;
}
// Crossing of the line through a, b with the line through c, d (horizontal plane), or null when nearly parallel
export function crossing(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], x = r[0] * s[1] - r[1] * s[0], L = Math.hypot(...r) * Math.hypot(...s); if (L < 1e-6 || Math.abs(x) / L < 0.35) return null; // walls within 20 degrees of each other
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / x; return [a[0] + t * r[0], a[1] + t * r[1]];
}
const HOT = '#ff5a36', COLD = '#3d8bff', AIR = '#19b3a6', OUT = '#8e5bd6', PASSIVE = '#d9dee2', PROBE = '#ffd43b';
// How an element of the simulation is drawn: colour, label, whether it matters for heat or air
function look(o, fT) {
  const n = v => Math.round(v * 10) / 10;
  if (o.kind === 'fan') { const c = !o.tempOn ? AIR : o.T >= 20 ? HOT : COLD; return { c, key: true, text: [o.name, `${n(o.speed)} m/s${o.tempOn ? ' · ' + fT(o.T) : ''}`] }; }
  if (o.kind === 'heat') return { c: o.P >= 0 ? HOT : COLD, key: true, text: [o.name, `${Math.round(o.P)} W`] };
  if (o.kind === 'probe') return { c: PROBE, key: true, text: [o.name] };
  if (o.kind === 'solid' && o.thermal === 'power') return { c: o.P >= 0 ? HOT : COLD, key: true, text: [o.name, `${Math.round(o.P)} W`] };
  if (o.kind === 'solid' && o.thermal === 'temp') return { c: o.T >= 20 ? HOT : COLD, key: true, text: [o.name, fT(o.T)] };
  if (o.kind === 'solid') return { c: PASSIVE, key: false };
  return null;
}
const FACE = { supply: AIR, extract: OUT, leak: '#9aa7b0' };
const ring = (r, color) => { const g = new THREE.RingGeometry(r * 0.72, r, 40).rotateX(-Math.PI / 2); return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false })); };
// aria-* and role must be attributes, the rest are properties
const h = (tag, attr = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attr)) k.includes('-') || k === 'role' ? e.setAttribute(k, v) : e[k] = v; e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false)); return e; };

// ---------------------------------------------------------------- session
// api: { rooms: [{ id, name, level, lz, H, clear: [[x, y]], walls: [{ a, b, t }], openings: [{ a, b, type }] }], room, results: () => ({ mesh, data, umax }), map, range: () => [lo, hi], units: { T: v => text }, onExit }
export class ARView {
  constructor(api) { this.api = api; }
  async start() {
    const A = this.api; this.room = A.rooms.find(r => r.id === A.room) || A.rooms[0]; if (!this.room) throw new Error('No room in the plan.');
    this.root = h('div', { id: 'ar' }); document.body.append(this.root); this.root.addEventListener('beforexrselect', e => e.preventDefault()); // buttons are not AR taps
    let session; try { session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['hit-test', 'dom-overlay'], domOverlay: { root: this.root } }); }
    catch (e) { this.root.remove(); throw e; }
    this.session = session; document.body.classList.add('in-ar');
    const R = this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: false }); R.setPixelRatio(1); R.xr.enabled = true; R.xr.setReferenceSpaceType('local'); R.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(); this.model = new THREE.Group(); this.model.matrixAutoUpdate = false; this.model.visible = false; this.scene.add(this.model);
    this.reticle = ring(0.06, '#ffffff'); this.reticle.matrixAutoUpdate = false; this.reticle.visible = false; this.scene.add(this.reticle); this.marks = new THREE.Group(); this.scene.add(this.marks);
    this.opt = { flow: true, slice: false, cloud: false, zones: false, outline: true, elements: true, height: 1.1, speed: 3, field: A.field && FIELDS[A.field] ? A.field : 'T', share: A.share || 10 }; this.state = 'calib'; this.points = []; this.target = 0; this.fit = null; this.clock = 0; this.sliceAt = -1; this.hidden = false; this.hid = []; this.fy = null; this.cam = null;
    this.guide = new THREE.Group(); this.scene.add(this.guide);
    await R.xr.setSession(session); const viewer = await session.requestReferenceSpace('viewer'); this.hits = await session.requestHitTestSource({ space: viewer });
    session.addEventListener('end', () => this.cleanup());
    this.field = null; this.ui(); this.setRoom(this.room); R.setAnimationLoop((t, frame) => this.frame(t, frame));
  }
  stop() { try { this.session && this.session.end(); } catch (e) { this.cleanup(); } }
  cleanup() {
    if (this.gone) return; this.gone = true; try { this.renderer.setAnimationLoop(null); this.hits && this.hits.cancel && this.hits.cancel(); } catch (e) { /* session already closed */ }
    this.renderer.dispose(); this.root.remove(); document.body.classList.remove('in-ar'); this.api.onExit && this.api.onExit();
  }
  // ------------------------------------------------------------ room and registration
  setRoom(r) {
    this.room = r; this.points = []; this.fit = null; this.hidden = false; this.hid = []; this.model.visible = false; this.marks.clear(); this.built = null;
    this.corners = r.clear.map(p => [p[0], p[1]]); const C = this.corners, len = i => Math.hypot(C[(i + 1) % C.length][0] - C[i][0], C[(i + 1) % C.length][1] - C[i][1]);
    this.tg = { k: 'e', i: C.map((_, i) => i).sort((a, b) => len(b) - len(a))[0] }; this.mode = 'e'; this.edit = null; // start with the longest wall
    this.state = this.fy === null ? 'floor' : 'calib'; this.drawPlan(); this.refresh();
  }
  edge(i) { const C = this.corners; return [C[i], C[(i + 1) % C.length]]; }
  wallName(i) { return String.fromCharCode(65 + i % 26); }
  setFloor() { const p = this.aim; if (!p || p.kind !== 'floor') { this.say('Aim at a clear patch of floor until the white ring appears.'); return; } this.fy = p.y; this.points = []; this.marks.clear(); this.solve(); this.state = 'calib'; this.refresh(); }
  floorAgain() { this.fy = null; this.state = 'floor'; this.hidden = false; this.hid = []; this.points = []; this.marks.clear(); this.solve(); this.refresh(); }
  // Marks the aimed point: a corner, or any point where the target wall meets the floor or the ceiling
  mark() {
    if (this.state === 'floor') { this.setFloor(); return; }
    const p = this.aim; if (!p || p.kind === 'wall') { this.say(p ? 'That is the middle of a wall: aim at its foot, or at its top along the ceiling.' : 'Aim the centre dot at the floor, or up at the ceiling edge.'); return; }
    if (this.hidden) { this.hid.push([p.x, p.z]); if (this.hid.length < 4) { this.refresh(); return; } const c = crossing(...this.hid); if (!c) { this.hid.length = 2; this.say('These two walls do not cross: mark two points on the other wall of the corner.'); return; } this.hid = []; this.put(c[0], c[1], true); return; }
    this.put(p.x, p.z, false);
  }
  put(X, Z, hidden) {
    const t = this.tg, was = this.edit; this.edit = null; if (was) this.drop(q => q.id === was); if (t.k === 'c') this.drop(q => q.k === 'c' && q.i === t.i); const id = (this.nid = (this.nid || 0) + 1);
    this.points.push({ k: t.k, i: t.i, X, Z, cam: this.cam ? [...this.cam] : null, hidden, id }); const Y = this.fy;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), new THREE.MeshBasicMaterial({ color: hidden ? '#3d8bff' : t.k === 'c' ? '#1fa187' : '#ffd43b', depthTest: false })); dot.position.set(X, this.aim && this.aim.kind === 'ceiling' && !hidden ? this.aim.y : Y, Z); dot.userData.id = id; dot.userData.c = '#' + dot.material.color.getHexString(); this.marks.add(dot);
    this.solve(); if (was) { this.hidden = this.mode === 'h'; this.refresh(); } else this.next();
  }
  drop(f) { for (const q of this.points.filter(f)) this.marks.children.filter(m => m.userData.id === q.id).forEach(m => this.marks.remove(m)); this.points = this.points.filter(q => !f(q)); }
  // Kind of mark: a corner, a point where a wall meets the floor or the ceiling, or a hidden corner (two points on each of its walls)
  setMode(m) {
    const n = this.corners.length, t = this.tg; this.mode = m; this.hidden = m === 'h'; this.hid = []; this.edit = null;
    if (m === 'e' && t.k === 'c') this.tg = { k: 'e', i: t.i }; else if (m !== 'e' && t.k === 'e') this.tg = { k: 'c', i: t.i % n };
    this.refresh();
  }
  // Correct one mark: select it on the plan, aim again and Replace, or Delete it
  select(id) { const q = this.points.find(x => x.id === id); if (!q) return; this.edit = id; this.tg = { k: q.k, i: q.i }; this.mode = q.hidden ? 'h' : q.k; this.hidden = !!q.hidden; this.hid = []; this.refresh(); }
  paintMarks() { for (const m of this.marks.children) { const on = m.userData.id === this.edit; m.scale.setScalar(on ? 2.2 : 1); if (on) m.material.color.set('#e8590c'); else if (m.userData.c) m.material.color.set(m.userData.c); } } // the selected mark stands out in the camera view
  remove() { const id = this.edit; this.edit = null; this.drop(q => q.id === id); this.solve(); }
  cancel() { this.edit = null; this.hidden = this.mode === 'h'; this.hid = []; this.refresh(); }
  // How far each mark is from where the fit puts its corner or wall (m)
  residuals() { const f = this.fit; for (const q of this.points) { q.res = null; if (!f || f.ambiguous) continue; const d = [q.X - f.tx, q.Z - f.tz], u = [f.c * d[0] + f.s * d[1], -f.s * d[0] + f.c * d[1]], P = [u[0], -u[1]];
    if (q.k === 'c') { const c = this.corners[q.i]; q.res = Math.hypot(P[0] - c[0], P[1] - c[1]); } else { const [a, b] = this.edge(q.i), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; q.res = Math.abs((P[0] - a[0]) * (b[1] - a[1]) - (P[1] - a[1]) * (b[0] - a[0])) / L; } } }
  next() {
    const n = this.corners.length, t = this.tg;
    if (this.mode === 'h') { this.hidden = true; this.hid = []; }
    if (t.k === 'c') { const used = new Set(this.points.filter(q => q.k === 'c').map(q => q.i)); for (let k = 1; k <= n; k++) { const i = (t.i + k) % n; if (!used.has(i)) { this.tg = { k: 'c', i }; break; } } }
    else if (this.points.filter(q => q.k === 'e' && q.i === t.i).length >= 2) this.tg = { k: 'e', i: (t.i + 1) % n }; // two points per wall, then the next wall
    this.refresh();
  }
  undo() { if (this.hidden && this.hid.length) { this.hid.pop(); this.refresh(); return; } const q = this.points[this.points.length - 1]; if (!q) return; this.drop(x => x.id === q.id); this.tg = { k: q.k, i: q.i }; this.solve(); }
  solve() {
    const P = this.points, obs = P.map(q => q.k === 'c' ? { k: 'c', p: this.corners[q.i], q: [q.X, q.Z] } : (([a, b]) => ({ k: 'e', a, b, q: [q.X, q.Z] }))(this.edge(q.i)));
    this.fit = P.length && this.fy !== null ? fitPlan(obs, this.corners, P.filter(q => q.cam).map(q => q.cam)) : null; const f = this.fit;
    this.residuals(); if (f && !f.ambiguous && f.err < 0.5) { this.model.matrix.copy(placement(f, this.fy, this.room.lz)); this.model.matrixWorldNeedsUpdate = true; this.model.visible = true; this.build(); } else this.model.visible = false;
    this.refresh();
  }
  // Hidden corner: the walls marked so far, extended so that one sees them cross, and the corner they give
  drawGuide() {
    const G = this.guide; G.visible = this.hidden; if (!this.hidden) return; G.traverse(m => { if (m.geometry) m.geometry.dispose(); }); G.clear(); const y = (this.fy ?? 0) + 0.01, B = new Bars(), A = this.aim && this.aim.kind !== 'wall' ? [this.aim.x, this.aim.z] : null, q = A ? [...this.hid, A] : [...this.hid], P3 = p => [p[0], y, p[1]];
    const line = (a, b, c) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.05) return; const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; B.add(P3([a[0] - 4 * u[0], a[1] - 4 * u[1]]), P3([b[0] + 4 * u[0], b[1] + 4 * u[1]]), 0.008, c, 0.55); B.add(P3(a), P3(b), 0.025, c, 1); };
    if (q[1]) line(q[0], q[1], '#ffd43b'); if (q[3]) line(q[2], q[3], '#ffd43b'); this.hid.forEach(p => B.add(P3(p), [p[0], y + 0.12, p[1]], 0.03, '#ffd43b'));
    const c = q.length === 4 ? crossing(...q) : null; if (c) { B.add(P3(c), [c[0], y + (this.room.H || 2.5), c[1]], 0.02, '#3d8bff'); const r = ring(0.1, '#3d8bff'); r.position.set(c[0], y, c[1]); G.add(r); } this.cross = c; G.add(B.mesh());
  }
  done() { if (!this.fit || !this.fit.ok) return; this.state = 'view'; this.hidden = false; this.hid = []; this.reticle.visible = false; this.marks.visible = false; this.refresh(); }
  recalibrate() { this.state = this.fy === null ? 'floor' : 'calib'; this.marks.visible = true; this.refresh(); }
  // ------------------------------------------------------------ scene content, in model coordinates
  build() {
    const r = this.room, key = r.id; if (this.built === key) return; this.built = key; this.model.clear();
    const res = this.api.results(); this.field = new Field(res.mesh); this.field.data = res.data; this.dataRef = res.data;
    // Outline: floor and ceiling of the room, and its corners
    this.outline = new THREE.Group(); const C = this.corners, z0 = r.lz + 0.005, z1 = r.lz + r.H - 0.005;
    C.forEach((a, i) => { const b = C[(i + 1) % C.length]; this.outline.add(bar([a[0], a[1], z0], [b[0], b[1], z0], 0.014, '#ffffff', 0.9), bar([a[0], a[1], z1], [b[0], b[1], z1], 0.01, '#ffffff', 0.55), bar([a[0], a[1], z0], [a[0], a[1], z1], 0.01, '#ffffff', 0.55)); });
    this.model.add(this.outline);
    // Seeds: air cells of the room
    const F = this.field, [nx, ny, nz] = F.n, box = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of C) { box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]); } this.box = box; this.elems = this.elements(); this.model.add(this.elems);
    this.seeds = []; for (let k = 0; k < nz; k++) { const z = F.C[2][k]; if (z <= r.lz || z >= r.lz + r.H) continue; for (let j = 0; j < ny; j++) { const y = F.C[1][j]; if (y < box[1] || y > box[3]) continue; for (let i = 0; i < nx; i++) { const x = F.C[0][i], q = i + nx * (j + ny * k); if (F.air(q) && inPoly(C, x, y)) this.seeds.push(q); } } }
    // Trails: K points per particle
    const n = this.N = Math.min(900, Math.max(250, this.seeds.length * 2)), K = this.K = 12; this.P = new Float32Array(n * K * 3); this.life = new Float32Array(n);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * K * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('rgba', new THREE.BufferAttribute(new Uint8Array(n * K * 4), 4, true).setUsage(THREE.DynamicDrawUsage));
    this.pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: POINT_V, fragmentShader: POINT_F, uniforms: { size: { value: 0.022 }, uH: { value: 600 } }, transparent: true, depthWrite: false })); this.pts.frustumCulled = false; this.model.add(this.pts);
    for (let i = 0; i < n; i++) this.spawn(i, Math.random());
    // Horizontal slice over the room
    const W = box[2] - box[0], D = box[3] - box[1], res2 = 0.04, tw = Math.max(2, Math.min(256, Math.ceil(W / res2))), th = Math.max(2, Math.min(256, Math.ceil(D / res2)));
    this.sTex = new THREE.DataTexture(new Uint8Array(tw * th * 4), tw, th); this.sTex.magFilter = this.sTex.minFilter = THREE.LinearFilter; this.sTex.colorSpace = THREE.SRGBColorSpace;
    this.slice = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ map: this.sTex, transparent: true, side: THREE.DoubleSide, depthWrite: false })); this.slice.position.set(box[0] + W / 2, box[1] + D / 2, r.lz + this.opt.height); this.model.add(this.slice); this.sliceAt = -1;
    this.reg = this.region(); this.scale(); this.cloud = this.makeCloud(); this.model.add(this.cloud);
    this.zones = new THREE.Group(); this.zones.position.set(...res.mesh.origin); this.zoneMeshes = [0, 1].map(() => { const q = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })); q.frustumCulled = false; q.renderOrder = 4; this.zones.add(q); return q; }); this.model.add(this.zones); this.zm = null;
    if (!this.lights) { this.lights = new THREE.HemisphereLight('#ffffff', '#8a8f95', 2.2); this.scene.add(this.lights); }
    this.apply();
  }
  // Walls, doors, windows and objects of the level, from the scene the results were computed on (absolute coordinates)
  elements() {
    const G = new THREE.Group(), B = new Bars(), sc = this.api.scene(), O = sc.origin || [0, 0, 0], lv = this.room.lv, fT = this.api.units.T, inside = p => { const b = this.box, m = 0.4; return p[0] > b[0] - m && p[0] < b[2] + m && p[1] > b[1] - m && p[1] < b[3] + m; };
    const frame = o => { const t = (o.rotZ || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), h = o.size.map(v => v / 2); return { X: [c * h[0], s * h[0], 0], Y: [-s * h[1], c * h[1], 0], Z: [0, 0, h[2]], p: o.pos }; };
    const at = (f, i, j, k) => [0, 1, 2].map(d => f.p[d] + i * f.X[d] + j * f.Y[d] + k * f.Z[d]);
    const box = (f, w, color, alpha) => { for (const [a, b] of [[[-1, -1, -1], [1, -1, -1]], [[-1, 1, -1], [1, 1, -1]], [[-1, -1, 1], [1, -1, 1]], [[-1, 1, 1], [1, 1, 1]], [[-1, -1, -1], [-1, 1, -1]], [[1, -1, -1], [1, 1, -1]], [[-1, -1, 1], [-1, 1, 1]], [[1, -1, 1], [1, 1, 1]], [[-1, -1, -1], [-1, -1, 1]], [[1, -1, -1], [1, -1, 1]], [[-1, 1, -1], [-1, 1, 1]], [[1, 1, -1], [1, 1, 1]]]) B.add(at(f, ...a), at(f, ...b), w, color, alpha); };
    const faces = (o, f) => { for (const [k, q] of Object.entries(o.faces || {})) { if (!q || !q.type) continue; const col = FACE[q.type] || (['temp', 'power', 'flux'].includes(q.type) ? ((q.type === 'temp' ? q.T >= 20 : (q.P ?? q.q ?? 0) >= 0) ? HOT : COLD) : null); if (!col) continue;
      const d = 'xyz'.indexOf(k[0]), sg = k[1] === '+' ? 1 : -1, E = [f.X, f.Y, f.Z], o2 = [0, 1, 2].filter(i => i !== d); if (d < 0) continue; const c = [0, 1, 2].map(i => f.p[i] + sg * 1.01 * E[d][i]); G.add(quad(c, E[o2[0]], E[o2[1]], col, 0.45)); } };
    for (const o0 of sc.objects) { // the computed scene is shifted so that it starts at 0: back to plan coordinates
      if (o0.lv !== lv || o0.disabled || !o0.pos) continue; const o = { ...o0, pos: o0.pos.map((v, i) => v + O[i]) }; const f = o.size && o.pos ? frame(o) : null; if (!f) continue;
      if (o.src === 'wall') { const near = inside(o.pos); box(f, near ? 0.008 : 0.006, '#ffffff', near ? 0.3 : 0.18); faces(o, f); continue; }
      if (o.src === 'opening') { const glass = /^glass/.test(o.material || ''), col = o.kind === 'opening' ? '#7bd389' : glass ? '#5fb4ff' : '#ffb347', near = inside(o.pos); box(f, near ? 0.012 : 0.008, col, near ? 0.9 : 0.5); faces(o, f); continue; }
      if (o.src === 'stairs') { box(f, 0.008, PASSIVE, 0.5); continue; }
      if (o.src || o.kind === 'refine' || o.kind === 'opening') continue;
      const L = look(o, fT); if (!L) continue; const near = inside(o.pos), a = near ? 1 : 0.45;
      if (o.kind === 'probe') { const m = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), new THREE.MeshBasicMaterial({ color: PROBE, transparent: true, opacity: a })); m.position.set(...o.pos); G.add(m); }
      else { box(f, L.key ? 0.018 : 0.01, L.c, L.key ? a : 0.55 * a); if (L.key) { const m = new THREE.Mesh(new THREE.BoxGeometry(o.size[0], o.size[1], o.size[2]), new THREE.MeshBasicMaterial({ color: L.c, transparent: true, opacity: 0.16 * a, depthWrite: false })); m.position.set(...o.pos); m.rotation.z = (o.rotZ || 0) * Math.PI / 180; G.add(m); } faces(o, f); }
      if (o.kind === 'fan') { const az = (o.az || 0) * Math.PI / 180, el = (o.el || 0) * Math.PI / 180, d = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)], e = o.pos.map((v, i) => v + 0.7 * d[i]); B.add(o.pos, e, 0.025, L.c, a); const cone = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 16), new THREE.MeshBasicMaterial({ color: L.c, transparent: true, opacity: a })); cone.position.set(...e); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...d)); G.add(cone); }
      if (L.key && L.text) { const sp = label(L.text, L.c); sp.material.opacity = near ? 1 : 0.7; sp.position.set(o.pos[0], o.pos[1], o.pos[2] + (o.size ? o.size[2] / 2 : 0) + 0.2); G.add(sp); }
    }
    G.add(B.mesh()); return G;
  }
  spawn(i, age = 0) {
    const F = this.field, K = this.K; let x = 0, y = 0, z = 0; if (this.seeds.length) { const q = this.seeds[Math.floor(Math.random() * this.seeds.length)], [nx, ny] = F.n, a = q % nx, b = Math.floor(q / nx) % ny, c = Math.floor(q / (nx * ny)), j = (d, k) => F.F[d][k] + Math.random() * (F.F[d][k + 1] - F.F[d][k]); x = j(0, a); y = j(1, b); z = j(2, c); }
    for (let k = 0; k < K; k++) { const a = 3 * (i * K + k); this.P[a] = x; this.P[a + 1] = y; this.P[a + 2] = z; } this.life[i] = 3 + 6 * Math.random() - 5 * age;
  }
  // Value of the displayed field at a point (temperature and velocity interpolated, pressure of the cell)
  value(x, y, z, v) {
    const F = this.field, f = this.opt.field; if (f === 'T') return F.get(x, y, z, 0, v) ? v[0] : NaN; if (f === 'P') { const q = F.cell(x, y, z); return F.air(q) ? F.data[5 * q + 4] : NaN; }
    if (!F.get(x, y, z, 1, v)) return NaN; return f === 'W' ? v[2] : Math.hypot(v[0], v[1], v[2]);
  }
  // Air cells around the room (its level, its box and 1 m around): where the range, the cloud and the zones are computed
  region() {
    const F = this.field, r = this.room, b = this.box, [nx, ny, nz] = F.n, out = []; for (let k = 0; k < nz; k++) { const z = F.C[2][k]; if (z <= r.lz || z >= r.lz + r.H) continue; for (let j = 0; j < ny; j++) { const y = F.C[1][j]; if (y < b[1] - 1 || y > b[3] + 1) continue; for (let i = 0; i < nx; i++) { const x = F.C[0][i]; if (x < b[0] - 1 || x > b[2] + 1) continue; const q = i + nx * (j + ny * k); if (F.air(q)) out.push(q); } } }
    return out;
  }
  // Colour scale of the displayed field over that region, without the extremes
  scale() {
    const K = FIELDS[this.opt.field], d = this.field.data, v = this.reg.map(q => K.get(d, 5 * q)).sort((a, b) => a - b); let lo = v.length ? v[Math.floor(0.02 * (v.length - 1))] : 0, hi = v.length ? v[Math.floor(0.98 * (v.length - 1))] : 1;
    if (K.sym) { const m = Math.max(Math.abs(lo), Math.abs(hi), 0.01); lo = -m; hi = m; } const min = this.opt.field === 'T' ? 0.5 : 0.01; if (hi - lo < min) { const c = (lo + hi) / 2; lo = c - min / 2; hi = c + min / 2; }
    this.range = [lo, hi]; this.lut = table(this.opt.field === 'T' ? this.api.map || 'thermal' : K.map);
  }
  // Cloud: one soft point per air cell, more visible towards the ends of the scale
  makeCloud() {
    const F = this.field, R = this.reg, n = R.length, g = new THREE.BufferGeometry(), pos = new Float32Array(3 * n), [nx, ny] = F.n; let size = 0;
    R.forEach((q, k) => { const i = q % nx, j = Math.floor(q / nx) % ny, l = Math.floor(q / (nx * ny)); pos[3 * k] = F.C[0][i]; pos[3 * k + 1] = F.C[1][j]; pos[3 * k + 2] = F.C[2][l]; size += Math.cbrt((F.F[0][i + 1] - F.F[0][i]) * (F.F[1][j + 1] - F.F[1][j]) * (F.F[2][l + 1] - F.F[2][l])); });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('rgba', new THREE.BufferAttribute(new Uint8Array(4 * n), 4, true));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: POINT_V, fragmentShader: POINT_F, uniforms: { size: { value: 1.1 * size / Math.max(1, n) }, uH: { value: 600 } }, transparent: true, depthWrite: false })); m.frustumCulled = false; m.renderOrder = 3; return m;
  }
  paintCloud() {
    const R = this.reg, d = this.field.data, K = FIELDS[this.opt.field], c = this.cloud.geometry.attributes.rgba, a = c.array, [lo, hi] = this.range;
    R.forEach((q, k) => { const v = K.get(d, 5 * q), x = Math.min(1, Math.max(0, (v - lo) / (hi - lo))), e = Math.pow(Math.abs(x - 0.5) * 2, 2.2); this.colour(v, a, 4 * k); a[4 * k + 3] = Math.round(200 * e); }); c.needsUpdate = true;
  }
  // Zones: closed surfaces around the given share of the hottest and coldest air of the region (or highest and lowest values)
  paintZones() {
    const m = this.api.results().mesh, F = this.field, K = FIELDS[this.opt.field]; if (!this.zm || this.zm.m !== m) { const z = zoneMesh(m), keep = new Uint8Array(m.N); this.reg.forEach(q => { keep[q] = 1; }); z.air = 0; for (let q = 0; q < m.N; q++) { if (!keep[q]) z.vol[q] = 0; z.air += z.vol[q]; } z.m = m; this.zm = z; this.zval = new Float32Array(m.N); }
    const z = this.zm, val = this.zval, d = F.data, sh = this.opt.share / 100; for (let q = 0; q < m.N; q++) val[q] = z.vol[q] ? K.get(d, 5 * q) : 0;
    const st = MAPS[this.opt.field === 'T' ? this.api.map || 'thermal' : K.map].stops;
    [1, -1].forEach((sign, i) => { const thr = quantile(m, z, val, sign > 0 ? 1 - sh : sh), r = zoneSurface(m, z, val, thr, sign), g = new THREE.BufferGeometry(), M = this.zoneMeshes[i]; g.setAttribute('position', new THREE.Float32BufferAttribute(r.pos, 3)); g.setIndex(r.idx); if (r.pos.length) g.computeVertexNormals(); M.geometry.dispose(); M.geometry = g; M.material.color.set(st[sign > 0 ? st.length - 2 : 1]); });
  }
  colour(T, out, o) { const [lo, hi] = this.range, t = Math.min(255, Math.max(0, Math.round((T - lo) / Math.max(1e-9, hi - lo) * 255))); out[o] = this.lut[4 * t]; out[o + 1] = this.lut[4 * t + 1]; out[o + 2] = this.lut[4 * t + 2]; }
  move(dt) {
    const F = this.field, P = this.P, K = this.K, v = [0, 0, 0], tv = [0, 0, 0], g = this.pts.geometry, gp = g.attributes.position.array, gc = g.attributes.rgba.array, sp = this.opt.speed, r = this.room, m = 0.6, b = this.box;
    this.trail = (this.trail || 0) + dt; const shift = this.trail > 0.06 / Math.sqrt(sp); if (shift) this.trail = 0;
    for (let i = 0; i < this.N; i++) {
      const h0 = 3 * i * K; let x = P[h0], y = P[h0 + 1], z = P[h0 + 2]; F.get(x, y, z, 1, v); const mx = x + 0.5 * dt * sp * v[0], my = y + 0.5 * dt * sp * v[1], mz = z + 0.5 * dt * sp * v[2]; F.get(mx, my, mz, 1, v); x += dt * sp * v[0]; y += dt * sp * v[1]; z += dt * sp * v[2]; this.life[i] -= dt;
      const out = x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m || z < r.lz || z > r.lz + r.H + 0.3 || !F.air(F.cell(x, y, z));
      if (this.life[i] < 0 || out) this.spawn(i); else { if (shift) P.copyWithin(h0 + 3, h0, h0 + 3 * (K - 1)); P[h0] = x; P[h0 + 1] = y; P[h0 + 2] = z; }
      const val = this.value(P[h0], P[h0 + 1], P[h0 + 2], tv); const fade = Math.min(1, Math.max(0, this.life[i])); gp.set(P.subarray(h0, h0 + 3 * K), h0);
      for (let k = 0; k < K; k++) { const o = 4 * (i * K + k); this.colour(val, gc, o); gc[o + 3] = Number.isFinite(val) ? 255 * fade * (1 - k / K) ** 1.3 : 0; }
    }
    g.attributes.position.needsUpdate = true; g.attributes.rgba.needsUpdate = true;
  }
  paintSlice() {
    const F = this.field, t = this.sTex, w = t.image.width, hh = t.image.height, o = t.image.data, b = this.box, z = this.room.lz + this.opt.height, v = [0, 0, 0], C = this.corners;
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) { const x = b[0] + (i + 0.5) / w * (b[2] - b[0]), y = b[1] + (j + 0.5) / hh * (b[3] - b[1]), a = 4 * (i + w * j); const val = inPoly(C, x, y) && F.air(F.cell(x, y, z)) ? this.value(x, y, z, v) : NaN; if (Number.isFinite(val)) { this.colour(val, o, a); o[a + 3] = 135; } else o[a + 3] = 0; }
    t.needsUpdate = true; this.slice.position.z = z; this.sliceAt = this.opt.height;
  }
  apply() { if (!this.pts) return; this.pts.visible = this.opt.flow; this.slice.visible = this.opt.slice; this.outline.visible = this.opt.outline; this.elems.visible = this.opt.elements; this.cloud.visible = this.opt.cloud; this.zones.visible = this.opt.zones; if (this.opt.cloud) this.paintCloud(); if (this.opt.zones) this.paintZones(); if (this.opt.slice) this.paintSlice(); this.legend(); }
  // ------------------------------------------------------------ frame loop
  frame(t, frame) {
    const dt = Math.min(0.05, (t - (this.t0 || t)) / 1000); this.t0 = t; if (!frame) return;
    const ref = this.renderer.xr.getReferenceSpace(), hs = this.hits ? frame.getHitTestResults(this.hits) : []; this.hit = null;
    if (hs.length) { const pose = hs[0].getPose(ref); if (pose) { const M = new THREE.Matrix4().fromArray(pose.transform.matrix), up = new THREE.Vector3().setFromMatrixColumn(M, 1); this.hit = { x: M.elements[12], y: M.elements[13], z: M.elements[14], flat: up.y > 0.85 }; } }
    // What the centre of the screen aims at: the floor, the line where walls meet the ceiling (ray met with the ceiling plane), or a wall
    const vp = frame.getViewerPose(ref); this.aim = null; let up = false;
    if (vp) { const m = vp.transform.matrix, o = [m[12], m[13], m[14]], d = [-m[8], -m[9], -m[10]]; this.cam = [o[0], o[2]]; up = d[1] > 0.12;
      if (up && this.fy !== null && this.state !== 'floor') { const top = this.fy + this.room.H, t = (top - o[1]) / d[1]; if (t > 0.3 && t < 9) this.aim = { x: o[0] + t * d[0], y: top, z: o[2] + t * d[2], kind: 'ceiling' }; } }
    if (!this.aim && !up && this.hit && this.hit.flat && (this.fy === null || this.state === 'floor' || Math.abs(this.hit.y - this.fy) < 0.25)) this.aim = { ...this.hit, kind: 'floor' };
    if (!this.aim && this.hit) this.aim = { ...this.hit, kind: 'wall' };
    const A = this.aim; this.reticle.visible = this.state !== 'view' && !!A; if (A) { this.reticle.matrix.makeTranslation(A.x, A.y, A.z); this.reticle.material.color.set(A.kind === 'floor' ? '#ffffff' : A.kind === 'ceiling' ? '#7fe0ff' : '#ff8a3d'); }
    if (this.state === 'calib') this.drawGuide(); else this.guide.visible = false;
    if ((A && A.kind) !== this.lastKind) { this.lastKind = A && A.kind; this.refresh(); }
    const L = this.renderer.xr.getBaseLayer && this.renderer.xr.getBaseLayer(); if (this.pts && L) this.pts.material.uniforms.uH.value = this.cloud.material.uniforms.uH.value = (L.framebufferHeight || 1200) / 2;
    const res = this.api.results(); if (this.field && res.data && res.data !== this.dataRef) { this.field.data = this.dataRef = res.data; this.clock += 1; } // results change while a run goes on
    if (this.field && this.model.visible) { if (this.opt.flow) this.move(dt); if (this.opt.slice && (this.sliceAt !== this.opt.height || (this.clock && (this.slow = (this.slow || 0) + dt) > 1))) { this.slow = 0; this.clock = 0; this.paintSlice(); }
      if (this.clock && (this.opt.cloud || this.opt.zones) && (this.slow2 = (this.slow2 || 0) + dt) > 2) { this.slow2 = 0; this.clock = 0; if (this.opt.cloud) this.paintCloud(); if (this.opt.zones) this.paintZones(); } }
    this.renderer.render(this.scene, this.camera);
  }
  // ------------------------------------------------------------ overlay
  say(text) { this.msg.textContent = text; }
  ui() {
    const A = this.api, rooms = h('select', { 'aria-label': 'Room', onchange: e => this.setRoom(A.rooms.find(r => r.id === e.target.value)) }, A.rooms.map(r => h('option', { value: r.id }, A.rooms.some(q => q.level !== r.level) ? `${r.name} (${r.level})` : r.name))); rooms.value = this.room.id; this.roomSel = rooms;
    this.msg = h('p', { className: 'armsg' }); this.plan = h('canvas', { className: 'arplan', width: 520, height: 360, onclick: e => this.pickCorner(e) });
    const B = (t, fn, cls = '') => h('button', { className: 'arb ' + cls, onclick: fn }, t);
    this.bMark = B('Mark', () => this.edit ? this.mark() : this.mark(), 'p'); this.bUndo = B('Undo', () => this.edit ? this.remove() : this.undo()); this.bDone = B('Done', () => this.edit ? this.cancel() : this.done(), 'p');
    const tog = (k, t) => { const b = B(t, () => { this.opt[k] = !this.opt[k]; this.apply(); this.refresh(); }); b.dataset.k = k; return b; };
    const hi = h('input', { type: 'range', min: 0.1, max: 2.4, step: 0.05, value: this.opt.height, oninput: e => { this.opt.height = Math.min(+e.target.value, this.room.H - 0.05); this.hl.textContent = `${this.opt.height.toFixed(2)} m`; } }); this.hl = h('span', {}, `${this.opt.height.toFixed(2)} m`);
    const sp = h('select', { 'aria-label': 'Speed of the trails', onchange: e => { this.opt.speed = +e.target.value; } }, [[1, 'Real speed'], [3, 'Speed ×3'], [10, 'Speed ×10']].map(([v, t]) => h('option', { value: v }, t))); sp.value = String(this.opt.speed);
    this.modes = [['c', 'Corner'], ['e', 'Wall point'], ['h', 'Hidden corner']].map(([m, t]) => { const b = B(t, () => this.setMode(m), 'seg'); b.dataset.m = m; return b; }); this.bPlan = h('button', { className: 'arzoom', 'aria-label': 'Enlarge the plan', onclick: () => { this.top.classList.toggle('big'); this.drawPlan(); } }, '⤢');
    this.top = h('div', { className: 'artop' }, h('div', { className: 'arplanbox' }, this.plan, this.bPlan), h('div', { className: 'arside' }, rooms, h('div', { className: 'arrow2' }, this.bFloor = B('Floor', () => this.floorAgain()), B('Exit', () => this.stop()))));
    this.calibBox = h('div', { className: 'arcard arbottom' }, this.msg, this.segs = h('div', { className: 'arrow2 arseg', role: 'radiogroup', 'aria-label': 'Kind of mark' }, this.modes), h('div', { className: 'arrow2' }, this.bMark, this.bUndo, this.bDone));
    this.legendBox = h('div', { className: 'arlegend' });
    const fs = h('select', { 'aria-label': 'Displayed quantity', onchange: e => { this.opt.field = e.target.value; this.scale(); this.apply(); } }, Object.entries(FIELDS).map(([k, F]) => h('option', { value: k }, F.name))); fs.value = this.opt.field;
    const zs = h('select', { 'aria-label': 'Share of the air in each zone', onchange: e => { this.opt.share = +e.target.value; this.apply(); } }, [5, 10, 20, 30].map(v => h('option', { value: v }, `${v} % hottest and coldest`))); zs.value = String(this.opt.share); this.zs = zs;
    this.viewBox = h('div', { className: 'arcard arbottom' }, h('div', { className: 'arrow2' }, fs, sp), h('div', { className: 'arrow2' }, tog('flow', 'Air flow'), tog('slice', 'Slice'), tog('cloud', 'Cloud'), tog('zones', 'Zones')), h('div', { className: 'arrow2 arslice' }, h('span', {}, 'Slice height'), hi, this.hl), h('div', { className: 'arrow2 arzones' }, zs), h('div', { className: 'arrow2' }, tog('outline', 'Outline'), tog('elements', 'Elements'), B('Recalibrate', () => this.recalibrate()), B('Exit', () => this.stop())));
    this.dot = h('div', { className: 'ardot' }); this.root.append(this.dot, this.top, this.calibBox, this.viewBox, this.legendBox);
  }
  refresh() {
    if (!this.calibBox) return; const calib = this.state !== 'view', n = this.points.length, f = this.fit; this.calibBox.hidden = this.top.hidden = !calib; this.dot.hidden = !calib; this.viewBox.hidden = calib; this.legendBox.hidden = calib;
    if (calib) {
      const A = this.aim, t = this.tg, k = this.hid.length, name = t.k === 'c' ? `corner ${t.i + 1}` : `wall ${this.wallName(t.i)}`, where = A && A.kind === 'ceiling' ? ' Aiming along the ceiling.' : A && A.kind === 'wall' ? ' Aim at the top or the foot of the wall.' : '';
      const fl = this.state === 'floor', E = this.edit && this.points.find(q => q.id === this.edit), cm = v => `${Math.max(1, Math.round(v * 100))} cm`;
      const st = !n ? ' Two points on each of two walls, or two corners, are enough.' : !f || f.ambiguous || !isFinite(f.err) ? ' Not placed yet: add a point on another wall, or a corner.' : f.rms > 0.1 ? ` Some marks disagree (red on the plan): tap one to redo it.` : f.ok ? ` Placed within about ${cm(f.err)}. Check the white lines on the walls, then Done.` : ` Placed within about ${cm(f.err)} only: add a point on another wall.`;
      if (fl) this.say('First the floor: aim at a clear patch of floor until the white ring appears, then tap Set floor.');
      else if (E) this.say(`${E.hidden ? 'Hidden corner' : E.k === 'c' ? 'Corner' : 'Point on wall'} ${E.k === 'c' ? E.i + 1 : this.wallName(E.i)} selected${E.res !== null && E.res !== undefined ? `, ${cm(E.res)} away from the plan` : ''}. ` + (this.hidden ? ['Aim again at a first point of one of its walls.', 'Second point on the same wall.', 'First point on the other wall.', 'Second point on that wall, then it is replaced.'][k] : 'Aim at it again and tap Replace, or Delete it.') + where);
      else if (this.hidden) this.say([`Hidden ${name}: aim at the foot or the top of one of its two walls, a first point.`, 'Second point on the same wall, far from the first.', 'Now the other wall of the corner: a first point.', `Second point on that wall. The blue ring shows ${name}.`][k] + where);
      else this.say((t.k === 'c' ? `Corner ${t.i + 1} (orange): aim where its walls meet the ceiling or the floor, then Mark.` : `Wall ${this.wallName(t.i)} (orange): aim at any point where it meets the ceiling or the floor, then Mark.`) + (n ? '' : ' Tap the plan to choose another one.') + st + where);
      this.bMark.textContent = fl ? 'Set floor' : this.hidden ? `${E ? 'Redo' : 'Mark'} ${k + 1} of 4` : E ? 'Replace' : 'Mark';
      this.bUndo.textContent = E ? 'Delete' : 'Undo'; this.bUndo.disabled = fl || (!E && !n && !k); this.bUndo.hidden = fl; this.bDone.textContent = E ? 'Cancel' : 'Done'; this.bDone.disabled = !E && (!f || !f.ok || fl); this.segs.hidden = fl || !!E;
      this.modes.forEach(b => { const on = b.dataset.m === this.mode; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); this.bFloor.hidden = fl; this.drawPlan(); this.paintMarks();
    }
    else this.viewBox.querySelectorAll('[data-k]').forEach(b => b.classList.toggle('on', !!this.opt[b.dataset.k]));
    this.viewBox.querySelector('.arslice').hidden = !this.opt.slice; this.viewBox.querySelector('.arzones').hidden = !this.opt.zones; this.zs.options.length && [...this.zs.options].forEach(o => { o.textContent = `${o.value} % ${this.opt.field === 'T' ? 'hottest and coldest' : 'highest and lowest'}`; });
  }
  legend() {
    const [lo, hi] = this.range, K = FIELDS[this.opt.field], f = v => this.opt.field === 'T' ? this.api.units.T(v) : `${(Math.round(fieldTo(K, v) * 10 ** K.digits) / 10 ** K.digits).toFixed(K.digits)} ${fieldUnit(K)}`;
    this.legendBox.replaceChildren(h('b', {}, K.name), h('span', {}, f(hi)), h('i', { style: `background:linear-gradient(to top, ${Array.from({ length: 9 }, (_, k) => { const t = Math.round(k / 8 * 255); return `rgb(${this.lut[4 * t]},${this.lut[4 * t + 1]},${this.lut[4 * t + 2]})`; }).join(',')})` }), h('span', {}, f(lo)));
  }
  // Small plan of the level with the room and its numbered corners. Tap a corner to mark it next.
  frameOf() { const x = this.room.clear.map(p => p[0]), y = this.room.clear.map(p => p[1]), m = 0.6; return { x0: Math.min(...x) - m, x1: Math.max(...x) + m, y0: Math.min(...y) - m, y1: Math.max(...y) + m }; } // the room and what surrounds it
  toPx(p) { const c = this.plan, f = this.frameOf(), k = Math.min((c.width - 40) / Math.max(0.1, f.x1 - f.x0), (c.height - 40) / Math.max(0.1, f.y1 - f.y0)), ox = (c.width - k * (f.x1 - f.x0)) / 2, oy = (c.height - k * (f.y1 - f.y0)) / 2; return [ox + (p[0] - f.x0) * k, c.height - oy - (p[1] - f.y0) * k, k]; }
  drawPlan() {
    const c = this.plan, g = c.getContext('2d'), r = this.room, done = new Set(this.points.map(q => q.i)); g.clearRect(0, 0, c.width, c.height); g.save(); g.beginPath(); g.rect(0, 0, c.width, c.height); g.clip(); const k = this.toPx([0, 0])[2], z = c.width / Math.max(60, c.clientWidth || c.width); // canvas pixels per screen pixel
    g.lineCap = 'butt'; g.strokeStyle = '#9aa8b2'; for (const w of r.walls) { const a = this.toPx(w.a), b = this.toPx(w.b); g.lineWidth = Math.max(2, w.t * k); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    g.beginPath(); r.clear.forEach((p, i) => { const q = this.toPx(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.closePath(); g.fillStyle = '#e4f1ef'; g.fill(); g.strokeStyle = '#17242e'; g.lineWidth = 2 * z; g.stroke();
    for (const o of r.openings) { const a = this.toPx(o.a), b = this.toPx(o.b); g.strokeStyle = o.type === 'window' ? '#2f8fe0' : '#c77a22'; g.lineWidth = 4 * z; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    const t = this.tg, C = this.corners, cnt = i => this.points.filter(q => q.k === 'e' && q.i === i).length, cdone = new Set(this.points.filter(q => q.k === 'c').map(q => q.i));
    C.forEach((p, i) => { const [a, b] = this.edge(i), A = this.toPx(a), B = this.toPx(b), on = t.k === 'e' && t.i === i, m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, nx = -(B[1] - A[1]) / L, ny = (B[0] - A[0]) / L;
      if (on || cnt(i)) { g.strokeStyle = on ? '#e8590c' : '#d4a017'; g.lineWidth = (on ? 5 : 3.5) * z; g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.stroke(); }
      const ix = m[0] - 11 * z * nx * Math.sign(nx * (this.toPx(this.mid())[0] - m[0]) + ny * (this.toPx(this.mid())[1] - m[1]) || 1) * -1, iy = m[1] - 11 * z * ny * Math.sign(nx * (this.toPx(this.mid())[0] - m[0]) + ny * (this.toPx(this.mid())[1] - m[1]) || 1) * -1;
      g.fillStyle = on ? '#e8590c' : '#5b6b76'; g.font = `bold ${Math.round(10 * z)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(this.wallName(i) + (cnt(i) ? ` ${cnt(i)}` : ''), ix, iy); });
    C.forEach((p, i) => { const q = this.toPx(p), on = t.k === 'c' && t.i === i, dn = cdone.has(i); g.fillStyle = on ? '#e8590c' : dn ? '#1fa187' : '#ffffff'; g.strokeStyle = '#17242e'; g.lineWidth = 1.5 * z; g.beginPath(); g.arc(q[0], q[1], (on ? 10 : 8) * z, 0, 7); g.fill(); g.stroke(); g.fillStyle = on || dn ? '#ffffff' : '#17242e'; g.font = `bold ${Math.round(10 * z)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), q[0], q[1] + 1); });
    const f = this.fit; if (f && !f.ambiguous) for (const q of this.points) { const d = [q.X - f.tx, q.Z - f.tz], u = [f.c * d[0] + f.s * d[1], -f.s * d[0] + f.c * d[1]], P = this.toPx([u[0], -u[1]]); const r = q.res ?? 0; g.fillStyle = r > 0.08 ? '#e03131' : r > 0.04 ? '#f08c00' : '#1fa187'; g.beginPath(); g.arc(P[0], P[1], 4.5 * z, 0, 7); g.fill(); g.strokeStyle = '#ffffff'; g.lineWidth = 1.2 * z; g.stroke(); if (q.id === this.edit) { g.strokeStyle = '#e8590c'; g.lineWidth = 2.5 * z; g.beginPath(); g.arc(P[0], P[1], 9 * z, 0, 7); g.stroke(); } q.px = P; } // where the marks fall on the plan, coloured by how well they agree
    g.restore();
  }
  mid() { const C = this.corners; return [C.reduce((t, p) => t + p[0], 0) / C.length, C.reduce((t, p) => t + p[1], 0) / C.length]; }
  pickCorner(e) { // a mark if the tap is on one, otherwise a corner or a wall depending on the kind of mark
    const c = this.plan, b = c.getBoundingClientRect(), x = (e.clientX - b.left) * c.width / b.width, y = (e.clientY - b.top) * c.height / b.height, z = c.width / b.width; let best = null, d = 16 * z;
    for (const q of this.points) if (q.px) { const s2 = Math.hypot(q.px[0] - x, q.px[1] - y); if (s2 < d) { d = s2; best = q; } } if (best) { this.select(best.id); return; }
    if (this.edit) this.cancel(); d = 26 * z;
    if (this.mode !== 'e') this.corners.forEach((p, i) => { const q = this.toPx(p), s2 = Math.hypot(q[0] - x, q[1] - y); if (s2 < d) { d = s2; best = { k: 'c', i }; } });
    else this.corners.forEach((_, i) => { const [a, bb] = this.edge(i), A = this.toPx(a), B = this.toPx(bb), vx = B[0] - A[0], vy = B[1] - A[1], L2 = vx * vx + vy * vy || 1, t = Math.max(0, Math.min(1, ((x - A[0]) * vx + (y - A[1]) * vy) / L2)), s2 = Math.hypot(A[0] + t * vx - x, A[1] + t * vy - y); if (s2 < d) { d = s2; best = { k: 'e', i }; } });
    if (best) { this.tg = best; this.hid = []; this.refresh(); }
  }

}
