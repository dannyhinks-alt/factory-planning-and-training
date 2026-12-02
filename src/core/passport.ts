/**
 * Factory Passport — DECDIC gate lifecycle, facilitator unlock codes,
 * gate locks, post-freeze change penalties and the decision log.
 *
 * All functions return a new passport; inputs are never mutated.
 */
import { DEFAULT_LEVERS, SCENARIOS } from './data';
import { analyseLayout, clamp, validateBuffers, validatePfmeaSelections } from './engine';
import {
  AUTOMATION_TIERS,
  FOOTPRINT_TIERS,
  GATE_IDS,
  GATE_LOCK_IDS,
  GATE_SHORT_KEYS,
  GATE_VERDICTS,
  LEVER_LIMITS,
  MACHINE_PROVENANCES,
  PASSPORT_SCHEMA_VERSION,
  POST_FREEZE_PENALTY_LIMITS,
  PQ_CLASSES,
  PRODUCT_FAMILY_IDS,
  PULL_MODES,
  SCENARIO_IDS,
  SHIFT_PATTERNS,
  STATION_IDS,
  TRACEABILITY_LEVELS,
  type DecisionActor,
  type DecisionKind,
  type FactoryPassport,
  type FootprintTier,
  type GateDecisions,
  type GateId,
  type GateLockId,
  type GateRecord,
  type GateShortKey,
  type GateVerdict,
  type PlantLevers,
  type ScenarioId,
} from './schema';

export class GateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GateError';
  }
}

/** Facilitator console PIN (optional lock on the console UI). */
export const FACILITATOR_PIN = '4321';
export const DEFAULT_UNLOCK_SALT = 'FPT-v4';

export const GATE_LOCK_BY_GATE: Partial<Record<GateId, GateLockId>> = {
  G2_Evaluate: 'G2_MachineAndFootprintLock',
  G3_Concept: 'G3_ConceptFreeze',
  G4_Detail: 'G4_DetailLock',
};

export function gateShortKey(gate: GateId): GateShortKey {
  return gate.slice(0, 2) as GateShortKey;
}

export function gateFromShortKey(key: GateShortKey): GateId {
  const g = GATE_IDS.find((id) => id.startsWith(`${key}_`));
  if (!g) throw new GateError(`Unknown gate key ${key}.`);
  return g;
}

export function gateIndex(gate: GateId): number {
  return GATE_IDS.indexOf(gate);
}

const nowIso = (): string => new Date().toISOString();

/* ------------------------------------------------------------------ */
/* Unlock codes                                                         */
/* ------------------------------------------------------------------ */

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const VERDICT_STRIDE = 3331;

/**
 * Deterministic 4-digit unlock code for a group, gate and verdict. The three
 * verdict codes for the same group and gate are always distinct.
 */
export function generateUnlockCode(
  groupId: number,
  gate: GateId,
  verdict: GateVerdict,
  salt: string = DEFAULT_UNLOCK_SALT,
): string {
  const base = fnv1a(`${salt}|G${groupId}|${gate}`) % 10000;
  const v = GATE_VERDICTS.indexOf(verdict);
  return String((base + v * VERDICT_STRIDE) % 10000).padStart(4, '0');
}

export function isUnlockCodeFormat(code: string): boolean {
  return /^\d{4}$/.test(code);
}

/** Decode a 4-digit code back to its verdict, or `null` if it is not valid for this group and gate. */
export function decodeUnlockCode(
  code: string,
  groupId: number,
  gate: GateId,
  salt: string = DEFAULT_UNLOCK_SALT,
): GateVerdict | null {
  if (!isUnlockCodeFormat(code)) return null;
  for (const v of GATE_VERDICTS) if (generateUnlockCode(groupId, gate, v, salt) === code) return v;
  return null;
}

/* ------------------------------------------------------------------ */
/* Creation                                                             */
/* ------------------------------------------------------------------ */

