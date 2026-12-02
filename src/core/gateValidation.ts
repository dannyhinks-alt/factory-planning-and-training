/**
 * Gate helpers and per-gate validation of submitted decisions.
 */
import { analyseLayout } from './layout';
import { validatePfmeaSelections } from './pfmea';
import { DEFAULT_LEVERS, SCENARIOS } from './scenarios';
import {
  AUTOMATION_TIERS,
  FOOTPRINT_TIERS,
  GATE_IDS,
  LEVER_LIMITS,
  MACHINE_PROVENANCES,
  PQ_CLASSES,
  PRODUCT_FAMILY_IDS,
  PULL_MODES,
  SCENARIO_IDS,
  SHIFT_PATTERNS,
  STATION_IDS,
  TRACEABILITY_LEVELS,
  type FactoryPassport,
  type FootprintTier,
  type GateDecisions,
  type GateId,
  type GateLockId,
  type GateShortKey,
  type PlantLevers,
  type ScenarioId,
} from './schema';
import { validateBuffers } from './validation';

export class GateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GateError';
  }
}

export const GATE_LOCK_BY_GATE: Partial<Record<GateId, GateLockId>> = {
  G2_Evaluate: 'G2_MachineAndFootprintLock',
  G3_Concept: 'G3_ConceptFreeze',
  G4_Detail: 'G4_DetailLock',
};

export function gateShortKey(gate: GateId): GateShortKey {
  return gate.slice(0, 2) as GateShortKey;
}

export function gateFromShortKey(key: GateShortKey): GateId {
  const g = GATE_IDS.find((id) => id.startsWith(`${key}_`));
  if (!g) throw new GateError(`Unknown gate key ${key}.`);
  return g;
}

export function gateIndex(gate: GateId): number {
  return GATE_IDS.indexOf(gate);
}

function inRange(errors: string[], label: string, v: unknown, min: number, max: number, integer: boolean): void {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) errors.push(`${label} must be between ${min} and ${max}.`);
  else if (integer && !Number.isInteger(v)) errors.push(`${label} must be a whole number.`);
}

function oneOf<T extends string>(errors: string[], label: string, v: unknown, allowed: readonly T[]): void {
  if (!allowed.includes(v as T)) errors.push(`${label} must be one of ${allowed.join(', ')}.`);
}

export interface ValidationContext {
  scenario: ScenarioId;
  footprint: FootprintTier;
  traceability?: PlantLevers['traceability'];
}

const L = LEVER_LIMITS;

function validateG1(g: GateDecisions['G1_Define'], errors: string[]): void {
  if (!g.charterStatement || g.charterStatement.trim().length < 10) errors.push('Charter statement must be at least 10 characters.');
  oneOf(errors, 'Scenario', g.scenario, SCENARIO_IDS);
  for (const f of PRODUCT_FAMILY_IDS) oneOf(errors, `P&Q class for ${f}`, g.pqTypology?.[f], PQ_CLASSES);
  oneOf(errors, 'VSM bottleneck station', g.vsmBottleneck?.station, STATION_IDS);
  inRange(errors, 'VSM bottleneck utilisation %', g.vsmBottleneck?.utilisationPct, 0, 200, false);
  oneOf(errors, 'Shift pattern', g.shiftPattern, SHIFT_PATTERNS);
  inRange(errors, '5S %', g.fiveSPercent, L.fiveSPercent.min, L.fiveSPercent.max, false);
  inRange(errors, 'Transfer batch', g.transferBatch, L.transferBatch.min, L.transferBatch.max, true);
  oneOf(errors, 'Pull mode', g.pullMode, PULL_MODES);
}

function validateG2(g: GateDecisions['G2_Evaluate'], errors: string[], ctx: ValidationContext): void {
  oneOf(errors, 'Machine provenance', g.provenance, MACHINE_PROVENANCES);
  oneOf(errors, 'Automation tier', g.automation, AUTOMATION_TIERS);
  inRange(errors, 'TPM %', g.tpmPercent, L.tpmPercent.min, L.tpmPercent.max, false);
  oneOf(errors, 'Footprint tier', g.footprint, FOOTPRINT_TIERS);
  if (!SCENARIOS[ctx.scenario].allowedFootprints.includes(g.footprint)) errors.push(`Footprint ${g.footprint} is not permitted in Scenario ${ctx.scenario}.`);
}

function validateG3(g: GateDecisions['G3_Concept'], errors: string[], ctx: ValidationContext): void {
  errors.push(...analyseLayout(g.layout, ctx.footprint).errors);
  errors.push(...validateBuffers(g.buffers));
  oneOf(errors, 'Traceability', g.traceability, TRACEABILITY_LEVELS);
  if (g.traceability === 'MESSerialised' && !g.packages.MES) errors.push('MES serialised traceability requires the MES package.');
  errors.push(...validatePfmeaSelections(g.pfmeaActions ?? [], g.designConcessions ?? [], g.traceability));
}

function validateG4(g: GateDecisions['G4_Detail'], errors: string[]): void {
  inRange(errors, 'Operators', g.operators, L.operators.min, L.operators.max, true);
  inRange(errors, 'PFD allowance %', g.pfdPercent, L.pfdPercent.min, L.pfdPercent.max, false);
  inRange(errors, 'Cross-training %', g.crossTrainingPercent, L.crossTrainingPercent.min, L.crossTrainingPercent.max, false);
  errors.push(...validateBuffers(g.finalBuffers, 'Final buffer'));
}

/** Validate one gate's decisions; returns plain-English errors (empty = valid). */
export function validateGateDecisions<G extends GateId>(gate: G, d: GateDecisions[G], ctx: ValidationContext): string[] {
  const errors: string[] = [];
  if (gate === 'G1_Define') validateG1(d as GateDecisions['G1_Define'], errors);
  if (gate === 'G2_Evaluate') validateG2(d as GateDecisions['G2_Evaluate'], errors, ctx);
  if (gate === 'G3_Concept') validateG3(d as GateDecisions['G3_Concept'], errors, ctx);
  if (gate === 'G4_Detail') validateG4(d as GateDecisions['G4_Detail'], errors);
  if (gate === 'G5_Implementation') {
    const g = d as GateDecisions['G5_Implementation'];
    inRange(errors, 'Commissioning float (weeks)', g.commissioningFloatWeeks, L.commissioningFloatWeeks.min, L.commissioningFloatWeeks.max, true);
  }
  if (gate === 'G6_Consolidate' && !(d as GateDecisions['G6_Consolidate']).standardWorkHandover) {
    errors.push('Standard work handover must be completed before G6 sign-off.');
  }
  return errors;
}

/** Scenario, footprint and traceability in force for validation (decisions so far + override). */
export function contextFor(p: FactoryPassport, override?: Partial<GateDecisions>): ValidationContext {
  const d = { ...p.decisions, ...override };
  return {
    scenario: d.G1_Define?.scenario ?? p.scenario,
    footprint: d.G2_Evaluate?.footprint ?? DEFAULT_LEVERS.footprint,
    traceability: d.G3_Concept?.traceability,
  };
}
