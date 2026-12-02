/**
 * Quality model: right-first-time (RFT), night-shift drift, fatigue from an
 * under-set PFD allowance, and the per-station defect routing used by the
 * plant, cost-of-quality and DES modules.
 */
import { ASSEMBLY, AUTOMATION, SHIFTS } from './levers';
import { defectRoutingByStation, evaluatePfmea, type PfmeaResult, type StationDefectRouting } from './pfmea';
import type { PlantLevers, StationId } from './schema';
import { clamp } from './util';

export interface QualityResult {
  rft: number;
  internalDefectRate: number;
  nightDrift: number;
  nightMitigation: number;
  fatigueLoss: number;
  escapePpm: number;
  pfmea: PfmeaResult;
  routing: Record<StationId, StationDefectRouting>;
}

/**
 * Rework-loop rate at a station: PFMEA rework routing, plus night-shift drift
 * and fatigue defects, which are found and reworked at Cell 3 assembly.
 */
export function reworkRateAt(quality: QualityResult, station: StationId): number {
  return quality.routing[station].reworkRate + (station === 'Cell3' ? quality.nightDrift + quality.fatigueLoss : 0);
}

/** True fatigue allowance operators need; ergonomic assists lower it. */
export function assemblyAllowanceNeed(levers: Pick<PlantLevers, 'ergonomicAssists'>): number {
  return levers.ergonomicAssists ? ASSEMBLY.truePfdNeedWithAssists : ASSEMBLY.truePfdNeed;
}

/** Night-shift mitigation: error-proofing, MES, automation, cross-training and 5S (capped at 90%). */
export function nightShiftMitigation(levers: PlantLevers): number {
  const ct = levers.crossTrainingPercent / 100;
  return clamp(
    (levers.packages.PokaYoke ? 0.35 : 0) +
      (levers.packages.MES ? 0.15 : 0) +
      AUTOMATION[levers.automation].nightMitigation +
      0.2 * ct +
      0.1 * (levers.fiveSPercent / 100),
    0,
    0.9,
  );
}

/** Night drift = night share × 6% × (1 − mitigation). */
export function nightShiftDrift(levers: PlantLevers): number {
  return SHIFTS[levers.shiftPattern].nightShare * 0.06 * (1 - nightShiftMitigation(levers));
}

/** Fatigue loss: 0.6% RFT per PFD point set below the true need. */
export function fatigueRftLoss(levers: PlantLevers): number {
  const shortfallPts = Math.max(0, assemblyAllowanceNeed(levers) - levers.pfdPercent / 100) * 100;
  return shortfallPts * ASSEMBLY.fatigueRftLossPerPoint;
}

/**
 * RFT = 0.995 − PFMEA defects − night drift − fatigue + automation bonus.
 * From Year 2 a learning curve removes 10–25% of defects a year (more with cross-training).
 */
export function computeQuality(levers: PlantLevers, year = 1): QualityResult {
  const pfmea = evaluatePfmea(levers);
  const nightDrift = nightShiftDrift(levers);
  const fatigueLoss = fatigueRftLoss(levers);
  const day1 = clamp(
    0.995 - pfmea.internalDefectRate - nightDrift - fatigueLoss + AUTOMATION[levers.automation].qualityBonus,
    0.5,
    0.999,
  );
  const learning = 0.1 + 0.15 * (levers.crossTrainingPercent / 100);
  const rft = 1 - (1 - day1) * Math.max(0.5, 1 - learning * (year - 1));
  return {
    rft,
    internalDefectRate: pfmea.internalDefectRate,
    nightDrift,
    nightMitigation: nightShiftMitigation(levers),
    fatigueLoss,
    escapePpm: pfmea.escapePpm,
    pfmea,
    routing: defectRoutingByStation(pfmea),
  };
}
