/**
 * Right-hand panel: the active DECDIC gate brief, its decisions (sliders and
 * multi-tier options) and "Lock & Submit Gate".
 */
import {
  AUTOMATION,
  AUTOMATION_TIERS,
  CELL_IDS,
  FOOTPRINTS,
  FOOTPRINT_TIERS,
  LEVER_LIMITS,
  MACHINE_PROVENANCES,
  MAJOR_PACKAGES,
  PACKAGE_COSTS,
  PQ_CLASSES,
  PRODUCT_FAMILIES,
  PRODUCT_FAMILY_IDS,
  PROVENANCES,
  PULL,
  PULL_MODES,
  SCENARIOS,
  SCENARIO_IDS,
  SHIFTS,
  SHIFT_PATTERNS,
  STATION_IDS,
  STATION_LABELS,
  TRACEABILITY_LEVELS,
  analyseLayout,
  buildMachineRFQSpec,
  computeFinalScore,
  contextFor,
  gateShortKey,
  validateGateDecisions,
  type BufferId,
  type GateId,
  type PlantLevers,
  type ScenarioId,
} from '../../src/core/index';
import { checkbox, download, gbp, h, num, pct, select, slider, type Child } from '../shared/dom';
import { buildDecisions, currentLevers, resetGroup, setLever, type MainState } from './state';

export type Update = (fn: (st: MainState) => MainState) => void;

export const GATE_BRIEFS: Record<GateId, { title: string; brief: string }> = {
  G1_Define: { title: 'G1 Define', brief: 'Write the charter, pick the scenario, classify the four families (P&Q), find the current-state VSM bottleneck and set the operating policy: shift pattern, 5S, transfer batch and pull mode.' },
  G2_Evaluate: { title: 'G2 Evaluate — Machine & Footprint Lock', brief: 'Choose machine provenance, automation and TPM, and the factory footprint growth tier. Locking issues MachineRFQSpec.json to suppliers; later changes cost money and weeks.' },
  G3_Concept: { title: 'G3 Concept — Concept Freeze', brief: 'Arrange Cells 1–4 on the floorplan (no inter-cell move over 26 m, no exclusion-zone clashes), size buffers B1–B4, choose PFMEA actions and lock the major packages. After freeze every change costs £15k–£45k and 1–2 weeks.' },
  G4_Detail: { title: 'G4 Detail — Final Engineering Lock', brief: 'Balance the Cell 3 Yamazumi (2–5 operators, PFD 5–18%), set final buffers and cross-training, and decide on ergonomic assists and local fixtures.' },
  G5_Implementation: { title: 'G5 Implementation — DES Stress Test', brief: 'Set the commissioning float and stress-test the plant with the 500-run Monte Carlo across all four product routes, including any event cards in play. Open High action-priority PFMEA lines become field-escape risks.' },
  G6_Consolidate: { title: 'G6 Consolidate — Handover & Sign-Off', brief: 'Hand over standard work, reveal the hidden risk and check the Years 1–3 trajectory. The final score is 30% delivery, 35% Day-1 charter fit and 35% through-life performance.' },
};

type Lever = <K extends keyof PlantLevers>(k: K, v: PlantLevers[K]) => void;

