/**
 * Reference data for the Factory Planning and Training model (v4).
 *
 * All figures are training values chosen to give realistic trade-offs for an
 * aerospace hydraulics machining and assembly plant. Units: minutes, metres,
 * pounds sterling (£), weeks.
 */
import type {
  AutomationTier,
  BufferSizes,
  CellId,
  DesignConcession,
  FailureMode,
  FootprintTier,
  LayoutPlan,
  MachineProvenance,
  MajorPackage,
  PQClass,
  PfmeaControl,
  PlantLevers,
  ProductFamilyId,
  PullMode,
  Rect,
  ScenarioId,
  ShiftPattern,
  StationId,
  TraceabilityLevel,
  ZoneId,
  Point,
} from './schema';

/* ------------------------------------------------------------------ */
/* Product families & process routes                                    */
/* ------------------------------------------------------------------ */

export interface ProductFamilyDef {
  id: ProductFamilyId;
  name: string;
  pqClass: PQClass;
  /** Zones visited in order (A = goods-in, F = proof-test & despatch). */
  route: ZoneId[];
  /** Machine/process time per unit at each station (minutes). 0 = not on route. */
  unitTimeMin: Record<StationId, number>;
  /** Assembly work content in Cell 3 (minutes per unit, before allowances). */
  assemblyWorkContentMin: number;
  sellingPriceGBP: number;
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
  },
  F2: {
    id: 'F2',
    name: 'Landing Gear & Door Actuators',
    pqClass: 'Repeater',
    route: ['A', 'B', 'C', 'D', 'E', 'F'],
    unitTimeMin: { Cell1: 26, ZoneC: 22, Cell2: 33, Cell3: 0, Cell4: 21 },
    assemblyWorkContentMin: 86,
    sellingPriceGBP: 5_600,
  },
  F3: {
    id: 'F3',
    name: 'Hydraulic Valve Manifolds',
    pqClass: 'Repeater',
    route: ['A', 'B', 'C', 'D', 'E', 'F'],
    unitTimeMin: { Cell1: 29, ZoneC: 16, Cell2: 34, Cell3: 0, Cell4: 23 },
    assemblyWorkContentMin: 57,
    sellingPriceGBP: 3_900,
  },
  F4: {
    id: 'F4',
    name: 'Legacy AOG / MRO Spares',
    pqClass: 'Stranger',
    route: ['A', 'B', 'C', 'E', 'F'],
    unitTimeMin: { Cell1: 44, ZoneC: 26, Cell2: 0, Cell3: 0, Cell4: 26 },
    assemblyWorkContentMin: 65,
    sellingPriceGBP: 7_200,
  },
};

/** Changeover (set-up) time per transfer batch at each station (minutes). */
export const STATION_SETUP_MIN: Record<StationId, number> = {
  Cell1: 45,
  ZoneC: 0,
  Cell2: 36,
  Cell3: 15,
  Cell4: 20,
};

/** Cell 3 clean-room assembly work elements (weighted reference product, minutes). */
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

/* ------------------------------------------------------------------ */
/* Zones, cells and the floorplan                                       */
/* ------------------------------------------------------------------ */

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
  C: {
    id: 'C',
    name: 'Heat Treat, Shot Peen & NDT Monument (fixed heavy slab)',
    cell: null,
    station: 'ZoneC',
    fixed: true,
  },
  D: { id: 'D', name: 'Cell 2 — Precision Grind / Hone', cell: 'Cell2', station: 'Cell2', fixed: false },
  E: { id: 'E', name: 'Cell 3 — Clean-Room Assembly U-Cell', cell: 'Cell3', station: 'Cell3', fixed: false },
  F: { id: 'F', name: 'Cell 4 — Hydraulic Proof-Test & Despatch', cell: 'Cell4', station: 'Cell4', fixed: false },
};

export const CELL_ZONE: Record<CellId, ZoneId> = { Cell1: 'B', Cell2: 'D', Cell3: 'E', Cell4: 'F' };

/** Goods-in (Zone A) — fixed at the west loading dock. Includes B1 racking footprint. */
export const ZONE_A_RECT: Rect = { x: 0, y: 0, w: 8, h: 8 };
export const ZONE_A_OUT_DOCK: Point = { x: 8, y: 4 };

