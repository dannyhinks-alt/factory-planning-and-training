/**
 * Lever validation: every slider range, footprint permission, MES
 * dependency, PFMEA selections and the G3 layout rules.
 */
import { FOOTPRINTS } from './data';
import { analyseLayout } from './layout';
import { validatePfmeaSelections } from './pfmea';
import { SCENARIOS } from './scenarios';
import { BUFFER_IDS, LEVER_LIMITS, type BufferSizes, type PlantLevers } from './schema';

/** Push a plain-English error if a value is outside its permitted range (or not whole). */
function checkRange(errors: string[], label: string, v: number, min: number, max: number, integer: boolean): void {
  if (!Number.isFinite(v) || v < min || v > max) errors.push(`${label} must be between ${min} and ${max} (got ${v}).`);
  else if (integer && !Number.isInteger(v)) errors.push(`${label} must be a whole number (got ${v}).`);
}

/** Buffers B1–B4 must each hold 0–25 whole units. */
export function validateBuffers(buffers: BufferSizes, label = 'Buffer'): string[] {
  const errors: string[] = [];
  for (const b of BUFFER_IDS) checkRange(errors, `${label} ${b}`, buffers[b], LEVER_LIMITS.buffer.min, LEVER_LIMITS.buffer.max, true);
  return errors;
}

/** Slider ranges for the numeric levers. */
function validateRanges(levers: PlantLevers): string[] {
  const L = LEVER_LIMITS;
  const errors: string[] = [];
  checkRange(errors, 'Transfer batch', levers.transferBatch, L.transferBatch.min, L.transferBatch.max, true);
  checkRange(errors, 'TPM', levers.tpmPercent, L.tpmPercent.min, L.tpmPercent.max, false);
  checkRange(errors, 'Cross-training', levers.crossTrainingPercent, L.crossTrainingPercent.min, L.crossTrainingPercent.max, false);
  checkRange(errors, 'PFD allowance', levers.pfdPercent, L.pfdPercent.min, L.pfdPercent.max, false);
  checkRange(errors, 'Commissioning float', levers.commissioningFloatWeeks, L.commissioningFloatWeeks.min, L.commissioningFloatWeeks.max, true);
  checkRange(errors, 'Operators', levers.operators, L.operators.min, L.operators.max, true);
  checkRange(errors, '5S', levers.fiveSPercent, L.fiveSPercent.min, L.fiveSPercent.max, false);
  return errors;
}

/** Full lever validation. Returns a list of plain-English errors (empty = valid). */
export function validateLevers(levers: PlantLevers): string[] {
  const errors = [...validateRanges(levers), ...validateBuffers(levers.buffers)];
  if (!SCENARIOS[levers.scenario].allowedFootprints.includes(levers.footprint)) {
    errors.push(`Footprint ${FOOTPRINTS[levers.footprint].label} is not permitted in Scenario ${levers.scenario}.`);
  }
  if (levers.traceability === 'MESSerialised' && !levers.packages.MES) errors.push('MES serialised traceability requires the MES package.');
  errors.push(...validatePfmeaSelections(levers.pfmeaActions, levers.designConcessions, levers.traceability));
  errors.push(...analyseLayout(levers.layout, levers.footprint).errors);
  return errors;
}
