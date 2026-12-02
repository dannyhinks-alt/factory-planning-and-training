/**
 * PFMEA engine: RPN, AIAG-VDA style Action Priority, mitigation actions,
 * design concessions, per-station defect routing and G5 field-escape risk.
 *
 * Rule: actions reduce Occurrence (O) and Detection (D) only. Severity (S)
 * is set by product design and changes only through an explicit concession.
 */
import {
  DESIGN_CONCESSIONS,
  MES_DETECTION_EFFECTS,
  PFMEA_ACTIONS,
  PFMEA_LIBRARY,
  PFMEA_PHYSICS,
  externalFailureCostGBP,
  type ActionPriority,
  type DispositionMix,
  type FailureMode,
} from './pfmeaLibrary';
import { PFMEA_ACTION_IDS, STATION_IDS, type PfmeaActionId, type PlantLevers, type StationId } from './schema';
import { sum } from './util';

export type PfmeaInputs = Pick<PlantLevers, 'pfmeaActions' | 'packages' | 'traceability' | 'designConcessions'>;

export interface PfmeaRow extends FailureMode {
  rpn: number;
  actionPriority: ActionPriority;
  baseSeverity: number;
  baseOccurrence: number;
  baseDetection: number;
  severitySource: 'ProductDesign' | 'DesignConcession';
  appliedActions: string[];
  /** Probability a unit is non-conforming from this mode. */
  defectRate: number;
  /** Probability a unit escapes to the customer with this defect. */
  escapeRate: number;
}

export interface PfmeaResult {
  rows: PfmeaRow[];
  totalRpn: number;
  maxRpn: number;
  apCounts: Record<ActionPriority, number>;
  internalDefectRate: number;
  escapePpm: number;
}

/** Detection band: 0 = poor (D 7–10), 1 = moderate (5–6), 2 = good (2–4), 3 = certain (1). */
function detectionBand(d: number): number {
  return d >= 7 ? 0 : d >= 5 ? 1 : d >= 2 ? 2 : 3;
}

/** Action Priority for severity 9–10: safety / regulatory effects. */
function apHighSeverity(o: number, band: number): ActionPriority {
  if (o >= 6) return 'H';
  if (o >= 4) return band === 3 ? 'M' : 'H';
  if (o >= 2) return band === 0 ? 'H' : band === 1 ? 'M' : 'L';
  return 'L';
}

/** Action Priority for severity 7–8: loss of primary function. */
function apMajorSeverity(o: number, band: number): ActionPriority {
  if (o >= 8) return 'H';
  if (o >= 6) return band === 3 ? 'M' : 'H';
  if (o >= 4) return band === 0 ? 'H' : 'M';
  if (o >= 2) return band <= 1 ? 'M' : 'L';
  return 'L';
}

/** Action Priority for severity 4–6: degraded function. */
function apModerateSeverity(o: number, band: number): ActionPriority {
  if (o >= 8) return band <= 1 ? 'H' : 'M';
  if (o >= 6) return band === 3 ? 'L' : 'M';
  if (o >= 4) return band === 0 ? 'M' : 'L';
  return 'L';
}

/** AIAG-VDA style Action Priority: Severity dominates, then Occurrence, then Detection. */
export function actionPriority(s: number, o: number, d: number): ActionPriority {
  const band = detectionBand(d);
  if (s >= 9) return apHighSeverity(o, band);
  if (s >= 7) return apMajorSeverity(o, band);
  if (s >= 4) return apModerateSeverity(o, band);
  if (s >= 2 && o >= 8 && band <= 1) return 'M';
  return 'L';
}

/** Copy the library into working rows with the original ratings recorded. */
function initialRows(): PfmeaRow[] {
  return PFMEA_LIBRARY.map((fm) => ({
    ...fm,
    baseSeverity: fm.severity,
    baseOccurrence: fm.occurrence,
    baseDetection: fm.detection,
    severitySource: 'ProductDesign' as const,
    appliedActions: [],
    rpn: 0,
    actionPriority: 'L' as const,
    defectRate: 0,
    escapeRate: 0,
  }));
}

/** An action whose traceability prerequisite is not met has no effect. */
export function actionIsEffective(id: PfmeaActionId, traceability: PlantLevers['traceability']): boolean {
  const req = PFMEA_ACTIONS[id].requiresTraceability;
  return !req || req.includes(traceability);
}

/** Apply mitigation actions: lower O and D, never below 1. Severity is untouched. */
function applyActions(rows: Map<string, PfmeaRow>, inputs: PfmeaInputs): void {
  for (const id of inputs.pfmeaActions) {
    if (!PFMEA_ACTIONS[id] || !actionIsEffective(id, inputs.traceability)) continue;
    for (const eff of PFMEA_ACTIONS[id].effects) {
      const row = rows.get(eff.target);
      if (!row) continue;
      row.occurrence = Math.max(1, row.occurrence - eff.reduceO);
      row.detection = Math.max(1, row.detection - eff.reduceD);
      row.appliedActions.push(id);
    }
  }
  if (!inputs.packages.MES) return;
  for (const eff of MES_DETECTION_EFFECTS) {
    const row = rows.get(eff.target);
    if (!row) continue;
    row.detection = Math.max(1, row.detection - eff.reduceD);
    row.appliedActions.push('MES');
  }
}

