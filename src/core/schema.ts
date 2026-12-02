/**
 * Factory Planning and Training — FactoryPassportSchema v4
 *
 * Strict type definitions shared by all three offline applications
 * (Main SQCDP Factory Model, Lean Workbench, Facilitator PM Console).
 *
 * This file holds identifiers, lever limits and interfaces only. Reference
 * data (scenarios, product routes, PFMEA library, cost tables) lives in
 * `data.ts`; calculations live in `engine.ts` and `passport.ts`.
 */

export const PASSPORT_SCHEMA_VERSION = 'FactoryPassportSchema/v4' as const;
export type PassportSchemaVersion = typeof PASSPORT_SCHEMA_VERSION;

/* ------------------------------------------------------------------ */
/* DECDIC 6-gate lifecycle                                             */
/* ------------------------------------------------------------------ */

export const GATE_IDS = [
  'G1_Define',
  'G2_Evaluate',
  'G3_Concept',
  'G4_Detail',
  'G5_Implementation',
  'G6_Consolidate',
] as const;
export type GateId = (typeof GATE_IDS)[number];

/** Short gate keys used in change-request field paths, e.g. `G3.buffers.B2`. */
export const GATE_SHORT_KEYS = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'] as const;
export type GateShortKey = (typeof GATE_SHORT_KEYS)[number];

export const GATE_LOCK_IDS = [
  'G2_MachineAndFootprintLock',
  'G3_ConceptFreeze',
  'G4_DetailLock',
] as const;
export type GateLockId = (typeof GATE_LOCK_IDS)[number];

export const GATE_VERDICTS = ['Pass', 'Conditional', 'Recycle'] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];

export type GateStatus = 'Locked' | 'Open' | 'Submitted' | 'Passed' | 'Conditional' | 'Recycle';

/* ------------------------------------------------------------------ */
/* Plant identifiers                                                    */
/* ------------------------------------------------------------------ */

export const SCENARIO_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

export const PRODUCT_FAMILY_IDS = ['F1', 'F2', 'F3', 'F4'] as const;
export type ProductFamilyId = (typeof PRODUCT_FAMILY_IDS)[number];

export const PQ_CLASSES = ['Runner', 'Repeater', 'Stranger'] as const;
export type PQClass = (typeof PQ_CLASSES)[number];

export const ZONE_IDS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type ZoneId = (typeof ZONE_IDS)[number];

export const CELL_IDS = ['Cell1', 'Cell2', 'Cell3', 'Cell4'] as const;
export type CellId = (typeof CELL_IDS)[number];

export const BUFFER_IDS = ['B1', 'B2', 'B3', 'B4'] as const;
export type BufferId = (typeof BUFFER_IDS)[number];

/** Processing stations in flow order (Zone A goods-in is the release point). */
export const STATION_IDS = ['Cell1', 'ZoneC', 'Cell2', 'Cell3', 'Cell4'] as const;
export type StationId = (typeof STATION_IDS)[number];

export const FOOTPRINT_TIERS = ['Standard', 'Annex', 'ExpandedBay'] as const;
export type FootprintTier = (typeof FOOTPRINT_TIERS)[number];

export const MACHINE_PROVENANCES = ['UKR', 'FRS', 'JPN', 'GER'] as const;
export type MachineProvenance = (typeof MACHINE_PROVENANCES)[number];

export const AUTOMATION_TIERS = ['Manual', 'Assisted', 'Cobot', 'LightsOut'] as const;
export type AutomationTier = (typeof AUTOMATION_TIERS)[number];

export const PULL_MODES = ['Push', 'TwoBinKanban', 'CONWIP', 'EKanban'] as const;
export type PullMode = (typeof PULL_MODES)[number];

export const SHIFT_PATTERNS = ['TwoShift', 'TwoShiftWeekendOT', 'ThreeShift', 'FourCrew247'] as const;
export type ShiftPattern = (typeof SHIFT_PATTERNS)[number];

