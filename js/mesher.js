import { fine, fL, Q } from './units.js';
// Automatic graded rectilinear mesher + geometry checks.
// Mesh lines snap on the faces of every box so that axis-aligned walls are exact.

export const isBox = o => o.shape === 'box' && !((o.rotZ || 0) % 90);

// Axis-aligned bounding box [min, max] of an object
export function aabb(o) {
  const [x, y, z] = o.pos, [a, b, c] = o.size;
  let hx = a / 2, hy = b / 2, hz = c / 2;
  if (o.shape !== 'sphere' && o.shape !== 'poly' && o.rotZ) {
    const t = o.rotZ * Math.PI / 180, C = Math.abs(Math.cos(t)), S = Math.abs(Math.sin(t));
    [hx, hy] = [hx * C + hy * S, hx * S + hy * C];
  }
  const r = v => Math.round(v * 1e6) / 1e6;
  return { min: [r(x - hx), r(y - hy), r(z - hz)], max: [r(x + hx), r(y + hy), r(z + hz)] };
}

// Point in polygon (even-odd rule)
export function inPoly(P, x, y) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
  return c;
}

// Surface of an object touched by a mesh face. (d, e) is the direction of the face normal, (x, y, z) its centre.
// Returns the surface key in the object's own axes and w, the ratio true area / stair-stepped area.
export function surfaceAt(o, d, e, x, y, z) {
  const s = e ? 1 : -1;
  if (o.shape === 'poly') return { key: d === 2 ? (e ? 'z+' : 'z-') : 'side', w: 1 };
  let p = [x - o.pos[0], y - o.pos[1], z - o.pos[2]], n = [0, 0, 0]; n[d] = s;
  if (o.rotZ && o.shape !== 'sphere') { const t = -o.rotZ * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), r = v => [v[0] * C - v[1] * S, v[0] * S + v[1] * C, v[2]]; p = r(p); n = r(n); }
  if (o.shape === 'sphere') { const g = p.map((v, i) => v / (o.size[i] * o.size[i])), L = Math.hypot(...g) || 1; return { key: 'surface', w: Math.abs(g[0] * n[0] + g[1] * n[1] + g[2] * n[2]) / L }; }
  if (o.shape === 'cyl') {
    const a = 'xyz'.indexOf(o.axis || 'z'); if (Math.abs(n[a]) > 0.99) return { key: n[a] > 0 ? 'end+' : 'end-', w: 1 };
    const b = (a + 1) % 3, c = (a + 2) % 3, u = p[b] / (o.size[b] * o.size[b]), v = p[c] / (o.size[c] * o.size[c]); return { key: 'side', w: Math.abs(u * n[b] + v * n[c]) / (Math.hypot(u, v) || 1) };
  }
  let best = Infinity, key = 'x+', w = 1;
  for (let i = 0; i < 3; i++) { if (Math.abs(n[i]) < 0.05) continue; const q = Math.abs(o.size[i] / 2 - p[i] * Math.sign(n[i])); if (q < best) { best = q; key = 'xyz'[i] + (n[i] > 0 ? '+' : '-'); w = Math.abs(n[i]); } }
  return { key, w };
}
// Condition applied on a surface (patches restrict a condition to a polygon, e.g. the floor of one room)
export function conditionAt(o, key, x, y) {
  if (o.patches) for (const q of o.patches) if (q.key === key && inPoly(q.poly, x, y)) return q.cond;
  return (o.faces && o.faces[key]) || null;
}

