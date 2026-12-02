/**
 * Years 1–3 through-life trajectory and the hidden-risk reveal at G6.
 * Growth is absorbed by adding machine modules inside the chosen bay;
 * the heat-treat monument cannot be duplicated.
 */
import { effectivePullMode } from './calendar';
import { CELL_STATION, FLOOR_RULES } from './data';
import { computeCostOfQuality } from './costOfQuality';
import { eventResilience } from './events';
import { floorArea, type FloorAreaBreakdown } from './layout';
import { evaluatePfmea } from './pfmea';
import { buildPlantModel, type PlantModel } from './plant';
import { strangerChangeoverMin } from './queueing';
import { SCENARIOS } from './scenarios';
import { CELL_IDS, STATION_IDS, type CellId, type PlantLevers, type StationId } from './schema';
import { clamp, sum } from './util';

export interface HiddenRiskOutcome {
  id: string;
  title: string;
  description: string;
  triggered: boolean;
  pointsLost: number;
  explanation: string;
}

type RiskRule = { points: number; test: (l: PlantLevers, y2HeadroomPct: number, npiFits: boolean) => boolean; why: string };

/** Hidden-risk trigger rule per scenario (A, B and G follow their key mechanism). */
const RISK_RULES: Record<PlantLevers['scenario'], RiskRule> = {
  A: { points: 10, test: (l) => strangerChangeoverMin(l) > 150, why: 'Stranger changeover still above 2.5 hours: the spares surge was campaigned and lost.' },
  B: { points: 10, test: (l) => !l.pfmeaActions.includes('Full100PctNDT') || l.traceability === 'PaperTraveller', why: 'Sampling NDT or paper traceability: the escape could not be contained to a serial range.' },
  C: { points: 8, test: (_l, h, npi) => h < 3 || !npi, why: 'No Year-2 headroom: the NPI pull-forward could not be housed.' },
  D: { points: 8, test: (l) => effectivePullMode(l) === 'TwoBinKanban' || l.buffers.B4 < 6, why: 'Stranger surge overwhelmed two-bin kanban or a thin B4 proof-test buffer.' },
  E: { points: 10, test: (l) => l.traceability === 'PaperTraveller' || evaluatePfmea(l).apCounts.H > 0, why: 'Audit major finding: paper traceability or open High action-priority lines.' },
  F: { points: 10, test: (l) => l.provenance === 'UKR' && !l.packages.FATExpediting, why: 'Supplier insolvency left rebuilt machines without warranty support.' },
  G: { points: 10, test: (l) => !l.pfmeaActions.includes('TrainingToLevel3') || l.crossTrainingPercent < 50, why: 'Certified cover collapsed: furnace charges waited days for a Level-3 operator.' },
  H: { points: 10, test: (l) => l.footprint !== 'ExpandedBay', why: 'Second NPI family could not be housed outside the Expanded Bay.' },
};

/** Reveal the scenario's hidden risk against the plant as built. */
export function evaluateHiddenRisk(levers: PlantLevers, headroomYear2Pct = 0, npiFits = true): HiddenRiskOutcome {
  const rule = RISK_RULES[levers.scenario];
  const triggered = rule.test(levers, headroomYear2Pct, npiFits);
  return {
    ...SCENARIOS[levers.scenario].hiddenRisk,
    triggered,
    pointsLost: triggered ? rule.points : 0,
    explanation: triggered ? rule.why : 'Risk did not affect this plant.',
  };
}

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
  failureCostPerUnitGBP: number;
  score: number;
}

export interface ThroughLifeResult {
  years: ThroughLifeYear[];
  absorbsGrowth: boolean;
  eventResiliencePct: number;
  hiddenRisk: HiddenRiskOutcome;
  score: number;
}

/** Year weights: Year 1 20%, Years 2 and 3 40% each. */
const YEAR_WEIGHTS = [0.2, 0.4, 0.4] as const;

/** Extra modules: a cell needs another module once utilisation passes 90% (from Year 2). */
function modulesRequired(model: PlantModel, year: number): Record<CellId, number> {
  const out = {} as Record<CellId, number>;
  for (const c of CELL_IDS) {
    const u = model.stations[CELL_STATION[c]].utilisation;
    out[c] = year === 1 ? 1 : Math.max(1, Math.ceil(u / FLOOR_RULES.moduleTriggerUtilisation));
  }
  return out;
}

/**
 * Place the required modules (most-loaded cell first) in the remaining bay
 * area. Each module takes 75% of its cell's area plus 35% aisle.
 */
