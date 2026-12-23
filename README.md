# Thermaison

Draw a house plan, then watch heat and air move through it in 3D, in real time. Everything runs in the browser: no server, no data sent.

**Deploy on GitHub Pages**: push the content of this folder to the root of a repository, then Settings > Pages > Deploy from a branch. The app can then be installed (HTTPS required). Locally, serve the folder (`python3 -m http.server`): JavaScript modules do not open from `file://`.

## Modelling
- **Plan**: walls, rooms, doors, windows, dimensions. Click an orange dimension to type its value. While drawing a wall, type a length and press Enter.
- **Levels**: each storey has its own plan and altitude. Floors are generated between levels, and roofs over whatever the next level does not cover. Stairs and floor openings pierce the floor above, so that the whole house is one simulation. Basements touch the ground.
- **Insulation and leaks**: materials from high performance to none, air leaks around doors and windows, cracks in walls and roof, wind. One click sets a whole-house quality.
- **3D**: generated from the plan. Click an object to select it, click again (or use *Surfaces*) to pick a face and give it a condition. Drag an object to move it, drag a selected face to resize it.
- **Tree**: every wall, opening, room, object, group and surface condition. Double-click to rename, drag onto a group to move.
- **Files**: the JSON file keeps the model, all conditions, the analysis and display settings.
- **Units**: one setting per project (m, cm, mm or ft; °C or °F). Any length field also accepts another unit, such as `250 cm` or `5'6"`. Files always store SI values.
- **Results**: slices, 3D zones (hottest X % and coldest Y % of the air, or above / below a value), a cloud of the whole volume, air trails, arrows, coloured surfaces and probes.
- Shortcuts: V select, W wall, R room, D door, N window, P passage, M dimension, Ctrl+Z / Ctrl+Shift+Z, Ctrl+G group, Ctrl+D duplicate, arrows to nudge, Delete, Esc.

## Objects
Every object has a **Type** (heater, fan, person, furniture...) that can be changed at any time, even during a run: position, orientation and name are kept, settings and size follow the new type. Doors, windows and passages can be swapped too.

## Files
**Save** writes one JSON file with the plan, every condition and setting, the display, and the results of the last step (temperature, air velocity, pressure, balances, curves). **Open** reads any project file: plan-only files open as before; files with results show them at once, and Run carries on from there. Results are dropped when they no longer match the geometry. The format, including the `results.export` part meant for other tools, is described in `docs/FILE_FORMAT.md`; `tools/read_results.py` reads it in Python.

## Augmented reality
On an Android phone with Chrome and ARCore, **Results > Augmented reality** (or the AR button above the view) lays the results over the camera: pick the room you stand in, set the floor, then mark, in any order, corners, points where walls meet the ceiling or the floor, or hidden corners (two points on each of two walls are enough; a corner hidden by furniture can be found from two points on each of its walls). A least-squares fit places the plan; the phone being inside the room removes mirrored solutions, and the expected error is shown. Marks appear on the small plan coloured by how well they agree; tap one to redo or delete it. Air trails, a horizontal slice, a cloud and the zones of the highest and lowest values, for the quantity chosen (temperature, air speed, vertical speed or pressure), the walls, doors and windows, and the heating, cooling and air elements of the simulation with their settings are then drawn over the real room. WebXR needs https: use the GitHub Pages site, not the single-file version.

## Calculation
- **Run** follows the warm-up in (accelerated) real time. **Find equilibrium** goes straight to the state reached after a very long time: solids have almost no heat capacity during the search, a light mesh gives the first guess, the power imbalance corrects the air temperature, and the result is an average accepted only when gains balance losses. Run then carries on from there with the real heat capacities.
- **Mesh levels** (Draft to Very fine) aim at 25k, 50k, 100k, 200k and 400k grid cells; the cell size is worked out for each model. Up to Medium, staircases linked to a floor are simplified to a few blocks. Custom gives access to every setting.

## Physics
- Air: incompressible Navier-Stokes with Boussinesq buoyancy, staggered grid, Smagorinsky turbulence, multigrid-preconditioned conjugate gradient for pressure.
- Heat: finite volumes in air and solids, implicit and conservative.
- Surfaces: coefficient h per face, automatic (ASHRAE correlations plus a forced term) or chosen; temperature, power, flux, convection, adiabatic, air supply and extract conditions.
- Leaks: flow = effective area x sqrt(2 dp / density), driven by wind and chimney effect, with the pressure of each closed air volume balancing inflow and outflow. Presets follow the orders of magnitude of the ASHRAE leakage tables.
- Mesh: graded Cartesian grid snapped on the walls. A refinement zone also refines the bands of cells in line with it. Oblique walls are stair-stepped, with corrected areas.
- Not modelled: infrared and solar radiation, humidity, compressibility.

## Code
`plan.js` wall graph and rooms, `levels.js` storeys, `compile.js` plans to 3D shapes, `plan2d.js` plan editor, `view3d.js` 3D view, `mesher.js` mesh and geometry checks, `solver.js` and `multigrid.js` solver, `equilibrium.js` search of the final state, `engine.js` run loop (worker), `app.js` interface, `zones.js` 3D zones, `units.js` units, `presets.js` library, templates and examples, `library.js` materials and coefficients.

Validation: `node tests/validation.mjs`. The icons in `icons/` can be replaced.
