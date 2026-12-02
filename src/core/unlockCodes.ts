/**
 * Facilitator 4-digit codes: gate ruling codes (Pass / Conditional /
 * Recycle) and event-card codes. Codes are a salted FNV-1a hash, so the
 * facilitator console and the group app agree without any network.
 */
import { GATE_VERDICTS, type GateId, type GateVerdict } from './schema';

/** Facilitator console PIN (optional lock on the console UI). */
export const FACILITATOR_PIN = '4321';
export const DEFAULT_UNLOCK_SALT = 'FPT-v1';

/** FNV-1a 32-bit hash of a string. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Spacing between the three verdict codes for one group and gate (keeps them distinct). */
const VERDICT_STRIDE = 3331;

/** Deterministic 4-digit ruling code for a group, gate and verdict. */
export function generateUnlockCode(groupId: number, gate: GateId, verdict: GateVerdict, salt: string = DEFAULT_UNLOCK_SALT): string {
  const base = fnv1a(`${salt}|G${groupId}|${gate}`) % 10000;
  const v = GATE_VERDICTS.indexOf(verdict);
  return String((base + v * VERDICT_STRIDE) % 10000).padStart(4, '0');
}

export function isUnlockCodeFormat(code: string): boolean {
  return /^\d{4}$/.test(code);
}

/** Decode a 4-digit code back to its verdict, or null if it is not valid for this group and gate. */
export function decodeUnlockCode(code: string, groupId: number, gate: GateId, salt: string = DEFAULT_UNLOCK_SALT): GateVerdict | null {
  if (!isUnlockCodeFormat(code)) return null;
  for (const v of GATE_VERDICTS) if (generateUnlockCode(groupId, gate, v, salt) === code) return v;
  return null;
}

/** 4-digit code that plays event card N into a group's plant. */
export function generateEventCode(groupId: number, card: number, salt: string = DEFAULT_UNLOCK_SALT): string {
  return String(fnv1a(`${salt}|EVENT|G${groupId}|${card}`) % 10000).padStart(4, '0');
}

/** Decode an event code back to its card (1–7), or null. */
export function decodeEventCode(code: string, groupId: number, salt: string = DEFAULT_UNLOCK_SALT): number | null {
  if (!isUnlockCodeFormat(code)) return null;
  for (let card = 1; card <= 7; card++) if (generateEventCode(groupId, card, salt) === code) return card;
  return null;
}
