/**
 * Factory Planning and Training — calculation engine (v4).
 *
 * Deterministic plant equations, PFMEA (RPN + AIAG-VDA style Action Priority),
 * floorplan mirror, milestone Gantt, Lite DES with 500-run Monte Carlo, Years
 * 1–3 through-life trajectory and the G6 3-part final score.
 *
 * Every function is pure: the same levers and seed always give the same answer,
 * so the three offline apps and the facilitator console agree to the penny.
 */
import {
  ASSEMBLY,
  ASSEMBLY_ELEMENTS,
  ASSEMBLY_REFERENCE_MIN,
  AISLE_FACTOR,
  AUTOMATION,
  BASE_HEADS_PER_SHIFT,
  BUFFER_AREA,
  CELL_BASE_CAPEX,
  CELL_ZONE,
  CURRENT_STATE_LEVERS,
  DEFAULT_LEVERS,
  DESIGN_CONCESSIONS,
  FOOTPRINTS,
  MODULE_AREA_FACTOR,
  MODULE_TRIGGER_UTILISATION,
  MONUMENT,
  PACKAGE_COSTS,
  PACKAGE_PFMEA_EFFECTS,
  PFMEA_CONTROLS,
  PFMEA_LIBRARY,
  PFMEA_PHYSICS,
  PRODUCT_FAMILIES,
  PROGRAMME,
  PROVENANCES,
  PULL,
  SCENARIOS,
  SERVICES_AREA_M2,
  SHIFTS,
  SMED_SETUP_FACTOR,
  STATION_SETUP_MIN,
  TRACEABILITY_COSTS,
  UNIT_COSTS,
  USABLE_FLOOR_FRACTION,
  ZONE_A_OUT_DOCK,
  ZONE_A_RECT,
  ZONE_C_EXCLUSION,
  ZONE_C_INTERNAL_TRAVEL_M,
  ZONE_C_IN_DOCK,
  ZONE_C_OUT_DOCK,
  ZONE_C_RECT,
  ZONES,
  type ScenarioDef,
} from './data';
import { createRng, percentile, type Rng } from './rng';
import {
  BUFFER_IDS,
  CELL_IDS,
  FINAL_SCORE_WEIGHTS,
  LEVER_LIMITS,
  MAJOR_PACKAGES,
  MAX_INTER_CELL_TRAVEL_M,
  PRODUCT_FAMILY_IDS,
  STATION_IDS,
  type ActionPriority,
  type BufferSizes,
  type CellId,
  type CellLayout,
  type FootprintTier,
  type LayoutPlan,
  type PQClass,
  type PercentileBand,
  type PfmeaRow,
  type PlantLevers,
  type Point,
  type ProductFamilyId,
  type PullMode,
  type Rect,
  type ScenarioId,
  type StationId,
  type ZoneId,
} from './schema';

/* ================================================================== */
/* Helpers                                                             */
/* ================================================================== */

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const round = (v: number, dp = 2): number => {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
};
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

export function scenarioDef(id: ScenarioId): ScenarioDef {
  return SCENARIOS[id];
}

/** Default levers for a scenario (a new group before any gate decisions). */
export function defaultLevers(scenario: ScenarioId): PlantLevers {
  return structuredClone({ ...DEFAULT_LEVERS, scenario });
}

export function scenarioDemand(scenario: ScenarioId, multiplier = 1): Record<ProductFamilyId, number> {
  const d = SCENARIOS[scenario].demandPerWeek;
  return { F1: d.F1 * multiplier, F2: d.F2 * multiplier, F3: d.F3 * multiplier, F4: d.F4 * multiplier };
}

export function totalDemand(demand: Record<ProductFamilyId, number>): number {
  return sum(PRODUCT_FAMILY_IDS.map((f) => demand[f]));
}

export function weekMinutes(levers: Pick<PlantLevers, 'shiftPattern'>): number {
  return SHIFTS[levers.shiftPattern].hoursPerWeek * 60;
}

export function minutesPerWorkingDay(levers: Pick<PlantLevers, 'shiftPattern'>): number {
  const s = SHIFTS[levers.shiftPattern];
  return (s.hoursPerWeek * 60) / s.workDaysPerWeek;
}

/** Takt time (minutes per unit) for the plant demand. */
export function taktTimeMin(levers: PlantLevers, demandMultiplier = 1): number {
  return weekMinutes(levers) / totalDemand(scenarioDemand(levers.scenario, demandMultiplier));
}

/** E-Kanban without electronic scanning falls back to two-bin behaviour. */
export function effectivePullMode(levers: Pick<PlantLevers, 'pullMode' | 'traceability'>): PullMode {
  if (levers.pullMode === 'EKanban' && levers.traceability === 'PaperTraveller') return 'TwoBinKanban';
  return levers.pullMode;
}

/* ================================================================== */
/* Validation                                                          */
/* ================================================================== */

function checkRange(errors: string[], label: string, v: number, min: number, max: number, integer: boolean): void {
  if (!Number.isFinite(v) || v < min || v > max) errors.push(`${label} must be between ${min} and ${max} (got ${v}).`);
  else if (integer && !Number.isInteger(v)) errors.push(`${label} must be a whole number (got ${v}).`);
}

export function validateBuffers(buffers: BufferSizes, label = 'Buffer'): string[] {
  const errors: string[] = [];
  for (const b of BUFFER_IDS) {
    checkRange(errors, `${label} ${b}`, buffers[b], LEVER_LIMITS.buffer.min, LEVER_LIMITS.buffer.max, true);
  }
  return errors;
}

/** Full lever validation. Returns a list of plain-English errors (empty = valid). */
export function validateLevers(levers: PlantLevers): string[] {
  const L = LEVER_LIMITS;
  const errors: string[] = [];
  checkRange(errors, 'Transfer batch', levers.transferBatch, L.transferBatch.min, L.transferBatch.max, true);
  checkRange(errors, 'TPM', levers.tpmPercent, L.tpmPercent.min, L.tpmPercent.max, false);
  checkRange(errors, 'Cross-training', levers.crossTrainingPercent, L.crossTrainingPercent.min, L.crossTrainingPercent.max, false);
  checkRange(errors, 'PFD allowance', levers.pfdPercent, L.pfdPercent.min, L.pfdPercent.max, false);
  checkRange(
    errors,
    'Commissioning float',
    levers.commissioningFloatWeeks,
    L.commissioningFloatWeeks.min,
    L.commissioningFloatWeeks.max,
    true,
  );
  checkRange(errors, 'Operators', levers.operators, L.operators.min, L.operators.max, true);
  checkRange(errors, '5S', levers.fiveSPercent, L.fiveSPercent.min, L.fiveSPercent.max, false);
  errors.push(...validateBuffers(levers.buffers));

  if (!SCENARIOS[levers.scenario].allowedFootprints.includes(levers.footprint)) {
    errors.push(`Footprint ${FOOTPRINTS[levers.footprint].label} is not permitted in Scenario ${levers.scenario}.`);
  }
  if (levers.traceability === 'MESSerialised' && !levers.packages.MES) {
    errors.push('MES serialised traceability requires the MES package.');
  }
  errors.push(...validatePfmeaSelections(levers.pfmeaControls, levers.designConcessions, levers.traceability));
  const layout = analyseLayout(levers.layout, levers.footprint);
  errors.push(...layout.errors);
  return errors;
}

export function validatePfmeaSelections(
  controlIds: readonly string[],
  concessionIds: readonly string[],
  traceability: PlantLevers['traceability'],
): string[] {
  const errors: string[] = [];
  for (const id of controlIds) {
    const c = PFMEA_CONTROLS.find((x) => x.id === id);
    if (!c) errors.push(`Unknown PFMEA control ${id}.`);
    else if (c.requiresTraceability && !c.requiresTraceability.includes(traceability)) {
      errors.push(`${c.id} (${c.name}) requires ${c.requiresTraceability.join(' or ')} traceability.`);
    }
  }
  for (const id of concessionIds) {
    if (!DESIGN_CONCESSIONS.some((d) => d.id === id)) errors.push(`Unknown design concession ${id}.`);
  }
  return errors;
}

/* ================================================================== */
/* P&Q typology                                                         */
/* ================================================================== */

/** P&Q (product–quantity) classification by share of weekly volume. */
export function classifyPQ(demand: Record<ProductFamilyId, number>): Record<ProductFamilyId, PQClass> {
  const total = totalDemand(demand);
  const out = {} as Record<ProductFamilyId, PQClass>;
  for (const f of PRODUCT_FAMILY_IDS) {
    const share = total > 0 ? demand[f] / total : 0;
    out[f] = share >= 0.33 ? 'Runner' : share >= 0.2 ? 'Repeater' : 'Stranger';
  }
  return out;
}

/* ================================================================== */
/* PFMEA                                                                */
/* ================================================================== */

/**
 * Action Priority (AIAG-VDA PFMEA style). Severity dominates, then Occurrence,
 * then Detection.
 */
export function actionPriority(s: number, o: number, d: number): ActionPriority {
  const dBand = d >= 7 ? 0 : d >= 5 ? 1 : d >= 2 ? 2 : 3; // 0 = poor detection
  if (s >= 9) {
    if (o >= 6) return 'H';
    if (o >= 4) return dBand === 3 ? 'M' : 'H';
    if (o >= 2) return dBand === 0 ? 'H' : dBand === 1 ? 'M' : 'L';
    return 'L';
  }
  if (s >= 7) {
    if (o >= 8) return 'H';
    if (o >= 6) return dBand === 3 ? 'M' : 'H';
    if (o >= 4) return dBand === 0 ? 'H' : 'M';
    if (o >= 2) return dBand <= 1 ? 'M' : 'L';
    return 'L';
  }
  if (s >= 4) {
    if (o >= 8) return dBand <= 1 ? 'H' : 'M';
    if (o >= 6) return dBand === 3 ? 'L' : 'M';
    if (o >= 4) return dBand === 0 ? 'M' : 'L';
    return 'L';
  }
  if (s >= 2) {
    if (o >= 8) return dBand <= 1 ? 'M' : 'L';
    return 'L';
  }
  return 'L';
}

export interface PfmeaResult {
  rows: PfmeaRow[];
  totalRpn: number;
  maxRpn: number;
  apCounts: Record<ActionPriority, number>;
  internalDefectRate: number;
  escapePpm: number;
}