/** Zone C monument — fixed heavy slab against the north wall of the original 45×30 bay. */
export const ZONE_C_RECT: Rect = { x: 18, y: 21, w: 10, h: 9 };
/** High-temperature exclusion zone (2 m keep-out around the monument). */
export const ZONE_C_EXCLUSION: Rect = { x: 16, y: 19, w: 14, h: 11 };
export const ZONE_C_IN_DOCK: Point = { x: 20, y: 21 };
export const ZONE_C_OUT_DOCK: Point = { x: 26, y: 21 };
/** Internal travel through furnace, peen booth and NDT (metres per unit). */
export const ZONE_C_INTERNAL_TRAVEL_M = 12;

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

/** Fraction of the bay usable for production (fire routes, walls, columns excluded). */
export const USABLE_FLOOR_FRACTION = 0.85;
/** Offices, welfare, QA lab, compressor house (m²). */
export const SERVICES_AREA_M2 = 140;
/** Aisle allowance as a fraction of cell + buffer area. */
export const AISLE_FACTOR = 0.35;
/** Floor area of an additional machine module, as a fraction of the cell footprint. */
export const MODULE_AREA_FACTOR = 0.75;
/** Utilisation ceiling before another module is required in through-life planning. */
export const MODULE_TRIGGER_UTILISATION = 0.9;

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

/** Buffer racking footprint: base + per-unit (m²). */
export const BUFFER_AREA = { baseM2: 1.5, perUnitM2: 0.6, pushOverflowUnits: 8 } as const;

/** Inter-station buffer that protects each DES link. B1 protects goods-in supply. */
export const BUFFER_LINKS: Record<'B2' | 'B3' | 'B4', { from: StationId; to: StationId }> = {
  B2: { from: 'Cell1', to: 'ZoneC' },
  B3: { from: 'ZoneC', to: 'Cell2' },
  B4: { from: 'Cell3', to: 'Cell4' },
};

/* ------------------------------------------------------------------ */
/* Lever tables                                                         */
/* ------------------------------------------------------------------ */

export interface ShiftDef {
  label: string;
  hoursPerWeek: number;
  workDaysPerWeek: number;
  nightShare: number;
  crews: number;
  labourPremium: number;
}

export const SHIFTS: Record<ShiftPattern, ShiftDef> = {
  TwoShift: { label: '2-Shift (Mon–Fri)', hoursPerWeek: 75, workDaysPerWeek: 5, nightShare: 0, crews: 2, labourPremium: 1.0 },
  TwoShiftWeekendOT: {
    label: '2-Shift + Weekend Overtime',
    hoursPerWeek: 90,
    workDaysPerWeek: 6,
    nightShare: 0,
    crews: 2,
    labourPremium: 1.1,
  },
  ThreeShift: {
    label: '3-Shift (Mon–Fri, nights)',
    hoursPerWeek: 112.5,
    workDaysPerWeek: 5,
    nightShare: 1 / 3,
    crews: 3,
    labourPremium: 1.15,
  },
  FourCrew247: {
    label: '4-Crew 24/7 Continental',
    hoursPerWeek: 156,
    workDaysPerWeek: 7,
    nightShare: 0.42,
    crews: 4,
    labourPremium: 1.22,
  },
};

export interface ProvenanceDef {
  label: string;
  capexMultiplier: number;
  leadTimeWeeks: number;
  /** Lead-time uncertainty (lognormal sigma) for the schedule Monte Carlo. */
  leadTimeSigma: number;
  baseAvailability: number;
  cycleFactor: number;
  mttrMin: number;
  /** Early-life (ramp-up) failure tendency, scales commissioning ramp loss. */
  rampRisk: number;
}

export const PROVENANCES: Record<MachineProvenance, ProvenanceDef> = {
  UKR: {
    label: 'UK Remanufactured (rebuilt)',
    capexMultiplier: 0.72,
    leadTimeWeeks: 10,
    leadTimeSigma: 0.25,
    baseAvailability: 0.82,
    cycleFactor: 1.08,
    mttrMin: 150,
    rampRisk: 1.4,
  },
  FRS: {
    label: 'France — standard OEM',
    capexMultiplier: 0.92,
    leadTimeWeeks: 12,
    leadTimeSigma: 0.15,
    baseAvailability: 0.87,
    cycleFactor: 1.0,
    mttrMin: 90,
    rampRisk: 1.0,
  },
  JPN: {
    label: 'Japan — premium OEM',
    capexMultiplier: 1.12,
    leadTimeWeeks: 16,
    leadTimeSigma: 0.1,
    baseAvailability: 0.93,
    cycleFactor: 0.92,
    mttrMin: 60,
    rampRisk: 0.7,
  },
  GER: {
    label: 'Germany — premium OEM',
    capexMultiplier: 1.22,
    leadTimeWeeks: 14,
    leadTimeSigma: 0.1,
    baseAvailability: 0.94,
    cycleFactor: 0.9,
    mttrMin: 70,
    rampRisk: 0.75,
  },
};

