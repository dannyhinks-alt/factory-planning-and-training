import { computeFinalScore, defaultLevers, referenceLevers, evaluatePlant, throughLifeTrajectory, computeCost, SCENARIO_IDS, runMonteCarlo } from '../src/core/index';
const r = (v: number) => Math.round(v * 10) / 10;
const ids = (process.argv[2] ?? SCENARIO_IDS.join('')).split('') as any[];
for (const s of ids) {
  for (const [name, lv] of [['default', defaultLevers(s)], ['ref', referenceLevers(s)]] as const) {
    const f = computeFinalScore(lv, { compareToReference: false, scheduleRuns: 300 });
    const k = f.day1Charter.kpis;
    const c = f.day1Charter.components;
    console.log(`${s} ${name.padEnd(7)} TOTAL ${r(f.total)} | del ${r(f.delivery.score)} (sch ${r(f.delivery.scheduleScore)} bud ${r(f.delivery.budgetScore)} £${r(f.delivery.cost.totalGBP/1000)}k) | d1 ${r(f.day1Charter.score)} [cap ${r(c.capacity)} otif ${r(c.otif)} rft ${r(c.rft)} lt ${r(c.leadTime)} esc ${r(c.escapes)} uc ${r(c.unitCost)}] | TL ${r(f.throughLife.score)} hr ${f.throughLife.hiddenRisk.triggered} res ${r(f.throughLife.eventResiliencePct)} yrs ${f.throughLife.years.map(y=>r(y.score)).join('/')}`);
    console.log(`     kpis: util ${r(k.bottleneckUtilisationPct)} ${k.bottleneck} otif ${r(k.otifPct)} rft ${r(k.rftPct)} lt ${r(k.leadTimeDays)}d ht ${r(k.heatTreatQueue.totalDays)}d strW ${r(k.strangerWaitDays)} starv ${r(k.strangerStarvationMinPerWeek)} esc ${r(k.escapePpm)} uc £${r(k.unitCostGBP)} fail/u £${r(k.costOfQuality.failurePerUnitGBP)}`);
  }
}