/**
 * Apply process controls (and package effects) to the PFMEA library.
 * Controls reduce Occurrence and Detection only. Severity is copied unchanged
 * from the product design unless an explicit design concession targets it.
 */
export function evaluatePfmea(
  levers: Pick<PlantLevers, 'pfmeaControls' | 'packages' | 'traceability' | 'designConcessions'>,
): PfmeaResult {
  const rows: PfmeaRow[] = PFMEA_LIBRARY.map((fm) => ({
    ...fm,
    baseSeverity: fm.severity,
    baseOccurrence: fm.occurrence,
    baseDetection: fm.detection,
    severitySource: 'ProductDesign',
    appliedControls: [],
    rpn: 0,
    actionPriority: 'L',
  }));
  const byId = new Map(rows.map((r) => [r.id, r]));

  for (const id of levers.pfmeaControls) {
    const c = PFMEA_CONTROLS.find((x) => x.id === id);
    if (!c) continue;
    if (c.requiresTraceability && !c.requiresTraceability.includes(levers.traceability)) continue;
    for (const t of c.targets) {
      const row = byId.get(t);
      if (!row) continue;
      row.occurrence = Math.max(1, row.occurrence - c.reduceO);
      row.detection = Math.max(1, row.detection - c.reduceD);
      row.appliedControls.push(c.id);
    }
  }
  for (const pkg of MAJOR_PACKAGES) {
    if (!levers.packages[pkg]) continue;
    for (const eff of PACKAGE_PFMEA_EFFECTS[pkg] ?? []) {
      const row = byId.get(eff.target);
      if (!row) continue;
      row.occurrence = Math.max(1, row.occurrence - eff.reduceO);
      row.detection = Math.max(1, row.detection - eff.reduceD);
      row.appliedControls.push(pkg);
    }
  }
  for (const id of levers.designConcessions) {
    const dc = DESIGN_CONCESSIONS.find((x) => x.id === id);
    const row = dc ? byId.get(dc.target) : undefined;
    if (!dc || !row) continue;
    row.severity = dc.newSeverity;
    row.severitySource = 'DesignConcession';
    row.appliedControls.push(dc.id);
  }

  let internalDefectRate = 0;
  let escapeRate = 0;
  const apCounts: Record<ActionPriority, number> = { H: 0, M: 0, L: 0 };
  for (const r of rows) {
    r.rpn = r.severity * r.occurrence * r.detection;
    r.actionPriority = actionPriority(r.severity, r.occurrence, r.detection);
    apCounts[r.actionPriority]++;
    const occ = PFMEA_PHYSICS.defectRatePerO * r.occurrence;
    internalDefectRate += occ;
    escapeRate += occ * PFMEA_PHYSICS.escapeCoefficient * (r.detection / 10) ** 2;
  }
  return {
    rows,
    totalRpn: sum(rows.map((r) => r.rpn)),
    maxRpn: Math.max(...rows.map((r) => r.rpn)),
    apCounts,
    internalDefectRate,
    escapePpm: escapeRate * 1e6,
  };
}

/* ================================================================== */
/* Quality (RFT, night-shift drift, fatigue)                            */
/* ================================================================== */

export interface QualityResult {
  rft: number;
  internalDefectRate: number;
  nightDrift: number;
  nightMitigation: number;
  fatigueLoss: number;
  escapePpm: number;
  pfmea: PfmeaResult;
}

export function assemblyAllowanceNeed(levers: Pick<PlantLevers, 'ergonomicAssists'>): number {
  return levers.ergonomicAssists ? ASSEMBLY.truePfdNeedWithAssists : ASSEMBLY.truePfdNeed;
}

export function computeQuality(levers: PlantLevers, year = 1): QualityResult {
  const pfmea = evaluatePfmea(levers);
  const shift = SHIFTS[levers.shiftPattern];
  const ct = levers.crossTrainingPercent / 100;
  const nightMitigation = clamp(
    (levers.packages.PokaYoke ? 0.35 : 0) +
      (levers.packages.MES ? 0.15 : 0) +
      AUTOMATION[levers.automation].nightMitigation +
      0.2 * ct +
      0.1 * (levers.fiveSPercent / 100),
    0,
    0.9,
  );
  const nightDrift = shift.nightShare * 0.06 * (1 - nightMitigation);
  const fatigueLoss =
    Math.max(0, assemblyAllowanceNeed(levers) - levers.pfdPercent / 100) * 100 * ASSEMBLY.fatigueRftLossPerPoint;
  const day1Rft = clamp(
    0.995 - pfmea.internalDefectRate - nightDrift - fatigueLoss + AUTOMATION[levers.automation].qualityBonus,
    0.5,
    0.999,
  );
  // Through-life learning: defects fall each year, faster with a cross-trained workforce.
  const learning = 0.1 + 0.15 * ct;
  const rft = 1 - (1 - day1Rft) * Math.max(0.5, 1 - learning * (year - 1));
  return {
    rft,
    internalDefectRate: pfmea.internalDefectRate,
    nightDrift,
    nightMitigation,
    fatigueLoss,
    escapePpm: pfmea.escapePpm,
    pfmea,
  };
}

/* ================================================================== */
/* Yamazumi (Cell 3 line balance)                                       */
/* ================================================================== */

export interface YamazumiResult {
  operators: number;
  taktMin: number;
  operatorLoadsMin: number[];
  operatorElements: string[][];
  maxLoadMin: number;
  balanceEfficiency: number;
  meetsTakt: boolean;
}

/**
 * Balance the Cell 3 assembly work elements across 2–5 operators (reference
 * product, standard time including PFD allowance). Cross-training lets
 * operators share elements, recovering part of the balance loss.
 */
export function yamazumi(levers: PlantLevers, demandMultiplier = 1): YamazumiResult {
  const ops = clamp(Math.round(levers.operators), LEVER_LIMITS.operators.min, LEVER_LIMITS.operators.max);
  const allowance = 1 + Math.max(levers.pfdPercent / 100, assemblyAllowanceNeed(levers));
  const factor =
    allowance *
    (levers.localFixtures ? ASSEMBLY.localFixtureFactor : 1) *
    (levers.ergonomicAssists ? ASSEMBLY.ergonomicFactor : 1) *
    AUTOMATION[levers.automation].assemblyFactor;
  const target = ASSEMBLY_REFERENCE_MIN / ops;
  const loads = new Array<number>(ops).fill(0);
  const elements: string[][] = Array.from({ length: ops }, () => []);
  let cum = 0;
  for (const el of ASSEMBLY_ELEMENTS) {
    const op = Math.min(ops - 1, Math.floor((cum + el.minutes / 2) / target));
    loads[op] = (loads[op] ?? 0) + el.minutes;
    elements[op]?.push(el.id);
    cum += el.minutes;
  }
  const rawMax = Math.max(...loads);
  const rawEff = ASSEMBLY_REFERENCE_MIN / (ops * rawMax);
  const ct = levers.crossTrainingPercent / 100;
  const balanceEfficiency = rawEff + (1 - rawEff) * 0.5 * ct;
  const maxLoadMin = (ASSEMBLY_REFERENCE_MIN / (ops * balanceEfficiency)) * factor;
  const taktMin = taktTimeMin(levers, demandMultiplier);
  return {
    operators: ops,
    taktMin,
    operatorLoadsMin: loads.map((l) => l * factor),
    operatorElements: elements,
    maxLoadMin,
    balanceEfficiency,
    meetsTakt: maxLoadMin <= taktMin,
  };
}

/* ================================================================== */
/* Station model — multiplicative plant equations                       */
/* ================================================================== */

export interface StationModel {
  station: StationId;
  plannedAvailability: number;
  breakdownAvailability: number;
  availability: number;
  performance: number;
  mttrMin: number;
  /** Effective time per unit for each family (minutes of running time). */
  unitTimeMin: Record<ProductFamilyId, number>;
  setupMin: number;
  availableMinPerWeek: number;
  loadMinPerWeek: number;
  utilisation: number;
  oee: number;
}

export interface PlantModel {
  levers: PlantLevers;
  demand: Record<ProductFamilyId, number>;
  totalDemand: number;
  weekMin: number;
  stations: Record<StationId, StationModel>;
  quality: QualityResult;
  yamazumi: YamazumiResult;
  bottleneck: StationId;
  maxUtilisation: number;
  plantOee: number;
}

function machineAvailability(levers: PlantLevers): { planned: number; breakdown: number } {
  const tpm = levers.tpmPercent / 100;
  const base = PROVENANCES[levers.provenance].baseAvailability * AUTOMATION[levers.automation].availabilityFactor;
  return { planned: 1 - tpm, breakdown: 1 - (1 - base) * Math.exp(-tpm / 0.05) };
}