export const MAJOR_PACKAGES = ['SMED', 'MES', 'PokaYoke', 'FATExpediting'] as const;
export type MajorPackage = (typeof MAJOR_PACKAGES)[number];

export const TRACEABILITY_LEVELS = ['PaperTraveller', 'BarcodeScan', 'MESSerialised'] as const;
export type TraceabilityLevel = (typeof TRACEABILITY_LEVELS)[number];

/* ------------------------------------------------------------------ */
/* Continuous lever limits                                              */
/* ------------------------------------------------------------------ */

export const LEVER_LIMITS = {
  transferBatch: { min: 1, max: 25 },
  buffer: { min: 0, max: 25 },
  tpmPercent: { min: 0, max: 15 },
  crossTrainingPercent: { min: 0, max: 100 },
  pfdPercent: { min: 5, max: 18 },
  commissioningFloatWeeks: { min: 0, max: 6 },
  operators: { min: 2, max: 5 },
  fiveSPercent: { min: 0, max: 100 },
} as const;
export type LeverLimitKey = keyof typeof LEVER_LIMITS;

/** Maximum Manhattan travel for any single inter-cell move at G3 (metres). */
export const MAX_INTER_CELL_TRAVEL_M = 26;

/** Post-G3 change penalty envelope. */
export const POST_FREEZE_PENALTY_LIMITS = {
  minGBP: 15_000,
  maxGBP: 45_000,
  minWeeks: 1,
  maxWeeks: 2,
} as const;

/** Final score weights (G6 Consolidate). */
export const FINAL_SCORE_WEIGHTS = {
  delivery: 0.3,
  day1Charter: 0.35,
  throughLife: 0.35,
} as const;