function g1Controls(st: MainState, up: Update, lever: Lever): Child[] {
  const l = st.draft;
  return [
    h('div', { class: 'field' }, h('label', {}, 'Charter statement'), h('textarea', { rows: 3, value: st.g1.charterStatement, placeholder: 'e.g. Deliver 96 actuators a week at 95% OTIF and 96.5% RFT…', onchange: (e: Event) => up((s) => ({ ...s, g1: { ...s.g1, charterStatement: (e.target as HTMLTextAreaElement).value } })) })),
    select('Scenario', l.scenario, SCENARIO_IDS.map((id) => [id, `${id} — ${SCENARIOS[id].name}`] as [ScenarioId, string]), (v) => {
      if (st.passport.gates.G1_Define.submissions === 0 || window.confirm('Changing scenario restarts this group. Continue?')) up((s) => resetGroup(s, v));
    }),
    h('p', { class: 'muted' }, SCENARIOS[l.scenario].brief),
    h('h3', {}, 'P&Q typology'),
    ...PRODUCT_FAMILY_IDS.map((f) => select(`${f} ${PRODUCT_FAMILIES[f].name}`, st.g1.pqTypology[f], PQ_CLASSES, (v) => up((s) => ({ ...s, g1: { ...s.g1, pqTypology: { ...s.g1.pqTypology, [f]: v } } })))),
    h('h3', {}, 'Current-state VSM bottleneck'),
    select('Bottleneck station', st.g1.vsmBottleneck.station, STATION_IDS.map((id) => [id, STATION_LABELS[id]] as [typeof id, string]), (v) => up((s) => ({ ...s, g1: { ...s.g1, vsmBottleneck: { ...s.g1.vsmBottleneck, station: v } } }))),
    slider('Bottleneck utilisation', st.g1.vsmBottleneck.utilisationPct, 50, 110, 0.5, (v) => up((s) => ({ ...s, g1: { ...s.g1, vsmBottleneck: { ...s.g1.vsmBottleneck, utilisationPct: v } } })), (v) => pct(v)),
    h('h3', {}, 'Operating policy'),
    select('Shift pattern', l.shiftPattern, SHIFT_PATTERNS.map((p) => [p, SHIFTS[p].label] as [typeof p, string]), (v) => lever('shiftPattern', v)),
    slider('5S audit score', l.fiveSPercent, LEVER_LIMITS.fiveSPercent.min, LEVER_LIMITS.fiveSPercent.max, 5, (v) => lever('fiveSPercent', v), (v) => `${v}%`),
    slider('Transfer batch (units)', l.transferBatch, LEVER_LIMITS.transferBatch.min, LEVER_LIMITS.transferBatch.max, 1, (v) => lever('transferBatch', v)),
    select('Pull mode', l.pullMode, PULL_MODES.map((p) => [p, PULL[p].label] as [typeof p, string]), (v) => lever('pullMode', v)),
  ];
}

/** Footprint growth tiers as three option cards. */
function footprintCards(l: PlantLevers, lever: Lever): HTMLElement {
  const allowed = SCENARIOS[l.scenario].allowedFootprints;
  return h(
    'div',
    { class: 'stack' },
    ...FOOTPRINT_TIERS.map((t) => {
      const fp = FOOTPRINTS[t];
      const ok = allowed.includes(t);
      return h('button', { class: l.footprint === t ? 'primary' : '', disabled: !ok, style: 'width:100%;text-align:left', onclick: () => lever('footprint', t) }, h('b', {}, fp.label), ` — ${fp.areaM2} m²`, fp.costGBP ? ` · +${gbp(fp.costGBP)} · +${fp.weeks}w` : ' · no extra cost', ok ? '' : ' (not permitted on this site)');
    }),
  );
}

function g2Controls(st: MainState, lever: Lever): Child[] {
  const l = st.draft;
  const p = PROVENANCES[l.provenance];
  return [
    select('Machine provenance', l.provenance, MACHINE_PROVENANCES.map((m) => [m, PROVENANCES[m].label] as [typeof m, string]), (v) => lever('provenance', v)),
    h('p', { class: 'muted' }, `Capex ×${p.capexMultiplier}, lead ${p.leadTimeWeeks} weeks, base availability ${pct(p.baseAvailability * 100, 0)}, MTTR ${p.mttrMin} min.`),
    select('Automation', l.automation, AUTOMATION_TIERS.map((a) => [a, AUTOMATION[a].label] as [typeof a, string]), (v) => lever('automation', v)),
    slider('TPM (planned maintenance time)', l.tpmPercent, LEVER_LIMITS.tpmPercent.min, LEVER_LIMITS.tpmPercent.max, 0.5, (v) => lever('tpmPercent', v), (v) => `${v}%`),
    h('h3', {}, 'Factory footprint growth tier'),
    footprintCards(l, lever),
    h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { onclick: () => download(`Group${st.group}_MachineRFQSpec.json`, JSON.stringify(buildMachineRFQSpec(currentLevers(st)), null, 2)) }, 'Download MachineRFQSpec.json')),
  ];
}

