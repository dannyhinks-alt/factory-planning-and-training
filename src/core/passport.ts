/**
 * Factory Passport (FactoryPassportSchema/v1) — the DECDIC gate lifecycle:
 * creation, gate submission, facilitator verdicts via 4-digit codes, gate
 * locks, event cards and lever resolution. Every function returns a new
 * passport; inputs are never mutated.
 */
import { appendLog, nowIso } from './decisionLog';
import { evaluatePfmea } from './pfmea';
import { GATE_LOCK_BY_GATE, GateError, contextFor, gateIndex, validateGateDecisions } from './gateValidation';
import { DEFAULT_LEVERS } from './scenarios';
import {
  GATE_IDS,
  GATE_LOCK_IDS,
  PASSPORT_SCHEMA_VERSION,
  SCENARIO_IDS,
  type FactoryPassport,
  type GateDecisions,
  type GateId,
  type GateRecord,
  type GateVerdict,
  type PlantLevers,
  type ScenarioId,
} from './schema';
import { decodeUnlockCode } from './unlockCodes';

export { GATE_LOCK_BY_GATE, GateError, contextFor, gateFromShortKey, gateIndex, gateShortKey, validateGateDecisions } from './gateValidation';
export type { ValidationContext } from './gateValidation';
export { DEFAULT_UNLOCK_SALT, FACILITATOR_PIN, decodeEventCode, decodeUnlockCode, generateEventCode, generateUnlockCode, isUnlockCodeFormat } from './unlockCodes';
export { changePenalty, requestChange, type ChangePenalty } from './changeControl';

/** G1 open, everything else locked, no gate locks applied. */
function initialGates(): Pick<FactoryPassport, 'gates' | 'gateLocks'> {
  const gates = {} as Record<GateId, GateRecord>;
  for (const g of GATE_IDS) gates[g] = { gate: g, status: g === 'G1_Define' ? 'Open' : 'Locked', submissions: 0, verdict: null, conditions: [] };
  const gateLocks = {} as FactoryPassport['gateLocks'];
  for (const l of GATE_LOCK_IDS) gateLocks[l] = { locked: false, lockedAtSeq: null };
  return { gates, gateLocks };
}

/** Create a new passport for Group 1–4. */
export function createPassport(args: { groupId: number; groupName?: string; scenario: ScenarioId; atIso?: string }): FactoryPassport {
  if (!Number.isInteger(args.groupId) || args.groupId < 1 || args.groupId > 4) throw new GateError('Group id must be 1–4.');
  if (!SCENARIO_IDS.includes(args.scenario)) throw new GateError(`Unknown scenario ${String(args.scenario)}.`);
  const groupName = args.groupName ?? `Group ${args.groupId}`;
  const p: FactoryPassport = {
    schema: PASSPORT_SCHEMA_VERSION,
    groupId: args.groupId,
    groupName,
    scenario: args.scenario,
    currentGate: 'G1_Define',
    complete: false,
    ...initialGates(),
    decisions: {},
    facilitatorUnlockCode: null,
    decisionLog: [],
    penalties: { costGBP: 0, weeks: 0, changeCount: 0 },
    activeEventCards: [],
  };
  appendLog(p, { gate: 'G1_Define', actor: 'System', kind: 'Create', to: args.scenario, message: `Passport created for ${groupName} (Scenario ${args.scenario}).`, atIso: args.atIso ?? nowIso() });
  return p;
}

export function canSubmit(p: FactoryPassport, gate: GateId): boolean {
  const s = p.gates[gate].status;
  return !p.complete && p.currentGate === gate && (s === 'Open' || s === 'Recycle');
}

