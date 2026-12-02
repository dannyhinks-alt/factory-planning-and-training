/**
 * Live S·Q·C·D·P pills for the main app top bar and the facilitator's
 * 3-bullet 1-to-1 coaching sheet.
 */
import { computeCost } from './costing';
import { evaluatePlant, type PlantKpis } from './kpis';
import { analyseLayout } from './layout';
import { assemblyAllowanceNeed } from './quality';
import { buildGantt } from './schedule';
import { SCENARIOS } from './scenarios';
import type { GateShortKey, PlantLevers } from './schema';
import { round } from './util';
import { skillsMatrix } from './people';

export type RagStatus = 'green' | 'amber' | 'red';

export interface SqcdpPill {
  key: 'S' | 'Q' | 'C' | 'D' | 'P';
  label: string;
  status: RagStatus;
  value: string;
}

/** Green at or better than target; amber within the tolerance; red beyond it. */
function rag(shortfall: number, tolerance: number): RagStatus {
  if (shortfall <= 0) return 'green';
  return shortfall <= tolerance ? 'amber' : 'red';
}

/** Safety: exclusion-zone clashes are red; an under-set PFD allowance or no ergonomic assists is amber. */
function safetyPill(levers: PlantLevers): SqcdpPill {
  const clashes = analyseLayout(levers.layout, levers.footprint).clashes.length;
  const pfdShort = assemblyAllowanceNeed(levers) * 100 - levers.pfdPercent;
  const status: RagStatus = clashes > 0 ? 'red' : pfdShort > 0 || !levers.ergonomicAssists ? 'amber' : 'green';
  return { key: 'S', label: 'Safety', status, value: clashes > 0 ? `${clashes} clash(es)` : `PFD ${levers.pfdPercent}%` };
}

/** Build all five pills from a single plant evaluation. */
export function sqcdpStatus(levers: PlantLevers, kpis: PlantKpis = evaluatePlant(levers)): SqcdpPill[] {
  const t = SCENARIOS[levers.scenario].charter;
  const cost = computeCost(levers);
  const slack = buildGantt(levers).slackWeeks;
  const skills = skillsMatrix(levers);
  return [
    safetyPill(levers),
    { key: 'Q', label: 'Quality', status: rag(t.rftTargetPct - kpis.rftPct, 1.5), value: `RFT ${round(kpis.rftPct, 1)}%` },
    { key: 'C', label: 'Cost', status: rag(-cost.varianceGBP, 0.03 * cost.budgetGBP), value: `£${round(cost.totalGBP / 1000, 0)}k / £${round(cost.budgetGBP / 1000, 0)}k` },
    { key: 'D', label: 'Delivery', status: slack < 0 ? 'red' : rag(t.otifTargetPct - kpis.otifPct, 5), value: `OTIF ${round(kpis.otifPct, 1)}% · slack ${round(slack, 1)}w` },
    { key: 'P', label: 'People', status: skills.singlePoints.length === 0 ? 'green' : skills.singlePoints.length <= 2 ? 'amber' : 'red', value: `Flex ${round(skills.flexibilityPct, 0)}%` },
  ];
}

interface Observation {
  weight: number;
  text: string;
}

/** Candidate coaching points, each weighted by how far the plant is from the charter. */
function observations(levers: PlantLevers, kpis: PlantKpis): Observation[] {
  const sc = SCENARIOS[levers.scenario];
  const t = sc.charter;
  const cost = computeCost(levers);
  const slack = buildGantt(levers).slackWeeks;
  const out: Observation[] = [
    { weight: (1 - kpis.capacityCoverage) * 40, text: `Capacity: ${kpis.bottleneck} is at ${round(kpis.bottleneckUtilisationPct, 0)}% — protect the constraint before adding buffers elsewhere.` },
    { weight: (t.otifTargetPct - kpis.otifPct) / 2, text: `Delivery: OTIF ${round(kpis.otifPct, 1)}% against ${t.otifTargetPct}%. Lead time is ${round(kpis.leadTimeDays, 1)} days — find which queue dominates it.` },
    { weight: (t.rftTargetPct - kpis.rftPct) * 2, text: `Quality: RFT ${round(kpis.rftPct, 1)}% against ${t.rftTargetPct}%. Which High action-priority PFMEA line is still open?` },
    { weight: (kpis.escapePpm - t.escapePpmMax) / 200, text: `Escapes: ${round(kpis.escapePpm, 0)} ppm against ${t.escapePpmMax} ppm — detection, not occurrence, is the gap.` },
    { weight: -cost.varianceGBP / 20_000, text: `Budget: £${round(-cost.varianceGBP / 1000, 0)}k over. Which spend does not move a charter KPI?` },
    { weight: -slack * 3, text: `Schedule: SOP is ${round(-slack, 1)} weeks past the deadline — check the machine lead time and package durations.` },
    { weight: kpis.strangerWaitDays * 3, text: `Strangers wait ${round(kpis.strangerWaitDays, 1)} days for a changeover slot — SMED and dedicated fixtures shrink the campaign.` },
    { weight: kpis.heatTreatQueue.totalDays * 4, text: `Heat treat: parts wait ${round(kpis.heatTreatQueue.totalDays, 2)} days for a full charge and a certified operator.` },
  ];
  return out;
}

/** 3-bullet 1-to-1 coaching sheet: one strength, then the two biggest gaps. */
export function coachingFeedback(levers: PlantLevers, gate: GateShortKey): string[] {
  const kpis = evaluatePlant(levers);
  const ranked = observations(levers, kpis).sort((a, b) => b.weight - a.weight);
  const gaps = ranked.filter((o) => o.weight > 0.2).slice(0, 2).map((o) => o.text);
  const strength =
    kpis.capacityCoverage >= 1
      ? `Strength at ${gate}: the plant covers demand with the constraint at ${round(kpis.bottleneckUtilisationPct, 0)}% — keep that margin.`
      : `Strength at ${gate}: the team has a clear bottleneck (${kpis.bottleneck}) to focus on.`;
  while (gaps.length < 2) gaps.push(`Stretch at ${gate}: test the plan against an event card in the DES before locking.`);
  return [strength, ...gaps];
}
