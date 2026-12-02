# Factory Planning and Training — Architecture (v4.0)

A training simulator for planning a multi-product aerospace hydraulics plant through the
six-gate **DECDIC** lifecycle. Groups make engineering decisions at each gate. A facilitator
reviews each submission and issues a 4-digit unlock code. One shared calculation core scores
every decision for Safety, Quality, Cost, Delivery and People (SQCDP).

---

## 1. Delivery model — three offline single-file apps

All three apps are self-contained HTML files in `dist-offline/`. They run from `file://` or a
USB stick and have no internet or CDN dependencies. Each one embeds the same compiled
`src/core/` bundle.

| File | Purpose |
|---|---|
| `dist-offline/index.html` | **Main SQCDP Factory Model.** Expandable floorplan (45m×30m → 60m×40m) with drill-down into Cells 1–4, embedded process routes (`.json`/`.csv`), 0–3 Skills Matrix, PFMEA (RPN + Action Priority H/M/L), milestone Gantt Wk 0–28+, DECDIC gate dials, Lite DES and 500-run Monte Carlo. |
| `dist-offline/lean-workbench.html` | **Lean Analysis & Cell Design Workbench.** Five boards: P&Q typology, VSM & bottlenecks, Kanban/buffer queue sandbox (B1–B4), Muther / From-To & cell layout, and Yamazumi Takt balance. Syncs with the main model over `BroadcastChannel('fpt-factory-sync')`, with a JSON token as the fallback. |
| `dist-offline/facilitator-pm.html` | **Facilitator PM & 1-to-1 Group Console.** Optional PIN `4321`. Routes `Group{N}_G{gate}.json` into four separate group slots, writes 3-bullet coaching feedback and issues gate unlock codes. Exports the G6 cohort PDF, a CSV and Siemens Tecnomatix JSON. |

The data exchanged between the apps is the **Factory Passport** (`FactoryPassportSchema/v4`),
saved as JSON.

## 2. Source layout

```
src/core/
  schema.ts     Types, identifiers, lever limits, FactoryPassport v4 interfaces
  data.ts       Reference data: families & routes, zones, floorplan, footprint tiers,
                provenance/automation/shift/pull tables, PFMEA library & controls,
                design concessions, scenarios A–H, defaults, current-state plant
  rng.ts        Seeded mulberry32 RNG, normal/lognormal/exponential/binomial, percentiles
  engine.ts     Plant equations, PFMEA, quality, Yamazumi, layout mirror, cost, Gantt,
                schedule Monte Carlo, Lite DES + Monte Carlo, through-life, scoring, exports
  passport.ts   DECDIC gate lifecycle, unlock codes, gate locks, change requests,
                penalties, decision log, lever resolution
  index.ts      Public barrel export
  __tests__/engine.test.ts   Vitest suite
```

Every function is **pure and deterministic**. The stochastic parts take a seed (default
`4321`), so the facilitator console and each group's model always give the same numbers.

## 3. The plant

### 3.1 Product families (P&Q)

| ID | Family | P&Q | Route (zones) |
|---|---|---|---|
| F1 | Primary Flight Control Actuators | Runner | A → B → C → D → E → F |
| F2 | Landing Gear & Door Actuators | Repeater | A → B → C → D → E → F |
| F3 | Hydraulic Valve Manifolds | Repeater | A → B → C → D → E → F |
| F4 | Legacy AOG / MRO Spares | Stranger | A → B → C → E → F (no grind/hone) |

`classifyPQ()` applies these volume-share thresholds: a family with ≥ 33% of volume is a
Runner, ≥ 20% is a Repeater, and anything smaller is a Stranger.

### 3.2 Zones, cells and buffers

| Zone | Content | Movable |
|---|---|---|
| A | Goods-In & Buffer **B1** (west dock) | fixed |
| B | **Cell 1** CNC / 5-axis machining | yes |
| C | Heat Treat, Shot Peen & NDT **monument**, plus a 2 m high-temperature exclusion zone | fixed (heavy slab) |
| D | **Cell 2** Precision Grind / Hone | yes |
| E | **Cell 3** Clean-Room Assembly U-Cell | yes |
| F | **Cell 4** Hydraulic Proof-Test & Despatch | yes |

The inter-cell buffers are B1 (goods-in), B2 (Cell 1 → C), B3 (C → Cell 2) and
B4 (Cell 3 → Cell 4). Each holds 0–25 units. Cell 2 → Cell 3 is a single-batch transfer rack.

### 3.3 Footprint growth tiers (locked at G2)