export function createPassport(args: {
  groupId: number;
  groupName?: string;
  scenario: ScenarioId;
  atIso?: string;
}): FactoryPassport {
  if (!Number.isInteger(args.groupId) || args.groupId < 1 || args.groupId > 4) {
    throw new GateError('Group id must be 1–4.');
  }
  if (!SCENARIO_IDS.includes(args.scenario)) throw new GateError(`Unknown scenario ${String(args.scenario)}.`);
  const gates = {} as Record<GateId, GateRecord>;
  for (const g of GATE_IDS) {
    gates[g] = { gate: g, status: g === 'G1_Define' ? 'Open' : 'Locked', submissions: 0, verdict: null, conditions: [] };
  }
  const gateLocks = {} as FactoryPassport['gateLocks'];
  for (const l of GATE_LOCK_IDS) gateLocks[l] = { locked: false, lockedAtSeq: null };
  return {
    schema: PASSPORT_SCHEMA_VERSION,
    groupId: args.groupId,
    groupName: args.groupName ?? `Group ${args.groupId}`,
    scenario: args.scenario,
    currentGate: 'G1_Define',
    complete: false,
    gates,
    gateLocks,
    decisions: {},
    facilitatorUnlockCode: null,
    decisionLog: [
      {
        seq: 1,
        atIso: args.atIso ?? nowIso(),
        gate: 'G1_Define',
        actor: 'System',
        kind: 'Create',
        field: null,
        from: null,
        to: args.scenario,
        penaltyGBP: 0,
        penaltyWeeks: 0,
        message: `Passport created for ${args.groupName ?? `Group ${args.groupId}`} (Scenario ${args.scenario}).`,
      },
    ],
    penalties: { costGBP: 0, weeks: 0, changeCount: 0 },
  };
}

function log(
  p: FactoryPassport,
  entry: {
    gate: GateId;
    actor: DecisionActor;
    kind: DecisionKind;
    message: string;
    field?: string | null;
    from?: unknown;
    to?: unknown;
    penaltyGBP?: number;
    penaltyWeeks?: number;
    atIso?: string;
  },
): void {
  p.decisionLog.push({
    seq: p.decisionLog.length + 1,
    atIso: entry.atIso ?? nowIso(),
    gate: entry.gate,
    actor: entry.actor,
    kind: entry.kind,
    field: entry.field ?? null,
    from: entry.from ?? null,
    to: entry.to ?? null,
    penaltyGBP: entry.penaltyGBP ?? 0,
    penaltyWeeks: entry.penaltyWeeks ?? 0,
    message: entry.message,
  });
}

/* ------------------------------------------------------------------ */
/* Gate validation                                                      */
/* ------------------------------------------------------------------ */

function inRange(errors: string[], label: string, v: unknown, min: number, max: number, integer: boolean): void {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    errors.push(`${label} must be between ${min} and ${max}.`);
  } else if (integer && !Number.isInteger(v)) errors.push(`${label} must be a whole number.`);
}

function oneOf<T extends string>(errors: string[], label: string, v: unknown, allowed: readonly T[]): void {
  if (!allowed.includes(v as T)) errors.push(`${label} must be one of ${allowed.join(', ')}.`);
}

export interface ValidationContext {
  scenario: ScenarioId;
  footprint: FootprintTier;
  traceability?: PlantLevers['traceability'];
}

