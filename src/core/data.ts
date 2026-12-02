/**
 * Plant reference data: product families, process routes, zones, the
 * floorplan and footprint growth tiers. Units: minutes, metres, £.
 */
import type {
  BufferSizes,
  CellId,
  FootprintTier,
  LayoutPlan,
  PQClass,
  Point,
  ProductFamilyId,
  Rect,
  StationId,
  ZoneId,
} from './schema';

/* ---------------------------- Product families ---------------------------- */

/** Heat-treat recipe groups — loads can only mix within a group unless an interlocked mixed recipe is validated. */
export type HeatTreatRecipe = 'R1_300M_Steel' | 'R2_Aluminium' | 'R3_Legacy';

export interface ProductFamilyDef {
  id: ProductFamilyId;
  name: string;
  pqClass: PQClass;
  /** Zones visited in order (A = goods-in, F = proof-test & despatch). */
  route: ZoneId[];
  /** Machine / process time per unit at each station (minutes). 0 = not on route. */
  unitTimeMin: Record<StationId, number>;
  /** Cell 3 assembly work content (minutes per unit, before allowances). */
  assemblyWorkContentMin: number;
  sellingPriceGBP: number;
  materialCostGBP: number;
  heatTreatRecipe: HeatTreatRecipe;
}

export const PRODUCT_FAMILIES: Record<ProductFamilyId, ProductFamilyDef> = {
  F1: {
    id: 'F1',
    name: 'Primary Flight Control Actuators',
    pqClass: 'Runner',
    route: ['A', 'B', 'C', 'D', 'E', 'F'],
    unitTimeMin: { Cell1: 23, ZoneC: 19, Cell2: 37, Cell3: 0, Cell4: 18 },
    assemblyWorkContentMin: 75,
    sellingPriceGBP: 4_800,
    materialCostGBP: 900,
    heatTreatRecipe: 'R1_300M_Steel',
  },
  F2: {
    id: 'F2',
    name: 'Landing Gear & Door Actuators',
    pqClass: 'Repeater',
    route: ['A', 'B', 'C', 'D', 'E', 'F'],
    unitTimeMin: { Cell1: 26, ZoneC: 22, Cell2: 33, Cell3: 0, Cell4: 21 },
    assemblyWorkContentMin: 86,
    sellingPriceGBP: 5_600,
    materialCostGBP: 1_100,
    heatTreatRecipe: 'R1_300M_Steel',
  },
  F3: {
    id: 'F3',
    name: 'Hydraulic Valve Manifolds',
    pqClass: 'Repeater',
    route: ['A', 'B', 'C', 'D', 'E', 'F'],
    unitTimeMin: { Cell1: 29, ZoneC: 16, Cell2: 34, Cell3: 0, Cell4: 23 },
    assemblyWorkContentMin: 57,
    sellingPriceGBP: 3_900,
    materialCostGBP: 700,
    heatTreatRecipe: 'R2_Aluminium',
  },
  F4: {
    id: 'F4',
    name: 'Legacy AOG / MRO Spares',
    pqClass: 'Stranger',
    route: ['A', 'B', 'C', 'E', 'F'],
    unitTimeMin: { Cell1: 44, ZoneC: 26, Cell2: 0, Cell3: 0, Cell4: 26 },
    assemblyWorkContentMin: 65,
    sellingPriceGBP: 7_200,
    materialCostGBP: 1_300,
    heatTreatRecipe: 'R3_Legacy',
  },
};

/** Normal changeover (set-up) per transfer batch at each station (minutes). */
export const STATION_SETUP_MIN: Record<StationId, number> = { Cell1: 45, ZoneC: 0, Cell2: 36, Cell3: 15, Cell4: 20 };

/** Cell 3 clean-room assembly work elements (reference product, minutes). */
export const ASSEMBLY_ELEMENTS: { id: string; name: string; minutes: number }[] = [
  { id: 'E1', name: 'Kit, part wash & clean-room transfer', minutes: 6 },
  { id: 'E2', name: 'Bore inspection & cleanliness check', minutes: 5 },
  { id: 'E3', name: 'Seal & bearing installation', minutes: 9 },
  { id: 'E4', name: 'Piston / spool insertion', minutes: 8 },
  { id: 'E5', name: 'Gland & end-cap torque', minutes: 7 },
  { id: 'E6', name: 'Valve / manifold sub-assembly fit', minutes: 10 },
  { id: 'E7', name: 'Lockwire & witness marking', minutes: 5 },
  { id: 'E8', name: 'Functional pre-check & build record', minutes: 8 },
];
export const ASSEMBLY_REFERENCE_MIN = ASSEMBLY_ELEMENTS.reduce((s, e) => s + e.minutes, 0);

/* ---------------------------- Zones ---------------------------- */

export interface ZoneDef {
  id: ZoneId;
  name: string;
  cell: CellId | null;
  station: StationId | null;
  fixed: boolean;
}

export const ZONES: Record<ZoneId, ZoneDef> = {
  A: { id: 'A', name: 'Goods-In & Buffer B1', cell: null, station: null, fixed: true },
  B: { id: 'B', name: 'Cell 1 — CNC / 5-Axis Machining', cell: 'Cell1', station: 'Cell1', fixed: false },
  C: { id: 'C', name: 'Heat Treat, Shot Peen & NDT Monument', cell: null, station: 'ZoneC', fixed: true },
  D: { id: 'D', name: 'Cell 2 — Precision Grind / Hone', cell: 'Cell2', station: 'Cell2', fixed: false },
  E: { id: 'E', name: 'Cell 3 — Clean-Room Assembly U-Cell', cell: 'Cell3', station: 'Cell3', fixed: false },
  F: { id: 'F', name: 'Cell 4 — Hydraulic Proof-Test & Despatch', cell: 'Cell4', station: 'Cell4', fixed: false },
};

