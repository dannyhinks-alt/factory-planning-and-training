/**
 * Seven random event cards. Each cohort draws a seeded deck; each group
 * meets two cards (one at G4 Detail, one at G5 Implementation). The
 * facilitator may trigger any card early. A card is "mitigated" when the
 * group's plant already holds the counter-measure; mitigated cards hit at a
 * quarter of their strength.
 */
import { minutesPerWorkingDay } from './calendar';
import { PRODUCT_FAMILIES } from './data';
import { UNIT_COSTS } from './levers';
import { createRng } from './rng';
import { SCENARIOS } from './scenarios';
import type { GateShortKey, PlantLevers, StationId } from './schema';

export const EVENT_CARD_IDS = [1, 2, 3, 4, 5, 6, 7] as const;
export type EventCardId = (typeof EVENT_CARD_IDS)[number];

/** How a card disturbs the Lite DES. Times are minutes; durations are weeks from the event start. */
export interface DesEventEffect {
  kind: 'outage' | 'slowdown' | 'demandSurge' | 'supplyHold' | 'quarantine';
  station?: StationId;
  /** Outage or hold length (minutes). */
  minutes?: number;
  /** Slowdown or demand multiplier. */
  factor?: number;
  durationWeeks: number;
}

export interface EventCard {
  id: EventCardId;
  title: string;
  description: string;
  counterMeasure: string;
  /** Unmitigated one-off cost (£). */
  costGBP: (levers: PlantLevers) => number;
  isMitigated: (levers: PlantLevers) => boolean;
  effects: (levers: PlantLevers) => DesEventEffect[];
}

/** Share of a card's impact still felt when the counter-measure is in place. */
export const MITIGATED_STRENGTH = 0.25;

/** One furnace charge scrapped: lost material plus value added up to heat treat (≈ 60 min at £1.10/min). */
function furnaceLoadScrapGBP(levers: PlantLevers): number {
  const material = (PRODUCT_FAMILIES.F1.materialCostGBP + PRODUCT_FAMILIES.F2.materialCostGBP) / 2;
  return SCENARIOS[levers.scenario].furnaceLoadUnits * (material + 60 * UNIT_COSTS.conversionRatePerMinGBP);
}

const has = (levers: PlantLevers, id: PlantLevers['pfmeaActions'][number]): boolean => levers.pfmeaActions.includes(id);

export const EVENT_CARDS: Record<EventCardId, EventCard> = {
  1: {
    id: 1,
    title: 'Operator absence',
    description: 'Two assembly operators are off sick for a week. Cell 3 runs one person short.',
    counterMeasure: 'Cross-training at 60% or more lets flexible operators cover the assembly cell.',
    costGBP: () => 6_000,
    isMitigated: (l) => l.crossTrainingPercent >= 60,
    effects: (l) => [{ kind: 'slowdown', station: 'Cell3', factor: l.operators / Math.max(1, l.operators - 1), durationWeeks: 1 }],
  },
  2: {
    id: 2,
    title: 'Tool breakage',
    description: 'A boring bar fails mid-cut on Cell 1 and damages the spindle nose. Six hours lost.',
    counterMeasure: 'Targeted TPM (tool-life monitoring) or TPM ≥ 10% with SMED-standard spare tooling.',
    costGBP: () => 12_000,
    isMitigated: (l) => has(l, 'TargetedTPM') || (l.tpmPercent >= 10 && l.packages.SMED),
    effects: () => [{ kind: 'outage', station: 'Cell1', minutes: 360, durationWeeks: 1 }],
  },
  3: {
    id: 3,
    title: 'Power outage — furnace load scrapped',
    description: 'A grid dip trips the furnace mid-cycle. The load is scrapped and the furnace re-proved for a shift.',
    counterMeasure: 'Furnace recipe interlock with controlled hold-and-resume saves the charge.',
    costGBP: furnaceLoadScrapGBP,
    isMitigated: (l) => has(l, 'FurnaceRecipeInterlock'),
    effects: (l) => [
      { kind: 'outage', station: 'ZoneC', minutes: 480, durationWeeks: 1 },
      { kind: 'outage', station: 'Cell1', minutes: SCENARIOS[l.scenario].furnaceLoadUnits * 23, durationWeeks: 1 },
    ],
  },
  4: {
    id: 4,
    title: 'Customer pull-in',
    description: 'The customer pulls two weeks of orders forward: demand runs 25% high for a fortnight.',
    counterMeasure: 'B4 finished-goods buffer of 8 or more with E-Kanban or CONWIP signals.',
    costGBP: () => 10_000,
    isMitigated: (l) => l.buffers.B4 >= 8 && (l.pullMode === 'EKanban' || l.pullMode === 'CONWIP'),
    effects: () => [{ kind: 'demandSurge', factor: 1.25, durationWeeks: 2 }],
  },
  5: {
    id: 5,
    title: 'Supplier quality reject',
    description: 'A goods-in lot of forgings fails certificate review. Two days to replace.',
    counterMeasure: 'B1 goods-in buffer of 10 or more units covers the replacement lead time.',
    costGBP: () => 8_000,
    isMitigated: (l) => l.buffers.B1 >= 10,
    effects: (l) => [{ kind: 'supplyHold', minutes: 2 * minutesPerWorkingDay(l), durationWeeks: 1 }],
  },
  6: {
    id: 6,
    title: 'Gauge out of calibration',
    description: 'The bore air-gauge is found out of calibration. A week of output is quarantined for re-inspection.',
    counterMeasure: 'SPC on the key characteristic or in-process probing catches the drift within a shift.',
    costGBP: () => 15_000,
    isMitigated: (l) => has(l, 'SPCOnKeyCharacteristic') || has(l, 'InProcessProbing'),
    effects: () => [{ kind: 'quarantine', minutes: 2 * 900, durationWeeks: 1 }],
  },
  7: {
    id: 7,
    title: 'Key person leaves',
    description: 'The senior Level-3 furnace operator resigns. Certified cover drops on every shift.',
    counterMeasure: 'Training to Level 3 or cross-training of 75% or more keeps certified cover.',
    costGBP: () => 20_000,
    isMitigated: (l) => has(l, 'TrainingToLevel3') || l.crossTrainingPercent >= 75,
    effects: () => [{ kind: 'slowdown', station: 'ZoneC', factor: 1.35, durationWeeks: 6 }],
  },
};