export function validateGateDecisions<G extends GateId>(gate: G, d: GateDecisions[G], ctx: ValidationContext): string[] {
  const L = LEVER_LIMITS;
  const errors: string[] = [];
  switch (gate) {
    case 'G1_Define': {
      const g = d as GateDecisions['G1_Define'];
      if (!g.charterStatement || g.charterStatement.trim().length < 10) {
        errors.push('Charter statement must be at least 10 characters.');
      }
      oneOf(errors, 'Scenario', g.scenario, SCENARIO_IDS);
      for (const f of PRODUCT_FAMILY_IDS) oneOf(errors, `P&Q class for ${f}`, g.pqTypology?.[f], PQ_CLASSES);
      oneOf(errors, 'VSM bottleneck station', g.vsmBottleneck?.station, STATION_IDS);
      inRange(errors, 'VSM bottleneck utilisation %', g.vsmBottleneck?.utilisationPct, 0, 200, false);
      oneOf(errors, 'Shift pattern', g.shiftPattern, SHIFT_PATTERNS);
      inRange(errors, '5S %', g.fiveSPercent, L.fiveSPercent.min, L.fiveSPercent.max, false);
      inRange(errors, 'Transfer batch', g.transferBatch, L.transferBatch.min, L.transferBatch.max, true);
      oneOf(errors, 'Pull mode', g.pullMode, PULL_MODES);
      break;
    }
    case 'G2_Evaluate': {
      const g = d as GateDecisions['G2_Evaluate'];
      oneOf(errors, 'Machine provenance', g.provenance, MACHINE_PROVENANCES);
      oneOf(errors, 'Automation tier', g.automation, AUTOMATION_TIERS);
      inRange(errors, 'TPM %', g.tpmPercent, L.tpmPercent.min, L.tpmPercent.max, false);
      oneOf(errors, 'Footprint tier', g.footprint, FOOTPRINT_TIERS);
      if (!SCENARIOS[ctx.scenario].allowedFootprints.includes(g.footprint)) {
        errors.push(`Footprint ${g.footprint} is not permitted in Scenario ${ctx.scenario}.`);
      }
      break;
    }
    case 'G3_Concept': {
      const g = d as GateDecisions['G3_Concept'];
      errors.push(...analyseLayout(g.layout, ctx.footprint).errors);
      errors.push(...validateBuffers(g.buffers));
      oneOf(errors, 'Traceability', g.traceability, TRACEABILITY_LEVELS);
      if (g.traceability === 'MESSerialised' && !g.packages.MES) {
        errors.push('MES serialised traceability requires the MES package.');
      }
      errors.push(...validatePfmeaSelections(g.pfmeaControls, g.designConcessions, g.traceability));
      break;
    }
    case 'G4_Detail': {
      const g = d as GateDecisions['G4_Detail'];
      inRange(errors, 'Operators', g.operators, L.operators.min, L.operators.max, true);
      inRange(errors, 'PFD allowance %', g.pfdPercent, L.pfdPercent.min, L.pfdPercent.max, false);
      inRange(
        errors,
        'Cross-training %',
        g.crossTrainingPercent,
        L.crossTrainingPercent.min,
        L.crossTrainingPercent.max,
        false,
      );
      errors.push(...validateBuffers(g.finalBuffers, 'Final buffer'));
      break;
    }
    case 'G5_Implementation': {
      const g = d as GateDecisions['G5_Implementation'];
      inRange(
        errors,
        'Commissioning float (weeks)',
        g.commissioningFloatWeeks,
        L.commissioningFloatWeeks.min,
        L.commissioningFloatWeeks.max,
        true,
      );
      break;
    }
    case 'G6_Consolidate': {
      const g = d as GateDecisions['G6_Consolidate'];
      if (!g.standardWorkHandover) errors.push('Standard work handover must be completed before G6 sign-off.');
      break;
    }
  }
  return errors;
}

function contextFor(p: FactoryPassport, override?: Partial<GateDecisions>): ValidationContext {
  const d = { ...p.decisions, ...override };
  return {
    scenario: d.G1_Define?.scenario ?? p.scenario,
    footprint: d.G2_Evaluate?.footprint ?? DEFAULT_LEVERS.footprint,
    traceability: d.G3_Concept?.traceability,
  };
}

/* ------------------------------------------------------------------ */
/* Submission and verdicts                                              */
/* ------------------------------------------------------------------ */

export function canSubmit(p: FactoryPassport, gate: GateId): boolean {
  const s = p.gates[gate].status;
  return !p.complete && p.currentGate === gate && (s === 'Open' || s === 'Recycle');
}

