/**
 * Project cost (capital budget) and weekly conversion cost.
 */
import { FOOTPRINTS } from './data';
import {
  AUTOMATION,
  BASE_HEADS_PER_SHIFT,
  CELL_BASE_CAPEX,
  PACKAGE_COSTS,
  PROVENANCES,
  SHIFTS,
  TRACEABILITY_COSTS,
  UNIT_COSTS,
} from './levers';
import { DESIGN_CONCESSIONS, PFMEA_ACTIONS } from './pfmeaLibrary';
import { SCENARIOS } from './scenarios';
import { BUFFER_IDS, CELL_IDS, MAJOR_PACKAGES, type PlantLevers } from './schema';
import { sum } from './util';

export interface CostBreakdown {
  machinesGBP: number;
  footprintGBP: number;
  packagesGBP: number;
  traceabilityGBP: number;
  buffersGBP: number;
  pfmeaActionsGBP: number;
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

/** Machine capex = Σ cell base capex × provenance multiplier × automation multiplier. */
export function machineCapexGBP(levers: Pick<PlantLevers, 'provenance' | 'automation'>): number {
  const m = PROVENANCES[levers.provenance].capexMultiplier * AUTOMATION[levers.automation].capexMultiplier;
  return sum(CELL_IDS.map((c) => CELL_BASE_CAPEX[c])) * m;
}

/** Capex for one cell (RFQ line). */
export function cellCapexGBP(levers: Pick<PlantLevers, 'provenance' | 'automation'>, cell: (typeof CELL_IDS)[number]): number {
  return CELL_BASE_CAPEX[cell] * PROVENANCES[levers.provenance].capexMultiplier * AUTOMATION[levers.automation].capexMultiplier;
}

/** One-off spend on PFMEA mitigation actions. */
export function pfmeaActionsCostGBP(levers: Pick<PlantLevers, 'pfmeaActions'>): number {
  return sum(levers.pfmeaActions.map((id) => PFMEA_ACTIONS[id]?.costGBP ?? 0));
}

/** One-off spend on improvement programmes: cross-training, TPM, 5S, assists and fixtures. */
function programmeCosts(levers: PlantLevers): Pick<CostBreakdown, 'trainingGBP' | 'tpmGBP' | 'fiveSGBP' | 'ergonomicsAndFixturesGBP'> {
  return {
    trainingGBP: levers.crossTrainingPercent * UNIT_COSTS.crossTrainingPerPctGBP,
    tpmGBP: levers.tpmPercent * UNIT_COSTS.tpmPerPctGBP,
    fiveSGBP: levers.fiveSPercent * UNIT_COSTS.fiveSPerPctGBP,
    ergonomicsAndFixturesGBP:
      (levers.ergonomicAssists ? UNIT_COSTS.ergonomicAssistsGBP : 0) + (levers.localFixtures ? UNIT_COSTS.localFixturesGBP : 0),
  };
}

/** Full project cost against the scenario capital budget. */
export function computeCost(levers: PlantLevers): CostBreakdown {
  const parts = {
    machinesGBP: machineCapexGBP(levers),
    footprintGBP: FOOTPRINTS[levers.footprint].costGBP,
    packagesGBP: sum(MAJOR_PACKAGES.filter((p) => levers.packages[p]).map((p) => PACKAGE_COSTS[p].costGBP)),
    traceabilityGBP: TRACEABILITY_COSTS[levers.traceability],
    buffersGBP: sum(BUFFER_IDS.map((b) => levers.buffers[b])) * UNIT_COSTS.bufferRackPerUnitGBP,
    pfmeaActionsGBP: pfmeaActionsCostGBP(levers),
    designConcessionsGBP: sum(levers.designConcessions.map((id) => DESIGN_CONCESSIONS.find((d) => d.id === id)?.costGBP ?? 0)),
    ...programmeCosts(levers),
    commissioningFloatGBP: levers.commissioningFloatWeeks * UNIT_COSTS.commissioningFloatPerWeekGBP,
    penaltiesGBP: levers.penalties.costGBP,
  };
  const totalGBP = sum(Object.values(parts));
  const budgetGBP = SCENARIOS[levers.scenario].budgetGBP;
  return { ...parts, totalGBP, budgetGBP, varianceGBP: budgetGBP - totalGBP };
}

/** Direct heads per shift across the plant (automation reduces machine tending). */
export function headsPerShift(levers: PlantLevers): number {
  const lf = AUTOMATION[levers.automation].labourFactor;
  const h = BASE_HEADS_PER_SHIFT;
  return (h.Cell1 + h.Cell2 + h.Cell4) * lf + h.ZoneC + h.materialHandling + levers.operators;
}

/** Weekly conversion cost = labour (heads × hours × rate × shift premium) + depreciation. */
export function weeklyConversionCostGBP(levers: PlantLevers): number {
  const shift = SHIFTS[levers.shiftPattern];
  const labour = headsPerShift(levers) * shift.hoursPerWeek * UNIT_COSTS.labourRatePerHourGBP * shift.labourPremium;
  return labour + machineCapexGBP(levers) / UNIT_COSTS.depreciationWeeks;
}