/** Nudge controls for the selected cell (the floorplan also supports dragging). */
function cellNudge(st: MainState, up: Update): HTMLElement {
  const c = st.draft.layout.cells[st.selectedCell];
  const move = (dx: number, dy: number): void =>
    up((s) => setLever(s, 'layout', { cells: { ...s.draft.layout.cells, [s.selectedCell]: { ...c, x: c.x + dx, y: c.y + dy } } }));
  return h(
    'div',
    { class: 'row' },
    select('Cell', st.selectedCell, CELL_IDS, (v) => up((s) => ({ ...s, selectedCell: v }))),
    h('span', { class: 'muted' }, `x ${c.x} m, y ${c.y} m`),
    h('button', { class: 'small', onclick: () => move(-1, 0) }, '◀'),
    h('button', { class: 'small', onclick: () => move(0, -1) }, '▲'),
    h('button', { class: 'small', onclick: () => move(0, 1) }, '▼'),
    h('button', { class: 'small', onclick: () => move(1, 0) }, '▶'),
  );
}

export function bufferSliders(l: PlantLevers, onSet: (b: BufferId, v: number) => void): Child[] {
  const names: Record<BufferId, string> = { B1: 'B1 goods-in cover', B2: 'B2 before heat treat', B3: 'B3 before Cell 2 (constraint)', B4: 'B4 before proof-test' };
  return (['B1', 'B2', 'B3', 'B4'] as const).map((b) => slider(names[b], l.buffers[b], LEVER_LIMITS.buffer.min, LEVER_LIMITS.buffer.max, 1, (v) => onSet(b, v), (v) => `${v} units`));
}

function g3Controls(st: MainState, up: Update, lever: Lever): Child[] {
  const l = st.draft;
  const la = analyseLayout(l.layout, l.footprint);
  return [
    h('h3', {}, 'Layout'),
    cellNudge(st, up),
    h('div', { class: `alert ${la.valid ? 'green' : 'red'}` }, la.valid ? `Layout valid — longest inter-cell move ${num(la.maxLegM)} m (limit 26 m).` : la.errors.join(' ')),
    h('h3', {}, 'Buffers'),
    ...bufferSliders(l, (b, v) => lever('buffers', { ...l.buffers, [b]: v })),
    h('h3', {}, 'Major packages'),
    ...MAJOR_PACKAGES.map((p) => checkbox(`${PACKAGE_COSTS[p].label} (${gbp(PACKAGE_COSTS[p].costGBP)}, ${PACKAGE_COSTS[p].implementWeeks}w)`, l.packages[p], (v) => lever('packages', { ...l.packages, [p]: v }))),
    select('Traceability', l.traceability, TRACEABILITY_LEVELS, (v) => lever('traceability', v)),
    h('p', { class: 'muted' }, `PFMEA actions chosen: ${l.pfmeaActions.length} of 8 — pick them on the PFMEA tab.`),
  ];
}

function g4Controls(st: MainState, lever: Lever): Child[] {
  const l = st.draft;
  return [
    slider('Cell 3 operators', l.operators, LEVER_LIMITS.operators.min, LEVER_LIMITS.operators.max, 1, (v) => lever('operators', v)),
    slider('PFD allowance', l.pfdPercent, LEVER_LIMITS.pfdPercent.min, LEVER_LIMITS.pfdPercent.max, 0.5, (v) => lever('pfdPercent', v), (v) => `${v}%`),
    slider('Cross-training', l.crossTrainingPercent, 0, 100, 5, (v) => lever('crossTrainingPercent', v), (v) => `${v}%`),
    checkbox('Ergonomic assists (£12k)', l.ergonomicAssists, (v) => lever('ergonomicAssists', v)),
    checkbox('Local quick-change fixtures (£9k)', l.localFixtures, (v) => lever('localFixtures', v)),
    h('h3', {}, 'Final buffers'),
    ...bufferSliders(l, (b, v) => lever('buffers', { ...l.buffers, [b]: v })),
  ];
}

function g5Controls(st: MainState, up: Update, lever: Lever): Child[] {
  return [
    slider('Commissioning float', st.draft.commissioningFloatWeeks, 0, LEVER_LIMITS.commissioningFloatWeeks.max, 1, (v) => lever('commissioningFloatWeeks', v), (v) => `${v} weeks`),
    checkbox('Prepare Siemens Tecnomatix export', st.handover.tecnomatixExport, (v) => up((s) => ({ ...s, handover: { ...s.handover, tecnomatixExport: v } }))),
    h('p', { class: 'muted' }, 'Run the 500-run DES stress test on the "Test & DES Stress Run" tab before submitting.'),
  ];
}