/** Group submits its decisions for the current gate. */
export function submitGate<G extends GateId>(passport: FactoryPassport, gate: G, decisions: GateDecisions[G], opts: { atIso?: string } = {}): FactoryPassport {
  if (!canSubmit(passport, gate)) throw new GateError(`${gate} cannot be submitted (current gate ${passport.currentGate}, status ${passport.gates[gate].status}).`);
  const errors = validateGateDecisions(gate, decisions, contextFor(passport, { [gate]: decisions }));
  if (errors.length > 0) throw new GateError(`${gate} submission rejected: ${errors.join(' ')}`);
  const p = structuredClone(passport);
  (p.decisions as Record<GateId, unknown>)[gate] = structuredClone(decisions);
  if (gate === 'G1_Define') p.scenario = (decisions as GateDecisions['G1_Define']).scenario;
  const rec = p.gates[gate];
  rec.status = 'Submitted';
  rec.submissions += 1;
  appendLog(p, { gate, actor: 'Group', kind: 'Submit', message: `${gate} submitted (attempt ${rec.submissions}).`, atIso: opts.atIso });
  if (gate === 'G5_Implementation') noteFieldEscapeRisk(p, opts.atIso);
  return p;
}

/** G5 rule: every High action-priority PFMEA line still open is logged as a field-escape risk. */
function noteFieldEscapeRisk(p: FactoryPassport, atIso?: string): void {
  const open = evaluatePfmea(resolveLevers(p)).rows.filter((r) => r.actionPriority === 'H');
  if (open.length === 0) return;
  const ids = open.map((r) => r.id).join(', ');
  appendLog(p, { gate: 'G5_Implementation', actor: 'System', kind: 'Note', to: ids, message: `Field-escape risk: ${open.length} High action-priority PFMEA line(s) still open at G5 (${ids}).`, atIso });
}

/** Apply the gate lock (if any) and open the next gate, or complete the passport after G6. */
function advanceGate(p: FactoryPassport, gate: GateId, atIso?: string): void {
  const lock = GATE_LOCK_BY_GATE[gate];
  if (lock && !p.gateLocks[lock].locked) {
    p.gateLocks[lock] = { locked: true, lockedAtSeq: p.decisionLog.length };
    appendLog(p, { gate, actor: 'System', kind: 'Note', to: lock, message: `${lock} applied.`, atIso });
  }
  const idx = gateIndex(gate);
  if (idx === GATE_IDS.length - 1) {
    p.complete = true;
    return;
  }
  const next = GATE_IDS[idx + 1] as GateId;
  p.currentGate = next;
  p.gates[next].status = 'Open';
}

/**
 * Facilitator verdict, carried by a 4-digit ruling code. Pass and
 * Conditional apply the gate lock and open the next gate; Recycle reopens
 * the same gate for resubmission.
 */
export function applyGateVerdict(passport: FactoryPassport, gate: GateId, code: string, opts: { conditions?: string[]; atIso?: string; salt?: string } = {}): FactoryPassport {
  if (passport.gates[gate].status !== 'Submitted') throw new GateError(`${gate} has not been submitted for review.`);
  const verdict: GateVerdict | null = decodeUnlockCode(code, passport.groupId, gate, opts.salt);
  if (!verdict) throw new GateError(`Ruling code ${code} is not valid for Group ${passport.groupId} at ${gate}.`);
  const p = structuredClone(passport);
  const rec = p.gates[gate];
  rec.verdict = verdict;
  p.facilitatorUnlockCode = { gate, verdict, code };
  appendLog(p, { gate, actor: 'Facilitator', kind: 'Verdict', to: verdict, message: `${gate} verdict: ${verdict}.`, atIso: opts.atIso });
  if (verdict === 'Recycle') {
    rec.status = 'Recycle';
    return p;
  }
  rec.status = verdict === 'Pass' ? 'Passed' : 'Conditional';
  rec.conditions = verdict === 'Conditional' ? [...(opts.conditions ?? [])] : [];
  advanceGate(p, gate, opts.atIso);
  return p;
}

/** Play an event card into the group's plant (cohort schedule or facilitator early trigger). */
export function activateEventCard(passport: FactoryPassport, card: number, opts: { early?: boolean; atIso?: string } = {}): FactoryPassport {
  if (!Number.isInteger(card) || card < 1 || card > 7) throw new GateError(`Event card ${card} does not exist (1–7).`);
  if (passport.activeEventCards.includes(card)) return passport;
  const p = structuredClone(passport);
  p.activeEventCards = [...p.activeEventCards, card].sort((a, b) => a - b);
  const how = opts.early ? 'triggered early by the facilitator' : 'drawn from the cohort deck';
  appendLog(p, { gate: p.currentGate, actor: opts.early ? 'Facilitator' : 'System', kind: 'Event', to: card, message: `Event card ${card} ${how}.`, atIso: opts.atIso });
  return p;
}