export interface AutomationDef {
  label: string;
  capexMultiplier: number;
  extraLeadWeeks: number;
  availabilityFactor: number;
  performanceFactor: number;
  cycleFactor: number;
  assemblyFactor: number;
  labourFactor: number;
  nightMitigation: number;
  qualityBonus: number;
}

export const AUTOMATION: Record<AutomationTier, AutomationDef> = {
  Manual: {
    label: 'Manual load / unload',
    capexMultiplier: 1.0,
    extraLeadWeeks: 0,
    availabilityFactor: 1.0,
    performanceFactor: 1.0,
    cycleFactor: 1.0,
    assemblyFactor: 1.0,
    labourFactor: 1.0,
    nightMitigation: 0,
    qualityBonus: 0,
  },
  Assisted: {
    label: 'Assisted (pallet changers, presetting)',
    capexMultiplier: 1.1,
    extraLeadWeeks: 1,
    availabilityFactor: 1.0,
    performanceFactor: 1.03,
    cycleFactor: 0.96,
    assemblyFactor: 0.97,
    labourFactor: 0.85,
    nightMitigation: 0.1,
    qualityBonus: 0.002,
  },
  Cobot: {
    label: 'Cobot tending & assist',
    capexMultiplier: 1.25,
    extraLeadWeeks: 2,
    availabilityFactor: 0.99,
    performanceFactor: 1.05,
    cycleFactor: 0.93,
    assemblyFactor: 0.9,
    labourFactor: 0.65,
    nightMitigation: 0.2,
    qualityBonus: 0.004,
  },
  LightsOut: {
    label: 'Lights-out FMS',
    capexMultiplier: 1.5,
    extraLeadWeeks: 4,
    availabilityFactor: 0.97,
    performanceFactor: 1.08,
    cycleFactor: 0.9,
    assemblyFactor: 0.88,
    labourFactor: 0.4,
    nightMitigation: 0.35,
    qualityBonus: 0.006,
  },
};

export interface PullDef {
  label: string;
  otifFactor: number;
  /** Additional OTIF loss per unit of stranger share of demand. */
  strangerPenalty: number;
  queueFactor: number;
  bufferFill: number;
}

export const PULL: Record<PullMode, PullDef> = {
  Push: { label: 'Push (MRP schedule)', otifFactor: 0.92, strangerPenalty: 0, queueFactor: 1.0, bufferFill: 1.0 },
  TwoBinKanban: {
    label: 'Two-Bin Kanban',
    otifFactor: 0.985,
    strangerPenalty: 0.35,
    queueFactor: 0.75,
    bufferFill: 0.5,
  },
  CONWIP: { label: 'CONWIP', otifFactor: 0.985, strangerPenalty: 0.1, queueFactor: 0.7, bufferFill: 0.45 },
  EKanban: { label: 'E-Kanban', otifFactor: 0.995, strangerPenalty: 0.1, queueFactor: 0.65, bufferFill: 0.4 },
};

export const PACKAGE_COSTS: Record<MajorPackage, { costGBP: number; implementWeeks: number; label: string }> = {
  SMED: { costGBP: 18_000, implementWeeks: 1, label: 'SMED changeover reduction' },
  MES: { costGBP: 55_000, implementWeeks: 2, label: 'MES (shop-floor execution)' },
  PokaYoke: { costGBP: 22_000, implementWeeks: 0, label: 'Poka-Yoke error-proofing' },
  FATExpediting: { costGBP: 15_000, implementWeeks: 0, label: 'FAT expediting at supplier' },
};

/** SMED set-up reduction factor. */
export const SMED_SETUP_FACTOR = 0.4;

export const TRACEABILITY_COSTS: Record<TraceabilityLevel, number> = {
  PaperTraveller: 0,
  BarcodeScan: 12_000,
  MESSerialised: 6_000,
};

/** Base machine & cell capex before provenance / automation multipliers (£). */
export const CELL_BASE_CAPEX: Record<CellId, number> = {
  Cell1: 420_000,
  Cell2: 260_000,
  Cell3: 140_000,
  Cell4: 120_000,
};

