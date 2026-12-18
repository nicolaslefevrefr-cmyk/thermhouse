// Results stored in a project file. Large arrays are kept as float32, gzip-compressed when the browser can,
// then written in base64 so that the file stays plain JSON.
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
const zip = typeof CompressionStream !== 'undefined';

async function pack(a) {
  const f = a instanceof Float32Array ? a : Float32Array.from(a), raw = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  if (zip) try { return { f32: f.length, gzip: b64(await pipe(raw, new CompressionStream('gzip'))) }; } catch (e) { /* stored without compression */ }
  return { f32: f.length, data: b64(raw) };
}
async function unpack(o) {
  let u = unb64(o.gzip || o.data || ''); if (o.gzip) u = await pipe(u, new DecompressionStream('gzip'));
  if (u.byteLength !== 4 * o.f32) throw new Error('damaged array'); return new Float32Array(u.buffer, u.byteOffset, o.f32).slice();
}
const ARRAYS = ['T', 'psi', 'nut', 'del'];
export async function encodeState(s) {
  const o = { ...s }; for (const k of ARRAYS) if (s[k]) o[k] = await pack(s[k]); o.u = await Promise.all(s.u.map(pack)); return o;
}
export async function decodeState(s) {
  const o = { ...s }; for (const k of ARRAYS) if (s[k]) o[k] = await unpack(s[k]); o.u = await Promise.all(s.u.map(unpack)); return o;
}
// Short fingerprint of the geometry, to check that results belong to the mesh rebuilt from the file
export function fingerprint(str) {
  let a = 0x811c9dc5, b = 0x01000193 ^ str.length;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519) + (b >>> 13); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
