/**
 * The five workbench boards: P&Q Mix, VSM & Constraint, Kanban/CONWIP &
 * Buffer Sandbox, Muther / From-To & Off-Line Cell Sandbox, Yamazumi.
 */
import {
  CELL_IDS,
  LEVER_LIMITS,
  PRODUCT_FAMILIES,
  PRODUCT_FAMILY_IDS,
  PULL,
  PULL_MODES,
  SCENARIOS,
  STATION_IDS,
  STATION_LABELS,
  ZONES,
  ZONE_IDS,
  analyseLayout,
  classifyPQ,
  currentStateVSM,
  evaluatePlant,
  minutesPerWorkingDay,
  scenarioDemand,
  type MonteCarloResult,
  type PlantLevers,
  type ZoneId,
} from '../../src/core/index';
import { barsSvg } from '../shared/charts';
import { checkbox, h, num, pct, select, slider, type Child } from '../shared/dom';
import { floorplanSvg } from '../shared/floorplan';
import { desResultView, kpiStrip, yamazumiView } from '../shared/views';

export type BoardId = 'pq' | 'vsm' | 'kanban' | 'muther' | 'yamazumi';
export const BOARD_LABELS: Record<BoardId, string> = {
  pq: '1 · P&Q Mix',
  vsm: '2 · VSM & Constraint',
  kanban: '3 · Kanban/CONWIP & Buffer Sandbox',
  muther: '4 · Muther / From-To & Off-Line Cell Sandbox',
  yamazumi: '5 · Yamazumi Takt-Tension Board',
};

export interface BoardContext {
  sandbox: PlantLevers;
  base: PlantLevers;
  des: MonteCarloResult | null;
  set: <K extends keyof PlantLevers>(k: K, v: PlantLevers[K]) => void;
  runDes: () => void;
}

const CLASS_COLOUR = { Runner: '#1e3a8a', Repeater: '#0f766e', Stranger: '#b45309' } as const;

export function pqBoard(c: BoardContext): Child[] {
  const sc = SCENARIOS[c.sandbox.scenario];
  const demand = scenarioDemand(c.sandbox.scenario);
  const pq = classifyPQ(demand);
  const total = PRODUCT_FAMILY_IDS.reduce((a, f) => a + demand[f], 0);
  const sorted = [...PRODUCT_FAMILY_IDS].sort((a, b) => demand[b] - demand[a]);
  let cum = 0;
  return [
    h('p', {}, `Scenario ${sc.id} — ${sc.name}. Runner ≥ 33% of weekly volume, Repeater ≥ 20%, otherwise Stranger.`),
    barsSvg(sorted.map((f) => ({ label: `${f} ${pq[f]}`, value: demand[f], colour: CLASS_COLOUR[pq[f]], note: `(${pct((demand[f] / total) * 100, 0)})` })), Math.max(...sorted.map((f) => demand[f])) * 1.2, { unit: '/wk' }),
    h('table', {}, h('tr', {}, h('th', {}, 'Family'), h('th', { class: 'num' }, 'Units/wk'), h('th', { class: 'num' }, 'Cumulative'), h('th', { class: 'num' }, 'Year 2'), h('th', { class: 'num' }, 'Year 3'), h('th', {}, 'Class')),
      ...sorted.map((f) => {
        cum += demand[f];
        return h('tr', {}, h('td', {}, `${f} ${PRODUCT_FAMILIES[f].name}`), h('td', { class: 'num' }, num(demand[f], 0)), h('td', { class: 'num' }, pct((cum / total) * 100, 0)), h('td', { class: 'num' }, num(demand[f] * sc.growth[1], 0)), h('td', { class: 'num' }, num(demand[f] * sc.growth[2], 0)), h('td', {}, pq[f]));
      })),
    h('p', { class: 'muted' }, 'Runners suit dedicated flow and kanban; strangers need a make-to-order lane or a changeover campaign.'),
  ];
}

export function vsmBoard(c: BoardContext): Child[] {
  const k = evaluatePlant(c.sandbox);
  const legacy = currentStateVSM(c.sandbox.scenario);
  const va = PRODUCT_FAMILY_IDS.reduce((a, f) => a + (scenarioDemand(c.sandbox.scenario)[f] / k.demandPerWeek) * STATION_IDS.reduce((s, st) => s + PRODUCT_FAMILIES[f].unitTimeMin[st], 0), 0);
  const day = minutesPerWorkingDay(c.sandbox);
  return [
    h('h3', {}, 'Current-state VSM (legacy plant) — find the constraint'),
    barsSvg(STATION_IDS.map((s) => ({ label: STATION_LABELS[s], value: legacy.utilisationPct[s], colour: s === legacy.bottleneck ? '#b91c1c' : '#1e3a8a' })), 110, { unit: '%', target: 100, targetLabel: '100%' }),
    h('h3', {}, 'Future state (sandbox plan)'),
    barsSvg(STATION_IDS.map((s) => ({ label: STATION_LABELS[s], value: k.utilisationPct[s], colour: s === k.bottleneck ? '#b91c1c' : '#1e3a8a' })), 110, { unit: '%', target: 100, targetLabel: '100%' }),
    h('table', {}, h('tr', {}, h('th', {}, 'Lead-time ladder'), h('th', { class: 'num' }, 'Days')),
      h('tr', {}, h('td', {}, 'Value-added time (weighted)'), h('td', { class: 'num' }, num(va / day, 3))),
      h('tr', {}, h('td', {}, 'Heat-treat charge & certified-operator wait'), h('td', { class: 'num' }, num(k.heatTreatQueue.totalDays, 2))),
      h('tr', {}, h('td', {}, 'Stranger campaign wait (F4 only)'), h('td', { class: 'num' }, num(k.strangerWaitDays, 2))),
      h('tr', {}, h('th', {}, 'Total lead time'), h('th', { class: 'num' }, num(k.leadTimeDays, 2)))),
    h('p', { class: 'muted' }, `Value-added ratio ${pct((va / day / k.leadTimeDays) * 100)} — the rest is queue, batch and wait.`),
  ];
}

