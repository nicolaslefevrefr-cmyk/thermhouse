// three.js scene: model with selectable surfaces, direct manipulation, result slices, particles and arrows
import * as THREE from '../vendor/three.js';
import { aabb, inPoly } from './mesher.js';
import { MATERIALS } from './library.js';
import { polyDiff } from './levels.js';
import { zoneMesh, quantile, zoneSurface } from './zones.js';
import { FIELDS, MAPS, table } from './colormap.js';

const V3 = THREE.Vector3, SEL = '#e8590c', KIND = { fan: '#0b7a75', heat: '#d9622b', opening: '#3b82c4', refine: '#7c5cc4', stairs: '#8a6a44', probe: '#17242e' };
const FRAG = `precision highp float; precision highp sampler3D;
uniform sampler3D tex; uniform sampler2D map; uniform float opacity; uniform float masked; varying vec3 vUvw;
void main(){ vec2 s = texture(tex, vUvw).rg; vec3 c = texture2D(map, vec2(clamp(s.r,0.0,1.0)*0.996+0.002, 0.5)).rgb;
 if (s.g > 1.5) discard; if (masked > 0.5 && s.g > 0.5) c = vec3(0.80,0.83,0.85);
 gl_FragColor = vec4(c, opacity); }`;
const VERT = `attribute vec3 uvw; varying vec3 vUvw; void main(){ vUvw = uvw; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

// Volume rendering of the whole field: rays are marched through the air, following the graded mesh through lut
const VFRAG = `precision highp float; precision highp sampler3D;
uniform sampler3D tex; uniform sampler2D map; uniform sampler2D lut; uniform vec3 L; uniform vec3 eye; uniform float density; uniform float focus; uniform vec3 cut; varying vec3 vP;
vec3 cell(vec3 p){ vec3 q = p / L; return vec3(texture2D(lut, vec2(q.x, 0.1667)).r, texture2D(lut, vec2(q.y, 0.5)).r, texture2D(lut, vec2(q.z, 0.8333)).r); }
void main(){ vec3 d = normalize(vP - eye), a = (vec3(0.0) - eye) / d, b = (L - eye) / d, lo = min(a, b), hi = max(a, b); float t0 = max(0.0, max(lo.x, max(lo.y, lo.z))), t1 = min(hi.x, min(hi.y, hi.z));
 for (int i = 0; i < 3; i++) if (cut[i] >= 0.0) { float t = (cut[i] - eye[i]) / d[i]; if (t > t0) t1 = min(t1, t); else if (t > 0.0) discard; } // stop behind an opaque slice
 if (t1 <= t0) discard; float n = STEPS, s = (t1 - t0) / n, j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); vec4 c = vec4(0.0);
 for (float i = 0.0; i < STEPS; i += 1.0) { vec2 v = texture(tex, cell(eye + d * (t0 + (i + j) * s))).rg; if (v.g > 0.5) continue; float x = clamp(v.r, 0.0, 1.0), e = mix(1.0, pow(abs(x - 0.5) * 2.0, 2.0) * 2.2, focus), q = 1.0 - exp(-density * e * s); vec3 k = texture2D(map, vec2(x * 0.996 + 0.002, 0.5)).rgb; c.rgb += (1.0 - c.a) * q * k; c.a += (1.0 - c.a) * q; if (c.a > 0.98) break; }
 if (c.a < 0.004) discard; gl_FragColor = vec4(c.rgb / c.a, c.a); }`;

export class View3D {
  constructor(canvas, cb) {
    this.cb = cb; this.canvas = canvas; this.bindDrag();
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); r.setClearColor('#eef2f5');
    const s = this.scene = new THREE.Scene(), cam = this.camera = new THREE.PerspectiveCamera(42, 1, 0.02, 300); cam.up.set(0, 0, 1);
    const o = this.orbit = new THREE.OrbitControls(cam, canvas); o.enableDamping = true; o.dampingFactor = 0.12; o.zoomToCursor = true; o.addEventListener('change', () => this.dirty = true);
    s.add(new THREE.HemisphereLight('#ffffff', '#c3ccd3', 2.2)); const l = new THREE.DirectionalLight('#ffffff', 1.6); l.position.set(4, -6, 9); s.add(l);
    this.gSel = new THREE.Group(); this.gObj = new THREE.Group(); this.gDom = new THREE.Group(); this.gRes = new THREE.Group(); this.gDraw = new THREE.Group(); s.add(this.gDom, this.gObj, this.gRes, this.gDraw, this.gSel);
    this.nodes = new Map(); this.mode = 'model'; this.sel = null; this.ray = new THREE.Raycaster(); this.dirty = true;
    this.opt = { field: 'T', map: null, slices: [false, true, false], pos: [0.5, 0.5, 0.5], opacity: 0.95, surf: false, part: true, nPart: 1500, partSpeed: 1, vec: false, mesh: false, smooth: true, solids: 0.18, zones: false, zMode: 'share', zHot: 10, zCold: 10, zHi: 25, zLo: 18, zOpacity: 0.55, cloud: false, density: 0.5, focus: 0.5, auto: true, lo: 15, hi: 30 };
    this.range = [15, 30]; this.mapTex = new THREE.DataTexture(table('thermal'), 256, 1); this.mapTex.magFilter = this.mapTex.minFilter = THREE.LinearFilter; this.mapTex.needsUpdate = true;
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true, uniforms: { tex: { value: null }, map: { value: this.mapTex }, opacity: { value: 1 }, masked: { value: 0 } } });
    this.matS = this.mat.clone(); this.matS.side = THREE.FrontSide; this.matS.transparent = false; this.matS.uniforms.map.value = this.mapTex;
    this.bind(); this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
  }
  // ------------------------------------------------------------- input
  bind() {
    const c = this.canvas; let d = null;
    c.addEventListener('pointerdown', e => { this.dragged = false; d = [e.clientX, e.clientY, performance.now()]; });
    c.addEventListener('pointerup', e => { if (!d) return; const m = Math.hypot(e.clientX - d[0], e.clientY - d[1]), quick = performance.now() - d[2] < 600; d = null; if (m < 7 && quick) this.tap(e); });
    c.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || e.buttons) return; if (this.mode === 'results') this.hover(e); else if (this.mode === 'model') this.hoverFace(e); });
    c.addEventListener('pointerleave', () => { this.cb.hover(null); this.showHover(null); });
  }
  // Direct manipulation: drag the selected object on its plane, or pull its selected surface.
  // Registered before the orbit controls so that they can be paused.
  bindDrag() {
    const c = this.canvas; let D = null;
    c.addEventListener('pointerdown', e => {
      if (this.mode !== 'model' || this.picking || e.button || !this.sel || !e.isPrimary) return; const h = this.pickModel(e); if (!h || h.id !== this.sel || !this.cb.movable(h.id)) return;
      const o = this.nodes.get(h.node).o; this.orbit.enabled = false; D = { h, s0: this.cb.begin(), x: e.clientX, y: e.clientY, on: false, pos: [...o.pos], size: [...o.size] };
      if (this.face) { if (h.key !== this.face) { D = null; this.orbit.enabled = true; return; } D.n = this.worldNormal(o, this.face); }
      else if (e.shiftKey) D.n = new V3(0, 0, 1), D.vert = true; else D.plane = new THREE.Plane(new V3(0, 0, 1), -h.point.z);
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', e => {
      if (!D) return; if (!D.on && Math.hypot(e.clientX - D.x, e.clientY - D.y) < 5) return; D.on = true; this.setRay(e); this.gDraw.clear(); const r = this.ray.ray;
      if (D.plane) { const p = new V3(); if (!r.intersectPlane(D.plane, p)) return; this.cb.drag(D, { move: [p.x - D.h.point.x, p.y - D.h.point.y, 0] }); }
      else { // closest point of the mouse ray to the surface normal
        const w = D.h.point.clone().sub(r.origin), b = D.n.dot(r.direction), q = 1 - b * b; if (q < 1e-3) return; const t = (b * w.dot(r.direction) - w.dot(D.n)) / q; D.vert ? this.cb.drag(D, { move: [0, 0, t] }) : this.cb.drag(D, { pull: t, key: this.face, n: [D.n.x, D.n.y, D.n.z] }); }
    });
    const end = () => { if (!D) return; const q = D; D = null; this.orbit.enabled = true; this.gDraw.clear(); this.dirty = true; if (q.on) { this.dragged = true; this.cb.endDrag(q.s0); } }; c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  }
  guide(axis, v, box) { // line showing the plane an object has snapped to
    const a = (axis + 1) % 3, b = (axis + 2) % 3, P = (x, y) => { const q = [0, 0, 0]; q[axis] = v; q[a] = x; q[b] = y; return new V3(...q); }, m = 0.4, p = [P(box.min[a] - m, box.min[b] - m * 0), P(box.max[a] + m, box.min[b]), P(box.max[a] + m, box.max[b] + m), P(box.min[a] - m, box.max[b] + m)];
    const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p), new THREE.LineBasicMaterial({ color: '#c2255c', depthTest: false })); l.renderOrder = 30; this.gDraw.add(l); this.dirty = true;
  }
  inPoly(p, x, y) { return inPoly(p, x, y); }
  setRay(e) { const r = this.canvas.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera); }
  pickModel(e) {
    this.setRay(e); const list = []; this.nodes.forEach(n => { if (n.group.visible) list.push(n.pick); });
    const hits = this.ray.intersectObjects(list, false), h = hits.find(q => !q.object.userData.ghost && !q.object.userData.soft) || hits.find(q => !q.object.userData.ghost) || hits[0]; if (!h) return null;
    const n = this.nodes.get(h.object.userData.node), key = h.face ? this.keyOf(n.o, h.face.normal) : null; return { id: h.object.userData.id, node: n.o.id, key, point: h.point, wn: h.face ? h.face.normal.clone().applyAxisAngle(new V3(0, 0, 1), (n.o.rotZ || 0) * Math.PI / 180) : null, ghost: h.object.userData.ghost };
  }
  tap(e) {
    if (this.dragged) { this.dragged = false; return; }
    if (this.mode === 'results') { this.setRay(e); const h = this.pickResult(); if (h) this.cb.hover(h, e, true); return; }
    const h = this.pickModel(e); if (this.picking) { if (h) this.picking(h); return; } this.cb.pick(h, e);
  }
  hoverFace(e) { const h = this.pickModel(e), k = h && (this.cb.faceMode() || this.picking) && !h.ghost ? h.node + h.key : null; this.canvas.style.cursor = h && !h.ghost ? (h.id === this.sel && this.cb.movable(h.id) ? 'move' : 'pointer') : 'default'; if (k !== this.hk) { this.hk = k; this.showHover(k ? h : null); } }
  showHover(h) { if (this.hovMesh) { this.hovMesh.parent && this.hovMesh.parent.remove(this.hovMesh); this.hovMesh.geometry.dispose(); this.hovMesh = null; } if (h) { this.hovMesh = this.faceMesh(h.node, h.key, '#257de0', 0.35); if (this.hovMesh) this.nodes.get(h.node).group.add(this.hovMesh); } this.dirty = true; }
  pickResult() { const h = this.ray.intersectObjects([...(this.sliceMeshes || []), ...(this.surfMesh && this.surfMesh.visible ? [this.surfMesh] : [])].filter(m => m.visible), false)[0]; if (!h) return null; const p = this.probeAt(h.point.clone().sub(this.gRes.position)); if (!p || p.void) return null; p.pos = h.point.toArray(); return p; }
  hover(e) { this.setRay(e); this.cb.hover(this.pickResult(), e, false); }
  // ------------------------------------------------------------- model
  // flat: compiled scene (box coordinates); origin brings it back to project coordinates
  setModel(flat, info) {
    const O = flat.origin, D = flat.domain, key = [...D, ...O].join(), first = !this.flat; this.flat = flat; this.info = info;
    if (key !== this.dkey) {
      this.dkey = key; this.gDom.traverse(q => { if (q.geometry) q.geometry.dispose(); }); this.gDom.clear();
      if (!info.house) { const b = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...D)), new THREE.LineBasicMaterial({ color: '#7d8e9b' })); b.position.set(O[0] + D[0] / 2, O[1] + D[1] / 2, O[2] + D[2] / 2); this.gDom.add(b); }
      const pts = [], m = info.house ? 1 : 0, x0 = Math.floor(O[0] - m), x1 = Math.ceil(O[0] + D[0] + m), y0 = Math.floor(O[1] - m), y1 = Math.ceil(O[1] + D[1] + m); for (let x = x0; x <= x1 + 1e-6; x += 1) pts.push(x, y0, 0, x, y1, 0); for (let y = y0; y <= y1 + 1e-6; y += 1) pts.push(x0, y, 0, x1, y, 0);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); const gr = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#c6d0d8' })); gr.position.z = O[2] - 0.01; this.gDom.add(gr);
      const a = this.axes(0.5); a.position.set(x0 - 0.1, y0 - 0.1, O[2]); this.gDom.add(a); if (first || this.refit) { this.refit = false; this.fit(); }
    }
    const holes = new Map(); for (const o of flat.objects) if (o.src === 'opening') { const w = info.wallOf(o.id); if (w) (holes.get(w) || holes.set(w, []).get(w)).push(o); }
    // Stairwells pierce the floor they lead to
    const wells = flat.objects.filter(o => o.src === 'stairs' && o.kind === 'opening' && !o.disabled).map(o => { const t = (o.rotZ || 0) * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), a = o.size[0] / 2, b = o.size[1] / 2; return { z: o.pos[2], q: [[-a, -b], [a, -b], [a, b], [-a, b]].map(([x, y]) => [o.pos[0] + O[0] + x * C - y * S, o.pos[1] + O[1] + x * S + y * C]) }; });
    const seen = new Set();
    for (const f of flat.objects) {
      if (f.src === 'room') continue; const o = { ...f, pos: f.pos.map((v, i) => v + O[i]), ...(f.polys ? { polys: f.polys.map(p => p.map(q => [q[0] + O[0], q[1] + O[1]])) } : {}), hidden: info.hidden(f.parent || f.id), holes: holes.get(f.id) }; if (o.src === 'slab') { const W = wells.filter(w => Math.abs(w.z - f.pos[2]) < f.size[2] / 2); if (W.length) { o.full = o.polys; o.polys = polyDiff(o.polys, W.map(w => w.q)); o.wells = W.map(w => w.q); } }
      seen.add(o.id); const H = o.holes ? o.holes.map(h => [h.pos, h.size]) : 0, key = JSON.stringify([o.kind, o.shape, o.size, o.rotZ, o.axis, o.material, o.az, o.el, o.thermal, o.disabled, o.hidden, o.name, o.polys, H && [H, o.pos], o.faces, o.patches, o.window]);
      let n = this.nodes.get(o.id); if (!n || n.key !== key) { if (n) this.drop(n); n = this.build(o); n.key = key; this.nodes.set(o.id, n); this.gObj.add(n.group); } n.group.position.set(...o.pos); n.o = o;
    }
    this.nodes.forEach((n, id) => { if (!seen.has(id)) { this.drop(n); this.nodes.delete(id); } });
    this.select(this.sel, this.face, this.many); this.dirty = true;
  }
  drop(n) { this.gObj.remove(n.group); n.group.traverse(q => { if (q.geometry) q.geometry.dispose(); if (q.material) { if (q.material.map) q.material.map.dispose(); q.material.dispose(); } }); }
  axes(L) { const g = new THREE.Group();[['#c0392b', 1, 0, 0, 'X'], ['#2e8b57', 0, 1, 0, 'Y'], ['#2f6fc4', 0, 0, 1, 'Z']].forEach(([c, x, y, z, t]) => { g.add(new THREE.ArrowHelper(new V3(x, y, z), new V3(), L, c, L * 0.25, L * 0.14)); const s = this.label(t, c, 0.14); s.position.set(x * L * 1.25, y * L * 1.25, z * L * 1.25); g.add(s); }); return g; }
  label(text, color = '#17242e', h = 0.14) {
    const c = document.createElement('canvas'), x = c.getContext('2d'), f = '600 44px system-ui, sans-serif'; x.font = f; c.width = Math.ceil(x.measureText(text).width) + 24; c.height = 60;
    x.font = f; x.lineWidth = 10; x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineJoin = 'round'; x.strokeText(text, 12, 45); x.fillStyle = color; x.fillText(text, 12, 45);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: false })); const k = h * 0.19; s.scale.set(k * c.width / 60, k, 1); s.renderOrder = 20; return s;
  }
  // Geometry in the object's own axes
  geom(o) {
    const [a, b, c] = o.size; let g;
    if (o.shape === 'sphere') { g = new THREE.SphereGeometry(0.5, 28, 18); g.scale(a, b, c); }
    else if (o.shape === 'cyl') { g = new THREE.CylinderGeometry(0.5, 0.5, 1, 36); if (o.axis === 'x') g.rotateZ(Math.PI / 2); else if (o.axis !== 'y') g.rotateX(Math.PI / 2); g.scale(a, b, c); }
    else if (o.shape === 'poly') { const sh = o.polys.map(p => new THREE.Shape(p.map(q => new THREE.Vector2(q[0] - o.pos[0], q[1] - o.pos[1])))); g = new THREE.ExtrudeGeometry(sh, { depth: c, bevelEnabled: false }); g.translate(0, 0, -c / 2); }
    else if (o.holes) { // wall pierced by its doors and windows
      const t = (o.rotZ || 0) * Math.PI / 180, O = this.flat.origin, sh = new THREE.Shape(); sh.moveTo(-a / 2, -c / 2); sh.lineTo(a / 2, -c / 2); sh.lineTo(a / 2, c / 2); sh.lineTo(-a / 2, c / 2); sh.closePath();
      for (const h of o.holes) { const u = (h.pos[0] + O[0] - o.pos[0]) * Math.cos(t) + (h.pos[1] + O[1] - o.pos[1]) * Math.sin(t), v = h.pos[2] + O[2] - o.pos[2], x0 = Math.max(-a / 2 + 1e-3, u - h.size[0] / 2), x1 = Math.min(a / 2 - 1e-3, u + h.size[0] / 2), z0 = Math.max(-c / 2 + 1e-3, v - h.size[2] / 2), z1 = Math.min(c / 2 - 1e-3, v + h.size[2] / 2), p = new THREE.Path(); p.moveTo(x0, z0); p.lineTo(x0, z1); p.lineTo(x1, z1); p.lineTo(x1, z0); p.closePath(); sh.holes.push(p); }
      g = new THREE.ExtrudeGeometry(sh, { depth: b, bevelEnabled: false }); g.rotateX(Math.PI / 2); g.translate(0, b / 2, 0);
    } else { const pane = o.src === 'opening'; g = new THREE.BoxGeometry(a, pane ? b * 0.3 : b, c); }
    return g;
  }
  // Surface key of a triangle from its normal in object axes (same keys as the solver)
  keyOf(o, n) {
    if (o.shape === 'sphere') return 'surface'; if (o.shape === 'poly') return n.z > 0.9 ? 'z+' : n.z < -0.9 ? 'z-' : 'side'; const v = [n.x, n.y, n.z];
    if (o.shape === 'cyl') { const a = 'xyz'.indexOf(o.axis || 'z'); return Math.abs(v[a]) > 0.9 ? (v[a] > 0 ? 'end+' : 'end-') : 'side'; }
    const i = v.map(Math.abs).indexOf(Math.max(...v.map(Math.abs))); return 'xyz'[i] + (v[i] > 0 ? '+' : '-');
  }
  worldNormal(o, key) { const i = 'xyz'.indexOf(key[0]), v = [0, 0, 0]; v[i] = key[1] === '+' ? 1 : -1; return new V3(...v).applyAxisAngle(new V3(0, 0, 1), (o.rotZ || 0) * Math.PI / 180); }
  faceMesh(node, key, color, opacity, poly) { // translucent overlay on one surface
    const n = this.nodes.get(node) || { o: node, fill: null }; if (!n.geo) return null; let g;
    if (poly) { const z = (key === 'z+' ? 1 : -1) * (n.o.size[2] / 2 + 0.006); g = new THREE.ShapeGeometry(new THREE.Shape(poly.map(q => new THREE.Vector2(q[0] - n.o.pos[0], q[1] - n.o.pos[1])))); g.translate(0, 0, z); }
    else {
      const G = n.geo.index ? n.geo.toNonIndexed() : n.geo, p = G.attributes.position, out = [], a = new V3(), b = new V3(), c = new V3(), m = new V3();
      for (let i = 0; i < p.count; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); m.copy(b).sub(a).cross(c.clone().sub(a)).normalize(); if (this.keyOf(n.o, m) !== key) continue; m.multiplyScalar(0.006); for (const q of [a, b, c]) out.push(q.x + m.x, q.y + m.y, q.z + m.z); }
      if (!out.length) return null; g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    }
    const f = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })); f.renderOrder = 4; f.rotation.z = poly ? 0 : (n.o.rotZ || 0) * Math.PI / 180; return f;
  }
  build(o) {
    const group = new THREE.Group(), id = o.parent || o.id; let pick, fill = null, edges = null, geo = null; const rot = (o.rotZ || 0) * Math.PI / 180, marks = [];
    if (o.kind === 'probe') { pick = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshBasicMaterial({ color: '#17242e' })); const l = this.label(o.name, '#17242e', 0.13); l.position.z = 0.16; group.add(l); }
    else {
      geo = this.geom(o); const solid = o.kind === 'solid', hot = solid && o.thermal !== 'free', glass = o.src === 'opening' && /^glass/.test(o.material), open = o.src === 'opening' && o.kind === 'opening';
      const col = hot ? '#d8573a' : open ? '#9cc7e6' : solid ? (MATERIALS[o.material] || MATERIALS.custom).color : KIND[o.kind];
      fill = pick = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })); fill.rotation.z = rot; fill.userData.base = o.src === 'stairs' && !solid ? 0.04 : open ? 0.12 : glass ? 0.55 : solid ? 1 : 0.2;
      const eg = o.wells ? this.geom({ ...o, polys: [...o.full, ...o.wells] }) : geo; edges = new THREE.LineSegments(new THREE.EdgesGeometry(eg, 30), new THREE.LineBasicMaterial({ color: solid ? '#51626f' : KIND[o.kind], transparent: true })); edges.rotation.z = rot; group.add(edges);
      if (o.kind === 'refine') { edges.material.dispose(); edges.material = new THREE.LineDashedMaterial({ color: KIND.refine, dashSize: 0.08, gapSize: 0.05, transparent: true }); edges.computeLineDistances(); }
      if (o.kind === 'fan') { const a = (o.az || 0) * Math.PI / 180, e = (o.el || 0) * Math.PI / 180, d = new V3(Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)); group.add(new THREE.ArrowHelper(d, new V3(), 0.35 + Math.max(...o.size) * 0.4, KIND.fan, 0.16, 0.1)); }
    }
    pick.userData.id = id; pick.userData.node = o.id; pick.userData.soft = o.kind === 'refine' || o.kind === 'fan' || o.kind === 'heat'; group.add(pick); group.visible = !o.hidden; if (o.disabled) group.traverse(q => { if (q.material) { q.material.transparent = true; q.material.opacity = 0.08; } });
    const n = { group, pick, fill, edges, o, geo, marks }; this.nodes.set(o.id, n); // surfaces carrying a condition stay coloured
    if (geo) { for (const k in o.faces || {}) if (o.faces[k]) marks.push(this.faceMesh(o.id, k, this.cb.condColor(o.faces[k]), 0.5)); for (const q of o.patches || []) marks.push(this.faceMesh(o.id, q.key, this.cb.condColor(q.cond), 0.45, q.poly.map(v => [v[0] + this.flat.origin[0], v[1] + this.flat.origin[1]]))); for (const m of marks) if (m) group.add(m); }
    return n;
  }
  select(id, face = null, many = []) {
    this.sel = id; this.face = face; this.many = many || []; const on = new Set(this.many.length ? this.many : [id]);
    this.gSel.children.slice().forEach(q => { q.geometry && q.geometry.dispose(); }); this.gSel.clear();
    this.nodes.forEach(q => { if (q.edges) q.edges.material.color.set(on.has(q.o.parent || q.o.id) ? SEL : q.o.kind === 'solid' ? '#51626f' : KIND[q.o.kind]); });
    if (id && face) { const put = (node, key, poly) => { const n = this.nodes.get(node), m = n && this.faceMesh(node, key, SEL, 0.55, poly); if (m) { const h = new THREE.Group(); h.position.copy(n.group.position); h.add(m); this.gSel.add(h); } };
      const r = this.info && this.info.room(id); if (r) put(face === 'floor' ? r.floor : r.ceil, face === 'floor' ? 'z+' : 'z-', r.clear); else this.nodes.forEach(n => { if ((n.o.parent || n.o.id) === id) put(n.o.id, face); }); }
    this.dirty = true;
  }
  // Frame the model again when its size has changed since the last time it was framed
  fitIfNew() { if (this.flat && this.fitKey !== this.flat.domain.join()) this.fit(); }
  fit(dir) {
    this.fitKey = this.flat.domain.join(); const D = this.flat.domain, O = this.flat.origin, c = new V3(O[0] + D[0] / 2, O[1] + D[1] / 2, O[2] + D[2] / 2), R = Math.hypot(...D) / 2, asp = Math.min(1, this.camera.aspect || 1);
    const d = dir ? new V3(...dir).normalize() : new V3(-0.55, -1, 0.85).normalize(); this.orbit.target.copy(c); this.camera.position.copy(c).addScaledVector(d, R / Math.sin(21 * Math.PI / 180) / Math.pow(asp, 0.85)); this.orbit.update(); this.dirty = true;
  }
  // Fade the envelope parts standing between the camera and the rooms
  ghosts() {
    if (!this.flat) return; const D = this.flat.domain, O = this.flat.origin, c = this.camera.position, res = this.mode === 'results', base = res ? this.opt.solids : 1, house = this.info.house, surf = res && this.surfMesh && this.surfMesh.visible;
    this.nodes.forEach(n => {
      if (!n.fill || n.o.disabled) return; const o = n.o, B = n.fill.userData.base; let front = false;
      if (o.kind !== 'solid' && o.src !== 'opening') { n.group.visible = !o.hidden && !(res && o.kind === 'refine'); n.fill.material.opacity = res ? 0.06 : B; n.fill.material.depthWrite = false; return; }
      if (house) { const q = this.info.outward(o.id); if (o.src === 'roof') front = c.z > o.pos[2]; else if (o.src === 'slab') front = c.z < o.pos[2]; else if (q) front = (c.x - o.pos[0]) * q[0] + (c.y - o.pos[1]) * q[1] > 0; }
      else { const b = aabb(o); for (let d = 0; d < 3; d++) { const p = c.getComponent(d) - O[d], t = b.max[d] - b.min[d], lo = b.min[d] - O[d], hi = b.max[d] - O[d]; if (t > 0.3 * D[d] && t > 0.6) continue; if ((lo < 0.02 && p < lo + 0.3) || (hi > D[d] - 0.02 && p > hi - 0.3)) front = true; } }
      const hot = o.thermal !== 'free', op = surf ? 0 : front ? (res ? 0 : 0.05) : (hot && res ? Math.max(base, 0.6) : base) * B;
      n.fill.material.opacity = op; n.fill.material.depthWrite = op > 0.95; n.pick.userData.ghost = front; n.fill.visible = op > 0; n.edges.material.opacity = front ? 0.28 : surf ? 0.5 : 0.9; for (const m of n.marks) if (m) m.visible = !res && !front;
    });
  }
  setMode(m) { this.mode = m; this.gRes.visible = m === 'results' || (m === 'simulation' && this.opt.mesh); this.gSel.visible = m === 'model'; this.showHover(null); this.applyOpt(); }
  // ------------------------------------------------------------- results
  setMesh(m) {
    this.gRes.clear(); this.sliceMeshes = null; this.surfMesh = null; this.data = null; this.m = m; if (!m || m.tooBig) return; this.gRes.position.set(...(m.origin || [0, 0, 0]));
    const [nx, ny, nz] = m.n;
    this.buf = new Uint16Array(2 * m.N); const t = this.tex = new THREE.Data3DTexture(this.buf, nx, ny, nz); t.format = THREE.RGFormat; t.type = THREE.HalfFloatType; t.unpackAlignment = 1;
    this.mat.uniforms.tex.value = this.matS.uniforms.tex.value = t;
    const one = THREE.DataUtils.toHalfFloat(1); for (let i = 0; i < m.N; i++) this.buf[2 * i + 1] = m.owner[i] >= 0 ? one : m.owner[i] === -2 ? THREE.DataUtils.toHalfFloat(2) : 0;
    // Coordinate to fractional cell index
    this.lut = m.f.map(f => { const n = 1024, L = f[f.length - 1], o = new Uint16Array(n + 1); let i = 0; for (let q = 0; q <= n; q++) { const x = q / n * L; while (i < f.length - 2 && x > f[i + 1]) i++; o[q] = i; } return { o, k: n / L }; });
    this.c = m.f.map(f => Float64Array.from({ length: f.length - 1 }, (_, i) => (f[i] + f[i + 1]) / 2));
    this.sliceMeshes = [0, 1, 2].map(d => this.makeSlice(d)); this.gridLines = [0, 1, 2].map(d => this.makeGrid(d)); this.sliceMeshes.forEach(s => this.gRes.add(s)); this.gridLines.forEach(s => this.gRes.add(s));
    this.surfMesh = this.makeSurface(); this.gRes.add(this.surfMesh);
    this.arrows = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#14212b' })); this.arrows.frustumCulled = false; this.gRes.add(this.arrows);
    this.zm = zoneMesh(m); this.val = new Float32Array(m.N); this.zoneStats = null;
    this.zoneMeshes = [1, -1].map(sign => { const g = new THREE.Group(); for (const side of [THREE.BackSide, THREE.FrontSide]) { const q = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({ transparent: true, side, depthWrite: side === THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })); q.frustumCulled = false; q.renderOrder = side === THREE.BackSide ? 6 : 7; g.add(q); } g.userData.sign = sign; this.gRes.add(g); return g; });
    this.makeCloud(); this.initParticles(); this.applyOpt();
  }
  makeSlice(d) {
    const a = (d + 1) % 3, b = (d + 2) % 3, A = this.m.f[a], B = this.m.f[b], pos = [], uv = [], idx = [], na = A.length, nb = B.length;
    for (let j = 0; j < nb; j++) for (let i = 0; i < na; i++) { const p = [0, 0, 0], u = [0, 0, 0]; p[a] = A[i]; p[b] = B[j]; u[a] = i / (na - 1); u[b] = j / (nb - 1); pos.push(...p); uv.push(...u); if (i && j) { const q = j * na + i; idx.push(q - na - 1, q - na, q, q - na - 1, q, q - 1); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uvw', new THREE.Float32BufferAttribute(uv, 3)); g.setIndex(idx);
    const s = new THREE.Mesh(g, this.mat); s.userData.d = d; s.renderOrder = 2; s.frustumCulled = false; return s;
  }
  makeCloud() {
    const m = this.m, N = 1024, b = new Uint16Array(N * 3), L = m.f.map((f, d) => f[m.n[d]]); for (let d = 0; d < 3; d++) { let i = 0; for (let q = 0; q < N; q++) { const x = (q + 0.5) / N * L[d]; while (i < m.n[d] - 1 && x > m.f[d][i + 1]) i++; b[d * N + q] = THREE.DataUtils.toHalfFloat((i + (x - m.f[d][i]) / (m.f[d][i + 1] - m.f[d][i])) / m.n[d]); } }
    const t = new THREE.DataTexture(b, N, 3, THREE.RedFormat, THREE.HalfFloatType); t.magFilter = t.minFilter = THREE.NearestFilter; t.needsUpdate = true; const phone = matchMedia('(pointer: coarse)').matches;
    const mat = new THREE.ShaderMaterial({ defines: { STEPS: phone ? '56.0' : '96.0' }, vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: VFRAG, side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, uniforms: { tex: { value: this.tex }, map: { value: this.mapTex }, lut: { value: t }, L: { value: new V3(...L) }, eye: { value: new V3() }, density: { value: 1 }, focus: { value: 0.5 }, cut: { value: new V3(-1, -1, -1) } } });
    const g = new THREE.BoxGeometry(...L); g.translate(L[0] / 2, L[1] / 2, L[2] / 2); const c = this.cloud = new THREE.Mesh(g, mat); c.frustumCulled = false; c.renderOrder = 4; c.onBeforeRender = () => mat.uniforms.eye.value.copy(this.camera.position).sub(this.gRes.position); this.gRes.add(c);
  }
  // Rebuild the surfaces of the hottest and coldest zones (or highest / lowest values of the displayed field)
  updateZones() {
    const { m, opt: o, data: d, zm, val } = this; if (!d || !zm) return; const F = FIELDS[o.field]; for (let p = 0; p < m.N; p++) val[p] = zm.vol[p] ? F.get(d, 5 * p) : 0;
    const st = MAPS[o.map || F.map].stops, hi = o.zMode === 'share' ? quantile(m, zm, val, 1 - o.zHot / 100) : o.zHi, lo = o.zMode === 'share' ? quantile(m, zm, val, o.zCold / 100) : o.zLo, on = o.zMode === 'share' ? [o.zHot > 0, o.zCold > 0] : [true, true];
    this.zoneStats = [1, -1].map((sign, i) => {
      const thr = sign > 0 ? hi : lo, r = on[i] ? zoneSurface(m, zm, val, thr, sign) : { pos: [], idx: [], volume: 0 }, g = new THREE.BufferGeometry(), col = st[sign > 0 ? st.length - 2 : 1]; g.setAttribute('position', new THREE.Float32BufferAttribute(r.pos, 3)); g.setIndex(r.idx); if (r.pos.length) g.computeVertexNormals();
      this.zoneMeshes[i].children[0].geometry.dispose(); this.zoneMeshes[i].visible = r.idx.length > 0; for (const q of this.zoneMeshes[i].children) { q.geometry = g; q.material.color.set(col); q.material.opacity = q.material.side === THREE.BackSide ? o.zOpacity * 0.6 : o.zOpacity; } const want = o.zMode === 'share' ? (sign > 0 ? o.zHot : o.zCold) / 100 : zm.air ? r.volume / zm.air : 0; return { thr, volume: want * zm.air, share: want, color: col, on: on[i] };
    }); this.cb.zones(this.zoneStats); this.dirty = true;
  }
  makeGrid(d) {
    const a = (d + 1) % 3, b = (d + 2) % 3, A = this.m.f[a], B = this.m.f[b], p = [], La = A[A.length - 1], Lb = B[B.length - 1]; const P = (x, y) => { const q = [0, 0, 0]; q[a] = x; q[b] = y; p.push(...q); };
    for (const x of A) { P(x, 0); P(x, Lb); } for (const y of B) { P(0, y); P(La, y); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#22323e', transparent: true, opacity: 0.35 })); l.renderOrder = 3; l.frustumCulled = false; return l;
  }
  makeSurface() { // solid/air interfaces, oriented towards the air so that the near side is culled
    const { f, n, owner } = this.m, S = [1, n[0], n[0] * n[1]], pos = [], uv = [], idx = [];
    for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
      const c = [i, j, k], p = i + S[1] * j + S[2] * k; if (owner[p] < 0) continue;
      for (let d = 0; d < 3; d++) for (let e = 0; e < 2; e++) {
        const q = c[d] + (e ? 1 : -1); if (q < 0 || q >= n[d] || owner[p + (e ? S[d] : -S[d])] !== -1) continue;
        const a = (d + 1) % 3, b = (d + 2) % 3, v = pos.length / 3;
        for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const P = [0, 0, 0], U = [0, 0, 0]; P[d] = f[d][c[d] + e]; P[a] = f[a][c[a] + x]; P[b] = f[b][c[b] + y]; U[d] = (c[d] + 0.5) / n[d]; U[a] = (c[a] + x) / n[a]; U[b] = (c[b] + y) / n[b]; pos.push(...P); uv.push(...U); }
        e ? idx.push(v, v + 1, v + 2, v, v + 2, v + 3) : idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uvw', new THREE.Float32BufferAttribute(uv, 3)); g.setIndex(idx); const s = new THREE.Mesh(g, this.matS); s.frustumCulled = false; return s;
  }
  idx(x, y, z) { const l = this.lut, n = this.m.n, q = [x, y, z].map((v, d) => l[d].o[Math.min(1024, Math.max(0, Math.round(v * l[d].k)))]); return q[0] + n[0] * (q[1] + n[1] * q[2]); }
  probeAt(p) { if (!this.data) return null; const i = this.idx(p.x, p.y, p.z), a = 5 * i, d = this.data; return { pos: [p.x, p.y, p.z], T: d[a], v: Math.hypot(d[a + 1], d[a + 2], d[a + 3]), w: d[a + 3], p: d[a + 4], solid: this.m.owner[i] >= 0, void: this.m.owner[i] === -2 }; }
  setData(d) { const first = !this.data; this.data = d; this.upload(); if (first) this.applyOpt(); }
  upload() {
    const { data: d, m, opt } = this; if (!d || !m) return; const F = FIELDS[opt.field], N = m.N, own = m.owner; let lo = opt.lo, hi = opt.hi;
    if (opt.auto) {
      // Robust range on air cells (1st to 99th percentile), slowly relaxed to avoid flicker
      const st = Math.max(1, Math.floor(N / 6000)), v = []; for (let i = 0; i < N; i += st) if (own[i] === -1) v.push(F.get(d, 5 * i)); if (!v.length) for (let i = 0; i < N; i += st) v.push(F.get(d, 5 * i)); v.sort((a, b) => a - b);
      lo = v[Math.floor(v.length * 0.01)]; hi = v[Math.min(v.length - 1, Math.floor(v.length * 0.99))]; if (F.sym) { hi = Math.max(Math.abs(lo), Math.abs(hi)); lo = -hi; }
      const min = opt.field === 'T' ? 0.2 : 0.005; if (hi - lo < min) { const c = (lo + hi) / 2; lo = c - min / 2; hi = c + min / 2; }
      const r = this.range, sp = r[1] - r[0]; if (this.rf === opt.field && Math.abs(lo - r[0]) < 2 * sp && Math.abs(hi - r[1]) < 2 * sp) { lo = r[0] * 0.8 + lo * 0.2; hi = r[1] * 0.8 + hi * 0.2; }
    }
    this.rf = opt.field; this.range = [lo, hi]; const k = 1 / Math.max(1e-9, hi - lo), b = this.buf, H = THREE.DataUtils.toHalfFloat;
    for (let i = 0; i < N; i++) b[2 * i] = H(Math.min(1, Math.max(0, (F.get(d, 5 * i) - lo) * k)));
    this.tex.needsUpdate = true; if (opt.vec) this.drawArrows(); if (opt.zones && this.mode === 'results') this.updateZones(); this.cb.range(lo, hi); this.dirty = true;
  }
  applyOpt() {
    const o = this.opt, res = this.mode === 'results', id = o.map || FIELDS[o.field].map;
    if (this.mapId !== id) { this.mapId = id; this.mapTex.image.data.set(table(id)); this.mapTex.needsUpdate = true; }
    this.gRes.visible = res || (this.mode === 'simulation' && o.mesh);
    if (this.sliceMeshes) {
      this.mat.uniforms.opacity.value = o.opacity; this.mat.uniforms.masked.value = this.matS.uniforms.masked.value = FIELDS[o.field].air ? 1 : 0;
      const fl = o.smooth ? THREE.LinearFilter : THREE.NearestFilter; if (this.tex.minFilter !== fl) { this.tex.minFilter = this.tex.magFilter = fl; this.tex.needsUpdate = true; }
      for (let d = 0; d < 3; d++) { const x = this.slicePos(d), s = this.sliceMeshes[d], a = s.geometry.attributes.uvw, f = this.m.f[d], i = this.lut[d].o[Math.min(1024, Math.round(x * this.lut[d].k))], u = (i + (x - f[i]) / (f[i + 1] - f[i])) / this.m.n[d];
        s.position.setComponent(d, x); for (let q = 0; q < a.count; q++) a.array[3 * q + d] = u; a.needsUpdate = true; s.visible = res && o.slices[d]; this.gridLines[d].position.setComponent(d, x); this.gridLines[d].visible = o.mesh && (o.slices[d]); }
      this.surfMesh.visible = res && o.surf; this.arrows.visible = res && o.vec; this.pLines.visible = res && o.part; if (o.vec) this.drawArrows();
      const z = res && o.zones, u = this.cloud.material.uniforms; this.zoneMeshes.forEach(g => { g.visible = z; }); if (z) this.updateZones(); else this.cb.zones(null);
      this.cloud.visible = res && o.cloud && !!this.data; const D = Math.max(...this.m.f.map((f, d) => f[this.m.n[d]])); u.density.value = Math.pow(o.density, 2) * 14 / D; u.focus.value = o.focus; for (let d = 0; d < 3; d++) u.cut.value.setComponent(d, res && o.slices[d] && o.opacity > 0.85 ? this.slicePos(d) : -1);
    }
    this.dirty = true;
  }
  slicePos(d) { const L = this.m.f[d][this.m.n[d]]; return Math.min(L * 0.999, Math.max(L * 0.001, this.opt.pos[d] * L)); }
  setField(f) { this.opt.field = f; this.rf = null; this.applyOpt(); this.upload(); }
  vel(x, y, z, o) { // trilinear interpolation between cell centres
    const { m, c, lut, data: d } = this, n = m.n, I = [0, 0, 0], F = [0, 0, 0], X = [x, y, z];
    for (let a = 0; a < 3; a++) { let i = lut[a].o[Math.min(1024, Math.max(0, Math.round(X[a] * lut[a].k)))]; if (X[a] < c[a][i]) i--; if (i < 0) { I[a] = 0; F[a] = 0; } else if (i >= n[a] - 1) { I[a] = Math.max(0, n[a] - 2); F[a] = n[a] > 1 ? 1 : 0; } else { I[a] = i; F[a] = (X[a] - c[a][i]) / (c[a][i + 1] - c[a][i]); } }
    o[0] = o[1] = o[2] = 0;
    for (let q = 0; q < 8; q++) { const i = q & 1, j = q >> 1 & 1, k = q >> 2, w = (i ? F[0] : 1 - F[0]) * (j ? F[1] : 1 - F[1]) * (k ? F[2] : 1 - F[2]); if (w <= 0) continue; const p = 5 * (Math.min(n[0] - 1, I[0] + i) + n[0] * (Math.min(n[1] - 1, I[1] + j) + n[1] * Math.min(n[2] - 1, I[2] + k))); o[0] += w * d[p + 1]; o[1] += w * d[p + 2]; o[2] += w * d[p + 3]; }
  }
  initParticles() {
    const n = this.opt.nPart, K = this.K = 14; this.pN = n; this.pos = new Float32Array(n * K * 3); this.life = new Float32Array(n); const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * (K - 1) * 6), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(n * (K - 1) * 8), 4, true).setUsage(THREE.DynamicDrawUsage));
    if (this.pLines) { this.gRes.remove(this.pLines); this.pLines.geometry.dispose(); }
    this.pLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false })); this.pLines.frustumCulled = false; this.pLines.renderOrder = 5; this.gRes.add(this.pLines);
    this.air = []; const { n: N, owner } = this.m; for (let i = 0; i < N[0] * N[1] * N[2]; i++) if (owner[i] === -1) this.air.push(i); for (let i = 0; i < n; i++) this.spawn(i, Math.random()); this.pLines.visible = this.mode === 'results' && this.opt.part;
  }
  spawn(i, age = 0) {
    const { f, n } = this.m, K = this.K; let x = 0, y = 0, z = 0;
    if (this.air.length) { // uniform in volume: rejection on a random point, then fall back to a random air cell
      let ok = false; for (let t = 0; t < 12 && !ok; t++) { x = Math.random() * f[0][n[0]]; y = Math.random() * f[1][n[1]]; z = Math.random() * f[2][n[2]]; ok = this.m.owner[this.idx(x, y, z)] === -1; }
      if (!ok) { const c = this.air[Math.floor(Math.random() * this.air.length)]; x = this.c[0][c % n[0]]; y = this.c[1][Math.floor(c / n[0]) % n[1]]; z = this.c[2][Math.floor(c / (n[0] * n[1]))]; }
    }
    for (let k = 0; k < K; k++) { const a = 3 * (i * K + k); this.pos[a] = x; this.pos[a + 1] = y; this.pos[a + 2] = z; } this.life[i] = 2 + 5 * Math.random() - 4 * age;
  }
  moveParticles(dt) {
    if (!this.data || !this.air.length) return; const { pos: P, K, m, life } = this, v = [0, 0, 0], T = this.mapTex.image.data, F = FIELDS[this.opt.field], [lo, hi] = this.range, k = 1 / Math.max(1e-9, hi - lo), L = m.f.map((f, d) => f[m.n[d]]);
    const um = this.umax || 0.1, sc = dt * this.opt.partSpeed * Math.min(60, 0.28 * Math.max(...L) / Math.max(0.02, um)), gp = this.pLines.geometry.attributes.position.array, gc = this.pLines.geometry.attributes.color.array;
    // Slow currents are sped up on screen; only the speed is compressed, the path is unchanged
    const boost = q => sc * Math.min(5, Math.sqrt(um / Math.max(1e-6, Math.hypot(q[0], q[1], q[2]))));
    const slicesOn = this.opt.slices.some(Boolean); let w = 0, c = 0;
    this.trail = (this.trail || 0) + dt; const shift = this.trail > 0.055; if (shift) this.trail = 0; // trail length is set in time, not in frames
    for (let i = 0; i < this.pN; i++) {
      const h = 3 * i * K; let x = P[h], y = P[h + 1], z = P[h + 2]; this.vel(x, y, z, v); const b0 = boost(v), mx = x + 0.5 * b0 * v[0], my = y + 0.5 * b0 * v[1], mz = z + 0.5 * b0 * v[2]; this.vel(mx, my, mz, v); const b1 = boost(v); x += b1 * v[0]; y += b1 * v[1]; z += b1 * v[2]; life[i] -= dt;
      if (life[i] < 0 || !(x > 0 && y > 0 && z > 0 && x < L[0] && y < L[1] && z < L[2]) || m.owner[this.idx(x, y, z)] !== -1) { this.spawn(i); }
      else { if (shift) P.copyWithin(h + 3, h, h + 3 * (K - 1)); P[h] = x; P[h + 1] = y; P[h + 2] = z; }
      const t = Math.min(255, Math.max(0, Math.round((F.get(this.data, 5 * this.idx(P[h], P[h + 1], P[h + 2])) - lo) * k * 255))), fade = Math.min(1, Math.max(0, life[i])), r = slicesOn ? 20 : T[4 * t] * 0.82, g = slicesOn ? 33 : T[4 * t + 1] * 0.82, b = slicesOn ? 43 : T[4 * t + 2] * 0.82;
      for (let q = 0; q < K - 1; q++) { const a = h + 3 * q; for (let e = 0; e < 6; e++) gp[w++] = P[a + e]; for (let e = 0; e < 2; e++) { gc[c++] = r; gc[c++] = g; gc[c++] = b; gc[c++] = 235 * fade * (1 - (q + e) / (K - 1)); } }
    }
    this.pLines.geometry.attributes.position.needsUpdate = true; this.pLines.geometry.attributes.color.needsUpdate = true; this.dirty = true;
  }
  drawArrows() {
    if (!this.data || !this.sliceMeshes) return; const D = this.m.f.map((f, d) => f[this.m.n[d]]), st = Math.max(...D) / 26, um = Math.max(0.02, this.umax || 0.1), p = [], v = [0, 0, 0];
    for (let d = 0; d < 3; d++) { if (!this.opt.slices[d]) continue; const a = (d + 1) % 3, b = (d + 2) % 3, x = this.slicePos(d);
      for (let s = st / 2; s < D[a]; s += st) for (let t = st / 2; t < D[b]; t += st) { const q = [0, 0, 0]; q[d] = x; q[a] = s; q[b] = t; if (this.m.owner[this.idx(...q)] !== -1) continue; this.vel(...q, v); const A = v[a], B = v[b], n = Math.hypot(A, B); if (n < 0.015 * um) continue;
        const L = st * 1.15 * Math.sqrt(Math.min(1, n / um)), ua = A / n, ub = B / n, P = (u, w) => { const r = [0, 0, 0]; r[d] = x; r[a] = s + u * ua - w * ub; r[b] = t + u * ub + w * ua; return r; };
        for (const off of [-0.008, 0.008]) { const W = (u, w) => { const r = P(u, w); r[d] += off; p.push(...r); }; W(-L / 2, 0); W(L / 2, 0); W(L / 2, 0); W(L / 5, L / 5); W(L / 2, 0); W(L / 5, -L / 5); } } }
    this.arrows.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); this.arrows.geometry = g; this.dirty = true;
  }
  // ------------------------------------------------------------- loop
  resize() { const r = this.canvas.parentElement.getBoundingClientRect(), w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height)); if (w === this.w && h === this.h) return; const first = !this.w; this.w = w; this.h = h; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); if (this.flat && first) this.fit(); this.dirty = true; }
  loop(t) {
    requestAnimationFrame(this.loop); const dt = Math.min(0.05, (t - (this.t0 || t)) / 1000); this.t0 = t; this.resize(); this.orbit.update();
    if (this.mode === 'results' && this.opt.part && this.running && this.pLines && !document.hidden) this.moveParticles(dt);
    if (!this.dirty || this.hold || this.off) return; this.dirty = false; this.ghosts(); this.renderer.render(this.scene, this.camera);
  }
}