// Point-in-shape test. Cylinders are elliptic along o.axis, spheres are ellipsoids.
export function inside(o, px, py, pz) {
  let dx = px - o.pos[0], dy = py - o.pos[1], dz = pz - o.pos[2];
  if (o.shape === 'poly') return Math.abs(dz) <= o.size[2] / 2 && o.polys.some(P => inPoly(P, px, py));
  if (o.shape !== 'sphere' && o.rotZ) {
    const t = -o.rotZ * Math.PI / 180, C = Math.cos(t), S = Math.sin(t);
    [dx, dy] = [dx * C - dy * S, dx * S + dy * C];
  }
  const q = [2 * dx / o.size[0], 2 * dy / o.size[1], 2 * dz / o.size[2]];
  if (o.shape === 'sphere') return q[0] * q[0] + q[1] * q[1] + q[2] * q[2] <= 1;
  if (o.shape === 'cyl') {
    const a = 'xyz'.indexOf(o.axis || 'z'), b = (a + 1) % 3, c = (a + 2) % 3;
    return Math.abs(q[a]) <= 1 && q[b] * q[b] + q[c] * q[c] <= 1;
  }
  return Math.abs(q[0]) <= 1 && Math.abs(q[1]) <= 1 && Math.abs(q[2]) <= 1;
}

const active = o => !o.disabled && o.kind !== 'probe';

// Mesh lines along one axis
function axisLines(scene, d) {
  const L = scene.domain[d], m = scene.mesh;
  const base = Math.max(0.005, m.size), g = Math.max(1.05, m.growth || 1.3);
  const tol = Math.max(1e-4, m.tol);
  // 1. Hard coordinates; a pair of faces of the same object must never merge
  const pts = [{ x: 0, ids: ['lo'], hard: true }, { x: L, ids: ['hi'], hard: true }];
  const spans = [];
  for (const o of scene.objects) {
    if (!active(o)) continue;
    const b = aabb(o), lo = Math.max(0, b.min[d]), hi = Math.min(L, b.max[d]);
    if (hi - lo <= 1e-6) continue;
    pts.push({ x: lo, ids: [o.id] }, { x: hi, ids: [o.id] });
    let h = Infinity;
    if (o.kind === 'refine') h = o.cell;
    else if (o.localCell > 0) h = o.localCell;
    if (o.shape === 'poly') { if (d === 2 && o.kind === 'solid') h = Math.min(h, (hi - lo) / Math.max(1, m.solidCells || 1)); }
    else if (o.kind === 'solid' && isBox(o)) { if (hi - lo <= 1.2 * Math.min(...b.max.map((v, e) => v - b.min[e]))) h = Math.min(h, (hi - lo) / Math.max(1, m.solidCells || 1)); } // across the thickness only
    else if (o.kind === 'fan') h = Math.min(h, Math.max((hi - lo) / 2, base / 2));
    else if (o.kind === 'solid' && o.shape === 'box') { if (d < 2) h = Math.min(h, 0.9 * Math.min(o.size[0], o.size[1])); } // oblique wall: cells thinner than the wall, so it cannot leak
    else if (o.kind === 'solid') h = Math.min(h, (hi - lo) / 4); // curved shapes need a few cells
    spans.push({ lo, hi, h });
  }
  pts.sort((a, b) => a.x - b.x);
  const cl = [];
  for (const p of pts) {
    const c = cl[cl.length - 1];
    if (c && p.x - c.x0 <= tol && !p.ids.some(i => c.ids.includes(i)) ) {
      c.ids.push(...p.ids); c.n++; c.sum += p.x; if (p.hard) c.hard = p.x;
    } else if (c && p.x - c.x0 <= 1e-6) { c.ids.push(...p.ids); if (p.hard) c.hard = p.x; }
    else cl.push({ x0: p.x, ids: [...p.ids], n: 1, sum: p.x, hard: p.hard ? p.x : undefined });
  }
  const X = cl.map(c => c.hard !== undefined ? c.hard : c.sum / c.n);
  // 2. Target size per segment
  const seg = [];
  for (let i = 0; i + 1 < X.length; i++) {
    const a = X[i], b = X[i + 1], mid = (a + b) / 2; let h = base;
    for (const s of spans) if (mid > s.lo - 1e-9 && mid < s.hi + 1e-9) h = Math.min(h, s.h);
    seg.push({ a, b, h: Math.min(h, b - a) });
  }
  // 3. Graded size function: h grows at most by the growth ratio away from fine zones
  const size = x => {
    let s = Infinity;
    for (const q of seg) {
      const dist = x < q.a ? q.a - x : x > q.b ? x - q.b : 0;
      s = Math.min(s, q.h + (g - 1) * dist);
    }
    return Math.min(s, base);
  };
  const out = [0];
  for (const q of seg) {
    const M = 60, w = (q.b - q.a) / M, cum = [0];
    for (let i = 0; i < M; i++) cum.push(cum[i] + w / size(q.a + (i + 0.5) * w));
    const n = Math.max(1, Math.ceil(cum[M] - 0.15));
    let j = 0;
    for (let i = 1; i < n; i++) {
      const t = cum[M] * i / n;
      while (cum[j + 1] < t) j++;
      out.push(q.a + w * (j + (t - cum[j]) / (cum[j + 1] - cum[j])));
    }
    out.push(q.b);
  }
  return Float64Array.from(out);
}

