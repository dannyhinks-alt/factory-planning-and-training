import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { measure } from '../../../scripts/codeSize.mjs';
import {
  APP_VERSION,
  EVENT_CARDS,
  EVENT_CARD_IDS,
  PASSPORT_SCHEMA_VERSION,
  PFMEA_ACTIONS,
  PFMEA_ACTION_IDS,
  PFMEA_LIBRARY,
  activateEventCard,
  buildGantt,
  buildPlantModel,
  cohortEventSchedule,
  computeCost,
  computeCostOfQuality,
  computeFinalScore,
  createPassport,
  decisionsFromLevers,
  decodeEventCode,
  defaultLevers,
  evaluateEventCard,
  evaluatePfmea,
  evaluatePlant,
  eventResilience,
  eventsDueAtGate,
  fieldEscapeRisk,
  generateEventCode,
  generateUnlockCode,
  heatTreatQueue,
  investmentCase,
  processRoutes,
  referenceLevers,
  routesFromCsv,
  routesToCsv,
  runMonteCarlo,
  skillsMatrix,
  sqcdpStatus,
  coachingFeedback,
  strangerCampaign,
  submitGate,
  applyGateVerdict,
  valueAddedToDateGBP,
  type FactoryPassport,
  type PlantLevers,
  type ScenarioId,
} from '../index';

const levers = (s: ScenarioId, patch: Partial<PlantLevers> = {}): PlantLevers => ({ ...defaultLevers(s), ...patch });
const total = (l: PlantLevers): number => computeFinalScore(l, { compareToReference: false, scheduleRuns: 300 }).total;

describe('v1.0 re-stamp', () => {
  it('stamps the app and passport schema as v1', () => {
    expect(APP_VERSION).toBe('v1.0');
    expect(PASSPORT_SCHEMA_VERSION).toBe('FactoryPassportSchema/v1');
    expect(createPassport({ groupId: 1, scenario: 'A' }).schema).toBe('FactoryPassportSchema/v1');
  });
});

describe('Human-readable modularity', () => {
  const { files, functions } = measure(join(__dirname, '..'));

  it('keeps every core module at or under 350 lines', () => {
    expect(files.length).toBeGreaterThanOrEqual(9);
    for (const f of files) expect(f.lines, f.file).toBeLessThanOrEqual(350);
  });

  it('keeps every core function at or under 40 lines', () => {
    expect(functions.length).toBeGreaterThan(100);
    for (const f of functions) expect(f.lines, `${f.file} ${f.name}`).toBeLessThanOrEqual(40);
  });

  it('splits the core into the named single-purpose modules', () => {
    const names = files.map((f) => f.file.split(/[\\/]/).pop());
    for (const m of ['schema.ts', 'data.ts', 'scenarios.ts', 'pfmea.ts', 'queueing.ts', 'events.ts', 'des.ts', 'scoring.ts', 'passport.ts']) {
      expect(names).toContain(m);
    }
  });
});

