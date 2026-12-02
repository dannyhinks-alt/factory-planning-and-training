/**
 * Lite discrete-event simulation (DES) of the five-station serial flow line
 * with finite buffers (blocking after service), plus the built-in 500-run
 * Monte Carlo across all four product routes.
 */
import { BIG, buildDesPlan, type DesJob, type DesOptions, type DesPlan, type PlannedEffect } from './desPlan';
import { CONCESSION_HOLD_DAYS, REWORK_LOOP_FACTOR } from './levers';
import { band, createRng, type Rng } from './rng';
import { SCENARIOS } from './scenarios';
import { PRODUCT_FAMILY_IDS, STATION_IDS, type PercentileBand, type ProductFamilyId, type StationId } from './schema';

export type { DesOptions } from './desPlan';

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

interface Tally {
  measured: number;
  onTime: number;
  leadSum: number;
  shippedInWindow: number;
}

interface RunState {
  rng: Rng;
  departures: Float64Array[];
  busy: Float64Array;
  lastFamily: (ProductFamilyId | null)[];
  outageDone: boolean[];
  orderClock: number;
  completedPtr: number;
  unitsPrefix: Float64Array;
  lastCompletion: number;
  total: Tally;
  family: Record<ProductFamilyId, Tally>;
}

const CELL3 = STATION_IDS.indexOf('Cell3');
const CELL1 = STATION_IDS.indexOf('Cell1');
const ZONE_C = STATION_IDS.indexOf('ZoneC');
const LAST = STATION_IDS.length - 1;

const emptyTally = (): Tally => ({ measured: 0, onTime: 0, leadSum: 0, shippedInWindow: 0 });

function createState(plan: DesPlan, rng: Rng): RunState {
  const n = plan.jobs.length;
  return {
    rng,
    departures: STATION_IDS.map(() => new Float64Array(n)),
    busy: new Float64Array(STATION_IDS.length),
    lastFamily: STATION_IDS.map(() => null),
    outageDone: plan.events.map(() => false),
    orderClock: 0,
    completedPtr: 0,
    unitsPrefix: new Float64Array(n + 1),
    lastCompletion: 0,
    total: emptyTally(),
    family: Object.fromEntries(PRODUCT_FAMILY_IDS.map((f) => [f, emptyTally()])) as Record<ProductFamilyId, Tally>,
  };
}

/** Events of one kind active at time t. */
function activeEvents(plan: DesPlan, kind: PlannedEffect['kind'], t: number): PlannedEffect[] {
  return plan.events.filter((e) => e.kind === kind && t >= e.startMin && t < e.endMin);
}

/** Customer orders arrive with gamma-distributed gaps (shape = 1 / ca²); a pull-in shortens the gaps. */
function nextOrderTime(plan: DesPlan, state: RunState, job: DesJob): number {
  let gap = 0;
  for (let g = 0; g < plan.arrivalShape; g++) gap += state.rng.exponential(job.meanGapMin / plan.arrivalShape);
  const surge = activeEvents(plan, 'demandSurge', state.orderClock).reduce((a, e) => a * (e.factor ?? 1), 1);
  state.orderClock += gap / surge;
  return state.orderClock;
}

/**
 * Material-ready time: late supply (beyond the B1 goods-in cover), supplier
 * holds and the stranger campaign wait can each hold the job.
 */
function materialReadyTime(plan: DesPlan, state: RunState, job: DesJob, ordered: number): number {
  const sc = SCENARIOS[plan.levers.scenario];
  let ready = ordered;
  if (state.rng.bernoulli(sc.supplyLateProbability)) ready += Math.max(0, state.rng.exponential(0.25 * plan.minutesPerDay) - plan.supplyCoverMin);
  for (const e of activeEvents(plan, 'supplyHold', ordered)) ready += Math.max(0, (e.minutes ?? 0) - plan.supplyCoverMin);
  if (job.family === 'F4') ready += plan.strangerReleaseDelayMin;
  return ready;
}

/** CONWIP: the k-th job in the line may not start until job k − limit has shipped. */
function conwipRelease(plan: DesPlan, state: RunState, pos: number, ready: number): number {
  if (plan.conwipLimit >= BIG || pos < plan.conwipLimit) return ready;
  return Math.max(ready, state.departures[LAST]?.[pos - plan.conwipLimit] ?? 0);
}

/** Push: uncapped WIP congests the floor (search, handling, expediting): +0.4% time per unit of WIP. */
function congestionFactor(plan: DesPlan, state: RunState, k: number, release: number): number {
  if (!plan.pushCongestion) return 1;
  const last = state.departures[LAST] as Float64Array;
  while (state.completedPtr < k && (last[state.completedPtr] as number) <= release) state.completedPtr++;
  return 1 + 0.004 * ((state.unitsPrefix[k] as number) - (state.unitsPrefix[state.completedPtr] as number));
}

/** Breakdowns during a busy period: failures arrive at 1/MTBF, each repair ~ exponential(MTTR). */
function breakdownDelay(rng: Rng, mtbf: number, mttr: number, service: number): number {
  if (!Number.isFinite(mtbf)) return 0;
  let repairs = 0;
  for (let t = rng.exponential(mtbf); t < service; t += rng.exponential(mtbf)) repairs += rng.exponential(mttr);
  return repairs;
}

