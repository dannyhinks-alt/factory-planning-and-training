/**
 * Whole-factory mirror of the Cell 1–4 drill-down: cell coordinates drive
 * plant spaghetti distance, floor area consumed versus the chosen bay and
 * the Years 1–3 expansion headroom.
 */
import { FOOTPRINTS } from './data';
import { analyseLayout, floorArea, type FloorAreaBreakdown } from './layout';
import { scenarioDemand, totalDemand } from './scenarios';
import { PRODUCT_FAMILY_IDS, type FootprintTier, type PlantLevers, type ProductFamilyId } from './schema';
import { throughLifeTrajectory } from './throughLife';

export interface FloorplanMirror {
  footprint: FootprintTier;
  floorplanLabel: string;
  area: FloorAreaBreakdown;
  floorUtilisationPct: number;
  headroomM2: number;
  headroomPct: number;
  spaghettiMPerUnit: number;
  materialHandlingMPerUnit: number;
  perFamilyM: Record<ProductFamilyId, number>;
  maxLegM: number;
  travelOk: boolean;
  clashes: string[];
  valid: boolean;
  growthHeadroom: { year: 1 | 2 | 3; headroomPct: number; fits: boolean }[];
}

/**
 * Demand-weighted spaghetti per unit; material handling counts each
 * inter-cell leg as a return trip per transfer batch plus walking inside cells.
 */
function travelPerUnit(levers: PlantLevers, layout: ReturnType<typeof analyseLayout>): { spaghetti: number; handling: number } {
  const demand = scenarioDemand(levers.scenario);
  const total = totalDemand(demand);
  let spaghetti = 0;
  let handling = 0;
  for (const f of PRODUCT_FAMILY_IDS) {
    const w = demand[f] / total;
    const inter = layout.perFamilyInterCellM[f];
    spaghetti += w * layout.perFamilyM[f];
    handling += w * ((2 * inter) / levers.transferBatch + (layout.perFamilyM[f] - inter));
  }
  return { spaghetti, handling };
}

/** Build the mirror for the current lever set. */
export function computeFloorplanMirror(levers: PlantLevers): FloorplanMirror {
  const layout = analyseLayout(levers.layout, levers.footprint);
  const area = floorArea(levers);
  const travel = travelPerUnit(levers, layout);
  const tl = throughLifeTrajectory(levers);
  return {
    footprint: levers.footprint,
    floorplanLabel: FOOTPRINTS[levers.footprint].label,
    area,
    floorUtilisationPct: (area.consumedM2 / area.bayAreaM2) * 100,
    headroomM2: area.usableAreaM2 - area.consumedM2,
    headroomPct: ((area.usableAreaM2 - area.consumedM2) / area.bayAreaM2) * 100,
    spaghettiMPerUnit: travel.spaghetti,
    materialHandlingMPerUnit: travel.handling,
    perFamilyM: layout.perFamilyM,
    maxLegM: layout.maxLegM,
    travelOk: layout.travelOk,
    clashes: layout.clashes,
    valid: layout.valid,
    growthHeadroom: tl.years.map((y) => ({ year: y.year, headroomPct: y.headroomPct, fits: y.fits })),
  };
}