export const UNIT_COSTS = {
  bufferRackPerUnitGBP: 600,
  crossTrainingPerPctGBP: 350,
  tpmPerPctGBP: 1_500,
  fiveSPerPctGBP: 250,
  ergonomicAssistsGBP: 12_000,
  localFixturesGBP: 9_000,
  commissioningFloatPerWeekGBP: 4_000,
  labourRatePerHourGBP: 24,
  depreciationWeeks: 7 * 48,
} as const;

/** Heads per shift at each station, before automation labour factor (Cell 3 uses the operator lever). */
export const BASE_HEADS_PER_SHIFT = { Cell1: 2, ZoneC: 2, Cell2: 2, Cell4: 1, materialHandling: 1 } as const;

/** Zone C monument — existing plant; not affected by provenance or automation. */
export const MONUMENT = { availability: 0.88, performance: 0.95, mttrMin: 120 } as const;

/** Cell 3 assembly tooling availability and fatigue model. */
export const ASSEMBLY = {
  toolingAvailability: 0.97,
  truePfdNeed: 0.11,
  truePfdNeedWithAssists: 0.09,
  fatigueRftLossPerPoint: 0.006,
  localFixtureFactor: 0.92,
  ergonomicFactor: 0.97,
} as const;

/* ------------------------------------------------------------------ */
/* PFMEA library                                                        */
/* ------------------------------------------------------------------ */

export const PFMEA_LIBRARY: FailureMode[] = [
  {
    id: 'FM-01',
    station: 'Cell1',
    processStep: '5-axis bore & port machining',
    mode: 'Bore position out of tolerance (datum error)',
    effect: 'Actuator binding / leak path',
    severity: 8,
    occurrence: 5,
    detection: 5,
  },
  {
    id: 'FM-02',
    station: 'ZoneC',
    processStep: 'Vacuum heat treatment',
    mode: 'Hardness below specification',
    effect: 'Premature wear of piston rod',
    severity: 9,
    occurrence: 4,
    detection: 6,
  },
  {
    id: 'FM-03',
    station: 'ZoneC',
    processStep: 'Magnetic particle / penetrant NDT',
    mode: 'Crack indication missed',
    effect: 'In-service fatigue failure',
    severity: 10,
    occurrence: 3,
    detection: 7,
  },
  {
    id: 'FM-04',
    station: 'Cell2',
    processStep: 'Cylindrical grind of piston rod',
    mode: 'Grinding burn',
    effect: 'Reduced fatigue life',
    severity: 9,
    occurrence: 5,
    detection: 6,
  },
  {
    id: 'FM-05',
    station: 'Cell2',
    processStep: 'Bore honing',
    mode: 'Surface finish out of specification',
    effect: 'Seal wear / internal leakage',
    severity: 7,
    occurrence: 5,
    detection: 4,
  },
  {
    id: 'FM-06',
    station: 'Cell3',
    processStep: 'Clean-room assembly',
    mode: 'FOD / particulate contamination',
    effect: 'Valve sticking, hydraulic system contamination',
    severity: 9,
    occurrence: 5,
    detection: 7,
  },
  {
    id: 'FM-07',
    station: 'Cell3',
    processStep: 'Seal installation',
    mode: 'Seal pinched or mis-assembled',
    effect: 'External leak on proof test or in service',
    severity: 8,
    occurrence: 6,
    detection: 5,
  },
  {
    id: 'FM-08',
    station: 'Cell4',
    processStep: 'Hydraulic proof & leak test',
    mode: 'Leak not detected (gauge drift)',
    effect: 'Leaking unit shipped to customer',
    severity: 10,
    occurrence: 3,
    detection: 6,
  },
  {
    id: 'FM-09',
    station: 'Cell4',
    processStep: 'Despatch & certification',
    mode: 'Wrong part / label / C of C',
    effect: 'Customer receiving reject, OTIF miss',
    severity: 6,
    occurrence: 4,
    detection: 5,
  },
];

