/**
 * Investment case: project CapEx, payback and 5-year NPV at 8% against
 * the legacy (current-state) plant.
 */
import { computeCost } from './costing';
import { PRODUCT_FAMILIES } from './data';
import { evaluatePlant } from './kpis';
import { UNIT_COSTS } from './levers';
import { CURRENT_STATE_LEVERS, SCENARIOS } from './scenarios';
import { PRODUCT_FAMILY_IDS, type PlantLevers } from './schema';
import { sum } from './util';

/** Discount rate for the NPV (company cost of capital). */
export const DISCOUNT_RATE = 0.08;
/** Contribution earned on each extra unit shipped, as a share of its selling price. */
export const CONTRIBUTION_MARGIN = 0.12;

export interface InvestmentCase {
  capexGBP: number;
  annualBenefitGBP: number[];
  paybackYears: number | null;
  npv5yrGBP: number;
}

/** Demand-weighted selling price across the four families. */
function averageSellingPriceGBP(levers: PlantLevers): number {
  const d = SCENARIOS[levers.scenario].demandPerWeek;
  const total = sum(PRODUCT_FAMILY_IDS.map((f) => d[f]));
  return sum(PRODUCT_FAMILY_IDS.map((f) => (d[f] / total) * PRODUCT_FAMILIES[f].sellingPriceGBP));
}

/**
 * Annual benefit in a year = extra units shipped × 12% contribution
 * + units the legacy plant could ship × (legacy unit cost − new unit cost).
 */
function annualBenefitGBP(levers: PlantLevers, demandMultiplier: number): number {
  const legacy = evaluatePlant(structuredClone({ ...CURRENT_STATE_LEVERS, scenario: levers.scenario }), { demandMultiplier, includeRampLoss: false });
  const plant = evaluatePlant(levers, { demandMultiplier });
  const weeks = UNIT_COSTS.weeksPerYear;
  const extraUnits = Math.max(0, plant.throughputPerWeek - legacy.throughputPerWeek) * weeks;
  const saving = legacy.throughputPerWeek * weeks * (legacy.unitCostGBP - plant.unitCostGBP);
  return extraUnits * CONTRIBUTION_MARGIN * averageSellingPriceGBP(levers) + saving;
}

/** Years until cumulative benefit repays the CapEx (interpolated); null if not within 5 years. */
function paybackYears(capex: number, benefits: number[]): number | null {
  let cumulative = 0;
  for (let i = 0; i < benefits.length; i++) {
    const b = benefits[i] as number;
    if (b > 0 && cumulative + b >= capex) return i + (capex - cumulative) / b;
    cumulative += b;
  }
  return null;
}

/** Five-year investment case; Years 4–5 hold Year-3 volume. */
export function investmentCase(levers: PlantLevers): InvestmentCase {
  const g = SCENARIOS[levers.scenario].growth;
  const multipliers = [g[0], g[1], g[2], g[2], g[2]];
  const capexGBP = computeCost(levers).totalGBP;
  const annual = multipliers.map((m) => annualBenefitGBP(levers, m));
  // NPV = −CapEx + Σ benefit ÷ (1 + 8%)^year
  const npv = -capexGBP + sum(annual.map((b, i) => b / (1 + DISCOUNT_RATE) ** (i + 1)));
  return { capexGBP, annualBenefitGBP: annual, paybackYears: paybackYears(capexGBP, annual), npv5yrGBP: npv };
}
