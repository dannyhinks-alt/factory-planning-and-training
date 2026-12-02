/**
 * Two-way sync between the main factory model and the lean workbench:
 * BroadcastChannel('fpt-factory-sync') when both pages share an origin,
 * plus a one-click JSON token fallback (copy / paste) for file:// browsers
 * that isolate pages.
 */
import type { PlantLevers } from '../../src/core/index';

export const SYNC_CHANNEL = 'fpt-factory-sync';

export type SyncMessage =
  | { type: 'state'; group: number; levers: PlantLevers; gate: string; sentAt: number }
  | { type: 'proposal'; group: number; patch: Partial<PlantLevers>; note: string; sentAt: number }
  | { type: 'hello'; from: 'main' | 'workbench'; sentAt: number };

/** Open the channel; returns a sender and a close function (no-op if unsupported). */
export function openSync(onMessage: (m: SyncMessage) => void): { send: (m: SyncMessage) => void; close: () => void; available: boolean } {
  if (typeof BroadcastChannel === 'undefined') return { send: () => undefined, close: () => undefined, available: false };
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL);
    ch.onmessage = (e: MessageEvent<SyncMessage>) => onMessage(e.data);
    return { send: (m) => ch.postMessage(m), close: () => ch.close(), available: true };
  } catch {
    return { send: () => undefined, close: () => undefined, available: false };
  }
}

const TOKEN_PREFIX = 'FPT1:';

/** Encode a message as a copy-and-paste token (base64 JSON). */
export function encodeToken(m: SyncMessage): string {
  const json = JSON.stringify(m);
  return TOKEN_PREFIX + btoa(unescape(encodeURIComponent(json)));
}

/** Decode a pasted token; throws a plain-English error if it is not one. */
export function decodeToken(token: string): SyncMessage {
  const t = token.trim();
  if (!t.startsWith(TOKEN_PREFIX)) throw new Error('That is not a Factory Planning and Training token (it should start FPT1:).');
  const m = JSON.parse(decodeURIComponent(escape(atob(t.slice(TOKEN_PREFIX.length))))) as SyncMessage;
  if (!m || typeof m !== 'object' || !('type' in m)) throw new Error('The token is damaged.');
  return m;
}

/** Copy text to the clipboard; falls back to a prompt the user can copy from. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt('Copy this token:', text);
    return false;
  }
}
