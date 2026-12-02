/**
 * Lean Analysis & Cell Design Workbench. Receives the plant from the main
 * model over BroadcastChannel('fpt-factory-sync') (or a pasted token), lets
 * the group experiment off-line on five boards, and sends proposals back.
 */
import '../shared/styles.css';
import { APP_VERSION, defaultLevers, runMonteCarlo, type MonteCarloResult, type PlantLevers } from '../../src/core/index';
import { h, mount, toast, type Child } from '../shared/dom';
import { copyText, decodeToken, encodeToken, openSync, type SyncMessage } from '../shared/sync';
import { BOARD_LABELS, kanbanBoard, mutherBoard, pqBoard, vsmBoard, yamazumiBoard, type BoardContext, type BoardId } from './boards';

interface WbState {
  group: number;
  base: PlantLevers;
  sandbox: PlantLevers;
  board: BoardId;
  des: MonteCarloResult | null;
  linked: boolean;
  gate: string;
}

let st: WbState = { group: 1, base: defaultLevers('A'), sandbox: defaultLevers('A'), board: 'pq', des: null, linked: false, gate: 'G1' };
const root = document.getElementById('app') as HTMLElement;
const sync = openSync(onMessage);

function update(fn: (s: WbState) => WbState): void {
  st = fn(st);
  render();
}

function receiveState(m: Extract<SyncMessage, { type: 'state' }>): void {
  update((s) => ({ ...s, group: m.group, base: m.levers, sandbox: structuredClone(m.levers), linked: true, gate: m.gate, des: null }));
}

function onMessage(m: SyncMessage): void {
  if (m.type === 'state' && (!st.linked || m.group === st.group)) receiveState(m);
  if (m.type === 'hello' && m.from === 'main') sync.send({ type: 'hello', from: 'workbench', sentAt: Date.now() });
}

/** Fields that differ between the sandbox and the plant received from the main model. */
function changedPatch(): Partial<PlantLevers> {
  const patch: Partial<PlantLevers> = {};
  for (const k of Object.keys(st.sandbox) as (keyof PlantLevers)[]) {
    if (k === 'penalties') continue;
    if (JSON.stringify(st.sandbox[k]) !== JSON.stringify(st.base[k])) (patch as Record<string, unknown>)[k] = st.sandbox[k];
  }
  return patch;
}

async function sendProposal(): Promise<void> {
  const patch = changedPatch();
  const keys = Object.keys(patch);
  if (keys.length === 0) return toast('No changes to send.');
  const msg: SyncMessage = { type: 'proposal', group: st.group, patch, note: `change ${keys.join(', ')}`, sentAt: Date.now() };
  sync.send(msg);
  const copied = await copyText(encodeToken(msg));
  toast(`Proposal sent${copied ? ' — token also copied for the main model' : ''}.`);
}

function pasteToken(): void {
  const t = window.prompt('Paste a main-model token (FPT1:…)');
  if (!t) return;
  try {
    const m = decodeToken(t);
    if (m.type === 'state') receiveState(m);
    else window.alert('That token is a workbench proposal; paste it into the main model.');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : String(e));
  }
}

function boardBody(): Child[] {
  const ctx: BoardContext = {
    sandbox: st.sandbox,
    base: st.base,
    des: st.des,
    set: (k, v) => update((s) => ({ ...s, sandbox: { ...s.sandbox, [k]: v }, des: null })),
    runDes: () => update((s) => ({ ...s, des: runMonteCarlo(s.sandbox, { runs: 100 }) })),
  };
  const boards = { pq: pqBoard, vsm: vsmBoard, kanban: kanbanBoard, muther: mutherBoard, yamazumi: yamazumiBoard };
  return boards[st.board](ctx);
}

function render(): void {
  const changes = Object.keys(changedPatch()).length;
  const bar = h('header', { class: 'topbar' },
    h('h1', { class: 'brand' }, `Lean Analysis & Cell Design Workbench ${APP_VERSION}`),
    h('span', { class: `pill ${st.linked ? 'green' : 'amber'}` }, st.linked ? `Linked: Group ${st.group} · Scenario ${st.sandbox.scenario} · ${st.gate}` : `Not linked — Scenario ${st.sandbox.scenario} sample plant`),
    h('span', { class: 'row', style: 'margin-left:auto' },
      h('button', { onclick: pasteToken }, 'Paste token'),
      h('button', { onclick: () => update((s) => ({ ...s, sandbox: structuredClone(s.base), des: null })) }, 'Reset sandbox'),
      h('button', { class: 'primary', disabled: changes === 0, onclick: () => void sendProposal() }, `Send ${changes} change(s) to main model`)));
  const tabs = h('div', { class: 'tabs' }, ...(Object.keys(BOARD_LABELS) as BoardId[]).map((b) => h('button', { class: `tab ${st.board === b ? 'active' : ''}`, onclick: () => update((s) => ({ ...s, board: b })) }, BOARD_LABELS[b])));
  mount(root, bar, h('main', { style: 'padding:12px' }, h('div', { class: 'card' }, tabs, ...boardBody())));
}

render();
sync.send({ type: 'hello', from: 'workbench', sentAt: Date.now() });