| Tier | Size | Cost | Programme |
|---|---|---|---|
| Standard | 45m × 30m (1,350 m²) | — | — |
| Annex | 52m × 35m (1,820 m²) | +£65k | +2 w |
| Expanded Bay | 60m × 40m (2,400 m²) | +£130k | +4 w |

85% of the bay is usable for production.

### 3.4 Cell ↔ whole-factory mirror

Each cell stores its plant rectangle plus **local** in-dock, out-dock and station
coordinates. These are the coordinates edited in the cell drill-down. `cellToPlant()` and
`plantToCell()` convert between the cell frame and the plant frame.
`computeFloorplanMirror()` uses them to derive:

- **Spaghetti distance (m/unit):** demand-weighted Manhattan travel. This is the inter-cell
  legs (out-dock to next in-dock) plus the path inside each cell (in-dock → stations →
  out-dock) plus 12 m of travel inside the monument.
- **Material handling (m/unit):** inter-cell legs × 2 ÷ transfer batch (laden and return
  trips), plus the travel inside each cell.
- **Floor area consumed:** fixed zones, cells, buffer racking (more for Push overflow),
  35% aisles and 140 m² of services. This is compared with the chosen bay.
- **Year 1–3 headroom:** taken from the through-life trajectory.

The G3 layout rules are: every cell is inside the bay; no cell clashes with another cell,
with Zone A, with the monument or with the exclusion zone; and **no single inter-cell move
is longer than 26 m**.

## 4. DECDIC 6-gate lifecycle

| Gate | Decisions | Lock applied on Pass/Conditional |
|---|---|---|
| G1 Define | Charter, scenario A–H, P&Q typology, VSM bottleneck (current state ≈ 96% at Cell 2 in Scenario A), shift pattern, 5S %, transfer batch 1–25, pull mode | — |
| G2 Evaluate | Machine provenance UKR/FRS/JPN/GER, automation tier, TPM 0–15%, footprint tier → `MachineRFQSpec.json` | `G2_MachineAndFootprintLock` |
| G3 Concept | Cell 1–4 layout, buffers B1–B4, PFMEA controls, packages (SMED, MES, Poka-Yoke, FAT Expediting), traceability, design concessions | `G3_ConceptFreeze` |
| G4 Detail | Operators 2–5, PFD 5–18%, final buffers, cross-training 0–100%, ergonomic assists, local fixtures | `G4_DetailLock` |
| G5 Implementation | Commissioning float 0–6 w, DES stress test, optional Tecnomatix export | — |
| G6 Consolidate | Standard-work handover, hidden-risk reveal, Years 1–3 trajectory, 3-part score | passport complete |

**Unlock codes.** `generateUnlockCode(group, gate, verdict)` produces a 4-digit code from an
FNV-1a hash of the salt, group and gate, offset by verdict, so the three verdict codes for
one group and gate always differ. `decodeUnlockCode()` turns a code back into
`Pass`, `Conditional` or `Recycle`, or rejects it. A code issued for one group does not work
for another. The verdicts behave as follows:

- **Pass / Conditional:** applies the gate lock and opens the next gate. Conditional also
  records its conditions.
- **Recycle:** reopens the same gate for resubmission.

**Change requests and penalties.** A decision that has already passed review can only be
changed with `requestChange(passport, 'G3.buffers.B2', value)`. Each change is validated,
recorded in the `DecisionLog` and penalised:

| When | Item changed | Penalty |
|---|---|---|
| G2 locked, before freeze | G2 machines/footprint | £8k, +1 w (RFQ re-issue) |
| After Concept Freeze | G1 operating policy | £15k, +1 w |
| After Concept Freeze | G2 machines/footprint | £45k, +2 w |
| After Concept Freeze | G3 concept | £25k, +1 w |
| After Detail Lock | G3 concept | £35k, +2 w |
| After Detail Lock | G4 detail | £15k, +1 w |

Every penalty after the freeze falls within the £15k–£45k / +1–2 week envelope. Penalties
are added to project cost and appear as a "post-freeze change rework" bar on the Gantt.

## 5. Engine equations

### 5.1 Station model (multiplicative A × P × Q)

**Machining cells (1, 2 and 4):**

```
planned A    = 1 − TPM
breakdown A  = 1 − (1 − A_prov × A_auto) · e^(−TPM/0.05)     → TPM has an interior optimum
P            = min(0.99, (0.82 + 0.13·5S) × P_auto)
unit time    = base × cycle_prov × cycle_auto / P
setup        = base set-up × (SMED ? 0.4 : 1) per transfer batch
```

**Zone C monument:** fixed A = 0.88 and P = 0.95. Provenance and automation do not affect
it, and it cannot be duplicated in through-life planning.