export const PFMEA_CONTROLS: PfmeaControl[] = [
  { id: 'PC-01', name: 'In-process probing & datum check', targets: ['FM-01'], reduceO: 2, reduceD: 2, costGBP: 18_000, weeks: 1 },
  { id: 'PC-02', name: 'Furnace SPC, TUS/SAT to AMS2750', targets: ['FM-02'], reduceO: 2, reduceD: 2, costGBP: 14_000, weeks: 1 },
  { id: 'PC-03', name: 'Automated eddy-current NDT', targets: ['FM-03'], reduceO: 0, reduceD: 4, costGBP: 35_000, weeks: 2 },
  { id: 'PC-04', name: 'Nital etch / Barkhausen burn check + coolant control', targets: ['FM-04'], reduceO: 2, reduceD: 3, costGBP: 16_000, weeks: 1 },
  { id: 'PC-05', name: 'Air gauging on hone', targets: ['FM-05'], reduceO: 1, reduceD: 2, costGBP: 8_000, weeks: 0 },
  { id: 'PC-06', name: 'Particle counting & FOD protocol', targets: ['FM-06'], reduceO: 2, reduceD: 2, costGBP: 12_000, weeks: 0 },
  { id: 'PC-07', name: 'Seal-fit guide fixtures', targets: ['FM-07'], reduceO: 3, reduceD: 2, costGBP: 10_000, weeks: 1 },
  { id: 'PC-08', name: 'Gauge calibration & MSA (Gauge R&R)', targets: ['FM-08', 'FM-05'], reduceO: 0, reduceD: 3, costGBP: 6_000, weeks: 0 },
  {
    id: 'PC-09',
    name: 'Scan-to-ship label & C of C verification',
    targets: ['FM-09'],
    reduceO: 2,
    reduceD: 3,
    costGBP: 5_000,
    weeks: 0,
    requiresTraceability: ['BarcodeScan', 'MESSerialised'],
  },
];

/** Package effects on PFMEA ratings (O and D only). */
export const PACKAGE_PFMEA_EFFECTS: Partial<Record<MajorPackage, { target: string; reduceO: number; reduceD: number }[]>> = {
  PokaYoke: [
    { target: 'FM-07', reduceO: 1, reduceD: 0 },
    { target: 'FM-09', reduceO: 1, reduceD: 0 },
  ],
  MES: [
    { target: 'FM-02', reduceO: 0, reduceD: 1 },
    { target: 'FM-09', reduceO: 0, reduceD: 1 },
  ],
};

export const DESIGN_CONCESSIONS: DesignConcession[] = [
  {
    id: 'DC-04',
    name: 'Increase rod chrome-plate allowance (customer design concession)',
    target: 'FM-04',
    newSeverity: 7,
    costGBP: 20_000,
    weeks: 2,
    charterPenaltyPoints: 6,
  },
  {
    id: 'DC-09',
    name: 'Customer accepts consolidated C of C format',
    target: 'FM-09',
    newSeverity: 4,
    costGBP: 5_000,
    weeks: 1,
    charterPenaltyPoints: 6,
  },
];

/** PFMEA quality physics coefficients. */
export const PFMEA_PHYSICS = { defectRatePerO: 0.001, escapeCoefficient: 0.3 } as const;

/* ------------------------------------------------------------------ */
/* Scenarios A–H                                                         */
/* ------------------------------------------------------------------ */

export interface HiddenRiskDef {
  id: string;
  title: string;
  description: string;
}

export interface ScenarioDef {
  id: ScenarioId;
  name: string;
  brief: string;
  demandPerWeek: Record<ProductFamilyId, number>;
  budgetGBP: number;
  deadlineWeek: number;
  charter: {
    otifTargetPct: number;
    rftTargetPct: number;
    leadTimeTargetDays: number;
    escapePpmMax: number;
    unitCostTargetGBP: number;
  };
  /** Volume multipliers for Years 1–3. */
  growth: [number, number, number];
  /** Floor area demanded by NPI from Year 2 (m²). */
  npiAreaM2: number;
  allowedFootprints: FootprintTier[];
  /** Process time coefficient of variation. */
  variabilityCv: number;
  /** Squared coefficient of variation of customer order inter-arrival times (1 / gamma shape). */
  orderArrivalCv2: number;
  absenteeism: number;
  supplyLateProbability: number;
  /** Extra machine lead-time weeks and lead-time sigma multiplier (supply disruption). */
  machineLeadExtraWeeks: number;
  leadSigmaMultiplier: number;
  hiddenRisk: HiddenRiskDef;
}

const BASE_DEMAND: Record<ProductFamilyId, number> = { F1: 40, F2: 22, F3: 26, F4: 8 };
const BASE_CHARTER = {
  otifTargetPct: 95,
  rftTargetPct: 95.5,
  leadTimeTargetDays: 3,
  escapePpmMax: 3000,
  unitCostTargetGBP: 300,
};

