/**
 * Factory Planning and Training v1.0 — Main SQCDP Factory Model.
 * Offline single-file app: groups 1–4 work through the DECDIC gates, submit
 * Group{N}_G{gate}.json files and enter the facilitator's 4-digit codes.
 */
import '../shared/styles.css';
import {
  APP_VERSION,
  CELL_IDS,
  GATE_IDS,
  GateError,
  activateEventCard,
  analyseLayout,
  applyGateVerdict,
  computeFloorplanMirror,
  decodeEventCode,
  decodeUnlockCode,
  evaluatePlant,
  gateShortKey,
  sqcdpStatus,
  submitGate,
  type CellId,
  type PlantKpis,
} from '../../src/core/index';
import { checkbox, download, h, modal, mount, num, pct, toast } from '../shared/dom';
import { cellDetailSvg, floorplanSvg } from '../shared/floorplan';
import { copyText, decodeToken, encodeToken, openSync, type SyncMessage } from '../shared/sync';
import { gatePanel, type Update } from './gates';
import { buildDecisions, currentLevers, loadGroup, saveGroup, setLever, type MainState } from './state';
import { tabsView } from './tabs';

let state: MainState = loadGroup(1);
const root = document.getElementById('app') as HTMLElement;
const sync = openSync(onSync);

const update: Update = (fn) => {
  state = fn(state);
  saveGroup(state);
  render();
  broadcastState();
};

function broadcastState(): void {
  sync.send({ type: 'state', group: state.group, levers: currentLevers(state), gate: gateShortKey(state.passport.currentGate), sentAt: Date.now() });
}

/** A workbench proposal arrives: apply each changed lever through change control. */
function applyProposal(m: Extract<SyncMessage, { type: 'proposal' }>): void {
  if (m.group !== state.group) return;
  if (!window.confirm(`Lean Workbench proposes: ${m.note}. Apply to Group ${state.group}?`)) return;
  update((s) => (Object.keys(m.patch) as (keyof typeof m.patch)[]).reduce((acc, k) => setLever(acc, k, m.patch[k] as never), s));
}

function onSync(m: SyncMessage): void {
  if (m.type === 'proposal') applyProposal(m);
  if (m.type === 'hello' && m.from === 'workbench') broadcastState();
}

function topBar(k: PlantKpis): HTMLElement {
  const groupSel = h('select', { onchange: () => update((s) => loadGroup(Number(groupSel.value), s)) }, ...[1, 2, 3, 4].map((g) => h('option', { value: g, selected: g === state.group }, `Group ${g}`)));
  const pills = sqcdpStatus(currentLevers(state), k).map((p) => h('span', { class: `pill ${p.status}`, title: p.label }, h('b', {}, p.key), p.value));
  const steps = GATE_IDS.map((g) => h('span', { class: `step ${state.passport.gates[g].status}`, title: `${g}: ${state.passport.gates[g].status}` }, `${gateShortKey(g)} ${g.split('_')[1]}`));
  return h(
    'header',
    { class: 'topbar' },
    h('h1', { class: 'brand' }, `Factory Planning and Training ${APP_VERSION}`),
    groupSel,
    h('span', { class: 'muted' }, `Scenario ${state.draft.scenario}`),
    h('span', { class: 'row' }, ...pills),
    h('span', { class: 'stepper' }, ...steps),
    h('span', { class: 'row', style: 'margin-left:auto' },
      h('button', { onclick: sendToWorkbench }, 'Send to Lean Workbench'),
      h('button', { onclick: submitCurrentGate, disabled: state.passport.gates[state.passport.currentGate].status !== 'Submitted' && !canSubmitNow() }, `Submit Gate File (Group${state.group}_${gateShortKey(state.passport.currentGate)}.json)`),
      h('button', { class: 'primary', onclick: rulingModal }, 'Enter 4-Digit Ruling Code')),
  );
}

function canSubmitNow(): boolean {
  const rec = state.passport.gates[state.passport.currentGate];
  return !state.passport.complete && (rec.status === 'Open' || rec.status === 'Recycle');
}

/** Send state over the channel and offer the copy-and-paste token as a fallback. */
async function sendToWorkbench(): Promise<void> {
  broadcastState();
  const token = encodeToken({ type: 'state', group: state.group, levers: currentLevers(state), gate: gateShortKey(state.passport.currentGate), sentAt: Date.now() });
  const copied = await copyText(token);
  toast(sync.available ? `Sent to any open Lean Workbench${copied ? ' — token also copied' : ''}.` : 'Token copied — paste it into the Lean Workbench.');
}

/** Gate file contents: the passport, the levers and a KPI snapshot. */
function gateFile(): string {
  const levers = currentLevers(state);
  return JSON.stringify({ kind: 'fpt-gate-file', app: APP_VERSION, group: state.group, gate: gateShortKey(state.passport.currentGate), exportedAt: new Date().toISOString(), passport: state.passport, levers, kpis: evaluatePlant(levers) }, null, 2);
}

/** Lock & submit: validate, mark the gate Submitted and download Group{N}_G{gate}.json. */
function submitCurrentGate(): void {
  const gate = state.passport.currentGate;
  if (state.passport.gates[gate].status === 'Submitted') {
    download(`Group${state.group}_${gateShortKey(gate)}.json`, gateFile());
    return;
  }
  try {
    const passport = submitGate(state.passport, gate, buildDecisions(state)[gate]);
    update((s) => ({ ...s, passport }));
    download(`Group${state.group}_${gateShortKey(gate)}.json`, gateFile());
    toast(`${gateShortKey(gate)} submitted — hand the file to your facilitator.`);
  } catch (e) {
    window.alert(e instanceof GateError ? e.message : String(e));
  }
}