/** Build the deterministic multiplicative plant model (A × P × Q per station). */
export function buildPlantModel(levers: PlantLevers, demandMultiplier = 1, yearForQuality = 1): PlantModel {
  const scenario = SCENARIOS[levers.scenario];
  const demand = scenarioDemand(levers.scenario, demandMultiplier);
  const total = totalDemand(demand);
  const weekMin = weekMinutes(levers);
  const quality = computeQuality(levers, yearForQuality);
  const yz = yamazumi(levers, demandMultiplier);
  const batch = levers.transferBatch;
  const smed = levers.packages.SMED ? SMED_SETUP_FACTOR : 1;
  const prov = PROVENANCES[levers.provenance];
  const auto = AUTOMATION[levers.automation];
  const machine = machineAvailability(levers);
  const performance = Math.min(0.99, (0.82 + 0.13 * (levers.fiveSPercent / 100)) * auto.performanceFactor);
  const reworkFactor = 1 + 0.6 * (1 - quality.rft);
  const ct = levers.crossTrainingPercent / 100;

  const stations = {} as Record<StationId, StationModel>;
  for (const s of STATION_IDS) {
    let planned: number;
    let breakdown: number;
    let perf: number;
    let mttr: number;
    const unitTime = {} as Record<ProductFamilyId, number>;
    if (s === 'ZoneC') {
      planned = 0.96;
      breakdown = MONUMENT.availability / 0.96;
      perf = MONUMENT.performance;
      mttr = MONUMENT.mttrMin;
      for (const f of PRODUCT_FAMILY_IDS) unitTime[f] = PRODUCT_FAMILIES[f].unitTimeMin.ZoneC / perf;
    } else if (s === 'Cell3') {
      planned = ASSEMBLY.toolingAvailability;
      breakdown = 1 - scenario.absenteeism * (1 - 0.8 * ct);
      perf = 1;
      mttr = 30;
      const cellCycleRef = yz.maxLoadMin; // reference product bottleneck operator time
      for (const f of PRODUCT_FAMILY_IDS) {
        unitTime[f] = cellCycleRef * (PRODUCT_FAMILIES[f].assemblyWorkContentMin / ASSEMBLY_REFERENCE_MIN);
      }
    } else {
      planned = machine.planned;
      breakdown = machine.breakdown;
      perf = performance;
      mttr = prov.mttrMin;
      for (const f of PRODUCT_FAMILY_IDS) {
        unitTime[f] = (PRODUCT_FAMILIES[f].unitTimeMin[s] * prov.cycleFactor * auto.cycleFactor) / perf;
      }
    }
    const setupMin = STATION_SETUP_MIN[s] * (s === 'ZoneC' ? 1 : smed);
    let load = 0;
    for (const f of PRODUCT_FAMILY_IDS) {
      if (unitTime[f] <= 0) continue;
      load += demand[f] * unitTime[f] + (demand[f] / batch) * setupMin;
    }
    if (s === 'Cell3' || s === 'Cell4') load *= reworkFactor;
    const availability = planned * breakdown;
    const availableMinPerWeek = weekMin * availability;
    stations[s] = {
      station: s,
      plannedAvailability: planned,
      breakdownAvailability: breakdown,
      availability,
      performance: perf,
      mttrMin: mttr,
      unitTimeMin: unitTime,
      setupMin,
      availableMinPerWeek,
      loadMinPerWeek: load,
      utilisation: load / availableMinPerWeek,
      oee: availability * perf * quality.rft,
    };
  }
  let bottleneck: StationId = 'Cell1';
  for (const s of STATION_IDS) if (stations[s].utilisation > stations[bottleneck].utilisation) bottleneck = s;
  const machineStations: StationId[] = ['Cell1', 'Cell2', 'Cell4'];
  const plantOee = sum(machineStations.map((s) => stations[s].oee)) / machineStations.length;
  return {
    levers,
    demand,
    totalDemand: total,
    weekMin,
    stations,
    quality,
    yamazumi: yz,
    bottleneck,
    maxUtilisation: stations[bottleneck].utilisation,
    plantOee,
  };
}

/* ================================================================== */
/* G1 — Current-state VSM & diagnostic assessment                       */
/* ================================================================== */

export interface VsmResult {
  utilisationPct: Record<StationId, number>;
  bottleneck: StationId;
  bottleneckUtilisationPct: number;
}

/** Current-state value stream (legacy plant) used for the G1 bottleneck study. */
export function currentStateVSM(scenario: ScenarioId): VsmResult {
  const model = buildPlantModel(structuredClone({ ...CURRENT_STATE_LEVERS, scenario }));
  const utilisationPct = {} as Record<StationId, number>;
  for (const s of STATION_IDS) utilisationPct[s] = round(model.stations[s].utilisation * 100, 1);
  return { utilisationPct, bottleneck: model.bottleneck, bottleneckUtilisationPct: utilisationPct[model.bottleneck] };
}

export interface G1Assessment {
  typologyCorrect: number;
  typologyExpected: Record<ProductFamilyId, PQClass>;
  bottleneckStationCorrect: boolean;
  bottleneckUtilisationWithin3Pts: boolean;
  vsm: VsmResult;
}

export function assessG1(
  scenario: ScenarioId,
  answer: { pqTypology: Record<ProductFamilyId, PQClass>; vsmBottleneck: { station: StationId; utilisationPct: number } },
): G1Assessment {
  const expected = classifyPQ(scenarioDemand(scenario));
  const vsm = currentStateVSM(scenario);
  return {
    typologyCorrect: PRODUCT_FAMILY_IDS.filter((f) => answer.pqTypology[f] === expected[f]).length,
    typologyExpected: expected,
    bottleneckStationCorrect: answer.vsmBottleneck.station === vsm.bottleneck,
    bottleneckUtilisationWithin3Pts: Math.abs(answer.vsmBottleneck.utilisationPct - vsm.bottleneckUtilisationPct) <= 3,
    vsm,
  };
}