/** Group submits its decisions for the current gate. */
export function submitGate<G extends GateId>(
  passport: FactoryPassport,
  gate: G,
  decisions: GateDecisions[G],
  opts: { atIso?: string } = {},
): FactoryPassport {
  if (!canSubmit(passport, gate)) {
    throw new GateError(
      `${gate} cannot be submitted (current gate ${passport.currentGate}, status ${passport.gates[gate].status}).`,
    );
  }
  const errors = validateGateDecisions(gate, decisions, contextFor(passport, { [gate]: decisions }));
  if (errors.length > 0) throw new GateError(`${gate} submission rejected: ${errors.join(' ')}`);
  const p = structuredClone(passport);
  (p.decisions as Record<GateId, unknown>)[gate] = structuredClone(decisions);
  if (gate === 'G1_Define') p.scenario = (decisions as GateDecisions['G1_Define']).scenario;
  const rec = p.gates[gate];
  rec.status = 'Submitted';
  rec.submissions += 1;
  log(p, {
    gate,
    actor: 'Group',
    kind: 'Submit',
    message: `${gate} submitted (attempt ${rec.submissions}).`,
    atIso: opts.atIso,
  });
  return p;
}

/**
 * Facilitator verdict, carried by a 4-digit unlock code. Pass and Conditional
 * apply the gate lock (G2/G3/G4) and open the next gate; Recycle reopens the
 * same gate for resubmission.
 */
export function applyGateVerdict(
  passport: FactoryPassport,
  gate: GateId,
  code: string,
  opts: { conditions?: string[]; atIso?: string; salt?: string } = {},
): FactoryPassport {
  if (passport.gates[gate].status !== 'Submitted') {
    throw new GateError(`${gate} has not been submitted for review.`);
  }
  const verdict = decodeUnlockCode(code, passport.groupId, gate, opts.salt);
  if (!verdict) throw new GateError(`Unlock code ${code} is not valid for Group ${passport.groupId} at ${gate}.`);
  const p = structuredClone(passport);
  const rec = p.gates[gate];
  rec.verdict = verdict;
  p.facilitatorUnlockCode = { gate, verdict, code };
  log(p, { gate, actor: 'Facilitator', kind: 'Verdict', to: verdict, message: `${gate} verdict: ${verdict}.`, atIso: opts.atIso });

  if (verdict === 'Recycle') {
    rec.status = 'Recycle';
    return p;
  }
  rec.status = verdict === 'Pass' ? 'Passed' : 'Conditional';
  rec.conditions = verdict === 'Conditional' ? [...(opts.conditions ?? [])] : [];
  const lock = GATE_LOCK_BY_GATE[gate];
  if (lock && !p.gateLocks[lock].locked) {
    p.gateLocks[lock] = { locked: true, lockedAtSeq: p.decisionLog.length };
    log(p, { gate, actor: 'System', kind: 'Note', to: lock, message: `${lock} applied.`, atIso: opts.atIso });
  }
  const idx = gateIndex(gate);
  if (idx === GATE_IDS.length - 1) {
    p.complete = true;
  } else {
    const next = GATE_IDS[idx + 1] as GateId;
    p.currentGate = next;
    p.gates[next].status = 'Open';
  }
  return p;
}

/* ------------------------------------------------------------------ */
/* Change requests and post-freeze penalties                             */
/* ------------------------------------------------------------------ */

export interface ChangePenalty {
  costGBP: number;
  weeks: number;
  reason: string;
}

/**
 * Penalty for changing a decision that belongs to `fieldGate` given the
 * passport's current locks. Post-G3 (Concept Freeze) changes always fall in
 * the £15k–£45k / +1–2 week envelope.
 */
