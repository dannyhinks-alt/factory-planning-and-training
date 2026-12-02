import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  FOOTPRINTS,
  PFMEA_LIBRARY,
  PRODUCT_FAMILIES,
  SCENARIOS,
  ZONES,
  actionPriority,
  analyseLayout,
  assessG1,
  referenceLevers,
  buildGantt,
  buildMachineRFQSpec,
  buildPlantModel,
  buildTecnomatixExport,
  cellToPlant,
  classifyPQ,
  computeCost,
  computeFinalScore,
  computeFloorplanMirror,
  computeQuality,
  currentStateVSM,
  day1CharterScore,
  defaultLevers,
  evaluatePfmea,
  evaluatePlant,
  plantToCell,
  rampLoss,
  runLiteDES,
  runMonteCarlo,
  scenarioDemand,
  scheduleMonteCarlo,
  scoreOutcome,
  throughLifeTrajectory,
  validateLevers,
  yamazumi,
} from '../engine';
import {
  GateError,
  applyGateVerdict,
  changePenalty,
  createPassport,
  decisionsFromLevers,
  decodeUnlockCode,
  generateUnlockCode,
  requestChange,
  resolveLevers,
  submitGate,
} from '../passport';
import {
  FINAL_SCORE_WEIGHTS,
  GATE_IDS,
  GATE_LOCK_IDS,
  PFMEA_ACTION_IDS,
  POST_FREEZE_PENALTY_LIMITS,
  PRODUCT_FAMILY_IDS,
  SCENARIO_IDS,
  ZONE_IDS,
  type FactoryPassport,
  type GateId,
  type GateVerdict,
  type PlantLevers,
  type ScenarioId,
} from '../schema';

/* ------------------------------------------------------------------ */
/* Fixtures                                                             */
/* ------------------------------------------------------------------ */

const AT = '2026-12-02T09:00:00.000Z';

function levers(scenario: ScenarioId, patch: Partial<PlantLevers> = {}): PlantLevers {
  return { ...defaultLevers(scenario), ...patch };
}

/** A deliberately weak plan: push, big batches, rebuilt manual machines, no controls. */
function poorLevers(scenario: ScenarioId): PlantLevers {
  return levers(scenario, {
    shiftPattern: 'TwoShift',
    fiveSPercent: 20,
    transferBatch: 20,
    pullMode: 'Push',
    provenance: 'UKR',
    automation: 'Manual',
    tpmPercent: 0,
    buffers: { B1: 0, B2: 0, B3: 0, B4: 0 },
    pfmeaActions: [],
    packages: { SMED: false, MES: false, PokaYoke: false, FATExpediting: false },
    traceability: 'PaperTraveller',
    operators: 2,
    pfdPercent: 5,
    crossTrainingPercent: 0,
    commissioningFloatWeeks: 0,
  });
}

function verdict(p: FactoryPassport, gate: GateId, v: GateVerdict, conditions?: string[]): FactoryPassport {
  return applyGateVerdict(p, gate, generateUnlockCode(p.groupId, gate, v), { atIso: AT, conditions });
}

/** Submit and pass gates in order until (and including) `until`. */
function walk(p: FactoryPassport, l: PlantLevers, until: GateId): FactoryPassport {
  const d = decisionsFromLevers(l);
  for (const g of GATE_IDS) {
    p = submitGate(p, g, d[g], { atIso: AT });
    p = verdict(p, g, 'Pass');
    if (g === until) break;
  }
  return p;
}

/* ------------------------------------------------------------------ */
/* Schema & reference data                                              */
/* ------------------------------------------------------------------ */

describe('FactoryPassportSchema v1 reference data', () => {
  it('defines the six DECDIC gates in order and three gate locks', () => {
    expect(GATE_IDS).toEqual([
      'G1_Define',
      'G2_Evaluate',
      'G3_Concept',
      'G4_Detail',
      'G5_Implementation',
      'G6_Consolidate',
    ]);
    expect(GATE_LOCK_IDS).toEqual(['G2_MachineAndFootprintLock', 'G3_ConceptFreeze', 'G4_DetailLock']);
  });

  it('models four product families with runner / repeater / stranger classes', () => {
    expect(PRODUCT_FAMILIES.F1.pqClass).toBe('Runner');
    expect(PRODUCT_FAMILIES.F2.pqClass).toBe('Repeater');
    expect(PRODUCT_FAMILIES.F3.pqClass).toBe('Repeater');
    expect(PRODUCT_FAMILIES.F4.pqClass).toBe('Stranger');
    expect(PRODUCT_FAMILIES.F4.route).not.toContain('D'); // AOG spares skip grind/hone
    expect(classifyPQ(scenarioDemand('A'))).toEqual({ F1: 'Runner', F2: 'Repeater', F3: 'Repeater', F4: 'Stranger' });
  });

  it('defines six connected zones with mirrored cells and a fixed Zone C monument', () => {
    expect(ZONE_IDS).toHaveLength(6);
    expect(ZONES.B.cell).toBe('Cell1');
    expect(ZONES.D.cell).toBe('Cell2');
    expect(ZONES.E.cell).toBe('Cell3');
    expect(ZONES.F.cell).toBe('Cell4');
    expect(ZONES.C.fixed).toBe(true);
  });

  it('offers three footprint growth tiers with the agreed cost and time', () => {
    expect(FOOTPRINTS.Standard).toMatchObject({ widthM: 45, depthM: 30, costGBP: 0, weeks: 0 });
    expect(FOOTPRINTS.Annex).toMatchObject({ widthM: 52, depthM: 35, costGBP: 65_000, weeks: 2 });
    expect(FOOTPRINTS.ExpandedBay).toMatchObject({ widthM: 60, depthM: 40, costGBP: 130_000, weeks: 4 });
  });

  it('has eight scenarios A–H', () => {
    expect(SCENARIO_IDS).toHaveLength(8);
    for (const s of SCENARIO_IDS) expect(SCENARIOS[s].id).toBe(s);
  });

  it('accepts the default levers for every scenario', () => {
    for (const s of SCENARIO_IDS) expect(validateLevers(defaultLevers(s))).toEqual([]);
  });

  it('rejects levers outside their sliding-scale limits', () => {
    const errors = validateLevers(
      levers('A', {
        transferBatch: 26,
        tpmPercent: 16,
        pfdPercent: 4,
        crossTrainingPercent: 101,
        commissioningFloatWeeks: 7,
        operators: 6,
        buffers: { B1: 0, B2: 26, B3: 0, B4: 0 },
      }),
    );
    expect(errors.join(' ')).toMatch(/Transfer batch/);
    expect(errors.join(' ')).toMatch(/TPM/);
    expect(errors.join(' ')).toMatch(/PFD/);
    expect(errors.join(' ')).toMatch(/Cross-training/);
    expect(errors.join(' ')).toMatch(/Commissioning float/);
    expect(errors.join(' ')).toMatch(/Operators/);
    expect(errors.join(' ')).toMatch(/B2/);
  });
});

