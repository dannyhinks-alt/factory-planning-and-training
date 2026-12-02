/**
 * Group gate files (Group{N}_G{gate}.json): parsing and routing into the
 * four isolated group slots.
 */
import { APP_VERSION, GATE_SHORT_KEYS, type FactoryPassport, type PlantLevers } from '../../src/core/index';

export interface GateFile {
  kind: 'fpt-gate-file';
  app: string;
  group: number;
  gate: string;
  exportedAt: string;
  passport: FactoryPassport;
  levers: PlantLevers;
}

export interface RoutedFile {
  group: number;
  gate: string;
  file: GateFile;
}

const NAME = /Group\s*([1-4])_G([1-6])\.json$/i;

/** Parse and route one dropped file. Throws a plain-English error when it is not a gate file. */
export function routeGateFile(name: string, text: string): RoutedFile {
  let data: GateFile;
  try {
    data = JSON.parse(text) as GateFile;
  } catch {
    throw new Error(`${name} is not valid JSON.`);
  }
  if (data?.kind !== 'fpt-gate-file' || !data.passport || !data.levers) throw new Error(`${name} is not a Factory Planning and Training gate file.`);
  const m = NAME.exec(name);
  const group = m ? Number(m[1]) : data.group;
  const gate = m ? `G${m[2]}` : data.gate;
  if (!(group >= 1 && group <= 4)) throw new Error(`${name}: group must be 1–4.`);
  if (!(GATE_SHORT_KEYS as readonly string[]).includes(gate)) throw new Error(`${name}: unknown gate ${gate}.`);
  if (data.group !== group) throw new Error(`${name} is named for Group ${group} but contains Group ${data.group}'s passport.`);
  if (data.app !== APP_VERSION) console.warn(`${name} was made with ${data.app}; this console is ${APP_VERSION}.`);
  return { group, gate, file: data };
}
