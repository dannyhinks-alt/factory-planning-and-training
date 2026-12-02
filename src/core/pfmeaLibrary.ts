/**
 * PFMEA reference library: failure modes (with disposition routing), the
 * eight mitigation actions and the explicit design concessions.
 */
import type { PfmeaActionId, StationId, TraceabilityLevel } from './schema';

export type ActionPriority = 'H' | 'M' | 'L';

/** How a non-conforming unit is dispositioned once found in-house. */
export interface DispositionMix {
  scrap: number;
  rework: number;
  concession: number;
}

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
  disposition: DispositionMix;
}

export interface PfmeaAction {
  id: PfmeaActionId;
  name: string;
  coqCategory: 'Prevention' | 'Appraisal';
  effects: { target: string; reduceO: number; reduceD: number }[];
  costGBP: number;
  leadTimeWeeks: number;
  /** Cycle-time change at one station (e.g. +0.10 = 10% longer for 100% NDT). */
  cycleImpact: { station: StationId; fraction: number };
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

const SCRAP: DispositionMix = { scrap: 1, rework: 0, concession: 0 };
const REWORK: DispositionMix = { scrap: 0, rework: 1, concession: 0 };

export const PFMEA_LIBRARY: FailureMode[] = [
  { id: 'FM-01', station: 'Cell1', processStep: '5-axis bore & port machining', mode: 'Bore position out of tolerance', effect: 'Actuator binding / leak path', severity: 8, occurrence: 5, detection: 5, disposition: { scrap: 0.3, rework: 0.2, concession: 0.5 } },
  { id: 'FM-02', station: 'ZoneC', processStep: 'Vacuum heat treatment', mode: 'Hardness below specification', effect: 'Premature wear of piston rod', severity: 9, occurrence: 4, detection: 6, disposition: { scrap: 0.2, rework: 0.8, concession: 0 } },
  { id: 'FM-03', station: 'ZoneC', processStep: 'Magnetic particle / penetrant NDT', mode: 'Crack indication missed', effect: 'In-service fatigue failure', severity: 10, occurrence: 3, detection: 7, disposition: SCRAP },
  { id: 'FM-04', station: 'Cell2', processStep: 'Cylindrical grind of piston rod', mode: 'Grinding burn', effect: 'Reduced fatigue life', severity: 9, occurrence: 5, detection: 6, disposition: { scrap: 0.7, rework: 0, concession: 0.3 } },
  { id: 'FM-05', station: 'Cell2', processStep: 'Bore honing', mode: 'Surface finish out of specification', effect: 'Seal wear / internal leakage', severity: 7, occurrence: 5, detection: 4, disposition: { scrap: 0.1, rework: 0.9, concession: 0 } },
  { id: 'FM-06', station: 'Cell3', processStep: 'Clean-room assembly', mode: 'FOD / particulate contamination', effect: 'Valve sticking, system contamination', severity: 9, occurrence: 5, detection: 7, disposition: REWORK },
  { id: 'FM-07', station: 'Cell3', processStep: 'Seal installation', mode: 'Seal pinched or mis-assembled', effect: 'External leak on proof test or in service', severity: 8, occurrence: 6, detection: 5, disposition: REWORK },
  { id: 'FM-08', station: 'Cell4', processStep: 'Hydraulic proof & leak test', mode: 'Leak not detected (gauge drift)', effect: 'Leaking unit shipped to customer', severity: 10, occurrence: 3, detection: 6, disposition: REWORK },
  { id: 'FM-09', station: 'Cell4', processStep: 'Despatch & certification', mode: 'Wrong part / label / C of C', effect: 'Customer receiving reject, traceability break', severity: 6, occurrence: 4, detection: 5, disposition: REWORK },
];

export const PFMEA_ACTIONS: Record<PfmeaActionId, PfmeaAction> = {
  PokaYokeFixture: {
    id: 'PokaYokeFixture', name: 'Poka-yoke fixture', coqCategory: 'Prevention',
    effects: [{ target: 'FM-07', reduceO: 3, reduceD: 0 }, { target: 'FM-09', reduceO: 2, reduceD: 0 }],
    costGBP: 10_000, leadTimeWeeks: 1, cycleImpact: { station: 'Cell3', fraction: -0.02 },
  },
  FurnaceRecipeInterlock: {
    id: 'FurnaceRecipeInterlock', name: 'Furnace recipe interlock', coqCategory: 'Prevention',
    effects: [{ target: 'FM-02', reduceO: 3, reduceD: 1 }],
    costGBP: 14_000, leadTimeWeeks: 1, cycleImpact: { station: 'ZoneC', fraction: 0 },
  },
  TargetedTPM: {
    id: 'TargetedTPM', name: 'Targeted TPM', coqCategory: 'Prevention',
    effects: [{ target: 'FM-01', reduceO: 2, reduceD: 0 }, { target: 'FM-04', reduceO: 1, reduceD: 0 }],
    costGBP: 12_000, leadTimeWeeks: 1, cycleImpact: { station: 'Cell1', fraction: 0 },
  },
  TrainingToLevel3: {
    id: 'TrainingToLevel3', name: 'Training to Level 3', coqCategory: 'Prevention',
    effects: [{ target: 'FM-06', reduceO: 2, reduceD: 0 }, { target: 'FM-07', reduceO: 1, reduceD: 0 }, { target: 'FM-02', reduceO: 1, reduceD: 0 }],
    costGBP: 18_000, leadTimeWeeks: 2, cycleImpact: { station: 'Cell3', fraction: -0.03 },
  },
  InProcessProbing: {
    id: 'InProcessProbing', name: 'In-process probing', coqCategory: 'Appraisal',
    effects: [{ target: 'FM-01', reduceO: 1, reduceD: 4 }],
    costGBP: 18_000, leadTimeWeeks: 1, cycleImpact: { station: 'Cell1', fraction: 0.04 },
  },
  VisionCheck: {
    id: 'VisionCheck', name: 'Vision check', coqCategory: 'Appraisal',
    effects: [{ target: 'FM-09', reduceO: 0, reduceD: 4 }, { target: 'FM-06', reduceO: 0, reduceD: 3 }],
    costGBP: 16_000, leadTimeWeeks: 1, cycleImpact: { station: 'Cell4', fraction: 0.02 }, requiresTraceability: ['BarcodeScan', 'MESSerialised'],
  },
  Full100PctNDT: {
    id: 'Full100PctNDT', name: '100% NDT', coqCategory: 'Appraisal',
    effects: [{ target: 'FM-03', reduceO: 0, reduceD: 5 }, { target: 'FM-02', reduceO: 0, reduceD: 1 }],
    costGBP: 35_000, leadTimeWeeks: 2, cycleImpact: { station: 'ZoneC', fraction: 0.1 },
  },
  SPCOnKeyCharacteristic: {
    id: 'SPCOnKeyCharacteristic', name: 'SPC on key characteristic', coqCategory: 'Appraisal',
    effects: [{ target: 'FM-04', reduceO: 2, reduceD: 1 }, { target: 'FM-05', reduceO: 2, reduceD: 2 }, { target: 'FM-08', reduceO: 0, reduceD: 3 }],
    costGBP: 8_000, leadTimeWeeks: 0, cycleImpact: { station: 'Cell2', fraction: 0.01 },
  },
};

/** MES traceability tightens detection of heat-treat records and despatch paperwork. */
export const MES_DETECTION_EFFECTS: { target: string; reduceD: number }[] = [
  { target: 'FM-02', reduceD: 1 },
  { target: 'FM-09', reduceD: 1 },
];

export const DESIGN_CONCESSIONS: DesignConcession[] = [
  { id: 'DC-04', name: 'Increase rod chrome-plate allowance (customer design concession)', target: 'FM-04', newSeverity: 7, costGBP: 20_000, weeks: 2, charterPenaltyPoints: 6 },
  { id: 'DC-09', name: 'Customer accepts consolidated C of C format', target: 'FM-09', newSeverity: 4, costGBP: 5_000, weeks: 1, charterPenaltyPoints: 6 },
];

export const PFMEA_PHYSICS = {
  /** Defect probability per unit for each Occurrence point. */
  defectRatePerO: 0.001,
  /** Share of defects that escape: 0.3 × (D / 10)². */
  escapeCoefficient: 0.3,
} as const;

/** External failure cost per field escape by severity (£): AOG / warranty / investigation. */
export function externalFailureCostGBP(severity: number): number {
  if (severity >= 9) return 20_000;
  if (severity >= 7) return 6_000;
  return 1_500;
}
