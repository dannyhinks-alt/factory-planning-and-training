/**
 * Scenarios A–H, the starting lever set for a new group, and the legacy
 * "current state" plant used for the G1 VSM bottleneck study.
 */
import { DEFAULT_BUFFERS, DEFAULT_LAYOUT } from './data';
import type { FootprintTier, PlantLevers, ProductFamilyId, ScenarioId } from './schema';
import { sum } from './util';

export interface ScenarioDef {
  id: ScenarioId;
  name: string;
  brief: string;
  /** The dominant engineering pressure the facilitator expects groups to find. */
  keyRisk: string;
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
  variabilityCv: number;
  /** Squared CV of customer order gaps. */
  orderArrivalCv2: number;
  absenteeism: number;
  supplyLateProbability: number;
  machineLeadExtraWeeks: number;
  leadSigmaMultiplier: number;
  /** Legacy stranger (F4) changeover at Cell 1 before SMED or fixtures (minutes). */
  strangerChangeoverMin: number;
  /** Heat-treat furnace load size (units per charge). */
  furnaceLoadUnits: number;
  /** Share of shifts with a Level-3 certified furnace operator before training. */
  certifiedFurnaceCover: number;
  /** Customer liquidated-damages multiplier on external failure cost. */
  externalFailureMultiplier: number;
  hiddenRisk: { id: string; title: string; description: string };
}

const BASE_DEMAND: Record<ProductFamilyId, number> = { F1: 40, F2: 22, F3: 26, F4: 8 };
const ALL_FOOTPRINTS: FootprintTier[] = ['Standard', 'Annex', 'ExpandedBay'];

const BASE: Omit<ScenarioDef, 'id' | 'name' | 'brief' | 'keyRisk' | 'hiddenRisk'> = {
  demandPerWeek: { ...BASE_DEMAND },
  budgetGBP: 1_400_000,
  deadlineWeek: 28,
  charter: { otifTargetPct: 95, rftTargetPct: 96.5, leadTimeTargetDays: 3, escapePpmMax: 1500, unitCostTargetGBP: 270 },
  growth: [1, 1.12, 1.22],
  npiAreaM2: 0,
  allowedFootprints: ALL_FOOTPRINTS,
  variabilityCv: 0.25,
  orderArrivalCv2: 0.5,
  absenteeism: 0.04,
  supplyLateProbability: 0.15,
  machineLeadExtraWeeks: 0,
  leadSigmaMultiplier: 1,
  strangerChangeoverMin: 300,
  furnaceLoadUnits: 8,
  certifiedFurnaceCover: 0.85,
  externalFailureMultiplier: 1,
};

