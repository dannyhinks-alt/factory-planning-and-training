/**
 * Station model — the multiplicative plant equations (Availability ×
 * Performance × Quality) for Cell 1, the heat-treat monument, Cell 2,
 * Cell 3 and Cell 4, including rework loops, scrap re-make, stranger
 * changeovers and Cell 2 starvation.
 */
import { weekMinutes } from './calendar';
import { PRODUCT_FAMILIES, STATION_SETUP_MIN, ASSEMBLY_REFERENCE_MIN } from './data';
import { ASSEMBLY, AUTOMATION, HEAT_TREAT_MONUMENT, PROVENANCES, REWORK_LOOP_FACTOR, SMED_SETUP_FACTOR } from './levers';
import { actionCycleFactor } from './pfmea';
import { computeQuality, reworkRateAt, type QualityResult } from './quality';
import { strangerCampaign, type StrangerCampaign } from './queueing';
import { SCENARIOS, scenarioDemand, totalDemand } from './scenarios';
import { PRODUCT_FAMILY_IDS, STATION_IDS, type PlantLevers, type ProductFamilyId, type StationId } from './schema';
import { sum } from './util';
import { yamazumi, type YamazumiResult } from './yamazumi';

export interface StationModel {
  station: StationId;
  plannedAvailability: number;
  breakdownAvailability: number;
  availability: number;
  performance: number;
  mttrMin: number;
  /** Effective running time per unit for each family (minutes). */
  unitTimeMin: Record<ProductFamilyId, number>;
  setupMin: number;
  availableMinPerWeek: number;
  loadMinPerWeek: number;
  utilisation: number;
  oee: number;
}

export interface PlantModel {
  levers: PlantLevers;
  demand: Record<ProductFamilyId, number>;
  totalDemand: number;
  weekMin: number;
  stations: Record<StationId, StationModel>;
  quality: QualityResult;
  yamazumi: YamazumiResult;
  stranger: StrangerCampaign;
  bottleneck: StationId;
  maxUtilisation: number;
  plantOee: number;
}

interface StationBasis {
  planned: number;
  breakdown: number;
  performance: number;
  mttr: number;
  unitTime: Record<ProductFamilyId, number>;
}

/**
 * Machine availability: planned TPM time is lost (1 − TPM) but breakdowns fall
 * exponentially with TPM, giving an interior optimum. Targeted TPM cuts the
 * remaining breakdown loss by 40%.
 */
export function machineAvailability(levers: PlantLevers): { planned: number; breakdown: number } {
  const tpm = levers.tpmPercent / 100;
  const base = PROVENANCES[levers.provenance].baseAvailability * AUTOMATION[levers.automation].availabilityFactor;
  const targeted = levers.pfmeaActions.includes('TargetedTPM') ? 0.6 : 1;
  return { planned: 1 - tpm, breakdown: 1 - (1 - base) * Math.exp(-tpm / 0.05) * targeted };
}

/** Machine performance rate: 5S discipline and automation (capped at 99%). */
export function machinePerformance(levers: PlantLevers): number {
  return Math.min(0.99, (0.82 + 0.13 * (levers.fiveSPercent / 100)) * AUTOMATION[levers.automation].performanceFactor);
}

/** Per-family unit times map: base × factor, 0 where the family skips the station. */
function unitTimes(factor: (f: ProductFamilyId) => number): Record<ProductFamilyId, number> {
  const out = {} as Record<ProductFamilyId, number>;
  for (const f of PRODUCT_FAMILY_IDS) out[f] = factor(f);
  return out;
}

/** Heat-treat monument: fixed plant, unaffected by provenance or automation. */
function heatTreatBasis(levers: PlantLevers): StationBasis {
  const m = HEAT_TREAT_MONUMENT;
  const cycle = actionCycleFactor(levers.pfmeaActions, 'ZoneC');
  return {
    planned: m.plannedAvailability,
    breakdown: m.availability / m.plannedAvailability,
    performance: m.performance,
    mttr: m.mttrMin,
    unitTime: unitTimes((f) => (PRODUCT_FAMILIES[f].unitTimeMin.ZoneC * cycle) / m.performance),
  };
}

/** Cell 3 assembly: Yamazumi bottleneck operator time scaled by each family's work content. */
function assemblyBasis(levers: PlantLevers, yz: YamazumiResult): StationBasis {
  const absence = SCENARIOS[levers.scenario].absenteeism * (1 - 0.8 * (levers.crossTrainingPercent / 100));
  const cycle = actionCycleFactor(levers.pfmeaActions, 'Cell3');
  return {
    planned: ASSEMBLY.toolingAvailability,
    breakdown: 1 - absence,
    performance: 1,
    mttr: 30,
    unitTime: unitTimes((f) => yz.maxLoadMin * cycle * (PRODUCT_FAMILIES[f].assemblyWorkContentMin / ASSEMBLY_REFERENCE_MIN)),
  };
}

