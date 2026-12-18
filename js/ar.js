// Augmented reality view of the results: Chrome on Android (WebXR + ARCore), over https.
// The plan is laid on the camera image by marking a few floor corners of the room the user stands in;
// then air trails coloured by temperature, a temperature slice and the outline of the room are drawn over the camera.
import * as THREE from '../vendor/three.js';
import { inPoly } from './mesher.js';
import { table } from './colormap.js';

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
const ring = (r, color) => { const g = new THREE.RingGeometry(r * 0.72, r, 40).rotateX(-Math.PI / 2); return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false })); };
const h = (tag, attr = {}, ...kids) => { const e = Object.assign(document.createElement(tag), attr); e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false)); return e; };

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
    this.opt = { flow: true, slice: false, outline: true, height: 1.1, speed: 3 }; this.state = 'calib'; this.points = []; this.target = 0; this.fit = null; this.clock = 0; this.sliceAt = -1;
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
    this.room = r; this.points = []; this.target = 0; this.fit = null; this.model.visible = false; this.marks.clear(); this.state = 'calib'; this.built = null;
    this.corners = r.clear.map(p => [p[0], p[1]]); this.drawPlan(); this.refresh();
  }
  mark() {
    const p = this.hit; if (!p) { this.say('Aim the centre dot at the floor until the white ring appears.'); return; }
    if (!p.flat) { this.say('This is not the floor. Aim lower, at the floor right next to the corner.'); return; }
    this.points = this.points.filter(q => q.i !== this.target); this.points.push({ i: this.target, X: p.x, Y: p.y, Z: p.z });
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), new THREE.MeshBasicMaterial({ color: '#1fa187', depthTest: false })); dot.position.set(p.x, p.y, p.z); dot.userData.i = this.target; this.marks.children.filter(m => m.userData.i === this.target).forEach(m => this.marks.remove(m)); this.marks.add(dot);
    this.solve(); this.next();
  }
  next() { const n = this.corners.length, used = new Set(this.points.map(q => q.i)); for (let k = 1; k <= n; k++) { const i = (this.target + k) % n; if (!used.has(i)) { this.target = i; break; } } this.refresh(); }
  undo() { const q = this.points.pop(); if (!q) return; this.marks.children.filter(m => m.userData.i === q.i).forEach(m => this.marks.remove(m)); this.target = q.i; this.solve(); }
  solve() {
    const P = this.points; this.fit = P.length >= 2 ? fitFloor(P.map(q => this.corners[q.i]), P.map(q => [q.X, q.Z])) : null;
    if (this.fit) { const span = Math.max(...P.flatMap(a => P.map(b => Math.hypot(this.corners[a.i][0] - this.corners[b.i][0], this.corners[a.i][1] - this.corners[b.i][1])))); this.fit.span = span; this.floorY = P.reduce((s, q) => s + q.Y, 0) / P.length; this.model.matrix.copy(placement(this.fit, this.floorY, this.room.lz)); this.model.matrixWorldNeedsUpdate = true; this.model.visible = true; this.build(); }
    else this.model.visible = false;
    this.refresh();
  }
  done() { if (!this.fit) return; this.state = 'view'; this.reticle.visible = false; this.marks.visible = false; this.refresh(); }
  recalibrate() { this.state = 'calib'; this.marks.visible = true; this.refresh(); }
  // ------------------------------------------------------------ scene content, in model coordinates
  build() {
    const r = this.room, key = r.id; if (this.built === key) return; this.built = key; this.model.clear();
    const res = this.api.results(); this.field = new Field(res.mesh); this.field.data = res.data; this.dataRef = res.data;
    // Outline: floor and ceiling of the room, and its corners
    this.outline = new THREE.Group(); const C = this.corners, z0 = r.lz + 0.005, z1 = r.lz + r.H - 0.005;
    C.forEach((a, i) => { const b = C[(i + 1) % C.length]; this.outline.add(bar([a[0], a[1], z0], [b[0], b[1], z0], 0.014, '#ffffff', 0.9), bar([a[0], a[1], z1], [b[0], b[1], z1], 0.01, '#ffffff', 0.55), bar([a[0], a[1], z0], [a[0], a[1], z1], 0.01, '#ffffff', 0.55)); });
    for (const o of r.openings) { const c = o.type === 'window' ? '#5fb4ff' : '#ffb347'; this.outline.add(bar([o.a[0], o.a[1], z0 + 0.01], [o.b[0], o.b[1], z0 + 0.01], 0.03, c, 0.95)); }
    this.model.add(this.outline);
    // Seeds: air cells of the room
    const F = this.field, [nx, ny, nz] = F.n, box = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of C) { box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]); } this.box = box;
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
    this.lut = table(this.api.map || 'thermal'); this.apply();
  }
  spawn(i, age = 0) {
    const F = this.field, K = this.K; let x = 0, y = 0, z = 0; if (this.seeds.length) { const q = this.seeds[Math.floor(Math.random() * this.seeds.length)], [nx, ny] = F.n, a = q % nx, b = Math.floor(q / nx) % ny, c = Math.floor(q / (nx * ny)), j = (d, k) => F.F[d][k] + Math.random() * (F.F[d][k + 1] - F.F[d][k]); x = j(0, a); y = j(1, b); z = j(2, c); }
    for (let k = 0; k < K; k++) { const a = 3 * (i * K + k); this.P[a] = x; this.P[a + 1] = y; this.P[a + 2] = z; } this.life[i] = 3 + 6 * Math.random() - 5 * age;
  }
  colour(T, out, o) { const [lo, hi] = this.range, t = Math.min(255, Math.max(0, Math.round((T - lo) / Math.max(1e-9, hi - lo) * 255))); out[o] = this.lut[4 * t]; out[o + 1] = this.lut[4 * t + 1]; out[o + 2] = this.lut[4 * t + 2]; }
  move(dt) {
    const F = this.field, P = this.P, K = this.K, v = [0, 0, 0], tv = [0, 0, 0], g = this.pts.geometry, gp = g.attributes.position.array, gc = g.attributes.rgba.array, sp = this.opt.speed, r = this.room, m = 0.6, b = this.box;
    this.trail = (this.trail || 0) + dt; const shift = this.trail > 0.06 / Math.sqrt(sp); if (shift) this.trail = 0;
    for (let i = 0; i < this.N; i++) {
      const h0 = 3 * i * K; let x = P[h0], y = P[h0 + 1], z = P[h0 + 2]; F.get(x, y, z, 1, v); const mx = x + 0.5 * dt * sp * v[0], my = y + 0.5 * dt * sp * v[1], mz = z + 0.5 * dt * sp * v[2]; F.get(mx, my, mz, 1, v); x += dt * sp * v[0]; y += dt * sp * v[1]; z += dt * sp * v[2]; this.life[i] -= dt;
      const out = x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m || z < r.lz || z > r.lz + r.H + 0.3 || !F.air(F.cell(x, y, z));
      if (this.life[i] < 0 || out) this.spawn(i); else { if (shift) P.copyWithin(h0 + 3, h0, h0 + 3 * (K - 1)); P[h0] = x; P[h0 + 1] = y; P[h0 + 2] = z; }
      F.get(P[h0], P[h0 + 1], P[h0 + 2], 0, tv); const fade = Math.min(1, Math.max(0, this.life[i])); gp.set(P.subarray(h0, h0 + 3 * K), h0);
      for (let k = 0; k < K; k++) { const o = 4 * (i * K + k); this.colour(tv[0], gc, o); gc[o + 3] = 255 * fade * (1 - k / K) ** 1.3; }
    }
    g.attributes.position.needsUpdate = true; g.attributes.rgba.needsUpdate = true;
  }
  paintSlice() {
    const F = this.field, t = this.sTex, w = t.image.width, hh = t.image.height, o = t.image.data, b = this.box, z = this.room.lz + this.opt.height, v = [0, 0, 0], C = this.corners;
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) { const x = b[0] + (i + 0.5) / w * (b[2] - b[0]), y = b[1] + (j + 0.5) / hh * (b[3] - b[1]), a = 4 * (i + w * j); if (inPoly(C, x, y) && F.air(F.cell(x, y, z)) && F.get(x, y, z, 0, v)) { this.colour(v[0], o, a); o[a + 3] = 135; } else o[a + 3] = 0; }
    t.needsUpdate = true; this.slice.position.z = z; this.sliceAt = this.opt.height;
  }
  apply() { if (!this.pts) return; this.pts.visible = this.opt.flow; this.slice.visible = this.opt.slice; this.outline.visible = this.opt.outline; if (this.opt.slice) this.paintSlice(); this.legend(); }
  // ------------------------------------------------------------ frame loop
  frame(t, frame) {
    const dt = Math.min(0.05, (t - (this.t0 || t)) / 1000); this.t0 = t; if (!frame) return;
    const ref = this.renderer.xr.getReferenceSpace(), hs = this.hits ? frame.getHitTestResults(this.hits) : []; this.hit = null;
    if (hs.length) { const pose = hs[0].getPose(ref); if (pose) { const M = new THREE.Matrix4().fromArray(pose.transform.matrix), up = new THREE.Vector3().setFromMatrixColumn(M, 1); this.hit = { x: M.elements[12], y: M.elements[13], z: M.elements[14], flat: up.y > 0.85 }; this.reticle.matrix.copy(M); } }
    this.reticle.visible = this.state === 'calib' && !!this.hit; if (this.hit) this.reticle.material.color.set(this.hit.flat ? '#ffffff' : '#ff8a3d');
    const L = this.renderer.xr.getBaseLayer && this.renderer.xr.getBaseLayer(); if (this.pts && L) this.pts.material.uniforms.uH.value = (L.framebufferHeight || 1200) / 2;
    const res = this.api.results(); if (this.field && res.data && res.data !== this.dataRef) { this.field.data = this.dataRef = res.data; this.clock += 1; } // results change while a run goes on
    if (this.field && this.model.visible) { if (this.opt.flow) this.move(dt); if (this.opt.slice && (this.sliceAt !== this.opt.height || (this.clock && (this.slow = (this.slow || 0) + dt) > 1))) { this.slow = 0; this.clock = 0; this.paintSlice(); } }
    this.renderer.render(this.scene, this.camera);
  }
  // ------------------------------------------------------------ overlay
  say(text) { this.msg.textContent = text; }
  ui() {
    const A = this.api, rooms = h('select', { 'aria-label': 'Room', onchange: e => this.setRoom(A.rooms.find(r => r.id === e.target.value)) }, A.rooms.map(r => h('option', { value: r.id }, A.rooms.some(q => q.level !== r.level) ? `${r.name} (${r.level})` : r.name))); rooms.value = this.room.id; this.roomSel = rooms;
    this.msg = h('p', { className: 'armsg' }); this.plan = h('canvas', { className: 'arplan', width: 520, height: 360, onclick: e => this.pickCorner(e) });
    const B = (t, fn, cls = '') => h('button', { className: 'arb ' + cls, onclick: fn }, t);
    this.bMark = B('Mark this corner', () => this.mark(), 'p'); this.bSkip = B('Other corner', () => this.next()); this.bUndo = B('Undo', () => this.undo()); this.bDone = B('Done', () => this.done(), 'p');
    const tog = (k, t) => { const b = B(t, () => { this.opt[k] = !this.opt[k]; this.apply(); this.refresh(); }); b.dataset.k = k; return b; };
    const hi = h('input', { type: 'range', min: 0.1, max: 2.4, step: 0.05, value: this.opt.height, oninput: e => { this.opt.height = Math.min(+e.target.value, this.room.H - 0.05); this.hl.textContent = `${this.opt.height.toFixed(2)} m`; } }); this.hl = h('span', {}, `${this.opt.height.toFixed(2)} m`);
    const sp = h('select', { 'aria-label': 'Speed of the trails', onchange: e => { this.opt.speed = +e.target.value; } }, [[1, 'Real speed'], [3, 'Speed ×3'], [10, 'Speed ×10']].map(([v, t]) => h('option', { value: v }, t))); sp.value = String(this.opt.speed);
    this.calibBox = h('div', { className: 'arcard' }, h('div', { className: 'arrow2' }, h('b', {}, 'Room'), rooms, B('Exit', () => this.stop())), this.plan, this.msg, h('div', { className: 'arrow2' }, this.bMark, this.bSkip), h('div', { className: 'arrow2' }, this.bUndo, this.bDone));
    this.legendBox = h('div', { className: 'arlegend' });
    this.viewBox = h('div', { className: 'arcard arbottom' }, h('div', { className: 'arrow2' }, tog('flow', 'Air flow'), tog('slice', 'Slice'), tog('outline', 'Outline')), h('div', { className: 'arrow2 arslice' }, h('span', {}, 'Slice height'), hi, this.hl), h('div', { className: 'arrow2' }, sp, B('Recalibrate', () => this.recalibrate()), B('Exit', () => this.stop())));
    this.dot = h('div', { className: 'ardot' }); this.root.append(this.dot, this.calibBox, this.viewBox, this.legendBox);
  }
  refresh() {
    if (!this.calibBox) return; const calib = this.state === 'calib', n = this.points.length, f = this.fit; this.calibBox.hidden = !calib; this.dot.hidden = !calib; this.viewBox.hidden = calib; this.legendBox.hidden = calib;
    if (calib) {
      const c = this.target + 1; this.say(n < 2 || !f ? `Stand in ${this.room.name}. Aim the centre dot at the floor in corner ${c} (orange on the plan), exactly where the walls meet, then tap Mark. ${n ? 'One more corner, as far as possible from the first.' : 'Two corners are enough, three or four are more precise. A corner hidden by furniture? Tap another one on the plan.'}`
        : f.span < 1.2 ? `The marked corners are close together: mark a corner further away for a better fit.` : `The outline now sits on the room${n > 2 ? `: fit within ${Math.round(f.rms * 100)} cm` : ''}. ${n > 2 && f.rms > 0.12 ? 'That is a lot: check the corners and undo a wrong one.' : 'Check that the white lines follow the walls, then tap Done, or mark corner ' + c + ' to refine.'}`);
      this.bDone.disabled = n < 2; this.bUndo.disabled = !n; this.drawPlan();
    }
    else this.viewBox.querySelectorAll('[data-k]').forEach(b => b.classList.toggle('on', !!this.opt[b.dataset.k]));
    this.viewBox.querySelector('.arslice').hidden = !this.opt.slice;
  }
  legend() { const [lo, hi] = this.range = this.api.range(), u = this.api.units.T; this.legendBox.replaceChildren(h('span', {}, u(hi)), h('i', { style: `background:linear-gradient(to top, ${Array.from({ length: 9 }, (_, k) => { const t = Math.round(k / 8 * 255); return `rgb(${this.lut[4 * t]},${this.lut[4 * t + 1]},${this.lut[4 * t + 2]})`; }).join(',')})` }), h('span', {}, u(lo))); }
  // Small plan of the level with the room and its numbered corners. Tap a corner to mark it next.
  frameOf() { const x = this.room.clear.map(p => p[0]), y = this.room.clear.map(p => p[1]), m = 0.6; return { x0: Math.min(...x) - m, x1: Math.max(...x) + m, y0: Math.min(...y) - m, y1: Math.max(...y) + m }; } // the room and what surrounds it
  toPx(p) { const c = this.plan, f = this.frameOf(), k = Math.min((c.width - 40) / Math.max(0.1, f.x1 - f.x0), (c.height - 40) / Math.max(0.1, f.y1 - f.y0)), ox = (c.width - k * (f.x1 - f.x0)) / 2, oy = (c.height - k * (f.y1 - f.y0)) / 2; return [ox + (p[0] - f.x0) * k, c.height - oy - (p[1] - f.y0) * k, k]; }
  drawPlan() {
    const c = this.plan, g = c.getContext('2d'), r = this.room, done = new Set(this.points.map(q => q.i)); g.clearRect(0, 0, c.width, c.height); g.save(); g.beginPath(); g.rect(0, 0, c.width, c.height); g.clip(); const k = this.toPx([0, 0])[2];
    g.lineCap = 'butt'; g.strokeStyle = '#9aa8b2'; for (const w of r.walls) { const a = this.toPx(w.a), b = this.toPx(w.b); g.lineWidth = Math.max(2, w.t * k); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    g.beginPath(); r.clear.forEach((p, i) => { const q = this.toPx(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.closePath(); g.fillStyle = '#e4f1ef'; g.fill(); g.strokeStyle = '#17242e'; g.lineWidth = 2; g.stroke();
    for (const o of r.openings) { const a = this.toPx(o.a), b = this.toPx(o.b); g.strokeStyle = o.type === 'window' ? '#2f8fe0' : '#c77a22'; g.lineWidth = 7; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    this.corners.forEach((p, i) => { const q = this.toPx(p), on = i === this.target; g.fillStyle = on ? '#e8590c' : done.has(i) ? '#1fa187' : '#ffffff'; g.strokeStyle = '#17242e'; g.lineWidth = 2; g.beginPath(); g.arc(q[0], q[1], on ? 16 : 13, 0, 7); g.fill(); g.stroke(); g.fillStyle = on || done.has(i) ? '#ffffff' : '#17242e'; g.font = 'bold 15px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), q[0], q[1] + 1); }); g.restore();
  }
  pickCorner(e) { const c = this.plan, b = c.getBoundingClientRect(), x = (e.clientX - b.left) * c.width / b.width, y = (e.clientY - b.top) * c.height / b.height; let best = -1, d = 40; this.corners.forEach((p, i) => { const q = this.toPx(p), s = Math.hypot(q[0] - x, q[1] - y); if (s < d) { d = s; best = i; } }); if (best >= 0) { this.target = best; this.refresh(); } }
}
