/**
 * G6 3-part final score: 30% on-time & on-budget delivery, 35% Day-1
 * charter fit, 35% Years 1–3 through-life performance. Compared with the
 * facilitator reference plan for a Match / Beat / Below outcome.
 */
import { computeCost, type CostBreakdown } from './costing';
import { evaluatePlant, type PlantKpis } from './kpis';
import { DESIGN_CONCESSIONS } from './pfmeaLibrary';
import { buildGantt, rampLoss, scheduleMonteCarlo } from './schedule';
import { SCENARIOS, defaultLevers } from './scenarios';
import { FINAL_SCORE_WEIGHTS, LEVER_LIMITS, type FootprintTier, type PfmeaActionId, type PlantLevers, type ScenarioId } from './schema';
import { throughLifeTrajectory, type ThroughLifeResult } from './throughLife';
import { clamp, sum } from './util';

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
  components: { capacity: number; otif: number; rft: number; leadTime: number; escapes: number; unitCost: number; concessionPenalty: number };
}

export interface FinalScore {
  scenario: ScenarioId;
  weights: typeof FINAL_SCORE_WEIGHTS;
  delivery: DeliveryScore;
  day1Charter: CharterScore;
  throughLife: ThroughLifeResult;
  total: number;
  referenceTotal: number | null;
  outcome: ScoreOutcome | null;
}

/**
 * Delivery (0–100) = half schedule (Monte Carlo probability SOP ≤ deadline,
 * discounted by 1.5 × the Day-1 ramp-up loss: the line must be at rate)
 * + half budget (each 1% overspend costs 4 points of the budget half).
 */
export function deliveryScore(levers: PlantLevers, seed = 4321, runs = 500): DeliveryScore {
  const gantt = buildGantt(levers);
  const mc = scheduleMonteCarlo(levers, runs, seed);
  const cost = computeCost(levers);
  const overPct = Math.max(0, -cost.varianceGBP) / cost.budgetGBP;
  const budgetScore = clamp(1 - overPct * 4, 0, 1) * 100;
  const scheduleScore = mc.onTimeProbability * (1 - 1.5 * rampLoss(levers)) * 100;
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

/** Linear credit: full marks at target, zero once the shortfall reaches `span`. */
const credit = (shortfall: number, span: number): number => clamp(1 - Math.max(0, shortfall) / span, 0, 1);

/**
 * Day-1 charter fit (0–100): capacity 25, OTIF 25 (zero at 10 points short),
 * RFT 20 (zero at 3 points short), lead time 10, escapes 10, unit cost 10,
 * less any design-concession penalty.
 */
export function day1CharterScore(levers: PlantLevers): CharterScore {
  const t = SCENARIOS[levers.scenario].charter;
  const kpis = evaluatePlant(levers);
  const components = {
    capacity: 25 * kpis.capacityCoverage,
    otif: 25 * credit(t.otifTargetPct - kpis.otifPct, 10),
    rft: 20 * credit(t.rftTargetPct - kpis.rftPct, 3),
    leadTime: 10 * credit(kpis.leadTimeDays - t.leadTimeTargetDays, t.leadTimeTargetDays),
    escapes: 10 * credit(kpis.escapePpm - t.escapePpmMax, t.escapePpmMax),
    unitCost: 10 * credit(kpis.unitCostGBP - t.unitCostTargetGBP, 0.25 * t.unitCostTargetGBP),
    concessionPenalty: sum(levers.designConcessions.map((id) => DESIGN_CONCESSIONS.find((d) => d.id === id)?.charterPenaltyPoints ?? 0)),
  };
  const { concessionPenalty, ...positive } = components;
  return { score: clamp(sum(Object.values(positive)) - concessionPenalty, 0, 100), kpis, components };
}

/** Scenario-specific PFMEA actions in the facilitator reference plan (each answers the key risk). */
const CORE_ACTIONS: PfmeaActionId[] = ['PokaYokeFixture', 'SPCOnKeyCharacteristic', 'InProcessProbing', 'VisionCheck', 'Full100PctNDT', 'FurnaceRecipeInterlock'];
const REFERENCE_ACTIONS: Record<ScenarioId, PfmeaActionId[]> = {
  A: [...CORE_ACTIONS, 'TargetedTPM'],
  B: [...CORE_ACTIONS, 'TargetedTPM'],
  C: [...CORE_ACTIONS, 'TargetedTPM'],
  D: [...CORE_ACTIONS, 'TargetedTPM'],
  E: [...CORE_ACTIONS, 'TargetedTPM', 'TrainingToLevel3'],
  F: [...CORE_ACTIONS, 'TargetedTPM'],
  G: [...CORE_ACTIONS, 'TargetedTPM', 'TrainingToLevel3'],
  H: [...CORE_ACTIONS, 'TargetedTPM'],
};

/** Facilitator reference plan for each scenario (the "Match" benchmark). */
export function referenceLevers(scenario: ScenarioId): PlantLevers {
  const footprint: FootprintTier = scenario === 'C' ? 'Annex' : scenario === 'H' ? 'ExpandedBay' : 'Standard';
  const base: PlantLevers = {
    ...defaultLevers(scenario),
    fiveSPercent: 80,
    transferBatch: 4,
    pullMode: 'EKanban',
    tpmPercent: 6,
    footprint,
    buffers: { B1: 10, B2: 10, B3: 10, B4: 10 },
    pfmeaActions: [...REFERENCE_ACTIONS[scenario]],
    packages: { SMED: true, MES: scenario === 'E', PokaYoke: true, FATExpediting: false },
    traceability: scenario === 'E' ? 'MESSerialised' : 'BarcodeScan',
    crossTrainingPercent: 60,
    localFixtures: true,
  };
  if (scenario === 'C' || scenario === 'H') base.shiftPattern = 'TwoShiftWeekendOT';
  // Spend whatever slack remains before the deadline as commissioning float.
  const pre = buildGantt({ ...base, commissioningFloatWeeks: 0 }).preFloatWeek;
  base.commissioningFloatWeeks = clamp(SCENARIOS[scenario].deadlineWeek - pre, 0, LEVER_LIMITS.commissioningFloatWeeks.max);
  return base;
}

/** @deprecated Pass 1 name; use referenceLevers. */
export const benchmarkLevers = referenceLevers;

/** Beat = at least 1 point above the reference; Match = within 3 points below; otherwise Below. */
export function scoreOutcome(total: number, reference: number): ScoreOutcome {
  if (total >= reference + 1) return 'Beat';
  if (total >= reference - 3) return 'Match';
  return 'Below';
}

/** The 3-part final score, optionally compared with the reference plan. */
export function computeFinalScore(levers: PlantLevers, opts: { seed?: number; scheduleRuns?: number; compareToReference?: boolean } = {}): FinalScore {
  const delivery = deliveryScore(levers, opts.seed, opts.scheduleRuns);
  const day1Charter = day1CharterScore(levers);
  const throughLife = throughLifeTrajectory(levers);
  const W = FINAL_SCORE_WEIGHTS;
  const total = W.delivery * delivery.score + W.day1Charter * day1Charter.score + W.throughLife * throughLife.score;
  let referenceTotal: number | null = null;
  let outcome: ScoreOutcome | null = null;
  if (opts.compareToReference !== false) {
    referenceTotal = computeFinalScore(referenceLevers(levers.scenario), { ...opts, compareToReference: false }).total;
    outcome = scoreOutcome(total, referenceTotal);
  }
  return { scenario: levers.scenario, weights: W, delivery, day1Charter, throughLife, total, referenceTotal, outcome };
}