/** Machining cells: base time × provenance × automation × action impacts ÷ performance. */
function machineBasis(levers: PlantLevers, station: StationId): StationBasis {
  const prov = PROVENANCES[levers.provenance];
  const avail = machineAvailability(levers);
  const perf = machinePerformance(levers);
  const factor = prov.cycleFactor * AUTOMATION[levers.automation].cycleFactor * actionCycleFactor(levers.pfmeaActions, station);
  return {
    planned: avail.planned,
    breakdown: avail.breakdown,
    performance: perf,
    mttr: prov.mttrMin,
    unitTime: unitTimes((f) => (PRODUCT_FAMILIES[f].unitTimeMin[station] * factor) / perf),
  };
}

function stationBasis(levers: PlantLevers, station: StationId, yz: YamazumiResult): StationBasis {
  if (station === 'ZoneC') return heatTreatBasis(levers);
  if (station === 'Cell3') return assemblyBasis(levers, yz);
  return machineBasis(levers, station);
}

/** Routine set-up per transfer batch; SMED cuts it to 40% (not on the furnace). */
export function stationSetupMin(levers: PlantLevers, station: StationId): number {
  return STATION_SETUP_MIN[station] * (station !== 'ZoneC' && levers.packages.SMED ? SMED_SETUP_FACTOR : 1);
}

/**
 * Scrap re-make multiplier: a unit scrapped at station s must be re-made
 * through every station up to s, so upstream load grows by the downstream scrap rate.
 */
function scrapRemakeFactor(quality: QualityResult, station: StationId): number {
  const idx = STATION_IDS.indexOf(station);
  return 1 + sum(STATION_IDS.slice(idx).map((s) => quality.routing[s].scrapRate));
}

/**
 * Weekly load: run time + set-ups per transfer batch, plus the rework loop
 * (60% of the original op time) and scrap re-make.
 */
function stationLoadMin(levers: PlantLevers, station: StationId, basis: StationBasis, quality: QualityResult, demand: Record<ProductFamilyId, number>): number {
  const setup = stationSetupMin(levers, station);
  const rework = 1 + reworkRateAt(quality, station) * REWORK_LOOP_FACTOR;
  let load = 0;
  for (const f of PRODUCT_FAMILY_IDS) {
    if (basis.unitTime[f] <= 0) continue;
    load += demand[f] * basis.unitTime[f] * rework + (demand[f] / levers.transferBatch) * setup;
  }
  return load * scrapRemakeFactor(quality, station);
}

/** Assemble a StationModel from its basis and weekly load. */
function toStationModel(station: StationId, basis: StationBasis, load: number, weekMin: number, rft: number, setupMin: number): StationModel {
  const availability = basis.planned * basis.breakdown;
  const availableMinPerWeek = weekMin * availability;
  return {
    station,
    plannedAvailability: basis.planned,
    breakdownAvailability: basis.breakdown,
    availability,
    performance: basis.performance,
    mttrMin: basis.mttr,
    unitTimeMin: basis.unitTime,
    setupMin,
    availableMinPerWeek,
    loadMinPerWeek: load,
    utilisation: load / availableMinPerWeek,
    oee: availability * basis.performance * rft,
  };
}

/** Build the deterministic plant model for a demand multiplier and year. */
export function buildPlantModel(levers: PlantLevers, demandMultiplier = 1, yearForQuality = 1): PlantModel {
  const demand = scenarioDemand(levers.scenario, demandMultiplier);
  const weekMin = weekMinutes(levers);
  const quality = computeQuality(levers, yearForQuality);
  const yz = yamazumi(levers, demandMultiplier);
  const bases = Object.fromEntries(STATION_IDS.map((s) => [s, stationBasis(levers, s, yz)])) as Record<StationId, StationBasis>;
  const stranger = strangerCampaign(levers, bases.Cell2.unitTime.F1, demandMultiplier);
  const stations = {} as Record<StationId, StationModel>;
  for (const s of STATION_IDS) {
    let load = stationLoadMin(levers, s, bases[s], quality, demand);
    // Stranger changeovers load Cell 1; the flow gap they leave starves Cell 2.
    if (s === 'Cell1') load += stranger.extraCell1MinPerWeek;
    if (s === 'Cell2') load += stranger.starvationMinPerWeek;
    stations[s] = toStationModel(s, bases[s], load, weekMin, quality.rft, stationSetupMin(levers, s));
  }
  const bottleneck = STATION_IDS.reduce((a, b) => (stations[b].utilisation > stations[a].utilisation ? b : a));
  const machines: StationId[] = ['Cell1', 'Cell2', 'Cell4'];
  return {
    levers,
    demand,
    totalDemand: totalDemand(demand),
    weekMin,
    stations,
    quality,
    yamazumi: yz,
    stranger,
    bottleneck,
    maxUtilisation: stations[bottleneck].utilisation,
    plantOee: sum(machines.map((s) => stations[s].oee)) / machines.length,
  };
}