export function kanbanBoard(c: BoardContext): Child[] {
  const l = c.sandbox;
  const cards = (['B2', 'B3', 'B4'] as const).map((b) => `${b}: ${Math.floor(l.buffers[b] / l.transferBatch)} card(s)`).join(' · ');
  return [
    h('div', { class: 'grid2' },
      h('div', {},
        select('Pull mode', l.pullMode, PULL_MODES.map((p) => [p, PULL[p].label] as [typeof p, string]), (v) => c.set('pullMode', v)),
        slider('Transfer batch', l.transferBatch, LEVER_LIMITS.transferBatch.min, LEVER_LIMITS.transferBatch.max, 1, (v) => c.set('transferBatch', v)),
        ...(['B1', 'B2', 'B3', 'B4'] as const).map((b) => slider(`Buffer ${b}`, l.buffers[b], 0, 25, 1, (v) => c.set('buffers', { ...l.buffers, [b]: v }), (v) => `${v} units`)),
        h('p', { class: 'muted' }, `Kanban cards (whole transfer batches): ${cards}.`)),
      h('div', { class: 'stack' }, kpiStrip(evaluatePlant(l), l), h('button', { class: 'primary', onclick: c.runDes }, 'Quick DES check (100 runs)'), c.des ? desResultView(c.des, SCENARIOS[l.scenario].charter.otifTargetPct) : null)),
  ];
}

/** From-To matrix: units per week moving between zones (all families). */
function fromTo(l: PlantLevers): Record<ZoneId, Record<ZoneId, number>> {
  const demand = scenarioDemand(l.scenario);
  const m = Object.fromEntries(ZONE_IDS.map((a) => [a, Object.fromEntries(ZONE_IDS.map((b) => [b, 0]))])) as Record<ZoneId, Record<ZoneId, number>>;
  for (const f of PRODUCT_FAMILY_IDS) {
    const r = PRODUCT_FAMILIES[f].route;
    for (let i = 1; i < r.length; i++) m[r[i - 1] as ZoneId][r[i] as ZoneId] += demand[f];
  }
  return m;
}

/** Muther closeness from flow: A ≥ 60/wk, E ≥ 40, I ≥ 20, O > 0, U none. */
const closeness = (units: number): string => (units >= 60 ? 'A' : units >= 40 ? 'E' : units >= 20 ? 'I' : units > 0 ? 'O' : 'U');

export function mutherBoard(c: BoardContext): Child[] {
  const l = c.sandbox;
  const m = fromTo(l);
  const la = analyseLayout(l.layout, l.footprint);
  const plan = floorplanSvg({ levers: l, showSpaghetti: true, onCellMove: (id, x, y) => c.set('layout', { cells: { ...l.layout.cells, [id]: { ...l.layout.cells[id], x, y } } }) });
  return [
    h('div', { class: 'grid2' },
      h('div', {}, h('h3', {}, 'From-To (units / week)'),
        h('table', {}, h('tr', {}, h('th', {}, 'From \\ To'), ...ZONE_IDS.map((z) => h('th', { class: 'num' }, z))),
          ...ZONE_IDS.map((a) => h('tr', {}, h('td', {}, `${a} ${ZONES[a].name.split(' — ')[0]}`), ...ZONE_IDS.map((b) => h('td', { class: 'num' }, m[a][b] ? `${num(m[a][b], 0)} ${closeness(m[a][b] + m[b][a])}` : ''))))),
        h('p', { class: 'muted' }, 'Muther closeness: A absolutely necessary, E especially important, I important, O ordinary, U unimportant. Keep A and E pairs adjacent; the heat-treat exclusion zone is X (no cells inside).')),
      h('div', {}, h('h3', {}, 'Off-line cell sandbox (drag cells)'), plan,
        h('div', { class: `alert ${la.valid ? 'green' : 'red'}` }, la.valid ? `Valid — longest inter-cell move ${num(la.maxLegM)} m.` : la.errors.join(' ')),
        h('p', { class: 'muted' }, CELL_IDS.map((id) => `${id} (${l.layout.cells[id].x}, ${l.layout.cells[id].y})`).join(' · ')))),
  ];
}

export function yamazumiBoard(c: BoardContext): Child[] {
  const l = c.sandbox;
  return [
    h('div', { class: 'grid2' },
      h('div', {},
        slider('Cell 3 operators', l.operators, 2, 5, 1, (v) => c.set('operators', v)),
        slider('PFD allowance', l.pfdPercent, 5, 18, 0.5, (v) => c.set('pfdPercent', v), (v) => `${v}%`),
        slider('Cross-training', l.crossTrainingPercent, 0, 100, 5, (v) => c.set('crossTrainingPercent', v), (v) => `${v}%`),
        checkbox('Ergonomic assists', l.ergonomicAssists, (v) => c.set('ergonomicAssists', v)),
        checkbox('Local quick-change fixtures', l.localFixtures, (v) => c.set('localFixtures', v))),
      h('div', {}, yamazumiView(l))),
    h('p', { class: 'muted' }, 'Takt tension: setting PFD below the true fatigue need does not buy capacity — it shows up as rework and RFT loss. Balance first, then add operators.'),
  ];
}

