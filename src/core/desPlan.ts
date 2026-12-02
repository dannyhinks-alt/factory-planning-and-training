/**
 * Lite DES set-up: the levelled order book, finite buffer capacities,
 * breakdown rates, heat-treat and stranger delays, and the event-card
 * disturbance windows. The simulation itself lives in des.ts.
 */
import { effectivePullMode, minutesPerWorkingDay } from './calendar';
import { eventDesEffects, type DesEventEffect, type EventCardId } from './events';
import { buildPlantModel, type PlantModel } from './plant';
import { heatTreatQueue } from './queueing';
import { rampLoss } from './schedule';
import { SCENARIOS } from './scenarios';
import { PRODUCT_FAMILY_IDS, STATION_IDS, type PlantLevers, type ProductFamilyId } from './schema';
import { sum } from './util';

export interface DesOptions {
  seed?: number;
  /** Measured weeks (after warm-up). */
  weeks?: number;
  warmupWeeks?: number;
  demandMultiplier?: number;
  includeRampLoss?: boolean;
  /** Event cards played into the run; each starts one week into the measured window. */
  eventCards?: readonly EventCardId[];
}

export interface DesJob {
  family: ProductFamilyId;
  units: number;
  /** Mean gap before this order arrives (minutes). */
  meanGapMin: number;
}

export interface PlannedEffect extends DesEventEffect {
  startMin: number;
  endMin: number;
}

export interface DesPlan {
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
  mtbfMin: number[];
  absentProbability: number;
  supplyCoverMin: number;
  leadAllowanceMin: number;
  arrivalShape: number;
  pushCongestion: boolean;
  heatTreatWaitMin: number;
  strangerReleaseDelayMin: number;
  strangerSetupMin: number;
  /** PFMEA defect rate per station; night drift and fatigue defects land at Cell 3. */
  defectRate: number[];
  reworkShare: number[];
  concessionRate: number;
  events: PlannedEffect[];
}

/** A value larger than any simulated time: "no limit". */
export const BIG = 1e9;

/**
 * Heijunka-levelled order book: each family's batches are spread evenly
 * through the release horizon, then interleaved.
 */
function levelledJobs(model: PlantModel, batch: number, releaseWeeks: number): DesJob[] {
  const minutesPerUnit = model.weekMin / model.totalDemand;
  const seq: { family: ProductFamilyId; units: number; key: number }[] = [];
  for (const f of PRODUCT_FAMILY_IDS) {
    const totalUnits = Math.round(model.demand[f] * releaseWeeks);
    const n = Math.ceil(totalUnits / batch);
    for (let i = 0; i < n; i++) seq.push({ family: f, units: Math.min(batch, totalUnits - i * batch), key: (i + 0.5) / n });
  }
  seq.sort((a, b) => a.key - b.key || a.family.localeCompare(b.family));
  return seq.map((s) => ({ family: s.family, units: s.units, meanGapMin: s.units * minutesPerUnit }));
}

/**
 * Buffer capacity (in transfer batches) in front of each station.
 * Push has no limit; CONWIP allows two extra cards per link; kanban holds
 * whole batches only. The furnace hand-off in front of Cell 2 is one batch.
 */
function bufferCaps(levers: PlantLevers): { caps: number[]; conwipLimit: number } {
  const mode = effectivePullMode(levers);
  const batch = levers.transferBatch;
  const slots = (units: number): number => Math.floor(units / batch);
  const linkUnits = [0, levers.buffers.B2, levers.buffers.B3, batch, levers.buffers.B4];
  const caps = linkUnits.map((u, j) => (j === 0 || mode === 'Push' ? BIG : mode === 'CONWIP' ? slots(u) + 2 : slots(u)));
  const conwipLimit = mode === 'CONWIP' ? slots(levers.buffers.B2 + levers.buffers.B3 + levers.buffers.B4) + STATION_IDS.length + 1 : BIG;
  return { caps, conwipLimit };
}