export const SCENARIOS: Record<ScenarioId, ScenarioDef> = {
  A: {
    ...BASE,
    id: 'A',
    name: 'Baseline Rate Ramp',
    brief: 'Balanced ramp of all four families on a new line. Modest Year 2–3 growth.',
    keyRisk: 'Stranger changeover starvation: legacy F4 fixtures take a full shift to change and starve Cell 2.',
    strangerChangeoverMin: 600,
    hiddenRisk: { id: 'HR-A', title: 'Year-2 stranger spares surge', description: 'F4 spares demand doubles for a quarter; plants whose stranger changeover still exceeds 2.5 hours lose the work.' },
  },
  B: {
    ...BASE,
    id: 'B',
    name: 'Cost-Down Challenge',
    brief: 'Same volumes as A with a reduced capital envelope and a tougher unit-cost target.',
    keyRisk: 'NDT and traceability escapes: cost-down pressure tempts sampling NDT; the customer charges liquidated damages.',
    budgetGBP: 1_250_000,
    charter: { ...BASE.charter, unitCostTargetGBP: 275, escapePpmMax: 1000 },
    growth: [1, 1.08, 1.15],
    externalFailureMultiplier: 3,
    hiddenRisk: { id: 'HR-B', title: 'Customer escape investigation', description: 'A sub-surface crack reaches the customer; without 100% NDT and scanned traceability the whole fleet batch is recalled.' },
  },
  C: {
    ...BASE,
    id: 'C',
    name: 'Brownfield Space Squeeze',
    brief: 'Existing building limited to a single annex. Strong Year 2 growth and an NPI cell must be housed.',
    keyRisk: 'Floor space: Year 2 growth and NPI exceed the standard bay.',
    demandPerWeek: { F1: 42, F2: 23, F3: 27, F4: 8 },
    budgetGBP: 1_450_000,
    deadlineWeek: 30,
    growth: [1, 1.3, 1.42],
    npiAreaM2: 260,
    allowedFootprints: ['Standard', 'Annex'],
    hiddenRisk: { id: 'HR-C', title: 'Customer pulls NPI forward', description: 'NPI cell needs space in Year 2; plants without headroom lose the work.' },
  },
  D: {
    ...BASE,
    id: 'D',
    name: 'AOG Surge & MRO High-Mix',
    brief: 'Aircraft-on-ground spares demand rises; high mix and short lead times dominate.',
    keyRisk: 'High-mix variability: strangers need a lane, not a two-bin loop.',
    demandPerWeek: { F1: 34, F2: 20, F3: 22, F4: 16 },
    charter: { ...BASE.charter, leadTimeTargetDays: 2.5 },
    growth: [1, 1.1, 1.2],
    variabilityCv: 0.4,
    orderArrivalCv2: 1,
    supplyLateProbability: 0.2,
    strangerChangeoverMin: 480,
    hiddenRisk: { id: 'HR-D', title: 'Fleet-wide AOG campaign', description: 'Stranger volume doubles for six weeks; two-bin systems and thin B4 buffers fail first.' },
  },
  E: {
    ...BASE,
    id: 'E',
    name: 'Quality Escape Recovery',
    brief: 'Customer has issued a quality escape notice. Right-first-time and escapes are under scrutiny.',
    keyRisk: 'Open High action-priority PFMEA lines become field escapes.',
    budgetGBP: 1_450_000,
    charter: { ...BASE.charter, rftTargetPct: 97, escapePpmMax: 800 },
    growth: [1, 1.1, 1.18],
    externalFailureMultiplier: 2,
    hiddenRisk: { id: 'HR-E', title: 'Customer / NADCAP audit', description: 'Paper traceability or any open High action-priority line is a major finding.' },
  },
  F: {
    ...BASE,
    id: 'F',
    name: 'Supply-Chain Disruption',
    brief: 'Machine tool supply chains are stretched; lead times are long and uncertain.',
    keyRisk: 'Machine lead-time uncertainty and late raw material.',
    deadlineWeek: 30,
    supplyLateProbability: 0.3,
    machineLeadExtraWeeks: 2,
    leadSigmaMultiplier: 2,
    hiddenRisk: { id: 'HR-F', title: 'Machine supplier insolvency', description: 'Rebuilt-machine supplier enters administration; without FAT expediting, warranty support is lost.' },
  },
  G: {
    ...BASE,
    id: 'G',
    name: 'Skills Shortage',
    brief: 'Local labour market is tight. Absence is high and certified furnace operators are scarce.',
    keyRisk: 'Heat-treat furnace batch queuing: loads wait for a certified operator and a full charge.',
    absenteeism: 0.1,
    furnaceLoadUnits: 16,
    certifiedFurnaceCover: 0.4,
    hiddenRisk: { id: 'HR-G', title: 'Certified furnace operator retires', description: 'Without Training to Level 3 and at least 50% cross-training, furnace charges wait days for a certified operator.' },
  },
  H: {
    ...BASE,
    id: 'H',
    name: 'NPI Programme & Volume Doubling',
    brief: 'A new aircraft programme nearly doubles volume by Year 3 and needs a dedicated NPI area.',
    keyRisk: 'Floor space and heat-treat hours for Year 3 volume.',
    budgetGBP: 1_550_000,
    deadlineWeek: 32,
    growth: [1, 1.45, 1.95],
    npiAreaM2: 520,
    hiddenRisk: { id: 'HR-H', title: 'Second NPI family (F5) won', description: 'A further NPI family arrives in Year 3; only the Expanded Bay can house it.' },
  },
};

/** Starting lever set for a new group before any gate decisions are made. */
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
  pfmeaActions: [],
  packages: { SMED: true, MES: false, PokaYoke: false, FATExpediting: false },
  traceability: 'BarcodeScan',
  designConcessions: [],
  operators: 3,
  pfdPercent: 11,
  crossTrainingPercent: 50,
  ergonomicAssists: false,
  localFixtures: false,
  commissioningFloatWeeks: 0,
  penalties: { costGBP: 0, weeks: 0, changeCount: 0 },
};

/** Legacy "current state" plant used for the G1 VSM bottleneck study. */
export const CURRENT_STATE_LEVERS: Omit<PlantLevers, 'scenario'> = {
  ...DEFAULT_LEVERS,
  fiveSPercent: 40,
  transferBatch: 10,
  pullMode: 'Push',
  automation: 'Manual',
  tpmPercent: 2,
  buffers: { B1: 10, B2: 10, B3: 10, B4: 10 },
  packages: { SMED: false, MES: false, PokaYoke: false, FATExpediting: false },
  traceability: 'PaperTraveller',
  pfdPercent: 12,
  crossTrainingPercent: 20,
  commissioningFloatWeeks: 0,
};

/** Default levers for a scenario (a new group before any gate decisions). */
export function defaultLevers(scenario: ScenarioId): PlantLevers {
  return structuredClone({ ...DEFAULT_LEVERS, scenario });
}

/** Weekly demand by family, scaled by a growth multiplier. */
export function scenarioDemand(scenario: ScenarioId, multiplier = 1): Record<ProductFamilyId, number> {
  const d = SCENARIOS[scenario].demandPerWeek;
  return { F1: d.F1 * multiplier, F2: d.F2 * multiplier, F3: d.F3 * multiplier, F4: d.F4 * multiplier };
}

/** Total weekly demand across all four families. */
export function totalDemand(demand: Record<ProductFamilyId, number>): number {
  return sum(Object.values(demand));
}
