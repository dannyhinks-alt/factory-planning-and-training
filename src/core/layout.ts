/**
 * Layout physics: clash detection against the fixed Zone A and heat-treat
 * monument, inter-cell travel, the cell ↔ plant coordinate mirror, and floor
 * area consumed versus the chosen bay.
 */
import {
  BUFFER_AREA,
  FLOOR_RULES,
  FOOTPRINTS,
  HEAT_TREAT_EXCLUSION_RECT,
  HEAT_TREAT_INTERNAL_TRAVEL_M,
  HEAT_TREAT_IN_DOCK,
  HEAT_TREAT_MONUMENT_RECT,
  HEAT_TREAT_OUT_DOCK,
  PRODUCT_FAMILIES,
  ZONES,
  ZONE_A_OUT_DOCK,
  ZONE_A_RECT,
} from './data';
import {
  BUFFER_IDS,
  CELL_IDS,
  MAX_INTER_CELL_TRAVEL_M,
  PRODUCT_FAMILY_IDS,
  type CellId,
  type CellLayout,
  type FootprintTier,
  type LayoutPlan,
  type PlantLevers,
  type Point,
  type ProductFamilyId,
  type Rect,
  type ZoneId,
} from './schema';
import { round, sum } from './util';

/** Two rectangles overlap if they share any interior area (touching edges is allowed). */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Rectilinear (aisle) travel distance between two points. */
export function manhattan(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Cell drill-down point → plant coordinates. */
export function cellToPlant(cell: CellLayout, p: Point): Point {
  return { x: cell.x + p.x, y: cell.y + p.y };
}

/** Plant coordinates → cell drill-down point (mirror of cellToPlant). */
export function plantToCell(cell: CellLayout, p: Point): Point {
  return { x: p.x - cell.x, y: p.y - cell.y };
}

/** Travel inside a cell: in-dock → each station in order → out-dock. */
export function intraCellTravel(cell: CellLayout): number {
  const pts = [cell.inDock, ...cell.stations, cell.outDock];
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += manhattan(pts[i - 1] as Point, pts[i] as Point);
  return d;
}

/** Entry and exit docks (plant coordinates) and internal travel for a zone. */
export function zoneDocks(layout: LayoutPlan, zone: ZoneId): { in: Point; out: Point; internal: number } {
  if (zone === 'A') return { in: ZONE_A_OUT_DOCK, out: ZONE_A_OUT_DOCK, internal: 0 };
  if (zone === 'C') return { in: HEAT_TREAT_IN_DOCK, out: HEAT_TREAT_OUT_DOCK, internal: HEAT_TREAT_INTERNAL_TRAVEL_M };
  const cell = layout.cells[ZONES[zone].cell as CellId];
  return { in: cellToPlant(cell, cell.inDock), out: cellToPlant(cell, cell.outDock), internal: intraCellTravel(cell) };
}

export interface LayoutLeg {
  from: ZoneId;
  to: ZoneId;
  distanceM: number;
}

export interface LayoutAnalysis {
  valid: boolean;
  errors: string[];
  clashes: string[];
  legs: LayoutLeg[];
  maxLegM: number;
  travelOk: boolean;
  perFamilyM: Record<ProductFamilyId, number>;
  perFamilyInterCellM: Record<ProductFamilyId, number>;
}

const FIXED_AREAS: { name: string; rect: Rect }[] = [
  { name: 'Zone A goods-in', rect: ZONE_A_RECT },
  { name: 'the heat-treat monument', rect: HEAT_TREAT_MONUMENT_RECT },
  { name: 'the heat-treat high-temperature exclusion zone', rect: HEAT_TREAT_EXCLUSION_RECT },
];

/** Bounds and dock checks for one cell on the chosen bay. */
function cellBoundaryErrors(id: CellId, c: CellLayout, footprint: FootprintTier): string[] {
  const fp = FOOTPRINTS[footprint];
  const errors: string[] = [];
  if (c.x < 0 || c.y < 0 || c.x + c.w > fp.widthM || c.y + c.h > fp.depthM) errors.push(`${id} lies outside the ${fp.label} floorplan.`);
  const outside = [c.inDock, c.outDock, ...c.stations].some((p) => p.x < 0 || p.y < 0 || p.x > c.w || p.y > c.h);
  if (outside) errors.push(`${id} has a dock or station outside its own cell boundary.`);
  return errors;
}

/** Every clash between a cell and a fixed area or another cell. */
export function layoutClashes(layout: LayoutPlan): string[] {
  const clashes: string[] = [];
  CELL_IDS.forEach((id, i) => {
    const c = layout.cells[id];
    for (const f of FIXED_AREAS) if (rectsOverlap(c, f.rect)) clashes.push(`${id} clashes with ${f.name}.`);
    for (const other of CELL_IDS.slice(i + 1)) {
      if (rectsOverlap(c, layout.cells[other])) clashes.push(`${id} clashes with ${other}.`);
    }
  });
  return clashes;
}

/** Route travel for each family: inter-cell legs plus travel inside each zone. */
export function routeTravel(layout: LayoutPlan): { legs: LayoutLeg[]; perFamilyM: Record<ProductFamilyId, number>; perFamilyInterCellM: Record<ProductFamilyId, number> } {
  const legs = new Map<string, LayoutLeg>();
  const perFamilyM = {} as Record<ProductFamilyId, number>;
  const perFamilyInterCellM = {} as Record<ProductFamilyId, number>;
  for (const f of PRODUCT_FAMILY_IDS) {
    const route = PRODUCT_FAMILIES[f].route;
    let inter = 0;
    let intra = 0;
    route.forEach((z, i) => {
      intra += zoneDocks(layout, z).internal;
      if (i === 0) return;
      const prev = route[i - 1] as ZoneId;
      const d = manhattan(zoneDocks(layout, prev).out, zoneDocks(layout, z).in);
      inter += d;
      legs.set(`${prev}-${z}`, { from: prev, to: z, distanceM: d });
    });
    perFamilyM[f] = inter + intra;
    perFamilyInterCellM[f] = inter;
  }
  return { legs: [...legs.values()], perFamilyM, perFamilyInterCellM };
}

/** G3 layout rules: inside the bay, no clashes, no inter-cell move over 26 m. */
export function analyseLayout(layout: LayoutPlan, footprint: FootprintTier): LayoutAnalysis {
  const errors = CELL_IDS.flatMap((id) => cellBoundaryErrors(id, layout.cells[id], footprint));
  const clashes = layoutClashes(layout);
  const travel = routeTravel(layout);
  const maxLegM = Math.max(...travel.legs.map((l) => l.distanceM));
  const travelOk = maxLegM <= MAX_INTER_CELL_TRAVEL_M;
  if (!travelOk) errors.push(`Longest inter-cell move is ${round(maxLegM, 1)} m (limit ${MAX_INTER_CELL_TRAVEL_M} m).`);
  errors.push(...clashes);
  return { valid: errors.length === 0, errors, clashes, maxLegM, travelOk, ...travel };
}

export interface FloorAreaBreakdown {
  bayAreaM2: number;
  usableAreaM2: number;
  fixedZonesM2: number;
  cellsM2: number;
  buffersM2: number;
  aislesM2: number;
  servicesM2: number;
  consumedM2: number;
}

/** Buffer racking: 1.5 m² base + 0.6 m² per unit; Push adds 8 units of floor overflow per buffer. */
export function bufferAreaM2(levers: Pick<PlantLevers, 'buffers' | 'pullMode'>): number {
  let area = 0;
  for (const b of BUFFER_IDS) {
    const units = levers.buffers[b] + (levers.pullMode === 'Push' ? BUFFER_AREA.pushOverflowUnits : 0);
    if (units > 0) area += BUFFER_AREA.baseM2 + BUFFER_AREA.perUnitM2 * units;
  }
  return area;
}

/** Floor consumed = fixed zones + cells + buffers + 35% aisles + services. */
export function floorArea(levers: PlantLevers): FloorAreaBreakdown {
  const fp = FOOTPRINTS[levers.footprint];
  const fixedZonesM2 = ZONE_A_RECT.w * ZONE_A_RECT.h + HEAT_TREAT_EXCLUSION_RECT.w * HEAT_TREAT_EXCLUSION_RECT.h;
  const cellsM2 = sum(CELL_IDS.map((c) => levers.layout.cells[c].w * levers.layout.cells[c].h));
  const buffersM2 = bufferAreaM2(levers);
  const aislesM2 = FLOOR_RULES.aisleFactor * (cellsM2 + buffersM2);
  return {
    bayAreaM2: fp.areaM2,
    usableAreaM2: fp.areaM2 * FLOOR_RULES.usableFraction,
    fixedZonesM2,
    cellsM2,
    buffersM2,
    aislesM2,
    servicesM2: FLOOR_RULES.servicesAreaM2,
    consumedM2: fixedZonesM2 + cellsM2 + buffersM2 + aislesM2 + FLOOR_RULES.servicesAreaM2,
  };
}