/** G6: handover plus the final score, hidden-risk reveal and Years 1–3 trajectory. */
function g6Controls(st: MainState, up: Update): Child[] {
  const f = computeFinalScore(currentLevers(st), { scheduleRuns: 300 });
  const tl = f.throughLife;
  return [
    checkbox('Standard work handed over to operations', st.handover.standardWorkHandover, (v) => up((s) => ({ ...s, handover: { ...s.handover, standardWorkHandover: v } }))),
    h('textarea', { rows: 2, style: 'width:100%', placeholder: 'Handover notes', value: st.handover.handoverNotes, onchange: (e: Event) => up((s) => ({ ...s, handover: { ...s.handover, handoverNotes: (e.target as HTMLTextAreaElement).value } })) }),
    h('div', { class: `alert ${tl.hiddenRisk.triggered ? 'red' : 'green'}` }, h('b', {}, `Hidden risk: ${tl.hiddenRisk.title}. `), tl.hiddenRisk.explanation, tl.hiddenRisk.pointsLost ? ` (−${tl.hiddenRisk.pointsLost} through-life points)` : ''),
    h('table', {}, h('tr', {}, h('th', {}, 'Year'), h('th', { class: 'num' }, 'Volume'), h('th', { class: 'num' }, 'Coverage'), h('th', { class: 'num' }, 'Headroom'), h('th', {}, 'Fits?')),
      ...tl.years.map((y) => h('tr', {}, h('td', {}, `Year ${y.year}`), h('td', { class: 'num' }, `×${y.volumeMultiplier}`), h('td', { class: 'num' }, pct(y.capacityCoverage * 100, 0)), h('td', { class: 'num' }, pct(y.headroomPct)), h('td', {}, y.fits ? 'Yes' : 'No')))),
    h('div', { class: 'kpi' },
      h('div', {}, h('span', {}, 'Delivery (30%)'), h('b', {}, num(f.delivery.score))),
      h('div', {}, h('span', {}, 'Day-1 charter (35%)'), h('b', {}, num(f.day1Charter.score))),
      h('div', {}, h('span', {}, 'Through-life (35%)'), h('b', {}, num(tl.score))),
      h('div', {}, h('span', {}, 'Final score'), h('b', {}, num(f.total))),
      h('div', {}, h('span', {}, 'Reference'), h('b', {}, num(f.referenceTotal ?? 0))),
      h('div', {}, h('span', {}, 'Outcome'), h('b', {}, f.outcome ?? '—'))),
  ];
}

function gateControls(st: MainState, up: Update): Child[] {
  const lever: Lever = (k, v) => up((s) => setLever(s, k, v));
  switch (st.passport.currentGate) {
    case 'G1_Define': return g1Controls(st, up, lever);
    case 'G2_Evaluate': return g2Controls(st, lever);
    case 'G3_Concept': return g3Controls(st, up, lever);
    case 'G4_Detail': return g4Controls(st, lever);
    case 'G5_Implementation': return g5Controls(st, up, lever);
    default: return g6Controls(st, up);
  }
}

/** The whole right-hand panel. */
export function gatePanel(st: MainState, up: Update, submit: () => void): HTMLElement {
  const gate = st.passport.currentGate;
  const rec = st.passport.gates[gate];
  const brief = GATE_BRIEFS[gate];
  const decisions = buildDecisions(st);
  const errors = validateGateDecisions(gate, decisions[gate], contextFor(st.passport, { [gate]: decisions[gate] }));
  const status = st.passport.complete ? 'All six gates complete — passport signed off.' : rec.status === 'Submitted' ? `${gateShortKey(gate)} submitted — enter the facilitator's 4-digit ruling code.` : rec.status === 'Recycle' ? 'Recycled — revise and resubmit.' : `Status: ${rec.status}`;
  return h(
    'div',
    { class: 'card stack' },
    h('h2', {}, brief.title),
    h('p', {}, brief.brief),
    h('div', { class: 'alert navy' }, status),
    rec.conditions.length ? h('div', { class: 'alert amber' }, `Conditions: ${rec.conditions.join('; ')}`) : null,
    ...gateControls(st, up),
    errors.length ? h('div', { class: 'alert red' }, errors.join(' ')) : null,
    h('button', { class: 'primary', style: 'width:100%', disabled: errors.length > 0 || rec.status === 'Submitted' || st.passport.complete, onclick: submit }, `Lock & Submit Gate (Group${st.group}_${gateShortKey(gate)}.json)`),
  );
}
