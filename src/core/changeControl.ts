/**
 * Change control after review: post-freeze penalties (+£15k–£45k, +1–2
 * weeks after G3 Concept Freeze) and validated change requests.
 */
import { appendLog } from './decisionLog';
import { GateError, contextFor, gateFromShortKey, validateGateDecisions } from './gateValidation';
import { GATE_SHORT_KEYS, POST_FREEZE_PENALTY_LIMITS, type FactoryPassport, type GateDecisions, type GateId, type GateShortKey } from './schema';
import { clamp } from './util';

export interface ChangePenalty {
  costGBP: number;
  weeks: number;
  reason: string;
}

/** Penalty after Concept Freeze, by the gate that owns the changed decision. */
function postFreezePenalty(fieldGate: GateId, detailLocked: boolean): ChangePenalty | null {
  if (fieldGate === 'G1_Define') return { costGBP: 15_000, weeks: 1, reason: 'Operating policy changed after Concept Freeze.' };
  if (fieldGate === 'G2_Evaluate') return { costGBP: 45_000, weeks: 2, reason: 'Machine / footprint re-specification after Concept Freeze.' };
  if (fieldGate === 'G3_Concept') {
    return detailLocked ? { costGBP: 35_000, weeks: 2, reason: 'Concept change after Detail Lock.' } : { costGBP: 25_000, weeks: 1, reason: 'Concept change after Concept Freeze.' };
  }
  if (fieldGate === 'G4_Detail' && detailLocked) return { costGBP: 15_000, weeks: 1, reason: 'Detail change after Detail Lock.' };
  return null;
}

/**
 * Penalty for changing a decision owned by `fieldGate` under the current
 * locks. Before freeze only a G2 RFQ re-issue costs (£8k, +1 week);
 * after freeze every charge sits in the £15k–£45k / +1–2 week envelope.
 */
export function changePenalty(p: FactoryPassport, fieldGate: GateId): ChangePenalty {
  const free: ChangePenalty = { costGBP: 0, weeks: 0, reason: 'No lock applies — change is free.' };
  if (!p.gateLocks.G3_ConceptFreeze.locked) {
    if (fieldGate === 'G2_Evaluate' && p.gateLocks.G2_MachineAndFootprintLock.locked) {
      return { costGBP: 8_000, weeks: 1, reason: 'Machine & footprint lock: RFQ re-issue before Concept Freeze.' };
    }
    return free;
  }
  const pen = postFreezePenalty(fieldGate, p.gateLocks.G4_DetailLock.locked);
  if (!pen) return free;
  const L = POST_FREEZE_PENALTY_LIMITS;
  return { ...pen, costGBP: clamp(pen.costGBP, L.minGBP, L.maxGBP), weeks: clamp(pen.weeks, L.minWeeks, L.maxWeeks) };
}

/** Set a nested field, returning its previous value; unknown paths are rejected. */
function setPath(target: Record<string, unknown>, keys: string[], value: unknown): unknown {
  let obj: Record<string, unknown> = target;
  for (const k of keys.slice(0, -1)) {
    const next = obj[k];
    if (typeof next !== 'object' || next === null) throw new GateError(`Unknown field ${keys.join('.')}.`);
    obj = next as Record<string, unknown>;
  }
  const last = keys[keys.length - 1] as string;
  if (!(last in obj)) throw new GateError(`Unknown field ${keys.join('.')}.`);
  const prev = obj[last];
  obj[last] = structuredClone(value);
  return prev;
}

/** Parse 'G3.buffers.B2' into its gate and path; the gate must have passed review. */
function parseField(passport: FactoryPassport, field: string): { gate: GateId; path: string[] } {
  const [key, ...path] = field.split('.');
  if (!GATE_SHORT_KEYS.includes(key as GateShortKey) || path.length === 0) throw new GateError(`Field ${field} must be of the form G<n>.<decision>.`);
  const gate = gateFromShortKey(key as GateShortKey);
  const status = passport.gates[gate].status;
  if (status !== 'Passed' && status !== 'Conditional') throw new GateError(`${gate} has not passed review — edit and submit it instead of raising a change.`);
  return { gate, path };
}

/** Re-validate the changed gate (and the frozen layout if the footprint moved). */
function revalidate(p: FactoryPassport, gate: GateId, decisions: Record<string, unknown>): string[] {
  const errors = validateGateDecisions(gate, decisions as unknown as GateDecisions[typeof gate], contextFor(p));
  if (gate === 'G2_Evaluate' && p.decisions.G3_Concept) errors.push(...validateGateDecisions('G3_Concept', p.decisions.G3_Concept, contextFor(p)));
  return errors;
}

/**
 * Change an already-reviewed decision, e.g. requestChange(p, 'G3.buffers.B2', 12).
 * The change is validated, logged and any post-freeze penalty is added.
 */
export function requestChange(passport: FactoryPassport, field: `${GateShortKey}.${string}`, value: unknown, opts: { atIso?: string; reason?: string } = {}): FactoryPassport {
  const { gate, path } = parseField(passport, field);
  const p = structuredClone(passport);
  const decisions = p.decisions[gate] as unknown as Record<string, unknown> | undefined;
  if (!decisions) throw new GateError(`${gate} has no recorded decisions.`);
  const from = setPath(decisions, path, value);
  const errors = revalidate(p, gate, decisions);
  if (errors.length > 0) throw new GateError(`Change to ${field} rejected: ${errors.join(' ')}`);
  if (gate === 'G1_Define') p.scenario = (decisions as unknown as GateDecisions['G1_Define']).scenario;
  const pen = changePenalty(p, gate);
  p.penalties = { costGBP: p.penalties.costGBP + pen.costGBP, weeks: p.penalties.weeks + pen.weeks, changeCount: p.penalties.changeCount + 1 };
  const message = `${field} changed. ${pen.reason}${opts.reason ? ` Reason: ${opts.reason}` : ''}`;
  appendLog(p, { gate: p.currentGate, actor: 'Group', kind: 'ChangeRequest', field, from, to: value, penaltyGBP: pen.costGBP, penaltyWeeks: pen.weeks, message, atIso: opts.atIso });
  return p;
}