/** Apply a 4-digit code: a gate ruling for the submitted gate, otherwise an event card. */
function applyCode(code: string): string | null {
  const gate = state.passport.currentGate;
  const verdict = state.passport.gates[gate].status === 'Submitted' ? decodeUnlockCode(code, state.group, gate) : null;
  if (verdict) {
    update((s) => ({ ...s, passport: applyGateVerdict(s.passport, gate, code) }));
    toast(`${gateShortKey(gate)} ruling: ${verdict}`);
    return null;
  }
  const card = decodeEventCode(code, state.group);
  if (card) {
    update((s) => ({ ...s, passport: activateEventCard(s.passport, card) }));
    toast(`Event card ${card} is now in play — see the DES tab.`);
    return null;
  }
  return `Code ${code} is not valid for Group ${state.group} at ${gateShortKey(gate)}.`;
}

function rulingModal(): void {
  const input = h('input', { class: 'code-input', inputmode: 'numeric', maxlength: 4, placeholder: '0000' });
  const msg = h('p', { class: 'muted' }, 'Gate ruling codes (Pass / Conditional / Recycle) and event-card codes are both accepted.');
  const ok = (): void => {
    const err = applyCode(input.value.trim());
    if (err) msg.replaceChildren(h('span', { style: 'color:#b91c1c' }, err));
    else close();
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
  const close = modal(h('h2', {}, 'Enter 4-Digit Ruling Code'), input, msg, h('div', { class: 'row spread' }, h('button', { onclick: () => close() }, 'Cancel'), h('button', { class: 'primary', onclick: ok }, 'Apply code')));
  input.focus();
}

/** Paste a token from the workbench (fallback when BroadcastChannel is unavailable). */
function pasteToken(): void {
  const t = window.prompt('Paste a Lean Workbench token (FPT1:…)');
  if (!t) return;
  try {
    const m = decodeToken(t);
    if (m.type === 'proposal') applyProposal({ ...m, group: state.group });
    else window.alert('That token holds plant state, not a workbench proposal.');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : String(e));
  }
}

/** Floorplan + mirrored cell drill-down, spaghetti toggle and clash alerts. */
function floorSection(): HTMLElement {
  const l = currentLevers(state);
  const mirror = computeFloorplanMirror(l);
  const la = analyseLayout(l.layout, l.footprint);
  const sel = state.selectedCell;
  const plan = floorplanSvg({
    levers: l,
    showSpaghetti: state.spaghetti,
    selectedCell: sel,
    onSelect: (c: CellId) => state.selectedCell !== c && update((s) => ({ ...s, selectedCell: c })),
    onCellMove: (c, x, y) => update((s) => setLever(s, 'layout', { cells: { ...s.draft.layout.cells, [c]: { ...s.draft.layout.cells[c], x, y } } })),
  });
  return h(
    'div',
    { class: 'card stack' },
    h('div', { class: 'row spread' }, h('h2', {}, `Whole-factory floorplan — ${mirror.floorplanLabel}`), h('span', { class: 'row' }, checkbox('Spaghetti diagram', state.spaghetti, (v) => update((s) => ({ ...s, spaghetti: v }))), h('button', { class: 'small', onclick: pasteToken }, 'Paste workbench token'))),
    h('div', { style: 'display:grid;grid-template-columns:3fr 1.2fr;gap:10px' }, plan,
      h('div', {}, h('div', { class: 'row' }, ...CELL_IDS.map((c) => h('button', { class: `small ${c === sel ? 'primary' : ''}`, onclick: () => update((s) => ({ ...s, selectedCell: c })) }, c.replace('Cell', 'Cell ')))), cellDetailSvg(sel, l.layout.cells[sel]), h('p', { class: 'muted' }, `${sel} drill-down (cell coordinates). Origin at plant x ${l.layout.cells[sel].x} m, y ${l.layout.cells[sel].y} m — moves here mirror into the plant.`))),
    h('div', { class: 'kpi' },
      h('div', {}, h('span', {}, 'Spaghetti / unit'), h('b', {}, `${num(mirror.spaghettiMPerUnit, 0)} m`)),
      h('div', {}, h('span', {}, 'Longest move'), h('b', {}, `${num(mirror.maxLegM)} m`)),
      h('div', {}, h('span', {}, 'Floor used'), h('b', {}, pct(mirror.floorUtilisationPct, 0))),
      h('div', {}, h('span', {}, 'Headroom now'), h('b', {}, pct(mirror.headroomPct))),
      ...mirror.growthHeadroom.slice(1).map((g) => h('div', {}, h('span', {}, `Year ${g.year} headroom`), h('b', { style: g.fits ? '' : 'color:#b91c1c' }, g.fits ? pct(g.headroomPct) : 'Full')))),
    ...(la.errors.length ? la.errors.map((e) => h('div', { class: 'alert red' }, e)) : [h('div', { class: 'alert green' }, 'No clashes with the exclusion zone or other cells; all inter-cell moves within 26 m.')]),
  );
}

function render(): void {
  const k = evaluatePlant(currentLevers(state));
  mount(root, topBar(k), h('main', { class: 'layout' }, h('section', { class: 'stack' }, floorSection(), tabsView(state, update, k)), h('aside', {}, gatePanel(state, update, submitCurrentGate))));
}

render();
sync.send({ type: 'hello', from: 'main', sentAt: Date.now() });