describe('Scenario A / B / G calibration spread', () => {
  for (const s of ['A', 'B', 'G'] as const) {
    it(`Scenario ${s}: defaults score 58–68 (Below), the reference plan 88–95 (Match)`, () => {
      const def = computeFinalScore(defaultLevers(s), { scheduleRuns: 300 });
      const ref = computeFinalScore(referenceLevers(s), { scheduleRuns: 300 });
      expect(def.total).toBeGreaterThanOrEqual(58);
      expect(def.total).toBeLessThanOrEqual(68);
      expect(def.outcome).toBe('Below');
      expect(ref.total).toBeGreaterThanOrEqual(88);
      expect(ref.total).toBeLessThanOrEqual(95);
      expect(ref.outcome).toBe('Match');
      expect(computeCost(referenceLevers(s)).varianceGBP).toBeGreaterThanOrEqual(0);
    });
  }

  it('A: stranger changeover starvation — dedicated fixtures end the campaign and lift the score', () => {
    const base = levers('A');
    const fixed = levers('A', { localFixtures: true });
    const m = buildPlantModel(base);
    expect(m.stranger.campaigning).toBe(true);
    expect(m.stranger.starvationMinPerWeek).toBeGreaterThan(100);
    expect(buildPlantModel(fixed).stranger.starvationMinPerWeek).toBeLessThan(m.stranger.starvationMinPerWeek);
    expect(evaluatePlant(fixed).otifPct).toBeGreaterThan(evaluatePlant(base).otifPct + 10);
    expect(total(fixed)).toBeGreaterThan(total(base) + 4);
  });

  it('B: NDT / traceability escapes — 100% NDT, a vision check and SPC cut escapes and failure cost', () => {
    const base = levers('B');
    const fixed = levers('B', { pfmeaActions: ['Full100PctNDT', 'VisionCheck', 'SPCOnKeyCharacteristic'] });
    const k0 = evaluatePlant(base);
    const k1 = evaluatePlant(fixed);
    expect(k1.escapePpm).toBeLessThan(k0.escapePpm * 0.5);
    expect(k1.costOfQuality.externalFailureGBP).toBeLessThan(k0.costOfQuality.externalFailureGBP);
    expect(k0.costOfQuality.externalFailureGBP).toBeGreaterThan(evaluatePlant(levers('A')).costOfQuality.externalFailureGBP * 2);
    expect(total(fixed)).toBeGreaterThan(total(base) + 4);
  });

  it('G: heat-treat batch queuing — the recipe interlock and Level-3 training shorten the furnace queue', () => {
    const base = levers('G');
    const fixed = levers('G', { pfmeaActions: ['FurnaceRecipeInterlock', 'TrainingToLevel3'] });
    const q0 = heatTreatQueue(base);
    const q1 = heatTreatQueue(fixed);
    expect(q0.totalDays).toBeGreaterThan(1);
    expect(q1.fillWaitMin).toBeLessThan(q0.fillWaitMin);
    expect(q1.certifiedGapMin).toBeLessThan(q0.certifiedGapMin);
    expect(heatTreatQueue(levers('A')).totalDays).toBeLessThan(q0.totalDays);
    expect(total(fixed)).toBeGreaterThan(total(base) + 4);
  });
});

describe('PFMEA action library', () => {
  it('defines the eight actions with £ cost, lead time, cycle impact and O/D reductions', () => {
    expect(PFMEA_ACTION_IDS).toHaveLength(8);
    const names = PFMEA_ACTION_IDS.map((id) => PFMEA_ACTIONS[id].name);
    expect(names).toEqual(['Poka-yoke fixture', 'Furnace recipe interlock', 'Targeted TPM', 'Training to Level 3', 'In-process probing', 'Vision check', '100% NDT', 'SPC on key characteristic']);
    for (const id of PFMEA_ACTION_IDS) {
      const a = PFMEA_ACTIONS[id];
      expect(a.costGBP).toBeGreaterThan(0);
      expect(a.leadTimeWeeks).toBeGreaterThanOrEqual(0);
      expect(a.effects.length).toBeGreaterThan(0);
      for (const e of a.effects) expect(e.reduceO + e.reduceD).toBeGreaterThan(0);
      expect(Math.abs(a.cycleImpact.fraction)).toBeLessThan(0.2);
    }
  });

  it('actions never change Severity; their cost and lead time reach the budget and the Gantt', () => {
    const all = levers('A', { pfmeaActions: [...PFMEA_ACTION_IDS] });
    for (const row of evaluatePfmea(all).rows) {
      expect(row.severity).toBe(PFMEA_LIBRARY.find((f) => f.id === row.id)?.severity);
    }
    const expected = PFMEA_ACTION_IDS.reduce((s, id) => s + PFMEA_ACTIONS[id].costGBP, 0);
    expect(computeCost(all).pfmeaActionsGBP).toBe(expected);
    expect(buildGantt(levers('A', { pfmeaActions: ['Full100PctNDT'] })).preFloatWeek).toBeGreaterThan(buildGantt(levers('A', { pfmeaActions: ['SPCOnKeyCharacteristic'] })).preFloatWeek);
  });

  it('100% NDT lengthens the heat-treat / NDT cycle by 10%', () => {
    const plain = buildPlantModel(levers('A')).stations.ZoneC.unitTimeMin.F1;
    const ndt = buildPlantModel(levers('A', { pfmeaActions: ['Full100PctNDT'] })).stations.ZoneC.unitTimeMin.F1;
    expect(ndt / plain).toBeCloseTo(1.1, 5);
  });

  it('open High action-priority lines at G5 are field-escape risks and are logged', () => {
    const risk = fieldEscapeRisk(evaluatePfmea(levers('A')), 4000);
    expect(risk.triggered).toBe(true);
    expect(risk.escapesPerYear).toBeGreaterThan(0);
    let p: FactoryPassport = createPassport({ groupId: 2, scenario: 'A' });
    const d = decisionsFromLevers(levers('A'));
    for (const g of ['G1_Define', 'G2_Evaluate', 'G3_Concept', 'G4_Detail'] as const) {
      p = submitGate(p, g, d[g]);
      p = applyGateVerdict(p, g, generateUnlockCode(2, g, 'Pass'));
    }
    p = submitGate(p, 'G5_Implementation', d.G5_Implementation);
    expect(p.decisionLog.some((e) => /Field-escape risk/.test(e.message))).toBe(true);
  });
});