/* ------------------------------------------------------------------ */
/* DECDIC gate progression                                              */
/* ------------------------------------------------------------------ */

describe('DECDIC gate progression', () => {
  const base = (): FactoryPassport => createPassport({ groupId: 2, scenario: 'A', atIso: AT });

  it('starts with only G1 Define open and no locks applied', () => {
    const p = base();
    expect(p.schema).toBe('FactoryPassportSchema/v1');
    expect(p.currentGate).toBe('G1_Define');
    expect(p.gates.G1_Define.status).toBe('Open');
    for (const g of GATE_IDS.slice(1)) expect(p.gates[g].status).toBe('Locked');
    for (const l of GATE_LOCK_IDS) expect(p.gateLocks[l].locked).toBe(false);
    expect(p.decisionLog).toHaveLength(1);
  });

  it('refuses to submit a gate out of sequence', () => {
    const d = decisionsFromLevers(defaultLevers('A'));
    expect(() => submitGate(base(), 'G2_Evaluate', d.G2_Evaluate)).toThrow(GateError);
  });

  it('rejects invalid gate decisions', () => {
    const d = decisionsFromLevers(defaultLevers('A'));
    expect(() => submitGate(base(), 'G1_Define', { ...d.G1_Define, transferBatch: 30 })).toThrow(/Transfer batch/);
    expect(() => submitGate(base(), 'G1_Define', { ...d.G1_Define, charterStatement: '' })).toThrow(/Charter/);
  });

  it('walks G1 → G6 applying gate locks in order and completes the passport', () => {
    let p = base();
    const d = decisionsFromLevers(defaultLevers('A'));

    p = verdict(submitGate(p, 'G1_Define', d.G1_Define, { atIso: AT }), 'G1_Define', 'Pass');
    expect(p.currentGate).toBe('G2_Evaluate');
    expect(p.gates.G1_Define.status).toBe('Passed');
    expect(p.gateLocks.G2_MachineAndFootprintLock.locked).toBe(false);

    p = verdict(submitGate(p, 'G2_Evaluate', d.G2_Evaluate, { atIso: AT }), 'G2_Evaluate', 'Pass');
    expect(p.gateLocks.G2_MachineAndFootprintLock.locked).toBe(true);
    expect(p.gateLocks.G3_ConceptFreeze.locked).toBe(false);

    p = verdict(submitGate(p, 'G3_Concept', d.G3_Concept, { atIso: AT }), 'G3_Concept', 'Pass');
    expect(p.gateLocks.G3_ConceptFreeze.locked).toBe(true);

    p = verdict(submitGate(p, 'G4_Detail', d.G4_Detail, { atIso: AT }), 'G4_Detail', 'Pass');
    expect(p.gateLocks.G4_DetailLock.locked).toBe(true);

    p = verdict(submitGate(p, 'G5_Implementation', d.G5_Implementation, { atIso: AT }), 'G5_Implementation', 'Pass');
    expect(p.currentGate).toBe('G6_Consolidate');
    expect(p.complete).toBe(false);

    p = verdict(submitGate(p, 'G6_Consolidate', d.G6_Consolidate, { atIso: AT }), 'G6_Consolidate', 'Pass');
    expect(p.complete).toBe(true);
    expect(() => submitGate(p, 'G6_Consolidate', d.G6_Consolidate)).toThrow(GateError);
    expect(p.decisionLog.filter((e) => e.kind === 'Submit')).toHaveLength(6);
    expect(p.decisionLog.filter((e) => e.kind === 'Verdict')).toHaveLength(6);
    expect(p.decisionLog.map((e) => e.seq)).toEqual(p.decisionLog.map((_, i) => i + 1));
  });

  it('Recycle reopens the same gate and keeps the next gate locked', () => {
    const d = decisionsFromLevers(defaultLevers('A'));
    let p = submitGate(base(), 'G1_Define', d.G1_Define, { atIso: AT });
    p = verdict(p, 'G1_Define', 'Recycle');
    expect(p.gates.G1_Define.status).toBe('Recycle');
    expect(p.currentGate).toBe('G1_Define');
    expect(p.gates.G2_Evaluate.status).toBe('Locked');
    p = submitGate(p, 'G1_Define', { ...d.G1_Define, transferBatch: 4 }, { atIso: AT });
    expect(p.gates.G1_Define.submissions).toBe(2);
    p = verdict(p, 'G1_Define', 'Pass');
    expect(p.currentGate).toBe('G2_Evaluate');
  });

  it('Conditional advances the gate, applies its lock and records conditions', () => {
    let p = walk(base(), defaultLevers('A'), 'G1_Define');
    const d = decisionsFromLevers(defaultLevers('A'));
    p = submitGate(p, 'G2_Evaluate', d.G2_Evaluate, { atIso: AT });
    p = verdict(p, 'G2_Evaluate', 'Conditional', ['Confirm spindle spares agreement before G3.']);
    expect(p.gates.G2_Evaluate.status).toBe('Conditional');
    expect(p.gates.G2_Evaluate.conditions).toEqual(['Confirm spindle spares agreement before G3.']);
    expect(p.gateLocks.G2_MachineAndFootprintLock.locked).toBe(true);
    expect(p.currentGate).toBe('G3_Concept');
  });

  it('issues distinct 4-digit unlock codes per verdict and validates them per group and gate', () => {
    const codes = (['Pass', 'Conditional', 'Recycle'] as const).map((v) => generateUnlockCode(3, 'G3_Concept', v));
    for (const c of codes) expect(c).toMatch(/^\d{4}$/);
    expect(new Set(codes).size).toBe(3);
    expect(decodeUnlockCode(codes[0] as string, 3, 'G3_Concept')).toBe('Pass');
    expect(decodeUnlockCode(codes[1] as string, 3, 'G3_Concept')).toBe('Conditional');
    expect(decodeUnlockCode(codes[2] as string, 3, 'G3_Concept')).toBe('Recycle');
    expect(decodeUnlockCode('12a4', 3, 'G3_Concept')).toBeNull();
    // A code for one group cannot unlock another group's gate.
    const other = generateUnlockCode(1, 'G1_Define', 'Pass');
    const p = submitGate(base(), 'G1_Define', decisionsFromLevers(defaultLevers('A')).G1_Define, { atIso: AT });
    if (decodeUnlockCode(other, 2, 'G1_Define') === null) {
      expect(() => applyGateVerdict(p, 'G1_Define', other)).toThrow(/not valid/);
    }
    expect(() => applyGateVerdict(p, 'G1_Define', '0000x')).toThrow(GateError);
  });

  it('rejects a verdict on a gate that has not been submitted', () => {
    expect(() => applyGateVerdict(base(), 'G1_Define', generateUnlockCode(2, 'G1_Define', 'Pass'))).toThrow(
      /not been submitted/,
    );
  });

  it('rejects a footprint the scenario does not permit (Scenario C site boundary)', () => {
    let p = createPassport({ groupId: 1, scenario: 'C', atIso: AT });
    p = walk(p, defaultLevers('C'), 'G1_Define');
    const d = decisionsFromLevers(defaultLevers('C'));
    expect(() => submitGate(p, 'G2_Evaluate', { ...d.G2_Evaluate, footprint: 'ExpandedBay' })).toThrow(
      /not permitted in Scenario C/,
    );
  });

  it('rejects a G3 concept with an exclusion-zone clash or excessive travel', () => {
    let p = walk(base(), defaultLevers('A'), 'G2_Evaluate');
    const d = decisionsFromLevers(defaultLevers('A'));
    const clash = structuredClone(d.G3_Concept);
    clash.layout.cells.Cell1 = { ...clash.layout.cells.Cell1, x: 16, y: 18 };
    expect(() => submitGate(p, 'G3_Concept', clash)).toThrow(/exclusion zone/);

    const far = structuredClone(d.G3_Concept);
    far.layout.cells.Cell4 = { ...far.layout.cells.Cell4, x: 2, y: 21 };
    expect(() => submitGate(p, 'G3_Concept', far)).toThrow(/inter-cell move/);
    p = submitGate(p, 'G3_Concept', d.G3_Concept, { atIso: AT });
    expect(p.gates.G3_Concept.status).toBe('Submitted');
  });

  it('resolves passport decisions into engine levers (G4 final buffers override G3)', () => {
    const l = levers('A', { provenance: 'JPN', transferBatch: 6 });
    let p = walk(base(), l, 'G3_Concept');
    const d = decisionsFromLevers(l);
    p = submitGate(p, 'G4_Detail', { ...d.G4_Detail, finalBuffers: { B1: 4, B2: 12, B3: 12, B4: 6 } }, { atIso: AT });
    const r = resolveLevers(p);
    expect(r.provenance).toBe('JPN');
    expect(r.transferBatch).toBe(6);
    expect(r.buffers).toEqual({ B1: 4, B2: 12, B3: 12, B4: 6 });
  });

  it('never mutates the passport passed in', () => {
    const p = base();
    const snapshot = JSON.stringify(p);
    submitGate(p, 'G1_Define', decisionsFromLevers(defaultLevers('A')).G1_Define, { atIso: AT });
    expect(JSON.stringify(p)).toBe(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* Concept Freeze penalties                                             */
/* ------------------------------------------------------------------ */

describe('Concept Freeze and post-freeze change penalties', () => {
  const start = (until: GateId): FactoryPassport =>
    walk(createPassport({ groupId: 4, scenario: 'A', atIso: AT }), defaultLevers('A'), until);

  it('allows free changes before any lock applies', () => {
    const p = requestChange(start('G1_Define'), 'G1.transferBatch', 6, { atIso: AT });
    expect(p.penalties).toEqual({ costGBP: 0, weeks: 0, changeCount: 1 });
    expect(resolveLevers(p).transferBatch).toBe(6);
  });

  it('charges an RFQ re-issue for machine changes after G2 lock but before Concept Freeze', () => {
    const p = requestChange(start('G2_Evaluate'), 'G2.provenance', 'GER', { atIso: AT });
    expect(p.penalties.costGBP).toBe(8_000);
    expect(p.penalties.weeks).toBe(1);
  });

  it('applies £15k–£45k and +1–2 week penalties to every change after Concept Freeze', () => {
    const frozen = start('G3_Concept');
    const cases: [`G${1 | 2 | 3}.${string}`, unknown, number, number][] = [
      ['G1.transferBatch', 6, 15_000, 1],
      ['G2.provenance', 'GER', 45_000, 2],
      ['G3.buffers.B2', 12, 25_000, 1],
    ];
    for (const [field, value, gbp, wks] of cases) {
      const p = requestChange(frozen, field, value, { atIso: AT });
      expect(p.penalties.costGBP).toBe(gbp);
      expect(p.penalties.weeks).toBe(wks);
      expect(gbp).toBeGreaterThanOrEqual(POST_FREEZE_PENALTY_LIMITS.minGBP);
      expect(gbp).toBeLessThanOrEqual(POST_FREEZE_PENALTY_LIMITS.maxGBP);
      expect(wks).toBeGreaterThanOrEqual(POST_FREEZE_PENALTY_LIMITS.minWeeks);
      expect(wks).toBeLessThanOrEqual(POST_FREEZE_PENALTY_LIMITS.maxWeeks);
      const entry = p.decisionLog.at(-1);
      expect(entry?.kind).toBe('ChangeRequest');
      expect(entry?.field).toBe(field);
      expect(entry?.penaltyGBP).toBe(gbp);
    }
  });

  it('escalates concept changes after Detail Lock and penalises detail changes', () => {
    const locked = start('G4_Detail');
    expect(changePenalty(locked, 'G3_Concept')).toMatchObject({ costGBP: 35_000, weeks: 2 });
    expect(changePenalty(locked, 'G4_Detail')).toMatchObject({ costGBP: 15_000, weeks: 1 });
    expect(changePenalty(locked, 'G5_Implementation')).toMatchObject({ costGBP: 0, weeks: 0 });
  });

  it('accumulates penalties into project cost and the milestone Gantt', () => {
    const frozen = start('G3_Concept');
    const before = resolveLevers(frozen);
    let p = requestChange(frozen, 'G2.provenance', 'GER', { atIso: AT });
    p = requestChange(p, 'G3.buffers.B4', 10, { atIso: AT });
    const after = resolveLevers(p);
    expect(after.penalties).toEqual({ costGBP: 70_000, weeks: 3, changeCount: 2 });
    expect(computeCost(after).penaltiesGBP).toBe(70_000);
    const gBefore = buildGantt({ ...before, provenance: 'GER' });
    const gAfter = buildGantt(after);
    expect(gAfter.sopWeek).toBe(gBefore.sopWeek + 3);
    expect(gAfter.tasks.some((t) => t.id === 'PENALTY')).toBe(true);
  });

  it('rejects invalid changes and changes to gates that have not passed', () => {
    const frozen = start('G3_Concept');
    expect(() => requestChange(frozen, 'G3.buffers.B2', 30)).toThrow(/B2/);
    expect(() => requestChange(frozen, 'G4.operators', 4)).toThrow(/has not passed/);
    expect(() => requestChange(frozen, 'G3.notAField', 1)).toThrow(/Unknown field/);
  });
});

/* ------------------------------------------------------------------ */
/* PFMEA                                                                */
/* ------------------------------------------------------------------ */

describe('PFMEA — RPN, Action Priority and Severity immutability', () => {
  it('computes AIAG-VDA style Action Priority', () => {
    expect(actionPriority(10, 3, 7)).toBe('H');
    expect(actionPriority(9, 4, 6)).toBe('H');
    expect(actionPriority(9, 4, 1)).toBe('M');
    expect(actionPriority(8, 6, 5)).toBe('H');
    expect(actionPriority(7, 5, 4)).toBe('M');
    expect(actionPriority(6, 4, 5)).toBe('L');
    expect(actionPriority(5, 8, 7)).toBe('H');
    expect(actionPriority(2, 9, 9)).toBe('M');
    expect(actionPriority(1, 10, 10)).toBe('L');
  });

  it('computes RPN = S × O × D for every failure mode', () => {
    const r = evaluatePfmea(defaultLevers('A'));
    for (const row of r.rows) expect(row.rpn).toBe(row.severity * row.occurrence * row.detection);
    expect(r.rows).toHaveLength(PFMEA_LIBRARY.length);
  });

  it('process controls reduce O and D only — Severity never changes', () => {
    const all = levers('A', {
      pfmeaActions: [...PFMEA_ACTION_IDS],
      packages: { SMED: true, MES: true, PokaYoke: true, FATExpediting: true },
      traceability: 'MESSerialised',
    });
    const before = evaluatePfmea(defaultLevers('A'));
    const after = evaluatePfmea(all);
    for (const row of after.rows) {
      const lib = PFMEA_LIBRARY.find((f) => f.id === row.id);
      expect(row.severity).toBe(lib?.severity);
      expect(row.severitySource).toBe('ProductDesign');
      expect(row.occurrence).toBeLessThanOrEqual(lib?.occurrence ?? 0);
      expect(row.detection).toBeLessThanOrEqual(lib?.detection ?? 0);
      expect(row.occurrence).toBeGreaterThanOrEqual(1);
      expect(row.detection).toBeGreaterThanOrEqual(1);
    }
    expect(after.totalRpn).toBeLessThan(before.totalRpn);
    expect(after.apCounts.H).toBeLessThan(before.apCounts.H);
    expect(after.escapePpm).toBeLessThan(before.escapePpm);
    expect(computeQuality(all).rft).toBeGreaterThan(computeQuality(defaultLevers('A')).rft);
  });

  it('does not mutate the PFMEA library', () => {
    const snapshot = JSON.stringify(PFMEA_LIBRARY);
    evaluatePfmea(levers('A', { pfmeaActions: [...PFMEA_ACTION_IDS], designConcessions: ['DC-04'] }));
    expect(JSON.stringify(PFMEA_LIBRARY)).toBe(snapshot);
  });

  it('changes Severity only through an explicit design concession, at a charter cost', () => {
    const plain = levers('A', { pfmeaActions: ['SPCOnKeyCharacteristic'] });
    const conceded = levers('A', { pfmeaActions: ['SPCOnKeyCharacteristic'], designConcessions: ['DC-04'] });
    const rows = evaluatePfmea(conceded).rows;
    const fm04 = rows.find((r) => r.id === 'FM-04');
    expect(fm04?.severity).toBe(7);
    expect(fm04?.baseSeverity).toBe(9);
    expect(fm04?.severitySource).toBe('DesignConcession');
    for (const r of rows.filter((x) => x.id !== 'FM-04')) expect(r.severity).toBe(r.baseSeverity);
    const a = day1CharterScore(plain);
    const b = day1CharterScore(conceded);
    expect(b.components.concessionPenalty).toBe(6);
    expect(computeCost(conceded).designConcessionsGBP).toBe(20_000);
    expect(b.score).toBeLessThan(a.score + 0.0001);
  });

  it('enforces action prerequisites (vision check needs scanned traceability)', () => {
    const paper = levers('A', { traceability: 'PaperTraveller', pfmeaActions: ['VisionCheck'] });
    expect(validateLevers(paper).join(' ')).toMatch(/VisionCheck/);
    const fm09 = evaluatePfmea(paper).rows.find((r) => r.id === 'FM-09');
    expect(fm09?.appliedActions).not.toContain('VisionCheck');
  });
});

/* ------------------------------------------------------------------ */
/* Night-shift quality drift                                            */
/* ------------------------------------------------------------------ */

describe('Night-shift quality drift', () => {
  it('increases with the share of night working', () => {
    const two = computeQuality(levers('A', { shiftPattern: 'TwoShift' }));
    const ot = computeQuality(levers('A', { shiftPattern: 'TwoShiftWeekendOT' }));
    const three = computeQuality(levers('A', { shiftPattern: 'ThreeShift' }));
    const four = computeQuality(levers('A', { shiftPattern: 'FourCrew247' }));
    expect(two.nightDrift).toBe(0);
    expect(ot.nightDrift).toBe(0);
    expect(three.nightDrift).toBeGreaterThan(0);
    expect(four.nightDrift).toBeGreaterThan(three.nightDrift);
    expect(four.rft).toBeLessThan(three.rft);
    expect(three.rft).toBeLessThan(two.rft);
  });

  it('is mitigated by Poka-Yoke, MES, automation and cross-training', () => {
    const raw = computeQuality(levers('A', { shiftPattern: 'FourCrew247', crossTrainingPercent: 0, automation: 'Manual' }));
    const mitigated = computeQuality(
      levers('A', {
        shiftPattern: 'FourCrew247',
        crossTrainingPercent: 100,
        automation: 'Cobot',
        packages: { SMED: true, MES: true, PokaYoke: true, FATExpediting: false },
        traceability: 'MESSerialised',
      }),
    );
    expect(mitigated.nightMitigation).toBeGreaterThan(raw.nightMitigation);
    expect(mitigated.nightDrift).toBeLessThan(raw.nightDrift * 0.5);
  });

  it('buys capacity at the cost of quality and conversion cost', () => {
    const two = evaluatePlant(levers('A', { shiftPattern: 'TwoShift' }));
    const four = evaluatePlant(levers('A', { shiftPattern: 'FourCrew247' }));
    expect(four.bottleneckUtilisationPct).toBeLessThan(two.bottleneckUtilisationPct);
    expect(four.rftPct).toBeLessThan(two.rftPct);
    expect(four.unitCostGBP).toBeGreaterThan(two.unitCostGBP);
  });
});

/* ------------------------------------------------------------------ */
/* Footprint expansion vs. Scenario C / H space constraints              */
/* ------------------------------------------------------------------ */

describe('Footprint growth tiers vs. Scenario C and H space constraints', () => {
  it('Scenario A: the standard 45m×30m bay absorbs Years 1–3 growth', () => {
    const t = throughLifeTrajectory(referenceLevers('A'));
    expect(t.absorbsGrowth).toBe(true);
    expect(t.years.map((y) => y.year)).toEqual([1, 2, 3]);
  });

  it('Scenario C: Standard runs out of space, the Annex absorbs growth, Expanded Bay is not permitted', () => {
    const std = throughLifeTrajectory(levers('C', { footprint: 'Standard' }));
    const annex = throughLifeTrajectory(levers('C', { footprint: 'Annex' }));
    expect(std.absorbsGrowth).toBe(false);
    expect(annex.absorbsGrowth).toBe(true);
    expect(annex.score).toBeGreaterThan(std.score);
    expect(validateLevers(levers('C', { footprint: 'ExpandedBay' })).join(' ')).toMatch(/not permitted/);
    expect(validateLevers(levers('C', { footprint: 'Annex' }))).toEqual([]);
  });

  it('Scenario H: only the Expanded Bay houses the NPI programme and volume doubling', () => {
    const std = throughLifeTrajectory(levers('H', { footprint: 'Standard' }));
    const annex = throughLifeTrajectory(levers('H', { footprint: 'Annex' }));
    const expanded = throughLifeTrajectory(levers('H', { footprint: 'ExpandedBay' }));
    expect(std.absorbsGrowth).toBe(false);
    expect(annex.absorbsGrowth).toBe(false);
    expect(expanded.absorbsGrowth).toBe(true);
    expect(std.years[1]?.npiFits).toBe(false);
    expect(expanded.score).toBeGreaterThan(annex.score);
    expect(annex.score).toBeGreaterThan(std.score);
    expect(annex.hiddenRisk.triggered).toBe(true);
    expect(expanded.hiddenRisk.triggered).toBe(false);
  });

  it('charges footprint growth in £ and weeks', () => {
    const std = levers('H', { footprint: 'Standard' });
    const exp = levers('H', { footprint: 'ExpandedBay' });
    expect(computeCost(exp).footprintGBP - computeCost(std).footprintGBP).toBe(130_000);
    expect(buildGantt(exp).sopWeek - buildGantt(std).sopWeek).toBe(4);
    const annex = levers('C', { footprint: 'Annex' });
    expect(computeCost(annex).footprintGBP).toBe(65_000);
    expect(buildGantt(annex).sopWeek - buildGantt(levers('C')).sopWeek).toBe(2);
  });

  it('mirrors cell coordinates into whole-plant spaghetti distance and floor area', () => {
    const l = defaultLevers('A');
    const m = computeFloorplanMirror(l);
    expect(m.area.bayAreaM2).toBe(1350);
    expect(m.valid).toBe(true);
    expect(m.maxLegM).toBeLessThanOrEqual(26);
    expect(m.spaghettiMPerUnit).toBeGreaterThan(0);
    expect(m.growthHeadroom).toHaveLength(3);
    // Moving Cell 4 further from Cell 3 increases plant travel.
    const moved = structuredClone(l);
    moved.layout.cells.Cell4.x = 33;
    moved.layout.cells.Cell4.y = 1;
    moved.layout.cells.Cell4.inDock = { x: 0, y: 0 };
    expect(computeFloorplanMirror(moved).spaghettiMPerUnit).toBeGreaterThan(m.spaghettiMPerUnit);
    // Larger buffers consume more floor.
    const bigBuffers = levers('A', { buffers: { B1: 25, B2: 25, B3: 25, B4: 25 } });
    expect(computeFloorplanMirror(bigBuffers).area.consumedM2).toBeGreaterThan(m.area.consumedM2);
    // Cell ↔ plant coordinate mirror is exact.
    const cell = DEFAULT_LAYOUT.cells.Cell3;
    const local = { x: 2.5, y: 6 };
    expect(plantToCell(cell, cellToPlant(cell, local))).toEqual(local);
  });

  it('allows layouts to use the extra bay area only on the larger tiers', () => {
    const l = structuredClone(DEFAULT_LAYOUT);
    l.cells.Cell4 = { ...l.cells.Cell4, x: 41, y: 1 }; // extends to x = 51
    expect(analyseLayout(l, 'Standard').errors.join(' ')).toMatch(/outside/);
    expect(analyseLayout(l, 'Annex').valid).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Plant equations                                                      */
/* ------------------------------------------------------------------ */

describe('Multiplicative plant equations and lever behaviour', () => {
  it('reproduces the G1 current-state VSM bottleneck at Cell 2 (~96%)', () => {
    const vsm = currentStateVSM('B');
    expect(vsm.bottleneck).toBe('Cell2');
    expect(vsm.bottleneckUtilisationPct).toBeGreaterThanOrEqual(95);
    expect(vsm.bottleneckUtilisationPct).toBeLessThanOrEqual(97);
    // Scenario A's legacy stranger changeovers starve Cell 2 on top of that.
    expect(currentStateVSM('A').utilisationPct.Cell2).toBeGreaterThan(vsm.bottleneckUtilisationPct);
    const a = assessG1('B', {
      pqTypology: { F1: 'Runner', F2: 'Repeater', F3: 'Repeater', F4: 'Stranger' },
      vsmBottleneck: { station: 'Cell2', utilisationPct: 96 },
    });
    expect(a.typologyCorrect).toBe(4);
    expect(a.bottleneckStationCorrect).toBe(true);
    expect(a.bottleneckUtilisationWithin3Pts).toBe(true);
  });

  it('computes OEE as Availability × Performance × Quality', () => {
    const m = buildPlantModel(defaultLevers('A'));
    const c1 = m.stations.Cell1;
    expect(c1.oee).toBeCloseTo(c1.availability * c1.performance * m.quality.rft, 10);
    expect(c1.availability).toBeCloseTo(c1.plannedAvailability * c1.breakdownAvailability, 10);
  });

  it('gives TPM an interior optimum between 0% and 15%', () => {
    const a = (tpm: number): number => buildPlantModel(levers('A', { tpmPercent: tpm })).stations.Cell2.availability;
    expect(a(5)).toBeGreaterThan(a(0));
    expect(a(5)).toBeGreaterThan(a(15));
  });

  it('trades set-up load against lead time through the transfer batch', () => {
    const b1 = evaluatePlant(levers('A', { transferBatch: 1 }));
    const b5 = evaluatePlant(levers('A', { transferBatch: 5 }));
    const b25 = evaluatePlant(levers('A', { transferBatch: 25 }));
    expect(b1.bottleneckUtilisationPct).toBeGreaterThan(b5.bottleneckUtilisationPct);
    expect(b25.leadTimeDays).toBeGreaterThan(b5.leadTimeDays);
  });

  it('SMED reduces set-up load on the machining cells', () => {
    const noSmed = buildPlantModel(levers('A', { packages: { SMED: false, MES: false, PokaYoke: false, FATExpediting: false } }));
    const smed = buildPlantModel(defaultLevers('A'));
    expect(smed.stations.Cell1.utilisation).toBeLessThan(noSmed.stations.Cell1.utilisation);
  });

  it('premium machine provenance raises availability and capex', () => {
    const ukr = levers('A', { provenance: 'UKR' });
    const ger = levers('A', { provenance: 'GER' });
    expect(buildPlantModel(ger).stations.Cell1.availability).toBeGreaterThan(buildPlantModel(ukr).stations.Cell1.availability);
    expect(computeCost(ger).machinesGBP).toBeGreaterThan(computeCost(ukr).machinesGBP);
    expect(buildGantt(ger).machineLeadWeeks).toBeGreaterThan(buildGantt(ukr).machineLeadWeeks);
  });

  it('balances the Cell 3 Yamazumi across 2–5 operators and rewards cross-training', () => {
    for (let ops = 2; ops <= 5; ops++) {
      const y = yamazumi(levers('A', { operators: ops }));
      expect(y.operatorLoadsMin).toHaveLength(ops);
      expect(y.balanceEfficiency).toBeGreaterThan(0.7);
      expect(y.balanceEfficiency).toBeLessThanOrEqual(1);
    }
    const low = yamazumi(levers('A', { operators: 4, crossTrainingPercent: 0 }));
    const high = yamazumi(levers('A', { operators: 4, crossTrainingPercent: 100 }));
    expect(high.balanceEfficiency).toBeGreaterThan(low.balanceEfficiency);
    expect(yamazumi(levers('A', { operators: 4 })).maxLoadMin).toBeLessThan(yamazumi(levers('A', { operators: 2 })).maxLoadMin);
  });

  it('penalises PFD set below the true fatigue need and wastes capacity above it', () => {
    const low = computeQuality(levers('A', { pfdPercent: 5 }));
    const right = computeQuality(levers('A', { pfdPercent: 11 }));
    expect(low.fatigueLoss).toBeGreaterThan(0);
    expect(right.fatigueLoss).toBe(0);
    const cap = (pfd: number): number => buildPlantModel(levers('A', { pfdPercent: pfd })).stations.Cell3.utilisation;
    expect(cap(18)).toBeGreaterThan(cap(11));
    // Operators cannot sustain less than the true need: no capacity gain, and fatigue rework adds load.
    expect(cap(5)).toBeGreaterThan(cap(11));
    expect(computeQuality(levers('A', { pfdPercent: 9, ergonomicAssists: true })).fatigueLoss).toBe(0);
  });

  it('builds a Wk 0–28 milestone Gantt that meets the Scenario A deadline', () => {
    const g = buildGantt(defaultLevers('A'));
    expect(g.tasks[0]?.startWk).toBe(0);
    expect(g.sopWeek).toBeLessThanOrEqual(28);
    expect(g.tasks.at(-1)?.id).toBe('SOP');
    for (const t of g.tasks) expect(t.endWk).toBeGreaterThanOrEqual(t.startWk);
    const fat = buildGantt(levers('A', { packages: { SMED: true, MES: false, PokaYoke: false, FATExpediting: true } }));
    expect(fat.sopWeek).toBe(g.sopWeek - 1);
  });

  it('commissioning float reduces Day-1 ramp loss and absorbs schedule overrun', () => {
    expect(rampLoss(levers('A', { commissioningFloatWeeks: 4 }))).toBeLessThan(
      rampLoss(levers('A', { commissioningFloatWeeks: 0 })),
    );
    const f0 = scheduleMonteCarlo(levers('A', { commissioningFloatWeeks: 0 }));
    const f3 = scheduleMonteCarlo(levers('A', { commissioningFloatWeeks: 3 }));
    expect(f3.meanFloatConsumedWeeks).toBeGreaterThan(0);
    expect(f3.sopWeek.p50).toBeGreaterThan(f0.sopWeek.p50);
    expect(f0.onTimeProbability).toBeGreaterThanOrEqual(0);
    expect(f3.onTimeProbability).toBeLessThanOrEqual(1);
  });

  it('exports the G2 MachineRFQSpec and the G5 Tecnomatix model', () => {
    const rfq = buildMachineRFQSpec(defaultLevers('A'));
    expect(rfq.schema).toBe('MachineRFQSpec/v1');
    expect(rfq.cells.map((c) => c.cell)).toEqual(['Cell1', 'Cell2', 'Cell3', 'Cell4']);
    expect(rfq.totalMachineCapexGBP).toBeCloseTo(computeCost(defaultLevers('A')).machinesGBP, 0);
    const tx = buildTecnomatixExport(defaultLevers('A'));
    expect(tx.stations).toHaveLength(5);
    expect(tx.sources.map((s) => s.family)).toEqual([...PRODUCT_FAMILY_IDS]);
  });
});

/* ------------------------------------------------------------------ */
/* Lite DES + 500-run Monte Carlo                                       */
/* ------------------------------------------------------------------ */

describe('Lite DES and 500-run Monte Carlo', () => {
  it('is reproducible for a given seed and varies between seeds', () => {
    const l = defaultLevers('A');
    expect(runLiteDES(l, { seed: 7 })).toEqual(runLiteDES(l, { seed: 7 }));
    expect(runLiteDES(l, { seed: 7 }).meanLeadTimeDays).not.toBe(runLiteDES(l, { seed: 8 }).meanLeadTimeDays);
  });

  it('runs 500 replications across all four product routes with ordered P10/P50/P90 bands', () => {
    const mc = runMonteCarlo(referenceLevers('A'));
    expect(mc.runs).toBe(500);
    for (const b of [mc.throughputPerWeek, mc.otifPct, mc.leadTimeDays]) {
      expect(b.p10).toBeLessThanOrEqual(b.p50);
      expect(b.p50).toBeLessThanOrEqual(b.p90);
    }
    for (const f of PRODUCT_FAMILY_IDS) expect(mc.perFamily[f].throughputPerWeek.p50).toBeGreaterThan(0);
    expect(mc.throughputPerWeek.p50).toBeGreaterThan(0.9 * mc.demandPerWeek);
    expect(mc.otifPct.p50).toBeGreaterThanOrEqual(95);
    const total = Object.values(mc.bottleneckFrequency).reduce((a, b) => a + b, 0);
    expect(total).toBe(500);
  });

  it('shows push scheduling and zero buffers degrading flow versus E-Kanban', () => {
    const good = referenceLevers('A');
    const push = runMonteCarlo({ ...good, pullMode: 'Push' }, { runs: 100 });
    const noBuf = runMonteCarlo({ ...good, buffers: { B1: 0, B2: 0, B3: 0, B4: 0 } }, { runs: 100 });
    const ek = runMonteCarlo(good, { runs: 100 });
    expect(push.otifPct.mean).toBeLessThan(ek.otifPct.mean);
    expect(push.leadTimeDays.p50).toBeGreaterThan(ek.leadTimeDays.p50);
    expect(noBuf.otifPct.mean).toBeLessThan(ek.otifPct.mean);
  });

  it('exposes an overloaded bottleneck under one-piece batches with full set-ups', () => {
    const over = runMonteCarlo(levers('A', { transferBatch: 1 }), { runs: 50 });
    expect(over.throughputPerWeek.p90).toBeLessThan(over.demandPerWeek);
    expect(over.otifPct.p50).toBeLessThan(80);
  });
});

/* ------------------------------------------------------------------ */
/* G6 3-part final score                                                */
/* ------------------------------------------------------------------ */

describe('G6 Consolidate — 3-part final score (Match / Beat)', () => {
  it('weights delivery 30%, Day-1 charter 35% and through-life 35%', () => {
    expect(FINAL_SCORE_WEIGHTS).toEqual({ delivery: 0.3, day1Charter: 0.35, throughLife: 0.35 });
    const s = computeFinalScore(defaultLevers('A'), { compareToReference: false });
    expect(s.total).toBeCloseTo(0.3 * s.delivery.score + 0.35 * s.day1Charter.score + 0.35 * s.throughLife.score, 10);
    for (const part of [s.delivery.score, s.day1Charter.score, s.throughLife.score, s.total]) {
      expect(part).toBeGreaterThanOrEqual(0);
      expect(part).toBeLessThanOrEqual(100);
    }
  });

  it('ranks benchmark > default > poor plan in every scenario', () => {
    for (const sc of SCENARIO_IDS) {
      const bench = computeFinalScore(referenceLevers(sc), { compareToReference: false }).total;
      const def = computeFinalScore(defaultLevers(sc), { compareToReference: false }).total;
      const poor = computeFinalScore(poorLevers(sc), { compareToReference: false }).total;
      expect(bench, `Scenario ${sc}`).toBeGreaterThan(def);
      expect(def, `Scenario ${sc}`).toBeGreaterThan(poor);
    }
  });

  it('classifies outcomes against the facilitator benchmark', () => {
    expect(scoreOutcome(80, 78)).toBe('Beat');
    expect(scoreOutcome(76, 78)).toBe('Match');
    expect(scoreOutcome(70, 78)).toBe('Below');
    const bench = computeFinalScore(referenceLevers('A'));
    expect(bench.outcome).toBe('Match');
    expect(bench.referenceTotal).toBeCloseTo(bench.total, 10);
    expect(computeFinalScore(poorLevers('A')).outcome).toBe('Below');
  });

  it('rewards choosing the right footprint for the Year 2–3 trajectory in Scenario H', () => {
    const std = computeFinalScore({ ...referenceLevers('H'), footprint: 'Standard' }, { compareToReference: false });
    const exp = computeFinalScore(referenceLevers('H'), { compareToReference: false });
    expect(exp.throughLife.score).toBeGreaterThan(std.throughLife.score);
    expect(exp.total).toBeGreaterThan(std.total);
  });

  it('reveals the scenario hidden risk at G6', () => {
    const e = throughLifeTrajectory(levers('E', { traceability: 'PaperTraveller', pfmeaActions: [] }));
    expect(e.hiddenRisk.id).toBe('HR-E');
    expect(e.hiddenRisk.triggered).toBe(true);
    expect(e.hiddenRisk.pointsLost).toBe(10);
    const g = throughLifeTrajectory(levers('G', { crossTrainingPercent: 80, pfmeaActions: ['TrainingToLevel3'] }));
    expect(g.hiddenRisk.triggered).toBe(false);
  });

  it('penalises budget overrun in the delivery score', () => {
    const lean = computeFinalScore(levers('B'), { compareToReference: false });
    const goldPlated = computeFinalScore(
      levers('B', {
        provenance: 'GER',
        automation: 'LightsOut',
        packages: { SMED: true, MES: true, PokaYoke: true, FATExpediting: true },
        traceability: 'MESSerialised',
      }),
      { compareToReference: false },
    );
    expect(goldPlated.delivery.cost.totalGBP).toBeGreaterThan(SCENARIOS.B.budgetGBP);
    expect(goldPlated.delivery.budgetScore).toBeLessThan(lean.delivery.budgetScore);
  });
});
