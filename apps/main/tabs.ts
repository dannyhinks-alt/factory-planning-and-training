/**
 * Left-panel tabs: Products & Routes, Flow & Kanban/CONWIP, People & Skills,
 * PFMEA, Investment, Milestone Gantt, and Test & DES Stress Run.
 */
import {
  DESIGN_CONCESSIONS,
  LEVER_LIMITS,
  PULL,
  PULL_MODES,
  EVENT_CARDS,
  EVENT_CARD_IDS,
  PFMEA_ACTIONS,
  PFMEA_ACTION_IDS,
  SCENARIOS,
  STATION_IDS,
  STATION_LABELS,
  buildGantt,
  buildPlantModel,
  buildTecnomatixExport,
  classifyPQ,
  computeCost,
  evaluateEventCard,
  evaluatePfmea,
  fieldEscapeRisk,
  investmentCase,
  processRoutes,
  routesFromCsv,
  routesToCsv,
  runMonteCarlo,
  scenarioDemand,
  scheduleMonteCarlo,
  type EventCardId,
  type PlantKpis,
  type PlantLevers,
  type ProcessRoute,
} from '../../src/core/index';
import { ganttSvg } from '../shared/charts';
import { checkbox, download, gbp, h, num, pct, pickFile, select, slider, toast } from '../shared/dom';
import { desResultView, kpiStrip, skillsTable, yamazumiView } from '../shared/views';
import { bufferSliders, type Update } from './gates';
import { currentLevers, setLever, type MainState, type TabId } from './state';

export const TAB_LABELS: Record<TabId, string> = {
  routes: 'Products & Routes',
  flow: 'Flow & Kanban/CONWIP',
  people: 'People & 0–3 Skills',
  pfmea: 'PFMEA',
  investment: 'Investment',
  gantt: 'Milestone Gantt',
  des: 'Test & DES Stress Run',
};

/** Compare imported routes with the model's standard routes. */
function routeWarnings(imported: ProcessRoute[]): string[] {
  const std = processRoutes();
  const out: string[] = [];
  for (const r of imported) {
    const s = std.find((x) => x.family === r.family);
    if (!s) continue;
    if (s.route.join('>') !== r.route.join('>')) out.push(`${r.family}: route ${r.route.join('>')} differs from the standard ${s.route.join('>')}.`);
    for (const st of STATION_IDS) if (Math.abs(s.unitTimeMin[st] - r.unitTimeMin[st]) > 0.01) out.push(`${r.family} ${STATION_LABELS[st]}: ${r.unitTimeMin[st]} min vs model ${s.unitTimeMin[st]} min.`);
  }
  return out;
}

