/**
 * File exports: G2 MachineRFQSpec.json, the G5 Siemens Tecnomatix Plant
 * Simulation JSON, Process Routes (.json / .csv) and the G6 cohort CSV.
 */
import { cellCapexGBP, machineCapexGBP } from './costing';
import { CELL_STATION, CELL_ZONE, FOOTPRINTS, HEAT_TREAT_MONUMENT_RECT, PRODUCT_FAMILIES, ZONES } from './data';
import { AUTOMATION, PROVENANCES } from './levers';
import { buildPlantModel, type StationModel } from './plant';
import { machineLeadWeeks } from './schedule';
import { BUFFER_IDS, CELL_IDS, PRODUCT_FAMILY_IDS, STATION_IDS, ZONE_IDS, type CellId, type PlantLevers, type Point, type ProductFamilyId, type ScenarioId, type StationId, type ZoneId } from './schema';
import { round } from './util';

export interface MachineRFQSpec {
  schema: 'MachineRFQSpec/v1';
  scenario: ScenarioId;
  provenance: string;
  automation: string;
  tpmPercent: number;
  footprint: string;
  machineLeadWeeks: number;
  totalMachineCapexGBP: number;
  cells: { cell: CellId; zone: ZoneId; process: string; capexGBP: number; requiredAvailabilityPct: number; cycleTimeMinByFamily: Record<ProductFamilyId, number>; setupMin: number }[];
}

/** Per-family times at a station, rounded. */
function familyTimes(st: StationModel, dp: number): Record<ProductFamilyId, number> {
  return Object.fromEntries(PRODUCT_FAMILY_IDS.map((f) => [f, round(st.unitTimeMin[f], dp)])) as Record<ProductFamilyId, number>;
}

/** G2 output: machine RFQ specification. */
export function buildMachineRFQSpec(levers: PlantLevers): MachineRFQSpec {
  const model = buildPlantModel(levers);
  return {
    schema: 'MachineRFQSpec/v1',
    scenario: levers.scenario,
    provenance: PROVENANCES[levers.provenance].label,
    automation: AUTOMATION[levers.automation].label,
    tpmPercent: levers.tpmPercent,
    footprint: FOOTPRINTS[levers.footprint].label,
    machineLeadWeeks: machineLeadWeeks(levers),
    totalMachineCapexGBP: round(machineCapexGBP(levers), 0),
    cells: CELL_IDS.map((c) => {
      const st = model.stations[CELL_STATION[c]];
      return {
        cell: c,
        zone: CELL_ZONE[c],
        process: ZONES[CELL_ZONE[c]].name,
        capexGBP: round(cellCapexGBP(levers, c), 0),
        requiredAvailabilityPct: round(st.availability * 100, 1),
        cycleTimeMinByFamily: familyTimes(st, 2),
        setupMin: round(st.setupMin, 1),
      };
    }),
  };
}

export interface TecnomatixExport {
  schema: 'TecnomatixPlantSim/v1';
  scenario: ScenarioId;
  shiftMinutesPerWeek: number;
  stations: { id: StationId; x: number; y: number; mtbfMin: number | null; mttrMin: number; setupMin: number; procTimeMin: Record<ProductFamilyId, number> }[];
  buffers: { id: string; capacityUnits: number }[];
  sources: { family: ProductFamilyId; unitsPerWeek: number; batchSize: number; route: ZoneId[] }[];
}