export const SCENARIOS: Record<ScenarioId, ScenarioDef> = {
  A: {
    id: 'A',
    name: 'Baseline Rate Ramp',
    brief: 'Balanced ramp of all four families on a new line. Modest Year 2–3 growth.',
    demandPerWeek: { ...BASE_DEMAND },
    budgetGBP: 1_400_000,
    deadlineWeek: 28,
    charter: { ...BASE_CHARTER },
    growth: [1, 1.12, 1.22],
    npiAreaM2: 0,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.04,
    supplyLateProbability: 0.15,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-A',
      title: 'Spindle bearing supply interruption (Year 2)',
      description: 'Rebuilt machines lose spares support; low-TPM plants suffer long breakdowns.',
    },
  },
  B: {
    id: 'B',
    name: 'Cost-Down Challenge',
    brief: 'Same volumes as A with a reduced capital envelope and a tougher unit-cost target.',
    demandPerWeek: { ...BASE_DEMAND },
    budgetGBP: 1_200_000,
    deadlineWeek: 28,
    charter: { ...BASE_CHARTER, unitCostTargetGBP: 250 },
    growth: [1, 1.08, 1.15],
    npiAreaM2: 0,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.04,
    supplyLateProbability: 0.15,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-B',
      title: 'Energy price spike',
      description: 'Night-heavy shift patterns without automation see conversion cost rise sharply.',
    },
  },
  C: {
    id: 'C',
    name: 'Brownfield Space Squeeze',
    brief:
      'Existing building, neighbouring land limited to a single annex. Strong Year 2 growth and an NPI cell must be housed.',
    demandPerWeek: { F1: 42, F2: 23, F3: 27, F4: 8 },
    budgetGBP: 1_450_000,
    deadlineWeek: 30,
    charter: { ...BASE_CHARTER },
    growth: [1, 1.3, 1.42],
    npiAreaM2: 260,
    allowedFootprints: ['Standard', 'Annex'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.04,
    supplyLateProbability: 0.15,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-C',
      title: 'Customer pulls NPI forward',
      description: 'NPI cell needs space in Year 2 regardless; plants without headroom lose the work.',
    },
  },
  D: {
    id: 'D',
    name: 'AOG Surge & MRO High-Mix',
    brief: 'Aircraft-on-ground spares demand rises; high mix and short lead times dominate.',
    demandPerWeek: { F1: 34, F2: 20, F3: 22, F4: 16 },
    budgetGBP: 1_400_000,
    deadlineWeek: 28,
    charter: { ...BASE_CHARTER, leadTimeTargetDays: 2.5 },
    growth: [1, 1.1, 1.2],
    npiAreaM2: 0,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.4,
    orderArrivalCv2: 1,
    absenteeism: 0.04,
    supplyLateProbability: 0.2,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-D',
      title: 'Fleet-wide AOG campaign',
      description: 'Stranger volume doubles for six weeks; two-bin systems and thin B4 buffers fail first.',
    },
  },
  E: {
    id: 'E',
    name: 'Quality Escape Recovery',
    brief: 'Customer has issued a quality escape notice. Right-first-time and escapes are under scrutiny.',
    demandPerWeek: { ...BASE_DEMAND },
    budgetGBP: 1_450_000,
    deadlineWeek: 28,
    charter: { ...BASE_CHARTER, rftTargetPct: 96.5, escapePpmMax: 1500 },
    growth: [1, 1.1, 1.18],
    npiAreaM2: 0,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.04,
    supplyLateProbability: 0.15,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-E',
      title: 'Customer / NADCAP audit',
      description: 'Paper traceability or any remaining High action-priority failure mode is a major finding.',
    },
  },
  F: {
    id: 'F',
    name: 'Supply-Chain Disruption',
    brief: 'Machine tool supply chains are stretched; lead times are long and uncertain.',
    demandPerWeek: { ...BASE_DEMAND },
    budgetGBP: 1_400_000,
    deadlineWeek: 30,
    charter: { ...BASE_CHARTER },
    growth: [1, 1.12, 1.22],
    npiAreaM2: 0,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.04,
    supplyLateProbability: 0.3,
    machineLeadExtraWeeks: 2,
    leadSigmaMultiplier: 2,
    hiddenRisk: {
      id: 'HR-F',
      title: 'Machine supplier insolvency',
      description: 'Rebuilt-machine supplier enters administration; without FAT expediting, warranty support is lost.',
    },
  },
  G: {
    id: 'G',
    name: 'Skills Shortage',
    brief: 'Local labour market is tight. Absence is high and skilled operators are scarce.',
    demandPerWeek: { ...BASE_DEMAND },
    budgetGBP: 1_400_000,
    deadlineWeek: 28,
    charter: { ...BASE_CHARTER },
    growth: [1, 1.12, 1.22],
    npiAreaM2: 0,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.1,
    supplyLateProbability: 0.15,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-G',
      title: 'Key skilled operator retires',
      description: 'Plants with less than 50% cross-training lose capability on the assembly cell.',
    },
  },
  H: {
    id: 'H',
    name: 'NPI Programme & Volume Doubling',
    brief: 'A new aircraft programme nearly doubles volume by Year 3 and needs a dedicated NPI area.',
    demandPerWeek: { ...BASE_DEMAND },
    budgetGBP: 1_550_000,
    deadlineWeek: 32,
    charter: { ...BASE_CHARTER },
    growth: [1, 1.45, 1.95],
    npiAreaM2: 520,
    allowedFootprints: ['Standard', 'Annex', 'ExpandedBay'],
    variabilityCv: 0.25,
    orderArrivalCv2: 0.5,
    absenteeism: 0.04,
    supplyLateProbability: 0.15,
    machineLeadExtraWeeks: 0,
    leadSigmaMultiplier: 1,
    hiddenRisk: {
      id: 'HR-H',
      title: 'Second NPI family (F5) won',
      description: 'A further NPI family arrives in Year 3; only the Expanded Bay can house it.',
    },
  },
};

