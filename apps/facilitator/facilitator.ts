/**
 * Facilitator PM & 1-to-1 Group Console: optional PIN, four isolated group
 * workspaces fed by dropped gate files, live Gantt and CapEx checks, a
 * three-bullet coaching sheet, 4-digit ruling codes, event cards and the
 * G6 cohort summary (print / CSV / Tecnomatix JSON).
 */
import '../shared/styles.css';
import {
  APP_VERSION,
  EVENT_CARDS,
  EVENT_CARD_IDS,
  FACILITATOR_PIN,
  GATE_VERDICTS,
  SCENARIOS,
  buildGantt,
  buildTecnomatixExport,
  coachingFeedback,
  cohortCsv,
  cohortEventSchedule,
  computeCost,
  computeFinalScore,
  evaluateEventCard,
  gateShortKey,
  generateEventCode,
  generateUnlockCode,
  sqcdpStatus,
  type CohortRow,
  type GateShortKey,
} from '../../src/core/index';
import { ganttSvg } from '../shared/charts';
import { checkbox, download, gbp, h, mount, num, store, toast, type Child } from '../shared/dom';
import { routeGateFile, type GateFile } from './gateFiles';

interface FacState {
  unlocked: boolean;
  pinRequired: boolean;
  cohortSeed: number;
  slots: Record<number, GateFile | null>;
  early: Record<number, number[]>;
  focus: number | 'all';
}

const SAVE_KEY = 'fpt-v1-facilitator';
const saved = store.get<Pick<FacState, 'pinRequired' | 'cohortSeed' | 'slots' | 'early'>>(SAVE_KEY);
let st: FacState = {
  unlocked: false,
  pinRequired: saved?.pinRequired ?? true,
  cohortSeed: saved?.cohortSeed ?? 2026,
  slots: saved?.slots ?? { 1: null, 2: null, 3: null, 4: null },
  early: saved?.early ?? { 1: [], 2: [], 3: [], 4: [] },
  focus: 'all',
};
const root = document.getElementById('app') as HTMLElement;

function update(fn: (s: FacState) => FacState): void {
  st = fn(st);
  store.set(SAVE_KEY, { pinRequired: st.pinRequired, cohortSeed: st.cohortSeed, slots: st.slots, early: st.early });
  render();
}

