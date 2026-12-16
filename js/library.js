// Standard material and heat-transfer data. Values are typical design values (SI units).
// A material is defined either by its conductivity k, or by a global U-value
// (air-to-air, ISO 6946 surface resistances included) from which an equivalent
// conductivity is derived using the thickness of the object.
export const R_SURFACES = 0.13 + 0.04; // ISO 6946 Rsi + Rse, horizontal heat flow

export const MATERIALS = {
  insulator:  { name: 'Perfect insulator (adiabatic)', k: 0, rho: 50, cp: 1000, color: '#c9ced6' },
  concrete:   { name: 'Concrete', k: 1.75, rho: 2300, cp: 1000, color: '#b3b1ab' },
  brick:      { name: 'Solid brick', k: 0.77, rho: 1800, cp: 840, color: '#c98e76' },
  hollow:     { name: 'Hollow brick / block', k: 0.5, rho: 1200, cp: 1000, color: '#cdb39a' },
  plaster:    { name: 'Plasterboard', k: 0.25, rho: 800, cp: 1000, color: '#dcdad4' },
  wood:       { name: 'Wood', k: 0.13, rho: 500, cp: 1600, color: '#cfa873' },
  wool:       { name: 'Mineral wool', k: 0.038, rho: 50, cp: 1030, color: '#e6cf7c' },
  eps:        { name: 'Polystyrene', k: 0.035, rho: 30, cp: 1450, color: '#dfe6ea' },
  framewall:  { name: 'Insulated wood-frame wall (U 0.45)', U: 0.45, rho: 120, cp: 1200, color: '#d8c3a0' },
  goodwall:   { name: 'High-performance wall (U 0.20)', U: 0.2, rho: 100, cp: 1200, color: '#d9cdb0' },
  roof:       { name: 'Insulated roof (U 0.25)', U: 0.25, rho: 90, cp: 1200, color: '#bfa58e' },
  slab:       { name: 'Insulated concrete slab (U 0.35)', U: 0.35, rho: 1800, cp: 1000, color: '#b9bab8' },
  heater:     { name: 'Heating appliance (equivalent)', k: 20, rho: 400, cp: 600, color: '#7c8794' },
  floor:      { name: 'Timber intermediate floor (U 1.2)', U: 1.2, rho: 150, cp: 1600, color: '#c9a77c' },
  brickold:   { name: 'Old brick wall, uninsulated (U 2.1)', U: 2.1, rho: 1800, cp: 840, color: '#b9806a' },
  blockold:   { name: 'Bare concrete block wall (U 2.8)', U: 2.8, rho: 1200, cp: 1000, color: '#b7a99b' },
  stone:      { name: 'Stone', k: 2.3, rho: 2400, cp: 1000, color: '#b5ab9a' },
  studold:    { name: 'Wood-frame wall, no insulation (U 1.7)', U: 1.7, rho: 90, cp: 1200, color: '#d3b48c' },
  poorwall:   { name: 'Poorly insulated wall (U 0.9)', U: 0.9, rho: 200, cp: 1100, color: '#d4bd9c' },
  roofold:    { name: 'Uninsulated roof (U 2.5)', U: 2.5, rho: 150, cp: 1200, color: '#a8805f' },
  roofpoor:   { name: 'Poorly insulated roof (U 0.8)', U: 0.8, rho: 100, cp: 1200, color: '#b39274' },
  slabold:    { name: 'Uninsulated concrete slab (U 3.0)', U: 3, rho: 2300, cp: 1000, color: '#a7a8a5' },
  dooroldw:   { name: 'Old wooden door (U 3.0)', U: 3, rho: 500, cp: 1600, color: '#a87646' },
  doormetal:  { name: 'Uninsulated metal door (U 5.5)', U: 5.5, rho: 700, cp: 500, color: '#8b8f94' },
  glass1m:    { name: 'Single glazing, metal frame (U 5.8)', U: 5.8, rho: 500, cp: 840, color: '#8fc3d9' },
  glass2old:  { name: 'Old double glazing, metal frame (U 4.0)', U: 4, rho: 400, cp: 840, color: '#8fc3d9' },
  door:       { name: 'Insulated door (U 1.8)', U: 1.8, rho: 400, cp: 1400, color: '#b98a5a' },
  glass1:     { name: 'Single glazing (U 5.6)', U: 5.6, rho: 500, cp: 840, color: '#8fc3d9' },
  glass2:     { name: 'Double glazing (U 2.8)', U: 2.8, rho: 400, cp: 840, color: '#8fc3d9' },
  glass2e:    { name: 'Low-e double glazing (U 1.4)', U: 1.4, rho: 400, cp: 840, color: '#8fc3d9' },
  glass3:     { name: 'Triple glazing (U 0.8)', U: 0.8, rho: 450, cp: 840, color: '#8fc3d9' },
  steel:      { name: 'Steel', k: 50, rho: 7850, cp: 460, color: '#8d97a3' },
  aluminium:  { name: 'Aluminium', k: 200, rho: 2700, cp: 900, color: '#a9b2bc' },
  tile:       { name: 'Tiles', k: 1.3, rho: 2300, cp: 840, color: '#b9a99a' },
  furniture:  { name: 'Furniture / sofa', k: 0.08, rho: 150, cp: 1400, color: '#9aa9a0' },
  water:      { name: 'Water (storage)', k: 0.6, rho: 1000, cp: 4186, color: '#6fa8dc' },
  custom:     { name: 'Custom', k: 1, rho: 1000, cp: 1000, color: '#b0b0b0' }
};

