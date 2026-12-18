# Thermaison project file format

A Thermaison project is one UTF-8 JSON file (`*.json`). It always holds the model: plan, objects, conditions, settings, display. It may also hold the results of the last computed step, under `results`.

- **Plan-only file**: no `results` key.
- **File with results**: `results` is present. Other tools should read `results.export`: it is self-contained and uses plain units. `results.state` is internal to Thermaison: it lets the app resume the calculation exactly.

All values are in SI units and degrees Celsius, whatever units the user picked for display (`units` only affects display).

## 1. Coordinate system

- **x, y**: plan coordinates in metres. y points "up" on the plan, which Thermaison calls north. Angles in the plan are in degrees, counter-clockwise from +x.
- **z**: altitude in metres. The ground floor is at z = 0 and the ground surface is z = 0.
- **Level-relative heights**: walls, openings and objects store heights relative to the floor of their level. Absolute altitude = `level.z` + local height.
- **Wall axes**: walls are drawn on their axis (mid-thickness).

## 2. Top level

| Key | Type | Meaning |
|---|---|---|
| `app` | `"thermaison"` | File signature |
| `version` | number | Model format version (currently 2) |
| `name` | string | Project name |
| `units` | object | Display units only: `len` is `m`, `cm`, `mm` or `ft`; `temp` is `C` or `F` |
| `T0` | number | Initial temperature of air and solids (°C) |
| `env` | object | Outdoor conditions (§3) |
| `domain` | object | `mode` is `"house"` (built from the plan; the normal case) or `"box"` (a single box room) |
| `levels` | array | Storeys, each with its plan (§4) |
| `level` | string | Id of the level shown in the editor |
| `objects` | array | Objects placed in the house (§5) |
| `groups` | array | Tree groups: `{ id, name, section, parent?, hidden?, disabled? }` |
| `mesh` | object | Mesh settings (§6) |
| `solver` | object | Solver settings (§6) |
| `display` | object | Last view settings (field shown, slices, zones…); optional |
| `results` | object | Optional, see §7 |

## 3. `env`: outdoor conditions

| Key | Meaning |
|---|---|
| `T` | Outdoor air temperature (°C) |
| `hMode`, `h` | Outdoor convection coefficient: a preset name (§8), or `"custom"` with `h` in W/m²·K |
| `ground` | What lies under a floor in contact with the ground: `"temp"` (ground at `groundT`), `"adiabatic"`, or `"air"` (raised floor in outdoor air) |
| `groundT` | Ground temperature (°C) |
| `wind` | Wind speed (m/s); 0 means no wind |
| `windFrom` | Direction the wind comes from, in degrees clockwise from north (+y): 0 = north, 90 = east |
| `crack` | Background air leakage of the envelope (cm² per m² of outside wall and roof) |

`domain.size` and `domain.bounds` (`xmin` … `zmax`, each `{ type, T, hMode, h, v, q }` with `type` one of `adiabatic`, `conv`, `temp`, `flux`, `open`, `inlet`, `slip`) only matter in `"box"` mode.

## 4. Levels and plans

`levels[]` entries look like `{ id, name, z, plan }`. `z` is the altitude of the top of the floor (m). The levels are sorted by altitude, and each level rests on the slab of the level below.

### `plan`

| Key | Meaning |
|---|---|
| `height` | Wall height of the level (m) |
| `wall`, `partition` | Default thickness `t` (m) and `material` used for new exterior walls and partitions |
| `nodes[]` | Wall corners: `{ id, x, y }` |
| `walls[]` | Walls (see below) |
| `openings[]` | Doors, windows and passages (see below) |
| `rooms[]` | Rooms (see below) |
| `dims[]` | Dimension lines shown in the plan: `{ id, r: [ref, ref], off }`. Each `ref` is `{ n: nodeId }`, `{ o: openingId, e: -1 or 1 }` (an edge of an opening) or `{ p: [x, y] }`. `off` is the offset of the line (m) |
| `slab` | Floor of the level: `{ on, t, material, faces, hMode, hVal }` |
| `roof` | Roof over the parts not covered by the level above: same fields |