export function changePenalty(p: FactoryPassport, fieldGate: GateId): ChangePenalty {
  const freeze = p.gateLocks.G3_ConceptFreeze.locked;
  const detail = p.gateLocks.G4_DetailLock.locked;
  const g2Lock = p.gateLocks.G2_MachineAndFootprintLock.locked;
  let out: ChangePenalty = { costGBP: 0, weeks: 0, reason: 'No lock applies — change is free.' };
  if (!freeze) {
    if (fieldGate === 'G2_Evaluate' && g2Lock) {
      out = { costGBP: 8_000, weeks: 1, reason: 'Machine & footprint lock: RFQ re-issue before Concept Freeze.' };
    }
    return out;
  }
  switch (fieldGate) {
    case 'G1_Define':
      out = { costGBP: 15_000, weeks: 1, reason: 'Operating policy changed after Concept Freeze.' };
      break;
    case 'G2_Evaluate':
      out = { costGBP: 45_000, weeks: 2, reason: 'Machine / footprint re-specification after Concept Freeze.' };
      break;
    case 'G3_Concept':
      out = detail
        ? { costGBP: 35_000, weeks: 2, reason: 'Concept change after Detail Lock.' }
        : { costGBP: 25_000, weeks: 1, reason: 'Concept change after Concept Freeze.' };
      break;
    case 'G4_Detail':
      if (detail) out = { costGBP: 15_000, weeks: 1, reason: 'Detail change after Detail Lock.' };
      break;
    default:
      break;
  }
  if (out.costGBP > 0) {
    const L = POST_FREEZE_PENALTY_LIMITS;
    out.costGBP = clamp(out.costGBP, L.minGBP, L.maxGBP);
    out.weeks = clamp(out.weeks, L.minWeeks, L.maxWeeks);
  }
  return out;
}

function setPath(target: Record<string, unknown>, keys: string[], value: unknown): unknown {
  let obj: Record<string, unknown> = target;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] as string;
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

/**
 * Change an already-reviewed decision, e.g. `requestChange(p, 'G3.buffers.B2', 12)`.
 * The change is validated, logged, and any post-freeze penalty is added.
 */
export function requestChange(
  passport: FactoryPassport,
  field: `${GateShortKey}.${string}`,
  value: unknown,
  opts: { atIso?: string; reason?: string } = {},
): FactoryPassport {
  const [key, ...path] = field.split('.');
  if (!GATE_SHORT_KEYS.includes(key as GateShortKey) || path.length === 0) {
    throw new GateError(`Field ${field} must be of the form G<n>.<decision>.`);
  }
  const gate = gateFromShortKey(key as GateShortKey);
  const status = passport.gates[gate].status;
  if (status !== 'Passed' && status !== 'Conditional') {
    throw new GateError(`${gate} has not passed review — edit and submit it instead of raising a change.`);
  }
  const p = structuredClone(passport);
  const decisions = p.decisions[gate] as unknown as Record<string, unknown> | undefined;
  if (!decisions) throw new GateError(`${gate} has no recorded decisions.`);
  const from = setPath(decisions, path, value);
  const errors = validateGateDecisions(gate, decisions as unknown as GateDecisions[typeof gate], contextFor(p));
  // A footprint change must still accommodate the frozen layout.
  if (gate === 'G2_Evaluate' && p.decisions.G3_Concept) {
    errors.push(...validateGateDecisions('G3_Concept', p.decisions.G3_Concept, contextFor(p)));
  }
  if (errors.length > 0) throw new GateError(`Change to ${field} rejected: ${errors.join(' ')}`);
  if (gate === 'G1_Define') p.scenario = (decisions as unknown as GateDecisions['G1_Define']).scenario;

  const pen = changePenalty(p, gate);
  p.penalties.costGBP += pen.costGBP;
  p.penalties.weeks += pen.weeks;
  p.penalties.changeCount += 1;
  log(p, {
    gate: p.currentGate,
    actor: 'Group',
    kind: 'ChangeRequest',
    field,
    from,
    to: value,
    penaltyGBP: pen.costGBP,
    penaltyWeeks: pen.weeks,
    message: `${field} changed. ${pen.reason}${opts.reason ? ` Reason: ${opts.reason}` : ''}`,
    atIso: opts.atIso,
  });
  return p;
}

/* ------------------------------------------------------------------ */
/* Lever resolution                                                     */
/* ------------------------------------------------------------------ */

