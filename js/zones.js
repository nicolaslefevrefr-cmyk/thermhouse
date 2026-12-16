// 3D zones: closed surfaces around the air whose value is above (or below) a threshold.
// Thresholds can be set so that a zone holds a given share of the air volume.

// Cell volumes and air mask, computed once per mesh
export function zoneMesh(m) {
  const [nx, ny, nz] = m.n, w = m.f.map(f => Float64Array.from({ length: f.length - 1 }, (_, i) => f[i + 1] - f[i])), vol = new Float32Array(m.N); let air = 0;
  for (let k = 0, p = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, p++) if (m.owner[p] === -1) { vol[p] = w[0][i] * w[1][j] * w[2][k]; air += vol[p]; }
  // Lattice of cell centres with one extra layer on each side (always outside the zones)
  const c = m.f.map((f, d) => { const n = f.length - 1, o = new Float64Array(n + 2); for (let i = 0; i < n; i++) o[i + 1] = (f[i] + f[i + 1]) / 2; o[0] = f[0] - w[d][0] / 2; o[n + 1] = f[n] + w[d][n - 1] / 2; return o; });
  return { vol, air, w, c, id: new Int32Array((nx + 1) * (ny + 1) * (nz + 1)) };
}
// Value under which a share s (0..1) of the air volume lies (volume-weighted quantile)
export function quantile(m, z, val, s) {
  let lo = Infinity, hi = -Infinity; for (let p = 0; p < m.N; p++) if (z.vol[p]) { const v = val[p]; if (v < lo) lo = v; if (v > hi) hi = v; } if (!(hi > lo)) return lo;
  const n = 4096, h = new Float64Array(n), k = (n - 1) / (hi - lo); for (let p = 0; p < m.N; p++) if (z.vol[p]) h[Math.floor((val[p] - lo) * k)] += z.vol[p];
  const goal = s * z.air; let a = 0; for (let i = 0; i < n; i++) { if (a + h[i] >= goal) return lo + (i + (h[i] ? (goal - a) / h[i] : 0)) / k; a += h[i]; } return hi;
}
// Surface around {val > thr} (sign = 1) or {val < thr} (sign = -1), by surface nets.
// Against solids and outdoors the surface lies exactly on the wall. Returns {pos, idx, volume}.
export function zoneSurface(m, z, val, thr, sign) {
  const [nx, ny, nz] = m.n, { c, id, vol } = z, sx = 1, sy = nx, sz = nx * ny, mx = nx + 1, my = ny + 1, pos = [], idx = []; let volume = 0;
  for (let p = 0; p < m.N; p++) if (vol[p] && (val[p] - thr) * sign > 0) volume += vol[p];
  if (!volume) return { pos, idx, volume };
  const faces = m.f, at = (i, j, k) => i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : i * sx + j * sy + k * sz, S = new Float64Array(8), A = new Uint8Array(8), cx = c[0], cy = c[1], cz = c[2], E = [[0, 1, 0], [2, 3, 0], [4, 5, 0], [6, 7, 0], [0, 2, 1], [1, 3, 1], [4, 6, 1], [5, 7, 1], [0, 4, 2], [1, 5, 2], [2, 6, 2], [3, 7, 2]];
  id.fill(-1);
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { // dual cell between centres (i-1..i, j-1..j, k-1..k)
    let mask = 0; for (let q = 0; q < 8; q++) { const p = at(i - 1 + (q & 1), j - 1 + (q >> 1 & 1), k - 1 + (q >> 2)), a = p >= 0 && vol[p] > 0; A[q] = a ? 1 : 0; S[q] = a ? (val[p] - thr) * sign : -1; if (S[q] > 0) mask |= 1 << q; }
    if (mask === 0 || mask === 255) continue; let x = 0, y = 0, w = 0, n = 0;
    for (const [a, b, d] of E) { const ia = S[a] > 0, ib = S[b] > 0; if (ia === ib) continue; const I = d === 0 ? i : d === 1 ? j : k, C = c[d]; let v;
      if (A[a] && A[b]) v = C[I] + (C[I + 1] - C[I]) * S[a] / (S[a] - S[b]); else v = faces[d][I]; // air against something else: stop on the mesh face
      const ox = a & 1, oy = a >> 1 & 1, oz = a >> 2; x += d === 0 ? v : cx[i + ox]; y += d === 1 ? v : cy[j + oy]; w += d === 2 ? v : cz[k + oz]; n++; }
    id[i + mx * (j + my * k)] = pos.length / 3; pos.push(x / n, y / n, w / n);
  }
  const ins = (i, j, k) => { const p = at(i, j, k); return p >= 0 && vol[p] > 0 && (val[p] - thr) * sign > 0; }, V = (i, j, k) => id[i + mx * (j + my * k)], quad = (a, b, d, e, f) => { f ? idx.push(a, b, d, a, d, e) : idx.push(a, d, b, a, e, d); };
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { // one quad per lattice edge crossing the surface
    const s = ins(i, j, k);
    if (j < ny && k < nz && s !== ins(i - 1, j, k)) quad(V(i, j, k), V(i, j + 1, k), V(i, j + 1, k + 1), V(i, j, k + 1), !s);
    if (i < nx && k < nz && s !== ins(i, j - 1, k)) quad(V(i, j, k), V(i, j, k + 1), V(i + 1, j, k + 1), V(i + 1, j, k), !s);
    if (i < nx && j < ny && s !== ins(i, j, k - 1)) quad(V(i, j, k), V(i + 1, j, k), V(i + 1, j + 1, k), V(i, j + 1, k), !s);
  }
  volume = 0; // volume enclosed by the surface that is actually drawn (divergence theorem)
  for (let q = 0; q < idx.length; q += 3) { const a = 3 * idx[q], b = 3 * idx[q + 1], e = 3 * idx[q + 2]; volume += (pos[a] * (pos[b + 1] * pos[e + 2] - pos[b + 2] * pos[e + 1]) - pos[a + 1] * (pos[b] * pos[e + 2] - pos[b + 2] * pos[e]) + pos[a + 2] * (pos[b] * pos[e + 1] - pos[b + 1] * pos[e])) / 6; }
  return { pos, idx, volume: Math.abs(volume) };
}
