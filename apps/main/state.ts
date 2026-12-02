/**
 * Main app state: one Factory Passport per group (1–4), the working lever
 * set, G1 answers, and the rule for which gate owns each lever (changes to a
 * reviewed gate go through change control and may carry a penalty).
 */
import {
  GateError,
  changePenalty,
  createPassport,
  defaultLevers,
  decisionsFromLevers,
  gateFromShortKey,
  processRoutes,
  requestChange,
  type CellId,
  type FactoryPassport,
  type GateDecisions,
  type GateShortKey,
  type MonteCarloResult,
  type PlantLevers,
  type PQClass,
  type ProcessRoute,
  type ProductFamilyId,
  type ScenarioId,
  type StationId,
} from '../../src/core/index';
import { gbp, store } from '../shared/dom';

export type TabId = 'routes' | 'flow' | 'people' | 'pfmea' | 'investment' | 'gantt' | 'des';

export interface G1Answers {
  charterStatement: string;
  pqTypology: Record<ProductFamilyId, PQClass>;
  vsmBottleneck: { station: StationId; utilisationPct: number };
}

export interface MainState {
  group: number;
  passport: FactoryPassport;
  draft: PlantLevers;
  g1: G1Answers;
  handover: { standardWorkHandover: boolean; handoverNotes: string; tecnomatixExport: boolean };
  tab: TabId;
  spaghetti: boolean;
  selectedCell: CellId;
  routes: ProcessRoute[];
  routeWarnings: string[];
  des: MonteCarloResult | null;
  desEvents: number[];
}

type Saved = Pick<MainState, 'passport' | 'draft' | 'g1' | 'handover'>;

const key = (group: number): string => `fpt-v1-main-group-${group}`;

function freshG1(): G1Answers {
  return {
    charterStatement: '',
    pqTypology: { F1: 'Runner', F2: 'Runner', F3: 'Runner', F4: 'Runner' },
    vsmBottleneck: { station: 'Cell1', utilisationPct: 90 },
  };
}

/** Load a group's saved work, or start fresh in Scenario A. */
export function loadGroup(group: number, base?: Partial<MainState>): MainState {
  const saved = store.get<Saved>(key(group));
  const scenario: ScenarioId = saved?.passport.scenario ?? 'A';
  return {
    group,
    passport: saved?.passport ?? createPassport({ groupId: group, scenario }),
    draft: saved?.draft ?? defaultLevers(scenario),
    g1: saved?.g1 ?? freshG1(),
    handover: saved?.handover ?? { standardWorkHandover: false, handoverNotes: '', tecnomatixExport: false },
    tab: base?.tab ?? 'flow',
    spaghetti: base?.spaghetti ?? true,
    selectedCell: base?.selectedCell ?? 'Cell1',
    routes: processRoutes(),
    routeWarnings: [],
    des: null,
    desEvents: [],
  };
}

export function saveGroup(st: MainState): void {
  store.set(key(st.group), { passport: st.passport, draft: st.draft, g1: st.g1, handover: st.handover } satisfies Saved);
}

/** Start the group again (new passport, default levers) in a chosen scenario. */
export function resetGroup(st: MainState, scenario: ScenarioId): MainState {
  return { ...st, passport: createPassport({ groupId: st.group, scenario }), draft: defaultLevers(scenario), g1: freshG1(), des: null, desEvents: [] };
}

/** Working levers with the passport's accumulated penalties applied. */
export function currentLevers(st: MainState): PlantLevers {
  return { ...st.draft, penalties: { ...st.passport.penalties } };
}

const OWNER: Partial<Record<keyof PlantLevers, GateShortKey>> = {
  shiftPattern: 'G1', fiveSPercent: 'G1', transferBatch: 'G1', pullMode: 'G1',
  provenance: 'G2', automation: 'G2', tpmPercent: 'G2', footprint: 'G2',
  layout: 'G3', buffers: 'G3', pfmeaActions: 'G3', packages: 'G3', traceability: 'G3', designConcessions: 'G3',
  operators: 'G4', pfdPercent: 'G4', crossTrainingPercent: 'G4', ergonomicAssists: 'G4', localFixtures: 'G4',
  commissioningFloatWeeks: 'G5',
};

const reviewed = (p: FactoryPassport, g: GateShortKey): boolean => ['Passed', 'Conditional'].includes(p.gates[gateFromShortKey(g)].status);

/** Owning gate and decision path for a lever (buffers move to G4 "final buffers" once G3 is reviewed). */
function ownerOf(p: FactoryPassport, k: keyof PlantLevers): { gate: GateShortKey; path: string } | null {
  const gate = OWNER[k];
  if (!gate) return null;
  if (k === 'buffers' && reviewed(p, 'G3')) return { gate: 'G4', path: 'finalBuffers' };
  return { gate, path: k };
}

/**
 * Apply a lever change. Before review it only edits the draft; once the
 * owning gate is reviewed it becomes a costed change request (confirmed first).
 */
export function setLever<K extends keyof PlantLevers>(st: MainState, k: K, value: PlantLevers[K]): MainState {
  const own = ownerOf(st.passport, k);
  if (own && st.passport.gates[gateFromShortKey(own.gate)].status === 'Submitted') {
    window.alert(`${own.gate} is with the facilitator. Enter the ruling code before changing it.`);
    return st;
  }
  if (!own || !reviewed(st.passport, own.gate)) return { ...st, draft: { ...st.draft, [k]: value } };
  const pen = changePenalty(st.passport, gateFromShortKey(own.gate));
  const msg = pen.costGBP > 0 ? `${pen.reason}\nPenalty: ${gbp(pen.costGBP)} and +${pen.weeks} week(s). Proceed?` : `${own.gate} has been reviewed. Log this change?`;
  if (!window.confirm(msg)) return st;
  try {
    const passport = requestChange(st.passport, `${own.gate}.${own.path}` as `${GateShortKey}.${string}`, value);
    return { ...st, passport, draft: { ...st.draft, [k]: value } };
  } catch (e) {
    window.alert(e instanceof GateError ? e.message : String(e));
    return st;
  }
}

/** Full gate decisions from the working levers and the G1 / G5 / G6 extras. */
export function buildDecisions(st: MainState): GateDecisions {
  const d = decisionsFromLevers(st.draft, st.g1);
  d.G5_Implementation.tecnomatixExport = st.handover.tecnomatixExport;
  d.G6_Consolidate = { standardWorkHandover: st.handover.standardWorkHandover, handoverNotes: st.handover.handoverNotes };
  return d;
}