describe('Cost of Quality', () => {
  it('splits into Prevention, Appraisal, Internal Failure and External Failure', () => {
    const l = levers('A', { pfmeaActions: ['PokaYokeFixture', 'VisionCheck'] });
    const m = buildPlantModel(l);
    const coq = computeCostOfQuality(l, m, m.totalDemand);
    const i = coq.internalFailure;
    expect(coq.preventionGBP).toBeGreaterThan(0);
    expect(coq.appraisalGBP).toBeGreaterThan(0);
    expect(i.totalGBP).toBeCloseTo(i.scrapGBP + i.reworkGBP + i.concessionGBP, 6);
    expect(coq.totalGBP).toBeCloseTo(coq.preventionGBP + coq.appraisalGBP + i.totalGBP + coq.externalFailureGBP, 6);
    expect(i.scrapGBP).toBeGreaterThan(0);
    expect(i.reworkGBP).toBeGreaterThan(0);
    expect(i.concessionGBP).toBeGreaterThan(0);
  });

  it('values scrap at lost material plus value added to date (later stations cost more)', () => {
    const m = buildPlantModel(levers('A'));
    expect(valueAddedToDateGBP(m, 'Cell4')).toBeGreaterThan(valueAddedToDateGBP(m, 'Cell1'));
  });

  it('adds a 5-day concession hold to lead time', () => {
    const k = evaluatePlant(levers('A'));
    const conc = Object.values(buildPlantModel(levers('A')).quality.routing).reduce((s, r) => s + r.concessionRate, 0);
    expect(conc).toBeGreaterThan(0);
    expect(k.leadTimeDays).toBeGreaterThan(conc * 5);
  });

  it('prevention spend cuts internal failure cost', () => {
    const base = levers('A');
    const prevented = levers('A', { pfmeaActions: ['PokaYokeFixture', 'TargetedTPM', 'SPCOnKeyCharacteristic'] });
    const f = (l: PlantLevers): number => {
      const m = buildPlantModel(l);
      return computeCostOfQuality(l, m, m.totalDemand).internalFailure.totalGBP;
    };
    expect(f(prevented)).toBeLessThan(f(base));
  });
});

