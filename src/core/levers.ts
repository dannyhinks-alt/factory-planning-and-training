/**
 * Lever tables: shift patterns, machine provenance, automation tiers, pull
 * modes, packages, cost rates and fixed-plant constants.
 */
import type {
  AutomationTier,
  CellId,
  MachineProvenance,
  MajorPackage,
  PullMode,
  ShiftPattern,
  TraceabilityLevel,
} from './schema';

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
  ThreeShift: { label: '3-Shift (nights)', hoursPerWeek: 112.5, workDaysPerWeek: 5, nightShare: 1 / 3, crews: 3, labourPremium: 1.15 },
  FourCrew247: { label: '4-Crew 24/7', hoursPerWeek: 156, workDaysPerWeek: 7, nightShare: 0.42, crews: 4, labourPremium: 1.22 },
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
  /** Early-life (ramp-up) failure tendency. */
  rampRisk: number;
}

export const PROVENANCES: Record<MachineProvenance, ProvenanceDef> = {
  UKR: { label: 'UK Remanufactured', capexMultiplier: 0.72, leadTimeWeeks: 10, leadTimeSigma: 0.25, baseAvailability: 0.82, cycleFactor: 1.08, mttrMin: 150, rampRisk: 1.4 },
  FRS: { label: 'France — standard OEM', capexMultiplier: 0.92, leadTimeWeeks: 12, leadTimeSigma: 0.15, baseAvailability: 0.87, cycleFactor: 1.0, mttrMin: 90, rampRisk: 1.0 },
  JPN: { label: 'Japan — premium OEM', capexMultiplier: 1.12, leadTimeWeeks: 16, leadTimeSigma: 0.1, baseAvailability: 0.93, cycleFactor: 0.92, mttrMin: 60, rampRisk: 0.7 },
  GER: { label: 'Germany — premium OEM', capexMultiplier: 1.22, leadTimeWeeks: 14, leadTimeSigma: 0.1, baseAvailability: 0.94, cycleFactor: 0.9, mttrMin: 70, rampRisk: 0.75 },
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
  Manual: { label: 'Manual load / unload', capexMultiplier: 1.0, extraLeadWeeks: 0, availabilityFactor: 1.0, performanceFactor: 1.0, cycleFactor: 1.0, assemblyFactor: 1.0, labourFactor: 1.0, nightMitigation: 0, qualityBonus: 0 },
  Assisted: { label: 'Assisted (pallet changers)', capexMultiplier: 1.1, extraLeadWeeks: 1, availabilityFactor: 1.0, performanceFactor: 1.03, cycleFactor: 0.96, assemblyFactor: 0.97, labourFactor: 0.85, nightMitigation: 0.1, qualityBonus: 0.002 },
  Cobot: { label: 'Cobot tending & assist', capexMultiplier: 1.25, extraLeadWeeks: 2, availabilityFactor: 0.99, performanceFactor: 1.05, cycleFactor: 0.93, assemblyFactor: 0.9, labourFactor: 0.65, nightMitigation: 0.2, qualityBonus: 0.004 },
  LightsOut: { label: 'Lights-out FMS', capexMultiplier: 1.5, extraLeadWeeks: 4, availabilityFactor: 0.97, performanceFactor: 1.08, cycleFactor: 0.9, assemblyFactor: 0.88, labourFactor: 0.4, nightMitigation: 0.35, qualityBonus: 0.006 },
};

export interface PullDef {
  label: string;
  otifFactor: number;
  /** OTIF loss per unit of stranger share (two-bin kanban has no bins for strangers). */
  strangerPenalty: number;
  queueFactor: number;
  bufferFill: number;
  /** Kitting delay for strangers (working days) — two-bin kanban only. */
  strangerKittingDays: number;
}

export const PULL: Record<PullMode, PullDef> = {
  Push: { label: 'Push (MRP schedule)', otifFactor: 0.92, strangerPenalty: 0, queueFactor: 1.0, bufferFill: 1.0, strangerKittingDays: 0 },
  TwoBinKanban: { label: 'Two-Bin Kanban', otifFactor: 0.985, strangerPenalty: 0.35, queueFactor: 0.75, bufferFill: 0.5, strangerKittingDays: 0.5 },
  CONWIP: { label: 'CONWIP', otifFactor: 0.985, strangerPenalty: 0.1, queueFactor: 0.7, bufferFill: 0.45, strangerKittingDays: 0 },
  EKanban: { label: 'E-Kanban', otifFactor: 0.995, strangerPenalty: 0.1, queueFactor: 0.65, bufferFill: 0.4, strangerKittingDays: 0 },
};

export const PACKAGE_COSTS: Record<MajorPackage, { costGBP: number; implementWeeks: number; label: string }> = {
  SMED: { costGBP: 18_000, implementWeeks: 1, label: 'SMED changeover reduction' },
  MES: { costGBP: 55_000, implementWeeks: 2, label: 'MES shop-floor execution' },
  PokaYoke: { costGBP: 22_000, implementWeeks: 0, label: 'Poka-Yoke error-proofing programme' },
  FATExpediting: { costGBP: 15_000, implementWeeks: 0, label: 'FAT expediting at supplier' },
};

/** SMED reduces routine set-ups to 40% of their original time. */
export const SMED_SETUP_FACTOR = 0.4;

export const TRACEABILITY_COSTS: Record<TraceabilityLevel, number> = {
  PaperTraveller: 0,
  BarcodeScan: 12_000,
  MESSerialised: 6_000,
};

/** Base machine & cell capex before provenance / automation multipliers (£). */
export const CELL_BASE_CAPEX: Record<CellId, number> = { Cell1: 420_000, Cell2: 260_000, Cell3: 140_000, Cell4: 120_000 };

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
  /** Conversion cost rate used to value work done to date (£ per station minute). */
  conversionRatePerMinGBP: 1.1,
  weeksPerYear: 48,
} as const;

/** Heads per shift at each station (Cell 3 uses the operator lever). */
export const BASE_HEADS_PER_SHIFT = { Cell1: 2, ZoneC: 2, Cell2: 2, Cell4: 1, materialHandling: 1 } as const;

/** Heat-treat monument: existing plant, not affected by provenance or automation. */
export const HEAT_TREAT_MONUMENT = {
  plannedAvailability: 0.96,
  availability: 0.88,
  performance: 0.95,
  mttrMin: 120,
} as const;

/** Cell 3 assembly tooling and fatigue model. */
export const ASSEMBLY = {
  toolingAvailability: 0.97,
  truePfdNeed: 0.11,
  truePfdNeedWithAssists: 0.09,
  fatigueRftLossPerPoint: 0.006,
  localFixtureFactor: 0.92,
  ergonomicFactor: 0.97,
} as const;

/** Legacy stranger changeover at Cell 1 (fixture swap + first-article prove-out). */
export const STRANGER_CHANGEOVER = {
  smedFactor: 0.6,
  dedicatedFixtureFactor: 0.35,
  /** Share of Cell 1 time planners will give to stranger changeovers before campaigning them. */
  maxChangeoverShare: 0.1,
} as const;

/** Rework is a loop back through the same operation at 60% of its original time. */
export const REWORK_LOOP_FACTOR = 0.6;
/** A concession holds the unit for 5 working days awaiting customer approval. */
export const CONCESSION_HOLD_DAYS = 5;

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