**Cell 3 assembly:** cell cycle = Yamazumi bottleneck operator load × the family's work
content. Allowance = max(PFD, true fatigue need of 11%, or 9% with ergonomic assists).
Local fixtures (×0.92), ergonomic assists (×0.97) and automation reduce work content.
Absence of cross-trained staff reduces A.

**Load and utilisation:** utilisation = Σ (demand × unit time + batches × set-up) ÷
(week minutes × A). Cells 3 and 4 add rework load of × (1 + 0.6·(1 − RFT)).

**Shift patterns:**

| Pattern | Hours/week | Night share | Labour premium |
|---|---|---|---|
| 2-Shift | 75 h | 0 | ×1.00 |
| 2-Shift + weekend overtime | 90 h | 0 | ×1.10 |
| 3-Shift | 112.5 h | 1/3 | ×1.15 |
| 4-Crew 24/7 | 156 h | 0.42 | ×1.22 |

### 5.2 Quality, PFMEA and night-shift drift

- **RPN** = S × O × D. **Action Priority** follows the AIAG-VDA table structure: Severity
  dominates, then Occurrence, then Detection.
- **Severity is immutable.** Process controls (`PC-01…PC-09`) and packages (Poka-Yoke, MES)
  reduce **O and D only**, never below 1. Only an explicit **design concession**
  (`DC-04`, `DC-09`) changes S, and it costs £, weeks and 6 Day-1 charter points.
- **Defect rates:** internal defect rate = Σ 0.001·O. Escapes = Σ 0.001·O × 0.3·(D/10)²,
  reported in ppm.
- **Night-shift drift** = night share × 6% × (1 − mitigation). Mitigation comes from
  Poka-Yoke (0.35), MES (0.15), automation (up to 0.35), cross-training (0.2) and 5S (0.1),
  capped at 0.9.
- **RFT** = 0.995 − internal defects − night drift − fatigue loss + automation bonus.
  From Year 2, a learning curve improves RFT each year, faster with more cross-training.

### 5.3 Day-1 KPIs

- **Coverage** = min(1, (1 − ramp loss) ÷ bottleneck utilisation).
- **Lead time:** Kingman/VUT queueing (arrival and process variability, scaled by a
  pull-mode queue factor) plus time spent in kanban stock.
- **OTIF:** a product of factors for coverage, pull mode (E-Kanban needs scanning; two-bin
  kanban is penalised for stranger share), buffer protection (whole batches held in
  B2–B4), supply cover (B1), queue risk above 88% utilisation, rework, lead-time overrun and
  ramp loss.
- **Unit conversion cost** = (labour + depreciation) ÷ units shipped.

### 5.4 Milestone Gantt and schedule Monte Carlo

The programme runs in this order:

1. G1 (2 w), then G2 (2 w).
2. Machine lead time (provenance + automation + scenario), running in parallel with site
   preparation (5 w).
3. FAT (2 w, or 1 w with FAT Expediting).
4. Install (3 w + footprint weeks).
5. Integration: the longest of package, PFMEA control, design concession and training
   durations.
6. Penalty weeks.
7. Commissioning, FAI and PPAP (2 w).
8. Commissioning float, then SOP.

The schedule Monte Carlo samples overruns in machine lead (lognormal, with sigma set by
provenance and scenario and reduced by FAT Expediting), install and commissioning.
**Commissioning float absorbs overrun** before SOP moves, and it also reduces Day-1 ramp
loss: `0.12 × rampRisk × e^(−float/2)`.

### 5.5 Lite DES + 500-run Monte Carlo

The DES simulates a serial flow line of five stations (Cell 1 → C → Cell 2 → Cell 3 →
Cell 4). It uses the exact **blocking-after-service departure recursion**:

```
D[j][k] = max( max(D[j−1][k], D[j][k−1]) + S[j][k],  D[j+1][k − b(j+1) − 1] )
```

The simulation works as follows:

- **Jobs and orders.** Each job is one transfer batch of a single family, and the batch
  sequence is heijunka-levelled. Orders arrive with gamma-distributed gaps, and each job is
  due at its arrival time plus the charter lead time.
