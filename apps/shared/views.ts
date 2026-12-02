/**
 * Views shared by the main model and the lean workbench.
 */
import {
  ASSEMBLY_ELEMENTS,
  PRODUCT_FAMILY_IDS,
  SCENARIOS,
  STATION_IDS,
  STATION_LABELS,
  assemblyStandardTimeFactor,
  skillsMatrix,
  yamazumi,
  type MonteCarloResult,
  type PercentileBand,
  type PlantKpis,
  type PlantLevers,
} from '../../src/core/index';
import { yamazumiSvg } from './charts';
import { gbp, h, num, pct } from './dom';

/** Yamazumi stacks: each operator's elements at standard time. */
export function yamazumiView(levers: PlantLevers): HTMLElement {
  const y = yamazumi(levers);
  const factor = assemblyStandardTimeFactor(levers);
  const stacks = y.operatorElements.map((ids, i) => ({
    operator: `Op ${i + 1}`,
    elements: ids.map((id) => {
      const el = ASSEMBLY_ELEMENTS.find((e) => e.id === id);
      return { name: el?.name ?? id, minutes: (el?.minutes ?? 0) * factor };
    }),
  }));
  return h(
    'div',
    {},
    yamazumiSvg(stacks, y.taktMin),
    h('p', { class: y.meetsTakt ? 'muted' : 'alert amber' }, `Balance efficiency ${pct(y.balanceEfficiency * 100)} · heaviest effective load ${num(y.maxLoadMin)} min against takt ${num(y.taktMin)} min${y.meetsTakt ? '' : ' — over takt: Cell 3 becomes a constraint'}.`),
  );
}

const SKILL_BG = ['#f1f5f9', '#fef3c7', '#dbeafe', '#dcfce7'];

/** 0–3 skills matrix table with competent cover per station. */
export function skillsTable(levers: PlantLevers): HTMLElement {
  const m = skillsMatrix(levers);
  return h(
    'div',
    {},
    h('table', {},
      h('tr', {}, h('th', {}, 'Operator'), ...STATION_IDS.map((s) => h('th', { class: 'num' }, STATION_LABELS[s]))),
      ...m.rows.map((r) => h('tr', {}, h('td', {}, r.operator), ...STATION_IDS.map((s) => h('td', { class: 'num', style: `background:${SKILL_BG[r.levels[s]]}` }, r.levels[s])))),
      h('tr', {}, h('th', {}, 'Competent (≥2)'), ...STATION_IDS.map((s) => h('th', { class: 'num' }, m.competentCover[s])))),
    h('p', { class: m.singlePoints.length ? 'alert amber' : 'muted' }, m.singlePoints.length ? `Single points of failure: ${m.singlePoints.map((s) => STATION_LABELS[s]).join(', ')}.` : `Flexibility ${pct(m.flexibilityPct, 0)} — every station has two or more competent people.`),
    h('p', { class: 'muted' }, '0 untrained · 1 under instruction · 2 competent · 3 can train others / certified.'),
  );
}

/** Day-1 KPI strip against the scenario charter. */
export function kpiStrip(k: PlantKpis, levers: PlantLevers): HTMLElement {
  const t = SCENARIOS[levers.scenario].charter;
  const item = (label: string, value: string, target: string): HTMLElement => h('div', {}, h('span', {}, label), h('b', {}, value), h('span', {}, target));
  return h(
    'div',
    { class: 'kpi' },
    item('Throughput / week', num(k.throughputPerWeek), `demand ${num(k.demandPerWeek, 0)}`),
    item('Bottleneck', `${pct(k.bottleneckUtilisationPct, 0)}`, STATION_LABELS[k.bottleneck]),
    item('OTIF', pct(k.otifPct), `target ${t.otifTargetPct}%`),
    item('RFT', pct(k.rftPct), `target ${t.rftTargetPct}%`),
    item('Lead time', `${num(k.leadTimeDays)} d`, `target ${t.leadTimeTargetDays} d`),
    item('Escapes', `${num(k.escapePpm, 0)} ppm`, `max ${t.escapePpmMax}`),
    item('Unit cost', gbp(k.unitCostGBP), `target ${gbp(t.unitCostTargetGBP)}`),
    item('Plant OEE', pct(k.plantOeePct), 'machines'),
  );
}

const bandCells = (b: PercentileBand, dp = 1): HTMLElement[] => [b.p10, b.p50, b.p90].map((v) => h('td', { class: 'num' }, num(v, dp)));

/** Monte Carlo result tables. */
export function desResultView(mc: MonteCarloResult, otifTarget: number): HTMLElement {
  const head = h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'P10'), h('th', { class: 'num' }, 'P50'), h('th', { class: 'num' }, 'P90'));
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: `alert ${mc.probabilityMeetsOtifTarget >= 0.8 ? 'green' : mc.probabilityMeetsOtifTarget >= 0.5 ? 'amber' : 'red'}` }, `${mc.runs} runs: ${pct(mc.probabilityMeetsOtifTarget * 100, 0)} of runs meet the ${otifTarget}% OTIF target.`),
    h('table', {}, head, h('tr', {}, h('td', {}, 'Throughput / week'), ...bandCells(mc.throughputPerWeek)), h('tr', {}, h('td', {}, 'OTIF %'), ...bandCells(mc.otifPct)), h('tr', {}, h('td', {}, 'Lead time (days)'), ...bandCells(mc.leadTimeDays, 2))),
    h('h3', {}, 'By product route'),
    h('table', {}, h('tr', {}, h('th', {}, 'Family'), h('th', { class: 'num' }, 'Throughput P50'), h('th', { class: 'num' }, 'OTIF P50'), h('th', { class: 'num' }, 'Lead time P50')),
      ...PRODUCT_FAMILY_IDS.map((f) => h('tr', {}, h('td', {}, f), h('td', { class: 'num' }, num(mc.perFamily[f].throughputPerWeek.p50)), h('td', { class: 'num' }, pct(mc.perFamily[f].otifPct.p50)), h('td', { class: 'num' }, `${num(mc.perFamily[f].leadTimeDays.p50, 2)} d`)))),
    h('p', { class: 'muted' }, `Dynamic bottleneck frequency: ${STATION_IDS.map((s) => `${STATION_LABELS[s]} ${pct((mc.bottleneckFrequency[s] / mc.runs) * 100, 0)}`).join(' · ')}`),
  );
}