function placeModules(levers: PlantLevers, model: PlantModel, required: Record<CellId, number>, availableM2: number) {
  const installed = Object.fromEntries(CELL_IDS.map((c) => [c, 1])) as Record<CellId, number>;
  const order = [...CELL_IDS].sort((a, b) => model.stations[CELL_STATION[b]].utilisation - model.stations[CELL_STATION[a]].utilisation);
  let available = availableM2;
  let extra = 0;
  let allPlaced = true;
  for (const c of order) {
    const cell = levers.layout.cells[c];
    const moduleArea = cell.w * cell.h * FLOOR_RULES.moduleAreaFactor * (1 + FLOOR_RULES.aisleFactor);
    while (installed[c] < required[c]) {
      if (available < moduleArea) {
        allPlaced = false;
        break;
      }
      installed[c]++;
      available -= moduleArea;
      extra += moduleArea;
    }
  }
  return { installed, available, extra, allPlaced };
}

/** Coverage = the worst station's (modules ÷ utilisation), capped at 1. */
function capacityCoverage(model: PlantModel, installed: Record<CellId, number>): number {
  let coverage = 1;
  for (const s of STATION_IDS) {
    const cellId = CELL_IDS.find((c) => CELL_STATION[c] === s);
    coverage = Math.min(coverage, (cellId ? installed[cellId] : 1) / Math.max(model.stations[s].utilisation, 1e-9));
  }
  return coverage;
}

/**
 * Year score (0–100): 40 capacity coverage + 10 NPI housed + 15 RFT vs
 * target (zero at 3 points short) + 10 floor headroom (5% = full) + 15 failure cost of quality
 * (full marks at £0, zero at 30% of the unit-cost target) + 10 event resilience.
 */
function yearScore(levers: PlantLevers, y: Omit<ThroughLifeYear, 'score'>, resilience: number): number {
  const charter = SCENARIOS[levers.scenario].charter;
  return (
    40 * y.capacityCoverage +
    10 * (y.npiFits ? 1 : 0) +
    15 * clamp(1 - (charter.rftTargetPct - y.rftPct) / 3, 0, 1) +
    10 * clamp(y.headroomPct / 5, 0, 1) +
    15 * clamp(1 - y.failureCostPerUnitGBP / (0.3 * charter.unitCostTargetGBP), 0, 1) +
    10 * resilience
  );
}

/** One year of the trajectory. */
function trajectoryYear(levers: PlantLevers, area: FloorAreaBreakdown, i: number, resilience: number): ThroughLifeYear {
  const sc = SCENARIOS[levers.scenario];
  const year = (i + 1) as 1 | 2 | 3;
  const g = sc.growth[i] as number;
  const model = buildPlantModel(levers, g, year);
  const placed = placeModules(levers, model, modulesRequired(model, year), area.usableAreaM2 - area.consumedM2);
  const npiAreaM2 = year >= 2 ? sc.npiAreaM2 : 0;
  const npiFits = npiAreaM2 === 0 || placed.available >= npiAreaM2;
  const available = placed.available - (npiFits ? npiAreaM2 : 0);
  const coverage = Math.min(1, capacityCoverage(model, placed.installed));
  const coq = computeCostOfQuality(levers, model, model.totalDemand * coverage);
  const y: Omit<ThroughLifeYear, 'score'> = {
    year,
    volumeMultiplier: g,
    demandPerWeek: model.totalDemand,
    utilisationPct: Object.fromEntries(STATION_IDS.map((s) => [s, model.stations[s].utilisation * 100])) as Record<StationId, number>,
    modulesRequired: modulesRequired(model, year),
    modulesInstalled: placed.installed,
    extraModuleAreaM2: placed.extra,
    npiAreaM2,
    npiFits,
    areaRequiredM2: area.consumedM2 + placed.extra + (npiFits ? npiAreaM2 : 0),
    usableAreaM2: area.usableAreaM2,
    fits: placed.allPlaced && npiFits,
    headroomPct: (available / area.bayAreaM2) * 100,
    capacityCoverage: coverage,
    rftPct: model.quality.rft * 100,
    failureCostPerUnitGBP: coq.failurePerUnitGBP,
  };
  return { ...y, score: yearScore(levers, y, resilience) };
}

/** Years 1–3 trajectory, hidden risk and the through-life score (0–100). */
export function throughLifeTrajectory(levers: PlantLevers): ThroughLifeResult {
  const area = floorArea(levers);
  const resilience = eventResilience(levers);
  const years = [0, 1, 2].map((i) => trajectoryYear(levers, area, i, resilience));
  const y2 = years[1] as ThroughLifeYear;
  const hiddenRisk = evaluateHiddenRisk(levers, y2.headroomPct, y2.npiFits);
  const weighted = sum(years.map((y, i) => y.score * (YEAR_WEIGHTS[i] as number)));
  return {
    years,
    absorbsGrowth: years.every((y) => y.fits),
    eventResiliencePct: resilience * 100,
    hiddenRisk,
    score: clamp(weighted - hiddenRisk.pointsLost, 0, 100),
  };
}