/* ------------------------------------------------------------------ */
/* Geometry                                                             */
/* ------------------------------------------------------------------ */

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A cell placed on the plant floor. `x/y/w/h` are plant coordinates (metres,
 * origin at the south-west corner). `inDock`, `outDock` and `stations` are
 * local to the cell (origin at the cell's own south-west corner) — the Cell
 * drill-down edits these and the whole-factory mirror derives plant metrics.
 */
export interface CellLayout extends Rect {
  inDock: Point;
  outDock: Point;
  stations: Point[];
}

export interface LayoutPlan {
  cells: Record<CellId, CellLayout>;
}

export type BufferSizes = Record<BufferId, number>;
export type PackageSet = Record<MajorPackage, boolean>;

/* ------------------------------------------------------------------ */
/* Gate decisions                                                       */
/* ------------------------------------------------------------------ */

export interface G1Decisions {
  charterStatement: string;
  scenario: ScenarioId;
  pqTypology: Record<ProductFamilyId, PQClass>;
  vsmBottleneck: { station: StationId; utilisationPct: number };
  shiftPattern: ShiftPattern;
  fiveSPercent: number;
  transferBatch: number;
  pullMode: PullMode;
}

export interface G2Decisions {
  provenance: MachineProvenance;
  automation: AutomationTier;
  tpmPercent: number;
  footprint: FootprintTier;
}

export interface G3Decisions {
  layout: LayoutPlan;
  buffers: BufferSizes;
  pfmeaControls: string[];
  packages: PackageSet;
  traceability: TraceabilityLevel;
  /** Explicit product design concessions — the only route to a Severity change. */
  designConcessions: string[];
}

export interface G4Decisions {
  operators: number;
  pfdPercent: number;
  finalBuffers: BufferSizes;
  crossTrainingPercent: number;
  ergonomicAssists: boolean;
  localFixtures: boolean;
}

export interface G5Decisions {
  commissioningFloatWeeks: number;
  tecnomatixExport: boolean;
}

export interface G6Decisions {
  standardWorkHandover: boolean;
  handoverNotes: string;
}

export interface GateDecisions {
  G1_Define: G1Decisions;
  G2_Evaluate: G2Decisions;
  G3_Concept: G3Decisions;
  G4_Detail: G4Decisions;
  G5_Implementation: G5Decisions;
  G6_Consolidate: G6Decisions;
}

/* ------------------------------------------------------------------ */
/* Passport                                                             */
/* ------------------------------------------------------------------ */

export interface GateRecord {
  gate: GateId;
  status: GateStatus;
  submissions: number;
  verdict: GateVerdict | null;
  conditions: string[];
}

export interface GateLockState {
  locked: boolean;
  /** Decision-log sequence number at which the lock was applied. */
  lockedAtSeq: number | null;
}

export interface FacilitatorUnlockCode {
  gate: GateId;
  verdict: GateVerdict;
  code: string;
}

export type DecisionActor = 'Group' | 'Facilitator' | 'System';
export type DecisionKind = 'Create' | 'Submit' | 'Verdict' | 'ChangeRequest' | 'Note';

export interface DecisionLogEntry {
  seq: number;
  atIso: string;
  gate: GateId;
  actor: DecisionActor;
  kind: DecisionKind;
  field: string | null;
  from: unknown;
  to: unknown;
  penaltyGBP: number;
  penaltyWeeks: number;
  message: string;
}

export interface PenaltyTotals {
  costGBP: number;
  weeks: number;
  changeCount: number;
}

export interface FactoryPassport {
  schema: PassportSchemaVersion;
  groupId: number;
  groupName: string;
  scenario: ScenarioId;
  currentGate: GateId;
  complete: boolean;
  gates: Record<GateId, GateRecord>;
  gateLocks: Record<GateLockId, GateLockState>;
  decisions: Partial<GateDecisions>;
  facilitatorUnlockCode: FacilitatorUnlockCode | null;
  decisionLog: DecisionLogEntry[];
  penalties: PenaltyTotals;
}

/* ------------------------------------------------------------------ */
/* Resolved levers (engine input)                                       */
/* ------------------------------------------------------------------ */

/** Flattened, fully-resolved lever set consumed by every engine calculation. */
export interface PlantLevers {
  scenario: ScenarioId;
  // G1
  shiftPattern: ShiftPattern;
  fiveSPercent: number;
  transferBatch: number;
  pullMode: PullMode;
  // G2
  provenance: MachineProvenance;
  automation: AutomationTier;
  tpmPercent: number;
  footprint: FootprintTier;
  // G3
  layout: LayoutPlan;
  buffers: BufferSizes;
  pfmeaControls: string[];
  packages: PackageSet;
  traceability: TraceabilityLevel;
  designConcessions: string[];
  // G4
  operators: number;
  pfdPercent: number;
  crossTrainingPercent: number;
  ergonomicAssists: boolean;
  localFixtures: boolean;
  // G5
  commissioningFloatWeeks: number;
  // Governance
  penalties: PenaltyTotals;
}

/* ------------------------------------------------------------------ */
/* PFMEA                                                                */
/* ------------------------------------------------------------------ */

export type ActionPriority = 'H' | 'M' | 'L';

export interface FailureMode {
  id: string;
  station: StationId;
  processStep: string;
  mode: string;
  effect: string;
  /** Severity — fixed by product design; only a design concession changes it. */
  severity: number;
  occurrence: number;
  detection: number;
}

export interface PfmeaControl {
  id: string;
  name: string;
  targets: string[];
  reduceO: number;
  reduceD: number;
  costGBP: number;
  weeks: number;
  /** Optional prerequisite traceability level (e.g. barcode label verification). */
  requiresTraceability?: TraceabilityLevel[];
}

export interface DesignConcession {
  id: string;
  name: string;
  target: string;
  newSeverity: number;
  costGBP: number;
  weeks: number;
  charterPenaltyPoints: number;
}

export interface PfmeaRow extends FailureMode {
  rpn: number;
  actionPriority: ActionPriority;
  baseOccurrence: number;
  baseDetection: number;
  baseSeverity: number;
  severitySource: 'ProductDesign' | 'DesignConcession';
  appliedControls: string[];
}

/* ------------------------------------------------------------------ */
/* Statistics                                                           */
/* ------------------------------------------------------------------ */

export interface PercentileBand {
  p10: number;
  p50: number;
  p90: number;
  mean: number;
}