/** Event outages (applied once) and slowdowns for station j starting work at time t. */
function eventDelay(plan: DesPlan, state: RunState, j: number, t: number, service: number): number {
  const station = STATION_IDS[j];
  let extra = 0;
  plan.events.forEach((e, i) => {
    if (e.station !== station || t < e.startMin) return;
    if (e.kind === 'outage' && !state.outageDone[i]) {
      state.outageDone[i] = true;
      extra += e.minutes ?? 0;
    }
    if (e.kind === 'slowdown' && t < e.endMin) extra += service * ((e.factor ?? 1) - 1);
  });
  return extra;
}

/**
 * Service time at station j: set-up on a family change (stranger changeover
 * at Cell 1), lognormal run time, congestion, ramp loss, an absent assembler,
 * rework loops (60% of op time) and scrap re-makes, then breakdowns.
 */
function stationService(plan: DesPlan, state: RunState, j: number, job: DesJob, congestion: number): number {
  const st = plan.model.stations[STATION_IDS[j] as StationId];
  const unitTime = st.unitTimeMin[job.family];
  if (unitTime <= 0) return 0;
  const { rng } = state;
  const familyChange = state.lastFamily[j] !== job.family;
  state.lastFamily[j] = job.family;
  const setup = !familyChange ? 0 : j === CELL1 && job.family === 'F4' ? plan.strangerSetupMin : st.setupMin;
  const cv = SCENARIOS[plan.levers.scenario].variabilityCv;
  let service = ((setup + job.units * unitTime * rng.lognormalMeanOne(cv)) * congestion) / (st.plannedAvailability * (1 - plan.rampLoss));
  const ops = plan.levers.operators;
  if (j === CELL3 && rng.bernoulli(plan.absentProbability)) service *= ops / Math.max(1, ops - 1);
  const defects = rng.binomial(job.units, plan.defectRate[j] as number);
  const share = plan.reworkShare[j] as number;
  service += defects * unitTime * (share * REWORK_LOOP_FACTOR + (1 - share));
  return service + breakdownDelay(rng, plan.mtbfMin[j] as number, st.mttrMin, service);
}

/**
 * When a buffer slot in front of station j frees up. Parts waiting for a
 * furnace charge move to the furnace staging area, so they free their B2 slot.
 */
function slotFreeTime(plan: DesPlan, state: RunState, j: number, idx: number): number {
  const t = (state.departures[j] as Float64Array)[idx] as number;
  return j === ZONE_C ? t - plan.heatTreatWaitMin : t;
}

/** Push one job (line position k) through every station; returns its ship time. */
function processJob(plan: DesPlan, state: RunState, k: number, job: DesJob, release: number): number {
  const congestion = congestionFactor(plan, state, k, release);
  const D = state.departures;
  for (let j = 0; j <= LAST; j++) {
    let arrive = j === 0 ? release : ((D[j - 1] as Float64Array)[k] as number);
    // Heat treat: the part waits for its furnace charge to fill and a certified operator.
    if (j === ZONE_C) arrive += plan.heatTreatWaitMin;
    const start = Math.max(arrive, k > 0 ? ((D[j] as Float64Array)[k - 1] as number) : 0);
    let service = stationService(plan, state, j, job, congestion);
    service += eventDelay(plan, state, j, start, service);
    state.busy[j] = (state.busy[j] as number) + service;
    let depart = start + service;
    const cap = j < LAST ? (plan.caps[j + 1] as number) : BIG;
    if (cap < BIG && k - cap - 1 >= 0) depart = Math.max(depart, slotFreeTime(plan, state, j + 1, k - cap - 1));
    (D[j] as Float64Array)[k] = depart;
  }
  return (D[LAST] as Float64Array)[k] as number;
}

/** Concession units wait 5 working days on customer hold; quarantine events hold the whole job. */
function shipHoldMin(plan: DesPlan, state: RunState, done: number): { holdAll: number; concessionUnits: (units: number) => number } {
  const holdAll = activeEvents(plan, 'quarantine', done).reduce((a, e) => a + (e.minutes ?? 0), 0);
  return { holdAll, concessionUnits: (units) => state.rng.binomial(units, plan.concessionRate) };
}

/** Add a finished job to the overall and family tallies. */
function recordJob(plan: DesPlan, state: RunState, job: DesJob, ordered: number, done: number): void {
  const hold = shipHoldMin(plan, state, done);
  const shipped = done + hold.holdAll;
  const conc = hold.concessionUnits(job.units);
  const concHold = CONCESSION_HOLD_DAYS * plan.minutesPerDay;
  state.lastCompletion = Math.max(state.lastCompletion, done);
  const inWindow = shipped >= plan.windowStart && shipped < plan.windowEnd;
  const measured = ordered >= plan.windowStart && ordered < plan.windowEnd;
  for (const t of [state.total, state.family[job.family]]) {
    if (inWindow) t.shippedInWindow += job.units;
    if (!measured) continue;
    t.measured += job.units;
    t.leadSum += (shipped - ordered) * job.units + conc * concHold;
    const due = ordered + plan.leadAllowanceMin;
    if (shipped <= due) t.onTime += job.units - conc;
    if (shipped + concHold <= due) t.onTime += conc;
  }
}

