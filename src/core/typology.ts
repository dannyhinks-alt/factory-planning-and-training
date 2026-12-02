/**
 * G1 diagnostics: P&Q (product–quantity) typology and the current-state
 * value stream map bottleneck study on the legacy plant.
 */
import { buildPlantModel } from './plant';
import { CURRENT_STATE_LEVERS, scenarioDemand, totalDemand } from './scenarios';
import { PRODUCT_FAMILY_IDS, STATION_IDS, type PQClass, type ProductFamilyId, type ScenarioId, type StationId } from './schema';
import { round } from './util';

/** Runner ≥ 33% of weekly volume, Repeater ≥ 20%, otherwise Stranger. */
export function classifyPQ(demand: Record<ProductFamilyId, number>): Record<ProductFamilyId, PQClass> {
  const total = totalDemand(demand);
  const out = {} as Record<ProductFamilyId, PQClass>;
  for (const f of PRODUCT_FAMILY_IDS) {
    const share = total > 0 ? demand[f] / total : 0;
    out[f] = share >= 0.33 ? 'Runner' : share >= 0.2 ? 'Repeater' : 'Stranger';
  }
  return out;
}

export interface VsmResult {
  utilisationPct: Record<StationId, number>;
  bottleneck: StationId;
  bottleneckUtilisationPct: number;
}

/** Current-state value stream (legacy plant) used for the G1 bottleneck study. */
export function currentStateVSM(scenario: ScenarioId): VsmResult {
  const model = buildPlantModel(structuredClone({ ...CURRENT_STATE_LEVERS, scenario }));
  const utilisationPct = {} as Record<StationId, number>;
  for (const s of STATION_IDS) utilisationPct[s] = round(model.stations[s].utilisation * 100, 1);
  return { utilisationPct, bottleneck: model.bottleneck, bottleneckUtilisationPct: utilisationPct[model.bottleneck] };
}

export interface G1Assessment {
  typologyCorrect: number;
  typologyExpected: Record<ProductFamilyId, PQClass>;
  bottleneckStationCorrect: boolean;
  bottleneckUtilisationWithin3Pts: boolean;
  vsm: VsmResult;
}

/** Mark the group's G1 typology and bottleneck answers against the model. */
export function assessG1(
  scenario: ScenarioId,
  answer: { pqTypology: Record<ProductFamilyId, PQClass>; vsmBottleneck: { station: StationId; utilisationPct: number } },
): G1Assessment {
  const expected = classifyPQ(scenarioDemand(scenario));
  const vsm = currentStateVSM(scenario);
  return {
    typologyCorrect: PRODUCT_FAMILY_IDS.filter((f) => answer.pqTypology[f] === expected[f]).length,
    typologyExpected: expected,
    bottleneckStationCorrect: answer.vsmBottleneck.station === vsm.bottleneck,
    bottleneckUtilisationWithin3Pts: Math.abs(answer.vsmBottleneck.utilisationPct - vsm.bottleneckUtilisationPct) <= 3,
    vsm,
  };
}