/* ================================================================== */
/* Layout — clash detection, travel and the whole-factory mirror         */
/* ================================================================== */

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function manhattan(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Convert a point local to a cell (drill-down view) into plant coordinates. */
export function cellToPlant(cell: CellLayout, p: Point): Point {
  return { x: cell.x + p.x, y: cell.y + p.y };
}

/** Convert a plant coordinate into a cell's local frame (mirror of `cellToPlant`). */
export function plantToCell(cell: CellLayout, p: Point): Point {
  return { x: p.x - cell.x, y: p.y - cell.y };
}

/** Path inside a cell: in-dock → each station in order → out-dock (metres). */
export function intraCellTravel(cell: CellLayout): number {
  const pts = [cell.inDock, ...cell.stations, cell.outDock];
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += manhattan(pts[i - 1] as Point, pts[i] as Point);
  return d;
}

function zoneDocks(layout: LayoutPlan, zone: ZoneId): { in: Point; out: Point; internal: number } {
  if (zone === 'A') return { in: ZONE_A_OUT_DOCK, out: ZONE_A_OUT_DOCK, internal: 0 };
  if (zone === 'C') return { in: ZONE_C_IN_DOCK, out: ZONE_C_OUT_DOCK, internal: ZONE_C_INTERNAL_TRAVEL_M };
  const cellId = ZONES[zone].cell as CellId;
  const cell = layout.cells[cellId];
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

/** Check a layout on the chosen floorplan: bounds, clashes, exclusion zone and travel. */
export function analyseLayout(layout: LayoutPlan, footprint: FootprintTier): LayoutAnalysis {
  const fp = FOOTPRINTS[footprint];
  const errors: string[] = [];
  const clashes: string[] = [];
  const fixed: { name: string; rect: Rect }[] = [
    { name: 'Zone A goods-in', rect: ZONE_A_RECT },
    { name: 'Zone C monument', rect: ZONE_C_RECT },
    { name: 'Zone C high-temperature exclusion zone', rect: ZONE_C_EXCLUSION },
  ];
  for (const id of CELL_IDS) {
    const c = layout.cells[id];
    if (c.x < 0 || c.y < 0 || c.x + c.w > fp.widthM || c.y + c.h > fp.depthM) {
      errors.push(`${id} lies outside the ${fp.label} floorplan.`);
    }
    for (const p of [c.inDock, c.outDock, ...c.stations]) {
      if (p.x < 0 || p.y < 0 || p.x > c.w || p.y > c.h) {
        errors.push(`${id} has a dock or station outside its own cell boundary.`);
        break;
      }
    }
    for (const f of fixed) {
      if (rectsOverlap(c, f.rect)) clashes.push(`${id} clashes with ${f.name}.`);
    }
  }
  for (let i = 0; i < CELL_IDS.length; i++) {
    for (let j = i + 1; j < CELL_IDS.length; j++) {
      const a = CELL_IDS[i] as CellId;
      const b = CELL_IDS[j] as CellId;
      if (rectsOverlap(layout.cells[a], layout.cells[b])) clashes.push(`${a} clashes with ${b}.`);
    }
  }

  const legKey = new Map<string, LayoutLeg>();
  const perFamilyM = {} as Record<ProductFamilyId, number>;
  const perFamilyInterCellM = {} as Record<ProductFamilyId, number>;
  for (const f of PRODUCT_FAMILY_IDS) {
    const route = PRODUCT_FAMILIES[f].route;
    let inter = 0;
    let intra = 0;
    for (let i = 0; i < route.length; i++) {
      const z = route[i] as ZoneId;
      const docks = zoneDocks(layout, z);
      intra += docks.internal;
      if (i > 0) {
        const prev = route[i - 1] as ZoneId;
        const d = manhattan(zoneDocks(layout, prev).out, docks.in);
        inter += d;
        legKey.set(`${prev}-${z}`, { from: prev, to: z, distanceM: d });
      }
    }
    perFamilyM[f] = inter + intra;
    perFamilyInterCellM[f] = inter;
  }
  const legs = [...legKey.values()];
  const maxLegM = Math.max(...legs.map((l) => l.distanceM));
  const travelOk = maxLegM <= MAX_INTER_CELL_TRAVEL_M;
  if (!travelOk) {
    errors.push(`Longest inter-cell move is ${round(maxLegM, 1)} m (limit ${MAX_INTER_CELL_TRAVEL_M} m).`);
  }
  errors.push(...clashes);
  return { valid: errors.length === 0, errors, clashes, legs, maxLegM, travelOk, perFamilyM, perFamilyInterCellM };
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

export function bufferAreaM2(levers: Pick<PlantLevers, 'buffers' | 'pullMode'>): number {
  let a = 0;
  for (const b of BUFFER_IDS) {
    const units = levers.buffers[b] + (levers.pullMode === 'Push' ? BUFFER_AREA.pushOverflowUnits : 0);
    if (units > 0) a += BUFFER_AREA.baseM2 + BUFFER_AREA.perUnitM2 * units;
  }
  return a;
}

export function floorArea(levers: PlantLevers): FloorAreaBreakdown {
  const fp = FOOTPRINTS[levers.footprint];
  const fixedZonesM2 = ZONE_A_RECT.w * ZONE_A_RECT.h + ZONE_C_EXCLUSION.w * ZONE_C_EXCLUSION.h;
  const cellsM2 = sum(CELL_IDS.map((c) => levers.layout.cells[c].w * levers.layout.cells[c].h));
  const buffersM2 = bufferAreaM2(levers);
  const aislesM2 = AISLE_FACTOR * (cellsM2 + buffersM2);
  const consumedM2 = fixedZonesM2 + cellsM2 + buffersM2 + aislesM2 + SERVICES_AREA_M2;
  return {
    bayAreaM2: fp.areaM2,
    usableAreaM2: fp.areaM2 * USABLE_FLOOR_FRACTION,
    fixedZonesM2,
    cellsM2,
    buffersM2,
    aislesM2,
    servicesM2: SERVICES_AREA_M2,
    consumedM2,
  };
}

export interface FloorplanMirror {
  footprint: FootprintTier;
  floorplanLabel: string;
  area: FloorAreaBreakdown;
  floorUtilisationPct: number;
  headroomM2: number;
  headroomPct: number;
  spaghettiMPerUnit: number;
  materialHandlingMPerUnit: number;
  perFamilyM: Record<ProductFamilyId, number>;
  maxLegM: number;
  travelOk: boolean;
  clashes: string[];
  valid: boolean;
  growthHeadroom: { year: 1 | 2 | 3; headroomPct: number; fits: boolean }[];
}

/**
 * Whole-factory mirror of the cell drill-down: coordinates inside Cells 1–4
 * drive plant spaghetti distance, floor area consumed vs. the chosen bay and
 * the Year 1–3 expansion headroom.
 */
export function computeFloorplanMirror(levers: PlantLevers): FloorplanMirror {
  const layout = analyseLayout(levers.layout, levers.footprint);
  const area = floorArea(levers);
  const demand = scenarioDemand(levers.scenario);
  const total = totalDemand(demand);
  let spaghetti = 0;
  let handling = 0;
  for (const f of PRODUCT_FAMILY_IDS) {
    const w = demand[f] / total;
    spaghetti += w * layout.perFamilyM[f];
    const intra = layout.perFamilyM[f] - layout.perFamilyInterCellM[f];
    handling += w * ((2 * layout.perFamilyInterCellM[f]) / levers.transferBatch + intra);
  }
  const tl = throughLifeTrajectory(levers);
  return {
    footprint: levers.footprint,
    floorplanLabel: FOOTPRINTS[levers.footprint].label,
    area,
    floorUtilisationPct: (area.consumedM2 / area.bayAreaM2) * 100,
    headroomM2: area.usableAreaM2 - area.consumedM2,
    headroomPct: ((area.usableAreaM2 - area.consumedM2) / area.bayAreaM2) * 100,
    spaghettiMPerUnit: spaghetti,
    materialHandlingMPerUnit: handling,
    perFamilyM: layout.perFamilyM,
    maxLegM: layout.maxLegM,
    travelOk: layout.travelOk,
    clashes: layout.clashes,
    valid: layout.valid,
    growthHeadroom: tl.years.map((y) => ({ year: y.year, headroomPct: y.headroomPct, fits: y.fits })),
  };
}

/* ================================================================== */
/* Cost model                                                          */
/* ================================================================== */

export interface CostBreakdown {
  machinesGBP: number;
  footprintGBP: number;
  packagesGBP: number;
  traceabilityGBP: number;
  buffersGBP: number;
  pfmeaControlsGBP: number;
  designConcessionsGBP: number;
  trainingGBP: number;
  tpmGBP: number;
  fiveSGBP: number;
  ergonomicsAndFixturesGBP: number;
  commissioningFloatGBP: number;
  penaltiesGBP: number;
  totalGBP: number;
  budgetGBP: number;
  varianceGBP: number;
}

export function machineCapexGBP(levers: Pick<PlantLevers, 'provenance' | 'automation'>): number {
  const m = PROVENANCES[levers.provenance].capexMultiplier * AUTOMATION[levers.automation].capexMultiplier;
  return sum(CELL_IDS.map((c) => CELL_BASE_CAPEX[c])) * m;
}

export function computeCost(levers: PlantLevers): CostBreakdown {
  const machinesGBP = machineCapexGBP(levers);
  const footprintGBP = FOOTPRINTS[levers.footprint].costGBP;
  const packagesGBP = sum(MAJOR_PACKAGES.filter((p) => levers.packages[p]).map((p) => PACKAGE_COSTS[p].costGBP));
  const traceabilityGBP = TRACEABILITY_COSTS[levers.traceability];
  const buffersGBP = sum(BUFFER_IDS.map((b) => levers.buffers[b])) * UNIT_COSTS.bufferRackPerUnitGBP;
  const pfmeaControlsGBP = sum(
    levers.pfmeaControls.map((id) => PFMEA_CONTROLS.find((c) => c.id === id)?.costGBP ?? 0),
  );
  const designConcessionsGBP = sum(
    levers.designConcessions.map((id) => DESIGN_CONCESSIONS.find((d) => d.id === id)?.costGBP ?? 0),
  );
  const trainingGBP = levers.crossTrainingPercent * UNIT_COSTS.crossTrainingPerPctGBP;
  const tpmGBP = levers.tpmPercent * UNIT_COSTS.tpmPerPctGBP;
  const fiveSGBP = levers.fiveSPercent * UNIT_COSTS.fiveSPerPctGBP;
  const ergonomicsAndFixturesGBP =
    (levers.ergonomicAssists ? UNIT_COSTS.ergonomicAssistsGBP : 0) +
    (levers.localFixtures ? UNIT_COSTS.localFixturesGBP : 0);
  const commissioningFloatGBP = levers.commissioningFloatWeeks * UNIT_COSTS.commissioningFloatPerWeekGBP;
  const penaltiesGBP = levers.penalties.costGBP;
  const totalGBP =
    machinesGBP +
    footprintGBP +
    packagesGBP +
    traceabilityGBP +
    buffersGBP +
    pfmeaControlsGBP +
    designConcessionsGBP +
    trainingGBP +
    tpmGBP +
    fiveSGBP +
    ergonomicsAndFixturesGBP +
    commissioningFloatGBP +
    penaltiesGBP;
  const budgetGBP = SCENARIOS[levers.scenario].budgetGBP;
  return {
    machinesGBP,
    footprintGBP,
    packagesGBP,
    traceabilityGBP,
    buffersGBP,
    pfmeaControlsGBP,
    designConcessionsGBP,
    trainingGBP,
    tpmGBP,
    fiveSGBP,
    ergonomicsAndFixturesGBP,
    commissioningFloatGBP,
    penaltiesGBP,
    totalGBP,
    budgetGBP,
    varianceGBP: budgetGBP - totalGBP,
  };
}

/** Conversion cost per unit shipped (labour + depreciation), £. */
export function unitConversionCostGBP(levers: PlantLevers, unitsShippedPerWeek: number): number {
  const shift = SHIFTS[levers.shiftPattern];
  const lf = AUTOMATION[levers.automation].labourFactor;
  const heads =
    (BASE_HEADS_PER_SHIFT.Cell1 + BASE_HEADS_PER_SHIFT.Cell2 + BASE_HEADS_PER_SHIFT.Cell4) * lf +
    BASE_HEADS_PER_SHIFT.ZoneC +
    BASE_HEADS_PER_SHIFT.materialHandling +
    levers.operators;
  const labour = heads * shift.hoursPerWeek * UNIT_COSTS.labourRatePerHourGBP * shift.labourPremium;
  const depreciation = machineCapexGBP(levers) / UNIT_COSTS.depreciationWeeks;
  return unitsShippedPerWeek > 0 ? (labour + depreciation) / unitsShippedPerWeek : Infinity;
}

/* ================================================================== */
/* Milestone Gantt (Wk 0–28+) and schedule Monte Carlo                  */
/* ================================================================== */

export interface GanttTask {
  id: string;
  name: string;
  gate: string;
  startWk: number;
  endWk: number;
  critical: boolean;
}

export interface GanttResult {
  tasks: GanttTask[];
  /** SOP week before commissioning float. */
  preFloatWeek: number;
  sopWeek: number;
  deadlineWeek: number;
  slackWeeks: number;
  machineLeadWeeks: number;
}

export function machineLeadWeeks(levers: PlantLevers): number {
  return (
    PROVENANCES[levers.provenance].leadTimeWeeks +
    AUTOMATION[levers.automation].extraLeadWeeks +
    SCENARIOS[levers.scenario].machineLeadExtraWeeks
  );
}

function integrationWeeks(levers: PlantLevers): number {
  const pkg = MAJOR_PACKAGES.filter((p) => levers.packages[p]).map((p) => PACKAGE_COSTS[p].implementWeeks);
  const ctrl = levers.pfmeaControls.map((id) => PFMEA_CONTROLS.find((c) => c.id === id)?.weeks ?? 0);
  const dc = levers.designConcessions.map((id) => DESIGN_CONCESSIONS.find((d) => d.id === id)?.weeks ?? 0);
  const training = Math.ceil((levers.crossTrainingPercent / 100) * PROGRAMME.maxCrossTrainingWeeks);
  return Math.max(0, ...pkg, ...ctrl, ...dc, training);
}

export function buildGantt(levers: PlantLevers): GanttResult {
  const P = PROGRAMME;
  const lead = machineLeadWeeks(levers);
  const fat = levers.packages.FATExpediting ? P.fatWeeksExpedited : P.fatWeeks;
  const fp = FOOTPRINTS[levers.footprint];
  const g1End = P.defineWeeks;
  const g2End = g1End + P.evaluateWeeks;
  const leadEnd = g2End + lead;
  const fatEnd = leadEnd + fat;
  const siteEnd = g2End + P.sitePrepWeeks;
  const installStart = Math.max(fatEnd, siteEnd);
  const installEnd = installStart + P.installWeeks + fp.weeks;
  const integEnd = installEnd + integrationWeeks(levers);
  const penaltyEnd = integEnd + levers.penalties.weeks;
  const commEnd = penaltyEnd + P.commissionFaiWeeks;
  const sopWeek = commEnd + levers.commissioningFloatWeeks;
  const machineCritical = fatEnd >= siteEnd;
  const tasks: GanttTask[] = [
    { id: 'G1', name: 'G1 Define — charter, scenario, VSM', gate: 'G1', startWk: 0, endWk: g1End, critical: true },
    { id: 'G2', name: 'G2 Evaluate — machine RFQ & footprint lock', gate: 'G2', startWk: g1End, endWk: g2End, critical: true },
    { id: 'LEAD', name: 'Machine build lead time', gate: 'G3', startWk: g2End, endWk: leadEnd, critical: machineCritical },
    { id: 'FAT', name: 'Factory acceptance test (supplier)', gate: 'G4', startWk: leadEnd, endWk: fatEnd, critical: machineCritical },
    { id: 'SITE', name: 'Site preparation & services', gate: 'G3', startWk: g2End, endWk: siteEnd, critical: !machineCritical },
    {
      id: 'INSTALL',
      name: fp.weeks > 0 ? `Install & ${fp.label} tie-in` : 'Install & connect',
      gate: 'G5',
      startWk: installStart,
      endWk: installEnd,
      critical: true,
    },
    {
      id: 'INTEGRATE',
      name: 'Packages, PFMEA controls & cross-training',
      gate: 'G5',
      startWk: installEnd,
      endWk: integEnd,
      critical: true,
    },
  ];
  if (levers.penalties.weeks > 0) {
    tasks.push({
      id: 'PENALTY',
      name: 'Post-freeze change rework',
      gate: 'G5',
      startWk: integEnd,
      endWk: penaltyEnd,
      critical: true,
    });
  }
  tasks.push(
    { id: 'COMMISSION', name: 'Commissioning, FAI & PPAP', gate: 'G5', startWk: penaltyEnd, endWk: commEnd, critical: true },
    {
      id: 'FLOAT',
      name: 'Commissioning float (run-at-rate)',
      gate: 'G5',
      startWk: commEnd,
      endWk: sopWeek,
      critical: true,
    },
    { id: 'SOP', name: 'Start of production / G6 handover', gate: 'G6', startWk: sopWeek, endWk: sopWeek, critical: true },
  );
  const deadlineWeek = SCENARIOS[levers.scenario].deadlineWeek;
  return { tasks, preFloatWeek: commEnd, sopWeek, deadlineWeek, slackWeeks: deadlineWeek - sopWeek, machineLeadWeeks: lead };
}

export interface ScheduleMonteCarlo {
  runs: number;
  sopWeek: PercentileBand;
  onTimeProbability: number;
  meanFloatConsumedWeeks: number;
}

/**
 * Schedule Monte Carlo. Machine lead, install and commissioning overruns are
 * sampled; commissioning float absorbs overrun before the SOP date moves.
 */
export function scheduleMonteCarlo(levers: PlantLevers, runs = 500, seed = 4321): ScheduleMonteCarlo {
  const g = buildGantt(levers);
  const prov = PROVENANCES[levers.provenance];
  const sc = SCENARIOS[levers.scenario];
  const sigma = prov.leadTimeSigma * sc.leadSigmaMultiplier * (levers.packages.FATExpediting ? 0.7 : 1);
  const rng = createRng(seed);
  const sops: number[] = [];
  let onTime = 0;
  let floatConsumed = 0;
  const float = levers.commissioningFloatWeeks;
  for (let r = 0; r < runs; r++) {
    const leadActual = g.machineLeadWeeks * Math.exp(sigma * rng.normal() - (sigma * sigma) / 2);
    const leadOverrun = Math.max(0, leadActual - g.machineLeadWeeks);
    const installOverrun = Math.max(0, 0.3 + 0.5 * rng.normal());
    const commissionOverrun = Math.max(0, 0.2 + 0.4 * prov.rampRisk * rng.normal());
    const overrun = leadOverrun + installOverrun + commissionOverrun;
    const sop = g.preFloatWeek + Math.max(overrun, float);
    floatConsumed += Math.min(overrun, float);
    sops.push(sop);
    if (sop <= g.deadlineWeek) onTime++;
  }
  return {
    runs,
    sopWeek: band(sops),
    onTimeProbability: onTime / runs,
    meanFloatConsumedWeeks: runs > 0 ? floatConsumed / runs : 0,
  };
}

/** Day-1 ramp-up capacity loss; commissioning float and premium machines reduce it. */
export function rampLoss(levers: PlantLevers): number {
  return 0.12 * PROVENANCES[levers.provenance].rampRisk * Math.exp(-levers.commissioningFloatWeeks / 2);
}

/* ================================================================== */
/* Deterministic plant KPIs (Day-1 SQCDP)                               */
/* ================================================================== */

export interface PlantKpis {
  demandPerWeek: number;
  throughputPerWeek: number;
  capacityCoverage: number;
  bottleneck: StationId;
  bottleneckUtilisationPct: number;
  utilisationPct: Record<StationId, number>;
  plantOeePct: number;
  rftPct: number;
  otifPct: number;
  leadTimeDays: number;
  escapePpm: number;
  unitCostGBP: number;
  taktMin: number;
  wipUnits: number;
  rampLossPct: number;
}

function bufferSlots(levers: PlantLevers, b: 'B2' | 'B3' | 'B4'): number {
  const units = levers.buffers[b] + (levers.pullMode === 'Push' ? BUFFER_AREA.pushOverflowUnits : 0);
  return Math.floor(units / levers.transferBatch);
}

/** Deterministic Day-1 (or Year-N) SQCDP evaluation. */
export function evaluatePlant(
  levers: PlantLevers,
  opts: { demandMultiplier?: number; year?: number; includeRampLoss?: boolean } = {},
): PlantKpis {
  const dm = opts.demandMultiplier ?? 1;
  const model = buildPlantModel(levers, dm, opts.year ?? 1);
  const sc = SCENARIOS[levers.scenario];
  const ramp = opts.includeRampLoss === false ? 0 : rampLoss(levers);
  const maxUtil = model.maxUtilisation / (1 - ramp);
  const coverage = Math.min(1, 1 / maxUtil);
  const throughput = model.totalDemand * coverage;
  const rft = model.quality.rft;
  const mode = effectivePullMode(levers);
  const pull = PULL[mode];
  const strangerShare = model.demand.F4 / model.totalDemand;
  const pullFactor = pull.otifFactor * (1 - pull.strangerPenalty * strangerShare);
  const variability = sc.variabilityCv / 0.25;
  const bufferExposure =
    (['B2', 'B3', 'B4'] as const).reduce((acc, b) => acc + 1 / (1 + bufferSlots(levers, b)), 0) / 3;
  const bufferLoss = 0.08 * variability * bufferExposure;
  const supplyLoss = sc.supplyLateProbability * 0.25 * Math.exp(-levers.buffers.B1 / 6);
  const queueRisk = clamp((maxUtil - 0.88) * 1.5, 0, 0.6);
  const reworkLoss = (1 - rft) * 0.3;

  // Lead time — Kingman/VUT per station plus kanban stock residence.
  const takt = model.weekMin / model.totalDemand;
  const vutFactor = (sc.orderArrivalCv2 + sc.variabilityCv ** 2) / 2;
  let flowMin = 0;
  for (const s of STATION_IDS) {
    const st = model.stations[s];
    const batchesPerWeek = sum(
      PRODUCT_FAMILY_IDS.filter((f) => st.unitTimeMin[f] > 0).map((f) => model.demand[f] / levers.transferBatch),
    );
    if (batchesPerWeek <= 0) continue;
    const te = st.loadMinPerWeek / batchesPerWeek / st.availability;
    const u = Math.min(0.97, st.utilisation / (1 - ramp));
    flowMin += te + vutFactor * (u / (1 - u)) * te * pull.queueFactor;
  }
  let stockUnits = 0;
  for (const b of BUFFER_IDS) {
    stockUnits +=
      pull.bufferFill * levers.buffers[b] + (levers.pullMode === 'Push' ? BUFFER_AREA.pushOverflowUnits : 0);
  }
  flowMin += stockUnits * takt;
  const leadTimeDays = flowMin / minutesPerWorkingDay(levers);
  const leadPenalty = clamp(((leadTimeDays - sc.charter.leadTimeTargetDays) / sc.charter.leadTimeTargetDays) * 0.3, 0, 0.5);
  const otif =
    coverage *
    pullFactor *
    (1 - bufferLoss) *
    (1 - supplyLoss) *
    (1 - queueRisk) *
    (1 - reworkLoss) *
    (1 - leadPenalty) *
    (1 - ramp * 0.5);
  const utilisationPct = {} as Record<StationId, number>;
  for (const s of STATION_IDS) utilisationPct[s] = model.stations[s].utilisation * 100;
  return {
    demandPerWeek: model.totalDemand,
    throughputPerWeek: throughput,
    capacityCoverage: coverage,
    bottleneck: model.bottleneck,
    bottleneckUtilisationPct: model.maxUtilisation * 100,
    utilisationPct,
    plantOeePct: model.plantOee * 100,
    rftPct: rft * 100,
    otifPct: otif * 100,
    leadTimeDays,
    escapePpm: model.quality.escapePpm,
    unitCostGBP: unitConversionCostGBP(levers, throughput),
    taktMin: takt,
    wipUnits: (flowMin / model.weekMin) * throughput,
    rampLossPct: ramp * 100,
  };
}

/* ================================================================== */
/* Hidden risks (revealed at G6)                                        */
/* ================================================================== */

export interface HiddenRiskOutcome {
  id: string;
  title: string;
  description: string;
  triggered: boolean;
  pointsLost: number;
  explanation: string;
}

export function evaluateHiddenRisk(levers: PlantLevers, headroomYear2Pct?: number, npiFits?: boolean): HiddenRiskOutcome {
  const sc = SCENARIOS[levers.scenario];
  const r = sc.hiddenRisk;
  let triggered = false;
  let points = 0;
  let explanation = 'Risk did not affect this plant.';
  switch (levers.scenario) {
    case 'A':
      triggered = levers.provenance === 'UKR' && levers.tpmPercent < 8;
      points = 8;
      if (triggered) explanation = 'Rebuilt machines with TPM below 8% suffered extended spindle outages.';
      break;
    case 'B':
      triggered =
        (levers.shiftPattern === 'ThreeShift' || levers.shiftPattern === 'FourCrew247') &&
        (levers.automation === 'Manual' || levers.automation === 'Assisted');
      points = 6;
      if (triggered) explanation = 'Night-heavy shift pattern with low automation exposed the plant to energy and premium costs.';
      break;
    case 'C':
      triggered = (headroomYear2Pct ?? 0) < 3 || npiFits === false;
      points = 8;
      if (triggered) explanation = 'No Year-2 headroom: the NPI pull-forward could not be housed.';
      break;
    case 'D':
      triggered = effectivePullMode(levers) === 'TwoBinKanban' || levers.buffers.B4 < 6;
      points = 8;
      if (triggered) explanation = 'Stranger surge overwhelmed two-bin kanban or a thin B4 proof-test buffer.';
      break;
    case 'E': {
      const pf = evaluatePfmea(levers);
      triggered = levers.traceability === 'PaperTraveller' || pf.apCounts.H > 0;
      points = 10;
      if (triggered) explanation = 'Audit raised a major finding: paper traceability or open High action-priority risks.';
      break;
    }
    case 'F':
      triggered = levers.provenance === 'UKR' && !levers.packages.FATExpediting;
      points = 10;
      if (triggered) explanation = 'Supplier insolvency left rebuilt machines without warranty support.';
      break;
    case 'G':
      triggered = levers.crossTrainingPercent < 50;
      points = 8;
      if (triggered) explanation = 'Retirement of a key operator left the assembly cell under-skilled.';
      break;
    case 'H':
      triggered = levers.footprint !== 'ExpandedBay';
      points = 10;
      if (triggered) explanation = 'Second NPI family could not be housed outside the Expanded Bay.';
      break;
  }
  return { ...r, triggered, pointsLost: triggered ? points : 0, explanation };
}

/* ================================================================== */
/* Years 1–3 through-life trajectory                                    */
/* ================================================================== */

export interface ThroughLifeYear {
  year: 1 | 2 | 3;
  volumeMultiplier: number;
  demandPerWeek: number;
  utilisationPct: Record<StationId, number>;
  modulesRequired: Record<CellId, number>;
  modulesInstalled: Record<CellId, number>;
  extraModuleAreaM2: number;
  npiAreaM2: number;
  npiFits: boolean;
  areaRequiredM2: number;
  usableAreaM2: number;
  fits: boolean;
  headroomPct: number;
  capacityCoverage: number;
  rftPct: number;
  score: number;
}

export interface ThroughLifeResult {
  years: ThroughLifeYear[];
  absorbsGrowth: boolean;
  hiddenRisk: HiddenRiskOutcome;
  score: number;
}

const CELL_STATION: Record<CellId, StationId> = { Cell1: 'Cell1', Cell2: 'Cell2', Cell3: 'Cell3', Cell4: 'Cell4' };
const YEAR_WEIGHTS = [0.2, 0.4, 0.4] as const;

/**
 * Years 1–3 trajectory: volume/NPI growth is absorbed by adding machine
 * modules inside the chosen footprint. If the bay is full, capacity and NPI
 * work are lost. The Zone C monument cannot be duplicated.
 */
export function throughLifeTrajectory(levers: PlantLevers): ThroughLifeResult {
  const sc = SCENARIOS[levers.scenario];
  const area = floorArea(levers);
  const target = sc.charter.rftTargetPct / 100;
  const years: ThroughLifeYear[] = [];
  for (let i = 0; i < 3; i++) {
    const year = (i + 1) as 1 | 2 | 3;
    const g = sc.growth[i] as number;
    const model = buildPlantModel(levers, g, year);
    const modulesRequired = {} as Record<CellId, number>;
    const modulesInstalled = {} as Record<CellId, number>;
    for (const c of CELL_IDS) {
      const u = model.stations[CELL_STATION[c]].utilisation;
      modulesRequired[c] = year === 1 ? 1 : Math.max(1, Math.ceil(u / MODULE_TRIGGER_UTILISATION));
      modulesInstalled[c] = 1;
    }
    let available = area.usableAreaM2 - area.consumedM2;
    // Allocate extra modules, most-loaded cell first.
    const order = [...CELL_IDS].sort(
      (a, b) => model.stations[CELL_STATION[b]].utilisation - model.stations[CELL_STATION[a]].utilisation,
    );
    let extraArea = 0;
    let allPlaced = true;
    for (const c of order) {
      const cell = levers.layout.cells[c];
      const moduleArea = cell.w * cell.h * MODULE_AREA_FACTOR * (1 + AISLE_FACTOR);
      while (modulesInstalled[c] < modulesRequired[c]) {
        if (available >= moduleArea) {
          modulesInstalled[c]++;
          available -= moduleArea;
          extraArea += moduleArea;
        } else {
          allPlaced = false;
          break;
        }
      }
    }
    const npiArea = year >= 2 ? sc.npiAreaM2 : 0;
    const npiFits = npiArea === 0 || available >= npiArea;
    if (npiArea > 0 && npiFits) available -= npiArea;
    let coverage = 1;
    for (const s of STATION_IDS) {
      const u = model.stations[s].utilisation;
      const cellId = CELL_IDS.find((c) => CELL_STATION[c] === s);
      const modules = cellId ? modulesInstalled[cellId] : 1;
      coverage = Math.min(coverage, modules / Math.max(u, 1e-9));
    }
    coverage = Math.min(1, coverage);
    const utilisationPct = {} as Record<StationId, number>;
    for (const s of STATION_IDS) utilisationPct[s] = model.stations[s].utilisation * 100;
    const headroomPct = (available / area.bayAreaM2) * 100;
    const rft = model.quality.rft;
    const fits = allPlaced && npiFits;
    const score =
      55 * coverage +
      15 * (npiFits ? 1 : 0) +
      15 * clamp(1 - (target - rft) / 0.05, 0, 1) +
      15 * clamp(headroomPct / 5, 0, 1);
    years.push({
      year,
      volumeMultiplier: g,
      demandPerWeek: model.totalDemand,
      utilisationPct,
      modulesRequired,
      modulesInstalled,
      extraModuleAreaM2: extraArea,
      npiAreaM2: npiArea,
      npiFits,
      areaRequiredM2: area.consumedM2 + extraArea + (npiFits ? npiArea : 0),
      usableAreaM2: area.usableAreaM2,
      fits,
      headroomPct,
      capacityCoverage: coverage,
      rftPct: rft * 100,
      score,
    });
  }
  const y2 = years[1] as ThroughLifeYear;
  const hiddenRisk = evaluateHiddenRisk(levers, y2.headroomPct, y2.npiFits);
  const weighted = sum(years.map((y, i) => y.score * (YEAR_WEIGHTS[i] as number)));
  return {
    years,
    absorbsGrowth: years.every((y) => y.fits),
    hiddenRisk,
    score: clamp(weighted - hiddenRisk.pointsLost, 0, 100),
  };
}

/* ================================================================== */
/* Lite DES + 500-run Monte Carlo                                       */
/* ================================================================== */

export interface DesOptions {
  seed?: number;
  /** Measured weeks (after warm-up). */
  weeks?: number;
  warmupWeeks?: number;
  demandMultiplier?: number;
  includeRampLoss?: boolean;
}

interface DesJob {
  family: ProductFamilyId;
  units: number;
  /** Customer order arrival (the release point for every pull mode). */
  plannedRelease: number;
  due: number;
  measured: boolean;
  meanGapMin: number;
}

interface DesPlan {
  levers: PlantLevers;
  model: PlantModel;
  jobs: DesJob[];
  caps: number[];
  conwipLimit: number;
  weekMin: number;
  minutesPerDay: number;
  windowStart: number;
  windowEnd: number;
  measuredWeeks: number;
  rampLoss: number;
  strangerDelayMin: number;
  supplyCoverMin: number;
  leadAllowance: number;
  arrivalShape: number;
  pushCongestion: boolean;
}

export interface FamilyDesStats {
  units: number;
  throughputPerWeek: number;
  otifPct: number;
  meanLeadTimeDays: number;
}

export interface DesRunResult {
  seed: number;
  demandPerWeek: number;
  throughputPerWeek: number;
  otifPct: number;
  meanLeadTimeDays: number;
  stationBusyPct: Record<StationId, number>;
  bottleneck: StationId;
  perFamily: Record<ProductFamilyId, FamilyDesStats>;
}

const BIG = 1e9;

function buildDesPlan(levers: PlantLevers, opts: DesOptions): DesPlan {
  const weeks = opts.weeks ?? 8;
  const warmup = opts.warmupWeeks ?? 1;
  const dm = opts.demandMultiplier ?? 1;
  const model = buildPlantModel(levers, dm);
  const sc = SCENARIOS[levers.scenario];
  const weekMin = model.weekMin;
  const minutesPerDay = minutesPerWorkingDay(levers);
  const releaseWeeks = warmup + weeks + 1; // keep loading the line beyond the window
  const batch = levers.transferBatch;

  // Heijunka-levelled batch sequence across the release horizon.
  const seq: { family: ProductFamilyId; units: number; key: number }[] = [];
  for (const f of PRODUCT_FAMILY_IDS) {
    const totalUnits = Math.round(model.demand[f] * releaseWeeks);
    const n = Math.ceil(totalUnits / batch);
    for (let i = 0; i < n; i++) {
      const units = Math.min(batch, totalUnits - i * batch);
      seq.push({ family: f, units, key: (i + 0.5) / n });
    }
  }
  seq.sort((a, b) => a.key - b.key || a.family.localeCompare(b.family));
  const leadAllowance = sc.charter.leadTimeTargetDays * minutesPerDay;
  const windowStart = warmup * weekMin;
  const windowEnd = (warmup + weeks) * weekMin;
  const minutesPerUnit = weekMin / model.totalDemand;
  const jobs: DesJob[] = seq.map((s) => ({
    family: s.family,
    units: s.units,
    plannedRelease: 0,
    due: 0,
    measured: false,
    meanGapMin: s.units * minutesPerUnit,
  }));

  const mode = effectivePullMode(levers);
  const slots = (units: number): number => Math.floor(units / batch);
  // Capacity (in batches) of the buffer feeding station j (j >= 1).
  const linkUnits = [0, levers.buffers.B2, levers.buffers.B3, batch, levers.buffers.B4];
  const caps = linkUnits.map((u, j) => {
    if (j === 0) return BIG;
    if (mode === 'Push') return BIG;
    if (mode === 'CONWIP') return slots(u) + 2;
    return slots(u);
  });
  const conwipLimit =
    mode === 'CONWIP' ? slots(levers.buffers.B2 + levers.buffers.B3 + levers.buffers.B4) + STATION_IDS.length + 1 : BIG;
  return {
    levers,
    model,
    jobs,
    caps,
    conwipLimit,
    weekMin,
    minutesPerDay,
    windowStart,
    windowEnd,
    measuredWeeks: weeks,
    rampLoss: opts.includeRampLoss === false ? 0 : rampLoss(levers),
    strangerDelayMin: mode === 'TwoBinKanban' ? 0.5 * minutesPerDay : 0,
    supplyCoverMin: levers.buffers.B1 * minutesPerUnit,
    leadAllowance,
    arrivalShape: Math.max(1, Math.round(1 / sc.orderArrivalCv2)),
    pushCongestion: mode === 'Push',
  };
}

function simulate(plan: DesPlan, rng: Rng, seed: number): DesRunResult {
  const { levers, model, jobs, caps } = plan;
  const sc = SCENARIOS[levers.scenario];
  const M = STATION_IDS.length;
  const n = jobs.length;
  const D: Float64Array[] = STATION_IDS.map(() => new Float64Array(n));
  const busy = new Float64Array(M);
  const lastFamily: (ProductFamilyId | null)[] = new Array<ProductFamilyId | null>(M).fill(null);
  const cv = sc.variabilityCv;
  const rft = model.quality.rft;
  const ops = levers.operators;
  const absentP = sc.absenteeism * (1 - 0.8 * (levers.crossTrainingPercent / 100));
  const cell4 = STATION_IDS.indexOf('Cell4');
  const cell3 = STATION_IDS.indexOf('Cell3');
  const stationDefs = STATION_IDS.map((s) => model.stations[s]);
  const mtbf = stationDefs.map((st) =>
    st.breakdownAvailability >= 0.9999 ? Infinity : (st.mttrMin * st.breakdownAvailability) / (1 - st.breakdownAvailability),
  );

  const famUnits = {} as Record<ProductFamilyId, number>;
  const famWindowUnits = {} as Record<ProductFamilyId, number>;
  const famOnTime = {} as Record<ProductFamilyId, number>;
  const famLead = {} as Record<ProductFamilyId, number>;
  for (const f of PRODUCT_FAMILY_IDS) {
    famUnits[f] = 0;
    famWindowUnits[f] = 0;
    famOnTime[f] = 0;
    famLead[f] = 0;
  }
  let windowUnits = 0;
  let measuredUnits = 0;
  let onTimeUnits = 0;
  let leadSum = 0;
  let lastCompletion = 0;
  let orderClock = 0;
  let completedPtr = 0;
  const unitsPrefix = new Float64Array(n + 1);

  for (let k = 0; k < n; k++) {
    const src = jobs[k] as DesJob;
    // Customer orders arrive with gamma-distributed gaps (shape = 1 / ca²).
    let gap = 0;
    for (let g = 0; g < plan.arrivalShape; g++) gap += rng.exponential(src.meanGapMin / plan.arrivalShape);
    orderClock += gap;
    const job: DesJob = {
      ...src,
      plannedRelease: orderClock,
      due: orderClock + plan.leadAllowance,
      measured: orderClock >= plan.windowStart && orderClock < plan.windowEnd,
    };
    unitsPrefix[k + 1] = (unitsPrefix[k] as number) + job.units;
    let release = job.plannedRelease;
    if (rng.bernoulli(sc.supplyLateProbability)) {
      const delay = rng.exponential(0.25 * plan.minutesPerDay);
      release += Math.max(0, delay - plan.supplyCoverMin);
    }
    if (job.family === 'F4') release += plan.strangerDelayMin;
    if (plan.conwipLimit < BIG && k - plan.conwipLimit >= 0) {
      release = Math.max(release, (D[M - 1] as Float64Array)[k - plan.conwipLimit] as number);
    }
    const defects = rng.binomial(job.units, 1 - rft);
    // Push: uncapped WIP congests the floor (search, handling, expediting).
    let congestion = 1;
    if (plan.pushCongestion) {
      const last = D[M - 1] as Float64Array;
      while (completedPtr < k && (last[completedPtr] as number) <= release) completedPtr++;
      const wipUnits = (unitsPrefix[k] as number) - (unitsPrefix[completedPtr] as number);
      congestion = 1 + 0.004 * wipUnits;
    }

    for (let j = 0; j < M; j++) {
      const st = stationDefs[j] as StationModel;
      const unitTime = st.unitTimeMin[job.family];
      let service = 0;
      if (unitTime > 0) {
        const setup = lastFamily[j] !== job.family ? st.setupMin : 0;
        lastFamily[j] = job.family;
        service =
          ((setup + job.units * unitTime * rng.lognormalMeanOne(cv)) * congestion) /
          (st.plannedAvailability * (1 - plan.rampLoss));
        if (j === cell3 && rng.bernoulli(absentP)) service *= ops / Math.max(1, ops - 1);
        if (defects > 0) {
          if (j === cell3) service += defects * unitTime * 0.4;
          if (j === cell4) service += defects * unitTime;
        }
        // Breakdowns during this busy period.
        const tbf = mtbf[j] as number;
        if (Number.isFinite(tbf)) {
          let t = rng.exponential(tbf);
          let repairs = 0;
          while (t < service) {
            repairs += rng.exponential(st.mttrMin);
            t += rng.exponential(tbf);
          }
          service += repairs;
        }
      }
      const Dj = D[j] as Float64Array;
      const arrive = j === 0 ? release : ((D[j - 1] as Float64Array)[k] as number);
      const free = k > 0 ? (Dj[k - 1] as number) : 0;
      const completion = Math.max(arrive, free) + service;
      busy[j] = (busy[j] as number) + service;
      let depart = completion;
      if (j < M - 1) {
        const cap = caps[j + 1] as number;
        const idx = k - cap - 1;
        if (cap < BIG && idx >= 0) depart = Math.max(depart, (D[j + 1] as Float64Array)[idx] as number);
      }
      Dj[k] = depart;
    }
    const done = (D[M - 1] as Float64Array)[k] as number;
    lastCompletion = Math.max(lastCompletion, done);
    if (done >= plan.windowStart && done < plan.windowEnd) {
      windowUnits += job.units;
      famWindowUnits[job.family] += job.units;
    }
    if (job.measured) {
      measuredUnits += job.units;
      famUnits[job.family] += job.units;
      const lead = (done - job.plannedRelease) * job.units;
      leadSum += lead;
      famLead[job.family] += lead;
      if (done <= job.due) {
        onTimeUnits += job.units;
        famOnTime[job.family] += job.units;
      }
    }
  }

  const stationBusyPct = {} as Record<StationId, number>;
  let bottleneck: StationId = 'Cell1';
  STATION_IDS.forEach((s, j) => {
    stationBusyPct[s] = lastCompletion > 0 ? ((busy[j] as number) / lastCompletion) * 100 : 0;
    if (stationBusyPct[s] > stationBusyPct[bottleneck]) bottleneck = s;
  });
  const perFamily = {} as Record<ProductFamilyId, FamilyDesStats>;
  for (const f of PRODUCT_FAMILY_IDS) {
    perFamily[f] = {
      units: famUnits[f],
      throughputPerWeek: famWindowUnits[f] / plan.measuredWeeks,
      otifPct: famUnits[f] > 0 ? (famOnTime[f] / famUnits[f]) * 100 : 100,
      meanLeadTimeDays: famUnits[f] > 0 ? famLead[f] / famUnits[f] / plan.minutesPerDay : 0,
    };
  }
  return {
    seed,
    demandPerWeek: model.totalDemand,
    throughputPerWeek: windowUnits / plan.measuredWeeks,
    otifPct: measuredUnits > 0 ? (onTimeUnits / measuredUnits) * 100 : 100,
    meanLeadTimeDays: measuredUnits > 0 ? leadSum / measuredUnits / plan.minutesPerDay : 0,
    stationBusyPct,
    bottleneck,
    perFamily,
  };
}

/** Single Lite DES run (serial flow line with finite buffers, blocking-after-service). */
export function runLiteDES(levers: PlantLevers, opts: DesOptions = {}): DesRunResult {
  const seed = opts.seed ?? 4321;
  return simulate(buildDesPlan(levers, opts), createRng(seed), seed);
}

export interface MonteCarloResult {
  runs: number;
  seed: number;
  demandPerWeek: number;
  throughputPerWeek: PercentileBand;
  otifPct: PercentileBand;
  leadTimeDays: PercentileBand;
  perFamily: Record<ProductFamilyId, { throughputPerWeek: PercentileBand; otifPct: PercentileBand; leadTimeDays: PercentileBand }>;
  bottleneckFrequency: Record<StationId, number>;
  /** Share of runs whose OTIF meets the scenario charter target. */
  probabilityMeetsOtifTarget: number;
}

export function band(values: readonly number[]): PercentileBand {
  return {
    p10: percentile(values, 10),
    p50: percentile(values, 50),
    p90: percentile(values, 90),
    mean: values.length ? sum(values) / values.length : 0,
  };
}

/** Built-in 500-run Monte Carlo over the Lite DES across all four product routes. */
export function runMonteCarlo(levers: PlantLevers, opts: DesOptions & { runs?: number } = {}): MonteCarloResult {
  const runs = opts.runs ?? 500;
  const seed = opts.seed ?? 4321;
  const plan = buildDesPlan(levers, opts);
  const results: DesRunResult[] = [];
  for (let r = 0; r < runs; r++) {
    const runSeed = (seed + Math.imul(r + 1, 0x9e3779b1)) >>> 0;
    results.push(simulate(plan, createRng(runSeed), runSeed));
  }
  const bottleneckFrequency = {} as Record<StationId, number>;
  for (const s of STATION_IDS) bottleneckFrequency[s] = 0;
  for (const r of results) bottleneckFrequency[r.bottleneck]++;
  const perFamily = {} as MonteCarloResult['perFamily'];
  for (const f of PRODUCT_FAMILY_IDS) {
    perFamily[f] = {
      throughputPerWeek: band(results.map((r) => r.perFamily[f].throughputPerWeek)),
      otifPct: band(results.map((r) => r.perFamily[f].otifPct)),
      leadTimeDays: band(results.map((r) => r.perFamily[f].meanLeadTimeDays)),
    };
  }
  const demand = plan.model.totalDemand;
  return {
    runs,
    seed,
    demandPerWeek: demand,
    throughputPerWeek: band(results.map((r) => r.throughputPerWeek)),
    otifPct: band(results.map((r) => r.otifPct)),
    leadTimeDays: band(results.map((r) => r.meanLeadTimeDays)),
    perFamily,
    bottleneckFrequency,
    probabilityMeetsOtifTarget:
      results.filter((r) => r.otifPct >= SCENARIOS[levers.scenario].charter.otifTargetPct).length / runs,
  };
}

/* ================================================================== */
/* G6 Consolidate — 3-part final score (Match / Beat)                    */
/* ================================================================== */

export type ScoreOutcome = 'Beat' | 'Match' | 'Below';

export interface DeliveryScore {
  score: number;
  onTimeProbability: number;
  scheduleScore: number;
  budgetScore: number;
  sopWeek: number;
  deadlineWeek: number;
  cost: CostBreakdown;
}

export interface CharterScore {
  score: number;
  kpis: PlantKpis;
  components: {
    capacity: number;
    otif: number;
    rft: number;
    leadTime: number;
    escapes: number;
    unitCost: number;
    concessionPenalty: number;
  };
}

export interface FinalScore {
  scenario: ScenarioId;
  weights: typeof FINAL_SCORE_WEIGHTS;
  delivery: DeliveryScore;
  day1Charter: CharterScore;
  throughLife: ThroughLifeResult;
  total: number;
  benchmarkTotal: number | null;
  outcome: ScoreOutcome | null;
}

export function deliveryScore(levers: PlantLevers, seed = 4321, runs = 500): DeliveryScore {
  const gantt = buildGantt(levers);
  const mc = scheduleMonteCarlo(levers, runs, seed);
  const cost = computeCost(levers);
  const overPct = Math.max(0, -cost.varianceGBP) / cost.budgetGBP;
  const budgetScore = clamp(1 - overPct * 4, 0, 1) * 100;
  const scheduleScore = mc.onTimeProbability * 100;
  return {
    score: 0.5 * scheduleScore + 0.5 * budgetScore,
    onTimeProbability: mc.onTimeProbability,
    scheduleScore,
    budgetScore,
    sopWeek: gantt.sopWeek,
    deadlineWeek: gantt.deadlineWeek,
    cost,
  };
}

export function day1CharterScore(levers: PlantLevers): CharterScore {
  const sc = SCENARIOS[levers.scenario];
  const t = sc.charter;
  const kpis = evaluatePlant(levers);
  const capacity = 30 * kpis.capacityCoverage;
  const otif = 25 * clamp(1 - Math.max(0, t.otifTargetPct - kpis.otifPct) / 15, 0, 1);
  const rft = 20 * clamp(1 - Math.max(0, t.rftTargetPct - kpis.rftPct) / 5, 0, 1);
  const leadTime = 10 * clamp(1 - Math.max(0, kpis.leadTimeDays - t.leadTimeTargetDays) / t.leadTimeTargetDays, 0, 1);
  const escapes = 10 * clamp(1 - Math.max(0, kpis.escapePpm - t.escapePpmMax) / t.escapePpmMax, 0, 1);
  const unitCost = 5 * clamp(1 - Math.max(0, kpis.unitCostGBP - t.unitCostTargetGBP) / t.unitCostTargetGBP, 0, 1);
  const concessionPenalty = sum(
    levers.designConcessions.map((id) => DESIGN_CONCESSIONS.find((d) => d.id === id)?.charterPenaltyPoints ?? 0),
  );
  return {
    score: clamp(capacity + otif + rft + leadTime + escapes + unitCost - concessionPenalty, 0, 100),
    kpis,
    components: { capacity, otif, rft, leadTime, escapes, unitCost, concessionPenalty },
  };
}

/** Facilitator reference solution for each scenario (the "Match" benchmark). */
export function benchmarkLevers(scenario: ScenarioId): PlantLevers {
  const footprint: FootprintTier = scenario === 'C' ? 'Annex' : scenario === 'H' ? 'ExpandedBay' : 'Standard';
  const base: PlantLevers = {
    ...defaultLevers(scenario),
    fiveSPercent: 80,
    transferBatch: 4,
    pullMode: 'EKanban',
    provenance: 'FRS',
    automation: 'Assisted',
    tpmPercent: 6,
    footprint,
    buffers: { B1: 10, B2: 10, B3: 10, B4: 10 },
    pfmeaControls: ['PC-01', 'PC-02', 'PC-04', 'PC-06', 'PC-07', 'PC-08', 'PC-09'],
    packages: { SMED: true, MES: false, PokaYoke: true, FATExpediting: false },
    traceability: 'BarcodeScan',
    designConcessions: [],
    operators: 3,
    pfdPercent: 11,
    crossTrainingPercent: 60,
    ergonomicAssists: false,
    localFixtures: true,
    commissioningFloatWeeks: 2,
  };
  if (scenario === 'E') {
    base.pfmeaControls = PFMEA_CONTROLS.map((c) => c.id);
    base.packages = { ...base.packages, MES: true };
    base.traceability = 'MESSerialised';
  }
  if (scenario === 'C' || scenario === 'H') base.shiftPattern = 'TwoShiftWeekendOT';
  // Use whatever slack remains before the deadline as commissioning float.
  const pre = buildGantt({ ...base, commissioningFloatWeeks: 0 }).preFloatWeek;
  base.commissioningFloatWeeks = clamp(SCENARIOS[scenario].deadlineWeek - pre, 0, LEVER_LIMITS.commissioningFloatWeeks.max);
  return base;
}

/** Score outcome against the facilitator benchmark. */
export function scoreOutcome(total: number, benchmark: number): ScoreOutcome {
  if (total >= benchmark + 1) return 'Beat';
  if (total >= benchmark - 3) return 'Match';
  return 'Below';
}

export function computeFinalScore(
  levers: PlantLevers,
  opts: { seed?: number; scheduleRuns?: number; compareToBenchmark?: boolean } = {},
): FinalScore {
  const delivery = deliveryScore(levers, opts.seed, opts.scheduleRuns);
  const day1Charter = day1CharterScore(levers);
  const throughLife = throughLifeTrajectory(levers);
  const W = FINAL_SCORE_WEIGHTS;
  const total = W.delivery * delivery.score + W.day1Charter * day1Charter.score + W.throughLife * throughLife.score;
  let benchmarkTotal: number | null = null;
  let outcome: ScoreOutcome | null = null;
  if (opts.compareToBenchmark !== false) {
    benchmarkTotal = computeFinalScore(benchmarkLevers(levers.scenario), { ...opts, compareToBenchmark: false }).total;
    outcome = scoreOutcome(total, benchmarkTotal);
  }
  return { scenario: levers.scenario, weights: W, delivery, day1Charter, throughLife, total, benchmarkTotal, outcome };
}

/* ================================================================== */
/* Exports — MachineRFQSpec.json and Siemens Tecnomatix JSON             */
/* ================================================================== */

export interface MachineRFQSpec {
  schema: 'MachineRFQSpec/v1';
  scenario: ScenarioId;
  provenance: string;
  automation: string;
  tpmPercent: number;
  footprint: string;
  machineLeadWeeks: number;
  totalMachineCapexGBP: number;
  cells: {
    cell: CellId;
    zone: ZoneId;
    process: string;
    capexGBP: number;
    requiredAvailabilityPct: number;
    cycleTimeMinByFamily: Record<ProductFamilyId, number>;
    setupMin: number;
  }[];
}

/** G2 output: machine RFQ specification. */
export function buildMachineRFQSpec(levers: PlantLevers): MachineRFQSpec {
  const model = buildPlantModel(levers);
  const m = PROVENANCES[levers.provenance].capexMultiplier * AUTOMATION[levers.automation].capexMultiplier;
  return {
    schema: 'MachineRFQSpec/v1',
    scenario: levers.scenario,
    provenance: PROVENANCES[levers.provenance].label,
    automation: AUTOMATION[levers.automation].label,
    tpmPercent: levers.tpmPercent,
    footprint: FOOTPRINTS[levers.footprint].label,
    machineLeadWeeks: machineLeadWeeks(levers),
    totalMachineCapexGBP: round(machineCapexGBP(levers), 0),
    cells: CELL_IDS.map((c) => {
      const st = model.stations[CELL_STATION[c]];
      const cycle = {} as Record<ProductFamilyId, number>;
      for (const f of PRODUCT_FAMILY_IDS) cycle[f] = round(st.unitTimeMin[f], 2);
      return {
        cell: c,
        zone: CELL_ZONE[c],
        process: ZONES[CELL_ZONE[c]].name,
        capexGBP: round(CELL_BASE_CAPEX[c] * m, 0),
        requiredAvailabilityPct: round(st.availability * 100, 1),
        cycleTimeMinByFamily: cycle,
        setupMin: round(st.setupMin, 1),
      };
    }),
  };
}

export interface TecnomatixExport {
  schema: 'TecnomatixPlantSim/v1';
  scenario: ScenarioId;
  shiftMinutesPerWeek: number;
  stations: { id: StationId; x: number; y: number; mtbfMin: number | null; mttrMin: number; setupMin: number; procTimeMin: Record<ProductFamilyId, number> }[];
  buffers: { id: string; capacityUnits: number }[];
  sources: { family: ProductFamilyId; unitsPerWeek: number; batchSize: number; route: ZoneId[] }[];
}

/** G5 optional export for a Siemens Tecnomatix Plant Simulation model. */
export function buildTecnomatixExport(levers: PlantLevers): TecnomatixExport {
  const model = buildPlantModel(levers);
  const centre = (s: StationId): Point => {
    if (s === 'ZoneC') return { x: ZONE_C_RECT.x + ZONE_C_RECT.w / 2, y: ZONE_C_RECT.y + ZONE_C_RECT.h / 2 };
    const c = levers.layout.cells[s as CellId];
    return { x: c.x + c.w / 2, y: c.y + c.h / 2 };
  };
  return {
    schema: 'TecnomatixPlantSim/v1',
    scenario: levers.scenario,
    shiftMinutesPerWeek: model.weekMin,
    stations: STATION_IDS.map((s) => {
      const st = model.stations[s];
      const p = centre(s);
      const proc = {} as Record<ProductFamilyId, number>;
      for (const f of PRODUCT_FAMILY_IDS) proc[f] = round(st.unitTimeMin[f], 3);
      return {
        id: s,
        x: p.x,
        y: p.y,
        mtbfMin:
          st.breakdownAvailability >= 0.9999
            ? null
            : round((st.mttrMin * st.breakdownAvailability) / (1 - st.breakdownAvailability), 1),
        mttrMin: st.mttrMin,
        setupMin: round(st.setupMin, 2),
        procTimeMin: proc,
      };
    }),
    buffers: BUFFER_IDS.map((b) => ({ id: b, capacityUnits: levers.buffers[b] })),
    sources: PRODUCT_FAMILY_IDS.map((f) => ({
      family: f,
      unitsPerWeek: model.demand[f],
      batchSize: levers.transferBatch,
      route: PRODUCT_FAMILIES[f].route,
    })),
  };
}