**Walls**: `{ id, name, a, b, t, h, material, hMode, hVal, faces, T0?, k?, rho?, cp?, group?, hidden?, disabled? }`.
- `a`, `b`: node ids. The wall axis goes from `a` to `b`.
- `t`: thickness (m), centred on the axis.
- `h`: height (m); `null` means the level height.
- Face keys: `y+` is the face on the left of the direction a→b, `y-` the right face.
- Whether a wall is exterior or a partition is deduced from the plan, not stored.

**Openings**: `{ id, name, type, wall, s, w, h, sill, material, open, flip, leak?, faces }`.
- `type`: `"door"`, `"window"` or `"opening"` (a passage: always open).
- `wall`: id of the wall that carries it.
- `s`: distance from node `a` to the centre of the opening, along the wall axis (m).
- `w`, `h`, `sill`: width, height and height above the floor (m).
- `open`: `true` when the door or window is open (air passes through).
- `flip`: side the door swings to; drawing only.
- `leak`: air leakage of a closed door or window: `{ mode, where, gap }`. `mode` is a key of the leak table (§8); `where` is `frame`, `bottom` or `top`; `gap` is the measured gap in metres when `mode` is `"gap"`.

**Rooms**: `{ id, name, x, y, walls, floor, ceil, gain }`.
- Rooms are closed loops of walls, detected by the app.
- `x`, `y`: a point inside the room (label position).
- `walls`: ids of the walls around the room.
- `floor`, `ceil`: optional surface condition (§5.2) on the floor or ceiling of that room only; `null` when there is none.
- `gain`: internal gains (W) released in the room air.

## 5. Objects

Common fields of every object:

| Key | Meaning |
|---|---|
| `id`, `name` | Identity |
| `kind` | Physics type: `solid`, `fan`, `heat`, `stairs`, `opening`, `refine` or `probe` (§5.1) |
| `model` | Library type shown in the app, for example `"Radiator"`, `"Warm air blower"` or `"Sofa"`. Optional; deduced from the name or behaviour when missing |
| `level` | Id of the level |
| `pos` | Centre `[x, y, z]`; z is measured from the floor of the level (m) |
| `size` | Size `[W, D, H]` along the object's local axes before rotation (m). For stairs: `[run, width, height]` |
| `rotZ` | Rotation about the vertical axis (degrees, counter-clockwise). The back of an object is its local −y and its front is +y |
| `shape` | `box`, `cyl` (with `axis` `x`, `y` or `z`) or `sphere`; `point` for probes |
| `wall` | Gap kept from a wall when placed against it (m); editor only |
| `localCell` | Local maximum cell size (m), optional |
| `group`, `hidden`, `disabled` | Tree group; hidden in views; left out of the simulation |
| `faces` | Surface conditions (§5.2) |

### 5.1 Fields specific to each kind

| `kind` | Fields |
|---|---|
| `solid` | `material`. `thermal`: `free` (passive), `temp` (held at `T`, °C) or `power` (releases `P`, W, spread over its volume). `T0`: initial temperature, `null` for automatic. `hMode`, `hVal`: surface coefficient. `k`, `rho`, `cp`: used when `material` is `"custom"` |
| `fan` | `speed`: target air speed (m/s). `az`: blowing direction in plan, degrees counter-clockwise from local +x (90 = towards the front). `el`: tilt, degrees (−90 = straight down). `dpMax`: maximum pressure rise (Pa). `tempOn`, `T`: when `tempOn` is true, the blown air is heated or cooled to `T` (°C) and the power is computed |
| `heat` | `P`: heat released in the air of the volume (W); does not block the air |
| `stairs` | `steps`, `material`, `open` (open underneath). `link`: pierces the floor above and connects the levels. `detail`: `simple`, `full` or `hole`. When `link` is true, the height follows the level altitudes |
| `opening` | Cut-out through the solids listed before it |
| `refine` | `cell`: maximum cell size inside the box (m) |
| `probe` | A point where temperature and speed are read |

### 5.2 Surface conditions (`faces`)

`faces` maps a face key to a condition.
- Box faces: `x+`, `x-`, `y+`, `y-`, `z+`, `z-`, in local axes.
- Cylinders: `side`, `end+`, `end-`. Spheres: `surface`.
- Stairs: `z+` (treads), `x-`, `y+`, `y-`.
- Slabs: `z-` is the underside of the ground floor. Roofs: `z+` is the top.