export interface EventOutcome {
  card: EventCardId;
  title: string;
  mitigated: boolean;
  costGBP: number;
  explanation: string;
}

/** Outcome of one card for the plant: mitigated cards cost a quarter. */
export function evaluateEventCard(levers: PlantLevers, card: EventCardId): EventOutcome {
  const def = EVENT_CARDS[card];
  const mitigated = def.isMitigated(levers);
  const cost = def.costGBP(levers) * (mitigated ? MITIGATED_STRENGTH : 1);
  const explanation = mitigated ? `Absorbed: ${def.counterMeasure}` : `Not mitigated — ${def.counterMeasure}`;
  return { card, title: def.title, mitigated, costGBP: cost, explanation };
}

/** DES disturbances for a card, scaled down when mitigated. */
export function eventDesEffects(levers: PlantLevers, card: EventCardId): DesEventEffect[] {
  const strength = EVENT_CARDS[card].isMitigated(levers) ? MITIGATED_STRENGTH : 1;
  return EVENT_CARDS[card].effects(levers).map((e) => ({
    ...e,
    minutes: e.minutes === undefined ? undefined : e.minutes * strength,
    factor: e.factor === undefined ? undefined : 1 + (e.factor - 1) * strength,
  }));
}

/** Event resilience (0–1): share of all seven cards the plant would absorb. */
export function eventResilience(levers: PlantLevers): number {
  return EVENT_CARD_IDS.filter((c) => EVENT_CARDS[c].isMitigated(levers)).length / EVENT_CARD_IDS.length;
}

export interface ScheduledEvent {
  card: EventCardId;
  gate: GateShortKey;
}

/**
 * Cohort event schedule. The deck is shuffled with the cohort seed
 * (Fisher–Yates), then group N draws cards 2N−1 and 2N (wrapping round):
 * the first lands at G4, the second at G5.
 */
export function cohortEventSchedule(cohortSeed: number, groups = 4): Record<number, ScheduledEvent[]> {
  const rng = createRng(cohortSeed);
  const deck: EventCardId[] = [...EVENT_CARD_IDS];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [deck[i], deck[j]] = [deck[j] as EventCardId, deck[i] as EventCardId];
  }
  const out: Record<number, ScheduledEvent[]> = {};
  for (let g = 1; g <= groups; g++) {
    out[g] = [
      { card: deck[(2 * g - 2) % deck.length] as EventCardId, gate: 'G4' },
      { card: deck[(2 * g - 1) % deck.length] as EventCardId, gate: 'G5' },
    ];
  }
  return out;
}

/** Cards a group should see at a gate: scheduled ones up to that gate plus any early triggers. */
export function eventsDueAtGate(schedule: ScheduledEvent[], gate: GateShortKey, earlyTriggers: readonly number[] = []): EventCardId[] {
  const order = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
  const due = schedule.filter((e) => order.indexOf(e.gate) <= order.indexOf(gate)).map((e) => e.card);
  const early = earlyTriggers.filter((c): c is EventCardId => (EVENT_CARD_IDS as readonly number[]).includes(c));
  return [...new Set([...due, ...early])].sort((a, b) => a - b);
}