/** Merge the passport's gate decisions over the defaults into engine levers. */
export function resolveLevers(p: FactoryPassport): PlantLevers {
  const d = p.decisions;
  const L: PlantLevers = structuredClone({ ...DEFAULT_LEVERS, scenario: p.scenario });
  if (d.G1_Define) {
    L.scenario = d.G1_Define.scenario;
    L.shiftPattern = d.G1_Define.shiftPattern;
    L.fiveSPercent = d.G1_Define.fiveSPercent;
    L.transferBatch = d.G1_Define.transferBatch;
    L.pullMode = d.G1_Define.pullMode;
  }
  if (d.G2_Evaluate) {
    L.provenance = d.G2_Evaluate.provenance;
    L.automation = d.G2_Evaluate.automation;
    L.tpmPercent = d.G2_Evaluate.tpmPercent;
    L.footprint = d.G2_Evaluate.footprint;
  }
  if (d.G3_Concept) {
    L.layout = structuredClone(d.G3_Concept.layout);
    L.buffers = { ...d.G3_Concept.buffers };
    L.pfmeaControls = [...d.G3_Concept.pfmeaControls];
    L.packages = { ...d.G3_Concept.packages };
    L.traceability = d.G3_Concept.traceability;
    L.designConcessions = [...d.G3_Concept.designConcessions];
  }
  if (d.G4_Detail) {
    L.operators = d.G4_Detail.operators;
    L.pfdPercent = d.G4_Detail.pfdPercent;
    L.buffers = { ...d.G4_Detail.finalBuffers };
    L.crossTrainingPercent = d.G4_Detail.crossTrainingPercent;
    L.ergonomicAssists = d.G4_Detail.ergonomicAssists;
    L.localFixtures = d.G4_Detail.localFixtures;
  }
  if (d.G5_Implementation) L.commissioningFloatWeeks = d.G5_Implementation.commissioningFloatWeeks;
  L.penalties = { ...p.penalties };
  return L;
}

/** Build a full set of gate decisions from levers (UI defaults, tests, facilitator replay). */
export function decisionsFromLevers(
  levers: PlantLevers,
  g1Extras: Partial<Pick<GateDecisions['G1_Define'], 'charterStatement' | 'pqTypology' | 'vsmBottleneck'>> = {},
): GateDecisions {
  const pq = { F1: 'Runner', F2: 'Repeater', F3: 'Repeater', F4: 'Stranger' } as const;
  return {
    G1_Define: {
      charterStatement:
        g1Extras.charterStatement ?? 'Deliver a safe, right-first-time multi-product actuator plant on time and on budget.',
      scenario: levers.scenario,
      pqTypology: g1Extras.pqTypology ?? { ...pq },
      vsmBottleneck: g1Extras.vsmBottleneck ?? { station: 'Cell2', utilisationPct: 96 },
      shiftPattern: levers.shiftPattern,
      fiveSPercent: levers.fiveSPercent,
      transferBatch: levers.transferBatch,
      pullMode: levers.pullMode,
    },
    G2_Evaluate: {
      provenance: levers.provenance,
      automation: levers.automation,
      tpmPercent: levers.tpmPercent,
      footprint: levers.footprint,
    },
    G3_Concept: {
      layout: structuredClone(levers.layout),
      buffers: { ...levers.buffers },
      pfmeaControls: [...levers.pfmeaControls],
      packages: { ...levers.packages },
      traceability: levers.traceability,
      designConcessions: [...levers.designConcessions],
    },
    G4_Detail: {
      operators: levers.operators,
      pfdPercent: levers.pfdPercent,
      finalBuffers: { ...levers.buffers },
      crossTrainingPercent: levers.crossTrainingPercent,
      ergonomicAssists: levers.ergonomicAssists,
      localFixtures: levers.localFixtures,
    },
    G5_Implementation: { commissioningFloatWeeks: levers.commissioningFloatWeeks, tecnomatixExport: false },
    G6_Consolidate: { standardWorkHandover: true, handoverNotes: 'Standard work, PFMEA and control plans handed to operations.' },
  };
}