/** Route every dropped / chosen file into its group slot. */
async function receiveFiles(files: FileList | File[]): Promise<void> {
  for (const f of Array.from(files)) {
    try {
      const r = routeGateFile(f.name, await f.text());
      update((s) => ({ ...s, slots: { ...s.slots, [r.group]: r.file } }));
      toast(`${f.name} → Group ${r.group} (${r.gate})`);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  }
}

function pinScreen(): HTMLElement {
  const input = h('input', { class: 'code-input', type: 'password', inputmode: 'numeric', maxlength: 4, placeholder: 'PIN' });
  const go = (): void => (input.value === FACILITATOR_PIN ? update((s) => ({ ...s, unlocked: true })) : window.alert('Incorrect PIN.'));
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  setTimeout(() => input.focus(), 0);
  return h('div', { class: 'modal-back' }, h('div', { class: 'modal stack' }, h('h2', {}, 'Facilitator console'), h('p', { class: 'muted' }, 'Enter the facilitator PIN.'), input, h('button', { class: 'primary', onclick: go }, 'Unlock')));
}

/** Gate under review: the current gate if submitted, else the last reviewed one. */
function reviewGate(file: GateFile): { gateId: GateFile['passport']['currentGate']; key: GateShortKey; submitted: boolean } {
  const p = file.passport;
  const gateId = p.currentGate;
  return { gateId, key: gateShortKey(gateId), submitted: p.gates[gateId].status === 'Submitted' };
}

function rulingCodes(group: number, file: GateFile): HTMLElement {
  const g = reviewGate(file);
  const colour = { Pass: 'green', Conditional: 'amber', Recycle: 'red' } as const;
  return h('div', {}, h('h3', {}, `Ruling code — ${g.key}${g.submitted ? ' (submitted)' : ' (not yet submitted)'}`),
    h('div', { class: 'row' }, ...GATE_VERDICTS.map((v) => h('span', { class: `pill ${colour[v]}`, style: 'font-size:15px' }, `${v}: `, h('b', {}, generateUnlockCode(group, g.gateId, v))))),
    h('p', { class: 'muted' }, 'Read the code for your ruling to the group; they enter it in "Enter 4-Digit Ruling Code".'));
}

function eventPanel(group: number): HTMLElement {
  const sched = cohortEventSchedule(st.cohortSeed)[group] ?? [];
  const file = st.slots[group];
  const early = st.early[group] ?? [];
  const row = (card: (typeof EVENT_CARD_IDS)[number], when: string): HTMLElement => {
    const o = file ? evaluateEventCard(file.levers, card) : null;
    const issued = early.includes(card);
    return h('tr', {}, h('td', {}, `${card}. ${EVENT_CARDS[card].title}`), h('td', {}, when), h('td', {}, o ? (o.mitigated ? 'Mitigated' : 'Exposed') : '—'), h('td', { class: 'num' }, h('b', {}, generateEventCode(group, card))),
      h('td', {}, h('button', { class: 'small', disabled: issued, onclick: () => update((s) => ({ ...s, early: { ...s.early, [group]: [...early, card] } })) }, issued ? 'Issued' : 'Trigger early')));
  };
  const others = EVENT_CARD_IDS.filter((c) => !sched.some((e) => e.card === c));
  return h('div', {}, h('h3', {}, 'Event cards'),
    h('table', {}, h('tr', {}, h('th', {}, 'Card'), h('th', {}, 'Due'), h('th', {}, 'Plant'), h('th', { class: 'num' }, 'Code'), h('th', {}, '')), ...sched.map((e) => row(e.card, `at ${e.gate}`)), ...others.map((c) => row(c, 'reserve'))));
}

function slotBody(group: number, file: GateFile): Child[] {
  const l = file.levers;
  const g = buildGantt(l);
  const cost = computeCost(l);
  const gate = reviewGate(file);
  const pills = sqcdpStatus(l).map((p) => h('span', { class: `pill ${p.status}` }, h('b', {}, p.key), p.value));
  return [
    h('p', { class: 'muted' }, `Scenario ${l.scenario} — ${SCENARIOS[l.scenario].name}. File ${gate.key}, exported ${new Date(file.exportedAt).toLocaleString('en-GB')}.`),
    h('div', { class: 'row' }, ...pills),
    h('div', { class: `alert ${g.slackWeeks < 0 ? 'red' : 'green'}` }, `Gantt: SOP week ${num(g.sopWeek, 0)} vs deadline ${g.deadlineWeek} (${g.slackWeeks >= 0 ? `${num(g.slackWeeks, 0)} weeks slack` : `${num(-g.slackWeeks, 0)} weeks late`}).`),
    ganttSvg(g),
    h('div', { class: `alert ${cost.varianceGBP < 0 ? 'red' : 'green'}` }, `CapEx: ${gbp(cost.totalGBP)} of ${gbp(cost.budgetGBP)} (${cost.varianceGBP < 0 ? 'over by ' : 'under by '}${gbp(Math.abs(cost.varianceGBP))}). Penalties to date ${gbp(file.passport.penalties.costGBP)}, +${file.passport.penalties.weeks}w.`),
    h('h3', {}, '1-to-1 coaching sheet'),
    h('ol', {}, ...coachingFeedback(l, gate.key).map((b) => h('li', {}, b))),
    rulingCodes(group, file),
    eventPanel(group),
    h('h3', {}, 'Decision log (latest)'),
    h('table', {}, ...file.passport.decisionLog.slice(-5).map((e) => h('tr', {}, h('td', {}, e.gate.slice(0, 2)), h('td', {}, e.kind), h('td', {}, e.message)))),
  ];
}

function slotCard(group: number): HTMLElement {
  const file = st.slots[group];
  const zone = h('div', { class: 'dropzone' }, `Drop Group${group}_G{gate}.json here`);
  zone.addEventListener('dragover', (e) => (e.preventDefault(), zone.classList.add('over')));
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => (e.preventDefault(), e.stopPropagation(), void receiveFiles(e.dataTransfer?.files ?? [])));
  return h('section', { class: 'card stack' },
    h('div', { class: 'row spread' }, h('h2', {}, `Group ${group}${file ? ` — ${file.passport.groupName}` : ''}`), file ? h('button', { class: 'small', onclick: () => window.confirm(`Clear Group ${group}'s workspace?`) && update((s) => ({ ...s, slots: { ...s.slots, [group]: null } })) }, 'Clear') : null),
    zone, ...(file ? slotBody(group, file) : [h('p', { class: 'muted' }, 'No gate file yet.')]));
}