A condition is `{ type, … }`:

| `type` | Fields | Meaning |
|---|---|---|
| `temp` | `T` (°C) | Surface held at a temperature (heated floor, chilled ceiling) |
| `power` | `P` (W) | Power spread over the surface; negative to cool |
| `flux` | `q` (W/m²) | Imposed flux, for example sun |
| `conv` | `airT` (bool), `T`, `hMode`, `h` | Exchange with a fluid: the computed air, or a fixed temperature `T` |
| `adiabatic` | none | No heat crosses the surface |
| `supply` | `v` (m/s), `T` (°C) | Air blown in through the surface |
| `extract` | `auto` (bool), `v` | Air drawn out; `auto` balances the supply |
| `leak` | `area` (m²) | Hole or cracks to outdoors spread over the surface |

## 6. `mesh` and `solver`

**`mesh`**
- `level`: `draft`, `coarse`, `medium`, `fine`, `vfine` or `custom`. These aim at about 25k, 50k, 100k, 200k and 400k cells, and the cell size is computed by the app.
- `size`, `growth`, `solidCells`: used with `custom`.
- `tol`: gaps smaller than this are merged (m).

**`solver`**

| Key | Meaning |
|---|---|
| `accel` | Thermal acceleration: heat advances `accel` times faster than the air |
| `cfl` | Target CFL number |
| `dtMax` | Maximum time step (s) |
| `solidInertia` | Divisor of the heat capacity of solids |
| `steadyWalls` | Start with walls already in equilibrium |
| `turbulence` | Smagorinsky turbulence model on or off |
| `gravity` | Buoyancy on or off |
| `scheme` | `tvd` or `upwind` |

## 7. `results`

```
results: {
  format: 1, saved: ISO date, app: build number,
  sig: fingerprint of the geometry,   // results are dropped on load if it no longer matches
  N: number of cells,
  hist: { x: [s], air: [°C], in: [W], out: [W], st: [W], p: { probeId: [°C] } },  // Monitor curves, null = no value
  state: { … },                       // internal, for exact resume: do not rely on it
  export: { … }                       // for other tools, described below
}
```

### 7.1 `results.export`

| Key | Content |
|---|---|
| `format` | 1 |
| `units` | `{ length: "m", temperature: "degC", velocity: "m/s", pressure: "Pa", power: "W" }` |
| `grid` | `{ n: [nx, ny, nz], x: [nx+1], y: [ny+1], z: [nz+1], order }`: face coordinates of a rectilinear, non-uniform grid, in the world frame of §1 |
| `cells` | Packed arrays (§7.2), one value per cell, `nx·ny·nz` values each |
| `time` | `simulated` (s of physical time); `equilibrium` (the state comes from "Find equilibrium"); `settled` (the equilibrium criterion was met) |
| `summary` | `airMean`, `solidMean`, `Tmin`, `Tmax` (°C); `speedMax` (m/s); `heating` (sum of positive sources, W); `net` (sum of all sources, W); `stored` (W). At equilibrium, `stored` ≈ `net` ≈ 0 and `heating` is the heating need |
| `sources` | `[{ name, W }]`: power of each source. The `Outdoors` and `Ground` entries are negative when heat leaves |
| `outdoorExchange` | `[{ name, W }]`: heat exchanged with outdoors by each wall, window, floor and roof (negative = loss) |
| `rooms` | `[{ name, level, T }]`: volume-averaged air temperature of each room (°C) |
| `probes` | `[{ name, pos: [x, y, z], T, speed }]`; `pos` is in the world frame |

**`cells`**

| Array | Content |
|---|---|
| `type` | uint8: `0` air, `1` solid (walls, floors, furniture, glazing…), `2` outdoors or ground (not computed: ignore its values) |
| `T` | float32: temperature (°C), in air and solids |
| `vx`, `vy`, `vz` | float32: air velocity at the cell centre (m/s); 0 in solids |
| `p` | float32: air pressure relative to an arbitrary reference (Pa); 0 in solids |

