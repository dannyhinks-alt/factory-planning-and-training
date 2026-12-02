/**
 * Append-only decision log on the Factory Passport.
 */
import type { DecisionActor, DecisionKind, FactoryPassport, GateId } from './schema';

export const nowIso = (): string => new Date().toISOString();

export interface LogInput {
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
}

/** Append an entry (mutates the passport copy it is given). */
export function appendLog(p: FactoryPassport, entry: LogInput): void {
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