export const CELL_ZONE: Record<CellId, ZoneId> = { Cell1: 'B', Cell2: 'D', Cell3: 'E', Cell4: 'F' };
export const CELL_STATION: Record<CellId, StationId> = { Cell1: 'Cell1', Cell2: 'Cell2', Cell3: 'Cell3', Cell4: 'Cell4' };

export const STATION_LABELS: Record<StationId, string> = {
  Cell1: 'Cell 1 CNC',
  ZoneC: 'Heat Treat / NDT',
  Cell2: 'Cell 2 Grind/Hone',
  Cell3: 'Cell 3 Assembly',
  Cell4: 'Cell 4 Proof-Test',
};

/* ---------------------------- Floorplan ---------------------------- */

/** Goods-in (Zone A) — fixed at the west loading dock. */
export const ZONE_A_RECT: Rect = { x: 0, y: 0, w: 8, h: 8 };
export const ZONE_A_OUT_DOCK: Point = { x: 8, y: 4 };

/** Heat-treat monument (Zone C) — fixed heavy slab on the north wall. */
export const HEAT_TREAT_MONUMENT_RECT: Rect = { x: 18, y: 21, w: 10, h: 9 };
/** High-temperature exclusion zone (2 m keep-out around the monument). */
export const HEAT_TREAT_EXCLUSION_RECT: Rect = { x: 16, y: 19, w: 14, h: 11 };
export const HEAT_TREAT_IN_DOCK: Point = { x: 20, y: 21 };
export const HEAT_TREAT_OUT_DOCK: Point = { x: 26, y: 21 };
/** Travel inside furnace, peen booth and NDT (metres per unit). */
export const HEAT_TREAT_INTERNAL_TRAVEL_M = 12;

export interface FootprintDef {
  tier: FootprintTier;
  label: string;
  widthM: number;
  depthM: number;
  areaM2: number;
  costGBP: number;
  weeks: number;
}

export const FOOTPRINTS: Record<FootprintTier, FootprintDef> = {
  Standard: { tier: 'Standard', label: 'Standard 45m×30m', widthM: 45, depthM: 30, areaM2: 1350, costGBP: 0, weeks: 0 },
  Annex: { tier: 'Annex', label: 'Annex 52m×35m', widthM: 52, depthM: 35, areaM2: 1820, costGBP: 65_000, weeks: 2 },
  ExpandedBay: {
    tier: 'ExpandedBay',
    label: 'Expanded Bay 60m×40m',
    widthM: 60,
    depthM: 40,
    areaM2: 2400,
    costGBP: 130_000,
    weeks: 4,
  },
};

export const FLOOR_RULES = {
  /** Fraction of the bay usable for production (fire routes, columns excluded). */
  usableFraction: 0.85,
  /** Offices, welfare, QA lab, compressor house (m²). */
  servicesAreaM2: 140,
  /** Aisle allowance as a fraction of cell + buffer area. */
  aisleFactor: 0.35,
  /** Extra machine module footprint as a fraction of its cell. */
  moduleAreaFactor: 0.75,
  /** Utilisation ceiling before another module is planned (through-life). */
  moduleTriggerUtilisation: 0.9,
} as const;

export const DEFAULT_LAYOUT: LayoutPlan = {
  cells: {
    Cell1: {
      x: 2,
      y: 11,
      w: 12,
      h: 8,
      inDock: { x: 2, y: 0 },
      outDock: { x: 12, y: 4 },
      stations: [
        { x: 3, y: 4 },
        { x: 6, y: 4 },
        { x: 9, y: 4 },
      ],
    },
    Cell2: {
      x: 31,
      y: 20,
      w: 10,
      h: 7,
      inDock: { x: 0, y: 3.5 },
      outDock: { x: 5, y: 0 },
      stations: [
        { x: 3, y: 3.5 },
        { x: 7, y: 3.5 },
      ],
    },
    Cell3: {
      x: 31,
      y: 9,
      w: 9,
      h: 8,
      inDock: { x: 5, y: 8 },
      outDock: { x: 5, y: 0 },
      stations: [
        { x: 2, y: 6 },
        { x: 2, y: 2 },
        { x: 7, y: 2 },
        { x: 7, y: 6 },
      ],
    },
    Cell4: {
      x: 33,
      y: 1,
      w: 10,
      h: 7,
      inDock: { x: 3, y: 7 },
      outDock: { x: 10, y: 3.5 },
      stations: [
        { x: 3, y: 4 },
        { x: 7, y: 4 },
      ],
    },
  },
};

/** Buffer racking footprint: base + per-unit (m²). Push adds floor overflow. */
export const BUFFER_AREA = { baseM2: 1.5, perUnitM2: 0.6, pushOverflowUnits: 8 } as const;

/** Which link each inter-cell buffer protects. B1 protects goods-in supply. */
export const BUFFER_LINKS: Record<'B2' | 'B3' | 'B4', { from: StationId; to: StationId }> = {
  B2: { from: 'Cell1', to: 'ZoneC' },
  B3: { from: 'ZoneC', to: 'Cell2' },
  B4: { from: 'Cell3', to: 'Cell4' },
};

export const DEFAULT_BUFFERS: BufferSizes = { B1: 8, B2: 8, B3: 8, B4: 8 };