/** Mean time between failures from breakdown availability: MTBF = MTTR × A / (1 − A). */
function mtbfMinutes(model: PlantModel): number[] {
  return STATION_IDS.map((s) => {
    const st = model.stations[s];
    return st.breakdownAvailability >= 0.9999 ? Infinity : (st.mttrMin * st.breakdownAvailability) / (1 - st.breakdownAvailability);
  });
}

/** Event disturbances start one week into the measured window. */
function plannedEvents(levers: PlantLevers, cards: readonly EventCardId[], windowStart: number, weekMin: number): PlannedEffect[] {
  const start = windowStart + weekMin;
  return cards.flatMap((c) => eventDesEffects(levers, c).map((e) => ({ ...e, startMin: start, endMin: start + e.durationWeeks * weekMin })));
}

/** Stranger timing: campaign wait before release, and the changeover shared across a campaign. */
function strangerTiming(model: PlantModel, minutesPerDay: number): { delay: number; setup: number } {
  const s = model.stranger;
  const share = s.strangerBatchesPerWeek > 0 ? s.slotsPerWeek / s.strangerBatchesPerWeek : 1;
  return { delay: s.waitDays * minutesPerDay, setup: Math.max(model.stations.Cell1.setupMin, s.changeoverMin * share) };
}

/** Per-station defect rates and the share of defects that loop back as rework rather than scrap. */
function defectProfile(model: PlantModel): { defectRate: number[]; reworkShare: number[]; concessionRate: number } {
  const q = model.quality;
  const drift = Math.max(0, 1 - q.rft - q.internalDefectRate);
  const defectRate = STATION_IDS.map((s) => q.routing[s].defectRate + (s === 'Cell3' ? drift : 0));
  const reworkShare = STATION_IDS.map((s, i) => {
    const r = q.routing[s];
    const total = defectRate[i] as number;
    return total > 0 ? (r.reworkRate + (s === 'Cell3' ? drift : 0)) / total : 1;
  });
  return { defectRate, reworkShare, concessionRate: sum(STATION_IDS.map((s) => q.routing[s].concessionRate)) };
}

/** Assemble the DES plan for a lever set. */
export function buildDesPlan(levers: PlantLevers, opts: DesOptions = {}): DesPlan {
  const weeks = opts.weeks ?? 8;
  const warmup = opts.warmupWeeks ?? 1;
  const dm = opts.demandMultiplier ?? 1;
  const model = buildPlantModel(levers, dm);
  const sc = SCENARIOS[levers.scenario];
  const minutesPerDay = minutesPerWorkingDay(levers);
  const windowStart = warmup * model.weekMin;
  const stranger = strangerTiming(model, minutesPerDay);
  return {
    levers,
    model,
    jobs: levelledJobs(model, levers.transferBatch, warmup + weeks + 1),
    ...bufferCaps(levers),
    weekMin: model.weekMin,
    minutesPerDay,
    windowStart,
    windowEnd: (warmup + weeks) * model.weekMin,
    measuredWeeks: weeks,
    rampLoss: opts.includeRampLoss === false ? 0 : rampLoss(levers),
    mtbfMin: mtbfMinutes(model),
    absentProbability: sc.absenteeism * (1 - 0.8 * (levers.crossTrainingPercent / 100)),
    supplyCoverMin: (levers.buffers.B1 * model.weekMin) / model.totalDemand,
    leadAllowanceMin: sc.charter.leadTimeTargetDays * minutesPerDay,
    arrivalShape: Math.max(1, Math.round(1 / sc.orderArrivalCv2)),
    pushCongestion: effectivePullMode(levers) === 'Push',
    heatTreatWaitMin: heatTreatQueue(levers, dm).totalMin,
    strangerReleaseDelayMin: stranger.delay,
    strangerSetupMin: stranger.setup,
    ...defectProfile(model),
    events: plannedEvents(levers, opts.eventCards ?? [], windowStart, model.weekMin),
  };
}
