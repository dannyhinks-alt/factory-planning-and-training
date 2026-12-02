/**
 * People: the 0–3 skills matrix (0 = untrained, 1 = under instruction,
 * 2 = competent, 3 = can train others / certified) derived from heads per
 * shift, cross-training and Level-3 furnace training.
 */
import { headsPerShift } from './costing';
import { STATION_LABELS } from './data';
import { certifiedFurnaceCover } from './queueing';
import { STATION_IDS, type PlantLevers, type StationId } from './schema';

export type SkillLevel = 0 | 1 | 2 | 3;

export interface SkillsRow {
  operator: string;
  homeStation: StationId;
  levels: Record<StationId, SkillLevel>;
}

export interface SkillsMatrix {
  rows: SkillsRow[];
  /** People at level 2 or above for each station. */
  competentCover: Record<StationId, number>;
  /** Stations with fewer than two competent people (single-point-of-failure). */
  singlePoints: StationId[];
  flexibilityPct: number;
}

/** Home stations in proportion to heads: machining, furnace, grind, assembly, test. */
function homeStations(levers: PlantLevers): StationId[] {
  const n = Math.round(headsPerShift(levers));
  return Array.from({ length: n }, (_, i) => STATION_IDS[i % STATION_IDS.length] as StationId);
}

/**
 * Level at a non-home station: cross-training share decides how many
 * operators reach Level 2 (operator i is cross-trained if i/n < CT%).
 * Furnace Level 3 needs certification, so it follows certified cover.
 */
function levelAt(levers: PlantLevers, i: number, n: number, home: StationId, s: StationId): SkillLevel {
  const ct = levers.crossTrainingPercent / 100;
  if (s === 'ZoneC') return home === 'ZoneC' || i / n < certifiedFurnaceCover(levers) - 0.4 ? 3 : (i / n < ct ? 1 : 0);
  if (s === home) return 3;
  if ((i + STATION_IDS.indexOf(s)) % n < ct * n) return 2;
  return (i + STATION_IDS.indexOf(s)) % n < (ct + 0.2) * n ? 1 : 0;
}

/** Build the skills matrix for one shift. */
export function skillsMatrix(levers: PlantLevers): SkillsMatrix {
  const homes = homeStations(levers);
  const rows: SkillsRow[] = homes.map((home, i) => ({
    operator: `Op ${i + 1} (${STATION_LABELS[home]})`,
    homeStation: home,
    levels: Object.fromEntries(STATION_IDS.map((s) => [s, levelAt(levers, i, homes.length, home, s)])) as Record<StationId, SkillLevel>,
  }));
  const competentCover = Object.fromEntries(STATION_IDS.map((s) => [s, rows.filter((r) => r.levels[s] >= 2).length])) as Record<StationId, number>;
  const cells = rows.length * STATION_IDS.length;
  const flexible = rows.reduce((a, r) => a + STATION_IDS.filter((s) => r.levels[s] >= 2).length, 0);
  return { rows, competentCover, singlePoints: STATION_IDS.filter((s) => competentCover[s] < 2), flexibilityPct: (flexible / cells) * 100 };
}