/** G6 cohort summary rows for every group with a file. */
function cohortRows(): CohortRow[] {
  return [1, 2, 3, 4].flatMap((g) => {
    const f = st.slots[g];
    if (!f) return [];
    const s = computeFinalScore(f.levers, { scheduleRuns: 300 });
    return [{ group: g, scenario: f.levers.scenario, delivery: s.delivery.score, day1Charter: s.day1Charter.score, throughLife: s.throughLife.score, total: s.total, reference: s.referenceTotal ?? 0, outcome: s.outcome ?? '', costGBP: s.delivery.cost.totalGBP, sopWeek: s.delivery.sopWeek, penaltiesGBP: f.passport.penalties.costGBP }];
  });
}

function cohortSummary(): HTMLElement {
  const rows = cohortRows();
  const tecnomatix = (): void => download('TecnomatixSimModel.json', JSON.stringify([1, 2, 3, 4].flatMap((g) => (st.slots[g] ? [{ group: g, model: buildTecnomatixExport((st.slots[g] as GateFile).levers) }] : [])), null, 2));
  return h('section', { class: 'card stack' },
    h('h2', {}, 'G6 Cohort Summary — 3-part final score (30% delivery · 35% Day-1 charter · 35% through-life)'),
    h('table', {}, h('tr', {}, ...['Group', 'Scenario', 'Delivery', 'Day-1', 'Through-life', 'Total', 'Reference', 'Outcome', 'Cost', 'SOP wk'].map((t) => h('th', {}, t))),
      ...rows.map((r) => h('tr', {}, h('td', {}, r.group), h('td', {}, r.scenario), ...[r.delivery, r.day1Charter, r.throughLife, r.total, r.reference].map((v) => h('td', { class: 'num' }, num(v))), h('td', {}, h('b', {}, r.outcome)), h('td', { class: 'num' }, gbp(r.costGBP)), h('td', { class: 'num' }, num(r.sopWeek, 0))))),
    rows.length === 0 ? h('p', { class: 'muted' }, 'Drop gate files to populate the cohort summary.') : null,
    h('div', { class: 'row no-print' }, h('button', { onclick: () => window.print() }, 'Print / Save as PDF'), h('button', { disabled: rows.length === 0, onclick: () => download('CohortSummary.csv', cohortCsv(rows), 'text/csv') }, 'Download CSV'), h('button', { disabled: rows.length === 0, onclick: tecnomatix }, 'Download TecnomatixSimModel.json')));
}

function topBar(): HTMLElement {
  const picker = h('input', { type: 'file', accept: '.json', multiple: true, style: 'display:none', onchange: () => picker.files && void receiveFiles(picker.files) });
  const seed = h('input', { type: 'number', value: st.cohortSeed, style: 'width:90px', onchange: () => update((s) => ({ ...s, cohortSeed: Number(seed.value) || 1 })) });
  const focus = h('select', { onchange: () => update((s) => ({ ...s, focus: focus.value === 'all' ? 'all' : Number(focus.value) })) }, h('option', { value: 'all' }, 'All four groups'), ...[1, 2, 3, 4].map((g) => h('option', { value: g, selected: st.focus === g }, `1-to-1: Group ${g}`)));
  return h('header', { class: 'topbar' }, h('h1', { class: 'brand' }, `Facilitator PM & 1-to-1 Group Console ${APP_VERSION}`), focus, h('label', { class: 'row' }, 'Cohort seed', seed), checkbox('Require PIN', st.pinRequired, (v) => update((s) => ({ ...s, pinRequired: v }))),
    h('span', { style: 'margin-left:auto' }, picker, h('button', { class: 'primary', onclick: () => picker.click() }, 'Load gate files…')));
}

function render(): void {
  if (st.pinRequired && !st.unlocked) return mount(root, pinScreen());
  const groups = st.focus === 'all' ? [1, 2, 3, 4] : [st.focus];
  mount(root, topBar(), h('main', { style: 'padding:12px', class: 'stack' }, h('div', { class: st.focus === 'all' ? 'grid2' : '' }, ...groups.map(slotCard)), cohortSummary()));
}

document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => (e.preventDefault(), void receiveFiles(e.dataTransfer?.files ?? [])));
render();