// Ready-made mesh levels. Each one aims at a number of cells; the cell size is worked out for the model at hand.
// simple: staircases are drawn with a few blocks, which keeps mesh lines for the rooms.
export const MESH_LEVELS = {
  draft: { name: 'Draft', cells: 25e3, growth: 2.5, simple: true },
  coarse: { name: 'Coarse', cells: 50e3, growth: 2, simple: true },
  medium: { name: 'Medium', cells: 1e5, growth: 1.7, simple: true },
  fine: { name: 'Fine', cells: 2e5, growth: 1.5 },
  vfine: { name: 'Very fine', cells: 4e5, growth: 1.35 }
};
const SIZES = [0.6, 0.5, 0.45, 0.4, 0.35, 0.3, 0.27, 0.25, 0.22, 0.2, 0.18, 0.16, 0.15, 0.14, 0.13, 0.12, 0.11, 0.1, 0.09, 0.08, 0.07, 0.06, 0.05, 0.04, 0.03, 0.025, 0.02];
export const countCells = scene => [0, 1, 2].reduce((n, d) => n * (axisLines(scene, d).length - 1), 1);
export function fitLevel(scene, key) {
  const L = MESH_LEVELS[key], m = { ...scene.mesh, level: key, growth: L.growth, solidCells: 1 }, memo = new Map(), top = scene.mesh.maxCells || 600000;
  const N = i => { if (!memo.has(i)) memo.set(i, countCells({ ...scene, mesh: { ...m, size: SIZES[i] } })); return memo.get(i); }, far = i => Math.abs(Math.log(N(i) / L.cells)) + (N(i) > top ? 100 : 0);
  let a = 0, b = SIZES.length - 1; while (b - a > 1) { const c = (a + b) >> 1; N(c) < L.cells ? a = c : b = c; } // the count grows as the size shrinks
  let k = a; for (let i = Math.max(0, a - 1); i <= Math.min(SIZES.length - 1, b + 1); i++) if (far(i) < far(k) - 1e-9) k = i;
  return { ...m, size: SIZES[k], cells: N(k) };
}

// Full mesh: face coordinates + owner map (-1 = air, -2 = outdoors, otherwise index in scene.objects)
export function buildMesh(scene) {
  const f = [axisLines(scene, 0), axisLines(scene, 1), axisLines(scene, 2)];
  const n = f.map(a => a.length - 1), N = n[0] * n[1] * n[2];
  const c = f.map(a => Float64Array.from({ length: a.length - 1 }, (_, i) => (a[i] + a[i + 1]) / 2));
  const mesh = { f, c, n, N, owner: null, tooBig: N > (scene.mesh.maxCells || 600000) };
  if (mesh.tooBig) return mesh;
  const owner = new Int16Array(N).fill(-1), opn = new Int16Array(N).fill(-1); // opn: opening that carved this air cell
  const count = new Map();
  scene.objects.forEach((o, id) => {
    if (o.disabled || (o.kind !== 'solid' && o.kind !== 'opening')) return;
    const r = cellRange(mesh, o); let cnt = 0;
    for (let k = r[2][0]; k < r[2][1]; k++) for (let j = r[1][0]; j < r[1][1]; j++) for (let i = r[0][0]; i < r[0][1]; i++) {
      if (inside(o, c[0][i], c[1][j], c[2][k])) { const p = i + n[0] * (j + n[1] * k); owner[p] = o.kind === 'solid' ? id : -1; opn[p] = o.kind === 'solid' ? -1 : id; cnt++; }
    }
    count.set(o.id, cnt);
  });
  // Cells outside the house footprint are not simulated: they only act as outdoor air
  if (scene.footprints) for (let k = 0; k < n[2]; k++) { const F = scene.footprints.filter(q => c[2][k] > q.z0 - 1e-9 && c[2][k] < q.z1 + 1e-9);
    for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) { const p = i + n[0] * (j + n[1] * k); if (owner[p] === -1 && opn[p] < 0 && !F.some(q => q.polys.some(P => inPoly(P, c[0][i], c[1][j])))) owner[p] = -2; } }
  mesh.owner = owner; mesh.opn = opn; mesh.count = count;
  return mesh;
}