/** Busy share of each station over the run and the busiest (the dynamic bottleneck). */
function stationBusy(state: RunState): { stationBusyPct: Record<StationId, number>; bottleneck: StationId } {
  const stationBusyPct = {} as Record<StationId, number>;
  let bottleneck: StationId = 'Cell1';
  STATION_IDS.forEach((s, j) => {
    stationBusyPct[s] = state.lastCompletion > 0 ? ((state.busy[j] as number) / state.lastCompletion) * 100 : 0;
    if (stationBusyPct[s] > stationBusyPct[bottleneck]) bottleneck = s;
  });
  return { stationBusyPct, bottleneck };
}

/** Convert a tally into throughput, OTIF and mean lead time. */
function tallyStats(plan: DesPlan, t: Tally): FamilyDesStats {
  return {
    units: t.measured,
    throughputPerWeek: t.shippedInWindow / plan.measuredWeeks,
    otifPct: t.measured > 0 ? (t.onTime / t.measured) * 100 : 100,
    meanLeadTimeDays: t.measured > 0 ? t.leadSum / t.measured / plan.minutesPerDay : 0,
  };
}

/** One full replication. */
function simulate(plan: DesPlan, rng: Rng, seed: number): DesRunResult {
  const state = createState(plan, rng);
  const ordered = plan.jobs.map((job) => nextOrderTime(plan, state, job));
  const ready = plan.jobs.map((job, k) => materialReadyTime(plan, state, job, ordered[k] as number));
  // Jobs enter the line in the order their material is ready (a held job does not block the rest).
  const sequence = plan.jobs.map((_, k) => k).sort((a, b) => (ready[a] as number) - (ready[b] as number));
  sequence.forEach((k, pos) => {
    const job = plan.jobs[k] as DesJob;
    state.unitsPrefix[pos + 1] = (state.unitsPrefix[pos] as number) + job.units;
    const done = processJob(plan, state, pos, job, conwipRelease(plan, state, pos, ready[k] as number));
    recordJob(plan, state, job, ordered[k] as number, done);
  });
  const total = tallyStats(plan, state.total);
  const perFamily = Object.fromEntries(PRODUCT_FAMILY_IDS.map((f) => [f, tallyStats(plan, state.family[f])])) as Record<ProductFamilyId, FamilyDesStats>;
  return {
    seed,
    demandPerWeek: plan.model.totalDemand,
    throughputPerWeek: total.throughputPerWeek,
    otifPct: total.otifPct,
    meanLeadTimeDays: total.meanLeadTimeDays,
    ...stationBusy(state),
    perFamily,
  };
}

/** Single Lite DES run. */
export function runLiteDES(levers: Parameters<typeof buildDesPlan>[0], opts: DesOptions = {}): DesRunResult {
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

/** Percentile bands per family across replications. */
function familyBands(results: DesRunResult[]): MonteCarloResult['perFamily'] {
  const out = {} as MonteCarloResult['perFamily'];
  for (const f of PRODUCT_FAMILY_IDS) {
    out[f] = {
      throughputPerWeek: band(results.map((r) => r.perFamily[f].throughputPerWeek)),
      otifPct: band(results.map((r) => r.perFamily[f].otifPct)),
      leadTimeDays: band(results.map((r) => r.perFamily[f].meanLeadTimeDays)),
    };
  }
  return out;
}

/** Built-in 500-run Monte Carlo over the Lite DES (each run has its own derived seed). */
export function runMonteCarlo(levers: Parameters<typeof buildDesPlan>[0], opts: DesOptions & { runs?: number } = {}): MonteCarloResult {
  const runs = opts.runs ?? 500;
  const seed = opts.seed ?? 4321;
  const plan = buildDesPlan(levers, opts);
  const results: DesRunResult[] = [];
  for (let r = 0; r < runs; r++) {
    const runSeed = (seed + Math.imul(r + 1, 0x9e3779b1)) >>> 0;
    results.push(simulate(plan, createRng(runSeed), runSeed));
  }
  const bottleneckFrequency = Object.fromEntries(STATION_IDS.map((s) => [s, 0])) as Record<StationId, number>;
  for (const r of results) bottleneckFrequency[r.bottleneck]++;
  const target = SCENARIOS[levers.scenario].charter.otifTargetPct;
  return {
    runs,
    seed,
    demandPerWeek: plan.model.totalDemand,
    throughputPerWeek: band(results.map((r) => r.throughputPerWeek)),
    otifPct: band(results.map((r) => r.otifPct)),
    leadTimeDays: band(results.map((r) => r.meanLeadTimeDays)),
    perFamily: familyBands(results),
    bottleneckFrequency,
    probabilityMeetsOtifTarget: results.filter((r) => r.otifPct >= target).length / runs,
  };
}
