/**
 * Queueing physics: Kingman (VUT) waiting time, heat-treat furnace batch
 * queuing, stranger changeover campaigns (and the starvation they cause at
 * Cell 2), and kanban stock residence.
 */
import { minutesPerWorkingDay, weekMinutes } from './calendar';
import { BUFFER_AREA, PRODUCT_FAMILIES, STATION_SETUP_MIN, type HeatTreatRecipe } from './data';
import { PULL, SHIFTS, SMED_SETUP_FACTOR, STRANGER_CHANGEOVER } from './levers';
import { SCENARIOS, scenarioDemand, totalDemand } from './scenarios';
import { BUFFER_IDS, PRODUCT_FAMILY_IDS, type PlantLevers } from './schema';
import { clamp } from './util';

/** Kingman / VUT: wait = ((ca² + cs²) / 2) × (u / (1 − u)) × te. Utilisation capped at 97%. */
export function kingmanWaitMin(ca2: number, cs2: number, utilisation: number, processMin: number): number {
  const u = Math.min(0.97, Math.max(0, utilisation));
  return ((ca2 + cs2) / 2) * (u / (1 - u)) * processMin;
}

/** Share of shifts covered by a Level-3 certified furnace operator. */
export function certifiedFurnaceCover(levers: PlantLevers): number {
  const trained = levers.pfmeaActions.includes('TrainingToLevel3') ? 0.45 : 0;
  return clamp(SCENARIOS[levers.scenario].certifiedFurnaceCover + 0.5 * (levers.crossTrainingPercent / 100) + trained, 0, 1);
}

export interface HeatTreatQueue {
  furnaceLoadUnits: number;
  fillWaitMin: number;
  certifiedGapMin: number;
  totalMin: number;
  totalDays: number;
}

/** Weekly demand by heat-treat recipe group. */
function recipeDemand(levers: PlantLevers, demandMultiplier: number): Map<HeatTreatRecipe, number> {
  const demand = scenarioDemand(levers.scenario, demandMultiplier);
  const byRecipe = new Map<HeatTreatRecipe, number>();
  for (const f of PRODUCT_FAMILY_IDS) {
    const r = PRODUCT_FAMILIES[f].heatTreatRecipe;
    byRecipe.set(r, (byRecipe.get(r) ?? 0) + demand[f]);
  }
  return byRecipe;
}

/**
 * Heat-treat furnace batch queuing. A part waits on average half a charge
 * ((load − 1) / 2 arrivals) for its recipe group to fill the furnace. A
 * furnace recipe interlock validates mixed loads, so all families pool.
 * The charge also waits for a shift with a certified operator (half a day).
 */
export function heatTreatQueue(levers: PlantLevers, demandMultiplier = 1): HeatTreatQueue {
  const load = SCENARIOS[levers.scenario].furnaceLoadUnits;
  const weekMin = weekMinutes(levers);
  const total = totalDemand(scenarioDemand(levers.scenario, demandMultiplier));
  let fillWaitMin = ((load - 1) / 2) * (weekMin / total);
  if (!levers.pfmeaActions.includes('FurnaceRecipeInterlock')) {
    fillWaitMin = 0;
    for (const d of recipeDemand(levers, demandMultiplier).values()) {
      fillWaitMin += (d / total) * ((load - 1) / 2) * (weekMin / d);
    }
  }
  const certifiedGapMin = (1 - certifiedFurnaceCover(levers)) * minutesPerWorkingDay(levers) * 0.5;
  const totalMin = fillWaitMin + certifiedGapMin;
  return { furnaceLoadUnits: load, fillWaitMin, certifiedGapMin, totalMin, totalDays: totalMin / minutesPerWorkingDay(levers) };
}

export interface StrangerCampaign {
  changeoverMin: number;
  strangerBatchesPerWeek: number;
  slotsPerWeek: number;
  campaigning: boolean;
  waitDays: number;
  starvationMinPerWeek: number;
  extraCell1MinPerWeek: number;
}

/** Legacy stranger changeover after SMED and dedicated quick-change fixtures. */
export function strangerChangeoverMin(levers: PlantLevers): number {
  return (
    SCENARIOS[levers.scenario].strangerChangeoverMin *
    (levers.packages.SMED ? STRANGER_CHANGEOVER.smedFactor : 1) *
    (levers.localFixtures ? STRANGER_CHANGEOVER.dedicatedFixtureFactor : 1)
  );
}

/**
 * Stranger changeover starvation. Planners cap stranger changeovers at 10% of
 * Cell 1 time; beyond that strangers are campaigned and wait for a slot. Each
 * changeover stops flow from Cell 1: once B3 runs dry, Cell 2 (the constraint) starves.
 */
export function strangerCampaign(levers: PlantLevers, cell2UnitTimeMin: number, demandMultiplier = 1): StrangerCampaign {
  const changeoverMin = strangerChangeoverMin(levers);
  const weekMin = weekMinutes(levers);
  const batches = scenarioDemand(levers.scenario, demandMultiplier).F4 / levers.transferBatch;
  const maxSlots = (STRANGER_CHANGEOVER.maxChangeoverShare * weekMin) / changeoverMin;
  const slotsPerWeek = Math.min(batches, maxSlots);
  const campaigning = maxSlots < batches;
  const kitting = PULL[levers.pullMode].strangerKittingDays;
  const waitDays = (campaigning ? (0.5 * SHIFTS[levers.shiftPattern].workDaysPerWeek) / slotsPerWeek : 0) + kitting;
  const coverMin = PULL[levers.pullMode].bufferFill * levers.buffers.B3 * cell2UnitTimeMin;
  const normalSetup = STATION_SETUP_MIN.Cell1 * (levers.packages.SMED ? SMED_SETUP_FACTOR : 1);
  return {
    changeoverMin,
    strangerBatchesPerWeek: batches,
    slotsPerWeek,
    campaigning,
    waitDays,
    starvationMinPerWeek: slotsPerWeek * Math.max(0, changeoverMin - coverMin),
    extraCell1MinPerWeek: Math.max(0, slotsPerWeek * changeoverMin - batches * normalSetup),
  };
}

/** Time a unit spends sitting in kanban stock: Σ (fill × buffer size) × takt. Push adds floor overflow. */
export function kanbanStockMin(levers: PlantLevers, taktMin: number): number {
  const fill = PULL[levers.pullMode].bufferFill;
  const overflow = levers.pullMode === 'Push' ? BUFFER_AREA.pushOverflowUnits : 0;
  let units = 0;
  for (const b of BUFFER_IDS) units += fill * levers.buffers[b] + overflow;
  return units * taktMin;
}