// Index range of cells whose centre may lie in the bounding box of o
export function cellRange(mesh, o) {
  const b = aabb(o);
  return [0, 1, 2].map(d => {
    const c = mesh.c[d]; let lo = 0, hi = c.length;
    while (lo < hi && c[lo] < b.min[d] - 1e-9) lo++;
    while (hi > lo && c[hi - 1] > b.max[d] + 1e-9) hi--;
    return [lo, hi];
  });
}

// Connected air volumes (flood fill through fluid cells)
export function airVolumes(scene, mesh) {
  const { n, f, owner, N } = mesh, label = new Int32Array(N).fill(-1), stack = new Int32Array(N), list = [];
  const st = [1, n[0], n[0] * n[1]], sides = ['xmin', 'xmax', 'ymin', 'ymax', 'zmin', 'zmax'];
  for (let s = 0; s < N; s++) {
    if (owner[s] !== -1 || label[s] >= 0) continue;
    const L = list.length, v = { volume: 0, cells: 0, open: false, inlet: false, sample: null }; let sp = 0;
    stack[sp++] = s; label[s] = L;
    while (sp) {
      const p = stack[--sp], ix = [p % n[0], Math.floor(p / n[0]) % n[1], Math.floor(p / st[2])];
      v.cells++; v.volume += (f[0][ix[0] + 1] - f[0][ix[0]]) * (f[1][ix[1] + 1] - f[1][ix[1]]) * (f[2][ix[2] + 1] - f[2][ix[2]]);
      if (!v.sample) v.sample = [mesh.c[0][ix[0]], mesh.c[1][ix[1]], mesh.c[2][ix[2]]];
      for (let d = 0; d < 3; d++) for (let e = 0; e < 2; e++) {
        const q = ix[d] + (e ? 1 : -1);
        if (q < 0 || q >= n[d]) {
          const t = scene.bounds[sides[2 * d + e]].type;
          if (t === 'open') v.open = true; if (t === 'inlet') v.inlet = true;
          continue;
        }
        const r = p + (e ? st[d] : -st[d]);
        if (owner[r] === -2) v.open = true; else if (owner[r] < 0 && label[r] < 0) { label[r] = L; stack[sp++] = r; }
      }
    }
    list.push(v);
  }
  return { label, list };
}

const AX = ['X', 'Y', 'Z'];
const fmt = fine;

