/**
 * Working-time calendar: minutes per week and per working day for the
 * chosen shift pattern, takt time, and the effective pull mode.
 */
import { SHIFTS } from './levers';
import { scenarioDemand, totalDemand } from './scenarios';
import type { PlantLevers, PullMode } from './schema';

/** Open production minutes per week for the shift pattern. */
export function weekMinutes(levers: Pick<PlantLevers, 'shiftPattern'>): number {
  return SHIFTS[levers.shiftPattern].hoursPerWeek * 60;
}

/** Production minutes in one working day. */
export function minutesPerWorkingDay(levers: Pick<PlantLevers, 'shiftPattern'>): number {
  const s = SHIFTS[levers.shiftPattern];
  return (s.hoursPerWeek * 60) / s.workDaysPerWeek;
}

/** Takt time = available minutes ÷ customer demand (minutes per unit). */
export function taktTimeMin(levers: Pick<PlantLevers, 'shiftPattern' | 'scenario'>, demandMultiplier = 1): number {
  return weekMinutes(levers) / totalDemand(scenarioDemand(levers.scenario, demandMultiplier));
}

/** E-Kanban without electronic scanning falls back to two-bin behaviour. */
export function effectivePullMode(levers: Pick<PlantLevers, 'pullMode' | 'traceability'>): PullMode {
  if (levers.pullMode === 'EKanban' && levers.traceability === 'PaperTraveller') return 'TwoBinKanban';
  return levers.pullMode;
}
