/**
 * Day-1 (or Year-N) SQCDP KPIs: capacity coverage, lead time, OTIF, RFT,
 * escapes, unit cost (conversion + failure cost of quality).
 */
import { minutesPerWorkingDay, effectivePullMode } from './calendar';
import { BUFFER_AREA } from './data';
import { computeCostOfQuality, type CostOfQuality } from './costOfQuality';
import { weeklyConversionCostGBP } from './costing';
import { CONCESSION_HOLD_DAYS, PULL } from './levers';
import { buildPlantModel, type PlantModel } from './plant';
import { heatTreatQueue, kanbanStockMin, kingmanWaitMin, type HeatTreatQueue } from './queueing';
import { rampLoss } from './schedule';
import { SCENARIOS } from './scenarios';
import { PRODUCT_FAMILY_IDS, STATION_IDS, type PlantLevers, type StationId } from './schema';
import { clamp, sum } from './util';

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
  heatTreatQueue: HeatTreatQueue;
  strangerWaitDays: number;
  strangerStarvationMinPerWeek: number;
  escapePpm: number;
  unitCostGBP: number;
  costOfQuality: CostOfQuality;
  taktMin: number;
  wipUnits: number;
  rampLossPct: number;
}

/** Whole transfer batches a buffer can hold (Push adds floor overflow). */
function bufferSlots(levers: PlantLevers, units: number): number {
  return Math.floor((units + (levers.pullMode === 'Push' ? BUFFER_AREA.pushOverflowUnits : 0)) / levers.transferBatch);
}

/** Queue + process time through the five stations (Kingman per station, pull-mode queue factor). */
function stationFlowMin(model: PlantModel, ramp: number): number {
  const sc = SCENARIOS[model.levers.scenario];
  const queueFactor = PULL[effectivePullMode(model.levers)].queueFactor;
  let flow = 0;
  for (const s of STATION_IDS) {
    const st = model.stations[s];
    const batches = sum(PRODUCT_FAMILY_IDS.filter((f) => st.unitTimeMin[f] > 0).map((f) => model.demand[f] / model.levers.transferBatch));
    if (batches <= 0) continue;
    const te = st.loadMinPerWeek / batches / st.availability;
    flow += te + kingmanWaitMin(sc.orderArrivalCv2, sc.variabilityCv ** 2, st.utilisation / (1 - ramp), te) * queueFactor;
  }
  return flow;
}

interface LeadTimeParts {
  leadTimeDays: number;
  flowMin: number;
  heatTreat: HeatTreatQueue;
  strangerShare: number;
  concessionRate: number;
}

/**
 * Lead time = station flow + kanban stock residence + heat-treat batch queue
 * + stranger campaign wait (stranger share) + 5-day concession hold (concession share).
 */
function leadTime(model: PlantModel, ramp: number, demandMultiplier: number): LeadTimeParts {
  const levers = model.levers;
  const day = minutesPerWorkingDay(levers);
  const heatTreat = heatTreatQueue(levers, demandMultiplier);
  const strangerShare = model.demand.F4 / model.totalDemand;
  const concessionRate = sum(STATION_IDS.map((s) => model.quality.routing[s].concessionRate));
  const flowMin = stationFlowMin(model, ramp) + kanbanStockMin(levers, model.weekMin / model.totalDemand) + heatTreat.totalMin;
  const leadTimeDays = flowMin / day + strangerShare * model.stranger.waitDays + concessionRate * CONCESSION_HOLD_DAYS;
  return { leadTimeDays, flowMin, heatTreat, strangerShare, concessionRate };
}

/** OTIF as a product of independent loss factors. */
function otifEstimate(model: PlantModel, coverage: number, maxUtil: number, ramp: number, lt: LeadTimeParts): number {
  const levers = model.levers;
  const sc = SCENARIOS[levers.scenario];
  const target = sc.charter.leadTimeTargetDays;
  const pull = PULL[effectivePullMode(levers)];
  // Pull discipline (two-bin kanban has no bins for strangers).
  const pullFactor = pull.otifFactor * (1 - pull.strangerPenalty * lt.strangerShare);
  // Thin buffers B2–B4 expose the flow to variability.
  const exposure = (['B2', 'B3', 'B4'] as const).reduce((a, b) => a + 1 / (1 + bufferSlots(levers, levers.buffers[b])), 0) / 3;
  const bufferLoss = 0.05 * (sc.variabilityCv / 0.25) * exposure;
  // Goods-in cover B1 protects against late supply.
  const supplyLoss = sc.supplyLateProbability * 0.25 * Math.exp(-levers.buffers.B1 / 6);
  const queueRisk = clamp((maxUtil - 0.88) * 1.5, 0, 0.6);
  const reworkLoss = (1 - model.quality.rft) * 0.3;
  // Strangers that wait for a campaign slot miss their due date.
  const strangerLate = lt.strangerShare * clamp((model.stranger.waitDays + lt.leadTimeDays - target) / target, 0, 1);
  const leadPenalty = clamp(((lt.leadTimeDays - target) / target) * 0.3, 0, 0.5);
  const factors = [pullFactor, 1 - bufferLoss, 1 - supplyLoss, 1 - queueRisk, 1 - reworkLoss, 1 - lt.concessionRate, 1 - strangerLate, 1 - leadPenalty, 1 - ramp * 0.25];
  return coverage * factors.reduce((a, b) => a * b, 1);
}

/** Deterministic SQCDP evaluation for Day 1 (or a later year with growth). */
export function evaluatePlant(levers: PlantLevers, opts: { demandMultiplier?: number; year?: number; includeRampLoss?: boolean } = {}): PlantKpis {
  const dm = opts.demandMultiplier ?? 1;
  const model = buildPlantModel(levers, dm, opts.year ?? 1);
  const ramp = opts.includeRampLoss === false ? 0 : rampLoss(levers);
  const maxUtil = model.maxUtilisation / (1 - ramp);
  const coverage = Math.min(1, 1 / maxUtil);
  const throughput = model.totalDemand * coverage;
  const lt = leadTime(model, ramp, dm);
  const coq = computeCostOfQuality(levers, model, throughput);
  const utilisationPct = Object.fromEntries(STATION_IDS.map((s) => [s, model.stations[s].utilisation * 100])) as Record<StationId, number>;
  return {
    demandPerWeek: model.totalDemand,
    throughputPerWeek: throughput,
    capacityCoverage: coverage,
    bottleneck: model.bottleneck,
    bottleneckUtilisationPct: model.maxUtilisation * 100,
    utilisationPct,
    plantOeePct: model.plantOee * 100,
    rftPct: model.quality.rft * 100,
    otifPct: otifEstimate(model, coverage, maxUtil, ramp, lt) * 100,
    leadTimeDays: lt.leadTimeDays,
    heatTreatQueue: lt.heatTreat,
    strangerWaitDays: model.stranger.waitDays,
    strangerStarvationMinPerWeek: model.stranger.starvationMinPerWeek,
    escapePpm: model.quality.escapePpm,
    unitCostGBP: throughput > 0 ? weeklyConversionCostGBP(levers) / throughput + coq.failurePerUnitGBP : Infinity,
    costOfQuality: coq,
    taktMin: model.weekMin / model.totalDemand,
    wipUnits: (lt.flowMin / model.weekMin) * throughput,
    rampLossPct: ramp * 100,
  };
}