// Geometry checks. Each issue: {level:'error'|'warn'|'info', text, ids, fix?}
// fix = list of {id, axis, side, to}: move one face of an object to a coordinate.
export function checkGeometry(scene, mesh) {
  const out = [], tol = scene.mesh.tol, base = Math.min(0.25, scene.mesh.size), // coarse levels must not flag ordinary clearances
     D = scene.domain, O = scene.origin || [0, 0, 0];
  const S = scene.objects.filter(o => !o.disabled && o.kind === 'solid'), B = new Map(scene.objects.map(o => [o.id, aabb(o)]));
  const eps = 1e-5;
  // True when the mesh has no air left at this point: the mesher merged the gap
  const sealed = q => { if (!mesh || !mesh.owner) return false; const i = [0, 1, 2].map(d => { const f = mesh.f[d]; let a = 0; while (a < mesh.n[d] - 1 && q[d] > f[a + 1]) a++; return a; }); return mesh.owner[i[0] + mesh.n[0] * (i[1] + mesh.n[1] * i[2])] >= 0; };
  const auto = ' The mesher closes it automatically.';
  for (const o of scene.objects) {
    if (o.disabled) continue;
    const b = B.get(o.id);
    if (o.kind === 'probe') {
      if (o.pos.some((v, d) => v < 0 || v > D[d])) out.push({ level: 'warn', ids: [o.id], text: `“${o.name}” is outside the model.` });
      continue;
    }
    const outside = [0, 1, 2].some(d => b.min[d] >= D[d] - eps || b.max[d] <= eps);
    if (outside && o.src) continue;
    if (outside) { out.push({ level: 'error', ids: [o.id], text: `“${o.name}” is entirely outside the simulated volume.` }); continue; }
    if (o.kind === 'refine') continue;
    if (o.src) continue; // generated from the plan: consistent by construction
    if ([0, 1, 2].some(d => b.min[d] < -eps || b.max[d] > D[d] + eps))
      out.push({ level: 'info', ids: [o.id], text: `“${o.name}” extends beyond the simulated volume: the outer part is ignored.` });
    // Sliver against the domain boundary
    if (o.kind === 'solid' || o.kind === 'opening') for (let d = 0; d < 3; d++) {
      for (const [gap, side, to, nm] of [[b.min[d], 0, 0, 'min'], [D[d] - b.max[d], 1, D[d], 'max']])
        if (gap > eps && gap < Math.max(tol, 0.35 * base)) { const c = o.pos.map((v, e) => e === d ? (side ? D[d] - gap / 2 : gap / 2) : Math.min(D[e], Math.max(0, v))), ok = o.kind === 'solid' && sealed(c); out.push({
          level: ok || gap > tol ? 'warn' : 'error', ids: [o.id],
          text: `${fmt(gap)} gap between “${o.name}” and the ${AX[d]} ${nm} limit.${ok ? auto : ''}`,
          fix: isBox(o) ? [{ id: o.id, axis: d, side, to }] : null
        }); }
    }
    if (mesh && mesh.count && (o.kind === 'solid' || o.kind === 'opening') && !mesh.count.get(o.id))
      out.push({ level: 'error', ids: [o.id], text: `“${o.name}” is too small for the mesh: no cell represents it. Refine locally.` });
  }
  // Pairwise gaps between solids
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    if (S[i].src && S[j].src) continue;
    const a = B.get(S[i].id), b = B.get(S[j].id);
    const ov = [0, 1, 2].map(d => Math.min(a.max[d], b.max[d]) - Math.max(a.min[d], b.min[d]));
    const neg = [0, 1, 2].filter(d => ov[d] < -eps);
    if (neg.length === 1) {
      const d = neg[0], gap = -ov[d], others = [0, 1, 2].filter(e => e !== d);
      if (others.some(e => ov[e] < eps)) continue;          // only edge contact in projection
      if (gap >= Math.max(tol, 0.35 * base)) continue;
      if (gap > tol && [S[i], S[j]].some(o => o.wall > 0 && Math.abs(gap - o.wall) < 2e-3)) continue; // mounting distance chosen on purpose
      // Is the gap already filled by another solid?
      const mid = [0, 1, 2].map(e => e === d ? (Math.max(a.min[e], b.min[e]) + Math.min(a.max[e], b.max[e])) / 2 : (Math.max(a.min[e], b.min[e]) + Math.min(a.max[e], b.max[e])) / 2);
      if (S.some(o => inside(o, ...mid))) continue;
      const aFirst = a.max[d] < b.min[d], exact = isBox(S[i]) && isBox(S[j]);
      // Extend the biggest of the two (usually the wall), or move the free object when the other comes from the plan
      const vol = o => o.size[0] * o.size[1] * o.size[2], gen = S[i].src ? j : S[j].src ? i : -1, mv = gen >= 0 ? gen : vol(S[i]) >= vol(S[j]) ? i : j, isA = mv === i;
      out.push({
        level: sealed(mid) || gap > tol ? 'warn' : 'error', ids: [S[i].id, S[j].id],
        text: `${fmt(gap)} gap along ${AX[d]} between “${S[i].name}” and “${S[j].name}”.${sealed(mid) ? auto : ''}`,
        fix: exact ? [{ id: S[mv].id, axis: d, side: isA === aFirst ? 1 : 0, to: isA ? (aFirst ? b.min[d] : b.max[d]) : (aFirst ? a.max[d] : a.min[d]), move: gen >= 0 }] : null
      });
    } else if (neg.length === 0 && isBox(S[i]) && isBox(S[j])) {
      const d = ov.indexOf(Math.min(...ov));
      if (ov[d] > eps && ov[d] < tol) {
        const thin = Math.min(a.max[d] - a.min[d], b.max[d] - b.min[d]);
        if (thin > 2 * tol) out.push({ level: 'info', ids: [S[i].id, S[j].id], text: `“${S[i].name}” and “${S[j].name}” overlap by ${fmt(ov[d])} along ${AX[d]}: their faces are merged in the mesh.` });
      }
    }
  }
  if (!mesh || !mesh.owner) return { issues: out, volumes: [] };
  const av = airVolumes(scene, mesh);
  if (!av.list.length) out.push({ level: 'info', ids: [], text: 'No air volume: only conduction is computed.' });
  const tot = av.list.reduce((s, v) => s + v.volume, 0);
  av.list.forEach((v, i) => {
    if (v.inlet && !v.open) out.push({ level: 'error', ids: [], text: `Air volume ${i + 1} receives a forced flow with no way out: add an open boundary or an opening.` });
    if (av.list.length > 1 && v.volume < 0.002 * tot)
      out.push({ level: 'warn', ids: [], text: `Isolated ${Q.vol.to(v.volume).toPrecision(2)} ${Q.vol.unit()} air pocket near (${v.sample.map((q, e) => fL(q + O[e])).join(', ')}): often the sign of a leftover gap.` });
  });
  // Single-cell channels
  const { n, owner } = mesh, st = [1, n[0], n[0] * n[1]]; let thin = 0, fluid = 0;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const p = i + n[0] * (j + n[1] * k); if (owner[p] !== -1) continue; fluid++;
    const ix = [i, j, k];
    for (let d = 0; d < 3; d++) if (n[d] > 1 && ix[d] > 0 && ix[d] < n[d] - 1 && owner[p - st[d]] >= 0 && owner[p + st[d]] >= 0) { thin++; break; }
  }
  if (thin) out.push({ level: 'info', ids: [], text: `${thin} air cells sit in passages only one cell wide: the flow is under-resolved there. Add a refinement zone if that passage matters.` });
  const order = { error: 0, warn: 1, info: 2 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  return { issues: out, volumes: av.list };
}

// Apply an automatic fix on the scene: moves one face of a box, or the whole box. Coordinates are relative to origin.
export function applyFix(scene, fix, origin = [0, 0, 0]) {
  for (const f of fix) {
    const o = scene.objects.find(q => q.id === f.id); if (!o) continue;
    const b = aabb(o), to = f.to + origin[f.axis];
    if (f.move) { o.pos[f.axis] += to - (f.side ? b.max : b.min)[f.axis]; continue; }
    const lo = f.side ? b.min[f.axis] : to, hi = f.side ? to : b.max[f.axis];
    const ax = (Math.round((o.rotZ || 0) / 90) % 2 && f.axis < 2) ? 1 - f.axis : f.axis;
    o.size[ax] = Math.max(1e-3, hi - lo); o.pos[f.axis] = (lo + hi) / 2;
  }
}