/** G1/G2 decisions onto the lever set. */
function applyEarlyGates(L: PlantLevers, d: Partial<GateDecisions>): void {
  if (d.G1_Define) {
    const g = d.G1_Define;
    Object.assign(L, { scenario: g.scenario, shiftPattern: g.shiftPattern, fiveSPercent: g.fiveSPercent, transferBatch: g.transferBatch, pullMode: g.pullMode });
  }
  if (d.G2_Evaluate) {
    const g = d.G2_Evaluate;
    Object.assign(L, { provenance: g.provenance, automation: g.automation, tpmPercent: g.tpmPercent, footprint: g.footprint });
  }
}

/** G3–G5 decisions onto the lever set (G4 final buffers override G3 buffers). */
function applyLateGates(L: PlantLevers, d: Partial<GateDecisions>): void {
  if (d.G3_Concept) {
    const g = d.G3_Concept;
    L.layout = structuredClone(g.layout);
    L.buffers = { ...g.buffers };
    L.pfmeaActions = [...(g.pfmeaActions ?? [])];
    L.packages = { ...g.packages };
    L.traceability = g.traceability;
    L.designConcessions = [...g.designConcessions];
  }
  if (d.G4_Detail) {
    const g = d.G4_Detail;
    Object.assign(L, { operators: g.operators, pfdPercent: g.pfdPercent, buffers: { ...g.finalBuffers }, crossTrainingPercent: g.crossTrainingPercent, ergonomicAssists: g.ergonomicAssists, localFixtures: g.localFixtures });
  }
  if (d.G5_Implementation) L.commissioningFloatWeeks = d.G5_Implementation.commissioningFloatWeeks;
}

/** Merge the passport's gate decisions over the defaults into engine levers. */
export function resolveLevers(p: FactoryPassport): PlantLevers {
  const L: PlantLevers = structuredClone({ ...DEFAULT_LEVERS, scenario: p.scenario });
  applyEarlyGates(L, p.decisions);
  applyLateGates(L, p.decisions);
  L.penalties = { ...p.penalties };
  return L;
}

/** Build a full set of gate decisions from levers (UI defaults, tests, facilitator replay). */
export function decisionsFromLevers(
  levers: PlantLevers,
  g1Extras: Partial<Pick<GateDecisions['G1_Define'], 'charterStatement' | 'pqTypology' | 'vsmBottleneck'>> = {},
): GateDecisions {
  const l = levers;
  return {
    G1_Define: {
      charterStatement: g1Extras.charterStatement ?? 'Deliver a safe, right-first-time multi-product actuator plant on time and on budget.',
      scenario: l.scenario,
      pqTypology: g1Extras.pqTypology ?? { F1: 'Runner', F2: 'Repeater', F3: 'Repeater', F4: 'Stranger' },
      vsmBottleneck: g1Extras.vsmBottleneck ?? { station: 'Cell2', utilisationPct: 96 },
      shiftPattern: l.shiftPattern,
      fiveSPercent: l.fiveSPercent,
      transferBatch: l.transferBatch,
      pullMode: l.pullMode,
    },
    G2_Evaluate: { provenance: l.provenance, automation: l.automation, tpmPercent: l.tpmPercent, footprint: l.footprint },
    G3_Concept: { layout: structuredClone(l.layout), buffers: { ...l.buffers }, pfmeaActions: [...l.pfmeaActions], packages: { ...l.packages }, traceability: l.traceability, designConcessions: [...l.designConcessions] },
    G4_Detail: { operators: l.operators, pfdPercent: l.pfdPercent, finalBuffers: { ...l.buffers }, crossTrainingPercent: l.crossTrainingPercent, ergonomicAssists: l.ergonomicAssists, localFixtures: l.localFixtures },
    G5_Implementation: { commissioningFloatWeeks: l.commissioningFloatWeeks, tecnomatixExport: false },
    G6_Consolidate: { standardWorkHandover: true, handoverNotes: 'Standard work, PFMEA and control plans handed to operations.' },
  };
}