describe('Seven seeded event cards', () => {
  it('defines the seven cards', () => {
    expect(EVENT_CARD_IDS).toHaveLength(7);
    const titles = EVENT_CARD_IDS.map((c) => EVENT_CARDS[c].title);
    expect(titles).toEqual(['Operator absence', 'Tool breakage', 'Power outage — furnace load scrapped', 'Customer pull-in', 'Supplier quality reject', 'Gauge out of calibration', 'Key person leaves']);
  });

  it('draws a reproducible deck per cohort and differs between cohorts', () => {
    const a = cohortEventSchedule(2026);
    expect(cohortEventSchedule(2026)).toEqual(a);
    expect(JSON.stringify(cohortEventSchedule(7))).not.toBe(JSON.stringify(a));
    for (let g = 1; g <= 4; g++) {
      expect(a[g]?.map((e) => e.gate)).toEqual(['G4', 'G5']);
      expect(new Set(a[g]?.map((e) => e.card)).size).toBe(2);
    }
  });

  it('supports facilitator early triggers', () => {
    const sched = cohortEventSchedule(11)[1] ?? [];
    expect(eventsDueAtGate(sched, 'G3')).toEqual([]);
    expect(eventsDueAtGate(sched, 'G3', [7])).toEqual([7]);
    let p = createPassport({ groupId: 1, scenario: 'G' });
    p = activateEventCard(p, 7, { early: true });
    expect(p.activeEventCards).toEqual([7]);
    expect(p.decisionLog.at(-1)?.kind).toBe('Event');
    expect(decodeEventCode(generateEventCode(1, 7), 1)).toBe(7);
  });

  it('mitigated cards cost less and the reference plan is more resilient', () => {
    const power = evaluateEventCard(levers('G'), 3);
    const powerSafe = evaluateEventCard(levers('G', { pfmeaActions: ['FurnaceRecipeInterlock'] }), 3);
    expect(power.mitigated).toBe(false);
    expect(powerSafe.mitigated).toBe(true);
    expect(powerSafe.costGBP).toBeLessThan(power.costGBP);
    expect(eventResilience(referenceLevers('G'))).toBeGreaterThan(eventResilience(defaultLevers('G')));
  });

  it('disturbs the Lite DES: an unmitigated power outage hurts OTIF more than a mitigated one', () => {
    const l = levers('G');
    const quiet = runMonteCarlo(l, { runs: 60 }).otifPct.mean;
    const hit = runMonteCarlo(l, { runs: 60, eventCards: [3, 7] }).otifPct.mean;
    const safe = runMonteCarlo({ ...l, pfmeaActions: ['FurnaceRecipeInterlock', 'TrainingToLevel3'] }, { runs: 60, eventCards: [3, 7] }).otifPct.mean;
    expect(hit).toBeLessThan(quiet);
    expect(safe).toBeGreaterThan(hit);
  });
});

describe('Investment, people, routes and coaching', () => {
  it('builds a 5-year investment case with payback and NPV at 8%', () => {
    const inv = investmentCase(referenceLevers('A'));
    expect(inv.annualBenefitGBP).toHaveLength(5);
    expect(inv.capexGBP).toBeGreaterThan(1_000_000);
    expect(Number.isFinite(inv.npv5yrGBP)).toBe(true);
  });

  it('derives a 0–3 skills matrix that improves with cross-training', () => {
    const low = skillsMatrix(levers('G', { crossTrainingPercent: 10 }));
    const high = skillsMatrix(levers('G', { crossTrainingPercent: 90 }));
    for (const r of high.rows) for (const v of Object.values(r.levels)) expect([0, 1, 2, 3]).toContain(v);
    expect(high.flexibilityPct).toBeGreaterThan(low.flexibilityPct);
  });

  it('round-trips process routes through CSV', () => {
    const routes = processRoutes();
    expect(routesFromCsv(routesToCsv(routes))).toEqual(routes);
    expect(() => routesFromCsv('family,name\nF9,x')).toThrow(/unknown family/);
  });

  it('gives five S·Q·C·D·P pills and a three-bullet coaching sheet', () => {
    expect(sqcdpStatus(levers('A')).map((p) => p.key)).toEqual(['S', 'Q', 'C', 'D', 'P']);
    const sheet = coachingFeedback(levers('A'), 'G3');
    expect(sheet).toHaveLength(3);
    for (const b of sheet) expect(b.length).toBeGreaterThan(20);
  });

  it('caps stranger changeovers at 10% of the week and campaigns the rest', () => {
    const s = strangerCampaign(levers('A'), 37);
    expect(s.slotsPerWeek * s.changeoverMin).toBeLessThanOrEqual(0.1 * 75 * 60 + 1e-6);
  });
});
