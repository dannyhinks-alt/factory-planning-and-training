/**
 * Cost of Quality (CoQ): Prevention, Appraisal, Internal Failure (scrap,
 * rework loop, concession hold) and External Failure (field escapes).
 */
import { PRODUCT_FAMILIES } from './data';
import { CONCESSION_HOLD_DAYS, PACKAGE_COSTS, REWORK_LOOP_FACTOR, UNIT_COSTS } from './levers';
import { fieldEscapeRisk } from './pfmea';
import { PFMEA_ACTIONS } from './pfmeaLibrary';
import { reworkRateAt } from './quality';
import type { PlantModel } from './plant';
import { SCENARIOS } from './scenarios';
import { PRODUCT_FAMILY_IDS, STATION_IDS, type PlantLevers, type StationId } from './schema';
import { sum } from './util';

/** Years over which one-off prevention and appraisal spend is spread. */
const COQ_AMORTISATION_YEARS = 5;
/** Concession admin (MRB, customer paperwork) per unit, £. */
const CONCESSION_ADMIN_GBP = 150;
/** Holding cost per unit per day on concession hold, £. */
const HOLD_COST_PER_DAY_GBP = 25;
/** Annual gauge calibration and MSA, £. */
const CALIBRATION_GBP_PER_YEAR = 6_000;

export interface CostOfQuality {
  unitsPerYear: number;
  preventionGBP: number;
  appraisalGBP: number;
  internalFailure: { scrapGBP: number; reworkGBP: number; concessionGBP: number; totalGBP: number };
  externalFailureGBP: number;
  totalGBP: number;
  perUnitGBP: number;
  failurePerUnitGBP: number;
  escapesPerYear: number;
}

/** Demand-weighted average of a per-family value. */
function weighted(model: PlantModel, value: (f: (typeof PRODUCT_FAMILY_IDS)[number]) => number): number {
  return sum(PRODUCT_FAMILY_IDS.map((f) => (model.demand[f] / model.totalDemand) * value(f)));
}

/** Value added to date at a station = cumulative running minutes up to and including it × conversion rate. */
export function valueAddedToDateGBP(model: PlantModel, station: StationId): number {
  const upTo = STATION_IDS.slice(0, STATION_IDS.indexOf(station) + 1);
  const minutes = weighted(model, (f) => sum(upTo.map((s) => model.stations[s].unitTimeMin[f])));
  return minutes * UNIT_COSTS.conversionRatePerMinGBP;
}

/** Prevention: PFMEA prevention actions, Poka-Yoke, training, TPM and 5S, spread over 5 years. */
function preventionGBP(levers: PlantLevers): number {
  const actions = sum(levers.pfmeaActions.filter((id) => PFMEA_ACTIONS[id].coqCategory === 'Prevention').map((id) => PFMEA_ACTIONS[id].costGBP));
  const programmes =
    (levers.packages.PokaYoke ? PACKAGE_COSTS.PokaYoke.costGBP : 0) +
    levers.crossTrainingPercent * UNIT_COSTS.crossTrainingPerPctGBP +
    levers.tpmPercent * UNIT_COSTS.tpmPerPctGBP +
    levers.fiveSPercent * UNIT_COSTS.fiveSPerPctGBP;
  return (actions + programmes) / COQ_AMORTISATION_YEARS;
}

/** Appraisal: inspection minutes added by appraisal actions × units × rate, plus calibration and amortised kit. */
function appraisalGBP(levers: PlantLevers, model: PlantModel, unitsPerYear: number): number {
  let minutesPerUnit = 0;
  let kit = 0;
  for (const id of levers.pfmeaActions) {
    const a = PFMEA_ACTIONS[id];
    if (a.coqCategory !== 'Appraisal') continue;
    kit += a.costGBP;
    const st = a.cycleImpact.station;
    minutesPerUnit += weighted(model, (f) => model.stations[st].unitTimeMin[f]) * (a.cycleImpact.fraction / (1 + a.cycleImpact.fraction));
  }
  return minutesPerUnit * unitsPerYear * UNIT_COSTS.conversionRatePerMinGBP + CALIBRATION_GBP_PER_YEAR + kit / COQ_AMORTISATION_YEARS;
}

/**
 * Internal failure by disposition:
 * scrap = lost material + value added to date; rework = loop back at 60% of
 * the original op time; concession = admin + 5-day customer hold.
 */
function internalFailureGBP(model: PlantModel, unitsPerYear: number): CostOfQuality['internalFailure'] {
  const material = weighted(model, (f) => PRODUCT_FAMILIES[f].materialCostGBP);
  let scrapGBP = 0;
  let reworkGBP = 0;
  let concessionGBP = 0;
  for (const s of STATION_IDS) {
    const r = model.quality.routing[s];
    const opTime = weighted(model, (f) => model.stations[s].unitTimeMin[f]);
    scrapGBP += r.scrapRate * unitsPerYear * (material + valueAddedToDateGBP(model, s));
    reworkGBP += reworkRateAt(model.quality, s) * unitsPerYear * REWORK_LOOP_FACTOR * opTime * UNIT_COSTS.conversionRatePerMinGBP;
    concessionGBP += r.concessionRate * unitsPerYear * (CONCESSION_ADMIN_GBP + CONCESSION_HOLD_DAYS * HOLD_COST_PER_DAY_GBP);
  }
  return { scrapGBP, reworkGBP, concessionGBP, totalGBP: scrapGBP + reworkGBP + concessionGBP };
}

/** Annual Cost of Quality for the plant at a given shipped volume. */
export function computeCostOfQuality(levers: PlantLevers, model: PlantModel, unitsPerWeek: number): CostOfQuality {
  const unitsPerYear = unitsPerWeek * UNIT_COSTS.weeksPerYear;
  const prevention = preventionGBP(levers);
  const appraisal = appraisalGBP(levers, model, unitsPerYear);
  const internal = internalFailureGBP(model, unitsPerYear);
  const escape = fieldEscapeRisk(model.quality.pfmea, unitsPerYear, SCENARIOS[levers.scenario].externalFailureMultiplier);
  const totalGBP = prevention + appraisal + internal.totalGBP + escape.externalFailureGBPPerYear;
  const perUnit = (v: number): number => (unitsPerYear > 0 ? v / unitsPerYear : 0);
  return {
    unitsPerYear,
    preventionGBP: prevention,
    appraisalGBP: appraisal,
    internalFailure: internal,
    externalFailureGBP: escape.externalFailureGBPPerYear,
    totalGBP,
    perUnitGBP: perUnit(totalGBP),
    failurePerUnitGBP: perUnit(internal.totalGBP + escape.externalFailureGBPPerYear),
    escapesPerYear: escape.escapesPerYear,
  };
}