/* ------------------------------------------------------------------ */
/* Programme (Gantt) constants                                           */
/* ------------------------------------------------------------------ */

export const PROGRAMME = {
  defineWeeks: 2,
  evaluateWeeks: 2,
  sitePrepWeeks: 5,
  fatWeeks: 2,
  fatWeeksExpedited: 1,
  installWeeks: 3,
  commissionFaiWeeks: 2,
  maxCrossTrainingWeeks: 2,
} as const;

/* ------------------------------------------------------------------ */
/* Defaults                                                             */
/* ------------------------------------------------------------------ */

export const DEFAULT_BUFFERS: BufferSizes = { B1: 8, B2: 8, B3: 8, B4: 8 };

/** Legacy "current state" plant used for the G1 VSM bottleneck study. */
export const CURRENT_STATE_LEVERS: Omit<PlantLevers, 'scenario'> = {
  shiftPattern: 'TwoShift',
  fiveSPercent: 40,
  transferBatch: 10,
  pullMode: 'Push',
  provenance: 'FRS',
  automation: 'Manual',
  tpmPercent: 2,
  footprint: 'Standard',
  layout: DEFAULT_LAYOUT,
  buffers: { B1: 10, B2: 10, B3: 10, B4: 10 },
  pfmeaControls: [],
  packages: { SMED: false, MES: false, PokaYoke: false, FATExpediting: false },
  traceability: 'PaperTraveller',
  designConcessions: [],
  operators: 3,
  pfdPercent: 12,
  crossTrainingPercent: 20,
  ergonomicAssists: false,
  localFixtures: false,
  commissioningFloatWeeks: 0,
  penalties: { costGBP: 0, weeks: 0, changeCount: 0 },
};

/** Starting point for a new group before any gate decisions are made. */
export const DEFAULT_LEVERS: Omit<PlantLevers, 'scenario'> = {
  shiftPattern: 'TwoShift',
  fiveSPercent: 70,
  transferBatch: 5,
  pullMode: 'TwoBinKanban',
  provenance: 'FRS',
  automation: 'Assisted',
  tpmPercent: 8,
  footprint: 'Standard',
  layout: DEFAULT_LAYOUT,
  buffers: { ...DEFAULT_BUFFERS },
  pfmeaControls: [],
  packages: { SMED: true, MES: false, PokaYoke: false, FATExpediting: false },
  traceability: 'BarcodeScan',
  designConcessions: [],
  operators: 3,
  pfdPercent: 11,
  crossTrainingPercent: 50,
  ergonomicAssists: false,
  localFixtures: false,
  commissioningFloatWeeks: 2,
  penalties: { costGBP: 0, weeks: 0, changeCount: 0 },
};