export const H_PRESETS = {
  auto:     { name: 'Automatic (local correlation)', h: null },
  calm:     { name: 'Still air', h: 5 },
  wallInt:  { name: 'Indoor wall, ISO 6946', h: 7.7 },
  ceiling:  { name: 'Upward flow (ceiling), ISO 6946', h: 10 },
  floor:    { name: 'Downward flow (floor), ISO 6946', h: 5.9 },
  ext:      { name: 'Outdoor facade, ISO 6946', h: 25 },
  wind:     { name: 'Facade in strong wind', h: 50 },
  forced:   { name: 'Forced air (fan)', h: 40 },
  waterNat: { name: 'Water, natural convection', h: 500 },
  waterFor: { name: 'Water, forced convection', h: 3000 },
  custom:   { name: 'Custom', h: 10 }
};

// Dry air at about 20 degC, 1 atm
export const AIR = { rho: 1.204, cp: 1006, k: 0.0257, nu: 1.52e-5, beta: 1 / 293.15 };

// Resolve thermophysical properties of a solid object
export function solidProps(o) {
  const m = MATERIALS[o.material] || MATERIALS.custom;
  if (o.material === 'custom') {
    return { k: Math.max(0, +o.k || 0), rho: Math.max(1, +o.rho || 1000), cp: Math.max(1, +o.cp || 1000) };
  }
  if (m.U) {
    const e = Math.min(o.size[0], o.size[1], o.size[2]);
    const R = Math.max(1e-3, 1 / m.U - R_SURFACES);
    return { k: e / R, rho: m.rho, cp: m.cp };
  }
  return { k: m.k, rho: m.rho, cp: m.cp };
}

// Resolve a heat transfer coefficient. Returns null for the automatic correlation.
export function resolveH(mode, custom) {
  const p = H_PRESETS[mode] || H_PRESETS.auto;
  return mode === 'custom' ? Math.max(0, +custom || 0) : p.h;
}

// Menu order of the materials
export const MATERIAL_GROUPS = [
  ['Walls', ['goodwall', 'framewall', 'poorwall', 'studold', 'brickold', 'blockold']], ['Windows', ['glass3', 'glass2e', 'glass2', 'glass2old', 'glass1', 'glass1m']], ['Doors', ['door', 'dooroldw', 'doormetal']],
  ['Floors and roofs', ['slab', 'slabold', 'floor', 'roof', 'roofpoor', 'roofold']], ['Raw materials', ['concrete', 'brick', 'hollow', 'stone', 'plaster', 'wood', 'tile', 'wool', 'eps', 'steel', 'aluminium', 'water', 'insulator']], ['Other', ['furniture', 'heater', 'custom']]];

// Air tightness of doors and windows: effective leakage area per metre of frame (cm2/m), orders of magnitude of the
// ASHRAE leakage tables. A measured gap can be given instead.
export const LEAKS = { none: { name: 'Airtight', a: 0 }, good: { name: 'Good seals', a: 0.3 }, average: { name: 'Average seals', a: 0.8 }, poor: { name: 'Worn seals', a: 2.5 }, bad: { name: 'Very leaky', a: 6 }, gap: { name: 'Measured gap', a: 0 } };
// Effective leakage area in m2. A sharp-edged gap passes about 60 % of its geometric area.
export function leakArea(l, w, h) { if (!l || !l.mode || l.mode === 'none') return 0; const len = l.where === 'bottom' || l.where === 'top' ? w : 2 * (w + h); return l.mode === 'gap' ? 0.6 * Math.max(0, +l.gap || 0) * len : (LEAKS[l.mode] || LEAKS.none).a * 1e-4 * len; }

// One-click envelope quality
export const QUALITY = {
  high: { name: 'High performance', wall: 'goodwall', window: 'glass3', door: 'door', slab: 'slab', roof: 'roof', leak: 'good', crack: 0.1 },
  standard: { name: 'Standard insulation', wall: 'framewall', window: 'glass2', door: 'door', slab: 'slab', roof: 'roof', leak: 'average', crack: 0.4 },
  old: { name: 'Old house', wall: 'poorwall', window: 'glass1', door: 'dooroldw', slab: 'slabold', roof: 'roofpoor', leak: 'poor', crack: 1.2 },
  bad: { name: 'No insulation, draughty', wall: 'studold', window: 'glass1m', door: 'dooroldw', slab: 'slabold', roof: 'roofold', leak: 'bad', crack: 3 }
};

// Cracks spread over the outside walls and the top ceiling: effective leakage area per m2 of surface (cm2/m2)
export const CRACKS = { 0: 'None', 0.1: 'Very tight (0.1 cm²/m²)', 0.4: 'Recent house (0.4 cm²/m²)', 1.2: 'Old house (1.2 cm²/m²)', 3: 'Very draughty (3 cm²/m²)' };