async function importRoutes(up: Update): Promise<void> {
  const f = await pickFile('.json,.csv');
  if (!f) return;
  try {
    const routes = f.name.toLowerCase().endsWith('.csv') ? routesFromCsv(f.text) : (JSON.parse(f.text) as ProcessRoute[]);
    up((s) => ({ ...s, routes, routeWarnings: routeWarnings(routes) }));
    toast(`Imported ${routes.length} routes from ${f.name}`);
  } catch (e) {
    window.alert(`Could not read ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function routesTab(st: MainState, up: Update): HTMLElement {
  const demand = scenarioDemand(st.draft.scenario);
  const pq = classifyPQ(demand);
  return h(
    'div',
    { class: 'stack' },
    h('table', {}, h('tr', {}, h('th', {}, 'Family'), h('th', {}, 'Route'), ...STATION_IDS.map((s) => h('th', { class: 'num' }, `${STATION_LABELS[s]} min`)), h('th', { class: 'num' }, 'Units / wk'), h('th', {}, 'P&Q')),
      ...st.routes.map((r) => h('tr', {}, h('td', {}, `${r.family} ${r.name}`), h('td', {}, r.route.join(' → ')), ...STATION_IDS.map((s) => h('td', { class: 'num' }, r.unitTimeMin[s] || '—')), h('td', { class: 'num' }, num(demand[r.family], 0)), h('td', {}, pq[r.family])))),
    ...st.routeWarnings.map((w) => h('div', { class: 'alert amber' }, w)),
    h('div', { class: 'row' },
      h('button', { onclick: () => void importRoutes(up) }, 'Import routes (.json / .csv)'),
      h('button', { onclick: () => download('ProcessRoutes.json', JSON.stringify(st.routes, null, 2)) }, 'Export .json'),
      h('button', { onclick: () => download('ProcessRoutes.csv', routesToCsv(st.routes), 'text/csv') }, 'Export .csv')),
    h('p', { class: 'muted' }, 'Imported routes are checked against the model’s standard routes; any difference is flagged for discussion with the facilitator.'),
  );
}

function flowTab(st: MainState, up: Update, k: PlantKpis): HTMLElement {
  const l = st.draft;
  const lever = <K extends keyof PlantLevers>(key: K, v: PlantLevers[K]): void => up((s) => setLever(s, key, v));
  const ht = k.heatTreatQueue;
  return h(
    'div',
    { class: 'grid2' },
    h('div', {},
      select('Pull mode', l.pullMode, PULL_MODES.map((p) => [p, PULL[p].label] as [typeof p, string]), (v) => lever('pullMode', v)),
      slider('Transfer batch (units)', l.transferBatch, LEVER_LIMITS.transferBatch.min, LEVER_LIMITS.transferBatch.max, 1, (v) => lever('transferBatch', v)),
      ...bufferSliders(l, (b, v) => lever('buffers', { ...l.buffers, [b]: v }))),
    h('div', { class: 'stack' },
      kpiStrip(k, currentLevers(st)),
      h('h3', {}, 'Heat-treat furnace queue'),
      h('p', {}, `Charge size ${ht.furnaceLoadUnits} units. Waiting to fill a charge ${num(ht.fillWaitMin / 60)} h, waiting for a certified operator ${num(ht.certifiedGapMin / 60)} h — ${num(ht.totalDays, 2)} working days in all.`),
      h('h3', {}, 'Stranger (F4) changeover campaign'),
      h('p', {}, `Changeover at Cell 1 ${num(buildPlantModel(currentLevers(st)).stranger.changeoverMin, 0)} min. Strangers wait ${num(k.strangerWaitDays, 2)} days for a slot; Cell 2 starves ${num(k.strangerStarvationMinPerWeek, 0)} min a week.`)),
  );
}

function peopleTab(st: MainState, up: Update): HTMLElement {
  const lever = <K extends keyof PlantLevers>(key: K, v: PlantLevers[K]): void => up((s) => setLever(s, key, v));
  const l = currentLevers(st);
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'grid2' },
      h('div', {}, slider('Cell 3 operators', l.operators, 2, 5, 1, (v) => lever('operators', v)), slider('PFD allowance', l.pfdPercent, 5, 18, 0.5, (v) => lever('pfdPercent', v), (v) => `${v}%`)),
      h('div', {}, slider('Cross-training', l.crossTrainingPercent, 0, 100, 5, (v) => lever('crossTrainingPercent', v), (v) => `${v}%`), checkbox('Ergonomic assists', l.ergonomicAssists, (v) => lever('ergonomicAssists', v)), checkbox('Local quick-change fixtures', l.localFixtures, (v) => lever('localFixtures', v)))),
    h('h3', {}, 'Yamazumi — Cell 3 assembly'),
    yamazumiView(l),
    h('h3', {}, 'Skills matrix (one shift)'),
    skillsTable(l),
  );
}

function actionsTable(st: MainState, up: Update): HTMLElement {
  const l = st.draft;
  const toggle = (id: (typeof PFMEA_ACTION_IDS)[number], on: boolean): void =>
    up((s) => setLever(s, 'pfmeaActions', on ? [...s.draft.pfmeaActions, id] : s.draft.pfmeaActions.filter((x) => x !== id)));
  return h('table', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Action'), h('th', {}, 'CoQ'), h('th', { class: 'num' }, 'Cost'), h('th', { class: 'num' }, 'Lead'), h('th', {}, 'Cycle impact'), h('th', {}, 'O / D reductions')),
    ...PFMEA_ACTION_IDS.map((id) => {
      const a = PFMEA_ACTIONS[id];
      const box = h('input', { type: 'checkbox', checked: l.pfmeaActions.includes(id), onchange: () => toggle(id, box.checked) });
      return h('tr', {}, h('td', {}, box), h('td', {}, a.name), h('td', {}, a.coqCategory), h('td', { class: 'num' }, gbp(a.costGBP)), h('td', { class: 'num' }, `${a.leadTimeWeeks}w`), h('td', {}, a.cycleImpact.fraction ? `${STATION_LABELS[a.cycleImpact.station]} ${a.cycleImpact.fraction > 0 ? '+' : ''}${pct(a.cycleImpact.fraction * 100, 0)}` : '—'), h('td', {}, a.effects.map((e) => `${e.target}${e.reduceO ? ` O−${e.reduceO}` : ''}${e.reduceD ? ` D−${e.reduceD}` : ''}`).join(', ')));
    }));
}

function pfmeaTab(st: MainState, up: Update, k: PlantKpis): HTMLElement {
  const l = currentLevers(st);
  const pf = evaluatePfmea(l);
  const risk = fieldEscapeRisk(pf, k.costOfQuality.unitsPerYear);
  const coq = k.costOfQuality;
  const apClass = { H: 'red', M: 'amber', L: 'green' } as const;
  return h(
    'div',
    { class: 'stack' },
    h('table', {}, h('tr', {}, ...['ID', 'Station', 'Failure mode', 'S (fixed)', 'O', 'D', 'RPN', 'AP', 'Actions'].map((t) => h('th', {}, t))),
      ...pf.rows.map((r) => h('tr', {}, h('td', {}, r.id), h('td', {}, STATION_LABELS[r.station]), h('td', {}, r.mode), h('td', { class: 'num' }, r.severity, r.severitySource === 'DesignConcession' ? '*' : ''), h('td', { class: 'num' }, r.occurrence), h('td', { class: 'num' }, r.detection), h('td', { class: 'num' }, r.rpn), h('td', {}, h('span', { class: `pill ${apClass[r.actionPriority]}` }, r.actionPriority)), h('td', {}, r.appliedActions.join(', '))))),
    risk.triggered ? h('div', { class: 'alert red' }, `${risk.openHighLines.length} High action-priority line(s) open: at G5 these become field-escape risks (${num(risk.escapesPerYear, 1)} escapes a year).`) : h('div', { class: 'alert green' }, 'No High action-priority lines open.'),
    h('h3', {}, 'Mitigation actions — reduce O and D only; Severity is fixed by product design'),
    actionsTable(st, up),
    h('h3', {}, 'Design concessions (the only route to a Severity change)'),
    ...DESIGN_CONCESSIONS.map((d) => checkbox(`${d.id} ${d.name} — ${d.target} S→${d.newSeverity}, ${gbp(d.costGBP)}, ${d.weeks}w, −${d.charterPenaltyPoints} charter points`, st.draft.designConcessions.includes(d.id), (on) => up((s) => setLever(s, 'designConcessions', on ? [...s.draft.designConcessions, d.id] : s.draft.designConcessions.filter((x) => x !== d.id))))),
    h('h3', {}, 'Cost of Quality (per year)'),
    h('table', {}, ...[['Prevention', coq.preventionGBP], ['Appraisal', coq.appraisalGBP], ['Internal failure — scrap (material + value added)', coq.internalFailure.scrapGBP], ['Internal failure — rework loop (60% of op time)', coq.internalFailure.reworkGBP], ['Internal failure — concession (5-day hold)', coq.internalFailure.concessionGBP], ['External failure (field escapes)', coq.externalFailureGBP], ['Total', coq.totalGBP]].map(([t, v]) => h('tr', {}, h('td', {}, String(t)), h('td', { class: 'num' }, gbp(Number(v)))))),
  );
}

function investmentTab(st: MainState): HTMLElement {
  const l = currentLevers(st);
  const c = computeCost(l);
  const inv = investmentCase(l);
  const rows: [string, number][] = [['Machines', c.machinesGBP], ['Footprint tier', c.footprintGBP], ['Major packages', c.packagesGBP], ['Traceability', c.traceabilityGBP], ['Buffer racking', c.buffersGBP], ['PFMEA actions', c.pfmeaActionsGBP], ['Design concessions', c.designConcessionsGBP], ['Cross-training', c.trainingGBP], ['TPM', c.tpmGBP], ['5S', c.fiveSGBP], ['Assists & fixtures', c.ergonomicsAndFixturesGBP], ['Commissioning float', c.commissioningFloatGBP], ['Post-freeze penalties', c.penaltiesGBP]];
  return h(
    'div',
    { class: 'grid2' },
    h('div', {}, h('h3', {}, 'CapEx'), h('table', {}, ...rows.map(([t, v]) => h('tr', {}, h('td', {}, t), h('td', { class: 'num' }, gbp(v)))), h('tr', {}, h('th', {}, 'Total'), h('th', { class: 'num' }, gbp(c.totalGBP))), h('tr', {}, h('td', {}, 'Budget'), h('td', { class: 'num' }, gbp(c.budgetGBP))), h('tr', {}, h('td', {}, 'Variance'), h('td', { class: 'num', style: `color:${c.varianceGBP < 0 ? '#b91c1c' : '#15803d'}` }, gbp(c.varianceGBP))))),
    h('div', {}, h('h3', {}, 'Investment case vs legacy plant'),
      h('table', {}, ...inv.annualBenefitGBP.map((b, i) => h('tr', {}, h('td', {}, `Year ${i + 1} benefit`), h('td', { class: 'num' }, gbp(b))))),
      h('div', { class: 'kpi', style: 'margin-top:8px' }, h('div', {}, h('span', {}, 'Payback'), h('b', {}, inv.paybackYears === null ? '> 5 yrs' : `${num(inv.paybackYears)} yrs`)), h('div', {}, h('span', {}, '5-yr NPV @ 8%'), h('b', {}, gbp(inv.npv5yrGBP))))),
  );
}

function ganttTab(st: MainState): HTMLElement {
  const l = currentLevers(st);
  const g = buildGantt(l);
  const mc = scheduleMonteCarlo(l, 500);
  return h(
    'div',
    { class: 'stack' },
    ganttSvg(g),
    h('div', { class: 'kpi' }, h('div', {}, h('span', {}, 'Planned SOP'), h('b', {}, `Wk ${num(g.sopWeek, 0)}`)), h('div', {}, h('span', {}, 'Slack to deadline'), h('b', {}, `${num(g.slackWeeks, 0)} wk`)), h('div', {}, h('span', {}, 'SOP P10 / P50 / P90'), h('b', {}, `${num(mc.sopWeek.p10)} / ${num(mc.sopWeek.p50)} / ${num(mc.sopWeek.p90)}`)), h('div', {}, h('span', {}, 'On-time probability'), h('b', {}, pct(mc.onTimeProbability * 100, 0)))),
    l.penalties.weeks > 0 ? h('div', { class: 'alert amber' }, `Post-freeze changes have added ${l.penalties.weeks} week(s) and ${gbp(l.penalties.costGBP)}.`) : null,
  );
}

function desTab(st: MainState, up: Update): HTMLElement {
  const l = currentLevers(st);
  const active = new Set([...st.passport.activeEventCards, ...st.desEvents]);
  const run = (): void => {
    const mc = runMonteCarlo(l, { runs: 500, eventCards: [...active] as EventCardId[] });
    up((s) => ({ ...s, des: mc }));
  };
  return h(
    'div',
    { class: 'stack' },
    h('p', {}, 'Built-in Lite DES: five-station flow line with finite buffers, breakdowns, rework loops, scrap re-makes, concession holds, furnace charge waits and stranger campaigns. The Monte Carlo runs 500 replications across all four product routes.'),
    h('h3', {}, 'Event cards in play'),
    ...EVENT_CARD_IDS.map((c) => {
      const o = evaluateEventCard(l, c);
      const fromPassport = st.passport.activeEventCards.includes(c);
      return checkbox(`${c}. ${EVENT_CARDS[c].title} — ${o.mitigated ? 'mitigated' : 'not mitigated'} (${gbp(o.costGBP)})${fromPassport ? ' · issued by facilitator' : ''}`, active.has(c), (on) => !fromPassport && up((s) => ({ ...s, desEvents: on ? [...s.desEvents, c] : s.desEvents.filter((x) => x !== c) })));
    }),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: run }, 'Run 500-run Monte Carlo'), h('button', { onclick: () => download(`Group${st.group}_TecnomatixSimModel.json`, JSON.stringify(buildTecnomatixExport(l), null, 2)) }, 'Export Siemens Tecnomatix JSON')),
    st.des ? desResultView(st.des, SCENARIOS[l.scenario].charter.otifTargetPct) : h('p', { class: 'muted' }, 'No run yet.'),
  );
}

/** Tab strip plus the active tab's body. */
export function tabsView(st: MainState, up: Update, k: PlantKpis): HTMLElement {
  const body =
    st.tab === 'routes' ? routesTab(st, up) :
    st.tab === 'flow' ? flowTab(st, up, k) :
    st.tab === 'people' ? peopleTab(st, up) :
    st.tab === 'pfmea' ? pfmeaTab(st, up, k) :
    st.tab === 'investment' ? investmentTab(st) :
    st.tab === 'gantt' ? ganttTab(st) : desTab(st, up);
  const strip = h('div', { class: 'tabs' }, ...(Object.keys(TAB_LABELS) as TabId[]).map((t) => h('button', { class: `tab ${st.tab === t ? 'active' : ''}`, onclick: () => up((s) => ({ ...s, tab: t })) }, TAB_LABELS[t])));
  return h('div', { class: 'card' }, strip, body);
}

