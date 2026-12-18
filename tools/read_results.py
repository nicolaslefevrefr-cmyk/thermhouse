"""Reads the results of a Thermaison project file (Python 3 + numpy).
Usage: python read_results.py my-house.json"""
import base64, gzip, json, sys
import numpy as np

def array(a):
    """Decodes a packed array: {"f32": n, "gzip"|"data": base64} or {"u8": n, ...}."""
    raw = base64.b64decode(a.get('gzip') or a.get('data'))
    if 'gzip' in a:
        raw = gzip.decompress(raw)
    return np.frombuffer(raw, dtype=np.uint8 if 'u8' in a else '<f4').copy()

doc = json.load(open(sys.argv[1], encoding='utf-8'))
ex = doc.get('results', {}).get('export')
if not ex:
    sys.exit('No results in this file (plan only, or saved by an older version).')
g = ex['grid']; nx, ny, nz = g['n']
x, y, z = (np.array(g[k]) for k in 'xyz')                    # face coordinates, metres
xc, yc, zc = (x[1:] + x[:-1]) / 2, (y[1:] + y[:-1]) / 2, (z[1:] + z[:-1]) / 2
dV = np.einsum('i,j,k->kji', np.diff(x), np.diff(y), np.diff(z)).ravel()  # cell volumes, same order
c = ex['cells']
kind = array(c['type'])                                       # 0 air, 1 solid, 2 outdoors (not computed)
T, vx, vy, vz, p = (array(c[k]) for k in ('T', 'vx', 'vy', 'vz', 'p'))
T3 = T.reshape(nz, ny, nx)                                    # T3[k, j, i] is the cell (xc[i], yc[j], zc[k])
air = kind == 0
print('cells', nx * ny * nz, 'of which air', int(air.sum()))
print('mean air temperature %.2f degC' % (np.sum(T[air] * dV[air]) / np.sum(dV[air])))
print('max air speed %.3f m/s' % np.sqrt(vx**2 + vy**2 + vz**2)[air].max())
print('summary', ex['summary'])
for r in ex['rooms']:
    print('room', r['name'], r['level'], r['T'])
