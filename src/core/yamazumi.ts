/**
 * Yamazumi line balance for the Cell 3 clean-room assembly U-cell.
 */
import { taktTimeMin } from './calendar';
import { ASSEMBLY_ELEMENTS, ASSEMBLY_REFERENCE_MIN } from './data';
import { ASSEMBLY, AUTOMATION } from './levers';
import { assemblyAllowanceNeed } from './quality';
import { LEVER_LIMITS, type PlantLevers } from './schema';
import { clamp } from './util';

export interface YamazumiResult {
  operators: number;
  taktMin: number;
  operatorLoadsMin: number[];
  operatorElements: string[][];
  maxLoadMin: number;
  balanceEfficiency: number;
  meetsTakt: boolean;
}

/**
 * Standard-time factor: the larger of the PFD set and the true fatigue need,
 * less fixture, ergonomic-assist and automation savings.
 */
export function assemblyStandardTimeFactor(levers: PlantLevers): number {
  const allowance = 1 + Math.max(levers.pfdPercent / 100, assemblyAllowanceNeed(levers));
  return (
    allowance *
    (levers.localFixtures ? ASSEMBLY.localFixtureFactor : 1) *
    (levers.ergonomicAssists ? ASSEMBLY.ergonomicFactor : 1) *
    AUTOMATION[levers.automation].assemblyFactor
  );
}

/** Assign work elements in sequence so each operator gets close to an equal share. */
function assignElements(ops: number): { loads: number[]; elements: string[][] } {
  const target = ASSEMBLY_REFERENCE_MIN / ops;
  const loads = new Array<number>(ops).fill(0);
  const elements: string[][] = Array.from({ length: ops }, () => []);
  let cumulative = 0;
  for (const el of ASSEMBLY_ELEMENTS) {
    const op = Math.min(ops - 1, Math.floor((cumulative + el.minutes / 2) / target));
    loads[op] = (loads[op] ?? 0) + el.minutes;
    elements[op]?.push(el.id);
    cumulative += el.minutes;
  }
  return { loads, elements };
}

/**
 * Balance efficiency = total work ÷ (operators × heaviest load). Cross-trained
 * operators can share elements, recovering half the balance loss at 100%.
 */
export function yamazumi(levers: PlantLevers, demandMultiplier = 1): YamazumiResult {
  const ops = clamp(Math.round(levers.operators), LEVER_LIMITS.operators.min, LEVER_LIMITS.operators.max);
  const factor = assemblyStandardTimeFactor(levers);
  const { loads, elements } = assignElements(ops);
  const rawEfficiency = ASSEMBLY_REFERENCE_MIN / (ops * Math.max(...loads));
  const balanceEfficiency = rawEfficiency + (1 - rawEfficiency) * 0.5 * (levers.crossTrainingPercent / 100);
  const maxLoadMin = (ASSEMBLY_REFERENCE_MIN / (ops * balanceEfficiency)) * factor;
  const taktMin = taktTimeMin(levers, demandMultiplier);
  return {
    operators: ops,
    taktMin,
    operatorLoadsMin: loads.map((l) => l * factor),
    operatorElements: elements,
    maxLoadMin,
    balanceEfficiency,
    meetsTakt: maxLoadMin <= taktMin,
  };
}