**Cell indexing.** Cell `(i, j, k)` spans `[x[i], x[i+1]] × [y[j], y[j+1]] × [z[k], z[k+1]]`. Its index is `i + nx·(j + ny·k)`, so x varies fastest. Cells are not all the same size: weight averages by volume.

### 7.2 Packed arrays

```
{ "f32": n, "gzip": "<base64>" }   // n little-endian float32, gzip-compressed, then base64
{ "f32": n, "data": "<base64>" }   // same, without compression
{ "u8":  n, "gzip" | "data": … }   // n unsigned bytes
```

Decoding: base64 → gzip-decompress when the key is `gzip` → read as little-endian float32 or uint8. The byte count must be `4n` (float32) or `n` (uint8).

Python example, also in `tools/read_results.py`:

```python
import base64, gzip, json, numpy as np
def array(a):
    raw = base64.b64decode(a.get('gzip') or a.get('data'))
    if 'gzip' in a: raw = gzip.decompress(raw)
    return np.frombuffer(raw, dtype=np.uint8 if 'u8' in a else '<f4')
ex = json.load(open('house.json'))['results']['export']
nx, ny, nz = ex['grid']['n']
T = array(ex['cells']['T']).reshape(nz, ny, nx)      # T[k, j, i]
```

In JavaScript: `atob` → `new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()` → `new Float32Array(buffer)`.

## 8. Reference tables

**Materials** (`material`), each with conductivity `k` (W/m·K), density `rho` (kg/m³) and heat capacity `cp` (J/kg·K):
- walls: `goodwall`, `framewall`, `poorwall`, `studold`, `brickold`, `blockold`;
- windows: `glass3`, `glass2e`, `glass2`, `glass2old`, `glass1`, `glass1m`;
- doors: `door`, `dooroldw`, `doormetal`;
- floors and roofs: `slab`, `slabold`, `floor`, `roof`, `roofpoor`, `roofold`;
- raw materials: `concrete`, `brick`, `hollow`, `stone`, `plaster`, `wood`, `tile`, `wool`, `eps`, `steel`, `aluminium`, `water`, `insulator`;
- other: `furniture`, `heater`, `custom` (uses the object's own `k`, `rho` and `cp`).

**Convection presets** (`hMode`, value in W/m²·K):

| Key | Value |
|---|---|
| `auto` | Local correlation computed by the solver |
| `calm` | 5 |
| `wallInt` | 7.7 |
| `ceiling` | 10 |
| `floor` | 5.9 |
| `ext` | 25 |
| `wind` | 50 |
| `forced` | 40 |
| `waterNat`, `waterFor` | Water, natural or forced convection |
| `custom` | Uses `h` or `hVal` |

**Door and window leaks** (`leak.mode`, cm² of hole per metre of seal): `none` 0, `good` 0.3, `average` 0.8, `poor` 2.5, `bad` 6, `gap` (computed from the measured `gap`).

## 9. Compatibility rules

- **Reading Thermaison files:** unknown keys must be ignored. Thermaison does so too, and keeps working with files from older versions.
- **Writing a plan for Thermaison:** `levels` with `nodes`, `walls` and `openings` is enough. Rooms are detected again on load, and every missing field takes its default value (materials, names, heights). Minimal example, a 5 × 4 m room with one window:

```json
{ "levels": [{ "name": "Ground floor", "z": 0, "plan": {
    "nodes": [{ "id": "n0", "x": 0, "y": 0 }, { "id": "n1", "x": 5, "y": 0 }, { "id": "n2", "x": 5, "y": 4 }, { "id": "n3", "x": 0, "y": 4 }],
    "walls": [{ "id": "w0", "a": "n0", "b": "n1", "t": 0.3 }, { "id": "w1", "a": "n1", "b": "n2", "t": 0.3 },
              { "id": "w2", "a": "n2", "b": "n3", "t": 0.3 }, { "id": "w3", "a": "n3", "b": "n0", "t": 0.3 }],
    "openings": [{ "id": "d1", "type": "window", "wall": "w0", "s": 2.5, "w": 1.2, "h": 1.2, "sill": 0.9 }] } }] }
```
- **Results:** do not write `results` from another tool. Thermaison drops results whose `sig` no longer matches the geometry.