/** Station centre on the plant floor (the monument is fixed). */
function stationCentre(levers: PlantLevers, s: StationId): Point {
  const r = s === 'ZoneC' ? HEAT_TREAT_MONUMENT_RECT : levers.layout.cells[s as CellId];
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** MTBF from breakdown availability: MTTR × A / (1 − A). */
function mtbf(st: StationModel): number | null {
  return st.breakdownAvailability >= 0.9999 ? null : round((st.mttrMin * st.breakdownAvailability) / (1 - st.breakdownAvailability), 1);
}

/** G5 optional export for a Siemens Tecnomatix Plant Simulation model. */
export function buildTecnomatixExport(levers: PlantLevers): TecnomatixExport {
  const model = buildPlantModel(levers);
  return {
    schema: 'TecnomatixPlantSim/v1',
    scenario: levers.scenario,
    shiftMinutesPerWeek: model.weekMin,
    stations: STATION_IDS.map((s) => {
      const st = model.stations[s];
      return { id: s, ...stationCentre(levers, s), mtbfMin: mtbf(st), mttrMin: st.mttrMin, setupMin: round(st.setupMin, 2), procTimeMin: familyTimes(st, 3) };
    }),
    buffers: BUFFER_IDS.map((b) => ({ id: b, capacityUnits: levers.buffers[b] })),
    sources: PRODUCT_FAMILY_IDS.map((f) => ({ family: f, unitsPerWeek: model.demand[f], batchSize: levers.transferBatch, route: PRODUCT_FAMILIES[f].route })),
  };
}

export interface ProcessRoute {
  family: ProductFamilyId;
  name: string;
  route: ZoneId[];
  unitTimeMin: Record<StationId, number>;
}

/** Process routes for all four families (base unit times). */
export function processRoutes(): ProcessRoute[] {
  return PRODUCT_FAMILY_IDS.map((f) => ({ family: f, name: PRODUCT_FAMILIES[f].name, route: [...PRODUCT_FAMILIES[f].route], unitTimeMin: { ...PRODUCT_FAMILIES[f].unitTimeMin } }));
}

/** Routes as CSV: family, name, route (A>B>…), then one column per station. */
export function routesToCsv(routes: ProcessRoute[]): string {
  const header = ['family', 'name', 'route', ...STATION_IDS].join(',');
  const lines = routes.map((r) => [r.family, `"${r.name}"`, r.route.join('>'), ...STATION_IDS.map((s) => r.unitTimeMin[s])].join(','));
  return [header, ...lines].join('\n');
}

/** Split one CSV line, honouring double quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/** Parse routes from CSV text; throws a plain-English error on bad rows. */
export function routesFromCsv(text: string): ProcessRoute[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  return lines.slice(1).map((line, i) => {
    const c = splitCsvLine(line);
    const family = c[0] as ProductFamilyId;
    if (!PRODUCT_FAMILY_IDS.includes(family)) throw new Error(`Row ${i + 2}: unknown family "${c[0]}".`);
    const route = (c[2] ?? '').split('>').filter((z): z is ZoneId => (ZONE_IDS as readonly string[]).includes(z));
    const unitTimeMin = Object.fromEntries(STATION_IDS.map((s, j) => [s, Number(c[3 + j] ?? 0)])) as Record<StationId, number>;
    if (Object.values(unitTimeMin).some((v) => !Number.isFinite(v) || v < 0)) throw new Error(`Row ${i + 2}: unit times must be numbers ≥ 0.`);
    return { family, name: c[1] ?? family, route, unitTimeMin };
  });
}

export interface CohortRow {
  group: number;
  scenario: ScenarioId;
  delivery: number;
  day1Charter: number;
  throughLife: number;
  total: number;
  reference: number;
  outcome: string;
  costGBP: number;
  sopWeek: number;
  penaltiesGBP: number;
}

/** G6 cohort summary CSV. */
export function cohortCsv(rows: CohortRow[]): string {
  const header = 'Group,Scenario,Delivery (30%),Day-1 Charter (35%),Through-Life (35%),Total,Reference,Outcome,Project Cost GBP,SOP Week,Penalties GBP';
  const lines = rows.map((r) =>
    [r.group, r.scenario, round(r.delivery, 1), round(r.day1Charter, 1), round(r.throughLife, 1), round(r.total, 1), round(r.reference, 1), r.outcome, round(r.costGBP, 0), round(r.sopWeek, 1), round(r.penaltiesGBP, 0)].join(','),
  );
  return [header, ...lines].join('\n');
}