- **Process time.** Service times are lognormal (the scenario's CV), with family-change
  set-ups added. Planned maintenance and ramp loss stretch them.
- **Breakdowns.** MTBF is derived from availability; repairs are exponential with the
  provenance MTTR.
- **Absence and rework.** Absence affects Cell 3. Each batch's defects are sampled
  binomially, and rework is charged at Cells 3 and 4.
- **Supply.** B1 goods-in cover offsets late supply.
- **Pull modes.** Kanban modes use the B2–B4 capacities in whole batches. CONWIP adds a
  release gate. Push has unlimited queues plus floor congestion that grows with WIP.
  Two-bin kanban delays strangers by half a day for kitting.

`runMonteCarlo()` runs **500 replications by default** and reports P10/P50/P90 and the mean
for throughput, OTIF and lead time, both overall and per family (all four routes). It also
reports how often each station is the bottleneck and the probability of meeting the charter
OTIF target.

### 5.6 Years 1–3 through-life trajectory

For each year, the scenario growth multiplier is applied and each cell gets as many machine
modules as it needs to stay at or below 90% utilisation. Each module needs 75% of the cell's
area plus aisle space, and modules are placed most-loaded cell first, as far as the chosen
bay's usable area allows. From Year 2, NPI area is then allocated.

Each year is scored out of 100:

| Component | Points |
|---|---|
| Capacity coverage | 55 |
| NPI housed | 15 |
| RFT vs target | 15 |
| Headroom (full marks at ≥ 5% of bay) | 15 |

The yearly scores are weighted 20% / 40% / 40% for Years 1–3, minus the **hidden risk**
revealed at G6.

| Scenario | Name | Footprint behaviour |
|---|---|---|
| A | Baseline Rate Ramp | Standard bay absorbs growth |
| B | Cost-Down Challenge | Budget £1.2m, unit-cost target £250 |
| C | Brownfield Space Squeeze | Standard bay runs out of space; **Annex** absorbs growth; Expanded Bay not permitted (site boundary) |
| D | AOG Surge & MRO High-Mix | High variability, 2.5-day lead target |
| E | Quality Escape Recovery | RFT 96.5%, escapes ≤ 1,500 ppm |
| F | Supply-Chain Disruption | +2 w machine lead, double lead-time uncertainty |
| G | Skills Shortage | 10% absence |
| H | NPI Programme & Volume Doubling | Only the **Expanded Bay** absorbs Years 2–3 |

### 5.7 G6 Consolidate — 3-part final score

```
Total = 30% Delivery + 35% Day-1 Charter Fit + 35% 3-Year Through-Life
```

- **Delivery** = 50% schedule (Monte Carlo probability of SOP ≤ deadline) + 50% budget
  (each 1% overspend costs 4 points of the budget sub-score).
- **Day-1 Charter Fit:**

  | Component | Points |
  |---|---|
  | Capacity coverage | 30 |
  | OTIF | 25 |
  | RFT | 20 |
  | Lead time | 10 |
  | Escapes | 10 |
  | Unit cost | 5 |

  Each design concession then deducts 6 points.
- **Through-Life:** as described in §5.6.

The outcome compares the total with the facilitator benchmark (`benchmarkLevers(scenario)`)
scored the same way: **Beat** if at least 1 point above, **Match** if within 3 points below,
otherwise **Below**.

## 6. Exports

- `buildMachineRFQSpec()` → `MachineRFQSpec.json` (G2). It gives, for each cell, the
  process, capex, required availability, cycle time by family and set-up time.
- `buildTecnomatixExport()` → `TecnomatixPlantSim/v1` JSON (G5). It contains station
  coordinates, MTBF/MTTR, set-up and process times, buffer capacities and sources with their
  routes.

## 7. Verification standard

Every commit must pass `npx tsc --noEmit` and `npm test` (Vitest) with zero errors.

The suite in `src/core/__tests__/engine.test.ts` covers the following:

- **Gate progression:** gate order, Recycle and Conditional verdicts, unlock-code
  validation, and immutability.
- **Footprint growth:** expansion tiers against the space constraints of Scenarios C and H.
- **PFMEA:** RPN, Action Priority, and Severity staying fixed unless a design concession is
  made.
- **Night-shift quality drift** and its mitigations.
- **Concept Freeze penalties** and how they flow into cost and the Gantt.
- **Plant lever physics:** TPM optimum, batch, SMED, PFD, Yamazumi and provenance.
- **Lite DES and Monte Carlo:** reproducibility and 500-run percentile bands.
- **Final score:** ranking (benchmark > default > poor plan in every scenario) and the
  Match / Beat / Below outcomes.

## 8. Build passes

1. **Pass 1 (this pass):** shared core engine, schema, passport lifecycle and unit tests.
2. **Pass 2:** `dist-offline/index.html`, the main SQCDP factory model UI, with the core
   inlined.
3. **Pass 3:** `dist-offline/lean-workbench.html` with BroadcastChannel and JSON-token sync.
4. **Pass 4:** `dist-offline/facilitator-pm.html`: PIN, group routing, coaching feedback,
   cohort PDF, CSV and Tecnomatix export.
