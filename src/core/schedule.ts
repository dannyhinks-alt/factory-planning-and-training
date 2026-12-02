/**
 * Milestone Gantt (Wk 0–28+), schedule Monte Carlo and Day-1 ramp loss.
 */
import { FOOTPRINTS } from './data';
import { AUTOMATION, PACKAGE_COSTS, PROGRAMME, PROVENANCES } from './levers';
import { DESIGN_CONCESSIONS, PFMEA_ACTIONS } from './pfmeaLibrary';
import { band, createRng } from './rng';
import { SCENARIOS } from './scenarios';
import { MAJOR_PACKAGES, type PercentileBand, type PlantLevers } from './schema';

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
  preFloatWeek: number;
  sopWeek: number;
  deadlineWeek: number;
  slackWeeks: number;
  machineLeadWeeks: number;
}

/** Machine lead = provenance lead + automation integration + scenario supply disruption. */
export function machineLeadWeeks(levers: PlantLevers): number {
  return PROVENANCES[levers.provenance].leadTimeWeeks + AUTOMATION[levers.automation].extraLeadWeeks + SCENARIOS[levers.scenario].machineLeadExtraWeeks;
}

/** Integration runs in parallel: the longest of packages, PFMEA actions, concessions and training. */
export function integrationWeeks(levers: PlantLevers): number {
  const pkg = MAJOR_PACKAGES.filter((p) => levers.packages[p]).map((p) => PACKAGE_COSTS[p].implementWeeks);
  const actions = levers.pfmeaActions.map((id) => PFMEA_ACTIONS[id]?.leadTimeWeeks ?? 0);
  const dc = levers.designConcessions.map((id) => DESIGN_CONCESSIONS.find((d) => d.id === id)?.weeks ?? 0);
  const training = Math.ceil((levers.crossTrainingPercent / 100) * PROGRAMME.maxCrossTrainingWeeks);
  return Math.max(0, ...pkg, ...actions, ...dc, training);
}

interface Milestones {
  g1End: number;
  g2End: number;
  leadEnd: number;
  fatEnd: number;
  siteEnd: number;
  installStart: number;
  installEnd: number;
  integEnd: number;
  penaltyEnd: number;
  commEnd: number;
  sop: number;
}

/** Forward pass through the programme network. */
function milestones(levers: PlantLevers): Milestones {
  const P = PROGRAMME;
  const g1End = P.defineWeeks;
  const g2End = g1End + P.evaluateWeeks;
  const leadEnd = g2End + machineLeadWeeks(levers);
  const fatEnd = leadEnd + (levers.packages.FATExpediting ? P.fatWeeksExpedited : P.fatWeeks);
  const siteEnd = g2End + P.sitePrepWeeks;
  const installStart = Math.max(fatEnd, siteEnd);
  const installEnd = installStart + P.installWeeks + FOOTPRINTS[levers.footprint].weeks;
  const integEnd = installEnd + integrationWeeks(levers);
  const penaltyEnd = integEnd + levers.penalties.weeks;
  const commEnd = penaltyEnd + P.commissionFaiWeeks;
  return { g1End, g2End, leadEnd, fatEnd, siteEnd, installStart, installEnd, integEnd, penaltyEnd, commEnd, sop: commEnd + levers.commissioningFloatWeeks };
}

/** Gantt bars from the milestone dates; machine path or site path is critical. */
function ganttTasks(levers: PlantLevers, m: Milestones): GanttTask[] {
  const machineCritical = m.fatEnd >= m.siteEnd;
  const fp = FOOTPRINTS[levers.footprint];
  const t = (id: string, name: string, gate: string, s: number, e: number, critical = true): GanttTask => ({ id, name, gate, startWk: s, endWk: e, critical });
  const tasks = [
    t('G1', 'G1 Define — charter, scenario, VSM', 'G1', 0, m.g1End),
    t('G2', 'G2 Evaluate — machine RFQ & footprint lock', 'G2', m.g1End, m.g2End),
    t('LEAD', 'Machine build lead time', 'G3', m.g2End, m.leadEnd, machineCritical),
    t('FAT', 'Factory acceptance test (supplier)', 'G4', m.leadEnd, m.fatEnd, machineCritical),
    t('SITE', 'Site preparation & services', 'G3', m.g2End, m.siteEnd, !machineCritical),
    t('INSTALL', fp.weeks > 0 ? `Install & ${fp.label} tie-in` : 'Install & connect', 'G5', m.installStart, m.installEnd),
    t('INTEGRATE', 'Packages, PFMEA actions & cross-training', 'G5', m.installEnd, m.integEnd),
  ];
  if (levers.penalties.weeks > 0) tasks.push(t('PENALTY', 'Post-freeze change rework', 'G5', m.integEnd, m.penaltyEnd));
  tasks.push(
    t('COMMISSION', 'Commissioning, FAI & PPAP', 'G5', m.penaltyEnd, m.commEnd),
    t('FLOAT', 'Commissioning float (run-at-rate)', 'G5', m.commEnd, m.sop),
    t('SOP', 'Start of production / G6 handover', 'G6', m.sop, m.sop),
  );
  return tasks;
}

/** Build the milestone Gantt for the lever set. */
export function buildGantt(levers: PlantLevers): GanttResult {
  const m = milestones(levers);
  const deadlineWeek = SCENARIOS[levers.scenario].deadlineWeek;
  return {
    tasks: ganttTasks(levers, m),
    preFloatWeek: m.commEnd,
    sopWeek: m.sop,
    deadlineWeek,
    slackWeeks: deadlineWeek - m.sop,
    machineLeadWeeks: machineLeadWeeks(levers),
  };
}

export interface ScheduleMonteCarlo {
  runs: number;
  sopWeek: PercentileBand;
  onTimeProbability: number;
  meanFloatConsumedWeeks: number;
}

/**
 * Schedule Monte Carlo: machine lead (lognormal), install and commissioning
 * overruns are sampled. Commissioning float absorbs overrun before SOP moves.
 */
export function scheduleMonteCarlo(levers: PlantLevers, runs = 500, seed = 4321): ScheduleMonteCarlo {
  const g = buildGantt(levers);
  const prov = PROVENANCES[levers.provenance];
  const sigma = prov.leadTimeSigma * SCENARIOS[levers.scenario].leadSigmaMultiplier * (levers.packages.FATExpediting ? 0.7 : 1);
  const rng = createRng(seed);
  const float = levers.commissioningFloatWeeks;
  const sops: number[] = [];
  let onTime = 0;
  let consumed = 0;
  for (let r = 0; r < runs; r++) {
    const lead = g.machineLeadWeeks * Math.exp(sigma * rng.normal() - (sigma * sigma) / 2);
    const overrun = Math.max(0, lead - g.machineLeadWeeks) + Math.max(0, 0.3 + 0.5 * rng.normal()) + Math.max(0, 0.2 + 0.4 * prov.rampRisk * rng.normal());
    const sop = g.preFloatWeek + Math.max(overrun, float);
    consumed += Math.min(overrun, float);
    sops.push(sop);
    if (sop <= g.deadlineWeek) onTime++;
  }
  return { runs, sopWeek: band(sops), onTimeProbability: onTime / runs, meanFloatConsumedWeeks: runs > 0 ? consumed / runs : 0 };
}

/** Day-1 ramp-up capacity loss = 12% × provenance ramp risk × e^(−float / 2). */
export function rampLoss(levers: PlantLevers): number {
  return 0.12 * PROVENANCES[levers.provenance].rampRisk * Math.exp(-levers.commissioningFloatWeeks / 2);
}