/** The only route to a Severity change: an explicit, costed design concession. */
function applyConcessions(rows: Map<string, PfmeaRow>, concessionIds: readonly string[]): void {
  for (const id of concessionIds) {
    const dc = DESIGN_CONCESSIONS.find((x) => x.id === id);
    const row = dc ? rows.get(dc.target) : undefined;
    if (!dc || !row) continue;
    row.severity = dc.newSeverity;
    row.severitySource = 'DesignConcession';
    row.appliedActions.push(dc.id);
  }
}

/** RPN = S × O × D; defect rate = 0.001 × O; escape = defect × 0.3 × (D/10)². */
function rateRow(row: PfmeaRow): void {
  row.rpn = row.severity * row.occurrence * row.detection;
  row.actionPriority = actionPriority(row.severity, row.occurrence, row.detection);
  row.defectRate = PFMEA_PHYSICS.defectRatePerO * row.occurrence;
  row.escapeRate = row.defectRate * PFMEA_PHYSICS.escapeCoefficient * (row.detection / 10) ** 2;
}

/** Evaluate the PFMEA for a lever set. The library itself is never mutated. */
export function evaluatePfmea(inputs: PfmeaInputs): PfmeaResult {
  const rows = initialRows();
  const byId = new Map(rows.map((r) => [r.id, r]));
  applyActions(byId, inputs);
  applyConcessions(byId, inputs.designConcessions);
  rows.forEach(rateRow);
  const apCounts: Record<ActionPriority, number> = { H: 0, M: 0, L: 0 };
  for (const r of rows) apCounts[r.actionPriority]++;
  return {
    rows,
    totalRpn: sum(rows.map((r) => r.rpn)),
    maxRpn: Math.max(...rows.map((r) => r.rpn)),
    apCounts,
    internalDefectRate: sum(rows.map((r) => r.defectRate)),
    escapePpm: sum(rows.map((r) => r.escapeRate)) * 1e6,
  };
}

export interface StationDefectRouting {
  defectRate: number;
  scrapRate: number;
  reworkRate: number;
  concessionRate: number;
}

/** Split each station's defect rate into scrap, rework-loop and concession-hold routes. */
export function defectRoutingByStation(result: PfmeaResult): Record<StationId, StationDefectRouting> {
  const out = {} as Record<StationId, StationDefectRouting>;
  for (const s of STATION_IDS) out[s] = { defectRate: 0, scrapRate: 0, reworkRate: 0, concessionRate: 0 };
  for (const r of result.rows) {
    const d: DispositionMix = r.disposition;
    const st = out[r.station];
    st.defectRate += r.defectRate;
    st.scrapRate += r.defectRate * d.scrap;
    st.reworkRate += r.defectRate * d.rework;
    st.concessionRate += r.defectRate * d.concession;
  }
  return out;
}

/** Multiplier on a station's cycle time from the chosen actions (e.g. 100% NDT adds 10%). */
export function actionCycleFactor(actions: readonly PfmeaActionId[], station: StationId): number {
  let factor = 1;
  for (const id of actions) {
    const a = PFMEA_ACTIONS[id];
    if (a && a.cycleImpact.station === station) factor *= 1 + a.cycleImpact.fraction;
  }
  return factor;
}

export interface FieldEscapeRisk {
  openHighLines: PfmeaRow[];
  triggered: boolean;
  escapesPerYear: number;
  externalFailureGBPPerYear: number;
}

/**
 * G5 rule: every High-AP line still open at Implementation is a field-escape
 * risk. Escapes per year = units × escape rate; each costs £ by severity.
 */
export function fieldEscapeRisk(result: PfmeaResult, unitsPerYear: number, costMultiplier = 1): FieldEscapeRisk {
  const openHighLines = result.rows.filter((r) => r.actionPriority === 'H');
  let escapes = 0;
  let cost = 0;
  for (const r of result.rows) {
    const e = r.escapeRate * unitsPerYear;
    escapes += e;
    cost += e * externalFailureCostGBP(r.severity) * costMultiplier;
  }
  return { openHighLines, triggered: openHighLines.length > 0, escapesPerYear: escapes, externalFailureGBPPerYear: cost };
}

/** Plain-English checks on PFMEA selections (unknown ids, unmet prerequisites). */
export function validatePfmeaSelections(
  actions: readonly string[],
  concessions: readonly string[],
  traceability: PlantLevers['traceability'],
): string[] {
  const errors: string[] = [];
  for (const id of actions) {
    if (!(PFMEA_ACTION_IDS as readonly string[]).includes(id)) errors.push(`Unknown PFMEA action ${id}.`);
    else if (!actionIsEffective(id as PfmeaActionId, traceability)) errors.push(`${id} requires scanned traceability.`);
  }
  for (const id of concessions) {
    if (!DESIGN_CONCESSIONS.some((d) => d.id === id)) errors.push(`Unknown design concession ${id}.`);
  }
  return errors;
}
